import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

// Mantém a sessão do Supabase renovada e protege as telas internas.
// Públicas: /login, /cadastro e a página do QR code (/e/...).
function ehPublica(path: string) {
  return path === "/login" || path === "/esqueci-senha" || path === "/auth/callback" || path === "/cadastro" || path.startsWith("/e/") || path.startsWith("/p/") || path.startsWith("/orcamento/") || path === "/manifest.webmanifest" || path === "/sw.js" || path === "/api/push/chamado" || path === "/api/push/painel" || path === "/api/whatsapp/webhook" || path === "/api/asaas/webhook" || path === "/api/backup/auto";
}

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // getClaims confere o token localmente (sem ir ao Supabase a cada clique)
  const { data: cl } = await (supabase.auth as any).getClaims();
  const user: any = cl?.claims ? { id: cl.claims.sub, user_metadata: cl.claims.user_metadata ?? {} } : null;

  const path = request.nextUrl.pathname;

  if (!user && !ehPublica(path)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  // Conta criada pelo administrador: obriga a trocar a senha provisória no primeiro acesso
  if (user && (user.user_metadata as any)?.must_change_password && path !== "/trocar-senha" && !path.startsWith("/api/")) {
    const url = request.nextUrl.clone();
    url.pathname = "/trocar-senha";
    url.search = "";
    return NextResponse.redirect(url);
  }

  // Colaborador de férias: sem acesso até o fim das férias (o banco também não entrega nenhum dado).
  if (user && !ehPublica(path) && path !== "/ferias" && !path.startsWith("/api/") && !path.startsWith("/auth/")) {
    const marca = `ok:${user.id}`;
    if (request.cookies.get("ferias_chk")?.value !== marca) {
      const { data: f } = await supabase.rpc("minhas_ferias");
      if (f) {
        const url = request.nextUrl.clone();
        url.pathname = "/ferias";
        url.search = "";
        return NextResponse.redirect(url);
      }
      response.cookies.set("ferias_chk", marca, { maxAge: 300, httpOnly: true, sameSite: "lax", secure: true, path: "/" });
    }
  }

  if (user && path === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
