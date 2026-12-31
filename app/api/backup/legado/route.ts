import { NextResponse } from "next/server";
import { Readable } from "stream";
import { createGzip } from "zlib";
import { getContexto } from "@/lib/contexto";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Cópia dos textos originais importados do Inforos (coluna legacy_data). Só administrador.
// Sai em partes (uma linha por registro) e é enviada aos poucos, porque o conjunto é muito grande.
const TABELAS = ["catalog_services", "clients", "equipment", "finance_entries", "parts", "sale_items", "sales", "service_orders"];
const LOTE = 60;

export async function GET() {
  const { perfil } = await getContexto();
  if (perfil?.role !== "admin") return NextResponse.json({ erro: "não autorizado" }, { status: 403 });

  const db = createAdminClient();
  const gz = createGzip({ level: 6 });

  (async () => {
    try {
      for (const t of TABELAS) {
        for (let off = 0; ; off += LOTE) {
          const { data, error } = await db.rpc("backup_legado", { p: t, off, lim: LOTE });
          if (error) {
            if (!gz.write(JSON.stringify({ tabela: t, erro: error.message }) + "\n")) await new Promise((r) => gz.once("drain", r));
            break;
          }
          const linhas = (data as { id: string; legacy_data: unknown }[]) ?? [];
          for (const l of linhas) {
            if (l.legacy_data == null) continue;
            const ok = gz.write(JSON.stringify({ tabela: t, id: l.id, legacy_data: l.legacy_data }) + "\n");
            if (!ok) await new Promise((r) => gz.once("drain", r));
          }
          if (linhas.length < LOTE) break;
        }
      }
    } catch (e: any) {
      gz.write(JSON.stringify({ erro: String(e?.message ?? e) }) + "\n");
    } finally {
      gz.end();
    }
  })();

  const dia = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  return new Response(Readable.toWeb(gz) as unknown as ReadableStream, {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="inforgest-textos-inforos-${dia}.jsonl.gz"`,
      "Cache-Control": "no-store",
    },
  });
}
