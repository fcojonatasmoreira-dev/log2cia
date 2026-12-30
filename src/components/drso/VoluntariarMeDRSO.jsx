import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { acaoDrso, listarDrso } from "../../services/drsoService.js";
import { chaveHorarioDisponibilidade, dataIsoDrsoValida, disponibilidadesAtivasDuplicadas, prazoVoluntariedade, rotuloHorarioDisponibilidade, voluntariedadeBloqueada } from "../../utils/drsoAvailability.js";

const TIPOS = [["06_12_FEIRA", "06h–12h"], ["10_16", "10h–16h"], ["17_23", "17h–23h"], ["18_00", "18h–00h"], ["QUALQUER", "Qualquer horário neste dia"], ["OUTRO", "Outro horário"]];
const HORARIOS_OFICIAIS = { "06_12_FEIRA": ["06:00", "12:00"], "10_16": ["10:00", "16:00"], "17_23": ["17:00", "23:00"], "18_00": ["18:00", "00:00"] };
const partesHoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
const HOJE = `${partesHoje.find((parte) => parte.type === "year").value}-${partesHoje.find((parte) => parte.type === "month").value}-${partesHoje.find((parte) => parte.type === "day").value}`;
const dataBR = (valor) => String(valor || "").split("-").reverse().join("/");
const rotuloHorario = (item) => item.tipo_horario === "QUALQUER" ? "Qualquer horário neste dia" : item.tipo_horario === "OUTRO" ? `${item.horario_inicio}–${item.horario_fim}` : TIPOS.find(([valor]) => valor === item.tipo_horario)?.[1] || "Horário";
const prazoRotulo = (data) => { const prazo = prazoVoluntariedade(data); return prazo ? `${dataBR(prazo.data)} às 10h (horário de Fortaleza)` : "Prazo indisponível"; };
const opcaoSelecionada = (tipo, inicio, fim) => ({ tipo_horario: tipo, ...(tipo === "OUTRO" ? { horario_inicio: inicio, horario_fim: fim } : {}) });

