import Link from "next/link";
import ConfigTabela from "@/components/config-tabela";
import { redirect } from "next/navigation";
import { getContexto } from "@/lib/contexto";
import { podeVer } from "@/lib/permissoes";
import { fmtData } from "@/lib/format";
import { revalidatePath } from "next/cache";
import { podeEditar } from "@/lib/permissoes";
import { consultarSituacao } from "@/lib/nfse/emitir";

export const runtime = "nodejs";

const SITUACAO: Record<string, { nome: string; cls: string }> = {
  autorizada: { nome: "Autorizada", cls: "badge" },
  pendente: { nome: "Enviando", cls: "badge warn" },
  rejeitada: { nome: "Rejeitada", cls: "badge warn" },
  erro: { nome: "Sem resposta", cls: "badge warn" },
};

async function consultar(formData: FormData) {
  "use server";
  const { supabase, perfil } = await getContexto();
  if (!podeEditar(perfil?.role, (perfil as any)?.permissions, "financeiro")) redirect("/notas-fiscais");
  const r = await consultarSituacao(supabase, String(formData.get("id") ?? ""));
  revalidatePath("/notas-fiscais");
  redirect("/notas-fiscais?" + (r.ok ? "aviso=" : "erro=") + encodeURIComponent(r.mensagem));
}

export default async function NotasFiscais({ searchParams }: { searchParams: Promise<{ emitida?: string; aviso?: string; erro?: string }> }) {
  const { emitida, aviso, erro } = await searchParams;
  const { supabase, perfil } = await getContexto();
  if (!podeVer(perfil?.role, (perfil as any)?.permissions, "financeiro")) redirect("/dashboard");
  const { data } = await supabase.from("service_orders").select("id, number, external_invoice_number, closed_at, clients(name)").not("external_invoice_number", "is", null).order("closed_at", { ascending: false }).limit(500);
  const lista: any[] = data ?? [];
  const editar = podeEditar(perfil?.role, (perfil as any)?.permissions, "financeiro");
  const { data: docs } = await supabase.from("nfse_documents").select("id, environment, series, number, competence, amount, status, nfse_number, access_key, error_message, created_at, clients(name)").order("created_at", { ascending: false }).limit(200);
  const notas: any[] = docs ?? [];
  return (
    <main className="wrap" style={{ maxWidth: 900 }}>
      <div className="headrow">
        <h1 className="title">Notas fiscais</h1>
        <div style={{ display: "flex", gap: 8 }}>
          {editar && <Link className="btn primary" href="/notas-fiscais/emitir">Emitir NFS-e</Link>}
          <Link className="btn secondary" href="/notas-fiscais/config">Configurações de NF</Link>
          <Link className="btn secondary" href="/notas-fiscais/tipos">Tipos de serviço</Link>
        </div>
      </div>
      {emitida && <p className="card" style={{ marginTop: 12 }}>Nota autorizada: <b>{emitida}</b></p>}
      {aviso && <p className="card" style={{ marginTop: 12 }}>{aviso}</p>}
      {erro && <p className="error" style={{ marginTop: 12 }}>{erro}</p>}

      <h2 style={{ marginTop: 16 }}>NFS-e emitidas pelo sistema</h2>
      <div className="card" style={{ overflowX: "auto", marginTop: 8 }}>
        <table>
          <thead><tr><th>DPS</th><th>Cliente</th><th>Competência</th><th>Valor</th><th>Situação</th><th>NFS-e</th><th></th></tr></thead>
          <tbody>
            {notas.map((n) => (
              <tr key={n.id}>
                <td>{n.series}-{n.number}{n.environment !== "producao" && <div className="muted" style={{ fontSize: 12 }}>homologação</div>}</td>
                <td>{n.clients?.name ?? "—"}</td>
                <td>{String(n.competence).slice(5, 7)}/{String(n.competence).slice(0, 4)}</td>
                <td>{Number(n.amount).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</td>
                <td><span className={SITUACAO[n.status]?.cls ?? "badge"}>{SITUACAO[n.status]?.nome ?? n.status}</span>{n.error_message && <div className="muted" style={{ fontSize: 12, maxWidth: 320 }}>{n.error_message}</div>}</td>
                <td>{n.nfse_number ?? (n.access_key ? n.access_key.slice(-10) : "—")}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {n.status === "autorizada" && <a className="btn secondary" href={`/notas-fiscais/${n.id}/xml`}>XML</a>}
                  {editar && (n.status === "erro" || n.status === "pendente") && (
                    <form action={consultar}><input type="hidden" name="id" value={n.id} /><button className="btn secondary">Consultar situação</button></form>
                  )}
                </td>
              </tr>
            ))}
            {!notas.length && <tr><td colSpan={7} className="muted">Nenhuma NFS-e emitida pelo sistema ainda.</td></tr>}
          </tbody>
        </table>
      </div>

      <h2 style={{ marginTop: 20 }}>Notas informadas nas OS</h2>
      <p className="muted">Ordens de serviço com o número de uma nota emitida fora do sistema.</p>
      <div className="card" style={{ overflowX: "auto", marginTop: 12 }}>
        <ConfigTabela chave="notasfiscais" />
<table>
          <thead><tr><th>OS</th><th>Cliente</th><th>Nota fiscal</th><th>Fechamento</th></tr></thead>
          <tbody>
            {lista.map((o) => (<tr key={o.id}><td><Link href={`/os/${o.id}`}>#{o.number}</Link></td><td>{o.clients?.name}</td><td>{o.external_invoice_number}</td><td>{fmtData(o.closed_at)}</td></tr>))}
            {!lista.length && <tr><td colSpan={4} className="muted">Nenhuma OS com nota informada.</td></tr>}
          </tbody>
        </table>
      </div>
    </main>
  );
}
