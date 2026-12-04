// Monitoramento NDD: leitura da API oficial do NDD Orbix (somente GET) e gravação
// nas tabelas ndd_* (independentes do restante do InforGest).
// Documentação: https://dev.nddorbix.com/docs/authentication
// Só no servidor: usa as credenciais da NDD e a chave de serviço do Supabase.
import { createAdminClient } from "@/lib/supabase/admin";

type Json = Record<string, any>;

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Variável ${k} não configurada`);
  return v.replace(/\/+$/, "");
};

export function nddConfigurado() {
  return ["NDD_AUTH_URL", "NDD_CLIENT_ID", "NDD_CLIENT_SECRET", "NDD_SCOPE", "NDD_TENANT", "NDD_CORE_API_URL", "NDD_PRINTER_API_URL", "NDD_COMPANY_ID"].every((k) => !!process.env[k]);
}

async function token(): Promise<string> {
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    scope: env("NDD_SCOPE"),
    client_id: env("NDD_CLIENT_ID"),
    client_secret: env("NDD_CLIENT_SECRET"),
  });
  const r = await fetch(`${env("NDD_AUTH_URL")}/connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`NDD: falha ao obter token (${r.status})`);
  const j = await r.json();
  return j.access_token as string;
}

// A API responde uma lista (ou um objeto com a lista dentro). Busca todas as páginas com $skip/$top.
async function listarTudo(base: string, caminho: string, tk: string, extra = ""): Promise<Json[]> {
  const out: Json[] = [];
  const top = 200;
  for (let skip = 0; skip < 50000; skip += top) {
    const sep = caminho.includes("?") ? "&" : "?";
    const url = `${base}${caminho}${sep}$skip=${skip}&$top=${top}${extra}`;
    const r = await fetch(url, {
      headers: { Tenant: env("NDD_TENANT"), Authorization: `Bearer ${tk}`, Accept: "application/json" },
      cache: "no-store",
    });
    if (r.status === 204 || r.status === 404) break;
    if (!r.ok) throw new Error(`NDD: ${caminho} respondeu ${r.status}`);
    const j = await r.json();
    const lote: Json[] = Array.isArray(j) ? j : j.value ?? j.items ?? j.data ?? j.results ?? [];
    out.push(...lote);
    if (lote.length < top) break;
  }
  return out;
}

const txt = (v: any) => (v === undefined || v === null || v === "" ? null : String(v));
const num = (v: any) => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(String(v).replace("%", "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
};
const dia = (v: any) => (v ? String(v).slice(0, 10) : null);

export async function sincronizarNdd(origem: "cron" | "manual") {
  const companyId = env("NDD_COMPANY_ID");
  const db = createAdminClient();
  const { data: run } = await db.from("ndd_sync_runs").insert({ company_id: companyId, origem }).select("id").single();
  const fim = async (patch: Json) => {
    if (run?.id) await db.from("ndd_sync_runs").update({ finished_at: new Date().toISOString(), ...patch }).eq("id", run.id);
  };

  try {
    const tk = await token();
    const core = env("NDD_CORE_API_URL");
    const printerApi = env("NDD_PRINTER_API_URL");
    const [orgs, printers, supplies] = await Promise.all([
      listarTudo(core, "/v1/organizations", tk),
      listarTudo(printerApi, "/v1/printers", tk),
      listarTudo(printerApi, "/v1/supply-exchanges/in-use", tk),
    ]);
    const agora = new Date().toISOString();

    const linhasClientes = orgs.map((o) => ({
      company_id: companyId,
      ndd_id: String(o.id),
      name: txt(o.name) ?? txt(o.displayName) ?? "(sem nome)",
      display_name: txt(o.displayName),
      city: txt(o.city),
      state: txt(o.state),
      synced_at: agora,
    }));

    const linhasImpressoras = printers.map((p) => ({
      company_id: companyId,
      ndd_id: String(p.id),
      customer_ndd_id: txt(p.organizationId),
      customer_name: txt(p.organizationName),
      display_name: txt(p.displayName),
      serial_number: txt(p.serialNumber),
      asset_number: txt(p.assetNumber),
      manufacturer: txt(p.manufacturerName),
      model: txt(p.modelName),
      printer_type: txt(p.printerType),
      address: txt(p.addressName),
      site_name: txt(p.siteName),
      is_monitored: p.isMonitored ?? null,
      is_managed: p.isManaged ?? null,
      counters_status: txt(p.countersStatus),
      last_counter_at: txt(p.lastCounterReadUTC),
      raw: p,
      synced_at: agora,
    }));

    const linhasSuprimentos = supplies
      .filter((s) => s.printerId)
      .map((s) => ({
        company_id: companyId,
        printer_ndd_id: String(s.printerId),
        supply_key: [s.supplyType, s.supplyColor, s.supplyId].filter(Boolean).join("|") || "?",
        customer_ndd_id: txt(s.customerId),
        customer_name: txt(s.customerName),
        printer_serial: txt(s.printerSerialNumber),
        supply_type: txt(s.supplyType),
        supply_color: txt(s.supplyColor),
        part_number: txt(s.supplyPartNumber),
        load_pct: num(s.supplyFinalLoadStatus),
        is_finishing: s.supplyIsFinishing ?? null,
        estimated_end: dia(s.supplyEstimatedFinalDate),
        capacity: num(s.supplyCapacity),
        total_pages: num(s.supplyTotalPages),
        raw: s,
        synced_at: agora,
      }));

    const gravar = async (tabela: string, linhas: Json[], conflito: string) => {
      for (let i = 0; i < linhas.length; i += 500) {
        const { error } = await db.from(tabela).upsert(linhas.slice(i, i + 500), { onConflict: conflito });
        if (error) throw new Error(`${tabela}: ${error.message}`);
      }
      // o que sumiu do NDD sai daqui também (só nas tabelas ndd_*)
      const { error } = await db.from(tabela).delete().eq("company_id", companyId).lt("synced_at", agora);
      if (error) throw new Error(`${tabela}: ${error.message}`);
    };
    await gravar("ndd_customers", linhasClientes, "company_id,ndd_id");
    await gravar("ndd_printers", linhasImpressoras, "company_id,ndd_id");
    await gravar("ndd_supplies", linhasSuprimentos, "company_id,printer_ndd_id,supply_key");

    const res = { ok: true, customers: linhasClientes.length, printers: linhasImpressoras.length, supplies: linhasSuprimentos.length };
    await fim(res);
    return res;
  } catch (e: any) {
    await fim({ ok: false, message: String(e?.message ?? e).slice(0, 500) });
    throw e;
  }
}
