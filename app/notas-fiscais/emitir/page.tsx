import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getContexto } from "@/lib/contexto";
import { podeEditar } from "@/lib/permissoes";
import { emitirNfse, producaoLiberada } from "@/lib/nfse/emitir";
import { certificadoConfigurado } from "@/lib/nfse/certificado";
import SeletorCliente from "@/components/seletor-cliente";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function emitir(formData: FormData) {
  "use server";
  const { supabase, perfil } = await getContexto();
  const perms = (perfil as any)?.permissions;
  if (!podeEditar(perfil?.role, perms, "financeiro") || !perfil?.company_id) redirect("/notas-fiscais");

  const clientId = String(formData.get("client_id") ?? "");
  const serviceTypeId = String(formData.get("service_type_id") ?? "");
  const invoiceId = String(formData.get("invoice_id") ?? "");
  const mes = String(formData.get("competencia") ?? ""); // AAAA-MM
  const valor = Number(String(formData.get("valor") ?? "").replace(/\./g, "").replace(",", "."));
  const voltar = (q: string) => redirect("/notas-fiscais/emitir?" + q + (UUID.test(invoiceId) ? "&fatura=" + invoiceId : ""));

  if (!UUID.test(clientId)) voltar("erro=" + encodeURIComponent("Escolha o cliente."));
  if (!UUID.test(serviceTypeId)) voltar("erro=" + encodeURIComponent("Escolha o tipo de serviço."));
  if (!/^\d{4}-\d{2}$/.test(mes)) voltar("erro=" + encodeURIComponent("Informe a competência (mês)."));
  if (!(valor > 0)) voltar("erro=" + encodeURIComponent("Informe o valor."));

  const r = await emitirNfse(supabase, perfil.company_id, {
    clientId,
    serviceTypeId,
    valor,
    competencia: `${mes}-01`,
    descricao: String(formData.get("descricao") ?? ""),
    invoiceId: UUID.test(invoiceId) ? invoiceId : null,
  });
  revalidatePath("/notas-fiscais");
  if (r.ok) redirect("/notas-fiscais?emitida=" + encodeURIComponent(r.numeroNfse ?? r.chaveAcesso));
  voltar("erro=" + encodeURIComponent(r.erro));
}

export default async function EmitirNota({ searchParams }: { searchParams: Promise<{ erro?: string; fatura?: string }> }) {
  const { erro, fatura } = await searchParams;
  const { supabase, perfil } = await getContexto();
  const perms = (perfil as any)?.permissions;
  if (!podeEditar(perfil?.role, perms, "financeiro")) redirect("/notas-fiscais");

  const [{ data: cfg }, { data: clientes }, { data: tipos }] = await Promise.all([
    supabase.from("nfse_config").select("environment").maybeSingle(),
    supabase.from("clients").select("id, name, document").eq("active", true).not("document", "is", null).order("name").limit(2000),
    supabase.from("nfse_service_types").select("id, name, description").eq("active", true).order("name"),
  ]);

  // Pré-preenche a partir de uma fatura de contrato (Contratos → Fechar mês).
  let fat: { id: string; total: number; reference_month: string; client_id: string | null } | null = null;
  if (fatura && UUID.test(fatura)) {
    const { data } = await supabase.from("invoices").select("id, total, reference_month, contracts(client_id)").eq("id", fatura).maybeSingle();
    if (data) fat = { id: data.id, total: Number(data.total), reference_month: String(data.reference_month), client_id: (data as any).contracts?.client_id ?? null };
  }

  const ambiente = cfg?.environment === "producao" ? "producao" : "homologacao";
  const bloqueada = ambiente === "producao" && !producaoLiberada();
  const mesPadrao = (fat?.reference_month ?? new Date().toISOString()).slice(0, 7);

  return (
    <main className="wrap" style={{ maxWidth: 760 }}>
      <div className="headrow">
        <h1 className="title">Emitir NFS-e</h1>
        <Link className="btn secondary" href="/notas-fiscais">Notas fiscais</Link>
      </div>

      <p className="card" style={{ marginTop: 8 }}>
        Ambiente: <b>{ambiente === "producao" ? "Produção (nota com validade fiscal)" : "Homologação — Produção Restrita, sem validade fiscal"}</b>
      </p>
      {!cfg && <p className="error" style={{ marginTop: 12 }}>Preencha as <Link href="/notas-fiscais/config">Configurações de NF</Link> antes de emitir.</p>}
      {!certificadoConfigurado() && <p className="error" style={{ marginTop: 12 }}>O certificado A1 ainda não foi configurado no servidor.</p>}
      {bloqueada && <p className="error" style={{ marginTop: 12 }}>A emissão em produção está bloqueada neste servidor.</p>}
      {erro && <p className="error" style={{ marginTop: 12 }}>{erro}</p>}

      <section className="card" style={{ marginTop: 14 }}>
        <form action={emitir} className="grid g2">
          {fat && <input type="hidden" name="invoice_id" value={fat.id} />}
          <div className="field" style={{ gridColumn: "1/-1" }}>
            Cliente (tomador)
            <SeletorCliente clientes={(clientes ?? []) as any} inicial={fat?.client_id ?? undefined} />
          </div>
          <label className="field">Tipo de serviço
            <select name="service_type_id" required defaultValue="">
              <option value="" disabled>Selecione</option>
              {(tipos ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label className="field">Competência (mês)<input type="month" name="competencia" required defaultValue={mesPadrao} /></label>
          <label className="field">Valor (R$)<input name="valor" inputMode="decimal" required defaultValue={fat ? fat.total.toFixed(2).replace(".", ",") : ""} /></label>
          <label className="field" style={{ gridColumn: "1/-1" }}>Descrição na nota (vazio = descrição do tipo de serviço)
            <textarea name="descricao" rows={3} maxLength={2000} />
          </label>
          <div style={{ gridColumn: "1/-1" }}>
            <button className="btn primary" disabled={!cfg || bloqueada || !certificadoConfigurado() || !(tipos ?? []).length}>Emitir nota</button>
            {!(tipos ?? []).length && <span className="muted" style={{ marginLeft: 8 }}>Cadastre um <Link href="/notas-fiscais/tipos">tipo de serviço</Link> primeiro.</span>}
          </div>
        </form>
      </section>
    </main>
  );
}