export default function VoluntariarMeDRSO({ atualizar, aoSelecionarData }) {
  const [aberto, setAberto] = useState(false);
  const [data, setData] = useState("");
  const [tipo, setTipo] = useState("06_12_FEIRA");
  const [inicio, setInicio] = useState("06:00");
  const [fim, setFim] = useState("12:00");
  const [opcoes, setOpcoes] = useState([]);
  const [indiceEditando, setIndiceEditando] = useState(null);
  const [disponibilidadesExistentes, setDisponibilidadesExistentes] = useState([]);
  const [carregandoExistentes, setCarregandoExistentes] = useState(false);
  const [falhaConsulta, setFalhaConsulta] = useState(false);
  const [consultaTentativa, setConsultaTentativa] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [sucesso, setSucesso] = useState("");
  const dataValida = dataIsoDrsoValida(data) && data >= HOJE;
  const opcaoAtual = opcaoSelecionada(tipo, inicio, fim);
  const duplicadaAtual = data && disponibilidadesAtivasDuplicadas([opcaoAtual], disponibilidadesExistentes, data).length > 0;

  useEffect(() => {
    if (!aberto || !dataValida) return undefined;
    let consultaAtual = true;
    listarDrso(data.slice(0, 7))
      .then((resultado) => {
        if (!consultaAtual) return;
        setDisponibilidadesExistentes((resultado.disponibilidades || []).filter((item) => item.data_servico === data && item.situacao !== "CANCELADA"));
      })
      .catch(() => {
        if (!consultaAtual) return;
        setDisponibilidadesExistentes([]);
        setFalhaConsulta(true);
      })
      .finally(() => { if (consultaAtual) setCarregandoExistentes(false); });
    return () => { consultaAtual = false; };
  }, [aberto, data, dataValida, consultaTentativa]);

  const resetar = () => { setAberto(false); setData(""); setTipo("06_12_FEIRA"); setInicio("06:00"); setFim("12:00"); setOpcoes([]); setIndiceEditando(null); setDisponibilidadesExistentes([]); setCarregandoExistentes(false); setFalhaConsulta(false); };
  const adicionar = () => {
    const nova = opcaoSelecionada(tipo, inicio, fim);
    if (tipo === "OUTRO" && (!/^([01]\d|2[0-3]):[0-5]\d$/.test(inicio) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(fim) || inicio === fim)) {
      setErro("Informe um intervalo personalizado válido.");
      return;
    }
    if (disponibilidadesAtivasDuplicadas([nova], disponibilidadesExistentes, data).length) {
      setErro(`Este horário já está registrado: ${rotuloHorarioDisponibilidade(nova)}.`);
      return;
    }
    if (opcoes.some((item, indice) => indice !== indiceEditando && chaveHorarioDisponibilidade(item) === chaveHorarioDisponibilidade(nova))) {
      setErro("Essa opção já foi adicionada.");
      return;
    }
    setErro("");
    setOpcoes((atuais) => indiceEditando === null ? [...atuais, nova] : atuais.map((item, indice) => indice === indiceEditando ? nova : item));
    setIndiceEditando(null);
    setTipo("06_12_FEIRA");
    setInicio("06:00");
    setFim("12:00");
  };
  const editar = (indice) => {
    const item = opcoes[indice];
    setIndiceEditando(indice);
    if (item.tipo_horario === "QUALQUER") setTipo("QUALQUER");
    else { setTipo(item.tipo_horario === "OUTRO" ? "OUTRO" : item.tipo_horario); setInicio((item.horario_inicio || HORARIOS_OFICIAIS[item.tipo_horario]?.[0] || "06:00").slice(0, 5)); setFim((item.horario_fim || HORARIOS_OFICIAIS[item.tipo_horario]?.[1] || "12:00").slice(0, 5)); }
    setErro("");
  };
  const confirmar = async (evento) => {
    evento.preventDefault();
    if (!dataValida || !opcoes.length || carregandoExistentes || falhaConsulta || voluntariedadeBloqueada(data)) return;
    setEnviando(true);
    setErro("");
    setSucesso("");
    try {
      await acaoDrso({ acao: "disponibilidades_registrar", data_servico: data, opcoes });
      const periodo = data.slice(0, 7);
      const atualizada = await atualizar?.(periodo);
      resetar();
      setSucesso(atualizada === false ? "Voluntariedade confirmada. Atualize a lista para carregar o período." : "Voluntariedade confirmada. As opções foram registradas juntas.");
    } catch (error) {
      const opcoesDuplicadas = error.data?.opcoes_duplicadas || [];
      if (opcoesDuplicadas.length) {
        const chavesDuplicadas = new Set(opcoesDuplicadas.map((item) => item.chave || chaveHorarioDisponibilidade(item)));
        setOpcoes((atuais) => atuais.filter((item) => !chavesDuplicadas.has(chaveHorarioDisponibilidade(item))));
        setDisponibilidadesExistentes((atuais) => [...atuais, ...opcoesDuplicadas.map((item) => ({ ...item, data_servico: data, situacao: "DISPONIVEL" }))]);
      }
      setErro(error.message || "Não foi possível confirmar a voluntariedade.");
    } finally { setEnviando(false); }
  };

  return <section className="rounded-2xl border border-blue-200 bg-white p-4 shadow-sm drso-dark:border-blue-900 drso-dark:bg-slate-900 sm:p-5">
    {!aberto ? <button type="button" onClick={() => { setAberto(true); setErro(""); setSucesso(""); }} className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-blue-700 px-5 text-sm font-bold text-white shadow-sm hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><Plus aria-hidden="true" className="h-4 w-4" />Voluntariar-me</button> : <form onSubmit={confirmar} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]">
      <div className="sm:col-span-2 lg:col-span-4"><h2 className="font-bold text-slate-900 drso-dark:text-slate-100">Registrar voluntariedade</h2><p className="mt-1 text-xs text-slate-500">Escolha uma data e adicione uma ou mais opções de horário.</p></div>
      <label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Data<input required type="date" min={HOJE} value={data} onChange={(eventoData) => { const novaData = eventoData.target.value; setData(novaData); aoSelecionarData?.(novaData); setOpcoes([]); setIndiceEditando(null); setDisponibilidadesExistentes([]); setCarregandoExistentes(Boolean(dataIsoDrsoValida(novaData) && novaData >= HOJE)); setFalhaConsulta(false); setErro(""); }} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100" /></label>
      <label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Horário<select required value={tipo} onChange={(eventoTipo) => setTipo(eventoTipo.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100">{TIPOS.map(([valor, rotulo]) => { const existente = valor !== "OUTRO" && data && disponibilidadesAtivasDuplicadas([opcaoSelecionada(valor, ...(HORARIOS_OFICIAIS[valor] || [inicio, fim]))], disponibilidadesExistentes, data).length > 0; return <option key={valor} value={valor} disabled={Boolean(existente)}>{rotulo}{existente ? " · Já registrado" : ""}</option>; })}</select></label>
      {tipo === "OUTRO" && <div className="grid grid-cols-2 gap-2"><label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Início<input type="time" required value={inicio} onChange={(eventoHora) => setInicio(eventoHora.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100" /></label><label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Fim<input type="time" required value={fim} onChange={(eventoHora) => setFim(eventoHora.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100" /></label></div>}
      <div className="flex flex-wrap items-end gap-2"><button type="button" disabled={enviando || !data || carregandoExistentes || falhaConsulta || Boolean(duplicadaAtual)} onClick={adicionar} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-blue-300 px-4 text-sm font-semibold text-blue-800 disabled:opacity-50 drso-dark:border-blue-700 drso-dark:text-blue-200"><Plus aria-hidden="true" className="h-4 w-4" />{duplicadaAtual ? "Já registrado" : indiceEditando === null ? "Adicionar horário" : "Salvar horário"}</button></div>
      {data && carregandoExistentes && <p role="status" className="sm:col-span-2 lg:col-span-4 text-xs text-slate-500">Consultando horários já confirmados…</p>}
      {data && falhaConsulta && <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-2 text-xs text-rose-700"><span>Não foi possível consultar os horários já confirmados. Tente novamente antes de continuar.</span><button type="button" onClick={() => { setCarregandoExistentes(true); setFalhaConsulta(false); setConsultaTentativa((valor) => valor + 1); }} className="font-semibold underline">Tentar novamente</button></div>}
      {data && !carregandoExistentes && !falhaConsulta && disponibilidadesExistentes.length > 0 && <div className="sm:col-span-2 lg:col-span-4 rounded-lg bg-blue-50 p-3 text-xs text-blue-900"><p className="font-semibold">Já registrado nesta data</p><ul className="mt-1 list-disc pl-5">{disponibilidadesExistentes.map((item) => <li key={item.id}>{rotuloHorarioDisponibilidade(item)} · Já registrado</li>)}</ul></div>}
      {tipo === "OUTRO" && duplicadaAtual && <p className="sm:col-span-2 lg:col-span-4 text-xs font-semibold text-amber-700">Já registrado: este intervalo personalizado equivale a um horário ativo desta data.</p>}
      {opcoes.length > 0 && <div className="sm:col-span-2 lg:col-span-4"><p className="mb-2 text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Opções desta data · prazo para registrar ou cancelar: {prazoRotulo(data)}</p><ul className="space-y-2">{opcoes.map((item, indice) => <li key={`${chaveHorarioDisponibilidade(item)}:${indice}`} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm drso-dark:bg-slate-800 drso-dark:text-slate-100"><span>{rotuloHorario(item)}</span><span className="flex items-center gap-1"><button type="button" onClick={() => editar(indice)} className="min-h-9 rounded px-2 text-xs font-semibold text-blue-800 drso-dark:text-blue-200">Editar</button><button type="button" aria-label={`Remover opção ${indice + 1}`} onClick={() => { setOpcoes((atuais) => atuais.filter((_, index) => index !== indice)); setIndiceEditando(null); }} className="rounded p-2 text-rose-700"><X aria-hidden="true" className="h-4 w-4" /></button></span></li>)}</ul></div>}
      <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-4">{dataValida && opcoes.length > 0 && <button disabled={enviando || carregandoExistentes || falhaConsulta || voluntariedadeBloqueada(data)} className="inline-flex min-h-11 items-center rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50">{enviando ? "Confirmando…" : "Confirmar voluntariedade"}</button>}<button type="button" disabled={enviando} onClick={resetar} className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold drso-dark:border-slate-600 drso-dark:text-slate-100">Fechar</button>{data && <p className="w-full text-xs text-slate-500">Prazo limite: {prazoRotulo(data)}. {voluntariedadeBloqueada(data) ? "O prazo encerrou; novos registros estão bloqueados." : "Após esse horário, novos registros ficam bloqueados."}</p>}</div>
    </form>}
    {erro && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{erro}</p>}{sucesso && <p role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{sucesso}</p>}
  </section>;
}
