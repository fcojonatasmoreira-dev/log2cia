import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";
import { acaoDrso, listarDrso } from "../../services/drsoService.js";
import { prazoVoluntariedade, voluntariedadeBloqueada } from "../../utils/drsoAvailability.js";

const TIPOS = [["06_12_FEIRA", "06h–12h"], ["10_16", "10h–16h"], ["17_23", "17h–23h"], ["18_00", "18h–00h"], ["QUALQUER", "Qualquer horário neste dia"], ["OUTRO", "Outro horário"]];
const agora = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit" }).format(new Date());
const [ANO_ATUAL, MES_ATUAL] = agora.split("-").map(Number);
const anoAtual = ANO_ATUAL;
const dataBR = (valor) => String(valor || "").split("-").reverse().join("/");
const rotuloHorario = (item) => item.tipo_horario === "QUALQUER" ? "Qualquer horário neste dia" : item.tipo_horario === "OUTRO" ? `${item.horario_inicio?.slice(0, 5)}–${item.horario_fim?.slice(0, 5)}` : TIPOS.find(([valor]) => valor === item.tipo_horario)?.[1] || "Horário";
const chaveMes = (data) => String(data || "").slice(0, 7);
const nomeMes = (chave) => {
  const [ano, mes] = chave.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(ano, mes - 1, 1)));
};
const prazoRotulo = (data) => { const prazo = prazoVoluntariedade(data); return prazo ? `${dataBR(prazo.data)} às 10h (horário de Fortaleza)` : "Prazo indisponível"; };

