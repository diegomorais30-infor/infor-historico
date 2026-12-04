import Link from "next/link";
import { notFound } from "next/navigation";
import { getContexto } from "@/lib/contexto";
import { STATUS_EQUIPAMENTO, TIPOS_MANUTENCAO, fmtData, vazioParaNulo } from "@/lib/format";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { podeEditar } from "@/lib/permissoes";
import QR from "./qr";
import { acharEquipamento, instalar, removerParaEstoque, ESTOQUE_CLIENT_ID } from "@/lib/equip-mov";

async function removerPatrimonio(formData: FormData) {
  "use server";
  const id = String(formData.get("id"));
  const supabase = await createClient();
  await supabase.from("equipment").update({ asset_tag: null }).eq("id", id);
  revalidatePath(`/equipamentos/${id}`);
  redirect(`/equipamentos/${id}`);
}

async function salvarDados(formData: FormData) {
  "use server";
  const id = String(formData.get("id"));
  const supabase = await createClient();
  const g = (k: string) => String(formData.get(k) ?? "").trim();
  const dados = vazioParaNulo({
    client_id: g("client_id"),
    equipment_type: g("equipment_type"),
    brand: g("brand"),
    model: g("model"),
    serial_number: g("serial_number"),
    asset_tag: g("asset_tag"),
    color: g("color"),
    voltage: g("voltage"),
    power: g("power"),
    manufactured_at: g("manufactured_at"),
    location: g("location"),
    installation_date: g("installation_date"),
    next_preventive_date: g("next_preventive_date"),
    status: g("status") === "inactive" ? "inactive" : "active",
    notes: g("notes"),
  });
  if (!dados.client_id) redirect(`/equipamentos/${id}?erro=` + encodeURIComponent("Escolha o cliente."));
  // Avisa em qual cliente o patrimônio/série já está ativo (só quando o valor foi alterado).
  const { data: atual } = await supabase.from("equipment").select("asset_tag, serial_number").eq("id", id).single();
  for (const [campo, rotulo] of [["asset_tag", "patrimônio"], ["serial_number", "nº de série"]] as const) {
    const v = dados[campo] as string | null;
    if (!v || v === (atual as any)?.[campo]) continue;
    const { data: outros } = await supabase.from("equipment").select("id, code, clients(name)").eq(campo, v).neq("id", id).neq("status", "inactive").limit(3);
    if (outros?.length) {
      const o: any = outros[0];
      const msg = `O ${rotulo} ${v} já está ativo em ${o.clients?.name ?? "outro cliente"} (${o.code}). Se a máquina foi trocada, use "🔄 Trocar impressora" na máquina que saiu.`;
      redirect(`/equipamentos/${id}?erro=` + encodeURIComponent(msg));
    }
  }
  const { error } = await supabase.from("equipment").update(dados).eq("id", id);
  if (error) {
    const msg = error.message.includes("equipment_asset_tag_uq") ? "Já existe outro equipamento ativo com esse patrimônio." : error.message;
    redirect(`/equipamentos/${id}?erro=` + encodeURIComponent(msg));
  }
  revalidatePath(`/equipamentos/${id}`);
  redirect(`/equipamentos/${id}?ok=1`);
}

