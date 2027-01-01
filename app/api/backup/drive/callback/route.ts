import { NextResponse, type NextRequest } from "next/server";
import { getContexto } from "@/lib/contexto";
import { createAdminClient } from "@/lib/supabase/admin";
import { criarPasta, siteUrl, tokenDeAcesso, trocarCodigo } from "@/lib/backup";

export const dynamic = "force-dynamic";

function volta(msg: string, erro = false) {
  return NextResponse.redirect(`${siteUrl()}/backup?${erro ? "erro" : "ok"}=` + encodeURIComponent(msg));
}

// Volta do Google: guarda a autorização e cria a pasta "InforGest - Backups" no Drive.
export async function GET(req: NextRequest) {
  const { perfil, user } = await getContexto();
  if (perfil?.role !== "admin") return NextResponse.json({ erro: "não autorizado" }, { status: 403 });
  const p = req.nextUrl.searchParams;
  if (p.get("error")) return volta("Conexão cancelada no Google.", true);
  const state = p.get("state");
  if (!state || state !== req.cookies.get("bk_state")?.value) return volta("Conexão inválida (tente de novo).", true);
  const code = p.get("code");
  if (!code) return volta("O Google não devolveu o código.", true);
  try {
    const tk = await trocarCodigo(code);
    if (!tk.refresh_token) return volta("O Google não liberou o acesso permanente. Tente de novo.", true);
    const acesso = await tokenDeAcesso(tk.refresh_token);
    const pasta = await criarPasta(acesso, "InforGest - Backups");
    const db = createAdminClient();
    const { error } = await db.from("backup_drive").upsert({
      company_id: perfil.company_id,
      refresh_token: tk.refresh_token,
      folder_id: pasta,
      conectado_por: user.id,
      conectado_em: new Date().toISOString(),
    });
    if (error) return volta(error.message, true);
    return volta("Google Drive conectado. Pasta \"InforGest - Backups\" criada.");
  } catch (e: any) {
    return volta(String(e?.message ?? e), true);
  }
}
