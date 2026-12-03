// Montagem do XML da DPS (Declaração de Prestação de Serviço) do padrão nacional da NFS-e.
// Layout: DPS_v1.01.xsd (Sistema Nacional NFS-e). Ordem dos elementos segue o XSD.

export const NS_NFSE = "http://www.sped.fazenda.gov.br/nfse";
export const VERSAO_DPS = "1.01";
export const VER_APLIC = "InforGest-1.0";

export type Ambiente = "homologacao" | "producao";

export type DadosDps = {
  ambiente: Ambiente;
  emissao: Date;
  competencia: string; // AAAA-MM-DD
  serie: string;
  numero: number;
  prestador: {
    cnpj: string;
    inscricaoMunicipal?: string | null;
    codigoMunicipio: string; // IBGE 7 dígitos (cLocEmi e local da prestação)
    telefone?: string | null;
    email?: string | null;
    opSimpNac: "1" | "2" | "3";
    regApTribSN?: "1" | "2" | "3" | null;
    regEspTrib: string;
  };
  tomador: {
    documento: string; // CPF (11) ou CNPJ (14)
    nome: string;
    inscricaoMunicipal?: string | null;
    endereco?: {
      codigoMunicipio: string;
      cep: string;
      logradouro: string;
      numero: string;
      complemento?: string | null;
      bairro: string;
    } | null;
    telefone?: string | null;
    email?: string | null;
  };
  servico: {
    codigoTributacaoNacional: string; // 6 dígitos
    codigoTributacaoMunicipal?: string | null; // 3 dígitos
    codigoNbs?: string | null; // 9 dígitos
    descricao: string;
    valor: number;
    issRetido: boolean;
  };
};

export class ErroDps extends Error {}

const so = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

