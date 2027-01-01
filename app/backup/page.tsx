import { redirect } from "next/navigation";
import { getContexto } from "@/lib/contexto";
import { createAdminClient } from "@/lib/supabase/admin";
import { googleConfigurado } from "@/lib/backup";
import { fmtData } from "@/lib/format";

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const { perfil } = await getContexto();
  if (perfil?.role !== "admin") redirect("/dashboard");
  const { data: drive } = await createAdminClient().from("backup_drive").select("conectado_em, ultimo_envio, ultimo_resultado").eq("company_id", perfil.company_id).maybeSingle();
  const google = googleConfigurado();
  return (
    <main className="wrap">
      <h1 className="title">💾 Backup dos dados</h1>
      {sp.ok && <div className="os-ok">{sp.ok}</div>}
      {sp.erro && <div className="card" style={{ borderColor: "#dc2626", color: "#991b1b" }}>{sp.erro}</div>}

      <section className="card">
        <h2>☁️ Envio automático para o Google Drive</h2>
        {drive ? (
          <>
            <p>✅ Conectado. Todo <b>domingo de madrugada</b> o sistema envia os dois arquivos para a pasta <b>&quot;InforGest - Backups&quot;</b> no seu Drive (mantém os 8 últimos backups e os 3 últimos textos do Inforos).</p>
            <p className="muted">Último envio: {drive.ultimo_envio ? fmtData(drive.ultimo_envio) : "ainda não houve"}{drive.ultimo_resultado ? ` — ${drive.ultimo_resultado}` : ""}</p>
            <p><a className="btn" href="/api/backup/auto" target="_blank">☁️ Enviar agora (leva alguns minutos)</a> <a className="btn" href="/api/backup/drive/conectar">Reconectar Google</a></p>
          </>
        ) : google ? (
          <>
            <p>Conecte a conta Google onde os backups devem ficar. O sistema só enxerga a pasta que ele mesmo cria.</p>
            <p><a className="btn" href="/api/backup/drive/conectar">🔗 Conectar Google Drive</a></p>
          </>
        ) : (
          <p className="muted">Falta configurar na Vercel as chaves <b>GOOGLE_CLIENT_ID</b> e <b>GOOGLE_CLIENT_SECRET</b>. Depois disso o botão de conectar aparece aqui.</p>
        )}
      </section>

      <section className="card">
        <h2>Baixar manualmente</h2>
        <p>Cópia completa de todas as tabelas do InforGest (clientes, contratos, equipamentos, OS, vendas, financeiro, estoque, equipe e demais) em um único arquivo <b>.json.gz</b>.</p>
        <p><a className="btn" href="/api/backup" download>⬇ Baixar backup agora</a></p>
        <p className="muted">Este arquivo não inclui os textos originais importados do Inforos (são muito grandes); eles saem no download abaixo. Contém dados de clientes e financeiros: não compartilhe.</p>
        <h3>Textos originais do Inforos</h3>
        <p>Cópia dos dados originais que vieram do Inforos (OS, vendas, clientes, equipamentos, peças e financeiro). Como o acesso ao Inforos acabou, <b>esta é a única cópia desses textos</b>.</p>
        <p><a className="btn" href="/api/backup/legado" download>⬇ Baixar textos do Inforos</a></p>
        <p className="muted">Arquivo grande: a geração pode levar alguns minutos. Espere o download terminar sem fechar a página.</p>
      </section>
    </main>
  );
}
