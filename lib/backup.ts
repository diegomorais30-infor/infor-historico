import { gzipSync, createGzip } from "zlib";
import type { SupabaseClient } from "@supabase/supabase-js";

// ---------- Geração dos arquivos de backup ----------

export async function gerarBackupPrincipal(db: SupabaseClient): Promise<Buffer> {
  const { data: lista, error } = await db.rpc("backup_tabelas");
  if (error || !Array.isArray(lista)) throw new Error(error?.message ?? "falha ao listar tabelas");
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
  const corpo = JSON.stringify({ sistema: "InforGest", gerado_em: new Date().toISOString(), linhas_por_tabela: contagem, falhas, tabelas });
  return gzipSync(Buffer.from(corpo, "utf8"));
}

const TABELAS_LEGADO = ["catalog_services", "clients", "equipment", "finance_entries", "parts", "sale_items", "sales", "service_orders"];

export async function gerarBackupLegado(db: SupabaseClient): Promise<Buffer> {
  const gz = createGzip({ level: 6 });
  const partes: Buffer[] = [];
  gz.on("data", (c: Buffer) => partes.push(c));
  const fim = new Promise<void>((res, rej) => { gz.on("end", () => res()); gz.on("error", rej); });
  const LOTE = 60;
  for (const t of TABELAS_LEGADO) {
    for (let off = 0; ; off += LOTE) {
      const { data, error } = await db.rpc("backup_legado", { p: t, off, lim: LOTE });
      if (error) { gz.write(JSON.stringify({ tabela: t, erro: error.message }) + "\n"); break; }
      const linhas = (data as { id: string; legacy_data: unknown }[]) ?? [];
      for (const l of linhas) {
        if (l.legacy_data == null) continue;
        gz.write(JSON.stringify({ tabela: t, id: l.id, legacy_data: l.legacy_data }) + "\n");
      }
      if (linhas.length < LOTE) break;
    }
  }
  gz.end();
  await fim;
  return Buffer.concat(partes);
}

// ---------- Google Drive (OAuth com a conta do dono, escopo drive.file) ----------

export const ESCOPO_DRIVE = "https://www.googleapis.com/auth/drive.file";

export function siteUrl() {
  return process.env.NEXT_PUBLIC_SITE_URL || "https://inforgest.com.br";
}

export function googleConfigurado() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export async function trocarCodigo(code: string) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: `${siteUrl()}/api/backup/drive/callback`,
      grant_type: "authorization_code",
    }),
  });
  const j: any = await r.json();
  if (!r.ok) throw new Error(j?.error_description || j?.error || "falha ao conectar com o Google");
  return j as { access_token: string; refresh_token?: string };
}

export async function tokenDeAcesso(refresh: string) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      refresh_token: refresh,
      grant_type: "refresh_token",
    }),
  });
  const j: any = await r.json();
  if (!r.ok) throw new Error(j?.error_description || j?.error || "Google recusou a renovação do acesso");
  return j.access_token as string;
}

export async function criarPasta(token: string, nome: string) {
  const r = await fetch("https://www.googleapis.com/drive/v3/files?fields=id", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: nome, mimeType: "application/vnd.google-apps.folder" }),
  });
  const j: any = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || "falha ao criar a pasta no Drive");
  return j.id as string;
}

export async function enviarArquivo(token: string, pastaId: string, nome: string, conteudo: Buffer) {
  const limite = "infor" + Math.random().toString(36).slice(2);
  const meta = JSON.stringify({ name: nome, parents: [pastaId] });
  const corpo = Buffer.concat([
    Buffer.from(`--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${limite}\r\nContent-Type: application/gzip\r\n\r\n`),
    conteudo,
    Buffer.from(`\r\n--${limite}--`),
  ]);
  const r = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${limite}` },
    body: new Uint8Array(corpo),
  });
  const j: any = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || "falha ao enviar arquivo ao Drive");
  return j as { id: string; name: string; size: string };
}

// Mantém só os N arquivos mais recentes de cada tipo (pelo prefixo do nome) na pasta.
export async function limparAntigos(token: string, pastaId: string, prefixo: string, manter: number) {
  const q = encodeURIComponent(`'${pastaId}' in parents and name contains '${prefixo}' and trashed = false`);
  const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime desc&pageSize=100&fields=files(id,name)`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const j: any = await r.json();
  if (!r.ok) return;
  for (const f of (j.files ?? []).slice(manter)) {
    await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  }
}