function esc(v: string) {
  return v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // remove caracteres de controle que o XML não aceita
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

const limpa = (v: string, max: number) => esc(v.replace(/\s+/g, " ").trim().slice(0, max));

// Data/hora no fuso de Brasília (UTC-3), formato exigido: AAAA-MM-DDThh:mm:ss-03:00.
export function dataHoraBrasilia(d: Date) {
  const b = new Date(d.getTime() - 3 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${b.getUTCFullYear()}-${p(b.getUTCMonth() + 1)}-${p(b.getUTCDate())}T${p(b.getUTCHours())}:${p(b.getUTCMinutes())}:${p(b.getUTCSeconds())}-03:00`;
}

// "DPS" + município (7) + tipo de inscrição (1=CPF, 2=CNPJ) + inscrição (14) + série (5) + número (15)
export function idDps(codigoMunicipio: string, cnpj: string, serie: string, numero: number) {
  return `DPS${so(codigoMunicipio).padStart(7, "0")}2${so(cnpj).padStart(14, "0")}${so(serie).padStart(5, "0")}${String(numero).padStart(15, "0")}`;
}

// Confere os dados antes de montar; devolve a lista de problemas em português.
export function validarDps(d: DadosDps): string[] {
  const e: string[] = [];
  if (so(d.prestador.cnpj).length !== 14) e.push("CNPJ da empresa inválido (cadastro da empresa).");
  if (!/^\d{7}$/.test(so(d.prestador.codigoMunicipio))) e.push("Código IBGE do município da empresa não configurado (Configurações de NF).");
  if (!/^\d{1,5}$/.test(so(d.serie))) e.push("Série da DPS inválida (até 5 dígitos).");
  if (!Number.isInteger(d.numero) || d.numero < 1 || d.numero >= 1e15) e.push("Número da DPS inválido.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.competencia)) e.push("Competência inválida.");
  if (d.prestador.opSimpNac === "3" && !d.prestador.regApTribSN) e.push("Regime de apuração do Simples não informado.");
  const doc = so(d.tomador.documento);
  if (doc.length !== 11 && doc.length !== 14) e.push("CPF/CNPJ do cliente inválido ou não cadastrado.");
  if (!d.tomador.nome.trim()) e.push("Nome do cliente vazio.");
  if (!/^\d{6}$/.test(so(d.servico.codigoTributacaoNacional))) e.push("Código de tributação nacional do serviço deve ter 6 dígitos (Tipos de serviço).");
  if (d.servico.codigoTributacaoMunicipal && !/^\d{3}$/.test(so(d.servico.codigoTributacaoMunicipal))) e.push("Desdobramento municipal deve ter 3 dígitos (Tipos de serviço).");
  if (d.servico.codigoNbs && !/^\d{9}$/.test(so(d.servico.codigoNbs))) e.push("Código NBS deve ter 9 dígitos (Tipos de serviço).");
  if (!d.servico.descricao.trim()) e.push("Descrição do serviço vazia.");
  if (!(d.servico.valor > 0)) e.push("Valor do serviço deve ser maior que zero.");
  return e;
}

export function montarDps(d: DadosDps): { id: string; xml: string } {
  const problemas = validarDps(d);
  if (problemas.length) throw new ErroDps(problemas.join(" "));

  const id = idDps(d.prestador.codigoMunicipio, d.prestador.cnpj, d.serie, d.numero);
  const t = (tag: string, v: string) => `<${tag}>${v}</${tag}>`;
  const p = d.prestador;
  const tom = d.tomador;
  const s = d.servico;
  const doc = so(tom.documento);
  const im = so(p.inscricaoMunicipal);

  let prest = t("CNPJ", so(p.cnpj));
  if (p.inscricaoMunicipal?.trim()) prest += t("IM", im ? im.padStart(15, "0").slice(-15) : limpa(p.inscricaoMunicipal, 15));
  if (so(p.telefone).length >= 6) prest += t("fone", so(p.telefone).slice(0, 20));
  if (p.email?.trim()) prest += t("email", limpa(p.email, 80));
  prest += "<regTrib>" + t("opSimpNac", p.opSimpNac);
  if (p.opSimpNac === "3") prest += t("regApTribSN", p.regApTribSN ?? "1");
  prest += t("regEspTrib", p.regEspTrib || "0") + "</regTrib>";

  let toma = t(doc.length === 11 ? "CPF" : "CNPJ", doc);
  if (so(tom.inscricaoMunicipal)) toma += t("IM", so(tom.inscricaoMunicipal).slice(0, 15));
  toma += t("xNome", limpa(tom.nome, 300));
  const en = tom.endereco;
  if (en && /^\d{7}$/.test(so(en.codigoMunicipio)) && /^\d{8}$/.test(so(en.cep)) && en.logradouro?.trim() && en.bairro?.trim()) {
    toma += "<end><endNac>" + t("cMun", so(en.codigoMunicipio)) + t("CEP", so(en.cep)) + "</endNac>";
    toma += t("xLgr", limpa(en.logradouro, 255)) + t("nro", limpa(en.numero?.trim() || "S/N", 60));
    if (en.complemento?.trim()) toma += t("xCpl", limpa(en.complemento, 156));
    toma += t("xBairro", limpa(en.bairro, 60)) + "</end>";
  }
  if (so(tom.telefone).length >= 6) toma += t("fone", so(tom.telefone).slice(0, 20));
  if (tom.email?.trim() && /^\S+@\S+\.\S+$/.test(tom.email.trim())) toma += t("email", limpa(tom.email, 80));

  let cServ = t("cTribNac", so(s.codigoTributacaoNacional));
  if (s.codigoTributacaoMunicipal) cServ += t("cTribMun", so(s.codigoTributacaoMunicipal));
  cServ += t("xDescServ", limpa(s.descricao, 2000));
  if (s.codigoNbs) cServ += t("cNBS", so(s.codigoNbs));

  const valores =
    "<valores>" +
    "<vServPrest>" + t("vServ", s.valor.toFixed(2)) + "</vServPrest>" +
    "<trib>" +
    "<tribMun>" + t("tribISSQN", "1") + t("tpRetISSQN", s.issRetido ? "2" : "1") + "</tribMun>" +
    // indTotTrib = 0: não informar valor estimado de tributos (Decreto 8.264/2014)
    "<totTrib>" + t("indTotTrib", "0") + "</totTrib>" +
    "</trib>" +
    "</valores>";

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<DPS xmlns="${NS_NFSE}" versao="${VERSAO_DPS}">` +
    `<infDPS Id="${id}">` +
    t("tpAmb", d.ambiente === "producao" ? "1" : "2") +
    t("dhEmi", dataHoraBrasilia(d.emissao)) +
    t("verAplic", VER_APLIC) +
    t("serie", so(d.serie)) +
    t("nDPS", String(d.numero)) +
    t("dCompet", d.competencia) +
    t("tpEmit", "1") +
    t("cLocEmi", so(p.codigoMunicipio)) +
    "<prest>" + prest + "</prest>" +
    "<toma>" + toma + "</toma>" +
    "<serv><locPrest>" + t("cLocPrestacao", so(p.codigoMunicipio)) + "</locPrest><cServ>" + cServ + "</cServ></serv>" +
    valores +
    `</infDPS></DPS>`;

  return { id, xml };
}
