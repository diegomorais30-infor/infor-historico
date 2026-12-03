import https from "node:https";
import { gzipSync, gunzipSync } from "node:zlib";
import type { Ambiente } from "./dps";

// API da Sefin Nacional (emissão síncrona da NFS-e a partir da DPS assinada).
// A conexão é autenticada com o próprio certificado A1 (mTLS).
export const URL_SEFIN: Record<Ambiente, string> = {
  homologacao: "https://sefin.producaorestrita.nfse.gov.br/SefinNacional",
  producao: "https://sefin.nfse.gov.br/SefinNacional",
};

export type RespostaSefin = {
  ok: boolean;
  status: number;
  chaveAcesso?: string;
  numeroNfse?: string;
  nfseXml?: string;
  erros: { codigo: string; descricao: string }[];
  bruto: unknown;
};

function postJson(url: string, corpo: unknown, pfx: Buffer, senha: string): Promise<{ status: number; texto: string }> {
  const dados = Buffer.from(JSON.stringify(corpo));
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: "POST",
        pfx,
        passphrase: senha,
        headers: { "Content-Type": "application/json", Accept: "application/json", "Content-Length": dados.length },
        timeout: 60_000,
      },
      (res) => {
        const partes: Buffer[] = [];
        res.on("data", (c) => partes.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, texto: Buffer.concat(partes).toString("utf8") }));
      }
    );
    req.on("timeout", () => req.destroy(new Error("Tempo esgotado ao falar com a Sefin Nacional.")));
    req.on("error", reject);
    req.end(dados);
  });
}

function lerErros(j: any): { codigo: string; descricao: string }[] {
  const lista = Array.isArray(j?.erros) ? j.erros : Array.isArray(j?.erro) ? j.erro : j?.erro ? [j.erro] : [];
  return lista.map((e: any) => ({
    codigo: String(e?.Codigo ?? e?.codigo ?? ""),
    descricao: [e?.Descricao ?? e?.descricao, e?.Complemento ?? e?.complemento].filter(Boolean).join(" — ") || JSON.stringify(e),
  }));
}

export async function enviarDps(xmlAssinado: string, ambiente: Ambiente, pfx: Buffer, senha: string): Promise<RespostaSefin> {
  const dpsXmlGZipB64 = gzipSync(Buffer.from(xmlAssinado, "utf8")).toString("base64");
  const { status, texto } = await postJson(`${URL_SEFIN[ambiente]}/nfse`, { dpsXmlGZipB64 }, pfx, senha);

  let j: any = null;
  try {
    j = JSON.parse(texto);
  } catch {
    return { ok: false, status, erros: [{ codigo: String(status), descricao: texto.slice(0, 500) || "Resposta vazia da Sefin." }], bruto: texto.slice(0, 2000) };
  }

  if (j?.chaveAcesso) {
    let nfseXml: string | undefined;
    if (j.nfseXmlGZipB64) {
      try {
        nfseXml = gunzipSync(Buffer.from(j.nfseXmlGZipB64, "base64")).toString("utf8");
      } catch {
        nfseXml = undefined;
      }
    }
    const numeroNfse = nfseXml?.match(/<nNFSe>(\d+)<\/nNFSe>/)?.[1];
    // Guardamos a resposta sem o XML compactado (ele vai separado, já aberto).
    const { nfseXmlGZipB64: _omitido, ...resto } = j;
    return { ok: true, status, chaveAcesso: String(j.chaveAcesso), numeroNfse, nfseXml, erros: [], bruto: resto };
  }

  return { ok: false, status, erros: lerErros(j), bruto: j };
}

function getJson(url: string, pfx: Buffer, senha: string): Promise<{ status: number; texto: string }> {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = https.request(
      { hostname: u.hostname, path: u.pathname + u.search, method: "GET", pfx, passphrase: senha, headers: { Accept: "application/json" }, timeout: 30_000 },
      (res) => {
        const partes: Buffer[] = [];
        res.on("data", (c) => partes.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, texto: Buffer.concat(partes).toString("utf8") }));
      }
    );
    req.on("timeout", () => req.destroy(new Error("Tempo esgotado ao falar com a Sefin Nacional.")));
    req.on("error", reject);
    req.end();
  });
}

// Consulta se uma DPS já virou NFS-e (usado quando o envio caiu sem resposta,
// para não emitir a mesma nota duas vezes).
export async function consultarDps(idDps: string, ambiente: Ambiente, pfx: Buffer, senha: string): Promise<{ encontrada: boolean; chaveAcesso?: string; status: number; bruto: unknown }> {
  const { status, texto } = await getJson(`${URL_SEFIN[ambiente]}/dps/${encodeURIComponent(idDps)}`, pfx, senha);
  let j: any = null;
  try {
    j = JSON.parse(texto);
  } catch {
    j = texto.slice(0, 1000);
  }
  return { encontrada: status === 200 && Boolean(j?.chaveAcesso), chaveAcesso: j?.chaveAcesso ? String(j.chaveAcesso) : undefined, status, bruto: j };
}
