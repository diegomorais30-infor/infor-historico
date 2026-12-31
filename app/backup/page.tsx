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
        <p className="muted">Este arquivo não inclui os textos originais importados do Inforos (são muito grandes); eles saem no segundo arquivo abaixo. A geração leva alguns segundos.</p>
      </section>
      <section className="card">
        <h2>Textos originais do Inforos</h2>
        <p>Cópia completa dos dados originais que vieram do Inforos (ordens de serviço, vendas, clientes, equipamentos, peças e financeiro). Como o acesso ao Inforos acabou, <b>esta é a única cópia desses textos</b>.</p>
        <p><a className="btn" href="/api/backup/legado" download>⬇ Baixar textos do Inforos</a></p>
        <p className="muted">É um arquivo grande e a geração pode levar alguns minutos: espere o download terminar sem fechar a página. Use um computador com boa internet.</p>
      </section>
    </main>
  );
}
