import { NextResponse } from "next/server";
import { nddConfigurado, sincronizarNdd } from "@/lib/ndd";

// Chamado pelo agendamento do Vercel (vercel.json → crons), que envia
// "Authorization: Bearer <CRON_SECRET>". Só lê o NDD e grava nas tabelas ndd_*.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const segredo = process.env.CRON_SECRET;
  if (!segredo || req.headers.get("authorization") !== `Bearer ${segredo}`) {
    return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  }
  if (!nddConfigurado()) return NextResponse.json({ erro: "credenciais da NDD não configuradas" }, { status: 503 });
  try {
    const r = await sincronizarNdd("cron");
    return NextResponse.json(r);
  } catch (e: any) {
    return NextResponse.json({ erro: String(e?.message ?? e) }, { status: 502 });
  }
}
