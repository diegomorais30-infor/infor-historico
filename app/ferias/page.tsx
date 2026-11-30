import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import LogoutButton from "../logout-button";

export const dynamic = "force-dynamic";

// Tela exibida enquanto o colaborador está de férias (o acesso ao sistema fica restrito).
export default async function Ferias() {
  const supabase = await createClient();
  const { data: f } = await supabase.rpc("minhas_ferias");
  if (!f) redirect("/dashboard");

  const ferias = f as { nome?: string; inicio: string; fim: string; volta: string };
  const primeiro = (ferias.nome ?? "").trim().split(/\s+/)[0] || "colaborador";
  const data = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });

  return (
    <main className="wrap" style={{ maxWidth: 560 }}>
      <div className="card" style={{ textAlign: "center", padding: "36px 24px", marginTop: 40 }}>
        <div style={{ fontSize: 56, lineHeight: 1 }}>🏖️</div>
        <h1 style={{ marginTop: 14 }}>Boas férias, {primeiro}!</h1>
        <p style={{ fontSize: 17, margin: "12px 0" }}>
          Descanse, aproveite e recarregue as energias. A equipe da Infor Cartuchos agradece o seu empenho! 🌴
        </p>
        <p className="muted">
          Suas férias vão de <b>{data(ferias.inicio)}</b> a <b>{data(ferias.fim)}</b>. Durante esse período o acesso ao sistema fica
          restrito. Ele volta automaticamente em <b>{data(ferias.volta)}</b>.
        </p>
        <div style={{ marginTop: 20 }}>
          <LogoutButton />
        </div>
      </div>
    </main>
  );
}