// Troca: a máquina nova assume cliente/contrato da que saiu; a antiga fica inativa e sem contrato. Tudo registrado.
async function trocarImpressora(formData: FormData) {
  "use server";
  const id = String(formData.get("id"));
  const volta = `/equipamentos/${id}`;
  const falha = (m: string) => redirect(`${volta}?erro=` + encodeURIComponent(m));
  const { supabase, perfil } = await getContexto();
  if (!podeEditar(perfil?.role, perfil?.permissions, "equipamentos")) return falha("Sem permissão.");
  const busca = String(formData.get("nova") ?? "").trim();
  if (!busca) return falha("Informe o código, nº de série ou patrimônio da máquina que entrou.");
  const motivo = String(formData.get("motivo") ?? "").trim() || null;

  const { data: velha } = await supabase.from("equipment").select("id, code, client_id, contract_id, vinculo, location, notes, brand, model, status, clients(name)").eq("id", id).single();
  if (!velha) return falha("Equipamento não encontrado.");
  const { data: achadas } = await supabase.from("equipment").select("id, code, client_id, status, brand, model, notes, clients(name)")
    .or(`code.eq.${busca},serial_number.eq.${busca},asset_tag.eq.${busca}`).neq("id", id).limit(5);
  if (!achadas?.length) return falha(`Não encontrei "${busca}". Cadastre a máquina nova em Equipamentos → Novo e tente de novo.`);
  if (achadas.length > 1) return falha(`Encontrei mais de uma máquina com "${busca}". Use o código (ex.: ${achadas[0].code}).`);
  const nova: any = achadas[0];

  const outroCliente = nova.status !== "inactive" && nova.client_id !== velha.client_id;
  if (outroCliente && formData.get("confirmo") !== "on") {
    return falha(`⚠ A máquina ${nova.code} está ATIVA em ${nova.clients?.name ?? "outro cliente"}. Se ela realmente saiu de lá, marque "Confirmo" e envie de novo.`);
  }

  const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
  const dm = hoje.split("-").reverse().join("/");
  const cli: any = (velha as any).clients;
  const { error: e1 } = await supabase.from("equipment").update({
    client_id: velha.client_id, contract_id: velha.contract_id, vinculo: velha.vinculo, location: velha.location,
    status: "active", installation_date: hoje,
    notes: [nova.notes, `${dm}: entrou no lugar de ${velha.code} (${cli?.name ?? "cliente"})${motivo ? " — " + motivo : ""}.`].filter(Boolean).join("\n"),
  }).eq("id", nova.id);
  if (e1) return falha("Não foi possível colocar a máquina nova: " + e1.message);
  const { error: e2 } = await supabase.from("equipment").update({
    status: "inactive", contract_id: null,
    notes: [velha.notes, `${dm}: trocada por ${nova.code}${motivo ? " — " + motivo : ""}.`].filter(Boolean).join("\n"),
  }).eq("id", velha.id);
  if (e2) return falha("A nova entrou, mas a antiga não foi desativada: " + e2.message);

  await supabase.from("equipment_trocas").insert({
    old_equipment_id: velha.id, new_equipment_id: nova.id, client_id: velha.client_id, contract_id: velha.contract_id,
    veio_de_client_id: outroCliente ? nova.client_id : null, motivo,
  });
  revalidatePath("/equipamentos");
  redirect(`/equipamentos/${nova.id}?ok=1`);
}

async function removerDoCliente(formData: FormData) {
  "use server";
  const id = String(formData.get("id"));
  const supabase = await createClient();
  const r = await removerParaEstoque(supabase, id, String(formData.get("motivo") || "").trim() || null);
  revalidatePath(`/equipamentos/${id}`);
  redirect(`/equipamentos/${id}?` + (r.ok ? "ok=1" : "erro=" + encodeURIComponent(r.erro)));
}

async function instalarEmCliente(formData: FormData) {
  "use server";
  const id = String(formData.get("id"));
  const supabase = await createClient();
  const clienteId = String(formData.get("client_id") || "");
  const contratoId = String(formData.get("contract_id") || "") || null;
  if (!clienteId) redirect(`/equipamentos/${id}?erro=` + encodeURIComponent("Escolha o cliente."));
  if (contratoId) {
    const { data: k } = await supabase.from("contracts").select("client_id").eq("id", contratoId).single();
    if (!k || k.client_id !== clienteId) redirect(`/equipamentos/${id}?erro=` + encodeURIComponent("Esse contrato não é do cliente escolhido."));
  }
  const { eq, erro } = await acharEquipamento(supabase, (await supabase.from("equipment").select("code").eq("id", id).single()).data?.code ?? "");
  if (erro || !eq) redirect(`/equipamentos/${id}?erro=` + encodeURIComponent(erro ?? "Equipamento não encontrado."));
  const r = await instalar(supabase, eq, clienteId, contratoId, formData.get("confirmo") === "on", String(formData.get("motivo") || "").trim() || null);
  revalidatePath(`/equipamentos/${id}`);
  redirect(`/equipamentos/${id}?` + (r.ok ? "ok=1" : "erro=" + encodeURIComponent(r.erro)));
}

