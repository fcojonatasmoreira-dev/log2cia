import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AlertCircle, ArrowRightLeft, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, History, MessageSquareText, Plus, RefreshCw, Search, Send, UserRound, X, XCircle } from "lucide-react";
import { atualizarServicoEscala, aplicarPermutaDiretoNaEscala, cancelarPermuta, confirmarPermuta, criarPermuta, decidirPermuta, editarPermuta, encaminharPermutaAoOficial, listarCalendariosMini, listarControleEscala, listarPermutas, marcarDispensaAplicadaNaEscala, retificarServicoEscala } from "../services/permutasService";
import { listarDispensasDeferidasCalendario } from "../services/bancoHorasService";
import { getPoliciaisPermutas, getPoliciaisPermutasCalendario } from "../services/policiaisService";
import { calcularIndicadoresCalendario, criarEventosCalendarioCompleto, dataLocalHoje, deslocarData, deslocarReferenciaCalendario, filtrarPermutasDeferidas, obterDiasCalendario } from "../utils/permutasCalendar";
import { agruparServicosControleEscala, obterPeriodoControleEscala, separarServicosControleEscala } from "../utils/permutasEscala";
import { dataHojeFortaleza, dispensaConflitaServico, filtrarDispensasEscala, normalizarBuscaDispensa } from "../utils/bancoHorasDispensasEscala.js";
import { textoTurnoDispensa } from "../utils/bancoHorasDispensa.js";
import { filtrarPoliciaisPorBusca, filtrarPoliciaisSubstitutos, formatarIdentificacaoPolicial } from "../utils/hierarquiaPolicial";
import { agruparFilaEscalante, alternarEstadoLinhaPermuta, atualizarStatusPermuta, formatarIdentificacaoPermuta, montarLinhaTempoPermuta, obterIdsMiniCalendariosAbertos, podeAtualizarControleEscala as podeOperarControleEscala, podeRetificarServicoEscala as podeRetificarEscala, podeCancelarPermuta, podeConsultarCalendario, podeConsultarCalendarioProprio, podeDecidirPermuta, podeOperarFluxoPermuta, situacaoAtualPermuta } from "../utils/permutasUi";
import DispensasAutorizadasEscala from "../components/DispensasAutorizadasEscala";
import ControleEscalaSection from "../components/ControleEscalaSection";
import FilterPanel from "../components/ui/FilterPanel";
import { Skeleton, SkeletonCalendar, SkeletonCard } from "../components/ui/Skeleton";

const SERVICO_VAZIO = { data: "", turno: "", horario_inicio: "", horario_fim: "", descricao: "" };
const STATUS = {
  AGUARDANDO_CONFIRMACAO: { label: "Aguardando confirmação", style: "border-amber-200 bg-amber-50 text-amber-800" },
  AGUARDANDO_ANALISE: { label: "Aguardando análise", style: "border-blue-200 bg-blue-50 text-blue-800" },
  AGUARDANDO_ESCALANTE: { label: "Aguardando Escalante", style: "border-violet-200 bg-violet-50 text-violet-800" },
  DEFERIDA: { label: "Deferida", style: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  INDEFERIDA: { label: "Indeferida", style: "border-rose-200 bg-rose-50 text-rose-800" },
  CANCELADA: { label: "Cancelada", style: "border-slate-200 bg-slate-100 text-slate-700" },
};
const EVENTO_HISTORICO = {
  CRIADA: "Solicitação criada",
  MANIFESTACAO: "Serviço informado",
  CONFIRMADA: "Confirmação de participação",
  ENCAMINHADA_AO_OFICIAL: "Encaminhada para análise do Oficial",
  APLICADA_DIRETO: "Aplicada diretamente pelo Escalante",
  EDITADA: "Solicitação editada pelo solicitante",
  DEFERIDA: "Deferimento",
  INDEFERIDA: "Indeferimento",
  CANCELADA: "Cancelamento",
};
const LIMITE_MOTIVO_PERMUTA = 500;
const LISTA_VAZIA = Object.freeze([]);

function dataBrasileira(valor) {
  if (!valor) return "—";
  const [ano, mes, dia] = String(valor).slice(0, 10).split("-");
  return ano && mes && dia ? `${dia}/${mes}/${ano}` : "—";
}

function horarioBrasileiro(valor) {
  return valor ? String(valor).slice(0, 5) : "—";
}

function dataHoraBrasileira(valor) {
  if (!valor) return "—";
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? "—" : data.toLocaleString("pt-BR");
}

function nomePolicial(policial) {
  return policial?.nome_guerra || policial?.nome_completo || "Policial não localizado";
}

function identificacaoPolicial(policial) {
  return formatarIdentificacaoPermuta(policial);
}

function mensagensDecisaoExibiveis(evento, permuta) {
  return [
    ["Mensagem ao escalante (P1)", evento.mensagem_escalante],
    [`Mensagem para ${identificacaoPolicial(permuta.solicitante)} · solicitante`, evento.mensagem_policial_1],
    [`Mensagem para ${identificacaoPolicial(permuta.destinatario)} · destinatário`, evento.mensagem_policial_2],
  ].filter(([, mensagem]) => Boolean(mensagem));
}

function resumoAlteracaoPermuta(dados, nomesPorId) {
  if (!dados || typeof dados !== "object") return "Detalhes indisponíveis.";
  const servico = (dados.manifestacoes || []).find((item) => item.policial_id && item.policial_id !== dados.destinatario_id)
    || (dados.manifestacoes || [])[0];
  if (!servico) return `Substituto: ${nomesPorId.get(dados.destinatario_id) || "participante"}. Motivo: ${dados.motivo || "—"}`;
  return `${nomesPorId.get(dados.destinatario_id) || "participante"} · ${dataBrasileira(servico.data_servico)} · Turno ${servico.turno} · ${horarioBrasileiro(servico.horario_inicio)}–${horarioBrasileiro(servico.horario_fim)} · Motivo: ${dados.motivo || "—"}`;
}

function formatarDataCalendario(chave, opcoes = { day: "2-digit", month: "2-digit", year: "numeric" }) {
  if (!chave) return "—";
  const [ano, mes, dia] = chave.split("-").map(Number);
  return new Date(ano, mes - 1, dia).toLocaleDateString("pt-BR", opcoes);
}

function validarServico(servico) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(servico.data)) return "Informe uma data válida.";
  const [ano, mes, dia] = servico.data.split("-").map(Number);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  if (data.getUTCFullYear() !== ano || data.getUTCMonth() !== mes - 1 || data.getUTCDate() !== dia) return "Informe uma data válida.";
  if (!servico.turno.trim() || servico.turno.trim().length > 80) return "Informe o turno (até 80 caracteres).";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(servico.horario_inicio) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(servico.horario_fim)) return "Informe os horários inicial e final.";
  if (servico.horario_inicio === servico.horario_fim) return "O horário final deve ser diferente do inicial.";
  if (!servico.descricao.trim() || servico.descricao.trim().length > 500) return "Descreva o serviço (até 500 caracteres).";
  return "";
}

function CampoServico({ valor, atualizar, idPrefixo }) {
  const alterar = (campo) => (evento) => atualizar((atual) => ({ ...atual, [campo]: evento.target.value }));
  const classe = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label htmlFor={`${idPrefixo}-data`} className="grid gap-1 text-xs font-semibold text-slate-600">Data do serviço
        <input id={`${idPrefixo}-data`} className={classe} type="date" required value={valor.data} onChange={alterar("data")} />
      </label>
      <label htmlFor={`${idPrefixo}-turno`} className="grid gap-1 text-xs font-semibold text-slate-600">Turno
        <input id={`${idPrefixo}-turno`} className={classe} required maxLength={80} value={valor.turno} onChange={alterar("turno")} placeholder="Ex.: A, B ou serviço extraordinário" />
      </label>
      <label htmlFor={`${idPrefixo}-inicio`} className="grid gap-1 text-xs font-semibold text-slate-600">Horário inicial
        <input id={`${idPrefixo}-inicio`} className={classe} type="time" required value={valor.horario_inicio} onChange={alterar("horario_inicio")} />
      </label>
      <label htmlFor={`${idPrefixo}-fim`} className="grid gap-1 text-xs font-semibold text-slate-600">Horário final
        <input id={`${idPrefixo}-fim`} className={classe} type="time" required value={valor.horario_fim} onChange={alterar("horario_fim")} />
      </label>
      {valor.horario_inicio && valor.horario_fim && valor.horario_fim < valor.horario_inicio && (
        <p className="text-xs text-blue-700 sm:col-span-2">O horário final será considerado no dia seguinte.</p>
      )}
      <label htmlFor={`${idPrefixo}-descricao`} className="grid gap-1 text-xs font-semibold text-slate-600 sm:col-span-2">Descrição do serviço
        <textarea id={`${idPrefixo}-descricao`} className={`${classe} min-h-20 resize-y`} required maxLength={500} value={valor.descricao} onChange={alterar("descricao")} placeholder="Descreva o serviço informado" />
      </label>
    </div>
  );
}

function LinhaServico({ servico, titulo }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      {titulo && <p className="mb-2 text-xs font-bold text-slate-700">{titulo}</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
        <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4 text-slate-400" />{dataBrasileira(servico.data_servico)}</span>
        <span>Turno {servico.turno}</span>
        <span className="inline-flex items-center gap-1.5"><Clock3 className="h-4 w-4 text-slate-400" />{horarioBrasileiro(servico.horario_inicio)} às {horarioBrasileiro(servico.horario_fim)}{servico.horario_fim <= servico.horario_inicio ? " (dia seguinte)" : ""}</span>
      </div>
      <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{servico.descricao}</p>
    </div>
  );
}

function ComentariosPermuta({ comentarios }) {
  if (!comentarios.length) return null;
  return <section className="space-y-2">
    <h4 className="flex items-center gap-2 border-b border-slate-200 pb-2 text-sm font-bold text-slate-900"><MessageSquareText className="h-4 w-4" />Comentários ({comentarios.length})</h4>
    <div className="space-y-2">
      {comentarios.map((comentario) => <article key={comentario.id} className="permuta-comment-row">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600"><UserRound className="h-4 w-4" /></span>
        <div className="min-w-0 text-[11px] leading-tight">
          <strong className="block break-words text-slate-800">{comentario.autor}</strong>
          {comentario.papel && <span className="block text-slate-500">{comentario.papel}</span>}
          {comentario.ocorrido_em && <time className="mt-0.5 block text-[10px] text-slate-500">{dataHoraBrasileira(comentario.ocorrido_em)}</time>}
        </div>
        <p className={`min-w-0 w-fit max-w-full whitespace-pre-wrap break-words rounded-xl rounded-tl-sm border px-3 py-2 text-sm ${comentario.tom === "oficial" ? "permuta-source-official" : "permuta-source-declared"}`}><span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide">{comentario.tipo}</span>{comentario.texto}</p>
      </article>)}
    </div>
  </section>;
}

