import { useMemo, useState } from "react";
import { ArrowLeft, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Eye, Pencil, Plus, RotateCcw, Trash2, UserPlus } from "lucide-react";
import VARDoDiaDRSO from "./VARDoDiaDRSO.jsx";
import { ordenarRegistrosPorAntiguidade } from "../../utils/hierarquiaPolicial.js";
import { voluntariedadeBloqueada } from "../../utils/drsoAvailability.js";

const dataBR = (valor) => valor ? String(valor).split("-").reverse().join("/") : "—";
const horaBR = (valor) => String(valor || "").slice(0, 5);
const chavePessoa = (id, externo = false) => `${externo ? "externo" : "local"}:${id}`;
const chaveVinculo = (item) => item.chave_policial || chavePessoa(item.policial_externo_id || item.policial_id, Boolean(item.policial_externo_id));
const statusBR = (status) => status === "fechada" ? "Fechada" : "Aberta";
const faixaHora = (escala) => `${horaBR(escala.horario_inicio)}–${horaBR(escala.horario_fim)}`;

export default function EscalasWorkspaceDRSO({
  escalas = [], vinculos = [], disponibilidades = [], policiais = [], varDisponibilidades, varVinculos, varPoliciais, usuarioId, gerenciar = false, pessoal = false, consultarVar = false, consultarPreVar = false, refreshToken = 0,
  carregando = false, diaSelecionado, setDiaSelecionado, executando = false, executar, editarEscala, iniciarNovaEscala,
  policiaisEncontrados, policialDireto, setPolicialDireto, funcoesPorEscala, policialDoVinculo,
}) {
  const [selecionadaId, setSelecionadaId] = useState("");
  const [mostrarEscalas, setMostrarEscalas] = useState(true);
  const [mostrarVar, setMostrarVar] = useState(true);
  const [mobileDetalhe, setMobileDetalhe] = useState(false);
  const escalasOrdenadas = useMemo(() => escalas.slice().sort((a, b) => `${a.data_servico}|${a.horario_inicio}|${a.id}`.localeCompare(`${b.data_servico}|${b.horario_inicio}|${b.id}`)), [escalas]);
  const escalasFiltradas = useMemo(() => escalasOrdenadas.filter((item) => item.data_servico === diaSelecionado), [escalasOrdenadas, diaSelecionado]);
  const selecionadaIdAtual = escalasFiltradas.some((item) => item.id === selecionadaId) ? selecionadaId : "";
  const escala = escalasFiltradas.find((item) => item.id === selecionadaIdAtual);
  const grupos = useMemo(() => {
    const porData = new Map();
    for (const item of escalasFiltradas) {
      if (!porData.has(item.data_servico)) porData.set(item.data_servico, []);
      porData.get(item.data_servico).push(item);
    }
    return [...porData.entries()];
  }, [escalasFiltradas]);
  const policiaisPorId = useMemo(() => new Map(policiais.map((item) => [item.id, item])), [policiais]);
  const equipe = useMemo(() => {
    if (!escala) return [];
    const unicos = new Map();
    for (const item of vinculos) {
      if (item.escala_id !== escala.id || !["selecionado", "desistencia_solicitada"].includes(item.status)) continue;
      const chave = chaveVinculo(item);
      if (!unicos.has(chave)) unicos.set(chave, item);
    }
    return ordenarRegistrosPorAntiguidade([...unicos.values()], (item) => policialDoVinculo(item) || {});
  }, [escala, vinculos, policialDoVinculo]);
  const selecionados = equipe.filter((item) => item.status === "selecionado").length;
  const buscarPessoa = (id) => policiaisPorId.get(id);

  const escalasDoDia = escalas.filter((item) => item.data_servico === diaSelecionado);
  const alterarDia = (data) => {
    setSelecionadaId("");
    setDiaSelecionado(data);
  };
  const moverDia = (delta) => {
    const data = new Date(`${diaSelecionado}T12:00:00Z`);
    data.setUTCDate(data.getUTCDate() + delta);
    alterarDia(data.toISOString().slice(0, 10));
  };
  const controles = <section aria-label="Navegação DRSO por data" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3 drso-dark:border-slate-700 drso-dark:bg-slate-900 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 drso-dark:text-slate-300"><CalendarDays aria-hidden="true" className="h-4 w-4"/>Data</span>
        <button type="button" aria-label="Dia anterior" onClick={() => moverDia(-1)} className="grid min-h-10 min-w-10 place-items-center rounded-lg border border-slate-300 drso-dark:border-slate-600 drso-dark:text-slate-100"><ChevronLeft className="h-4 w-4"/></button>
        <input aria-label="Dia, mês e ano das escalas" type="date" value={diaSelecionado} onChange={(evento) => { if (evento.target.value) alterarDia(evento.target.value); }} className="min-h-10 min-w-0 rounded-lg border border-slate-300 bg-white px-2 text-sm font-semibold drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100" />
        <button type="button" aria-label="Próximo dia" onClick={() => moverDia(1)} className="grid min-h-10 min-w-10 place-items-center rounded-lg border border-slate-300 drso-dark:border-slate-600 drso-dark:text-slate-100"><ChevronRight className="h-4 w-4"/></button>
        <span className="rounded-full bg-blue-50 px-3 py-2 text-xs font-bold text-blue-800 drso-dark:bg-blue-950/50 drso-dark:text-blue-200">{escalasDoDia.length} escala(s) no dia</span>
      </div>
      {gerenciar && <div className="flex flex-wrap gap-2"><button type="button" onClick={() => iniciarNovaEscala(diaSelecionado)} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-3 text-sm font-semibold text-white"><Plus aria-hidden="true" className="h-4 w-4"/>Nova escala</button></div>}
    </div>
    <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3 drso-dark:border-slate-800">
      <button type="button" aria-expanded={mostrarEscalas} aria-pressed={mostrarEscalas} onClick={() => { setMostrarEscalas((atual) => !atual); setMobileDetalhe(false); }} className={`inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold ${mostrarEscalas ? "border-blue-700 bg-blue-50 text-blue-800 drso-dark:bg-blue-950/40 drso-dark:text-blue-200" : "border-slate-300 text-slate-700 drso-dark:border-slate-600 drso-dark:text-slate-100"}`}><Eye aria-hidden="true" className="h-4 w-4"/>Ver escalas do dia</button>
      <button type="button" aria-expanded={mostrarVar} aria-pressed={mostrarVar} onClick={() => setMostrarVar((atual) => !atual)} className={`inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold ${mostrarVar ? "border-blue-700 bg-blue-50 text-blue-800 drso-dark:bg-blue-950/40 drso-dark:text-blue-200" : "border-slate-300 text-slate-700 drso-dark:border-slate-600 drso-dark:text-slate-100"}`}><Eye aria-hidden="true" className="h-4 w-4"/>Ver VAR do dia</button>
    </div>
  </section>;

  const lista = <section aria-label="Lista de escalas" className="overflow-hidden rounded-2xl border border-slate-200 bg-white drso-dark:border-slate-700 drso-dark:bg-slate-900">
    {carregando ? <p role="status" className="p-4 text-sm text-slate-500">Carregando escalas…</p> : grupos.length ? <div className="max-h-[72vh] overflow-y-auto">{grupos.map(([data, itens]) => <section key={data} aria-label={`Escalas de ${dataBR(data)}`} className="border-b border-slate-100 last:border-0 drso-dark:border-slate-800"><h3 className="sticky top-0 z-10 flex justify-between bg-slate-50 px-3 py-2 text-xs font-bold uppercase tracking-wide text-slate-500 drso-dark:bg-slate-800"><span>{dataBR(data)}</span><span>{itens.length} escala(s)</span></h3>{itens.map((item) => {
      const preenchidas = vinculos.filter((vinculo) => vinculo.escala_id === item.id && vinculo.status === "selecionado").length;
      const ativo = item.id === selecionadaIdAtual;
      return <details key={item.id} open={ativo} className={`group border-b border-slate-100 last:border-0 drso-dark:border-slate-800 ${ativo ? "border-l-4 border-l-blue-700" : ""}`}>
        <summary aria-expanded={ativo} onClick={(evento) => { evento.preventDefault(); setSelecionadaId(ativo ? "" : item.id); setMobileDetalhe(!ativo); }} className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-3 py-3 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 drso-dark:hover:bg-slate-800">
          <span className="min-w-0"><span className="block truncate text-sm font-bold text-slate-900 drso-dark:text-slate-100">{faixaHora(item)} · {item.local || "Local não informado"}</span><span className="mt-1 block truncate text-xs text-slate-500">{item.viatura || "Sem viatura"} · Vagas {preenchidas}/{item.vagas}</span></span><span className="flex shrink-0 items-center gap-2"><span className={`rounded-full px-2 py-1 text-[10px] font-bold ${item.status === "fechada" ? "bg-slate-200 text-slate-700" : "bg-emerald-100 text-emerald-800"}`}>{statusBR(item.status)}</span><ChevronRight aria-hidden="true" className={`h-4 w-4 text-blue-700 transition-transform ${ativo ? "rotate-90" : ""}`}/></span>
        </summary>
        <div className="space-y-2 bg-slate-50 px-3 pb-3 pt-1 text-sm drso-dark:bg-slate-800/60"><p className="text-xs text-slate-600 drso-dark:text-slate-300">{dataBR(item.data_servico)} · {faixaHora(item)} · {item.local || "Local não informado"} · {preenchidas}/{item.vagas} vagas{item.observacoes ? ` · ${item.observacoes}` : ""}</p><div className="flex flex-wrap gap-2"><button type="button" onClick={() => { setSelecionadaId(item.id); setMobileDetalhe(true); }} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold drso-dark:border-slate-600 drso-dark:text-slate-100">Ver efetivo e detalhes</button>{gerenciar && item.status === "aberta" && <><button type="button" disabled={executando} onClick={() => editarEscala(item)} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold drso-dark:border-slate-600 drso-dark:text-slate-100"><Pencil className="h-3.5 w-3.5"/>Editar</button><button type="button" disabled={executando} onClick={() => executar({ acao: "fechar_escala", escala_id: item.id }, "Escala fechada.")} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold drso-dark:border-slate-600 drso-dark:text-slate-100"><CheckCircle2 className="h-3.5 w-3.5"/>Fechar escala</button></>}{gerenciar && item.status === "fechada" && <button type="button" disabled={executando} onClick={() => executar({ acao: "reabrir_escala", escala_id: item.id }, "Escala reaberta.")} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold drso-dark:border-slate-600 drso-dark:text-slate-100"><RotateCcw className="h-3.5 w-3.5"/>Reabrir</button>}</div></div>
      </details>;
    })}</section>)}</div> : <p className="p-4 text-sm text-slate-500">Nenhuma escala cadastrada para esta data.</p>}
  </section>;


  const detalhe = <section aria-label="Detalhes da escala selecionada" className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white drso-dark:border-slate-700 drso-dark:bg-slate-900">
    {!escala ? <div className="flex min-h-56 items-center justify-center p-5 text-center text-sm text-slate-500"><p>{carregando ? "Carregando detalhes…" : "Selecione uma escala para consultar os detalhes."}</p></div> : <>
      <div className="border-b border-slate-200 p-4 drso-dark:border-slate-700 sm:p-5"><button type="button" onClick={() => setMobileDetalhe(false)} className="mb-3 inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-300 px-3 text-sm font-semibold lg:hidden drso-dark:border-slate-600 drso-dark:text-slate-100"><ArrowLeft className="h-4 w-4" />Lista de escalas</button>
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">{dataBR(escala.data_servico)} · {faixaHora(escala)}</p><h2 className="mt-1 text-lg font-bold text-slate-900 drso-dark:text-slate-100">{escala.local || "Escala DRSO"}</h2><p className="mt-1 text-sm text-slate-600 drso-dark:text-slate-300">{escala.viatura || "Sem viatura"} · {selecionados}/{escala.vagas} vagas preenchidas</p></div><span className={`rounded-full px-3 py-1.5 text-xs font-bold ${escala.status === "fechada" ? "bg-slate-200 text-slate-700" : "bg-emerald-100 text-emerald-800"}`}>{statusBR(escala.status)}</span></div>
        {gerenciar && <div className="mt-4 flex flex-wrap gap-2">{escala.status === "aberta" && <button type="button" disabled={executando} onClick={() => editarEscala(escala)} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 drso-dark:border-slate-600 drso-dark:text-slate-100"><Pencil className="h-4 w-4" />Editar</button>}{escala.status === "aberta" ? <button type="button" disabled={executando} onClick={() => executar({ acao: "fechar_escala", escala_id: escala.id }, "Escala fechada.")} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 drso-dark:border-slate-600 drso-dark:text-slate-100"><CheckCircle2 className="h-4 w-4" />Fechar escala</button> : <button type="button" disabled={executando} onClick={() => executar({ acao: "reabrir_escala", escala_id: escala.id }, "Escala reaberta.")} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 drso-dark:border-slate-600 drso-dark:text-slate-100"><RotateCcw className="h-4 w-4" />Reabrir</button>}<button type="button" disabled={executando} onClick={() => { if (window.confirm(`Excluir a DRSO de ${dataBR(escala.data_servico)} (${faixaHora(escala)})? Esta ação removerá os participantes e as horas dessa escala do VAR.`)) executar({ acao: "excluir_escala", escala_id: escala.id }, "DRSO excluída."); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-rose-200 px-3 text-sm font-semibold text-rose-700"><Trash2 className="h-4 w-4" />Excluir</button></div>}
        {escala.observacoes && <p className="mt-3 text-sm text-slate-600 drso-dark:text-slate-300">{escala.observacoes}</p>}
      </div>
      <div className="space-y-4 p-3 sm:p-5">
        <section><div className="mb-2 flex items-center justify-between"><h3 className="font-bold text-slate-900 drso-dark:text-slate-100">Efetivo selecionado</h3><span className="text-xs text-slate-500">{selecionados} de {escala.vagas} vagas</span></div>{!equipe.length ? <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">Nenhum policial pré-selecionado nesta escala.</p> : <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 drso-dark:divide-slate-800 drso-dark:border-slate-700">{equipe.map((vinculo) => {
          const policial = policialDoVinculo(vinculo) || {};
          const funcao = funcoesPorEscala(escala.id).get(chaveVinculo(vinculo)) || vinculo.funcao || "—";
          const nomeVisivel = vinculo.nome_exibicao || policial.nome_guerra || policial.nome_completo || "Policial";
          const idPessoa = vinculo.policial_externo_id || vinculo.policial_id;
          return <li key={vinculo.id} className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="text-sm font-semibold text-slate-900 drso-dark:text-slate-100">{nomeVisivel}{vinculo.policial_externo_id && <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-800">Externo</span>}</p><p className="mt-1 text-xs text-slate-500">{vinculo.origem === "direto" ? "Inclusão direta" : vinculo.status === "selecionado" ? `Selecionado · ${funcao}` : vinculo.status === "desistencia_solicitada" ? "Desistência pendente" : "Voluntário"}</p></div>
            {gerenciar && escala.status === "aberta" && vinculo.status === "selecionado" && vinculo.origem !== "direto" && <label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Função<select aria-label={`Função de ${nomeVisivel}`} value={funcao} onChange={(evento) => executar({ acao: "definir_funcao", escala_id: escala.id, policial_id: idPessoa, funcao: evento.target.value }, "Função atualizada.")} className="ml-2 min-h-10 rounded-lg border border-slate-300 bg-white px-2 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100">{funcao === "Comandante" ? <option>Comandante</option> : <><option>Patrulheiro</option><option>Motorista</option></>}</select></label>}
            {pessoal && escala.status === "fechada" && vinculo.status === "selecionado" && <button type="button" disabled={executando} onClick={() => executar({ acao: "solicitar_desistencia", escala_id: escala.id }, "Solicitação de desistência enviada ao escalante.")} className="min-h-10 rounded-lg border border-amber-300 px-3 text-xs font-semibold text-amber-800">Solicitar desistência</button>}
            {gerenciar && <div className="flex flex-wrap gap-2">{escala.status === "aberta" && vinculo.origem !== "direto" && <button type="button" disabled={executando} onClick={() => executar({ acao: "selecionar_voluntario", escala_id: escala.id, policial_id: idPessoa, selecionar: vinculo.status !== "selecionado" }, vinculo.status === "selecionado" ? "Policial retirado da pré-escala." : "Policial selecionado para a pré-escala.")} className="min-h-10 rounded-lg border border-slate-300 px-3 text-xs font-semibold drso-dark:border-slate-600 drso-dark:text-slate-100">{vinculo.status === "selecionado" ? "Retirar seleção" : "Selecionar"}</button>}{escala.status === "aberta" && vinculo.origem === "direto" && <button type="button" disabled={executando} onClick={() => executar({ acao: "remover_inclusao_direta", escala_id: escala.id, vinculo_id: vinculo.id }, "Inclusão direta removida da pré-escala.")} className="min-h-10 rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-700">Remover inclusão</button>}{vinculo.status === "desistencia_solicitada" && <><button type="button" disabled={executando} onClick={() => executar({ acao: "decidir_desistencia", escala_id: escala.id, policial_id: idPessoa, aprovar: true }, "Desistência aprovada; vínculo retirado da escala.")} className="min-h-10 rounded-lg border border-emerald-200 px-3 text-xs font-semibold text-emerald-800">Aprovar desistência</button><button type="button" disabled={executando} onClick={() => executar({ acao: "decidir_desistencia", escala_id: escala.id, policial_id: idPessoa, aprovar: false }, "Desistência recusada; policial mantido na escala.")} className="min-h-10 rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-700">Recusar</button></>}</div>}
          </li>;
        })}</ul>}</section>
        {pessoal && escala.status === "aberta" && <div>{equipe.some((item) => (item.policial_id === usuarioId || item.policial_externo_id === usuarioId) && item.status === "selecionado") ? <span role="status" className="inline-flex min-h-11 items-center rounded-lg bg-emerald-50 px-4 text-sm font-semibold text-emerald-800">Selecionado para esta escala</span> : vinculos.some((item) => item.escala_id === escala.id && (item.policial_id === usuarioId || item.policial_externo_id === usuarioId) && item.status === "voluntario") ? <button type="button" disabled={executando || voluntariedadeBloqueada(escala.data_servico)} onClick={() => executar({ acao: "retirar_voluntariado", escala_id: escala.id }, "Voluntariedade retirada.")} className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold disabled:opacity-50 drso-dark:border-slate-600 drso-dark:text-slate-100">Retirar voluntariedade</button> : <button type="button" disabled={executando || voluntariedadeBloqueada(escala.data_servico)} onClick={() => executar({ acao: "voluntariar", escala_id: escala.id }, "Voluntariedade registrada.")} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50"><UserPlus className="h-4 w-4" />Voluntariar-me</button>}</div>}
        {gerenciar && escala.status === "aberta" && <section className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 drso-dark:border-slate-700 drso-dark:bg-slate-800"><h3 className="font-bold text-slate-900 drso-dark:text-slate-100">Adicionar policial manualmente</h3><div className="grid gap-2 sm:grid-cols-[1fr_180px_auto]"><div className="relative"><input value={policialDireto[escala.id]?.busca || ""} onChange={(evento) => setPolicialDireto((anterior) => ({ ...anterior, [escala.id]: { ...(anterior[escala.id] || {}), busca: evento.target.value, policial_id: "" } }))} placeholder="Pesquisar nome, posto ou numeral" aria-label="Pesquisar policial para inclusão manual" className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-900 drso-dark:text-slate-100" />{(policialDireto[escala.id]?.busca || "").trim() && !policialDireto[escala.id]?.policial_id && <div className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-xl drso-dark:border-slate-700 drso-dark:bg-slate-900">{policiaisEncontrados(policialDireto[escala.id]?.busca).map((policial) => <button key={policial.id} type="button" onClick={() => setPolicialDireto((anterior) => ({ ...anterior, [escala.id]: { ...(anterior[escala.id] || {}), policial_id: policial.id, busca: [policial.posto_graduacao, policial.numeral, policial.nome_guerra || policial.nome_completo].filter(Boolean).join(" ") } }))} className="block min-h-11 w-full border-b border-slate-100 px-3 py-2 text-left text-sm last:border-0 hover:bg-blue-50 drso-dark:border-slate-800 drso-dark:hover:bg-slate-800">{[policial.posto_graduacao, policial.numeral, policial.nome_guerra || policial.nome_completo].filter(Boolean).join(" ")}</button>)}{!policiaisEncontrados(policialDireto[escala.id]?.busca).length && <p className="p-3 text-sm text-slate-500">Nenhum policial encontrado.</p>}</div>}</div><select value={policialDireto[escala.id]?.funcao || ""} onChange={(evento) => setPolicialDireto((anterior) => ({ ...anterior, [escala.id]: { ...(anterior[escala.id] || {}), funcao: evento.target.value } }))} aria-label="Função na escala" className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-900 drso-dark:text-slate-100"><option value="">Escolher função</option><option>Comandante</option><option>Patrulheiro</option><option>Motorista</option></select><button type="button" disabled={executando || !policialDireto[escala.id]?.policial_id || !policialDireto[escala.id]?.funcao} onClick={() => { const escolhido = buscarPessoa(policialDireto[escala.id]?.policial_id); const determinacao = escolhido?.origem_efetivo === "externo" ? window.confirm(`Confirma que a inclusão direta de ${escolhido?.nome_exibicao || "policial externo"} foi determinada pelo oficial responsável?`) : false; if (escolhido?.origem_efetivo === "externo" && !determinacao) return; executar({ acao: "escalar_diretamente", escala_id: escala.id, policial_id: policialDireto[escala.id]?.policial_id, funcao: policialDireto[escala.id]?.funcao, determinacao_oficial: determinacao }, "Policial incluído diretamente na pré-escala."); }} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-slate-800 px-3 text-sm font-semibold text-white disabled:opacity-50"><Plus className="h-4 w-4" />Adicionar</button></div><p className="text-xs text-slate-500">A composição, as vagas e os conflitos continuam validados no servidor.</p></section>}
      </div>
    </>}
  </section>;

  return <div className="space-y-3">
    {controles}
    <div className={`grid min-w-0 gap-3 ${mostrarEscalas ? "lg:grid-cols-[42fr_58fr]" : "grid-cols-1"}`}>
    {(mostrarEscalas || mostrarVar) && <div className={`min-w-0 space-y-3 ${mostrarEscalas && mobileDetalhe && !mostrarVar ? "hidden lg:block" : "block"}`}>
      {mostrarEscalas && lista}
      {mostrarVar && <VARDoDiaDRSO data={diaSelecionado} escalas={escalas} vinculos={varVinculos || vinculos} disponibilidades={varDisponibilidades || disponibilidades} policiais={varPoliciais || policiais} consultarVar={consultarVar} consultarPreVar={consultarPreVar} refreshToken={refreshToken} escalanteAutorizado={gerenciar} executando={executando} executar={executar} />}
    </div>}
    {mostrarEscalas && <div className={`min-w-0 ${mobileDetalhe ? "block" : "hidden lg:block"}`}>{detalhe}</div>}
    </div>
  </div>;
}
