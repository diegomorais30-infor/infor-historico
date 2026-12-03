import forge from "node-forge";

// Certificado digital A1 (e-CNPJ, arquivo .pfx/.p12) usado para assinar a DPS e
// para a conexão segura (mTLS) com a Sefin Nacional.
//
// Fica SÓ em variáveis de ambiente do servidor (Vercel → Settings → Environment Variables):
//   NFSE_CERT_PFX_BASE64  conteúdo do arquivo .pfx em base64
//   NFSE_CERT_SENHA       senha do certificado
// Nunca vai para o banco, para o navegador ou para o repositório.

export type Certificado = {
  pfx: Buffer;
  senha: string;
  chavePem: string;
  certPem: string;
  cnpj: string | null;
  titular: string;
  validoAte: Date;
};

export class ErroCertificado extends Error {}

let cache: Certificado | null = null;

export function certificadoConfigurado() {
  return Boolean(process.env.NFSE_CERT_PFX_BASE64 && process.env.NFSE_CERT_SENHA);
}

export function carregarCertificado(): Certificado {
  if (cache) return cache;
  const b64 = process.env.NFSE_CERT_PFX_BASE64;
  const senha = process.env.NFSE_CERT_SENHA;
  if (!b64 || !senha) throw new ErroCertificado("Certificado A1 não configurado no servidor (NFSE_CERT_PFX_BASE64 e NFSE_CERT_SENHA).");

  const pfx = Buffer.from(b64.replace(/\s+/g, ""), "base64");
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(pfx.toString("binary")));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, senha);
  } catch {
    throw new ErroCertificado("Não foi possível abrir o certificado A1. Confira o arquivo e a senha.");
  }

  const chaves = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ];
  const chave = chaves.find((b) => b.key)?.key;
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? []).map((b) => b.cert).filter(Boolean) as forge.pki.Certificate[];
  if (!chave || !certs.length) throw new ErroCertificado("O arquivo do certificado não tem chave privada ou certificado.");

  // O certificado do titular é o que corresponde à chave privada.
  const modulo = (chave as forge.pki.rsa.PrivateKey).n?.toString(16);
  const cert = certs.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n?.toString(16) === modulo) ?? certs[0];

  const cn = String(cert.subject.getField("CN")?.value ?? "");
  // e-CNPJ ICP-Brasil: CN = "RAZAO SOCIAL:12345678000199"
  const cnpj = cn.match(/:(\d{14})\b/)?.[1] ?? null;

  cache = {
    pfx,
    senha,
    chavePem: forge.pki.privateKeyToPem(chave),
    certPem: forge.pki.certificateToPem(cert),
    cnpj,
    titular: cn.split(":")[0] || cn,
    validoAte: cert.validity.notAfter,
  };
  return cache;
}

// Resumo seguro para mostrar na tela (sem chave nem senha).
export function resumoCertificado(): { ok: true; titular: string; cnpj: string | null; validoAte: string; vencido: boolean } | { ok: false; erro: string } {
  try {
    const c = carregarCertificado();
    return { ok: true, titular: c.titular, cnpj: c.cnpj, validoAte: c.validoAte.toISOString(), vencido: c.validoAte.getTime() < Date.now() };
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : "Erro ao ler o certificado." };
  }
}