async function salvarVinculo(formData: FormData) {
  "use server";
  const id = String(formData.get("id"));
  const vinculo = String(formData.get("vinculo")) === "contrato" ? "contrato" : "avulso";
  const contrato = String(formData.get("contract_id") || "") || null;
  const supabase = await createClient();
  // Avulso nunca fica ligado a contrato; contrato escolhido força o vínculo "contrato".
  const upd = vinculo === "avulso" ? { vinculo, contract_id: null } : { vinculo, contract_id: contrato };
  await supabase.from("equipment").update(upd).eq("id", id);
  revalidatePath(`/equipamentos/${id}`);
  redirect(`/equipamentos/${id}`);
}

// Cliente avulso: o código/QR só é liberado quando houver aceite (do cliente ou nosso) para colar a etiqueta.
async function aceitarEtiqueta(formData: FormData) {
  "use server";
  const id = String(formData.get("id"));
  const supabase = await createClient();
  await supabase.from("equipment").update({ label_accepted: true }).eq("id", id);
  revalidatePath(`/equipamentos/${id}`);
  redirect(`/equipamentos/${id}`);
}

// Só administrador; só equipamento de cliente avulso (sem contrato) — não é patrimônio nosso.
async function excluirEquipamento(formData: FormData) {
  "use server";
  const id = String(formData.get("id"));
  const { supabase, perfil } = await getContexto();
  const volta = `/equipamentos/${id}`;
  if (perfil?.role !== "admin") redirect(volta);
  const { data: eq } = await supabase.from("equipment").select("contract_id, vinculo").eq("id", id).single();
  if (!eq || eq.contract_id || eq.vinculo !== "avulso") redirect(`/equipamentos?aviso=${encodeURIComponent("Só é possível excluir equipamentos de clientes avulsos (sem contrato).")}`);
  await supabase.from("os_equipment").delete().eq("equipment_id", id);
  const { error } = await supabase.from("equipment").delete().eq("id", id);
  revalidatePath("/equipamentos");
  redirect(`/equipamentos?aviso=${encodeURIComponent(error ? "Não foi possível excluir: " + error.message : "Equipamento excluído.")}`);
}