function LinhaTempoPermuta({ permuta }) {
  const etapas = montarLinhaTempoPermuta(permuta);
  const concluidas = etapas.findIndex((etapa) => etapa.situacao !== "concluida");
  const passosConcluidos = Math.min(concluidas < 0 ? etapas.length : concluidas, Math.max(etapas.length - 1, 0));
  const fracaoLinha = (etapas.length - 1) / Math.max(etapas.length, 1);
  const progresso = (passosConcluidos / Math.max(etapas.length - 1, 1)) * fracaoLinha * 100;
  const estiloTrilha = {
    "--permuta-timeline-etapas": etapas.length,
    "--permuta-timeline-recuo": `${50 / Math.max(etapas.length, 1)}%`,
    "--permuta-timeline-progress": `${progresso}%`,
  };
  return <section className="space-y-2">
    <h4 className="flex items-center gap-2 border-b border-slate-200 pb-2 text-sm font-bold text-slate-900"><ArrowRightLeft className="h-4 w-4" />Linha do tempo da permuta</h4>
    <ol className="permuta-timeline-track grid gap-2" style={estiloTrilha}>
      {etapas.map((etapa) => {
        const participanteConfirmacao = etapa.tipo === "CONFIRMADA"
          ? etapa.id === `confirmacao-${permuta.solicitante_id}` ? permuta.solicitante : permuta.destinatario
          : null;
        const responsavel = identificacaoPolicial(participanteConfirmacao) || etapa.responsavel;
        const visual = etapa.situacao === "concluida" ? "border-emerald-500 bg-emerald-500 text-white"
          : etapa.situacao === "atual" ? "border-violet-500 bg-violet-100 text-violet-700 ring-4 ring-violet-100"
            : ["indeferida", "cancelada"].includes(etapa.situacao) ? "border-rose-500 bg-rose-500 text-white"
              : "border-slate-300 bg-white text-slate-400";
        const rotulo = etapa.situacao === "concluida" ? "Concluída"
          : etapa.situacao === "atual" ? "Em análise"
            : etapa.situacao === "indeferida" ? "Indeferida"
              : etapa.situacao === "cancelada" ? "Cancelada" : "Pendente";
        return <li key={etapa.id} className="relative z-10 flex min-w-0 items-start gap-2 md:flex-col md:items-center md:text-center">
          <span className={`z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 ${visual}`}>
            {etapa.situacao === "concluida" ? <Check className="h-4 w-4" /> : ["indeferida", "cancelada"].includes(etapa.situacao) ? <X className="h-4 w-4" /> : <UserRound className="h-4 w-4" />}
          </span>
          <span className="min-w-0 md:px-1">
            <strong className="block text-xs leading-tight text-slate-900">{etapa.titulo}</strong>
            {responsavel && <span className="permuta-timeline-responsavel mt-0.5 block text-slate-600">{responsavel}</span>}
            {etapa.ocorrido_em && <time className="mt-0.5 block text-[11px] text-slate-500">{dataHoraBrasileira(etapa.ocorrido_em)}</time>}
            <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${etapa.situacao === "concluida" ? "bg-emerald-50 text-emerald-700" : etapa.situacao === "atual" ? "bg-violet-50 text-violet-700" : ["indeferida", "cancelada"].includes(etapa.situacao) ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-500"}`}>{rotulo}</span>
          </span>
        </li>;
      })}
    </ol>
  </section>;
}

function chaveMiniCalendario(permutaId, policialId) {
  return `${permutaId}:${policialId}`;
}

function MiniCalendarioPolicial({ id, policial, permutas, dispensas, carregando, erro }) {
  const hoje = dataLocalHoje();
  const dias = useMemo(() => obterDiasCalendario(hoje, "mes"), [hoje]);
  const dataInicio = deslocarData(dias[0], -1);
  const dataFim = dias.at(-1) || "";
  const [diaSelecionado, setDiaSelecionado] = useState(hoje);
  const servicosDeferidos = useMemo(() => filtrarPermutasDeferidas(permutas), [permutas]);
  const eventos = useMemo(() => criarEventosCalendarioCompleto(servicosDeferidos, dispensas, {
    policialId: policial.id, dataInicio, dataFim,
  }), [servicosDeferidos, dispensas, policial.id, dataInicio, dataFim]);
  const eventosPorDia = useMemo(() => {
    const mapa = new Map();
    for (const evento of eventos) mapa.set(evento.dataMarcacao, [...(mapa.get(evento.dataMarcacao) || []), evento]);
    return mapa;
  }, [eventos]);
  const eventosSelecionados = eventosPorDia.get(diaSelecionado) || [];
  const mesAtual = hoje.slice(0, 7);

  return (
    <section id={id} aria-label={`Mini calendário mensal de ${formatarIdentificacaoPolicial(policial)}`} className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
        <h4 className="text-xs font-bold capitalize text-slate-700">{formatarDataCalendario(hoje, { month: "long", year: "numeric" })}</h4>
        {carregando && <span className="text-[10px] text-slate-500">Atualizando…</span>}
      </div>
      <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-[9px] font-medium text-slate-600">
        <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-amber-400" />Laranja: foi substituído</span>
        <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-blue-500" />Azul: substituiu alguém</span>
        <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-500" />Verde: dispensa deferida</span>
        <span className="text-slate-500">Permutas: horário final transcorrido, sem confirmação de execução. Dispensas: somente deferidas.</span>
      </div>
      <div className="grid grid-cols-7 text-center text-[9px] font-bold text-slate-500">
        {["S", "T", "Q", "Q", "S", "S", "D"].map((dia, indice) => <span key={`${dia}-${indice}`} className="py-1">{dia}</span>)}
      </div>
      {carregando && !erro ? <SkeletonCalendar days={dias.length} /> : erro ? null : <div className="grid grid-cols-7 overflow-hidden rounded-lg border border-slate-200 bg-white">
        {dias.map((dia) => {
          const doMes = dia.slice(0, 7) === mesAtual;
          const eventosDia = eventosPorDia.get(dia) || [];
          return <button
            key={dia}
            type="button"
            onClick={() => setDiaSelecionado(dia)}
            aria-pressed={diaSelecionado === dia}
            aria-label={`${formatarDataCalendario(dia, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}, ${eventosDia.length} movimentação(ões)`}
            className={`relative min-h-8 border-b border-r border-slate-100 text-[10px] font-semibold ${diaSelecionado === dia ? "bg-blue-50 ring-1 ring-inset ring-blue-500" : "hover:bg-slate-50"} ${doMes ? "text-slate-700" : "bg-slate-50 text-slate-400"}`}
          >
            {Number(dia.slice(-2))}
            {eventosDia.length > 0 && <span className="absolute inset-x-1 bottom-0.5 flex justify-center gap-0.5" aria-hidden="true">
              {eventosDia.slice(0, 3).map((evento) => <i key={evento.tipoEvento === "dispensa" ? `dispensa-${evento.dispensa.id}` : `${evento.permuta.id}-${evento.manifestacao.id}-${evento.dataMarcacao}`} className={`h-1 w-1 rounded-full ${evento.tipoEvento === "dispensa" ? "bg-emerald-500" : evento.chaveParticipacao === "foi_substituido" ? "bg-amber-500" : "bg-blue-500"}`} />)}
              {eventosDia.length > 3 && <i className="text-[7px] not-italic leading-none text-slate-500">+</i>}
            </span>}
          </button>;
        })}
      </div>}
      <div className="mt-2 space-y-1 border-t border-slate-200 pt-2">
        {erro && <p role="alert" className="text-[10px] font-medium text-rose-700">{erro}</p>}
        <p className="text-[10px] font-bold text-slate-600">Movimentações em {formatarDataCalendario(diaSelecionado, { day: "2-digit", month: "2-digit" })}</p>
        {carregando && !erro ? <div className="space-y-2 py-1" aria-busy="true"><Skeleton className="h-3 w-full" /><Skeleton className="h-3 w-4/5" /></div> : !erro && !eventosSelecionados.length && <p className="text-[10px] text-slate-500">Nenhuma movimentação neste dia.</p>}
        {eventosSelecionados.map((evento) => {
          if (evento.tipoEvento === "dispensa") {
            const dispensa = evento.dispensa;
            return <div key={`dispensa-${dispensa.id}`} className="rounded-md border-l-2 border-emerald-500 bg-emerald-50 p-1.5 text-[10px]">
              <strong className="text-emerald-900">Dispensa de serviço · Deferida</strong>
              <p className="mt-0.5 text-slate-600">Serviço {dataBrasileira(dispensa.data_servico)} · Turno {textoTurnoDispensa(dispensa.turno, dispensa.turno_descricao)} · {dispensa.horas_solicitadas} h · Compensação: {dispensa.origem_dispensa === "folga" ? "Folga disponível" : "Banco de Horas"}</p>
            </div>;
          }
          const permuta = evento.permuta;
          const manifestacao = evento.manifestacao;
          const coberto = permuta.solicitante_id === manifestacao.policial_id ? permuta.solicitante : permuta.destinatario;
          const substituto = permuta.solicitante_id === manifestacao.substituto_id ? permuta.solicitante : permuta.destinatario;
          const estado = STATUS[permuta.status] || { label: permuta.status || "Situação desconhecida", style: "border-slate-200 bg-slate-100 text-slate-700" };
          return <div key={`${permuta.id}-${manifestacao.id}-${evento.dataMarcacao}`} className={`rounded-md border-l-2 p-1.5 text-[10px] ${evento.chaveParticipacao === "foi_substituido" ? "border-amber-500 bg-amber-50" : "border-blue-500 bg-blue-50"}`}>
            <div className="flex flex-wrap items-center gap-1">
              <strong>{evento.classificacaoPolicial}</strong>
              <span>· {permuta.tipo === "TROCA_RECIPROCA" ? "Troca recíproca" : "Substituição simples"}</span>
              <span className={`rounded border px-1 py-0.5 text-[9px] font-semibold ${estado.style}`}>{estado.label}</span>
            </div>
            <p className="mt-0.5 text-slate-600">{nomePolicial(substituto)} substitui {nomePolicial(coberto)} · {manifestacao.horario_inicio?.slice(0, 5)}–{manifestacao.horario_fim?.slice(0, 5)}{manifestacao.horario_fim <= manifestacao.horario_inicio ? " (dia seguinte)" : ""}</p>
            <p className="mt-0.5 font-semibold text-slate-600">Horário final transcorrido; execução não confirmada.</p>
          </div>;
        })}
      </div>
    </section>
  );
}

export default function Permutas({ user }) {
  const location = useLocation();
  const navegar = useNavigate();
  const permutaDestinoId = new URLSearchParams(location.search).get("permuta_id") || "";
  const usuarioId = user?.id;
  const role = String(user?.role || "").trim().toLowerCase();
  const contextoPermutas = `${usuarioId || ""}:${role}:${user?.modo_acesso || ""}:${user?.is_master === true ? "master" : "regular"}`;
  const modoPolicial = user?.modo_acesso === "policial";
  const podeCriarPermuta = modoPolicial && (role === "policial" || role === "master" || user?.is_master === true);
  const isMaster = role === "master" || user?.is_master === true;
  const podeConsultarGeral = podeConsultarCalendario(user);
  const podeConsultarProprioCalendario = podeConsultarCalendarioProprio(user);
  const controleEscalaSolicitado = new URLSearchParams(location.search).get("visao") === "controle_escala" && podeConsultarGeral;
  const listagemOperacionalP1 = user?.modo_acesso === "administrativo" && (role === "p1" || role === "p1_escalante_servico_ordinario" || isMaster);
  const podeAdministrar = user?.modo_acesso === "administrativo" && (isMaster || role === "oficial");
  const podeAtualizarControleEscala = podeOperarControleEscala(user);
  const podeRetificarServicoEscala = podeRetificarEscala(user);
  const statusInicial = podeAdministrar ? "AGUARDANDO_ANALISE" : "";
  const [permutasArmazenadas, setPermutas] = useState([]);
  const [contextoPermutasCarregadas, setContextoPermutasCarregadas] = useState("");
  const [policiais, setPoliciais] = useState([]);
  const [buscaPolicialFiltro, setBuscaPolicialFiltro] = useState("");
  const [policiaisCalendario, setPoliciaisCalendario] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [carregandoPoliciais, setCarregandoPoliciais] = useState(podeCriarPermuta);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [erroPoliciais, setErroPoliciais] = useState("");
  const [sucesso, setSucesso] = useState("");
  const [formAberto, setFormAberto] = useState(false);
  const [edicao, setEdicao] = useState(null);
  const [buscaSubstitutoEdicao, setBuscaSubstitutoEdicao] = useState("");
  const [listaSubstitutosEdicaoAberta, setListaSubstitutosEdicaoAberta] = useState(false);
  const [enviandoEdicao, setEnviandoEdicao] = useState(false);
  const [tipo, setTipo] = useState("SUBSTITUICAO_SIMPLES");
  const [destinatarioId, setDestinatarioId] = useState("");
  const [buscaSubstituto, setBuscaSubstituto] = useState("");
  const [listaSubstitutosAberta, setListaSubstitutosAberta] = useState(false);
  const [motivoPermuta, setMotivoPermuta] = useState("");
  const [servico, setServico] = useState(SERVICO_VAZIO);
  const [permutaConfirmando, setPermutaConfirmando] = useState(null);
  const [confirmacaoExplicita, setConfirmacaoExplicita] = useState(false);
  const [servicoConfirmacao, setServicoConfirmacao] = useState(SERVICO_VAZIO);
  const erroConfirmacaoRef = useRef(null);
  const confirmacaoEmAndamentoRef = useRef(false);
  const [filtroStatus, setFiltroStatus] = useState(statusInicial);
  const [filtroPolicialId, setFiltroPolicialId] = useState("");
  const [filtroTipoLista, setFiltroTipoLista] = useState("");
  const [filtroDataInicioLista, setFiltroDataInicioLista] = useState("");
  const [filtroDataFimLista, setFiltroDataFimLista] = useState("");
  const [cartoesPermutaAbertos, setCartoesPermutaAbertos] = useState({});
  const [acaoAdministrativa, setAcaoAdministrativa] = useState(null);
  const [justificativaAdministrativa, setJustificativaAdministrativa] = useState("");
  const [mensagensDecisao, setMensagensDecisao] = useState({ mensagem_escalante: "", mensagem_policial_1: "", mensagem_policial_2: "" });
  const [servicosConferidos, setServicosConferidos] = useState(false);
  const [visaoGeralSelecionada, setVisaoGeralSelecionada] = useState("lista");
  const visaoGeral = controleEscalaSolicitado ? "controle_escala" : permutaDestinoId ? "lista" : visaoGeralSelecionada;
  const [modoCalendario, setModoCalendario] = useState("mes");
  const [referenciaCalendario, setReferenciaCalendario] = useState(dataLocalHoje());
  const [dataSelecionada, setDataSelecionada] = useState(dataLocalHoje());
  const [filtrosCalendario, setFiltrosCalendario] = useState({ policial_id: usuarioId || "", status: "DEFERIDA", tipo: "", participacao: "" });
  const [buscaPolicialCalendario, setBuscaPolicialCalendario] = useState("");
  const [listaPoliciaisCalendarioAberta, setListaPoliciaisCalendarioAberta] = useState(false);
  const [permutasCalendario, setPermutasCalendario] = useState([]);
  const [dispensasCalendario, setDispensasCalendario] = useState([]);
  const [contextoCalendarioCarregado, setContextoCalendarioCarregado] = useState("");
  const [carregandoCalendario, setCarregandoCalendario] = useState(false);
  const [erroCalendario, setErroCalendario] = useState("");
  const [atualizacaoCalendario, setAtualizacaoCalendario] = useState(0);
  const [calendariosMini, setCalendariosMini] = useState({});
  const [calendariosMiniChaveCarregada, setCalendariosMiniChaveCarregada] = useState("");
  const [contextoMiniCalendariosCarregado, setContextoMiniCalendariosCarregado] = useState("");
  const [erroMiniCalendarios, setErroMiniCalendarios] = useState(null);
  const [atualizacaoMiniCalendarios, setAtualizacaoMiniCalendarios] = useState(0);
  const [miniCalendariosAbertos, setMiniCalendariosAbertos] = useState({});
  const [servicosEscalaArmazenados, setServicosEscala] = useState([]);
  const [dispensasEscalaArmazenadas, setDispensasEscala] = useState([]);
  const [indicadoresEscalaArmazenados, setIndicadoresEscala] = useState({ pendentes: 0, aplicados: 0, revisao: 0, total: 0 });
  const [contextoEscalaCarregado, setContextoEscalaCarregado] = useState("");
  const [periodoEscala, setPeriodoEscala] = useState("7_dias");
  const [dataInicioEscala, setDataInicioEscala] = useState("");
  const [dataFimEscala, setDataFimEscala] = useState("");
  const [buscaEscala, setBuscaEscala] = useState("");
  const [secoesControleEscalaAbertas, setSecoesControleEscalaAbertas] = useState({ dispensas: true, pendentes: true });
  const [carregandoEscala, setCarregandoEscala] = useState(false);
  const [erroEscala, setErroEscala] = useState("");
  const [atualizacaoEscala, setAtualizacaoEscala] = useState(0);
  const [aplicandoDispensaId, setAplicandoDispensaId] = useState("");
  const [retificacaoEscala, setRetificacaoEscala] = useState(null);
  const [salvandoRetificacao, setSalvandoRetificacao] = useState(false);

  const permutas = contextoPermutasCarregadas === contextoPermutas ? permutasArmazenadas : LISTA_VAZIA;
  const filaEscalante = useMemo(() => agruparFilaEscalante(permutas), [permutas]);
  const servicosEscala = contextoEscalaCarregado === contextoPermutas ? servicosEscalaArmazenados : LISTA_VAZIA;
  const escalaDoContexto = contextoEscalaCarregado === contextoPermutas;
  const indicadoresEscala = contextoEscalaCarregado === contextoPermutas
    ? indicadoresEscalaArmazenados
    : { pendentes: 0, aplicados: 0, revisao: 0, total: 0 };

  const [escalasExpandidas, setEscalasExpandidas] = useState({});
  const versaoControleEscala = useRef(0);
  const intervaloEscala = useMemo(() => obterPeriodoControleEscala(periodoEscala, dataHojeFortaleza(), dataInicioEscala, dataFimEscala), [periodoEscala, dataInicioEscala, dataFimEscala]);
  const hojeOperacional = dataHojeFortaleza();
  const listasEscala = useMemo(() => separarServicosControleEscala(servicosEscala, intervaloEscala, hojeOperacional), [servicosEscala, intervaloEscala, hojeOperacional]);
  const listasEscalaVisiveis = useMemo(() => {
    const termo = normalizarBuscaDispensa(buscaEscala);
    if (!termo) return listasEscala;
    const contemTermo = (policial) => [policial?.nome_guerra, policial?.matricula, policial?.numeral]
      .some((valor) => normalizarBuscaDispensa(valor).includes(termo));
    return Object.fromEntries(Object.entries(listasEscala).map(([chave, itens]) => [chave, itens.filter((item) =>
      contemTermo(item.policial) || contemTermo(item.substituto)
      || contemTermo(item.permuta?.solicitante) || contemTermo(item.permuta?.destinatario))]));
  }, [buscaEscala, listasEscala]);
  const dispensasEscalaVisiveis = useMemo(() => filtrarDispensasEscala(dispensasEscalaArmazenadas, buscaEscala), [dispensasEscalaArmazenadas, buscaEscala]);
  const dispensasPendentesVisiveis = useMemo(() => dispensasEscalaVisiveis.filter((item) => item.aplicacao_escala_status !== "APLICADA_NA_ESCALA"), [dispensasEscalaVisiveis]);
  const dispensasAplicadasVisiveis = useMemo(() => dispensasEscalaVisiveis.filter((item) => item.aplicacao_escala_status === "APLICADA_NA_ESCALA"), [dispensasEscalaVisiveis]);

  const versaoConsultaLista = useRef(0);

  useEffect(() => {
    if (!erro || !permutaConfirmando) return;
    erroConfirmacaoRef.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
  }, [erro, permutaConfirmando]);

  const parametrosConsulta = useMemo(() => {
    if (permutaDestinoId) return { permuta_id: permutaDestinoId };
    if (!podeConsultarGeral) return { policial_id: usuarioId };
    return {
      ...(filtroStatus ? { status: filtroStatus } : {}),
      ...(filtroPolicialId ? { policial_id: filtroPolicialId } : {}),
      ...(filtroTipoLista ? { tipo: filtroTipoLista } : {}),
      ...(filtroDataInicioLista ? { data_inicio: filtroDataInicioLista, data_fim: filtroDataFimLista } : {}),
    };
  }, [filtroStatus, filtroPolicialId, filtroTipoLista, filtroDataInicioLista, filtroDataFimLista, podeConsultarGeral, usuarioId, permutaDestinoId]);

  const carregar = useCallback(async () => {
    if (!usuarioId) return;
    const versao = ++versaoConsultaLista.current;
    const datasIncompletas = Boolean(filtroDataInicioLista) !== Boolean(filtroDataFimLista);
    const intervaloInvalido = filtroDataInicioLista && filtroDataFimLista
      && (filtroDataInicioLista > filtroDataFimLista
        || (Date.parse(`${filtroDataFimLista}T00:00:00Z`) - Date.parse(`${filtroDataInicioLista}T00:00:00Z`)) / 86400000 > 44);
    if (datasIncompletas || intervaloInvalido) {
      setPermutas([]);
      setContextoPermutasCarregadas(contextoPermutas);
      setErro(datasIncompletas ? "Informe as datas inicial e final do serviço." : "O período de serviço não pode exceder 45 dias nem começar após a data final.");
      setCarregando(false);
      return;
    }
    try {
      const resultado = await listarPermutas(parametrosConsulta);
      if (versao === versaoConsultaLista.current) {
        setPermutas(resultado.permutas || []);
        setContextoPermutasCarregadas(contextoPermutas);
      }
    } catch (error) {
      if (versao === versaoConsultaLista.current) setErro(error.message || "Não foi possível carregar suas permutas.");
    } finally {
      if (versao === versaoConsultaLista.current) setCarregando(false);
    }
  }, [parametrosConsulta, usuarioId, filtroDataInicioLista, filtroDataFimLista, contextoPermutas]);

  useEffect(() => {
    if (!usuarioId) return undefined;
    let ativo = true;
    const versao = ++versaoConsultaLista.current;
    const temporizador = window.setTimeout(() => {
      const datasIncompletas = Boolean(filtroDataInicioLista) !== Boolean(filtroDataFimLista);
      const intervaloInvalido = filtroDataInicioLista && filtroDataFimLista
        && (filtroDataInicioLista > filtroDataFimLista
          || (Date.parse(`${filtroDataFimLista}T00:00:00Z`) - Date.parse(`${filtroDataInicioLista}T00:00:00Z`)) / 86400000 > 44);
      if (datasIncompletas || intervaloInvalido) {
        if (ativo && versao === versaoConsultaLista.current) {
          setErro(datasIncompletas ? "Informe as datas inicial e final do serviço." : "O período de serviço não pode exceder 45 dias nem começar após a data final.");
          setPermutas([]);
          setContextoPermutasCarregadas(contextoPermutas);
          setCarregando(false);
        }
        return;
      }
      if (ativo && versao === versaoConsultaLista.current) {
        setErro("");
        setCarregando(true);
      }
      listarPermutas(parametrosConsulta)
      .then((resultado) => {
        if (ativo && versao === versaoConsultaLista.current) {
          setPermutas(resultado.permutas || []);
          setContextoPermutasCarregadas(contextoPermutas);
        }
      })
      .catch((error) => { if (ativo && versao === versaoConsultaLista.current) setErro(error.message || "Não foi possível carregar suas permutas."); })
      .finally(() => { if (ativo && versao === versaoConsultaLista.current) setCarregando(false); });
    }, 250);
    return () => { ativo = false; window.clearTimeout(temporizador); };
  }, [parametrosConsulta, usuarioId, filtroDataInicioLista, filtroDataFimLista, contextoPermutas]);
  useEffect(() => {
    if (!podeCriarPermuta) return undefined;
    let ativo = true;
    getPoliciaisPermutas()
      .then((lista) => { if (ativo) setPoliciais(lista || []); })
      .catch((error) => { if (ativo) setErroPoliciais(error.message || "Não foi possível carregar os policiais disponíveis."); })
      .finally(() => { if (ativo) setCarregandoPoliciais(false); });
    return () => { ativo = false; };
  }, [podeCriarPermuta]);

  useEffect(() => {
    if (!podeConsultarGeral) return undefined;
    let ativo = true;
    getPoliciaisPermutasCalendario()
      .then((lista) => { if (ativo) setPoliciaisCalendario(lista || []); })
      .catch((error) => { if (ativo) setErroPoliciais(error.message || "Não foi possível carregar os policiais do calendário."); });
    return () => { ativo = false; };
  }, [podeConsultarGeral]);

  useEffect(() => {
    if (!podeConsultarGeral || visaoGeral !== "controle_escala") return undefined;
    let ativo = true;
    const versao = ++versaoControleEscala.current;
    const temporizador = window.setTimeout(() => {
      setCarregandoEscala(true);
      setErroEscala("");
      if (intervaloEscala.erro) {
        setServicosEscala([]);
        setDispensasEscala([]);
        setIndicadoresEscala({ pendentes: 0, aplicados: 0, revisao: 0, total: 0, dispensas_autorizadas: 0 });
        setContextoEscalaCarregado(contextoPermutas);
        setCarregandoEscala(false);
        return;
      }
      listarControleEscala({ permuta_id: controleEscalaSolicitado ? permutaDestinoId : "", dispensas_data_inicio: intervaloEscala.inicio, dispensas_data_fim: intervaloEscala.fim })
        .then((resultado) => {
          if (ativo && versao === versaoControleEscala.current) {
            setServicosEscala(resultado.servicos || []);
            setDispensasEscala(resultado.dispensas_autorizadas || []);
            setIndicadoresEscala(resultado.indicadores || { pendentes: 0, aplicados: 0, revisao: 0, total: 0 });
            setContextoEscalaCarregado(contextoPermutas);
          }
        })
        .catch((error) => { if (ativo && versao === versaoControleEscala.current) setErroEscala(error.message || "Não foi possível consultar o Controle de Escala."); })
        .finally(() => { if (ativo && versao === versaoControleEscala.current) setCarregandoEscala(false); });
    }, 250);
    return () => { ativo = false; window.clearTimeout(temporizador); };
  }, [podeConsultarGeral, visaoGeral, atualizacaoEscala, controleEscalaSolicitado, permutaDestinoId, contextoPermutas, intervaloEscala.inicio, intervaloEscala.fim, intervaloEscala.erro]);

  const enviadas = useMemo(() => permutas.filter((item) => item.solicitante_id === usuarioId), [permutas, usuarioId]);
  const recebidas = useMemo(() => permutas.filter((item) => item.destinatario_id === usuarioId), [permutas, usuarioId]);
  const substitutosFiltrados = useMemo(() => filtrarPoliciaisSubstitutos(policiais, { usuarioId, busca: buscaSubstituto }), [policiais, usuarioId, buscaSubstituto]);
  const substitutosEdicaoFiltrados = useMemo(() => filtrarPoliciaisSubstitutos(policiais, { usuarioId, busca: buscaSubstitutoEdicao }), [policiais, usuarioId, buscaSubstitutoEdicao]);
  const policiaisCalendarioFiltrados = useMemo(() => filtrarPoliciaisPorBusca(policiaisCalendario, { busca: buscaPolicialCalendario }), [policiaisCalendario, buscaPolicialCalendario]);
  const policiaisOrdenados = useMemo(() => {
    const encontrados = filtrarPoliciaisPorBusca(policiais, { busca: buscaPolicialFiltro });
    const selecionado = policiais.find((item) => String(item.id) === String(filtroPolicialId));
    return filtrarPoliciaisPorBusca(selecionado && !encontrados.some((item) => item.id === selecionado.id) ? [...encontrados, selecionado] : encontrados);
  }, [policiais, buscaPolicialFiltro, filtroPolicialId]);
  const idsMiniCalendarios = useMemo(() => obterIdsMiniCalendariosAbertos(permutas, miniCalendariosAbertos, {
    usuarioId, podeConsultarGeral,
  }), [permutas, podeConsultarGeral, usuarioId, miniCalendariosAbertos]);
  const idsMiniCalendariosChave = idsMiniCalendarios.join(",");
  const diasCalendario = useMemo(() => obterDiasCalendario(referenciaCalendario, modoCalendario), [referenciaCalendario, modoCalendario]);
  const dataInicioConsultaCalendario = deslocarData(diasCalendario[0], -1);
  const dataFimConsultaCalendario = diasCalendario.at(-1) || "";
  const inicioIndicadoresCalendario = modoCalendario === "semana" ? diasCalendario[0] : `${referenciaCalendario.slice(0, 7)}-01`;
  const fimIndicadoresCalendario = modoCalendario === "semana" ? diasCalendario.at(-1) : (() => {
    const [ano, mes] = referenciaCalendario.split("-").map(Number);
    const diaFinal = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
    return `${ano}-${String(mes).padStart(2, "0")}-${String(diaFinal).padStart(2, "0")}`;
  })();
  const referenciaMiniCalendario = dataLocalHoje();
  const diasMiniCalendario = useMemo(() => obterDiasCalendario(referenciaMiniCalendario, "mes"), [referenciaMiniCalendario]);
  const inicioMiniCalendario = deslocarData(diasMiniCalendario[0], -1);
  const fimMiniCalendario = diasMiniCalendario.at(-1) || "";
  const idPolicialCalendario = podeConsultarGeral ? filtrosCalendario.policial_id : usuarioId;
  const chaveConsultaMiniCalendarios = `${contextoPermutas}|${idsMiniCalendariosChave}|${inicioMiniCalendario}|${fimMiniCalendario}|${atualizacaoMiniCalendarios}`;
  const dadosMiniCalendariosVisiveis = contextoMiniCalendariosCarregado === contextoPermutas ? calendariosMini : {};
  const contextoConsultaCalendario = `${contextoPermutas}|${idPolicialCalendario || ""}|${modoCalendario}|${referenciaCalendario}|${JSON.stringify(filtrosCalendario)}`;
  const calendarioAutorizado = contextoCalendarioCarregado === contextoConsultaCalendario;
  const permutasCalendarioVisiveis = calendarioAutorizado ? permutasCalendario : LISTA_VAZIA;
  const dispensasCalendarioVisiveis = calendarioAutorizado ? dispensasCalendario : LISTA_VAZIA;
  const carregamentoInicialCalendario = visaoGeral === "calendario"
    && Boolean(idPolicialCalendario)
    && (carregandoCalendario || contextoCalendarioCarregado !== contextoConsultaCalendario);
  const indicadoresCalendario = useMemo(() => calcularIndicadoresCalendario(permutasCalendarioVisiveis, {
    policialId: idPolicialCalendario,
    participacao: filtrosCalendario.participacao,
    status: filtrosCalendario.status,
    tipo: filtrosCalendario.tipo,
    dataInicio: inicioIndicadoresCalendario,
    dataFim: fimIndicadoresCalendario,
  }), [permutasCalendarioVisiveis, filtrosCalendario, idPolicialCalendario, inicioIndicadoresCalendario, fimIndicadoresCalendario]);
  const policialCalendarioSelecionado = podeConsultarGeral
    ? policiaisCalendario.find((policial) => policial.id === idPolicialCalendario) || (idPolicialCalendario === usuarioId ? user : null)
    : user;

  useEffect(() => {
    if (visaoGeral !== "lista" || !idsMiniCalendariosChave || !inicioMiniCalendario || !fimMiniCalendario
      || calendariosMiniChaveCarregada === chaveConsultaMiniCalendarios) return undefined;
    let ativo = true;
    const ids = idsMiniCalendariosChave.split(",");
    Promise.all([
      listarCalendariosMini(ids, inicioMiniCalendario, fimMiniCalendario),
      listarDispensasDeferidasCalendario(ids, inicioMiniCalendario, fimMiniCalendario),
    ])
      .then(([resultado, resultadoDispensas]) => {
        if (!ativo) return;
        setCalendariosMini(Object.fromEntries(ids.map((policialId) => [policialId, {
          permutas: resultado.find((item) => item.policial_id === policialId)?.permutas || [],
          dispensas: (resultadoDispensas.dispensas || []).filter((item) => item.policial_id === policialId),
        }])));
        setCalendariosMiniChaveCarregada(chaveConsultaMiniCalendarios);
        setContextoMiniCalendariosCarregado(contextoPermutas);
        setErroMiniCalendarios(null);
      })
      .catch((error) => {
        if (ativo) setErroMiniCalendarios({ chave: chaveConsultaMiniCalendarios, mensagem: error.message || "Não foi possível carregar os mini calendários." });
      });
    return () => { ativo = false; };
  }, [visaoGeral, idsMiniCalendariosChave, inicioMiniCalendario, fimMiniCalendario, calendariosMiniChaveCarregada, chaveConsultaMiniCalendarios, contextoPermutas]);

  useEffect(() => {
    if (!podeConsultarProprioCalendario || visaoGeral !== "calendario" || !usuarioId || !dataFimConsultaCalendario || !idPolicialCalendario) return undefined;
    let ativo = true;
    const { policial_id: idSelecionado, ...filtros } = filtrosCalendario;
    Promise.all([listarPermutas({
      ...(podeConsultarGeral ? { policial_id: idSelecionado } : {}),
      ...filtros,
      data_inicio: dataInicioConsultaCalendario,
      data_fim: dataFimConsultaCalendario,
      calendario: "individual",
    }), listarDispensasDeferidasCalendario([idPolicialCalendario], dataInicioConsultaCalendario, dataFimConsultaCalendario)])
      .then(([resultado, resultadoDispensas]) => {
        if (!ativo) return;
        setPermutasCalendario(resultado.permutas || []);
        setDispensasCalendario(resultadoDispensas.dispensas || []);
        setContextoCalendarioCarregado(contextoConsultaCalendario);
        setErroCalendario("");
      })
      .catch((error) => {
        if (ativo) {
          setPermutasCalendario([]);
          setDispensasCalendario([]);
          setContextoCalendarioCarregado(contextoConsultaCalendario);
          setErroCalendario(error.message || "Não foi possível carregar o calendário de Permutas.");
        }
      })
      .finally(() => { if (ativo) setCarregandoCalendario(false); });
    return () => { ativo = false; };
  }, [podeConsultarProprioCalendario, podeConsultarGeral, visaoGeral, usuarioId, idPolicialCalendario, filtrosCalendario, dataInicioConsultaCalendario, dataFimConsultaCalendario, atualizacaoCalendario, contextoConsultaCalendario]);

  const eventosCalendario = useMemo(() => idPolicialCalendario ? criarEventosCalendarioCompleto(permutasCalendarioVisiveis, dispensasCalendarioVisiveis, {
      policialId: idPolicialCalendario,
      participacao: filtrosCalendario.participacao,
      status: filtrosCalendario.status,
      tipo: filtrosCalendario.tipo,
      dataInicio: dataInicioConsultaCalendario,
      dataFim: dataFimConsultaCalendario,
    }) : [], [permutasCalendarioVisiveis, dispensasCalendarioVisiveis, idPolicialCalendario, filtrosCalendario, dataInicioConsultaCalendario, dataFimConsultaCalendario]);
  const eventosPorDia = useMemo(() => {
    const diasVisiveis = new Set(diasCalendario);
    const mapa = new Map();
    for (const evento of eventosCalendario) {
      if (!diasVisiveis.has(evento.dataMarcacao)) continue;
      mapa.set(evento.dataMarcacao, [...(mapa.get(evento.dataMarcacao) || []), evento]);
    }
    return mapa;
  }, [eventosCalendario, diasCalendario]);
  const eventosDiaSelecionado = eventosPorDia.get(dataSelecionada) || [];

  const limparMensagens = () => { setErro(""); setSucesso(""); };
  function alterarFiltroLista(campo, valor) {
    versaoConsultaLista.current += 1;
    setErro("");
    setCarregando(true);
    const setters = {
      data_inicio: setFiltroDataInicioLista,
      data_fim: setFiltroDataFimLista,
      status: setFiltroStatus,
      tipo: setFiltroTipoLista,
      policial_id: setFiltroPolicialId,
    };
    setters[campo](valor);
  }
  const atualizarLista = () => {
    setErro("");
    if (visaoGeral === "calendario") {
      setErroCalendario("");
      setCarregandoCalendario(Boolean(idPolicialCalendario));
      setAtualizacaoCalendario((atual) => atual + 1);
      return;
    }
    if (visaoGeral === "controle_escala") {
      setAtualizacaoEscala((atual) => atual + 1);
      return;
    }
    setCarregando(true);
    setAtualizacaoMiniCalendarios((atual) => atual + 1);
    void carregar();
  };

  function alterarFiltrosCalendario(atualizar) {
    setErroCalendario("");
    const novosFiltros = typeof atualizar === "function" ? atualizar(filtrosCalendario) : atualizar;
    setCarregandoCalendario(Boolean(novosFiltros.policial_id));
    setPermutasCalendario([]);
    setDispensasCalendario([]);
    setFiltrosCalendario(novosFiltros);
  }

  function buscarPolicialCalendario(valor) {
    setBuscaPolicialCalendario(valor);
    setListaPoliciaisCalendarioAberta(true);
    if (filtrosCalendario.policial_id) {
      alterarFiltrosCalendario((atual) => ({ ...atual, policial_id: "" }));
    }
  }

  function selecionarPolicialCalendario(policial) {
    setBuscaPolicialCalendario("");
    setListaPoliciaisCalendarioAberta(false);
    alterarFiltrosCalendario((atual) => ({ ...atual, policial_id: policial.id }));
  }

  function alternarMiniCalendario(chave) {
    setMiniCalendariosAbertos((abertos) => ({ ...abertos, [chave]: !abertos[chave] }));
  }

  function alternarCartaoPermuta(permutaId) {
    setCartoesPermutaAbertos((abertos) => alternarEstadoLinhaPermuta(abertos, permutaId));
  }

  async function enviarNovaPermuta(evento) {
    evento.preventDefault();
    limparMensagens();
    if (!destinatarioId || destinatarioId === usuarioId) {
      setErro("Selecione outro policial como substituto.");
      return;
    }
    const destinatarioElegivel = filtrarPoliciaisSubstitutos(policiais, { usuarioId }).some((policial) => policial.id === destinatarioId);
    if (!destinatarioElegivel) {
      setErro("Selecione um policial em atividade que não ocupe posto de oficial.");
      return;
    }
    const motivo = motivoPermuta.trim();
    if (!motivo || Array.from(motivo).length > LIMITE_MOTIVO_PERMUTA) {
      setErro("Informe o motivo da permuta com até 500 caracteres.");
      return;
    }
    const erroServico = validarServico(servico);
    if (erroServico) { setErro(erroServico); return; }
    setEnviando(true);
    try {
      await criarPermuta({ tipo, destinatario_id: destinatarioId, motivo, servico });
      setSucesso("Solicitação enviada. Sua concordância foi registrada; agora aguardamos a confirmação do destinatário.");
      setFormAberto(false);
      setTipo("SUBSTITUICAO_SIMPLES");
      setDestinatarioId("");
      setBuscaSubstituto("");
      setListaSubstitutosAberta(false);
      setMotivoPermuta("");
      setServico(SERVICO_VAZIO);
      setAtualizacaoMiniCalendarios((atual) => atual + 1);
      await carregar();
    } catch (error) {
      setErro(error.message || "Não foi possível enviar a permuta.");
    } finally {
      setEnviando(false);
    }
  }

  function abrirEdicaoPermuta(item) {
    const servicoOriginal = (item.manifestacoes || []).find((manifestacao) => manifestacao.policial_id === item.solicitante_id);
    if (item.solicitante_id !== usuarioId || !["AGUARDANDO_CONFIRMACAO", "AGUARDANDO_ANALISE"].includes(item.status) || !servicoOriginal) return;
    limparMensagens();
    setFormAberto(false);
    setEdicao({
      permuta_id: item.id,
      atualizada_em: item.atualizada_em,
      destinatario_id: item.destinatario_id,
      motivo: item.motivo || "",
      servico: {
        data: String(servicoOriginal.data_servico || "").slice(0, 10),
        turno: servicoOriginal.turno || "",
        horario_inicio: String(servicoOriginal.horario_inicio || "").slice(0, 5),
        horario_fim: String(servicoOriginal.horario_fim || "").slice(0, 5),
        descricao: servicoOriginal.descricao || "",
      },
    });
    setBuscaSubstitutoEdicao(formatarIdentificacaoPolicial(item.destinatario));
    setListaSubstitutosEdicaoAberta(false);
  }

  async function salvarEdicaoPermuta(evento) {
    evento.preventDefault();
    if (!edicao || !usuarioId) return;
    limparMensagens();
    if (!edicao.destinatario_id || edicao.destinatario_id === usuarioId) {
      setErro("Selecione outro policial como substituto.");
      return;
    }
    if (!filtrarPoliciaisSubstitutos(policiais, { usuarioId }).some((policial) => policial.id === edicao.destinatario_id)) {
      setErro("Selecione um policial em atividade elegível.");
      return;
    }
    const motivo = edicao.motivo.trim();
    if (!motivo || Array.from(motivo).length > LIMITE_MOTIVO_PERMUTA) {
      setErro("Informe o motivo da permuta com até 500 caracteres.");
      return;
    }
    const erroServico = validarServico(edicao.servico);
    if (erroServico) { setErro(erroServico); return; }
    setEnviandoEdicao(true);
    try {
      await editarPermuta({ ...edicao, motivo, servico: edicao.servico });
      setEdicao(null);
      setListaSubstitutosEdicaoAberta(false);
      setSucesso("Solicitação atualizada. As confirmações anteriores foram invalidadas e o destinatário precisa confirmar novamente.");
      setAtualizacaoMiniCalendarios((atual) => atual + 1);
      await carregar();
    } catch (error) {
      setErro(error.message || "Não foi possível editar a permuta.");
    } finally {
      setEnviandoEdicao(false);
    }
  }

  function abrirConfirmacao(permuta) {
    limparMensagens();
    setPermutaConfirmando(permuta);
    setConfirmacaoExplicita(false);
    setServicoConfirmacao(SERVICO_VAZIO);
  }

  async function confirmarParticipacao(evento) {
    evento.preventDefault();
    if (!permutaConfirmando || confirmacaoEmAndamentoRef.current) return;
    limparMensagens();
    if (!confirmacaoExplicita) {
      setErro("Marque a caixa de confirmação para continuar.");
      return;
    }
    const registraServico = permutaConfirmando.tipo === "TROCA_RECIPROCA" && usuarioId === permutaConfirmando.destinatario_id;
    if (registraServico) {
      const erroServico = validarServico(servicoConfirmacao);
      if (erroServico) { setErro(erroServico); return; }
    }
    confirmacaoEmAndamentoRef.current = true;
    setEnviando(true);
    try {
      const resultado = await confirmarPermuta(permutaConfirmando.id, registraServico ? servicoConfirmacao : undefined);
      setSucesso(resultado.status === "AGUARDANDO_ANALISE"
        ? "Confirmação registrada. A solicitação segue para análise do Oficial."
        : "Confirmação registrada. A solicitação aguarda a confirmação do outro policial.");
      setPermutaConfirmando(null);
      setAtualizacaoMiniCalendarios((atual) => atual + 1);
      await carregar();
    } catch (error) {
      setErro(error.message || "Não foi possível registrar sua confirmação.");
    } finally {
      confirmacaoEmAndamentoRef.current = false;
      setEnviando(false);
    }
  }

  function fecharConfirmacao() {
    if (enviando) return;
    setPermutaConfirmando(null);
    setConfirmacaoExplicita(false);
    setServicoConfirmacao(SERVICO_VAZIO);
  }

  function limparFiltros() {
    versaoConsultaLista.current += 1;
    setErro("");
    setFiltroStatus("");
    setFiltroPolicialId("");
    setFiltroTipoLista("");
    setFiltroDataInicioLista("");
    setFiltroDataFimLista("");
    setCarregando(true);
  }

  function navegarCalendario(direcao) {
    const proximaReferencia = deslocarReferenciaCalendario(referenciaCalendario, modoCalendario, direcao);
    setErroCalendario("");
    setCarregandoCalendario(Boolean(filtrosCalendario.policial_id));
    setReferenciaCalendario(proximaReferencia);
    setDataSelecionada(proximaReferencia);
  }

  function trocarModoCalendario(modo) {
    if (modo === modoCalendario) return;
    setErroCalendario("");
    setCarregandoCalendario(Boolean(filtrosCalendario.policial_id));
    setModoCalendario(modo);
    const dias = obterDiasCalendario(referenciaCalendario, modo);
    if (!dias.includes(dataSelecionada)) setDataSelecionada(referenciaCalendario);
  }

  function irParaHoje() {
    const hoje = dataLocalHoje();
    if (hoje === referenciaCalendario) {
      setDataSelecionada(hoje);
      return;
    }
    setErroCalendario("");
    setCarregandoCalendario(Boolean(filtrosCalendario.policial_id));
    setReferenciaCalendario(hoje);
    setDataSelecionada(hoje);
  }

  function abrirDecisao(permuta, deferir) {
    if (!podeAdministrar || !podeDecidirPermuta(user, permuta.status)) return;
    limparMensagens();
    setAcaoAdministrativa({ permuta, tipo: "decidir", deferir });
    setJustificativaAdministrativa("");
    setMensagensDecisao({ mensagem_escalante: "", mensagem_policial_1: "", mensagem_policial_2: "" });
    setServicosConferidos(false);
  }

  function abrirCancelamento(permuta) {
    if (!podeCancelarPermuta(user, permuta)) return;
    limparMensagens();
    setAcaoAdministrativa({ permuta, tipo: "cancelar" });
    setJustificativaAdministrativa("");
    setMensagensDecisao({ mensagem_escalante: "", mensagem_policial_1: "", mensagem_policial_2: "" });
    setServicosConferidos(false);
  }

  async function executarAcaoAdministrativa(evento) {
    evento.preventDefault();
    if (!acaoAdministrativa) return;
    const { permuta, tipo: tipoAcao, deferir } = acaoAdministrativa;
    const cancelamentoSolicitante = tipoAcao === "cancelar"
      && permuta.solicitante_id === usuarioId
      && ["AGUARDANDO_CONFIRMACAO", "AGUARDANDO_ANALISE"].includes(permuta.status);
    if (tipoAcao === "decidir" && !podeAdministrar) return;
    if (tipoAcao === "decidir" && !podeDecidirPermuta(user, permuta.status)) return;
    if (tipoAcao === "cancelar" && !podeCancelarPermuta(user, permuta)) return;
    const justificativa = justificativaAdministrativa.trim();
    if (tipoAcao === "cancelar" && ((!cancelamentoSolicitante && !justificativa) || justificativa.length > 3000)) {
      setErro(cancelamentoSolicitante ? "O motivo pode ter até 3000 caracteres." : "Informe justificativa de cancelamento de até 3000 caracteres.");
      return;
    }
    if (tipoAcao === "decidir" && Object.values(mensagensDecisao).some((mensagem) => Array.from(mensagem.trim()).length > 3000)) {
      setErro("Cada mensagem pode ter até 3000 caracteres.");
      return;
    }
    if (tipoAcao === "decidir" && !servicosConferidos) {
      setErro("Confirme que conferiu os serviços informados antes de registrar a decisão.");
      return;
    }
    if (tipoAcao === "decidir" && !window.confirm(deferir
      ? "Confirma o deferimento desta permuta após conferir os serviços informados?"
      : "Confirma o indeferimento desta permuta?")) return;
    if (tipoAcao === "cancelar" && !window.confirm(cancelamentoSolicitante
      ? "Confirma o cancelamento da sua solicitação? O registro permanecerá no histórico."
      : "Confirma o cancelamento desta permuta deferida? O registro permanecerá no histórico.")) return;

    limparMensagens();
    setEnviando(true);
    try {
      const resultado = tipoAcao === "decidir"
        ? await decidirPermuta(permuta.id, deferir, true, mensagensDecisao)
        : await cancelarPermuta(permuta.id, justificativa);
      setPermutas((atuais) => atualizarStatusPermuta(atuais, permuta.id, resultado.status));
      setSucesso(tipoAcao === "cancelar"
        ? cancelamentoSolicitante ? "Solicitação cancelada. O registro permanece no histórico." : "Permuta cancelada. O deferimento e o cancelamento permanecem no histórico."
        : resultado.status === "DEFERIDA" ? "Permuta deferida." : "Permuta indeferida e mantida no histórico.");
      setAcaoAdministrativa(null);
      setAtualizacaoMiniCalendarios((atual) => atual + 1);
      setJustificativaAdministrativa("");
      setMensagensDecisao({ mensagem_escalante: "", mensagem_policial_1: "", mensagem_policial_2: "" });
      setServicosConferidos(false);
      await carregar();
    } catch (error) {
      setErro(error.message || "Não foi possível registrar a decisão.");
    } finally {
      setEnviando(false);
    }
  }

  async function executarAcaoFluxo(permuta, acao) {
    if (!podeOperarFluxoPermuta(user, permuta, acao)) return;
    limparMensagens();
    setEnviando(true);
    try {
      const resultado = acao === "aplicar"
        ? await aplicarPermutaDiretoNaEscala(permuta.id)
        : await encaminharPermutaAoOficial(permuta.id);
      setPermutas((atuais) => atualizarStatusPermuta(atuais, permuta.id, resultado.status));
      setSucesso(acao === "aplicar" ? "Permuta aplicada diretamente na escala." : "Permuta encaminhada para análise do Oficial.");
      setAtualizacaoMiniCalendarios((atual) => atual + 1);
      await carregar();
    } catch (error) {
      setErro(error.message || "Não foi possível atualizar o Fluxo de Permutas.");
    } finally {
      setEnviando(false);
    }
  }

  function renderCartaoPermuta({ item, direcao }) {
    const solicitante = nomePolicial(item.solicitante);
    const destinatario = nomePolicial(item.destinatario);
    const estado = { ...(STATUS[item.status] || { style: "border-slate-200 bg-slate-100 text-slate-700" }), label: situacaoAtualPermuta(item) };
    const participantes = [
      { id: item.solicitante_id, nome: solicitante, policial: item.solicitante, papel: "Solicitante" },
      { id: item.destinatario_id, nome: destinatario, policial: item.destinatario, papel: "Substituto indicado" },
    ];
    const confirmados = new Set((item.confirmacoes || []).map((confirmacao) => confirmacao.policial_id));
    const aguardaMinhaConfirmacao = item.status === "AGUARDANDO_CONFIRMACAO"
      && participantes.some((participante) => participante.id === usuarioId)
      && !confirmados.has(usuarioId);
    const nomesPorId = new Map([
      ...participantes.map((participante) => [participante.id, identificacaoPolicial(participante.policial) || "Identificação indisponível"]),
      ...policiais.map((policial) => [policial.id, identificacaoPolicial(policial) || "Identificação indisponível"]),
    ]);
    const cartaoExpandido = Boolean(cartoesPermutaAbertos[item.id] || permutaDestinoId === item.id);
    const servicosResumo = [...(item.manifestacoes || [])].sort((a, b) => String(a.data_servico).localeCompare(String(b.data_servico))
      || String(a.horario_inicio).localeCompare(String(b.horario_inicio)));
    const comentarios = [
      ...(item.motivo ? [{ id: "motivo", autor: identificacaoPolicial(item.solicitante) || "Identificação indisponível", papel: "Solicitante", tipo: "Motivo declarado", texto: item.motivo, ocorrido_em: item.criada_em }] : []),
      ...(item.manifestacoes || []).filter((manifestacao) => manifestacao.descricao).map((manifestacao) => ({
        id: `manifestacao-${manifestacao.id}`,
        autor: nomesPorId.get(manifestacao.policial_id) || "Identificação indisponível",
        papel: manifestacao.policial_id === item.solicitante_id ? "Solicitante" : "Substituto",
        tipo: "Descrição do serviço",
        texto: manifestacao.descricao,
        ocorrido_em: manifestacao.criada_em || null,
      })),
      ...(item.historico || []).flatMap((evento) => mensagensDecisaoExibiveis(evento, item).map(([rotulo, texto]) => ({
        id: `${evento.id}-${rotulo}`,
        autor: evento.ator ? identificacaoPolicial(evento.ator) || "Oficial" : "Oficial",
        papel: rotulo,
        tipo: "Mensagem do Oficial",
        tom: "oficial",
        texto,
        ocorrido_em: evento.ocorrido_em || null,
      }))),
    ];

    return (
      <article key={`${direcao}-${item.id}`} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <button
          type="button"
          aria-expanded={cartaoExpandido}
          aria-controls={cartaoExpandido ? `detalhes-permuta-${item.id}` : undefined}
          aria-label={`${cartaoExpandido ? "Recolher" : "Expandir"} permuta entre ${item.solicitante?.nome_guerra || "solicitante sem nome de guerra registrado"} e ${item.destinatario?.nome_guerra || "substituto sem nome de guerra registrado"}`}
          onClick={() => alternarCartaoPermuta(item.id)}
          className="flex w-full min-w-0 items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:bg-blue-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 sm:items-center sm:p-3.5"
        >
          <ChevronDown aria-hidden="true" className={`mt-0.5 h-5 w-5 shrink-0 text-blue-700 transition-transform sm:mt-0 ${cartaoExpandido ? "rotate-180" : ""}`} />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-bold text-slate-900">
              <span>Solicitante: {item.solicitante?.nome_guerra || "Nome de guerra não registrado"}</span>
              <span>Substituto: {item.destinatario?.nome_guerra || "Nome de guerra não registrado"}</span>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
              {servicosResumo.length ? servicosResumo.map((manifestacao) => <span key={manifestacao.id} className="font-medium">
                {dataBrasileira(manifestacao.data_servico)} · Turno {manifestacao.turno || "—"}
              </span>) : <span>Datas e turnos não informados</span>}
            </div>
          </div>
          <span className={`inline-flex shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold ${estado.style}`}>{estado.label}</span>
        </button>
        {cartaoExpandido && <div id={`detalhes-permuta-${item.id}`} className="space-y-4 pt-1">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-bold text-slate-900">{item.tipo === "TROCA_RECIPROCA" ? "Troca recíproca" : "Substituição simples"}</h3>
              <span className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-bold ${estado.style}`}>{estado.label}</span>
              <span className="inline-flex rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600">Fluxo {item.fluxo || 1}</span>
              {aguardaMinhaConfirmacao && <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900">Aguardando sua confirmação</span>}
            </div>
            <p className="mt-1 text-xs text-slate-500">Solicitada em {dataHoraBrasileira(item.criada_em)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {podeCriarPermuta && item.solicitante_id === usuarioId && ["AGUARDANDO_CONFIRMACAO", "AGUARDANDO_ANALISE"].includes(item.status) && <>
              <button type="button" onClick={() => edicao?.permuta_id === item.id ? setEdicao(null) : abrirEdicaoPermuta(item)} className="rounded-lg border border-blue-200 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50">{edicao?.permuta_id === item.id ? "Fechar edição" : "Editar solicitação"}</button>
              <button type="button" onClick={() => abrirCancelamento(item)} className="rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50">Cancelar solicitação</button>
            </>}
            {direcao !== "administrativa" && <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">{direcao === "enviada" ? "Enviada por você" : "Recebida"}</span>}
          </div>
        </div>

        {edicao?.permuta_id === item.id && <form onSubmit={salvarEdicaoPermuta} className="space-y-4 rounded-xl border border-blue-200 bg-blue-50/40 p-3">
          <div><h4 className="text-sm font-bold text-slate-800">Editar solicitação</h4><p className="mt-1 text-xs text-slate-600">Salvar as alterações invalida a confirmação do destinatário; em troca recíproca, o novo destinatário informará seu próprio serviço ao confirmar.</p></div>
          <div className="relative grid gap-1 text-xs font-semibold text-slate-600">
            <label htmlFor={`buscar-substituto-edicao-${item.id}`}>Policial substituto</label>
            <input id={`buscar-substituto-edicao-${item.id}`} type="search" role="combobox" aria-autocomplete="list" aria-expanded={listaSubstitutosEdicaoAberta} autoComplete="off" value={buscaSubstitutoEdicao} onFocus={() => setListaSubstitutosEdicaoAberta(true)} onKeyDown={(evento) => { if (evento.key === "Escape") setListaSubstitutosEdicaoAberta(false); }} onChange={(evento) => { setBuscaSubstitutoEdicao(evento.target.value); setEdicao((atual) => ({ ...atual, destinatario_id: "" })); setListaSubstitutosEdicaoAberta(true); }} placeholder="Buscar por posto, numeral ou nome de guerra" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal" />
            {listaSubstitutosEdicaoAberta && <div role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">{substitutosEdicaoFiltrados.length ? substitutosEdicaoFiltrados.map((policial) => <button key={policial.id} type="button" role="option" aria-selected={edicao.destinatario_id === policial.id} onClick={() => { setEdicao((atual) => ({ ...atual, destinatario_id: policial.id })); setBuscaSubstitutoEdicao(formatarIdentificacaoPolicial(policial)); setListaSubstitutosEdicaoAberta(false); }} className="block w-full border-b border-slate-100 px-3 py-2 text-left text-sm font-normal text-slate-800 last:border-0 hover:bg-blue-50">{formatarIdentificacaoPolicial(policial)}</button>) : <p className="px-3 py-3 font-normal">Nenhum policial elegível encontrado.</p>}</div>}
          </div>
          <label className="grid gap-1 text-xs font-semibold text-slate-600">Motivo da permuta/substituição<textarea required maxLength={LIMITE_MOTIVO_PERMUTA} value={edicao.motivo} onChange={(evento) => setEdicao((atual) => ({ ...atual, motivo: Array.from(evento.target.value).slice(0, LIMITE_MOTIVO_PERMUTA).join("") }))} className="min-h-20 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal" /></label>
          <CampoServico valor={edicao.servico} atualizar={(atualizar) => setEdicao((atual) => ({ ...atual, servico: typeof atualizar === "function" ? atualizar(atual.servico) : atualizar }))} idPrefixo={`editar-permuta-${item.id}`} />
          <div className="flex flex-col-reverse gap-2 border-t border-blue-100 pt-3 sm:flex-row sm:justify-end"><button type="button" disabled={enviandoEdicao} onClick={() => setEdicao(null)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700">Cancelar</button><button type="submit" disabled={enviandoEdicao || !edicao.destinatario_id} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{enviandoEdicao ? "Salvando..." : "Salvar e solicitar confirmação"}</button></div>
        </form>}

        <section className="grid gap-2 sm:grid-cols-2">
          {(item.manifestacoes || []).map((manifestacao) => <article key={manifestacao.id} className="permuta-detail-service h-full min-w-0 rounded-xl border p-3">
            <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-slate-800">
              <span className="min-w-0 break-words text-xs leading-snug sm:text-sm">Serviço de <strong>{nomesPorId.get(manifestacao.policial_id) || "Identificação indisponível"}</strong></span>
              <ArrowRightLeft className="h-4 w-4 shrink-0 text-blue-600" />
              <span className="min-w-0 break-words text-xs leading-snug sm:text-sm">substituído por <strong>{nomesPorId.get(manifestacao.substituto_id) || "Identificação indisponível"}</strong></span>
            </p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /><span className="permuta-detail-muted">Data</span><strong className="permuta-detail-emphasis">{dataBrasileira(manifestacao.data_servico)}</strong></span>
              <span><span className="permuta-detail-muted">Turno</span><strong className="permuta-detail-emphasis ml-1.5">{manifestacao.turno || "—"}</strong></span>
              <span className="inline-flex items-center gap-1"><Clock3 className="h-3.5 w-3.5" /><strong className="permuta-detail-emphasis">{horarioBrasileiro(manifestacao.horario_inicio)} às {horarioBrasileiro(manifestacao.horario_fim)}</strong>{manifestacao.horario_fim <= manifestacao.horario_inicio && <span>(dia seguinte)</span>}</span>
            </div>
          </article>)}
          {!item.manifestacoes?.length && <p className="text-sm text-slate-500">Os detalhes do serviço ainda não estão disponíveis.</p>}
        </section>

        <div className="grid gap-3 sm:grid-cols-2">
          {participantes.map((participante) => {
            const chave = chaveMiniCalendario(item.id, participante.id);
            const aberto = Boolean(miniCalendariosAbertos[chave]);
            const podeVerCalendario = podeConsultarGeral || participante.id === usuarioId;
            const idCalendario = `mini-calendario-${item.id}-${participante.id}`;
            return <div key={participante.id} className="min-w-0 rounded-xl border border-slate-100 p-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{participante.papel}</p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 break-words font-semibold text-slate-800">{participante.policial ? identificacaoPolicial(participante.policial) : participante.nome}</p>
                {podeVerCalendario && <button
                  type="button"
                  aria-expanded={aberto}
                  aria-controls={idCalendario}
                  onClick={() => alternarMiniCalendario(chave)}
                  className="shrink-0 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >{aberto ? "Ocultar calendário" : "Ver calendário"}</button>}
              </div>
              {podeVerCalendario && aberto && <MiniCalendarioPolicial
                id={idCalendario}
                policial={participante.policial || { id: participante.id, nome_guerra: participante.nome }}
                permutas={dadosMiniCalendariosVisiveis[participante.id]?.permutas || []}
                dispensas={dadosMiniCalendariosVisiveis[participante.id]?.dispensas || []}
                carregando={Boolean(idsMiniCalendariosChave) && calendariosMiniChaveCarregada !== chaveConsultaMiniCalendarios && !dadosMiniCalendariosVisiveis[participante.id] && erroMiniCalendarios?.chave !== chaveConsultaMiniCalendarios}
                erro={erroMiniCalendarios?.chave === chaveConsultaMiniCalendarios ? erroMiniCalendarios.mensagem : ""}
              />}
              {!podeVerCalendario && <p className="mt-2 text-[10px] text-slate-500">O calendário de outros policiais não está disponível para este perfil.</p>}
            </div>;
          })}
        </div>

        <ComentariosPermuta comentarios={comentarios} />
        <LinhaTempoPermuta permuta={item} />

        {(item.controle_escala || []).length > 0 && <section className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">Acompanhamento da escala</h4>
          {item.controle_escala.map((escala) => {
            const manifestacao = item.manifestacoes?.find((servicoItem) => servicoItem.id === escala.manifestacao_id);
            const statusEscala = escala.encerrada_em ? "Encerrada sem aplicação" : escala.situacao === "PENDENTE_NA_ESCALA" ? "Pendente na escala" : escala.situacao === "APLICADA_NA_ESCALA" ? "Aplicada à escala" : escala.revisao_concluida_em ? "Revisão concluída" : "Revisão necessária";
            return <div key={escala.id} className="rounded-lg border border-white bg-white p-2.5 text-xs text-slate-700">
              <p className="font-semibold">{manifestacao ? `${dataBrasileira(manifestacao.data_servico)} · Turno ${manifestacao.turno}` : "Serviço"} · {statusEscala}</p>
              {escala.responsavel && <p className="mt-1 text-slate-500">Responsável: {identificacaoPolicial(escala.responsavel)} · {dataHoraBrasileira(escala.atualizada_em)}</p>}
              {(escala.historico || []).length > 0 && <ul className="mt-1 space-y-0.5 text-slate-500">{escala.historico.map((evento) => <li key={evento.id}>{evento.acao.replaceAll("_", " ")} · {evento.ator ? identificacaoPolicial(evento.ator) : "Registro do sistema"} · {dataHoraBrasileira(evento.ocorrido_em)}</li>)}</ul>}
            </div>;
          })}
        </section>}

        {item.historico?.length > 0 && (
          <details className="rounded-xl border border-slate-200 bg-white">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm font-semibold text-slate-700"><History className="h-4 w-4 text-slate-400" /> Histórico de manifestações e decisões ({item.historico.length})</summary>
            <p className="border-t border-slate-100 bg-blue-50/50 px-3 py-2.5 text-sm text-slate-700"><span className="font-semibold">Motivo original:</span> {item.motivo || "Não registrado na versão anterior."}</p>
            <ol className="space-y-3 border-t border-slate-100 px-3 py-3">
              {item.historico.map((evento) => (
                <li key={evento.id} className="border-l-2 border-slate-200 pl-3">
                  <p className="text-sm font-semibold text-slate-800">{EVENTO_HISTORICO[evento.tipo_evento] || evento.tipo_evento}</p>
                  <p className="text-xs text-slate-500">{evento.ator ? identificacaoPolicial(evento.ator) : nomesPorId.get(evento.ator_id) || `Responsável registrado (${evento.ator_id})`} · {dataHoraBrasileira(evento.ocorrido_em)}</p>
                  {(evento.estado_anterior || evento.estado_novo) && <p className="mt-1 text-xs text-slate-600">{STATUS[evento.estado_anterior]?.label || evento.estado_anterior || "Início"} → {STATUS[evento.estado_novo]?.label || evento.estado_novo}</p>}
                  {evento.detalhes_alteracao && <div className="mt-2 rounded-md bg-slate-50 p-2 text-xs text-slate-600"><p><strong>Antes:</strong> {resumoAlteracaoPermuta(evento.detalhes_alteracao.antes, nomesPorId)}</p><p className="mt-1"><strong>Depois:</strong> {resumoAlteracaoPermuta(evento.detalhes_alteracao.depois, nomesPorId)}</p></div>}
                  {evento.justificativa && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{evento.justificativa}</p>}
                  {mensagensDecisaoExibiveis(evento, item).map(([rotulo, mensagem]) => <p key={rotulo} className="mt-2 whitespace-pre-wrap rounded-md bg-indigo-50 p-2 text-sm text-indigo-950"><span className="font-semibold">{rotulo}:</span> {mensagem}</p>)}
                  {evento.servicos_conferidos && <p className="mt-1 text-xs font-medium text-emerald-700">Serviços conferidos pelo responsável.</p>}
                </li>
              ))}
            </ol>
          </details>
        )}

        {item.status === "AGUARDANDO_CONFIRMACAO" && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-100 pt-3 text-xs">
            <p className="font-semibold text-slate-700">Aguardando confirmações individuais.</p>
          </div>
        )}

        {modoPolicial && aguardaMinhaConfirmacao && (
          <div className="border-t border-slate-100 pt-3">
            <button type="button" onClick={() => abrirConfirmacao(item)} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-700">
              <Check className="h-4 w-4" /> Confirmar minha participação
            </button>
          </div>
        )}

        {podeDecidirPermuta(user, item.status) && (
          <div className="flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => abrirDecisao(item, false)} className="inline-flex items-center justify-center gap-2 rounded-lg border border-rose-200 px-3.5 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50"><XCircle className="h-4 w-4" /> Indeferir</button>
            <button type="button" onClick={() => abrirDecisao(item, true)} className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-700"><Check className="h-4 w-4" /> Deferir</button>
          </div>
        )}
        {podeOperarFluxoPermuta(user, item, "encaminhar") && (
          <div className="flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-end">
            <button type="button" disabled={enviando} onClick={() => executarAcaoFluxo(item, "encaminhar")} className="inline-flex items-center justify-center gap-2 rounded-lg border border-blue-200 px-3.5 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50"><Send className="h-4 w-4" /> Encaminhar para análise do Oficial</button>
            <button type="button" disabled={enviando} onClick={() => executarAcaoFluxo(item, "aplicar")} className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"><Check className="h-4 w-4" /> Aplicar na escala</button>
          </div>
        )}
        {podeCancelarPermuta(user, item) && item.status === "DEFERIDA" && (
          <div className="flex justify-end border-t border-slate-100 pt-3">
            <button type="button" onClick={() => abrirCancelamento(item)} className="inline-flex items-center justify-center gap-2 rounded-lg border border-rose-300 px-3.5 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50"><X className="h-4 w-4" /> Cancelar permuta deferida</button>
          </div>
        )}
        </div>}
      </article>
    );
  }

  function renderSecaoPermutas({ titulo, itens, direcao }) {
    return (
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">{titulo}</h2>
          <span className="rounded-full bg-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600">{itens.length}</span>
        </div>
        {itens.length ? <div className="space-y-3">{itens.map((item) => renderCartaoPermuta({ item, direcao }))}</div>
          : <div className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">Nenhuma permuta {direcao === "enviada" ? "enviada" : "recebida"}.</div>}
      </section>
    );
  }

  function renderSecaoEscalante(titulo, itens) {
    return <section key={titulo} className="space-y-3">
      <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-bold uppercase tracking-wide text-slate-700">{titulo}</h3><span className="rounded-full bg-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600">{itens.length}</span></div>
      {itens.length ? <div className="space-y-3">{itens.map((item) => renderCartaoPermuta({ item, direcao: "administrativa" }))}</div>
        : <p className="rounded-xl border border-dashed border-slate-300 bg-white p-3 text-sm text-slate-500">Nenhuma permuta nesta situação.</p>}
    </section>;
  }

  async function executarOperacaoEscala(servicoEscala, operacao) {
    const pergunta = operacao === "APLICAR"
      ? "Confirma que este serviço foi atualizado na escala?"
      : operacao === "REABRIR"
        ? "Confirma reabrir este serviço para atualização?"
        : "Confirma que a revisão/correção deste serviço foi concluída?";
    if (!window.confirm(pergunta)) return;
    setErroEscala("");
    setSucesso("");
    try {
      await atualizarServicoEscala(servicoEscala.id, operacao);
      setSucesso("Controle de Escala atualizado.");
      setAtualizacaoEscala((atual) => atual + 1);
    } catch (error) {
      setErroEscala(error.message || "Não foi possível atualizar o serviço na escala.");
    }
  }

  async function salvarRetificacaoEscala(evento) {
    evento.preventDefault();
    if (!retificacaoEscala || salvandoRetificacao) return;
    setErroEscala("");
    setSucesso("");
    setSalvandoRetificacao(true);
    try {
      await retificarServicoEscala(retificacaoEscala);
      setRetificacaoEscala(null);
      setSucesso("Serviço retificado no Controle de Escala.");
      setAtualizacaoEscala((atual) => atual + 1);
    } catch (error) {
      setErroEscala(error.message || "Não foi possível retificar este serviço.");
    } finally {
      setSalvandoRetificacao(false);
    }
  }

  async function executarAplicacaoDispensa(dispensa, folgaUnidadeId = null) {
    if (!window.confirm("Confirma que esta dispensa autorizada foi aplicada na escala?")) return;
    setErroEscala("");
    setSucesso("");
    setAplicandoDispensaId(dispensa.id);
    try {
      const resultado = await marcarDispensaAplicadaNaEscala(dispensa.id, folgaUnidadeId);
      setDispensasEscala((atuais) => atuais.map((item) => item.id === dispensa.id ? {
        ...item,
        unidade_folga_id: resultado.folga_unidade_id || item.unidade_folga_id,
        origem_folga: resultado.origem_folga || item.origem_folga,
        data_concessao_folga: resultado.data_concessao_folga || item.data_concessao_folga,
        folga_identificada_por: resultado.folga_identificada_por || item.folga_identificada_por,
        folga_identificada_em: resultado.folga_identificada_em || item.folga_identificada_em,
        aplicacao_escala_status: resultado.aplicacao_escala_status,
        aplicacao_escala_por: resultado.aplicacao_escala_por,
        aplicacao_escala_em: resultado.aplicacao_escala_em,
        aplicador: usuarioId ? {
          id: usuarioId,
          nome_guerra: user?.nome_guerra,
          posto_graduacao: user?.posto_graduacao,
          matricula: user?.matricula,
          numeral: user?.numeral,
        } : null,
      } : item));
      setSucesso("Dispensa marcada como aplicada na escala.");
      setAtualizacaoEscala((atual) => atual + 1);
    } catch (error) {
      setErroEscala(error.message || "Não foi possível registrar a aplicação da dispensa.");
    } finally {
      setAplicandoDispensaId("");
    }
  }

  function renderListaEscala(itens, textoVazio) {
    const grupos = agruparServicosControleEscala(itens);
    if (!grupos.length) return <div className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">{textoVazio}</div>;
    return <div className="space-y-4">{grupos.map((grupo) => <section key={grupo.data} className="space-y-2">
      <h3 className="sticky top-0 z-10 rounded-lg bg-slate-100 px-3 py-2 text-sm font-bold text-slate-700">{dataBrasileira(grupo.data)}</h3>
      <div className="space-y-2">{grupo.servicos.map((item) => {
        const estadoEscala = item.encerrada_em ? "Encerrada sem aplicação" : item.situacao === "PENDENTE_NA_ESCALA" ? "Pendente na escala" : item.situacao === "APLICADA_NA_ESCALA" ? "Aplicada à escala" : item.revisao_concluida_em ? "Revisão concluída" : "Revisão necessária";
        const reciproca = item.permuta.tipo === "TROCA_RECIPROCA";
        const decisoes = item.permuta.historico_decisao || [];
        const mensagensEscalante = decisoes.filter((evento) => evento.mensagem_escalante);
        const confirmacoes = new Map((item.permuta.confirmacoes || []).map((confirmacao) => [confirmacao.policial_id, confirmacao]));
        const participantes = [item.permuta.solicitante, item.permuta.destinatario].filter(Boolean);
        const alertasDispensa = dispensasEscalaArmazenadas.filter((dispensa) =>
          [item.manifestacao.policial_id, item.manifestacao.substituto_id].includes(dispensa.policial?.id)
          && dispensaConflitaServico(dispensa, item));
        const escalaExpandida = Boolean(escalasExpandidas[item.id]);
        return <article key={item.id} className={`rounded-xl border bg-white p-3 shadow-sm ${item.permuta_id === permutaDestinoId ? "ring-2 ring-blue-500" : ""} ${item.situacao === "REVISAO_NECESSARIA" ? "border-rose-200" : item.situacao === "PENDENTE_NA_ESCALA" ? "border-blue-200 bg-blue-50/40" : "border-slate-200"}`}>
          <button
            type="button"
            aria-expanded={escalaExpandida}
            aria-controls={escalaExpandida ? `detalhes-controle-escala-${item.id}` : undefined}
            aria-label={`${escalaExpandida ? "Recolher" : "Expandir"} registro de escala de ${formatarIdentificacaoPolicial(item.policial)} em ${dataBrasileira(item.manifestacao.data_servico)}`}
            onClick={() => setEscalasExpandidas((atual) => ({ ...atual, [item.id]: !atual[item.id] }))}
            className="flex w-full min-w-0 items-start gap-3 rounded-lg border border-slate-200 bg-white p-3 text-left transition hover:bg-blue-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 sm:items-center"
          >
            <ChevronDown aria-hidden="true" className={`mt-0.5 h-5 w-5 shrink-0 text-blue-700 transition-transform sm:mt-0 ${escalaExpandida ? "rotate-180" : ""}`} />
            <span className="min-w-0 flex-1 space-y-1">
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-bold text-slate-900">
                <span>{dataBrasileira(item.manifestacao.data_servico)} · Turno {item.manifestacao.turno} · {horarioBrasileiro(item.manifestacao.horario_inicio)}–{horarioBrasileiro(item.manifestacao.horario_fim)}</span>
                <span className="text-xs font-semibold text-slate-600">{reciproca ? "Troca recíproca" : "Substituição simples"}</span>
              </span>
              <span className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                <span>Retirar: {formatarIdentificacaoPolicial(item.policial) || "Policial não identificado"}</span>
                <span>Colocar: {formatarIdentificacaoPolicial(item.substituto) || "Policial não identificado"}</span>
              </span>
            </span>
            <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${item.situacao === "REVISAO_NECESSARIA" ? "bg-rose-100 text-rose-800" : item.situacao === "PENDENTE_NA_ESCALA" ? "bg-blue-100 text-blue-800" : "bg-slate-100 text-slate-700"}`}>{estadoEscala}</span>
            {alertasDispensa.length > 0 && <span className="shrink-0 rounded-full border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-800">Dispensa autorizada</span>}
          </button>
          {escalaExpandida && <div id={`detalhes-controle-escala-${item.id}`} className="mt-4 space-y-4 border-t border-slate-100 pt-4">
          {alertasDispensa.length > 0 && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900"><p className="font-bold">Indisponibilidade por dispensa autorizada</p><ul className="mt-1 list-inside list-disc">{alertasDispensa.map((dispensa) => <li key={dispensa.id}>{formatarIdentificacaoPolicial(dispensa.policial)} · {dataBrasileira(dispensa.data_servico)} · Turno {textoTurnoDispensa(dispensa.turno, dispensa.turno_descricao)}</li>)}</ul><p className="mt-1 text-xs">A escala não foi alterada automaticamente.</p></div>}
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Data do serviço · {dataBrasileira(item.manifestacao.data_servico)}</p>
                  <p className="mt-1 text-lg font-extrabold text-slate-900">Turno {item.manifestacao.turno} · {horarioBrasileiro(item.manifestacao.horario_inicio)}–{horarioBrasileiro(item.manifestacao.horario_fim)}</p>
                  <p className="mt-1 text-sm font-semibold text-slate-700">Tipo: {reciproca ? "Troca recíproca" : "Substituição simples"}</p>
                </div>
                <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${item.situacao === "REVISAO_NECESSARIA" ? "bg-rose-100 text-rose-800" : item.situacao === "PENDENTE_NA_ESCALA" ? "bg-blue-100 text-blue-800" : "bg-slate-100 text-slate-700"}`}>Situação operacional: {estadoEscala}</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-xl border border-orange-200 bg-orange-50 p-3">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide text-orange-800">Retirar da escala</p>
                  <p className="mt-1 text-sm font-bold text-orange-950">{formatarIdentificacaoPolicial(item.policial)}</p>
                  <p className="mt-1 text-xs text-orange-800">Policial titular deste serviço</p>
                </div>
                <div className="rounded-xl border border-blue-200 bg-blue-50 p-3">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide text-blue-800">Colocar na escala</p>
                  <p className="mt-1 text-sm font-bold text-blue-950">{formatarIdentificacaoPolicial(item.substituto)}</p>
                  <p className="mt-1 text-xs text-blue-800">Policial substituto deste serviço</p>
                </div>
              </div>
              {mensagensEscalante.map((evento) => <blockquote key={evento.id} className="rounded-lg border-l-4 border-violet-500 bg-violet-50 px-3 py-2 text-sm text-violet-950">
                <p className="text-[11px] font-bold uppercase tracking-wide text-violet-800">Mensagem do Oficial ao escalante</p>
                <p className="mt-1 whitespace-pre-wrap">{evento.mensagem_escalante}</p>
              </blockquote>)}
            </div>
            <div className="flex flex-col flex-wrap gap-2 sm:flex-row md:min-w-48 md:flex-col">
              {podeAtualizarControleEscala && item.situacao === "PENDENTE_NA_ESCALA" && item.permuta.status === "DEFERIDA" && <button type="button" onClick={() => executarOperacaoEscala(item, "APLICAR")} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700">Marcar como aplicada</button>}
              {podeAtualizarControleEscala && item.situacao === "APLICADA_NA_ESCALA" && item.permuta.status === "DEFERIDA" && <button type="button" onClick={() => executarOperacaoEscala(item, "REABRIR")} className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-50">Reabrir</button>}
              {podeAtualizarControleEscala && item.situacao === "REVISAO_NECESSARIA" && !item.revisao_concluida_em && <button type="button" onClick={() => executarOperacaoEscala(item, "CONCLUIR_REVISAO")} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700">Concluir revisão</button>}
              {podeRetificarServicoEscala && item.situacao === "PENDENTE_NA_ESCALA" && !item.encerrada_em && item.permuta.status === "DEFERIDA" && <button type="button" onClick={() => setRetificacaoEscala({ escala_id: item.id, data_servico: item.manifestacao.data_servico, turno: item.manifestacao.turno || "", horario_inicio: String(item.manifestacao.horario_inicio || "").slice(0, 5), horario_fim: String(item.manifestacao.horario_fim || "").slice(0, 5), justificativa: "" })} className="rounded-lg border border-indigo-200 px-3 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-50">Retificar permuta</button>}
            </div>
          </div>
          {retificacaoEscala?.escala_id === item.id && <form onSubmit={salvarRetificacaoEscala} className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3">
            <h4 className="text-sm font-bold text-indigo-950">Retificar serviço selecionado</h4>
            <p className="mt-1 text-xs text-indigo-900">A alteração vale somente para este serviço. Em troca recíproca, o outro serviço permanece como está.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <label className="grid gap-1 text-xs font-semibold text-slate-700">Data<input required type="date" value={retificacaoEscala.data_servico} onChange={(e) => setRetificacaoEscala((atual) => ({ ...atual, data_servico: e.target.value }))} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" /></label>
              <label className="grid gap-1 text-xs font-semibold text-slate-700">Turno<input required maxLength={80} value={retificacaoEscala.turno} onChange={(e) => setRetificacaoEscala((atual) => ({ ...atual, turno: e.target.value }))} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" /></label>
              <label className="grid gap-1 text-xs font-semibold text-slate-700">Horário inicial<input required type="time" value={retificacaoEscala.horario_inicio} onChange={(e) => setRetificacaoEscala((atual) => ({ ...atual, horario_inicio: e.target.value }))} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" /></label>
              <label className="grid gap-1 text-xs font-semibold text-slate-700">Horário final<input required type="time" value={retificacaoEscala.horario_fim} onChange={(e) => setRetificacaoEscala((atual) => ({ ...atual, horario_fim: e.target.value }))} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" /></label>
            </div>
            <label className="mt-2 grid gap-1 text-xs font-semibold text-slate-700">Justificativa<input required minLength={3} maxLength={500} value={retificacaoEscala.justificativa} onChange={(e) => setRetificacaoEscala((atual) => ({ ...atual, justificativa: e.target.value }))} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" placeholder="Motivo administrativo da retificação" /></label>
            <div className="mt-3 flex justify-end gap-2"><button type="button" onClick={() => setRetificacaoEscala(null)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700">Cancelar</button><button disabled={salvandoRetificacao} className="rounded-lg bg-indigo-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-60">{salvandoRetificacao ? "Salvando…" : "Salvar retificação"}</button></div>
          </form>}
          {escalaExpandida && <div className="mt-4 space-y-4 border-t border-slate-100 pt-4">
            <div className="grid gap-3 lg:grid-cols-2">
              <section className="rounded-lg bg-slate-50 p-3">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">Descrição do serviço</h4>
                <p className="mt-1 text-sm text-slate-800">{item.manifestacao.descricao}</p>
                <p className="mt-1 text-xs text-slate-600">{dataBrasileira(item.manifestacao.data_servico)} · Turno {item.manifestacao.turno} · {horarioBrasileiro(item.manifestacao.horario_inicio)} às {horarioBrasileiro(item.manifestacao.horario_fim)}{item.manifestacao.horario_fim <= item.manifestacao.horario_inicio ? " (dia seguinte)" : ""}</p>
              </section>
              <section className="rounded-lg bg-slate-50 p-3">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">Confirmações dos participantes</h4>
                <ul className="mt-2 space-y-2">{participantes.map((participante) => {
                  const confirmacao = confirmacoes.get(participante.id);
                  return <li key={participante.id} className="text-sm text-slate-800"><span className="font-semibold">{formatarIdentificacaoPolicial(participante)}</span><span className="block text-xs text-slate-600">{confirmacao ? `Confirmou em ${dataHoraBrasileira(confirmacao.confirmada_em)}` : "Confirmação não registrada"}</span></li>;
                })}</ul>
              </section>
              <section className="rounded-lg bg-slate-50 p-3">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">Situação administrativa</h4>
                <p className="mt-1 text-sm font-semibold text-slate-800">{item.permuta.status.replaceAll("_", " ")}</p>
                {item.responsavel && <p className="mt-1 text-xs text-slate-600">Última atualização operacional por {formatarIdentificacaoPolicial(item.responsavel)} · {dataHoraBrasileira(item.atualizada_em)}</p>}
                {decisoes.map((evento) => <div key={evento.id} className="mt-2 border-t border-slate-200 pt-2 text-xs text-slate-700">
                  <p>{evento.tipo_evento === "DEFERIDA" ? "Deferida" : "Indeferida"} por {evento.ator ? formatarIdentificacaoPolicial(evento.ator) : "responsável administrativo"} · {dataHoraBrasileira(evento.ocorrido_em)}</p>
                  {evento.mensagem_escalante && <p className="mt-1"><span className="font-semibold">Mensagem ao escalante:</span> {evento.mensagem_escalante}</p>}
                  {evento.mensagem_policial_1 && <p className="mt-1"><span className="font-semibold">Mensagem ao solicitante:</span> {evento.mensagem_policial_1}</p>}
                  {evento.mensagem_policial_2 && <p className="mt-1"><span className="font-semibold">Mensagem ao destinatário:</span> {evento.mensagem_policial_2}</p>}
                </div>)}
              </section>
              {(item.retificacoes || []).length > 0 && <section className="rounded-lg border border-indigo-100 bg-indigo-50/40 p-3">
                <h4 className="text-xs font-bold uppercase tracking-wide text-indigo-900">Histórico de retificações</h4>
                <ul className="mt-2 space-y-2">{item.retificacoes.map((evento) => <li key={evento.id} className="border-t border-indigo-100 pt-2 text-xs text-slate-700"><p className="font-semibold">{evento.ator ? formatarIdentificacaoPolicial(evento.ator) : "Responsável não identificado"} · {dataHoraBrasileira(evento.ocorrido_em)}</p><p className="mt-1">{evento.justificativa}</p><p className="mt-1">Antes: {dataBrasileira(evento.valores_anteriores?.data_servico)} · turno {evento.valores_anteriores?.turno} · {horarioBrasileiro(evento.valores_anteriores?.horario_inicio)}–{horarioBrasileiro(evento.valores_anteriores?.horario_fim)}</p><p>Depois: {dataBrasileira(evento.valores_novos?.data_servico)} · turno {evento.valores_novos?.turno} · {horarioBrasileiro(evento.valores_novos?.horario_inicio)}–{horarioBrasileiro(evento.valores_novos?.horario_fim)}</p></li>)}</ul>
              </section>}
              <section className="rounded-lg bg-slate-50 p-3">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">Histórico operacional</h4>
                {item.historico.length ? <ol className="mt-2 space-y-2">{item.historico.map((evento) => <li key={evento.id} className="text-xs text-slate-700">{evento.acao.replaceAll("_", " ")} · {evento.ator ? formatarIdentificacaoPolicial(evento.ator) : "Registro do sistema"} · {dataHoraBrasileira(evento.ocorrido_em)} · {evento.situacao_anterior || "—"} → {evento.situacao_nova}</li>)}</ol> : <p className="mt-2 text-xs text-slate-500">Nenhuma atualização operacional registrada.</p>}
              </section>
            </div>
            {reciproca && <p className="text-xs font-semibold text-violet-800">O outro serviço da troca recíproca aparece em outro cartão, com seus próprios policiais e data.</p>}
          </div>}
          </div>}
        </article>;
      })}</div>
    </section>)}</div>;
  }

  function renderSecaoControleEscala({ id, titulo, itens, Icone, estilo, children }) {
    const aberta = Boolean(secoesControleEscalaAbertas[id]);
    return <ControleEscalaSection
      id={id}
      titulo={titulo}
      quantidade={itens.length}
      Icone={Icone}
      estilo={estilo}
      aberta={aberta}
      onToggle={() => setSecoesControleEscalaAbertas((atual) => ({ ...atual, [id]: !atual[id] }))}
    >{children}</ControleEscalaSection>;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{visaoGeral === "calendario" && !podeConsultarGeral ? "Meu calendário de Permutas" : podeAdministrar ? "Análise de Permutas" : podeConsultarGeral ? "Consulta geral de Permutas" : "Minhas Permutas"}</h1>
          <p className="mt-1 text-sm text-slate-500">{podeAdministrar ? "Confira os serviços e as confirmações antes de decidir. Os dados são informados pelos policiais; não há validação contra escala oficial." : "Crie uma solicitação, acompanhe o andamento e consulte os dados disponíveis."}</p>
        </div>
        <div className="flex flex-wrap gap-2 sm:shrink-0">
          {podeConsultarProprioCalendario && (
            <div className="flex rounded-xl border border-slate-300 bg-white p-1">
              <button type="button" onClick={() => { setVisaoGeralSelecionada("lista"); navegar("/permutas"); }} aria-pressed={visaoGeral === "lista"} className={`rounded-lg px-3 py-2 text-sm font-semibold ${visaoGeral === "lista" ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"}`}>{podeConsultarGeral ? "Solicitações" : "Minhas Permutas"}</button>
              <button type="button" onClick={() => { setErroCalendario(""); setCarregandoCalendario(Boolean(idPolicialCalendario)); setVisaoGeralSelecionada("calendario"); navegar("/permutas"); }} aria-pressed={visaoGeral === "calendario"} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold ${visaoGeral === "calendario" ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"}`}><CalendarDays className="h-4 w-4" />{podeConsultarGeral ? "Calendário" : "Meu calendário"}</button>
              {podeConsultarGeral && <button type="button" onClick={() => { setVisaoGeralSelecionada("controle_escala"); navegar("/permutas?visao=controle_escala"); }} aria-pressed={visaoGeral === "controle_escala"} className={`rounded-lg px-3 py-2 text-sm font-semibold ${visaoGeral === "controle_escala" ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"}`}>Controle de Escala</button>}
            </div>
          )}
          {podeCriarPermuta && <button type="button" onClick={() => { setFormAberto((aberto) => !aberto); limparMensagens(); }} disabled={carregandoPoliciais || Boolean(erroPoliciais)} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
            <Plus className="h-4 w-4" /> {formAberto ? "Fechar" : "Nova permuta"}
          </button>}
              <button type="button" onClick={atualizarLista} disabled={carregando} aria-label="Atualizar permutas" className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${carregando ? "animate-spin" : ""}`} />
          </button>
        </div>
      </header>

      {erro && !permutaConfirmando && <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{erro}</div>}
      {erroPoliciais && <div role="alert" className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{erroPoliciais}</div>}
      {sucesso && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{sucesso}</div>}

      {podeConsultarGeral && visaoGeral === "lista" && (
        <FilterPanel activeCount={[filtroDataInicioLista, filtroDataFimLista, filtroStatus, filtroTipoLista, filtroPolicialId].filter(Boolean).length}>
        <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 xl:grid-cols-4 sm:items-end">
          <label className="grid gap-1 text-xs font-semibold text-slate-600">Serviço a partir de
            <input type="date" value={filtroDataInicioLista} onChange={(evento) => alterarFiltroLista("data_inicio", evento.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal" />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-600">Serviço até
            <input type="date" value={filtroDataFimLista} onChange={(evento) => alterarFiltroLista("data_fim", evento.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal" />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-600">Situação
            <select value={filtroStatus} onChange={(evento) => alterarFiltroLista("status", evento.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal">
              <option value="">Todas as situações</option>
              {Object.entries(STATUS).map(([valor, estado]) => <option key={valor} value={valor}>{estado.label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-600">Tipo
            <select value={filtroTipoLista} onChange={(evento) => alterarFiltroLista("tipo", evento.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal">
              <option value="">Todos os tipos</option>
              <option value="SUBSTITUICAO_SIMPLES">Substituição simples</option>
              <option value="TROCA_RECIPROCA">Troca recíproca</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-600">Policial envolvido
            <input type="search" aria-label="Pesquisar policial envolvido" value={buscaPolicialFiltro} onChange={(evento) => setBuscaPolicialFiltro(evento.target.value)} placeholder="Matrícula, nome ou numeral" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal" />
            <select value={filtroPolicialId} onChange={(evento) => alterarFiltroLista("policial_id", evento.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal">
              <option value="">Todos os policiais</option>
              {policiaisOrdenados.map((policial) => <option key={policial.id} value={policial.id}>{policial.posto_graduacao ? `${policial.posto_graduacao} · ` : ""}{nomePolicial(policial)}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap gap-2 sm:col-span-2 xl:col-span-3">
            <button type="button" onClick={limparFiltros} disabled={carregando} className="flex-1 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Limpar</button>
          </div>
        </div>
        </FilterPanel>
      )}

      {podeCriarPermuta && formAberto && (
        <section className="space-y-4 rounded-2xl border border-blue-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div><h2 className="font-bold text-slate-900">Nova permuta</h2><p className="text-xs text-slate-500">Ao enviar, sua concordância será registrada. A confirmação pendente será apenas a do destinatário.</p></div>
            <button type="button" onClick={() => setFormAberto(false)} aria-label="Fechar formulário" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
          </div>
          <form onSubmit={enviarNovaPermuta} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs font-semibold text-slate-600">Tipo
                <select className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm" value={tipo} onChange={(evento) => setTipo(evento.target.value)}>
                  <option value="SUBSTITUICAO_SIMPLES">Substituição simples</option>
                  <option value="TROCA_RECIPROCA">Troca recíproca</option>
                </select>
              </label>
              <div className="relative grid gap-1 text-xs font-semibold text-slate-600">
                <label htmlFor="buscar-substituto-permuta">Policial substituto</label>
                <span className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <input
                    type="search"
                    id="buscar-substituto-permuta"
                    role="combobox"
                    aria-label="Buscar policial substituto por nome de guerra, numeral ou posto/graduação"
                    aria-autocomplete="list"
                    aria-expanded={listaSubstitutosAberta}
                    aria-controls="lista-substitutos-permuta"
                    autoComplete="off"
                    required={!destinatarioId}
                    value={buscaSubstituto}
                    onFocus={() => setListaSubstitutosAberta(true)}
                    onKeyDown={(evento) => { if (evento.key === "Escape") setListaSubstitutosAberta(false); }}
                    onChange={(evento) => { setDestinatarioId(""); setBuscaSubstituto(evento.target.value); setListaSubstitutosAberta(true); }}
                    placeholder="Buscar nome de guerra, numeral ou posto/graduação"
                    className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm font-normal text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </span>
                {listaSubstitutosAberta && <div id="lista-substitutos-permuta" role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
                  {substitutosFiltrados.length ? substitutosFiltrados.map((policial) => <button key={policial.id} type="button" role="option" aria-selected={destinatarioId === policial.id} onClick={() => { setDestinatarioId(policial.id); setBuscaSubstituto(formatarIdentificacaoPolicial(policial)); setListaSubstitutosAberta(false); }} className="block w-full border-b border-slate-100 px-3 py-2.5 text-left text-sm text-slate-800 last:border-0 hover:bg-blue-50 focus:bg-blue-50">
                    {formatarIdentificacaoPolicial(policial)}
                  </button>) : <p className="px-3 py-3 text-sm font-normal text-slate-500">Nenhum policial em atividade elegível encontrado.</p>}
                </div>}
                {destinatarioId && <span className="text-[11px] font-normal text-emerald-700">Substituto selecionado.</span>}
              </div>
            </div>
            <label htmlFor="motivo-permuta" className="grid gap-1 text-xs font-semibold text-slate-600">Motivo da permuta/substituição
              <textarea id="motivo-permuta" required minLength={1} value={motivoPermuta} onChange={(evento) => setMotivoPermuta(Array.from(evento.target.value).slice(0, LIMITE_MOTIVO_PERMUTA).join(""))} className="min-h-20 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" placeholder="Explique por que a permuta ou substituição está sendo solicitada" />
              <span className="text-[11px] font-normal text-slate-500">{Array.from(motivoPermuta.trim()).length}/{LIMITE_MOTIVO_PERMUTA} caracteres</span>
            </label>
            <CampoServico valor={servico} atualizar={setServico} idPrefixo="nova-permuta" />
            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setFormAberto(false)} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Voltar</button>
              <button type="submit" disabled={enviando || !destinatarioId} className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"><Send className="h-4 w-4" />{enviando ? "Enviando..." : "Enviar solicitação"}</button>
            </div>
          </form>
        </section>
      )}

      {visaoGeral === "controle_escala" ? (
        <section className="space-y-4">
          {!escalaDoContexto && !erroEscala ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-busy="true" aria-label="Carregando indicadores do Controle de Escala">{Array.from({ length: 4 }, (_, index) => <SkeletonCard key={`escala-indicador-${index}`} lines={1} />)}</div> : escalaDoContexto && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
            {[["Pendentes", indicadoresEscala.pendentes, "border-blue-200 bg-blue-50 text-blue-900"], ["Aplicados", indicadoresEscala.aplicados, "border-slate-200 bg-slate-100 text-slate-800"], ["Revisão necessária", indicadoresEscala.revisao, indicadoresEscala.revisao > 0 ? "border-rose-200 bg-rose-50 text-rose-900" : "border-slate-200 bg-slate-100 text-slate-700"], ["Dispensas autorizadas", dispensasEscalaArmazenadas.length, "border-emerald-200 bg-emerald-50 text-emerald-900"], ["Serviços acompanhados", indicadoresEscala.total, "border-slate-200 bg-white text-slate-900"]].map(([label, valor, estilo]) => <div key={label} className={`rounded-xl border p-3 ${estilo}`}><p className="text-xl font-bold">{valor}</p><p className="text-xs font-semibold">{label}</p></div>)}
          </div>}
          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
            <div className="grid gap-3 xl:grid-cols-[auto_minmax(0,1fr)_minmax(13rem,0.8fr)_auto] xl:items-center">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Período selecionado</p>
                <p className="text-sm font-bold text-slate-900">{intervaloEscala.inicio === intervaloEscala.fim ? dataBrasileira(intervaloEscala.inicio) : intervaloEscala.inicio ? `${dataBrasileira(intervaloEscala.inicio)} a ${dataBrasileira(intervaloEscala.fim)}` : "Personalizado"}</p>
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Período do Controle de Escala">
                {[['7_dias', "7 dias"], ["15_dias", "15 dias"], ["30_dias", "30 dias"], ["personalizado", "Personalizado"]].map(([valor, label]) => <button key={valor} type="button" onClick={() => setPeriodoEscala(valor)} aria-pressed={periodoEscala === valor} className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${periodoEscala === valor ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>{label}</button>)}
              </div>
              <label className="relative block min-w-0">
                <span className="sr-only">Buscar por nome de guerra, matrícula ou numeral</span>
                <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input type="search" value={buscaEscala} onChange={(evento) => setBuscaEscala(evento.target.value)} placeholder="Buscar policial" aria-label="Buscar policial por nome de guerra, matrícula ou numeral" className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm text-slate-900 outline-none placeholder:text-slate-500 focus:border-blue-600 focus:ring-2 focus:ring-blue-100" />
              </label>
              <button type="button" onClick={() => setAtualizacaoEscala((atual) => atual + 1)} disabled={carregandoEscala} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${carregandoEscala ? "animate-spin" : ""}`} />Atualizar</button>
            </div>
            {periodoEscala === "personalizado" && <div className="mt-3 grid gap-2 sm:max-w-xl sm:grid-cols-2">
              <label className="grid gap-1 text-xs font-semibold text-slate-600">De<input type="date" value={dataInicioEscala} onChange={(evento) => setDataInicioEscala(evento.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
              <label className="grid gap-1 text-xs font-semibold text-slate-600">Até<input type="date" value={dataFimEscala} onChange={(evento) => setDataFimEscala(evento.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
            </div>}
          </div>
          {intervaloEscala.erro && periodoEscala === "personalizado" && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{intervaloEscala.erro}</div>}
          {erroEscala && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{erroEscala}</div>}
          {!escalaDoContexto && !erroEscala ? <div className="space-y-3" aria-busy="true" aria-label="Carregando serviços do Controle de Escala"><SkeletonCard lines={4} /><SkeletonCard lines={4} /><SkeletonCard lines={4} /></div> : erroEscala && !escalaDoContexto ? null : <div className="space-y-3">
            {renderSecaoControleEscala({ id: "dispensas", titulo: "Dispensas de serviço autorizadas", itens: dispensasPendentesVisiveis, Icone: CalendarDays, estilo: { borda: "border-emerald-200", cabecalho: "bg-[#DCFCE7] text-[#166534]" }, children: <DispensasAutorizadasEscala dispensas={dispensasEscalaArmazenadas} busca={buscaEscala} carregando={!escalaDoContexto && !erroEscala} podeAplicar={podeAtualizarControleEscala} aplicandoId={aplicandoDispensaId} onAplicar={executarAplicacaoDispensa} /> })}
            {renderSecaoControleEscala({ id: "pendentes", titulo: "Escalas pendentes", itens: listasEscalaVisiveis.pendentesPeriodo, Icone: Clock3, estilo: { borda: "border-blue-200", cabecalho: "bg-[#DBEAFE] text-[#1E40AF]" }, children: renderListaEscala(listasEscalaVisiveis.pendentesPeriodo, periodoEscala === "personalizado" && intervaloEscala.erro ? "Informe um período válido para listar os serviços pendentes." : "Nenhum serviço pendente de aplicação neste período.") })}
            {renderSecaoControleEscala({ id: "foraPeriodo", titulo: "Permutas pendentes em atraso", itens: listasEscalaVisiveis.pendentesAtrasadas, Icone: AlertCircle, estilo: { borda: "border-amber-200", cabecalho: "bg-[#FEF3C7] text-[#92400E]" }, children: renderListaEscala(listasEscalaVisiveis.pendentesAtrasadas, "Nenhuma permuta deferida pendente de aplicação está em atraso.") })}
            {renderSecaoControleEscala({ id: "revisoes", titulo: "Revisão necessária", itens: listasEscalaVisiveis.anterioresERevisoes.filter((item) => item.situacao === "REVISAO_NECESSARIA"), Icone: AlertCircle, estilo: listasEscalaVisiveis.anterioresERevisoes.some((item) => item.situacao === "REVISAO_NECESSARIA") ? { borda: "border-rose-200", cabecalho: "bg-rose-50 text-rose-900" } : { borda: "border-slate-200", cabecalho: "bg-slate-100 text-slate-700" }, children: renderListaEscala(listasEscalaVisiveis.anterioresERevisoes.filter((item) => item.situacao === "REVISAO_NECESSARIA"), "Nenhuma revisão necessária.") })}
            {renderSecaoControleEscala({ id: "aplicados", titulo: "Escalas aplicadas", itens: [...listasEscalaVisiveis.aplicados, ...dispensasAplicadasVisiveis], Icone: Check, estilo: { borda: "border-slate-300", cabecalho: "bg-slate-100 text-slate-800" }, children: <div className="space-y-3">{listasEscalaVisiveis.aplicados.length > 0 && renderListaEscala(listasEscalaVisiveis.aplicados, "")}{dispensasAplicadasVisiveis.length > 0 && <DispensasAutorizadasEscala dispensas={dispensasAplicadasVisiveis} busca={buscaEscala} aplicadas />}{listasEscalaVisiveis.aplicados.length === 0 && dispensasAplicadasVisiveis.length === 0 && <div className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">Nenhum serviço aplicado registrado.</div>}</div> })}
            {listasEscalaVisiveis.encerrados.length > 0 && renderSecaoControleEscala({ id: "encerrados", titulo: "Histórico encerrado", itens: listasEscalaVisiveis.encerrados, Icone: History, estilo: { borda: "border-slate-200", cabecalho: "bg-slate-50 text-slate-700" }, children: renderListaEscala(listasEscalaVisiveis.encerrados, "Nenhum serviço encerrado.") })}
            {listasEscalaVisiveis.outros.length > 0 && renderSecaoControleEscala({ id: "outros", titulo: "Outros registros", itens: listasEscalaVisiveis.outros, Icone: History, estilo: { borda: "border-slate-200", cabecalho: "bg-slate-50 text-slate-700" }, children: renderListaEscala(listasEscalaVisiveis.outros, "Nenhum outro registro.") })}
          </div>}
        </section>
      ) : visaoGeral === "calendario" ? (
        <section className="space-y-4">
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-end sm:justify-between">
            <FilterPanel className="flex-1" activeCount={[
              podeConsultarGeral && filtrosCalendario.policial_id && filtrosCalendario.policial_id !== usuarioId,
              buscaPolicialCalendario,
              filtrosCalendario.participacao,
              filtrosCalendario.status && filtrosCalendario.status !== "DEFERIDA",
              filtrosCalendario.tipo,
            ].filter(Boolean).length}>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {podeConsultarGeral ? (
              <div className="relative grid gap-1 text-xs font-semibold text-slate-600">
                <label htmlFor="buscar-policial-calendario-permutas">Policial</label>
                <span className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <input
                    type="search"
                    id="buscar-policial-calendario-permutas"
                    role="combobox"
                    aria-label="Buscar policial por nome de guerra, numeral ou posto/graduação"
                    aria-autocomplete="list"
                    aria-expanded={listaPoliciaisCalendarioAberta}
                    aria-controls="lista-policiais-calendario-permutas"
                    autoComplete="off"
                    value={buscaPolicialCalendario}
                    onFocus={() => setListaPoliciaisCalendarioAberta(true)}
                    onKeyDown={(evento) => { if (evento.key === "Escape") setListaPoliciaisCalendarioAberta(false); }}
                    onChange={(evento) => buscarPolicialCalendario(evento.target.value)}
                    placeholder="Buscar nome, numeral ou posto/graduação"
                    className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm font-normal text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </span>
                {listaPoliciaisCalendarioAberta && <div id="lista-policiais-calendario-permutas" role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
                  {policiaisCalendarioFiltrados.length ? policiaisCalendarioFiltrados.map((policial) => <button key={policial.id} type="button" role="option" aria-selected={filtrosCalendario.policial_id === policial.id} onClick={() => selecionarPolicialCalendario(policial)} className="block w-full border-b border-slate-100 px-3 py-2.5 text-left text-sm font-normal text-slate-800 last:border-0 hover:bg-blue-50 focus:bg-blue-50">
                    {formatarIdentificacaoPolicial(policial)}
                  </button>) : <p className="px-3 py-3 text-sm font-normal text-slate-500">Nenhum policial encontrado.</p>}
                </div>}
                {policialCalendarioSelecionado && <span className="text-[11px] font-normal text-emerald-700">Selecionado: {formatarIdentificacaoPolicial(policialCalendarioSelecionado)}</span>}
              </div>
              ) : (
                <div className="grid gap-1 rounded-lg border border-blue-100 bg-blue-50/60 px-3 py-2.5 text-xs text-slate-600">
                  <span className="font-semibold">Meu calendário</span>
                  <span className="font-normal text-slate-800">{formatarIdentificacaoPolicial(policialCalendarioSelecionado)}</span>
                </div>
              )}
              <label className="grid gap-1 text-xs font-semibold text-slate-600">Participação
                <select value={filtrosCalendario.participacao} onChange={(evento) => alterarFiltrosCalendario((atual) => ({ ...atual, participacao: evento.target.value }))} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal">
                  <option value="">Todas as participações</option>
                  <option value="foi_substituido">Foi substituído</option>
                  <option value="substituiu">Substituiu alguém</option>
                </select>
              </label>
              <label className="grid gap-1 text-xs font-semibold text-slate-600">Situação
                <select value={filtrosCalendario.status} onChange={(evento) => alterarFiltrosCalendario((atual) => ({ ...atual, status: evento.target.value }))} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal">
                  <option value="">Todas as situações</option>
                  {Object.entries(STATUS).map(([valor, estado]) => <option key={valor} value={valor}>{estado.label}</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-xs font-semibold text-slate-600">Tipo
                <select value={filtrosCalendario.tipo} onChange={(evento) => alterarFiltrosCalendario((atual) => ({ ...atual, tipo: evento.target.value }))} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal">
                  <option value="">Todos os tipos</option>
                  <option value="SUBSTITUICAO_SIMPLES">Substituição simples</option>
                  <option value="TROCA_RECIPROCA">Troca recíproca</option>
                </select>
              </label>
            </div>
            </FilterPanel>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg border border-slate-300 p-1">
                <button type="button" onClick={() => trocarModoCalendario("semana")} aria-pressed={modoCalendario === "semana"} className={`rounded-md px-3 py-2 text-sm font-semibold ${modoCalendario === "semana" ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}>Semana</button>
                <button type="button" onClick={() => trocarModoCalendario("mes")} aria-pressed={modoCalendario === "mes"} className={`rounded-md px-3 py-2 text-sm font-semibold ${modoCalendario === "mes" ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}>Mês</button>
              </div>
              <button type="button" onClick={irParaHoje} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Hoje</button>
              <button type="button" onClick={() => navegarCalendario(-1)} aria-label="Período anterior" className="rounded-lg border border-slate-300 p-2 text-slate-700 hover:bg-slate-50"><ChevronLeft className="h-5 w-5" /></button>
              <button type="button" onClick={() => navegarCalendario(1)} aria-label="Próximo período" className="rounded-lg border border-slate-300 p-2 text-slate-700 hover:bg-slate-50"><ChevronRight className="h-5 w-5" /></button>
            </div>
          </div>

          {!policialCalendarioSelecionado ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-600">Selecione um policial para consultar o histórico individual. Os indicadores consideram somente solicitações deferidas por padrão.</div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-100 bg-blue-50/60 px-4 py-3 text-sm text-slate-700">
                <span>Histórico de <strong>{identificacaoPolicial(policialCalendarioSelecionado)}</strong></span>
                <span>{formatarDataCalendario(inicioIndicadoresCalendario)} – {formatarDataCalendario(fimIndicadoresCalendario)}</span>
              </div>
              {carregamentoInicialCalendario && !erroCalendario ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5" aria-busy="true">{Array.from({ length: 5 }, (_, index) => <SkeletonCard key={`calendario-indicador-${index}`} lines={1} />)}</div> : !erroCalendario && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
                {[
                  ["Foi substituído", indicadoresCalendario.foiSubstituido, "bg-amber-50 text-amber-950 border-amber-200"],
                  ["Substituiu alguém", indicadoresCalendario.substituiu, "bg-blue-50 text-blue-950 border-blue-200"],
                  ["Substituições simples", indicadoresCalendario.simples, "bg-slate-50 text-slate-800 border-slate-200"],
                  ["Trocas recíprocas", indicadoresCalendario.reciprocas, "bg-violet-50 text-violet-950 border-violet-200"],
                  ["Solicitações distintas", indicadoresCalendario.solicitacoes, "bg-emerald-50 text-emerald-950 border-emerald-200"],
                ].map(([rotulo, valor, estilo]) => <div key={rotulo} className={`rounded-xl border p-3 ${estilo}`}><p className="text-xl font-bold">{valor}</p><p className="text-[11px] font-semibold">{rotulo}</p></div>)}
              </div>}
            </>
          )}

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <h2 className="text-lg font-bold capitalize text-slate-900">{modoCalendario === "semana"
                ? `${formatarDataCalendario(diasCalendario[0])} – ${formatarDataCalendario(diasCalendario.at(-1))}`
                : formatarDataCalendario(referenciaCalendario, { month: "long", year: "numeric" })}</h2>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-medium text-slate-600">
                <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-amber-400" />Amarelo/laranja: foi substituído</span>
                <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-blue-500" />Azul: substituiu alguém</span>
                <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-emerald-500" />Verde: dispensa deferida</span>
                <span className="text-slate-500">A situação aparece no detalhe; somente deferidas são mostradas por padrão.</span>
              </div>
            </div>
            {erroCalendario && <div role="alert" className="m-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{erroCalendario}</div>}
            {carregandoCalendario && calendarioAutorizado && <div className="px-4 py-2"><Skeleton className="h-3 w-40" /></div>}
            {carregamentoInicialCalendario && !erroCalendario ? <div className="p-3" aria-busy="true" aria-label="Carregando calendário"><SkeletonCalendar days={diasCalendario.length} /></div> : !erroCalendario && <>
            <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-[10px] font-bold uppercase tracking-wide text-slate-500 sm:text-xs">
              {[
                ["Seg", "Segunda-feira"], ["Ter", "Terça-feira"], ["Qua", "Quarta-feira"],
                ["Qui", "Quinta-feira"], ["Sex", "Sexta-feira"], ["Sáb", "Sábado"], ["Dom", "Domingo"],
              ].map(([curto, completo]) => <div key={curto} aria-label={completo} className="px-1 py-2">{curto}</div>)}
            </div>
            <div className="grid grid-cols-7">
              {diasCalendario.map((dia) => {
                const eventos = eventosPorDia.get(dia) || [];
                const dentroDoMes = dia.slice(0, 7) === referenciaCalendario.slice(0, 7);
                const hoje = dia === dataLocalHoje();
                return (
                  <button key={dia} type="button" onClick={() => setDataSelecionada(dia)} aria-pressed={dataSelecionada === dia} aria-label={`${formatarDataCalendario(dia, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}, ${eventos.length} serviço(s)`} className={`min-h-20 overflow-hidden border-b border-r border-slate-100 p-1 text-left transition-colors sm:min-h-28 sm:p-2 ${dataSelecionada === dia ? "bg-blue-50 ring-2 ring-inset ring-blue-500" : "hover:bg-slate-50"} ${dentroDoMes ? "" : "bg-slate-50/70 text-slate-400"}`}>
                    <span className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full text-xs font-bold ${hoje ? "bg-blue-600 text-white" : dentroDoMes ? "text-slate-700" : "text-slate-400"}`}>{Number(dia.slice(-2))}</span>
                    <div className="mt-1 space-y-1">
                      {eventos.slice(0, modoCalendario === "semana" ? 3 : 2).map((evento) => {
                        if (evento.tipoEvento === "dispensa") {
                          const dispensa = evento.dispensa;
                          const turno = textoTurnoDispensa(dispensa.turno, dispensa.turno_descricao);
                          return <span key={`dispensa-${dispensa.id}`} title={`Dispensa de serviço deferida · Turno ${turno} · ${dispensa.horas_solicitadas} horas`} className="block truncate rounded border-l-[3px] border-emerald-600 bg-emerald-100 px-1 py-0.5 text-[9px] leading-tight text-emerald-950 sm:text-[11px]">
                            <span className="font-bold">DISP · </span>Turno {turno}
                          </span>;
                        }
                        const manifestacao = evento.manifestacao;
                        const permuta = evento.permuta;
                        const participacaoStyle = evento.chaveParticipacao === "foi_substituido" ? "bg-amber-100 text-amber-950" : "bg-blue-100 text-blue-950";
                        const statusStyle = permuta.status === "DEFERIDA" ? "border-emerald-600" : permuta.status === "CANCELADA" ? "border-slate-500 line-through" : permuta.status === "INDEFERIDA" ? "border-rose-600" : "border-sky-600";
                        const nomeCoberto = nomePolicial(permuta.solicitante_id === manifestacao.policial_id ? permuta.solicitante : permuta.destinatario);
                        const nomeSubstituto = nomePolicial(permuta.solicitante_id === manifestacao.substituto_id ? permuta.solicitante : permuta.destinatario);
                        const direcao = evento.classificacaoPolicial || `${nomeSubstituto} cobre ${nomeCoberto}`;
                        return <span key={`${permuta.id}-${manifestacao.id}-${evento.dataMarcacao}`} title={`${permuta.tipo === "TROCA_RECIPROCA" ? "Troca recíproca" : "Substituição simples"} · ${permuta.status}: ${direcao}, ${manifestacao.horario_inicio}–${manifestacao.horario_fim}${evento.continuidade ? ", continuação de serviço iniciado no dia anterior" : ""}`} className={`block truncate rounded border-l-[3px] px-1 py-0.5 text-[9px] leading-tight sm:text-[11px] ${participacaoStyle} ${statusStyle}`}>
                          <span className="font-bold">{permuta.tipo === "TROCA_RECIPROCA" ? "TR" : "SIM"} · {evento.continuidade ? "↪ " : `${manifestacao.horario_inicio} `}</span>{direcao}{evento.continuidade && " · continuação"}
                        </span>;
                      })}
                      {eventos.length > (modoCalendario === "semana" ? 3 : 2) && <span className="block px-1 text-[9px] font-semibold text-slate-500">+{eventos.length - (modoCalendario === "semana" ? 3 : 2)} serviços</span>}
                    </div>
                  </button>
                );
              })}
            </div></>}
          </div>

          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-900">Movimentações de {policialCalendarioSelecionado ? identificacaoPolicial(policialCalendarioSelecionado) : "policial não selecionado"} em {formatarDataCalendario(dataSelecionada, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</h2>
              <span className="text-xs text-slate-500">{eventosDiaSelecionado.length} marcação(ões)</span>
            </div>
            {carregamentoInicialCalendario && !erroCalendario ? <div className="grid gap-3 sm:grid-cols-2" aria-busy="true"><SkeletonCard lines={3} /><SkeletonCard lines={3} /></div> : !erroCalendario && !eventosDiaSelecionado.length && <div className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">Nenhum serviço corresponde aos filtros nesta data.</div>}
            {eventosDiaSelecionado.map((evento) => {
              if (evento.tipoEvento === "dispensa") {
                const dispensa = evento.dispensa;
                const turno = textoTurnoDispensa(dispensa.turno, dispensa.turno_descricao);
                return <article key={`dispensa-${dispensa.id}`} className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-sm sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="rounded-md bg-emerald-100 px-2 py-1 text-sm font-bold text-emerald-950">Dispensa de serviço</h3>
                    <span className="rounded-full border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-800">Deferida</span>
                  </div>
                  <p className="text-sm text-slate-700"><span className="font-semibold">Data do serviço:</span> {formatarDataCalendario(dispensa.data_servico)} · <span className="font-semibold">Turno:</span> {turno}</p>
                  <p className="text-sm text-slate-700"><span className="font-semibold">Carga horária solicitada:</span> {dispensa.horas_solicitadas} h</p>
                  <p className="text-sm text-slate-700"><span className="font-semibold">Forma de compensação:</span> {dispensa.origem_dispensa === "folga" ? "Folga disponível" : "Banco de Horas"}</p>
                </article>;
              }
              const { permuta, manifestacao } = evento;
              const policialCoberto = permuta.solicitante_id === manifestacao.policial_id ? permuta.solicitante : permuta.destinatario;
              const policialSubstituto = permuta.solicitante_id === manifestacao.substituto_id ? permuta.solicitante : permuta.destinatario;
              const decisoes = (permuta.historico || []).filter((item) => ["DEFERIDA", "INDEFERIDA", "CANCELADA"].includes(item.tipo_evento));
              const atorExibicao = (item) => item.ator ? identificacaoPolicial(item.ator) : `Responsável registrado (${item.ator_id})`;
              const status = STATUS[permuta.status] || { label: permuta.status, style: "border-slate-200 bg-slate-100 text-slate-700" };
              return (
                <article key={`${permuta.id}-${manifestacao.id}-${evento.dataMarcacao}`} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div><h3 className={`inline-flex rounded-md px-2 py-1 text-sm font-bold ${permuta.tipo === "TROCA_RECIPROCA" ? "bg-violet-100 text-violet-900" : "bg-cyan-100 text-cyan-900"}`}>{permuta.tipo === "TROCA_RECIPROCA" ? "Troca recíproca" : "Substituição simples"}</h3><p className="mt-0.5 text-xs text-slate-500">{evento.continuidade ? `Continuação do serviço iniciado em ${formatarDataCalendario(evento.dataServico)}` : `Serviço original em ${formatarDataCalendario(evento.dataServico)}`}</p></div>
                    <span className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${status.style}`}>{status.label}</span>
                  </div>
                  <div className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2">
                    <p><span className="font-semibold text-slate-500">Foi substituído:</span> <span className="font-semibold text-slate-800">{identificacaoPolicial(policialCoberto)}</span></p>
                    <p><span className="font-semibold text-slate-500">Substituiu:</span> <span className="font-semibold text-slate-800">{identificacaoPolicial(policialSubstituto)}</span></p>
                    {evento.classificacaoPolicial && <p className="font-semibold text-blue-800 sm:col-span-2">Policial filtrado: {evento.classificacaoPolicial}</p>}
                  </div>
                  <p className="rounded-xl border border-blue-100 bg-blue-50/60 p-3 text-sm text-slate-700"><span className="font-semibold text-blue-900">Motivo da permuta/substituição:</span> {permuta.motivo || "Não registrado na versão anterior."}</p>
                  <div className="space-y-1 text-sm text-slate-700">
                    <p><span className="font-semibold">Serviço original:</span> {manifestacao.descricao}</p>
                    <p><span className="font-semibold">Turno:</span> {manifestacao.turno} · <span className="font-semibold">Horário:</span> {manifestacao.horario_inicio?.slice(0, 5)} às {manifestacao.horario_fim?.slice(0, 5)}{manifestacao.horario_fim <= manifestacao.horario_inicio ? " (termina no dia seguinte)" : ""}</p>
                  </div>
                  <p className={`rounded-lg p-2.5 text-sm font-semibold ${permuta.status === "DEFERIDA" ? "bg-emerald-50 text-emerald-800" : permuta.status === "CANCELADA" ? "bg-slate-100 text-slate-700" : "bg-amber-50 text-amber-900"}`}>
                    {permuta.status === "DEFERIDA" ? "Serviço autorizado por deferimento." : permuta.status === "CANCELADA" ? "Cancelada: o deferimento permanece no histórico, mas a autorização não está ativa." : permuta.status === "INDEFERIDA" ? "Indeferida: registro disponível somente para consulta histórica." : "Pendente: ainda não constitui serviço autorizado."}
                  </p>
                  <div className="space-y-2 border-t border-slate-100 pt-3">
                    <h4 className="text-sm font-bold text-slate-800">Dados da decisão administrativa</h4>
                    {decisoes.length ? decisoes.map((item) => <div key={item.id} className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-700"><p className="font-semibold">{EVENTO_HISTORICO[item.tipo_evento] || item.tipo_evento} · {atorExibicao(item)}</p><p className="mt-0.5">{dataHoraBrasileira(item.ocorrido_em)}{item.justificativa ? ` · ${item.justificativa}` : ""}</p>{mensagensDecisaoExibiveis(item, permuta).map(([rotulo, mensagem]) => <p key={rotulo} className="mt-2 whitespace-pre-wrap rounded-md bg-indigo-50 p-2 text-indigo-950"><span className="font-semibold">{rotulo}:</span> {mensagem}</p>)}{item.servicos_conferidos && <p className="mt-0.5 text-emerald-700">Serviços conferidos.</p>}</div>) : <p className="text-xs text-slate-500">Ainda não há decisão administrativa registrada.</p>}
                  </div>
                  {permuta.historico?.length > 0 && <details className="rounded-xl border border-slate-200"><summary className="flex cursor-pointer items-center gap-2 px-3 py-2.5 text-sm font-semibold text-slate-700"><History className="h-4 w-4 text-slate-400" />Histórico completo ({permuta.historico.length})</summary><ol className="space-y-3 border-t border-slate-100 px-3 py-3">{permuta.historico.map((item) => <li key={item.id} className="border-l-2 border-slate-200 pl-3"><p className="text-sm font-semibold text-slate-800">{EVENTO_HISTORICO[item.tipo_evento] || item.tipo_evento}</p><p className="text-xs text-slate-500">{atorExibicao(item)} · {dataHoraBrasileira(item.ocorrido_em)}</p>{(item.estado_anterior || item.estado_novo) && <p className="mt-1 text-xs text-slate-600">{STATUS[item.estado_anterior]?.label || item.estado_anterior || "Início"} → {STATUS[item.estado_novo]?.label || item.estado_novo}</p>}{item.justificativa && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{item.justificativa}</p>}{mensagensDecisaoExibiveis(item, permuta).map(([rotulo, mensagem]) => <p key={rotulo} className="mt-2 whitespace-pre-wrap rounded-md bg-indigo-50 p-2 text-sm text-indigo-950"><span className="font-semibold">{rotulo}:</span> {mensagem}</p>)}</li>)}</ol></details>}
                </article>
              );
            })}
          </section>
        </section>
      ) : (carregando || contextoPermutasCarregadas !== contextoPermutas) && !erro ? (
        <div className="space-y-3" aria-busy="true" aria-label={podeConsultarGeral ? "Carregando solicitações de Permutas" : "Carregando suas Permutas"}>
          <SkeletonCard lines={3} />
          <SkeletonCard lines={3} />
          <SkeletonCard lines={3} />
        </div>
      ) : erro && contextoPermutasCarregadas !== contextoPermutas ? null : podeConsultarGeral ? (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-slate-900">{listagemOperacionalP1 ? "Acompanhamento de Permutas" : "Solicitações encontradas"}</h2>
            <span className="rounded-full bg-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600">{permutas.length}</span>
          </div>
          {listagemOperacionalP1 ? <div className="space-y-5">
            {renderSecaoEscalante("Aguardando Escalante", filaEscalante.aguardando_escalante)}
            {renderSecaoEscalante("Em análise pelo Oficial", filaEscalante.em_analise_oficial)}
            {renderSecaoEscalante("Deferidas aguardando aplicação", filaEscalante.deferidas_aplicacao)}
            {renderSecaoEscalante("Indeferidas", filaEscalante.indeferidas)}
            {renderSecaoEscalante("Aplicadas na escala", filaEscalante.aplicadas)}
          </div> : permutas.length ? <div className="space-y-3">{permutas.map((item) => renderCartaoPermuta({ item, direcao: "administrativa" }))}</div>
            : erro ? null : <div className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">Nenhuma permuta encontrada para os filtros selecionados.</div>}
          {listagemOperacionalP1 && <p className="text-xs text-slate-500">P1, P1 escalante e Master podem encaminhar ou aplicar solicitações do Fluxo 2. O Oficial e Master podem registrar deferimento ou indeferimento.</p>}
        </section>
      ) : (
        <div className="space-y-6">
          {renderSecaoPermutas({ titulo: "Solicitações recebidas", itens: recebidas, direcao: "recebida" })}
          {renderSecaoPermutas({ titulo: "Solicitações enviadas", itens: enviadas, direcao: "enviada" })}
        </div>
      )}

      {permutaConfirmando && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/60 p-3 sm:p-5" onMouseDown={(evento) => { if (evento.target === evento.currentTarget) fecharConfirmacao(); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="titulo-confirmacao-permuta" className="my-auto max-h-[94vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div><h2 id="titulo-confirmacao-permuta" className="text-lg font-bold text-slate-900">Confirmar participação</h2><p className="mt-1 text-sm text-slate-600">Revise os dados antes de enviar sua confirmação.</p></div>
              <button type="button" onClick={fecharConfirmacao} disabled={enviando} aria-label="Fechar confirmação" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><X className="h-4 w-4" /></button>
            </div>
            {erro && <div ref={erroConfirmacaoRef} role="alert" aria-live="assertive" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{erro}</div>}
            <div className="space-y-2">
              {(permutaConfirmando.manifestacoes || []).map((manifestacao) => <LinhaServico key={manifestacao.id} titulo="Serviço apresentado pelo solicitante" servico={manifestacao} />)}
            </div>
            {permutaConfirmando.tipo === "TROCA_RECIPROCA" && usuarioId === permutaConfirmando.destinatario_id && (
              <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/50 p-3 sm:p-4">
                <div><h3 className="font-bold text-slate-800">Informe seu serviço</h3><p className="text-xs text-slate-600">Na troca recíproca, você informa seu serviço e confirma que o solicitante irá substituí-lo nele.</p></div>
                <CampoServico valor={servicoConfirmacao} atualizar={setServicoConfirmacao} idPrefixo="confirmacao-permuta" />
              </div>
            )}
            <form onSubmit={confirmarParticipacao} className="space-y-4 border-t border-slate-100 pt-4">
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-blue-600" required checked={confirmacaoExplicita} onChange={(evento) => setConfirmacaoExplicita(evento.target.checked)} />
                <span>Confirmo individualmente minha participação e que revisei os dados apresentados.</span>
              </label>
              {!confirmacaoExplicita && <p role="status" aria-live="polite" className="text-xs font-medium text-slate-600">Marque a caixa acima para habilitar a confirmação.</p>}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" onClick={fecharConfirmacao} disabled={enviando} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Voltar</button>
                <button type="submit" disabled={enviando || !confirmacaoExplicita} className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">{enviando ? "Registrando..." : "Confirmar e enviar"}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {acaoAdministrativa && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/60 p-3 sm:p-5" onMouseDown={(evento) => { if (evento.target === evento.currentTarget && !enviando) setAcaoAdministrativa(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="titulo-acao-administrativa" className="my-auto max-h-[94vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="titulo-acao-administrativa" className="text-lg font-bold text-slate-900">
                  {acaoAdministrativa.tipo === "cancelar" ? (acaoAdministrativa.permuta.solicitante_id === usuarioId && ["AGUARDANDO_CONFIRMACAO", "AGUARDANDO_ANALISE"].includes(acaoAdministrativa.permuta.status) ? "Cancelar solicitação" : "Cancelar permuta deferida") : acaoAdministrativa.deferir ? "Deferir permuta" : "Indeferir permuta"}
                </h2>
                <p className="mt-1 text-xs text-slate-600">Policial 1 · {identificacaoPolicial(acaoAdministrativa.permuta.solicitante)} (solicitante)</p>
                <p className="text-xs text-slate-600">Policial 2 · {identificacaoPolicial(acaoAdministrativa.permuta.destinatario)} (destinatário)</p>
              </div>
              <button type="button" onClick={() => setAcaoAdministrativa(null)} disabled={enviando} aria-label="Fechar ação administrativa" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><X className="h-4 w-4" /></button>
            </div>
            {acaoAdministrativa.tipo === "decidir" && (
              <div className={`space-y-1 rounded-xl border p-3 text-sm ${acaoAdministrativa.deferir ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-200 bg-rose-50 text-rose-900"}`}>
                <p>{acaoAdministrativa.deferir
                  ? "O deferimento exige a declaração de conferência e confirmação final."
                  : "Confirme explicitamente o indeferimento antes do registro."}</p>
                <p className="text-xs">As três mensagens abaixo são opcionais e ficam vinculadas ao histórico da decisão. Para deferir, declare que conferiu os serviços.</p>
              </div>
            )}
            {acaoAdministrativa.tipo === "cancelar" && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">O cancelamento não exclui o registro. O histórico permanece preservado.</p>}
            <form onSubmit={executarAcaoAdministrativa} className="space-y-4">
              {acaoAdministrativa.tipo === "decidir" && (
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-blue-600" required checked={servicosConferidos} onChange={(evento) => setServicosConferidos(evento.target.checked)} />
                  <span>Declaro que conferi os serviços informados pelos policiais.</span>
                </label>
              )}
              {acaoAdministrativa.tipo === "decidir" ? (
                <div className="space-y-3">
                  {[
                    ["mensagem_escalante", "Mensagem ao escalante (P1)"],
                    ["mensagem_policial_1", `Mensagem para ${identificacaoPolicial(acaoAdministrativa.permuta.solicitante)} · solicitante`],
                    ["mensagem_policial_2", `Mensagem para ${identificacaoPolicial(acaoAdministrativa.permuta.destinatario)} · destinatário`],
                  ].map(([campo, rotulo]) => <label key={campo} htmlFor={`decisao-${campo}`} className="grid gap-1 text-xs font-semibold text-slate-600">
                    {rotulo} <span className="font-normal text-slate-400">(opcional)</span>
                    <textarea id={`decisao-${campo}`} maxLength={3000} value={mensagensDecisao[campo]} onChange={(evento) => setMensagensDecisao((atual) => ({ ...atual, [campo]: evento.target.value }))} className="min-h-20 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" placeholder="Deixe em branco se não houver mensagem para este destinatário." />
                  </label>)}
                </div>
              ) : (
                <label htmlFor="justificativa-permuta" className="grid gap-1 text-xs font-semibold text-slate-600">
                  {acaoAdministrativa.permuta.solicitante_id === usuarioId && ["AGUARDANDO_CONFIRMACAO", "AGUARDANDO_ANALISE"].includes(acaoAdministrativa.permuta.status) ? "Motivo do cancelamento (opcional)" : "Justificativa do cancelamento"}
                  <textarea id="justificativa-permuta" required={!(acaoAdministrativa.permuta.solicitante_id === usuarioId && ["AGUARDANDO_CONFIRMACAO", "AGUARDANDO_ANALISE"].includes(acaoAdministrativa.permuta.status))} maxLength={3000} value={justificativaAdministrativa} onChange={(evento) => setJustificativaAdministrativa(evento.target.value)} className="min-h-24 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" placeholder="Informe o motivo, se desejar" />
                </label>
              )}
              <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-end">
                <button type="button" onClick={() => setAcaoAdministrativa(null)} disabled={enviando} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Voltar</button>
                <button type="submit" disabled={enviando || (acaoAdministrativa.tipo === "cancelar" && !(acaoAdministrativa.permuta.solicitante_id === usuarioId && ["AGUARDANDO_CONFIRMACAO", "AGUARDANDO_ANALISE"].includes(acaoAdministrativa.permuta.status)) && !justificativaAdministrativa.trim()) || (acaoAdministrativa.tipo === "decidir" && !servicosConferidos)} className={`rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 ${acaoAdministrativa.tipo === "cancelar" || !acaoAdministrativa.deferir ? "bg-rose-600 hover:bg-rose-700" : "bg-emerald-600 hover:bg-emerald-700"}`}>
                  {enviando ? "Registrando..." : acaoAdministrativa.tipo === "cancelar" ? "Confirmar cancelamento" : acaoAdministrativa.deferir ? "Confirmar deferimento" : "Registrar indeferimento"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
