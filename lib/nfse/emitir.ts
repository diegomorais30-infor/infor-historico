import type { SupabaseClient } from "@supabase/supabase-js";
import { montarDps, ErroDps, type Ambiente, type DadosDps } from "./dps";
import { assinarDps } from "./assinatura";
import { carregarCertificado, ErroCertificado } from "./certificado";
import { enviarDps, consultarDps } from "./sefin";

export type PedidoEmissao = {
  clientId: string;
  serviceTypeId: string;
  valor: number;
  competencia: string; // AAAA-MM-DD
  descricao?: string;
  invoiceId?: string | null;
};

export type ResultadoEmissao = { ok: true; documentoId: string; chaveAcesso: string; numeroNfse?: string } | { ok: false; erro: string; documentoId?: string };

const so = (v: unknown) => String(v ?? "").replace(/\D/g, "");

// Produção só com liberação explícita no servidor, para não emitir nota de verdade por engano.
export function producaoLiberada() {
  return process.env.NFSE_PERMITIR_PRODUCAO === "sim";
}

async function reservarNumero(supabase: SupabaseClient, configId: string): Promise<{ serie: string; numero: number }> {
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const { data: c, error } = await supabase.from("nfse_config").select("rps_series, rps_next").eq("id", configId).single();
    if (error || !c) throw new Error("Não foi possível ler a numeração da DPS.");
    const numero = Math.max(1, Number(c.rps_next) || 1);
    const { data: ok } = await supabase
      .from("nfse_config")
      .update({ rps_next: numero + 1, updated_at: new Date().toISOString() })
      .eq("id", configId)
      .eq("rps_next", c.rps_next)
      .select("id");
    if (ok?.length) return { serie: so(c.rps_series) || "1", numero };
  }
  throw new Error("Outra emissão está usando a numeração. Tente de novo.");
}

export async function emitirNfse(supabase: SupabaseClient, companyId: string, pedido: PedidoEmissao): Promise<ResultadoEmissao> {
  const { data: cfg } = await supabase.from("nfse_config").select("*").maybeSingle();
  if (!cfg) return { ok: false, erro: "Preencha as Configurações de NF antes de emitir." };

  const ambiente: Ambiente = cfg.environment === "producao" ? "producao" : "homologacao";
  if (ambiente === "producao" && !producaoLiberada()) {
    return { ok: false, erro: "Emissão em produção está bloqueada neste servidor. Use o ambiente de homologação." };
  }

  const [{ data: empresa }, { data: cliente }, { data: tipo }] = await Promise.all([
    supabase.from("companies").select("document, email, phone, municipal_registration").eq("id", companyId).single(),
    supabase.from("clients").select("name, document, email, phone, mobile, cep, address, street_number, complement, neighborhood, municipal_code, municipal_registration").eq("id", pedido.clientId).single(),
    supabase.from("nfse_service_types").select("*").eq("id", pedido.serviceTypeId).single(),
  ]);
  if (!empresa) return { ok: false, erro: "Empresa não encontrada." };
  if (!cliente) return { ok: false, erro: "Cliente não encontrado." };
  if (!tipo || !tipo.active) return { ok: false, erro: "Tipo de serviço não encontrado ou inativo." };

  let cert;
  try {
    cert = carregarCertificado();
  } catch (e) {
    return { ok: false, erro: e instanceof ErroCertificado ? e.message : "Erro ao ler o certificado." };
  }
  if (cert.validoAte.getTime() < Date.now()) return { ok: false, erro: "O certificado A1 está vencido." };
  if (cert.cnpj && so(empresa.document) && cert.cnpj !== so(empresa.document)) {
    return { ok: false, erro: "O certificado A1 é de outro CNPJ, diferente do cadastro da empresa." };
  }

  const descricao = (pedido.descricao?.trim() || tipo.description || tipo.name || "").trim();
  const base: Omit<DadosDps, "serie" | "numero"> = {
    ambiente,
    emissao: new Date(),
    competencia: pedido.competencia,
    prestador: {
      cnpj: so(empresa.document),
      inscricaoMunicipal: cfg.municipal_registration || empresa.municipal_registration,
      codigoMunicipio: so(cfg.ibge_code),
      telefone: empresa.phone,
      email: empresa.email,
      opSimpNac: (["1", "2", "3"].includes(cfg.simples_option) ? cfg.simples_option : "3") as "1" | "2" | "3",
      regApTribSN: cfg.simples_option === "3" ? ((cfg.simples_regime || "1") as "1" | "2" | "3") : null,
      regEspTrib: cfg.special_regime || "0",
    },
    tomador: {
      documento: so(cliente.document),
      nome: cliente.name ?? "",
      inscricaoMunicipal: cliente.municipal_registration,
      endereco: {
        codigoMunicipio: so(cliente.municipal_code),
        cep: so(cliente.cep),
        logradouro: cliente.address ?? "",
        numero: cliente.street_number ?? "",
        complemento: cliente.complement,
        bairro: cliente.neighborhood ?? "",
      },
      telefone: cliente.mobile || cliente.phone,
      email: cliente.email,
    },
    servico: {
      codigoTributacaoNacional: so(tipo.national_code),
      codigoTributacaoMunicipal: so(tipo.municipal_code) || null,
      codigoNbs: so(tipo.nbs_code) || null,
      descricao,
      valor: Math.round(pedido.valor * 100) / 100,
      issRetido: Boolean(tipo.iss_withheld),
    },
  };

  // Confere tudo antes de gastar um número da DPS.
  try {
    montarDps({ ...base, serie: "1", numero: 1 });
  } catch (e) {
    return { ok: false, erro: e instanceof ErroDps ? e.message : "Dados inválidos para a nota." };
  }

  const { serie, numero } = await reservarNumero(supabase, cfg.id);
  const { id: dpsId, xml } = montarDps({ ...base, serie, numero });
  const assinado = assinarDps(xml, cert.chavePem, cert.certPem);

  const { data: doc, error: errIns } = await supabase
    .from("nfse_documents")
    .insert({
      client_id: pedido.clientId,
      invoice_id: pedido.invoiceId ?? null,
      service_type_id: pedido.serviceTypeId,
      environment: ambiente,
      series: serie,
      number: numero,
      dps_id: dpsId,
      competence: pedido.competencia,
      amount: base.servico.valor,
      description: descricao,
      status: "pendente",
      dps_xml: assinado,
    })
    .select("id")
    .single();
  if (errIns || !doc) return { ok: false, erro: "Não foi possível registrar a nota: " + (errIns?.message ?? "erro desconhecido") };

  try {
    const r = await enviarDps(assinado, ambiente, cert.pfx, cert.senha);
    if (r.ok && r.chaveAcesso) {
      await supabase
        .from("nfse_documents")
        .update({ status: "autorizada", access_key: r.chaveAcesso, nfse_number: r.numeroNfse ?? null, nfse_xml: r.nfseXml ?? null, response: r.bruto, error_message: null, updated_at: new Date().toISOString() })
        .eq("id", doc.id);
      return { ok: true, documentoId: doc.id, chaveAcesso: r.chaveAcesso, numeroNfse: r.numeroNfse };
    }
    const msg = r.erros.map((e) => (e.codigo ? `${e.codigo}: ${e.descricao}` : e.descricao)).join(" | ") || `Sefin respondeu HTTP ${r.status}.`;
    await supabase.from("nfse_documents").update({ status: "rejeitada", response: r.bruto, error_message: msg, updated_at: new Date().toISOString() }).eq("id", doc.id);
    return { ok: false, erro: "Nota rejeitada: " + msg, documentoId: doc.id };
  } catch (e) {
    // Sem resposta: a DPS pode ter sido processada. Fica "erro" até consultar a situação.
    const msg = (e instanceof Error ? e.message : "Falha de comunicação") + " — consulte a situação antes de emitir de novo.";
    await supabase.from("nfse_documents").update({ status: "erro", error_message: msg, updated_at: new Date().toISOString() }).eq("id", doc.id);
    return { ok: false, erro: msg, documentoId: doc.id };
  }
}