export default async function DetalheEquipamento({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const { id } = await params;
  const { erro, ok } = await searchParams;
  const { supabase, perfil } = await getContexto();
  const editar = podeEditar(perfil?.role, perfil?.permissions, "equipamentos");

  const { data: e } = await supabase.from("equipment").select("*,clients(name)").eq("id", id).single();
  if (!e) notFound();
  const { data: emp } = await supabase.from("companies").select("slug").maybeSingle();
  const { data: todosClientes } = editar ? await supabase.from("clients").select("id, name").eq("active", true).order("name").limit(5000) : { data: [] as any[] };
  const { data: contratos } = await supabase
    .from("contracts")
    .select("id, code, contract_number, status, monthly_fee")
    .eq("client_id", (e as any).client_id)
    .order("created_at", { ascending: false });

  const { data: manutencoes } = await supabase
    .from("maintenance")
    .select(
      "*, maintenance_parts(quantity, parts(name, code)), maintenance_files(id, storage_path, file_name, file_type)"
    )
    .eq("equipment_id", id)
    .order("service_date", { ascending: false });

  const lista: any[] = manutencoes ?? [];
  const noEstoque = (e as any).client_id === ESTOQUE_CLIENT_ID;
  const { data: contratosAtivos } = editar && noEstoque ? await supabase.from("contracts").select("id, code, client_id").eq("status", "active").order("code").limit(2000) : { data: [] as any[] };
  const { data: movs } = await supabase.from("equipment_movimentos").select("id, tipo, data, motivo, de:clients!equipment_movimentos_de_client_id_fkey(name), para:clients!equipment_movimentos_para_client_id_fkey(name)").eq("equipment_id", id).order("created_at", { ascending: false }).limit(20);
  const { data: trocas } = await supabase.from("equipment_trocas")
    .select("id, data, motivo, old_equipment_id, new_equipment_id, old:equipment!equipment_trocas_old_equipment_id_fkey(code, brand, model), nova:equipment!equipment_trocas_new_equipment_id_fkey(code, brand, model)")
    .or(`old_equipment_id.eq.${id},new_equipment_id.eq.${id}`).order("data", { ascending: false });

  // Nome dos técnicos (a manutenção guarda só o id)
  const idsTecnicos = [...new Set(lista.map((m) => m.technician_id).filter(Boolean))];
  const nomes: Record<string, string> = {};
  if (idsTecnicos.length) {
    const { data: perfis } = await supabase.from("profiles").select("id, full_name").in("id", idsTecnicos);
    (perfis ?? []).forEach((p: any) => (nomes[p.id] = p.full_name || "Sem nome"));
  }

  // Links temporários (1 hora) para fotos e PDFs
  const caminhos = lista.flatMap((m) => (m.maintenance_files ?? []).map((f: any) => f.storage_path));
  const urls: Record<string, string> = {};
  if (caminhos.length) {
    const { data: assinadas } = await supabase.storage.from("maintenance-files").createSignedUrls(caminhos, 3600);
    (assinadas ?? []).forEach((a: any) => {
      if (a.path && a.signedUrl) urls[a.path] = a.signedUrl;
    });
  }

  return (
    <main className="wrap">
      <Link href="/equipamentos" className="muted">
        ← Equipamentos
      </Link>
      <div className="headrow" style={{ margin: "14px 0 18px" }}>
        <div>
          <div className="muted">{e.code}</div>
          <h1 className="title">
            {e.brand} {e.model}
          </h1>
          <div className="muted">
            {(e as any).clients?.name ?? "—"} · {e.location ?? "—"}
          </div>
          <div style={{ marginTop: 10 }}>
            <span className="badge">{STATUS_EQUIPAMENTO[e.status] ?? e.status}</span>
          </div>
        </div>
        {(e as any).vinculo === "contrato" || (e as any).label_accepted ? (
          <QR code={e.code} token={e.qr_token} tag={e.asset_tag} slug={(emp as any)?.slug ?? null} />
        ) : (
          <div className="card" style={{ maxWidth: 280 }}>
            <b>Equipamento de cliente avulso</b>
            <p className="muted" style={{ margin: "6px 0" }}>O código/QR só é gerado se o cliente (ou a Infor) aceitar colar a etiqueta.</p>
            {editar && (
              <form action={aceitarEtiqueta}>
                <input type="hidden" name="id" value={e.id} />
                <button className="btn primary" type="submit">Aceitou a etiqueta — gerar código</button>
              </form>
            )}
          </div>
        )}
      </div>

      {erro && <div className="error" style={{ marginBottom: 12 }}>{erro}</div>}
      {ok && <div className="badge" style={{ marginBottom: 12 }}>Dados salvos.</div>}
      {editar && (
        <details className="card" style={{ marginBottom: 14 }}>
          <summary style={{ cursor: "pointer", fontWeight: 700 }}>✏️ Editar dados do equipamento (cliente, modelo, série, patrimônio…)</summary>
          <form action={salvarDados} className="grid g3" style={{ marginTop: 12 }}>
            <input type="hidden" name="id" value={e.id} />
            <label className="field" style={{ gridColumn: "span 2" }}>Cliente
              <select name="client_id" defaultValue={e.client_id} required>
                {(todosClientes ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                {!(todosClientes ?? []).some((c: any) => c.id === e.client_id) && <option value={e.client_id}>{(e as any).clients?.name ?? "Cliente atual"}</option>}
              </select>
            </label>
            <label className="field">Tipo
              <select name="equipment_type" defaultValue={e.equipment_type ?? "Impressora"}>
                {["Impressora", "Multifuncional", "Computador", "Notebook", "Scanner", "Outro"].map((t) => <option key={t}>{t}</option>)}
                {e.equipment_type && !["Impressora", "Multifuncional", "Computador", "Notebook", "Scanner", "Outro"].includes(e.equipment_type) && <option>{e.equipment_type}</option>}
              </select>
            </label>
            <label className="field">Marca<input name="brand" defaultValue={e.brand ?? ""} /></label>
            <label className="field">Modelo<input name="model" defaultValue={e.model ?? ""} /></label>
            <label className="field">Nº de série<input name="serial_number" defaultValue={e.serial_number ?? ""} /></label>
            <label className="field">Patrimônio<input name="asset_tag" defaultValue={e.asset_tag ?? ""} /></label>
            <label className="field">Cor<input name="color" defaultValue={(e as any).color ?? ""} /></label>
            <label className="field">Voltagem<input name="voltage" defaultValue={(e as any).voltage ?? ""} /></label>
            <label className="field">Potência<input name="power" defaultValue={(e as any).power ?? ""} /></label>
            <label className="field">Data de fabricação<input name="manufactured_at" type="date" defaultValue={(e as any).manufactured_at ?? ""} /></label>
            <label className="field">Localização<input name="location" defaultValue={e.location ?? ""} /></label>
            <label className="field">Data de instalação<input name="installation_date" type="date" defaultValue={e.installation_date ?? ""} /></label>
            <label className="field">Próxima preventiva<input name="next_preventive_date" type="date" defaultValue={e.next_preventive_date ?? ""} /></label>
            <label className="field">Situação
              <select name="status" defaultValue={e.status === "inactive" ? "inactive" : "active"}>
                <option value="active">Ativo</option>
                <option value="inactive">Inativo</option>
              </select>
            </label>
            <label className="field" style={{ gridColumn: "1/-1" }}>Observações<textarea name="notes" rows={2} defaultValue={e.notes ?? ""} /></label>
            <div style={{ gridColumn: "1/-1" }}><button className="btn primary" type="submit">Salvar dados</button></div>
          </form>
        </details>
      )}

      {editar && e.status !== "inactive" && (
        <details className="card" style={{ marginBottom: 14 }}>
          <summary style={{ cursor: "pointer", fontWeight: 700 }}>🔄 Trocar impressora (esta máquina sai, outra entra)</summary>
          <form action={trocarImpressora} className="grid g3" style={{ marginTop: 12 }}>
            <input type="hidden" name="id" value={e.id} />
            <label className="field" style={{ gridColumn: "span 2" }}>Máquina que entrou (código, nº de série ou patrimônio)<input name="nova" required placeholder="Ex.: EQ-00123 ou nº de série" /></label>
            <label className="field">Motivo (opcional)<input name="motivo" placeholder="Ex.: defeito, upgrade" /></label>
            <label className="field" style={{ gridColumn: "1/-1", flexDirection: "row", alignItems: "center", gap: 8 }}><input type="checkbox" name="confirmo" /> Se a máquina nova estiver ativa em outro cliente, confirmo que ela saiu de lá</label>
            <div className="muted" style={{ gridColumn: "1/-1", fontSize: 13 }}>A nova assume o cliente, o contrato e o local desta. Esta fica inativa e sem contrato. A máquina nova precisa estar cadastrada antes.</div>
            <div style={{ gridColumn: "1/-1" }}><button className="btn primary" type="submit">Confirmar troca</button></div>
          </form>
        </details>
      )}
      {editar && !noEstoque && (
        <details className="card" style={{ marginBottom: 14 }}>
          <summary style={{ cursor: "pointer", fontWeight: 700 }}>↩ Remover impressora do cliente (volta ao estoque)</summary>
          <form action={removerDoCliente} style={{ marginTop: 12, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input type="hidden" name="id" value={e.id} />
            <input name="motivo" placeholder="Motivo (opcional)" style={{ minWidth: 220 }} />
            <button className="btn secondary" type="submit">Remover do cliente</button>
            <span className="muted" style={{ fontSize: 13 }}>Sai do contrato e do cliente e volta para o estoque da Infor.</span>
          </form>
        </details>
      )}
      {editar && noEstoque && (
        <details className="card" style={{ marginBottom: 14 }} open>
          <summary style={{ cursor: "pointer", fontWeight: 700 }}>➕ Instalar esta impressora em um cliente</summary>
          <form action={instalarEmCliente} className="grid g3" style={{ marginTop: 12 }}>
            <input type="hidden" name="id" value={e.id} />
            <label className="field" style={{ gridColumn: "span 2" }}>Cliente
              <select name="client_id" required defaultValue="">
                <option value="">Escolha…</option>
                {(todosClientes ?? []).filter((c: any) => c.id !== ESTOQUE_CLIENT_ID).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="field">Contrato (opcional)
              <select name="contract_id" defaultValue="">
                <option value="">Sem contrato</option>
                {(contratosAtivos ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.code}</option>)}
              </select>
            </label>
            <label className="field" style={{ gridColumn: "1/-1" }}>Motivo (opcional)<input name="motivo" /></label>
            <div className="muted" style={{ gridColumn: "1/-1", fontSize: 13 }}>Atenção: o contrato escolhido deve ser do cliente escolhido.</div>
            <div style={{ gridColumn: "1/-1" }}><button className="btn primary" type="submit">Instalar</button></div>
          </form>
        </details>
      )}
      {(movs ?? []).length > 0 && (
        <div className="card" style={{ marginBottom: 14 }}>
          <b>Movimentações</b>
          {(movs ?? []).map((m: any) => (
            <div key={m.id} className="muted" style={{ marginTop: 6 }}>
              {fmtData(m.data)} · {m.tipo === "instalada" ? "Instalada" : "Removida"}: {m.de?.name ?? "—"} → {m.para?.name ?? "—"}{m.motivo ? ` · ${m.motivo}` : ""}
            </div>
          ))}
        </div>
      )}
      {(trocas ?? []).length > 0 && (
        <div className="card" style={{ marginBottom: 14 }}>
          <b>Histórico de trocas</b>
          {(trocas ?? []).map((t: any) => (
            <div key={t.id} className="muted" style={{ marginTop: 6 }}>
              {fmtData(t.data)} · <Link href={`/equipamentos/${t.old_equipment_id}`}>{t.old?.code} {t.old?.brand} {t.old?.model}</Link> → <Link href={`/equipamentos/${t.new_equipment_id}`}>{t.nova?.code} {t.nova?.brand} {t.nova?.model}</Link>{t.motivo ? ` · ${t.motivo}` : ""}
            </div>
          ))}
        </div>
      )}

      <form action={salvarVinculo} className="card" style={{ marginBottom: 14, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <input type="hidden" name="id" value={e.id} />
        <b>Vínculo:</b>
        <select name="vinculo" defaultValue={(e as any).vinculo ?? "avulso"} disabled={!editar}>
          <option value="contrato">Contrato</option>
          <option value="avulso">Avulso (cliente que presta serviço)</option>
        </select>
        <select name="contract_id" defaultValue={e.contract_id ?? ""} disabled={!editar}>
          <option value="">Sem contrato específico</option>
          {(contratos ?? []).map((c: any) => (
            <option key={c.id} value={c.id}>{c.code ?? `#${c.contract_number}`} · {c.status}</option>
          ))}
        </select>
        {editar && <button className="btn secondary" type="submit">Salvar</button>}
        <span className="muted">
          {(contratos ?? []).length ? "Contratos deste cliente." : "Este cliente não tem contrato cadastrado."} Escolher um contrato marca como “Contrato”; “Avulso” remove a ligação. O histórico de manutenção fica sempre guardado.
        </span>
      </form>

      <div className="grid g4">
        <div className="card">
          <div className="muted">Nº série</div>
          <b>{e.serial_number ?? "—"}</b>
        </div>
        <div className="card">
          <div className="muted">Patrimônio</div>
          <b>{e.asset_tag ?? "—"}</b>
          {editar && e.asset_tag ? (
            <form action={removerPatrimonio} style={{ marginTop: 6 }}>
              <input type="hidden" name="id" value={e.id} />
              <button className="btn secondary" type="submit">Remover patrimônio</button>
            </form>
          ) : null}
        </div>
        <div className="card">
          <div className="muted">Instalação</div>
          <b>{fmtData(e.installation_date)}</b>
        </div>
        <div className="card">
          <div className="muted">Próxima preventiva</div>
          <b>{fmtData(e.next_preventive_date)}</b>
        </div>
      </div>

      {perfil?.role === "admin" && (e as any).vinculo === "avulso" && !e.contract_id && (
        <form action={excluirEquipamento} className="card" style={{ marginTop: 18, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <input type="hidden" name="id" value={e.id} />
          <span className="muted" style={{ flex: 1, minWidth: 220 }}>Máquina de cliente avulso (não é patrimônio da Infor). Excluir apaga também o histórico de manutenções e leituras deste equipamento.</span>
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" name="confirmo" required /> Confirmo</label>
          <button className="btn secondary" type="submit" style={{ color: "#b91c1c" }}>🗑 Excluir equipamento</button>
        </form>
      )}

      <section className="card" style={{ marginTop: 18 }}>
        <div className="headrow">
          <h2 style={{ margin: 0 }}>Histórico de manutenções</h2>
          <Link className="btn primary" href={`/equipamentos/${id}/manutencao/nova`}>
            + Registrar manutenção
          </Link>
        </div>

        <div style={{ marginTop: 16 }}>
          {lista.map((m) => (
            <article className="history" key={m.id}>
              <b>{TIPOS_MANUTENCAO[m.maintenance_type] ?? m.maintenance_type}</b>
              <div className="muted">
                {fmtData(m.service_date)} · O.S. {m.os_number ?? "—"} · Técnico:{" "}
                {m.technician_id ? nomes[m.technician_id] ?? "—" : "—"}
              </div>
              {m.problem_reported && (
                <p>
                  <b>Problema:</b> {m.problem_reported}
                </p>
              )}
              {m.diagnosis && (
                <p>
                  <b>Diagnóstico:</b> {m.diagnosis}
                </p>
              )}
              <p>
                <b>Serviço:</b> {m.service_performed ?? "—"}
              </p>
              {(m.maintenance_parts ?? []).length > 0 && (
                <p>
                  <b>Peças:</b>{" "}
                  {m.maintenance_parts.map((p: any) => `${p.quantity}× ${p.parts?.name ?? "peça"}`).join(", ")}
                </p>
              )}
              {m.observations && <p className="muted">{m.observations}</p>}
              {(m.maintenance_files ?? []).length > 0 && (
                <div className="filesrow">
                  {m.maintenance_files.map((f: any) =>
                    urls[f.storage_path] ? (
                      <a key={f.id} href={urls[f.storage_path]} target="_blank" rel="noreferrer">
                        {f.file_type?.startsWith("image/") ? (
                          <img src={urls[f.storage_path]} alt={f.file_name ?? "foto"} className="thumb" />
                        ) : (
                          <span className="btn secondary">{f.file_name ?? "Arquivo"}</span>
                        )}
                      </a>
                    ) : null
                  )}
                </div>
              )}
            </article>
          ))}
          {!lista.length && <p className="muted">Nenhuma manutenção registrada ainda.</p>}
        </div>
      </section>
    </main>
  );
}
