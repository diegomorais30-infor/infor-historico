"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

export type SuprimentoNdd = { chave: string; tipo: string; cor: string; produto: string; carga: number | null; acabando: boolean; termino: string | null };
export type ImpressoraNdd = {
  id: string;
  modelo: string;
  serie: string;
  patrimonio: string;
  conexao: string;
  endereco: string;
  monitorada: boolean;
  ultimoContador: string | null;
  suprimentos: SuprimentoNdd[];
};
export type ClienteNdd = { id: string; nome: string; cidade: string; impressoras: ImpressoraNdd[] };

type Situacao = "critico" | "atencao" | "ok" | "sem";

// Regras combinadas com o Diego (04/12/2026), pelo menor toner do cliente:
// Crítico abaixo de 10%, Atenção de 10% a 25%, OK acima de 25%.
const CRITICO = 10;
const ATENCAO = 25;

const NOMES: Record<Situacao, string> = { critico: "Crítico", atencao: "Atenção", ok: "OK", sem: "Sem impressora monitorada" };
const ORDEM: Record<Situacao, number> = { critico: 0, atencao: 1, ok: 2, sem: 3 };

const ehToner = (s: SuprimentoNdd) => /toner|tinta|ink|cartucho/i.test(s.tipo);
const nivel = (c: number | null) => (c === null ? "" : c < CRITICO ? "n-critico" : c <= ATENCAO ? "n-atencao" : "n-ok");
const fmtData = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Som gerado no próprio navegador (sem arquivo): "aviso" = dois bipes suaves, "alerta" = três bipes graves.
function tocar(tipo: "aviso" | "alerta") {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    const notas = tipo === "alerta" ? [440, 330, 440] : [880, 1175];
    notas.forEach((f, k) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = tipo === "alerta" ? "square" : "sine";
      o.frequency.value = f;
      const t = ctx.currentTime + k * 0.22;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.21);
    });
    setTimeout(() => ctx.close(), 1200);
  } catch {}
}

function menorToner(i: ImpressoraNdd) {
  const t = i.suprimentos.filter((s) => ehToner(s) && s.carga !== null);
  return t.length ? t.reduce((a, s) => (s.carga! < a.carga! ? s : a)) : null;
}

function resumir(c: ClienteNdd) {
  const imps = c.impressoras
    .map((i) => ({ i, toner: menorToner(i) }))
    .sort((a, b) => (a.toner?.carga ?? 999) - (b.toner?.carga ?? 999));
  const menor = imps.find((x) => x.toner)?.toner?.carga ?? null;
  const situacao: Situacao = !imps.length ? "sem" : menor !== null && menor < CRITICO ? "critico" : menor !== null && menor <= ATENCAO ? "atencao" : "ok";
  return { ...c, imps, menor, situacao };
}

