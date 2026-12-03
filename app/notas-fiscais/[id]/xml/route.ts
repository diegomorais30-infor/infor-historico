import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Baixa o XML da NFS-e autorizada (ou da DPS assinada, se a nota não tiver XML de retorno).
// O acesso segue as regras do banco: só quem vê o financeiro da própria empresa.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });

  const { data } = await supabase.from("nfse_documents").select("nfse_xml, dps_xml, access_key, series, number").eq("id", id).maybeSingle();
  if (!data) return NextResponse.json({ erro: "não encontrada" }, { status: 404 });
  const xml = data.nfse_xml ?? data.dps_xml;
  if (!xml) return NextResponse.json({ erro: "sem XML" }, { status: 404 });
  const nome = data.access_key ? `NFSe-${data.access_key}.xml` : `DPS-${data.series}-${data.number}.xml`;
  return new NextResponse(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Content-Disposition": `attachment; filename="${nome}"` } });
}