export default function MinhasDisponibilidades({ disponibilidades = [], atualizar, periodoInicial = agora, aoAlterarPeriodo }) {
  const [ano, setAno] = useState(() => Number(periodoInicial.slice(0, 4)) || anoAtual);
  const [mes, setMes] = useState(() => Number(periodoInicial.slice(5, 7)) || MES_ATUAL);
  const [listaAno, setListaAno] = useState(disponibilidades);
  const consultaAtual = useRef(0);
  const [carregandoAno, setCarregandoAno] = useState(true);
  const [erro, setErro] = useState("");
  const [sucesso, setSucesso] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [filtroHorario, setFiltroHorario] = useState("");

  const carregarMes = useCallback(async (periodo = `${ano}-${String(mes).padStart(2, "0")}`) => {
    const consulta = ++consultaAtual.current;
    setCarregandoAno(true);
    setErro("");
    try {
      const resposta = await listarDrso(periodo);
      if (consulta !== consultaAtual.current) return;
      setListaAno(resposta.disponibilidades || []);
    } catch (error) {
      if (consulta === consultaAtual.current) setErro(error.message || "Não foi possível carregar as disponibilidades do mês.");
    } finally {
      if (consulta === consultaAtual.current) setCarregandoAno(false);
    }
  }, [ano, mes]);

  useEffect(() => { void carregarMes(); return () => { consultaAtual.current += 1; }; }, [carregarMes]);
  useEffect(() => { setListaAno((atual) => [...atual.filter((item) => !disponibilidades.some((novo) => novo.id === item.id)), ...disponibilidades]); }, [disponibilidades]);

  const periodoSelecionado = `${ano}-${String(mes).padStart(2, "0")}`;
  const alterarPeriodo = (novoAno, novoMes) => {
    const periodo = `${novoAno}-${String(novoMes).padStart(2, "0")}`;
    setAno(novoAno);
    setMes(novoMes);
    aoAlterarPeriodo?.(periodo);
  };
  const lista = useMemo(() => listaAno.filter((item) => chaveMes(item.data_servico) === periodoSelecionado && (!filtroHorario || item.tipo_horario === filtroHorario)), [listaAno, periodoSelecionado, filtroHorario]);
  const grupos = useMemo(() => {
    const porMes = new Map();
    for (const item of lista) { const chave = chaveMes(item.data_servico); if (!porMes.has(chave)) porMes.set(chave, []); porMes.get(chave).push(item); }
    return [...porMes.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([chave, itens]) => [chave, itens.slice().sort((a, b) => `${a.data_servico}|${a.horario_inicio || ""}|${a.id}`.localeCompare(`${b.data_servico}|${b.horario_inicio || ""}|${b.id}`))]);
  }, [lista]);

  const cancelar = async ({ disponibilidadeId = null, dataServico = null, cancelarTodos = false }) => {
    const alvo = cancelarTodos ? `todos os horários de ${dataBR(dataServico)}` : "este horário";
    if (cancelarTodos && !window.confirm(`Cancelar todos os horários confirmados para ${dataBR(dataServico)}? A operação será atômica.`)) return;
    setEnviando(true); setErro(""); setSucesso("");
    try {
      const resposta = await acaoDrso({ acao: "disponibilidade_cancelar", ...(cancelarTodos ? { cancelar_todos: true, data_servico: dataServico } : { disponibilidade_id: disponibilidadeId }) });
      const atualizada = await atualizar?.();
      if (atualizada === false) throw new Error("O cancelamento foi salvo, mas os indicadores não atualizaram. Use Atualizar para conferir o estado.");
      await carregarMes();
      setSucesso(cancelarTodos ? `${resposta.quantidade_cancelada || 0} horário(s) cancelado(s) juntos.` : `Horário cancelado. Os demais horários continuam ativos.`);
    } catch (error) { setErro(error.message || `Não foi possível cancelar ${alvo}.`); }
    finally { setEnviando(false); }
  };
  const opcoesHorario = useMemo(() => [...new Set(listaAno.filter((item) => chaveMes(item.data_servico) === periodoSelecionado).map((item) => item.tipo_horario))], [listaAno, periodoSelecionado]);

  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white drso-dark:border-slate-700 drso-dark:bg-slate-900">
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 p-4 drso-dark:border-slate-700 sm:p-5"><div><h2 className="font-bold text-slate-900 drso-dark:text-slate-100">Minhas disponibilidades</h2><p className="mt-1 text-xs text-slate-500">Registre os dias e horários em que pode participar de uma DRSO.</p></div><div className="flex flex-wrap gap-2"><label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Mês<select aria-label="Mês das disponibilidades" value={mes} onChange={(evento) => alterarPeriodo(ano, Number(evento.target.value))} className="ml-2 min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100">{Array.from({ length: 12 }, (_, indice) => indice + 1).map((valor) => <option key={valor} value={valor}>{new Intl.DateTimeFormat("pt-BR", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, valor - 1, 1)))}</option>)}</select></label><label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Ano<select aria-label="Ano das disponibilidades" value={ano} onChange={(evento) => alterarPeriodo(Number(evento.target.value), mes)} className="ml-2 min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100">{[...new Set([...Array.from({ length: 9 }, (_, indice) => anoAtual - 3 + indice), ...listaAno.map((item) => Number(String(item.data_servico).slice(0, 4)))])].sort((a, b) => b - a).map((valor) => <option key={valor} value={valor}>{valor}</option>)}</select></label></div></div>
    <div className="p-4 sm:p-5">{erro && <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{erro}</p>}{sucesso && <p role="status" className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{sucesso}</p>}
      <label className="mb-3 inline-block text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Filtrar horário<select value={filtroHorario} onChange={(evento) => setFiltroHorario(evento.target.value)} className="ml-2 min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100"><option value="">Todos os horários</option>{TIPOS.filter(([valor]) => opcoesHorario.includes(valor)).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}</select></label>
      {carregandoAno ? <p role="status" className="py-5 text-sm text-slate-500">Carregando disponibilidades do mês…</p> : grupos.length ? <div className="space-y-2">{grupos.map(([chave, itens], indice) => <details key={chave} open={indice === 0} className="overflow-hidden rounded-xl border border-slate-200 drso-dark:border-slate-700"><summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 bg-slate-50 px-3 py-2 text-sm font-semibold capitalize text-slate-800 marker:content-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 drso-dark:bg-slate-800 drso-dark:text-slate-100"><span className="inline-flex items-center gap-2"><CalendarDays aria-hidden="true" className="h-4 w-4 text-blue-700" />{nomeMes(chave)}</span><span className="rounded-full bg-blue-100 px-2.5 py-1 text-xs font-bold text-blue-800">{itens.length}</span></summary><ul className="divide-y divide-slate-100 drso-dark:divide-slate-800">{itens.map((item, itemIndex) => { const ativosDoDia = listaAno.filter((candidato) => candidato.data_servico === item.data_servico && candidato.situacao !== "CANCELADA"); const primeiroAtivoDoDia = item.situacao !== "CANCELADA" && !itens.slice(0, itemIndex).some((anterior) => anterior.data_servico === item.data_servico && anterior.situacao !== "CANCELADA"); const bloqueado = voluntariedadeBloqueada(item.data_servico); return <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-3"><div><p className="text-sm font-semibold text-slate-900 drso-dark:text-slate-100">{dataBR(item.data_servico)} · {rotuloHorario(item)}</p><p className="mt-1 text-xs text-slate-500">{item.situacao === "SELECIONADA" ? "Pré-selecionada para escala aberta" : item.situacao === "CANCELADA" ? "Cancelada · histórico preservado" : "Voluntariedade confirmada · não editável"}</p>{item.situacao !== "CANCELADA" && <p className="mt-1 text-xs text-slate-500">Prazo para cancelamento: {prazoRotulo(item.data_servico)}{bloqueado ? " · cancelamento bloqueado após o prazo" : ""}</p>}</div>{item.situacao !== "CANCELADA" && <div className="flex flex-wrap gap-2">{primeiroAtivoDoDia && ativosDoDia.length > 1 && <button type="button" disabled={enviando || bloqueado} onClick={() => cancelar({ dataServico: item.data_servico, cancelarTodos: true })} className="min-h-10 rounded-lg border border-rose-300 px-3 text-xs font-semibold text-rose-700 disabled:opacity-50">Cancelar todos deste dia ({ativosDoDia.length})</button>}<button type="button" disabled={enviando || bloqueado} onClick={() => cancelar({ disponibilidadeId: item.id })} className="min-h-10 rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-700 disabled:opacity-50">Cancelar horário</button></div>}</li>; })}</ul></details>)}</div> : <p className="py-5 text-center text-sm text-slate-500">Nenhuma disponibilidade neste mês para os filtros selecionados.</p>}
    </div>
  </section>;
}
