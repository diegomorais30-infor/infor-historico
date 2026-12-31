import { redirect } from "next/navigation";
import { getContexto } from "@/lib/contexto";

export default async function Page() {
  const { perfil } = await getContexto();
  if (perfil?.role !== "admin") redirect("/dashboard");
  return (
    <main className="wrap">
      <h1 className="title">💾 Backup dos dados</h1>
      <section className="card">
        <p>Baixa uma cópia completa de todas as tabelas do InforGest (clientes, contratos, equipamentos, OS, vendas, financeiro, estoque, equipe e demais) em um único arquivo <b>.json.gz</b>.</p>
        <p><a className="btn" href="/api/backup" download>⬇ Baixar backup agora</a></p>
        <p className="muted">Guarde o arquivo no Google Drive (de preferência em uma pasta só da diretoria). Ele contém dados de clientes e financeiros: não compartilhe.</p>
        <p className="muted">Fica de fora apenas o texto bruto importado do Inforos (coluna &quot;legacy_data&quot;), que é uma cópia original e continua no Inforos. A geração leva alguns segundos.</p>
      </section>
    </main>
  );
}
