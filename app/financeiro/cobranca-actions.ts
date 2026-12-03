"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getContexto } from "@/lib/contexto";
import { podeEditar } from "@/lib/permissoes";
import { hojeBR } from "@/lib/format";
import { asaas } from "@/lib/asaas";

// Gera a cobrança (boleto, PIX ou os dois) de um lançamento de receita pendente.
export async function gerarCobranca(fd: FormData) {
  const volta = String(fd.get("volta") || "/financeiro");
  const erro = (m: string) => redirect(volta + (volta.includes("?") ? "&" : "?") + "erro=" + encodeURIComponent(m));
  const { supabase, perfil } = await getContexto();
  if (!podeEditar(perfil?.role, (perfil as any)?.permissions, "financeiro")) return erro("Sem permissão para cobrar.");

  const id = String(fd.get("id") || "");
  const tipo = ["BOLETO", "PIX", "UNDEFINED"].includes(String(fd.get("tipo"))) ? String(fd.get("tipo")) : "UNDEFINED";

  const { data: cfg } = await supabase.from("asaas_config").select("*").maybeSingle();
  if (!cfg?.ativo) return erro("A cobrança online está desligada. Ative em Financeiro → Cobrança online.");
  const ambiente = cfg.ambiente === "producao" ? "producao" : "sandbox";

  const { data: e } = await supabase.from("finance_entries").select("id, kind, description, amount, due_date, paid_at, client_id").eq("id", id).single();
  if (!e || e.kind !== "receita") return erro("Lançamento não encontrado ou não é uma receita.");
  if (e.paid_at) return erro("Este lançamento já está pago.");
  if (!e.client_id) return erro("Este lançamento não tem cliente. Edite e escolha o cliente antes de cobrar.");

  const { data: ja } = await supabase.from("asaas_cobrancas").select("id").eq("entry_id", id).in("status", ["PENDING", "OVERDUE", "CONFIRMED"]).limit(1);
  if (ja?.length) return erro("Já existe uma cobrança em aberto para este lançamento.");

  const { data: c } = await supabase.from("clients").select("id, name, document, email, mobile, phone, cep, street_number, asaas_customer_id").eq("id", e.client_id).single();
  if (!c) return erro("Cliente não encontrado.");

  let customer = c.asaas_customer_id as string | null;
  if (!customer) {
    const doc = String(c.document ?? "").replace(/\D/g, "");
    if (doc.length !== 11 && doc.length !== 14) return erro(`O cliente "${c.name}" precisa ter CPF ou CNPJ válido para gerar boleto/PIX.`);
    const r = await asaas<any>(ambiente, "POST", "/customers", {
      name: c.name,
      cpfCnpj: doc,
      email: c.email || undefined,
      mobilePhone: String(c.mobile || c.phone || "").replace(/\D/g, "") || undefined,
      postalCode: String(c.cep ?? "").replace(/\D/g, "") || undefined,
      addressNumber: c.street_number || undefined,
      externalReference: c.id,
      notificationDisabled: true,
    });
    if (!r.ok) return erro("Asaas (cliente): " + r.erro);
    customer = r.dados.id as string;
    await supabase.from("clients").update({ asaas_customer_id: customer }).eq("id", c.id);
  }

  const hoje = hojeBR();
  const venc = e.due_date && e.due_date > hoje ? e.due_date : hoje;
  const p = await asaas<any>(ambiente, "POST", "/payments", {
    customer,
    billingType: tipo,
    value: Number(e.amount),
    dueDate: venc,
    description: String(e.description ?? "Cobrança").slice(0, 500),
    externalReference: e.id,
    fine: Number(cfg.multa_pct) > 0 ? { value: Number(cfg.multa_pct) } : undefined,
    interest: Number(cfg.juros_pct) > 0 ? { value: Number(cfg.juros_pct) } : undefined,
  });
  if (!p.ok) return erro("Asaas (cobrança): " + p.erro);

  let pix: string | null = null;
  if (tipo !== "BOLETO") {
    const q = await asaas<any>(ambiente, "GET", `/payments/${p.dados.id}/pixQrCode`);
    if (q.ok) pix = q.dados.payload ?? null;
  }

  const { error } = await supabase.from("asaas_cobrancas").insert({
    entry_id: e.id,
    client_id: c.id,
    asaas_id: p.dados.id,
    tipo,
    valor: Number(e.amount),
    vencimento: venc,
    status: p.dados.status ?? "PENDING",
    link_fatura: p.dados.invoiceUrl ?? null,
    link_boleto: p.dados.bankSlipUrl ?? null,
    pix_payload: pix,
  });
  if (error) return erro("A cobrança foi criada no Asaas, mas não foi salva aqui: " + error.message);

  revalidatePath("/financeiro");
  redirect(volta + (volta.includes("?") ? "&" : "?") + "ok=" + encodeURIComponent("Cobrança gerada. Use o link para enviar ao cliente."));
}