// Para notas que ficaram sem resposta: pergunta à Sefin se a DPS virou NFS-e.
export async function consultarSituacao(supabase: SupabaseClient, documentoId: string): Promise<{ ok: boolean; mensagem: string }> {
  const { data: doc } = await supabase.from("nfse_documents").select("id, dps_id, environment, status").eq("id", documentoId).single();
  if (!doc) return { ok: false, mensagem: "Nota não encontrada." };
  if (doc.status === "autorizada") return { ok: true, mensagem: "Nota já autorizada." };
  let cert;
  try {
    cert = carregarCertificado();
  } catch (e) {
    return { ok: false, mensagem: e instanceof Error ? e.message : "Erro no certificado." };
  }
  try {
    const r = await consultarDps(doc.dps_id, doc.environment as Ambiente, cert.pfx, cert.senha);
    if (r.encontrada && r.chaveAcesso) {
      await supabase.from("nfse_documents").update({ status: "autorizada", access_key: r.chaveAcesso, response: r.bruto, error_message: null, updated_at: new Date().toISOString() }).eq("id", doc.id);
      return { ok: true, mensagem: "A DPS foi processada: nota autorizada." };
    }
    if (r.status === 404) {
      if (doc.status === "erro") {
        await supabase.from("nfse_documents").update({ status: "rejeitada", error_message: "DPS não encontrada na Sefin: não virou nota. Pode emitir de novo.", updated_at: new Date().toISOString() }).eq("id", doc.id);
      }
      return { ok: true, mensagem: "A DPS não foi processada pela Sefin. Pode emitir de novo." };
    }
    return { ok: false, mensagem: `Sefin respondeu HTTP ${r.status}. Tente mais tarde.` };
  } catch (e) {
    return { ok: false, mensagem: e instanceof Error ? e.message : "Falha de comunicação." };
  }
}
