import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function igual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const FORMA: Record<string, string> = { BOLETO: "Boleto", PIX: "Pix", CREDIT_CARD: "Crédito", DEBIT_CARD: "Débito" };

// Avisos de pagamento do Asaas. Só aceita quem conhece ASAAS_WEBHOOK_TOKEN (header asaas-access-token).
export async function POST(req: NextRequest) {
  const segredo = process.env.ASAAS_WEBHOOK_TOKEN;
  if (!segredo || !igual(req.headers.get("asaas-access-token") ?? "", segredo)) {
    return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  }
  const corpo: any = await req.json().catch(() => null);
  const pg = corpo?.payment;
  if (!corpo?.id || !corpo?.event || !pg?.id) return NextResponse.json({ ok: true });

  const db = createAdminClient();
  const { data: cob } = await db.from("asaas_cobrancas").select("id, company_id, entry_id").eq("asaas_id", pg.id).maybeSingle();
  if (!cob) return NextResponse.json({ ok: true }); // cobrança que não é do InforGest

  // evita processar o mesmo aviso duas vezes
  const { error: dup } = await db.from("asaas_eventos").insert({ id: String(corpo.id), company_id: cob.company_id, tipo: corpo.event, asaas_payment_id: pg.id });
  if (dup) return NextResponse.json({ ok: true });

  const ev = String(corpo.event);
  const pago = ev === "PAYMENT_RECEIVED" || (ev === "PAYMENT_CONFIRMED" && pg.billingType === "CREDIT_CARD");
  await db.from("asaas_cobrancas").update({ status: pg.status ?? ev, updated_at: new Date().toISOString() }).eq("id", cob.id);

  if (pago && cob.entry_id) {
    const { data: e } = await db.from("finance_entries").select("id, amount, paid_at").eq("id", cob.entry_id).single();
    if (e && !e.paid_at) {
      const data = String(pg.paymentDate || pg.clientPaymentDate || new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" })).slice(0, 10);
      const taxa = pg.netValue != null ? Math.max(Number(pg.value ?? e.amount) - Number(pg.netValue), 0) : 0;
      await db.from("finance_entries").update({
        paid_at: data,
        payment_method: FORMA[pg.billingType] ?? "Boleto/Pix",
        fees: taxa,
        notes: "Recebido via Asaas",
      }).eq("id", e.id);
    }
  }
  return NextResponse.json({ ok: true });
}
