import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { getContexto } from "@/lib/contexto";
import { ESCOPO_DRIVE, googleConfigurado, siteUrl } from "@/lib/backup";

export const dynamic = "force-dynamic";

// Começa a conexão com o Google Drive (só administrador).
export async function GET() {
  const { perfil } = await getContexto();
  if (perfil?.role !== "admin") return NextResponse.json({ erro: "não autorizado" }, { status: 403 });
  if (!googleConfigurado()) return NextResponse.redirect(`${siteUrl()}/backup?erro=` + encodeURIComponent("Faltam GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET na Vercel."));
  const state = randomBytes(16).toString("hex");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID!);
  url.searchParams.set("redirect_uri", `${siteUrl()}/api/backup/drive/callback`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", ESCOPO_DRIVE);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  const res = NextResponse.redirect(url.toString());
  res.cookies.set("bk_state", state, { maxAge: 600, httpOnly: true, sameSite: "lax", secure: true, path: "/api/backup/drive" });
  return res;
}
