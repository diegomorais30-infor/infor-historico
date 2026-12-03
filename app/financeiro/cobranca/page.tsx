import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import Link from "next/link";
import { getContexto } from "@/lib/contexto";
import { createClient } from "@/lib/supabase/server";
import { segredosAsaas, ROTULO_COBRANCA } from "@/lib/asaas";
import { fmtData, moeda } from "@/lib/format";

async function salvar(fd: FormData) {
  "use server";
  const { perfil } = await getContexto();
  if (perfil?.role !== "admin") redirect("/dashboard");
  const supabase = await createClient();
  const { error } = await supabase.from("asaas_config").upsert({
    company_id: perfil.company_id,
    ativo: fd.get("ativo") === "on",
    ambiente: fd.get("ambiente") === "producao" ? "producao" : "sandbox",
    multa_pct: Number(String(fd.get("multa_pct") || "2").replace(",", ".")) || 0,
    juros_pct: Number(String(fd.get("juros_pct") || "1").replace(",", ".")) || 0,
    updated_at: new Date().toISOString(),
  });
  if (error) redirect("/financeiro/cobranca?erro=" + encodeURIComponent(error.message));
  revalidatePath("/financeiro/cobranca");
  redirect("/financeiro/cobranca?ok=" + encodeURIComponent("Configuração salva."));
}

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const { perfil } = await getContexto();
  if (perfil?.role !== "admin") redirect("/dashboard");
  const supabase = await createClient();
  const { data: cfg } = await supabase.from("asaas_config").select("*").maybeSingle();
  const { data: cobs } = await supabase.from("asaas_cobrancas").select("id, valor, vencimento, status, tipo, link_fatura, created_at, clients(name)").order("created_at", { ascending: false }).limit(30);
  const seg = segredosAsaas();
  const site = process.env.NEXT_PUBLIC_SITE_URL || "https://inforgest.com.br";

  return (
    <main className="wrap">
      <Link className="muted" href="/financeiro">← Faturas</Link>
      <h1 className="title">Cobrança online (boleto e PIX)</h1>
      {sp.erro && <div className="error">{sp.erro}</div>}
      {sp.ok && <div className="badge">{sp.ok}</div>}

      <div className="card" style={{ margin: "12px 0" }}>
        <b>Situação</b>
        <ul>
          <li>{seg.apiKey ? "✅" : "❌"} Chave do Asaas na Vercel (ASAAS_API_KEY)</li>
          <li>{seg.webhook ? "✅" : "❌"} Senha do aviso de pagamento (ASAAS_WEBHOOK_TOKEN)</li>
          <li>{cfg?.ativo ? "✅" : "❌"} Cobrança ligada aqui</li>
        </ul>
        <div className="muted" style={{ fontSize: 13 }}>
          No Asaas, cadastre o aviso (webhook) em <b>{site}/api/asaas/webhook</b>, com a mesma senha do ASAAS_WEBHOOK_TOKEN, para os eventos de cobrança.
          Quando o cliente pagar, o lançamento é baixado sozinho.
        </div>
      </div>

      <form action={salvar} className="card" style={{ display: "grid", gap: 10, maxWidth: 420 }}>
        <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><input type="checkbox" name="ativo" defaultChecked={!!cfg?.ativo} /> Cobrança online ligada</label>
        <label className="field">Ambiente
          <select name="ambiente" defaultValue={cfg?.ambiente ?? "sandbox"}>
            <option value="sandbox">Teste (sandbox — não cobra de verdade)</option>
            <option value="producao">Produção (cobrança real)</option>
          </select>
        </label>
        <label className="field">Multa por atraso (%)<input name="multa_pct" defaultValue={cfg?.multa_pct ?? 2} /></label>
        <label className="field">Juros ao mês (%)<input name="juros_pct" defaultValue={cfg?.juros_pct ?? 1} /></label>
        <button className="btn">Salvar</button>
      </form>

      <h2 style={{ marginTop: 18 }}>Últimas cobranças</h2>
      <div className="card" style={{ overflowX: "auto" }}>
        <table>
          <thead><tr><th>Cliente</th><th>Valor</th><th>Vence</th><th>Situação</th><th></th></tr></thead>
          <tbody>
            {(cobs ?? []).map((c: any) => (
              <tr key={c.id}>
                <td>{c.clients?.name ?? "—"}</td>
                <td>{moeda(c.valor)}</td>
                <td>{fmtData(c.vencimento)}</td>
                <td>{ROTULO_COBRANCA[c.status] ?? c.status}</td>
                <td>{c.link_fatura && <a href={c.link_fatura} target="_blank" rel="noreferrer">Abrir ↗</a>}</td>
              </tr>
            ))}
            {!cobs?.length && <tr><td colSpan={5} className="muted">Nenhuma cobrança ainda.</td></tr>}
          </tbody>
        </table>
      </div>
    </main>
  );
}
