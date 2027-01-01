import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { enviarArquivo, gerarBackupLegado, gerarBackupPrincipal, limparAntigos, tokenDeAcesso } from "@/lib/backup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function igual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// Envia os backups ao Google Drive. Chamado toda semana pela Vercel (CRON_SECRET) ou pelo botão "Enviar agora" (administrador).
export async function GET(req: NextRequest) {
  const segredo = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  let liberado = !!segredo && igual(auth, `Bearer ${segredo}`);
  if (!liberado) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      const { data: pf } = await supabase.from("profiles").select("role").eq("id", user.id).single();
      liberado = pf?.role === "admin";
    }
  }
  if (!liberado) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });

  const db = createAdminClient();
  const { data: cfgs } = await db.from("backup_drive").select("company_id, refresh_token, folder_id");
  if (!cfgs?.length) return NextResponse.json({ erro: "Google Drive não conectado" }, { status: 400 });

  const dia = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const resultados: any[] = [];
  for (const c of cfgs) {
    try {
      const token = await tokenDeAcesso(c.refresh_token);
      const a = await enviarArquivo(token, c.folder_id!, `inforgest-backup-${dia}.json.gz`, await gerarBackupPrincipal(db));
      const b = await enviarArquivo(token, c.folder_id!, `inforgest-textos-inforos-${dia}.jsonl.gz`, await gerarBackupLegado(db));
      await limparAntigos(token, c.folder_id!, "inforgest-backup-", 8);
      await limparAntigos(token, c.folder_id!, "inforgest-textos-inforos-", 3);
      const txt = `Enviado: ${a.name} (${a.size} bytes) e ${b.name} (${b.size} bytes)`;
      await db.from("backup_drive").update({ ultimo_envio: new Date().toISOString(), ultimo_resultado: txt }).eq("company_id", c.company_id);
      resultados.push({ ok: true, txt });
    } catch (e: any) {
      const txt = "Erro: " + String(e?.message ?? e);
      await db.from("backup_drive").update({ ultimo_resultado: txt }).eq("company_id", c.company_id);
      resultados.push({ ok: false, txt });
    }
  }
  return NextResponse.json({ resultados });
}
