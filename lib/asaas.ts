// Cobrança online pelo Asaas (boleto e PIX). Segredos só nas variáveis da Vercel:
//   ASAAS_API_KEY (chave de API) e ASAAS_WEBHOOK_TOKEN (texto longo que você escolhe; o mesmo vai no Asaas).

export function segredosAsaas() {
  return { apiKey: !!process.env.ASAAS_API_KEY, webhook: !!process.env.ASAAS_WEBHOOK_TOKEN };
}

const BASE = {
  sandbox: "https://api-sandbox.asaas.com/v3",
  producao: "https://api.asaas.com/v3",
} as const;

export type Ambiente = keyof typeof BASE;

export async function asaas<T = any>(ambiente: Ambiente, metodo: "GET" | "POST", caminho: string, corpo?: unknown): Promise<{ ok: boolean; dados?: T; erro?: string }> {
  const chave = process.env.ASAAS_API_KEY;
  if (!chave) return { ok: false, erro: "Chave do Asaas não configurada na Vercel (ASAAS_API_KEY)." };
  try {
    const r = await fetch(BASE[ambiente] + caminho, {
      method: metodo,
      headers: { "content-type": "application/json", access_token: chave, "User-Agent": "InforGest" },
      body: corpo ? JSON.stringify(corpo) : undefined,
      cache: "no-store",
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = Array.isArray(j?.errors) && j.errors.length ? j.errors.map((e: any) => e.description).join(" ") : `Asaas respondeu ${r.status}.`;
      return { ok: false, erro: msg };
    }
    return { ok: true, dados: j as T };
  } catch (e: any) {
    return { ok: false, erro: "Não foi possível falar com o Asaas: " + String(e?.message ?? e) };
  }
}

export const ROTULO_COBRANCA: Record<string, string> = {
  PENDING: "Aguardando pagamento",
  RECEIVED: "Recebida",
  CONFIRMED: "Confirmada",
  OVERDUE: "Vencida",
  RECEIVED_IN_CASH: "Recebida em dinheiro",
  REFUNDED: "Estornada",
  DELETED: "Cancelada",
};
