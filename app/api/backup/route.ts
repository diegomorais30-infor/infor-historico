import { NextResponse } from "next/server";
import { gzipSync } from "zlib";
import { getContexto } from "@/lib/contexto";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Backup completo dos dados (todas as tabelas) em um arquivo .json.gz. Só administrador.
// O texto bruto importado do Inforos (coluna legacy_data) fica de fora: pesa mais de 130 MB e não cabe num download.
export async function GET() {
  const { perfil } = await getContexto();
  if (perfil?.role !== "admin") return NextResponse.json({ erro: "não autorizado" }, { status: 403 });

  const db = createAdminClient();
  const { data: lista, error } = await db.rpc("backup_tabelas");
  if (error || !Array.isArray(lista)) return NextResponse.json({ erro: error?.message ?? "falha ao listar tabelas" }, { status: 500 });

  const tabelas: Record<string, unknown> = {};
  const contagem: Record<string, number> = {};
  const falhas: Record<string, string> = {};
  const fila = [...(lista as string[])];
  async function trabalhador() {
    for (let t = fila.shift(); t; t = fila.shift()) {
      const { data, error: e } = await db.rpc("backup_tabela", { p: t });
      if (e) { falhas[t] = e.message; continue; }
      tabelas[t] = data;
      contagem[t] = Array.isArray(data) ? data.length : 0;
    }
  }
  await Promise.all([trabalhador(), trabalhador(), trabalhador(), trabalhador()]);

  const agora = new Date();
  const corpo = JSON.stringify({ sistema: "InforGest", gerado_em: agora.toISOString(), linhas_por_tabela: contagem, falhas, tabelas });
  const gz = gzipSync(Buffer.from(corpo, "utf8"));
  const dia = new Date(agora.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  return new NextResponse(new Uint8Array(gz), {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="inforgest-backup-${dia}.json.gz"`,
      "Cache-Control": "no-store",
    },
  });
}
