import { revalidatePath } from "next/cache";
import { getContexto } from "@/lib/contexto";
import { nddConfigurado, sincronizarNdd } from "@/lib/ndd";
import PainelNdd, { type ClienteNdd } from "./painel";

export const dynamic = "force-dynamic";

// Monitoramento NDD: só lê as tabelas ndd_* (preenchidas pela rotina diária).
// Não usa nem altera clientes, equipamentos, contratos ou leituras do InforGest.
export default async function MonitoramentoNdd() {
  const { supabase, perfil } = await getContexto();

  const [cR, pR, sR, rR, okR] = await Promise.all([
    supabase.from("ndd_customers").select("ndd_id, name, display_name, city, synced_at").limit(5000),
    supabase
      .from("ndd_printers")
      .select("ndd_id, customer_ndd_id, customer_name, serial_number, asset_number, manufacturer, model, printer_type, address, is_monitored, last_counter_at, synced_at")
      .limit(10000),
    supabase
      .from("ndd_supplies")
      .select("printer_ndd_id, supply_key, customer_ndd_id, supply_type, supply_color, part_number, load_pct, is_finishing, estimated_end, synced_at")
      .limit(20000),
    supabase.from("ndd_sync_runs").select("finished_at, ok, message").not("finished_at", "is", null).order("finished_at", { ascending: false }).limit(1),
    supabase.from("ndd_sync_runs").select("started_at").eq("ok", true).order("started_at", { ascending: false }).limit(1),
  ]);
  // A leitura pelo portal só insere/atualiza linhas (não apaga). O que não veio na
  // última leitura com sucesso (impressora retirada, cliente removido) fica de fora.
  const corte = okR.data?.[0]?.started_at ? new Date(okR.data[0].started_at).getTime() - 60_000 : 0;
  const atual = (r: { synced_at?: string | null }) => !r.synced_at || new Date(r.synced_at).getTime() >= corte;
  const erroTabela = cR.error || pR.error || sR.error;

  const supPorImpressora = new Map<string, any[]>();
  for (const s of (sR.data ?? []).filter(atual)) {
    const l = supPorImpressora.get(s.printer_ndd_id) ?? [];
    l.push(s);
    supPorImpressora.set(s.printer_ndd_id, l);
  }

  const clientes = new Map<string, ClienteNdd>();
  for (const c of (cR.data ?? []).filter(atual)) {
    clientes.set(c.ndd_id, { id: c.ndd_id, nome: c.display_name || c.name, cidade: c.city ?? "", impressoras: [] });
  }
  for (const p of (pR.data ?? []).filter(atual)) {
    const id = p.customer_ndd_id ?? `nome:${p.customer_name ?? "?"}`;
    if (!clientes.has(id)) clientes.set(id, { id, nome: p.customer_name ?? "(sem cliente)", cidade: "", impressoras: [] });
    const sup = (supPorImpressora.get(p.ndd_id) ?? []).map((s) => ({
      chave: s.supply_key,
      tipo: s.supply_type ?? "",
      cor: s.supply_color ?? "",
      produto: s.part_number ?? "",
      carga: s.load_pct === null ? null : Number(s.load_pct),
      acabando: !!s.is_finishing,
      termino: s.estimated_end,
    }));
    clientes.get(id)!.impressoras.push({
      id: p.ndd_id,
      modelo: [p.manufacturer, p.model].filter(Boolean).join(" ") || "Impressora",
      serie: p.serial_number ?? "",
      patrimonio: p.asset_number ?? "",
      conexao: p.printer_type === "Network" ? "Rede" : p.printer_type === "Local" ? "USB" : p.printer_type ?? "",
      endereco: p.address ?? "",
      monitorada: p.is_monitored !== false,
      ultimoContador: p.last_counter_at,
      suprimentos: sup,
    });
  }

  const ultima = rR.data?.[0] ?? null;
  const podeAtualizar = (perfil?.role === "admin" || perfil?.role === "manager") && nddConfigurado() && perfil?.company_id === process.env.NDD_COMPANY_ID;

  async function atualizarAgora() {
    "use server";
    const { perfil: p } = await getContexto();
    if (!(p?.role === "admin" || p?.role === "manager") || p?.company_id !== process.env.NDD_COMPANY_ID) return;
    await sincronizarNdd("manual");
    revalidatePath("/ndd");
  }

  return (
    <main className="wrap ndd-pagina">
      <div className="headrow" style={{ marginBottom: 12 }}>
        <div className="ndd-topo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-infor.jpg" alt="Infor Cartuchos" className="ndd-logo" />
          <div>
            <h1 className="title">Monitoramento NDD - Infor Cartuchos</h1>
            <div className="muted">
              Fonte: NDD Orbix (somente leitura) ·{" "}
              {ultima ? `atualizado em ${new Date(ultima.finished_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}${ultima.ok ? "" : " (última tentativa falhou)"}` : "ainda não sincronizado"}
            </div>
          </div>
        </div>
        {podeAtualizar && (
          <form action={atualizarAgora}>
            <button className="btn secondary">↻ Atualizar agora</button>
          </form>
        )}
      </div>
      {erroTabela ? (
        <section className="card muted">O monitoramento NDD ainda não foi ativado neste sistema.</section>
      ) : (
        <PainelNdd clientes={[...clientes.values()]} />
      )}
    </main>
  );
}
