import type { SupabaseClient } from "@supabase/supabase-js";

export const ESTOQUE_CLIENT_ID = "2cc3ace6-9985-4f38-ba12-3bf0b3ee821d"; // INFOR - ESTOQUE / EQUIPAMENTOS PRÓPRIOS

const hoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const br = (d: string) => d.split("-").reverse().join("/");
const juntar = (...p: (string | null | undefined)[]) => p.filter(Boolean).join("\n");

export type Resultado = { ok: true; id: string; codigo: string } | { ok: false; erro: string };

// Acha uma máquina por código, nº de série ou patrimônio (exatamente um resultado).
export async function acharEquipamento(supabase: SupabaseClient, busca: string): Promise<{ eq?: any; erro?: string }> {
  const b = busca.trim().replace(/[,()]/g, "");
  if (!b) return { erro: "Informe o código, nº de série ou patrimônio." };
  const { data } = await supabase.from("equipment").select("id, code, client_id, contract_id, status, notes, clients(name)")
    .or(`code.eq.${b},serial_number.eq.${b},asset_tag.eq.${b}`).limit(5);
  if (!data?.length) return { erro: `Não encontrei "${b}". Cadastre a máquina antes em Equipamentos → Novo.` };
  const ativas = data.filter((e: any) => e.status !== "inactive");
  const lista = ativas.length ? ativas : data;
  if (lista.length > 1) return { erro: `Encontrei mais de uma máquina com "${b}". Use o código (ex.: ${lista[0].code}).` };
  return { eq: lista[0] };
}

// Coloca a máquina num cliente (e contrato). Se estava ativa em OUTRO cliente (que não é o estoque), exige confirmação.
export async function instalar(supabase: SupabaseClient, eq: any, clienteId: string, contratoId: string | null, confirmo: boolean, motivo?: string | null): Promise<Resultado> {
  const veioDeOutro = eq.status !== "inactive" && eq.client_id !== clienteId && eq.client_id !== ESTOQUE_CLIENT_ID;
  if (veioDeOutro && !confirmo) {
    return { ok: false, erro: `⚠ A máquina ${eq.code} está ATIVA em ${eq.clients?.name ?? "outro cliente"}. Se ela realmente saiu de lá, marque "Confirmo" e envie de novo.` };
  }
  const d = hoje();
  const { error } = await supabase.from("equipment").update({
    client_id: clienteId, contract_id: contratoId, vinculo: contratoId ? "contrato" : "avulso", status: "active", installation_date: d,
    notes: juntar(eq.notes, `${br(d)}: instalada no cliente${motivo ? " — " + motivo : ""}.`),
  }).eq("id", eq.id);
  if (error) return { ok: false, erro: error.message };
  await supabase.from("equipment_movimentos").insert({ equipment_id: eq.id, tipo: "instalada", de_client_id: eq.client_id, para_client_id: clienteId, contract_id: contratoId, motivo: motivo ?? null });
  return { ok: true, id: eq.id, codigo: eq.code };
}

// Tira do cliente: volta para o estoque da Infor, sem contrato.
export async function removerParaEstoque(supabase: SupabaseClient, equipId: string, motivo?: string | null): Promise<Resultado> {
  const { data: eq } = await supabase.from("equipment").select("id, code, client_id, contract_id, notes, clients(name)").eq("id", equipId).single();
  if (!eq) return { ok: false, erro: "Equipamento não encontrado." };
  if (eq.client_id === ESTOQUE_CLIENT_ID) return { ok: false, erro: "Esta máquina já está no estoque." };
  const d = hoje();
  const { error } = await supabase.from("equipment").update({
    client_id: ESTOQUE_CLIENT_ID, contract_id: null, vinculo: "avulso", status: "active", location: null,
    notes: juntar(eq.notes, `${br(d)}: removida de ${(eq as any).clients?.name ?? "cliente"} e devolvida ao estoque${motivo ? " — " + motivo : ""}.`),
  }).eq("id", eq.id);
  if (error) return { ok: false, erro: error.message };
  await supabase.from("equipment_movimentos").insert({ equipment_id: eq.id, tipo: "removida", de_client_id: eq.client_id, para_client_id: ESTOQUE_CLIENT_ID, contract_id: eq.contract_id, motivo: motivo ?? null });
  return { ok: true, id: eq.id, codigo: eq.code };
}