export default function PainelNdd({ clientes }: { clientes: ClienteNdd[] }) {
  const [filtro, setFiltro] = useState<"ativos" | Situacao | "todos">("ativos");
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<string | null>(null);
  const router = useRouter();
  const lista = useMemo(
    () => clientes.map(resumir).sort((a, b) => ORDEM[a.situacao] - ORDEM[b.situacao] || (a.menor ?? 999) - (b.menor ?? 999) || a.nome.localeCompare(b.nome)),
    [clientes]
  );

  // Para TV: recarrega os dados a cada 5 minutos sem precisar mexer na tela.
  useEffect(() => {
    const t = setInterval(() => router.refresh(), 5 * 60 * 1000);
    return () => clearInterval(t);
  }, [router]);
  // Avisos: compara com a última vez que esta tela viu os dados (guardado no navegador)
  // e toca um som quando entra/sai impressora ou um cliente muda de situação.
  const [somLigado, setSomLigado] = useState(false);
  const [avisos, setAvisos] = useState<{ id: number; texto: string; tipo: "novo" | "saiu" | "pior" | "melhor" }[]>([]);
  useEffect(() => {
    setSomLigado(localStorage.getItem("ndd-som") === "1");
  }, []);
  useEffect(() => {
    const atual = {
      impressoras: Object.fromEntries(lista.flatMap((c) => c.impressoras.map((i) => [i.id, `${i.modelo}${i.patrimonio ? ` · Pat. ${i.patrimonio}` : ""} (${c.nome})`]))),
      situacao: Object.fromEntries(lista.map((c) => [c.id, c.situacao])),
      nomes: Object.fromEntries(lista.map((c) => [c.id, c.nome])),
    };
    let antes: typeof atual | null = null;
    try { antes = JSON.parse(localStorage.getItem("ndd-ultimo") || "null"); } catch {}
    localStorage.setItem("ndd-ultimo", JSON.stringify(atual));
    if (!antes) return;
    const novos: { texto: string; tipo: "novo" | "saiu" | "pior" | "melhor" }[] = [];
    for (const [id, nome] of Object.entries(atual.impressoras)) if (!antes.impressoras?.[id]) novos.push({ tipo: "novo", texto: `Nova impressora: ${nome}` });
    for (const [id, nome] of Object.entries(antes.impressoras ?? {})) if (!atual.impressoras[id]) novos.push({ tipo: "saiu", texto: `Impressora retirada: ${nome}` });
    for (const [id, st] of Object.entries(atual.situacao)) {
      const st0 = antes.situacao?.[id] as Situacao | undefined;
      if (st0 && st0 !== st) {
        const pior = ORDEM[st as Situacao] < ORDEM[st0];
        novos.push({ tipo: pior ? "pior" : "melhor", texto: `${atual.nomes[id]}: ${NOMES[st0]} → ${NOMES[st as Situacao]}` });
      }
    }
    if (!novos.length) return;
    const base = Date.now();
    setAvisos((a) => [...novos.map((n, k) => ({ ...n, id: base + k })), ...a].slice(0, 12));
    if (localStorage.getItem("ndd-som") === "1") tocar(novos.some((n) => n.tipo === "pior" || n.tipo === "saiu") ? "alerta" : "aviso");
  }, [lista]);
  const alternarSom = () => {
    const v = !somLigado;
    setSomLigado(v);
    localStorage.setItem("ndd-som", v ? "1" : "0");
    if (v) tocar("aviso"); // o navegador só libera som depois de um clique
  };

  const telaCheia = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  };

  const conta = (s: Situacao) => lista.filter((c) => c.situacao === s).length;
  const criticos = lista.filter((c) => c.situacao === "critico");
  const totalImp = lista.reduce((t, c) => t + c.impressoras.length, 0);
  const acabando = lista.reduce((t, c) => t + c.impressoras.reduce((u, i) => u + i.suprimentos.filter((s) => s.acabando).length, 0), 0);

  const q = norm(busca.trim());
  const visiveis = lista.filter(
    (c) => (filtro === "todos" || (filtro === "ativos" ? c.situacao !== "sem" : c.situacao === filtro)) && (!q || norm(`${c.nome} ${c.cidade}`).includes(q))
  );
  const sel = aberto ? lista.find((c) => c.id === aberto) : null;

  const reposicao = lista
    .flatMap((c) => c.impressoras.flatMap((i) => i.suprimentos.filter((s) => ehToner(s) && s.carga !== null && s.carga <= ATENCAO).map((s) => ({ c, i, s }))))
    .sort((a, b) => a.s.carga! - b.s.carga!);

  const chip = (k: typeof filtro, rot: string, n?: number) => (
    <button type="button" className={"ndd-chip" + (filtro === k ? " on" : "")} onClick={() => setFiltro(k)} aria-pressed={filtro === k}>
      {rot}
      {n !== undefined && <span className="ndd-chip-n">{n}</span>}
    </button>
  );

  return (
    <>
      {criticos.length > 0 && (
        <div className="ndd-alerta" role="alert">
          <span className="ndd-alerta-ico" aria-hidden>⚠</span>
          <div>
            <b>{criticos.length === 1 ? "1 cliente com toner crítico: " : `${criticos.length} clientes com toner crítico: `}</b>
            {criticos.map((c, k) => (
              <span key={c.id}>
                <button type="button" onClick={() => setAberto(c.id)}>
                  {c.nome} ({c.menor}%)
                </button>
                {k < criticos.length - 1 ? ", " : ". Pedir reposição."}
              </span>
            ))}
          </div>
        </div>
      )}

      {avisos.length > 0 && (
        <section className="ndd-avisos" aria-live="polite">
          <div className="ndd-avisos-h">
            <b>Mudanças desde a última atualização</b>
            <button type="button" className="ndd-link" onClick={() => setAvisos([])}>Limpar</button>
          </div>
          {avisos.map((a) => (
            <div key={a.id} className={"ndd-aviso " + a.tipo}>{a.texto}</div>
          ))}
        </section>
      )}

      <section className="ndd-kpis">
        <div className="card"><div className="muted">Clientes no NDD</div><div className="ndd-big">{lista.length}</div></div>
        <div className="card"><div className="muted">Com impressora monitorada</div><div className="ndd-big">{lista.length - conta("sem")}</div></div>
        <div className="card"><div className="muted">Impressoras</div><div className="ndd-big">{totalImp}</div></div>
        <div className="card ndd-k-crit"><div className="muted">Críticos (&lt;{CRITICO}%)</div><div className="ndd-big">{conta("critico")}</div></div>
        <div className="card ndd-k-aten"><div className="muted">Atenção ({CRITICO}–{ATENCAO}%)</div><div className="ndd-big">{conta("atencao")}</div></div>
        <div className="card"><div className="muted">Suprimentos acabando (NDD)</div><div className="ndd-big">{acabando}</div></div>
      </section>

      <div className="ndd-barra">
        <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente ou cidade…" aria-label="Buscar cliente" />
        <div className="ndd-chips">
          {chip("ativos", "Com impressora")}
          {chip("critico", "Crítico", conta("critico"))}
          {chip("atencao", "Atenção", conta("atencao"))}
          {chip("ok", "OK", conta("ok"))}
          {chip("sem", "Sem impressora", conta("sem"))}
          {chip("todos", "Todos")}
        </div>
        <button type="button" className="btn secondary" onClick={alternarSom} aria-pressed={somLigado}>{somLigado ? "🔔 Som ligado" : "🔕 Ativar som"}</button>
        <button type="button" className="btn secondary" onClick={telaCheia}>⛶ Tela cheia (TV)</button>
      </div>
      <p className="muted ndd-legenda">
        Crítico: algum toner abaixo de {CRITICO}%. Atenção: menor toner entre {CRITICO}% e {ATENCAO}%. OK: acima de {ATENCAO}%. Clique no cliente para ver os detalhes.
      </p>

      <section className="ndd-grid">
        {visiveis.map((c) => (
          <button type="button" key={c.id} className={`ndd-card st-${c.situacao}`} onClick={() => setAberto(c.id)}>
            <span className="ndd-nome">{c.nome}</span>
            {c.cidade && <span className="muted ndd-cidade">{c.cidade}</span>}
            <span className={`ndd-tag st-${c.situacao}`}>{NOMES[c.situacao]}</span>
            {c.imps.length > 0 && (
              <span className="ndd-plist">
                {c.imps.map(({ i, toner }, k) => (
                  <span className="ndd-pitem" key={i.id}>
                    <span className="ndd-row">
                      <span className="ndd-pnome">
                        {i.modelo}
                        {i.patrimonio ? ` · Pat. ${i.patrimonio}` : ""}
                      </span>
                      <b className={nivel(toner?.carga ?? null)}>{toner ? `${toner.carga}%` : "sem leitura"}</b>
                    </span>
                    {toner && (
                      <span className="ndd-meter">
                        <i className={nivel(toner.carga)} style={{ width: `${Math.max(2, toner.carga!)}%` }} />
                      </span>
                    )}
                    {toner && c.imps.length > 1 && k === 0 && (
                      <span className="ndd-prox">▲ Próxima a acabar{toner.termino ? ` · previsão ${fmtData(toner.termino)}` : ""}</span>
                    )}
                  </span>
                ))}
              </span>
            )}
          </button>
        ))}
        {!visiveis.length && <p className="muted">Nenhum cliente com esse filtro.</p>}
      </section>

      {sel && (
        <div className="ndd-fundo" onClick={() => setAberto(null)}>
          <section className="card ndd-detalhe" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={sel.nome}>
            <div className="headrow">
              <div>
                <h2 style={{ margin: 0 }}>{sel.nome}</h2>
                <div className="muted">
                  {sel.cidade ? `${sel.cidade} · ` : ""}
                  {NOMES[sel.situacao]}
                </div>
              </div>
              <button type="button" className="btn secondary" onClick={() => setAberto(null)}>Fechar</button>
            </div>
            <h3>Impressoras</h3>
            <div style={{ overflowX: "auto" }}>
              <table className="table">
                <thead><tr><th>Modelo</th><th>Série</th><th>Patrimônio</th><th>Conexão</th><th>Computador / IP</th><th>Último contador</th></tr></thead>
                <tbody>
                  {sel.impressoras.map((i) => (
                    <tr key={i.id}>
                      <td>{i.modelo}</td><td>{i.serie || "—"}</td><td>{i.patrimonio || "—"}</td><td>{i.conexao || "—"}</td><td>{i.endereco || "—"}</td>
                      <td>{i.ultimoContador ? new Date(i.ultimoContador).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—"}</td>
                    </tr>
                  ))}
                  {!sel.impressoras.length && <tr><td colSpan={6} className="muted">Nenhuma impressora monitorada para este cliente.</td></tr>}
                </tbody>
              </table>
            </div>
            <h3>Suprimentos</h3>
            <div style={{ overflowX: "auto" }}>
              <table className="table">
                <thead><tr><th>Impressora</th><th>Tipo</th><th>Cor</th><th>Produto</th><th>Carga</th><th>Término previsto</th><th>Acabando (NDD)</th></tr></thead>
                <tbody>
                  {sel.impressoras.flatMap((i) =>
                    [...i.suprimentos].sort((a, b) => (a.carga ?? 999) - (b.carga ?? 999)).map((s) => (
                      <tr key={i.id + s.chave}>
                        <td>{i.modelo}{i.patrimonio ? ` · Pat. ${i.patrimonio}` : ""}</td><td>{s.tipo || "—"}</td><td>{s.cor || "—"}</td><td>{s.produto || "—"}</td>
                        <td className={ehToner(s) ? "ndd-t" + nivel(s.carga) : ""}>{s.carga === null ? "—" : `${s.carga}%`}</td>
                        <td>{fmtData(s.termino)}</td><td>{s.acabando ? "Sim" : "Não"}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      <section className="card" style={{ marginTop: 16 }}>
        <h2 style={{ marginTop: 0 }}>Reposição: toners em {ATENCAO}% ou menos</h2>
        <div style={{ overflowX: "auto" }}>
          <table className="table">
            <thead><tr><th>Cliente</th><th>Impressora</th><th>Cor</th><th>Produto</th><th>Carga</th><th>Término previsto</th></tr></thead>
            <tbody>
              {reposicao.map(({ c, i, s }) => (
                <tr key={i.id + s.chave}>
                  <td><button type="button" className="ndd-link" onClick={() => setAberto(c.id)}>{c.nome}</button></td>
                  <td>{i.modelo}{i.patrimonio ? ` · Pat. ${i.patrimonio}` : ""}</td><td>{s.cor || "—"}</td><td>{s.produto || "—"}</td>
                  <td className={"ndd-t" + nivel(s.carga)}>{s.carga}%</td><td>{fmtData(s.termino)}</td>
                </tr>
              ))}
              {!reposicao.length && <tr><td colSpan={6} className="muted">Nenhum toner em {ATENCAO}% ou menos.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
