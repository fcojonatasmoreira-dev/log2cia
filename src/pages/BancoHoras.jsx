import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Eye,
  History,
  Pencil,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  XCircle,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { getPoliciaisBancoHoras } from "../services/policiaisService";
import { Skeleton, SkeletonCard } from "../components/ui/Skeleton";
import HistoricoAdministrativoSolicitacao from "../components/banco-horas/HistoricoAdministrativoSolicitacao.jsx";
import AnexoSolicitacao from "../components/banco-horas/AnexoSolicitacao.jsx";
import { filtrarPoliciaisBancoHoras } from "../utils/bancoHorasPolicialSearch.js";
import { textoTurnoDispensa } from "../utils/bancoHorasDispensa.js";

const dataBR = (valor) => {
  if (!valor) return "—";

  const texto = String(valor).trim();

  // Datas sem horário: preserva exatamente o dia informado.
  const dataSimples = texto.match(/^(\d{4})-(\d{2})-(\d{2})$/);

  if (dataSimples) {
    return `${dataSimples[3]}/${dataSimples[2]}/${dataSimples[1]}`;
  }

  // Timestamps: converte para a data local de Fortaleza.
  const data = new Date(texto);

  if (Number.isNaN(data.getTime())) return valor;

  return data.toLocaleDateString("pt-BR", {
    timeZone: "America/Fortaleza",
  });
};
const horasBR = (valor) =>
  `${Number(valor || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} h`;
const rotuloMovimentacao = (tipo) => ({
  credito: "Inclusão de horas",
  debito: "Débito de horas",
  ajuste_zeragem: "Ajuste de saldo",
  concessao_folga: "Concessão de folga",
  utilizacao_folga: "Utilização de folga",
}[tipo] || "Movimentação");
const dataHoraBR = (valor) => {
  if (!valor) return "Sem registro";
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? "Sem registro" : data.toLocaleString("pt-BR", { timeZone: "America/Fortaleza" });
};
const dataFiltroMovimentacao = (item) => {
  const valor = item.created_at || item.data_referencia || item.data_beneficio;
  if (!valor) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(valor))) return String(valor);
  const data = new Date(valor);
  if (Number.isNaN(data.getTime())) return "";
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Fortaleza",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(data);
  const campos = Object.fromEntries(partes.map(({ type, value }) => [type, value]));
  return `${campos.year}-${campos.month}-${campos.day}`;
};
const MOVIMENTACOES_VAZIAS = [];
const nomeExibicaoPolicial = (policial) => `${policial?.posto_graduacao ? `${policial.posto_graduacao} ` : ""}${policial?.nome_guerra || policial?.nome_completo || "Policial sem identificação"}`;

export default function BancoHoras() {
  const navigate = useNavigate();
  const [solicitacoes, setSolicitacoes] = useState([]);
  const [policiais, setPoliciais] = useState([]);
  const [movimentacoes, setMovimentacoes] = useState([]);
  const [abaAtiva, setAbaAtiva] = useState("solicitacoes");
  const [filtro, setFiltro] = useState("pendente");
  const [filtroTipo, setFiltroTipo] = useState("todos");
  const [filtroHistorico, setFiltroHistorico] = useState("todas");
  const [solicitacoesExpandidas, setSolicitacoesExpandidas] = useState({});
  const [policialConsultaId, setPolicialConsultaId] = useState("");
  const [buscaPolicialConsulta, setBuscaPolicialConsulta] = useState("");
  const [listaPoliciaisConsultaAberta, setListaPoliciaisConsultaAberta] = useState(false);
  const [indicePolicialConsultaAtivo, setIndicePolicialConsultaAtivo] = useState(0);
  const [consultaIndividual, setConsultaIndividual] = useState(null);
  const [consultandoIndividual, setConsultandoIndividual] = useState(false);
  const [erroConsultaIndividual, setErroConsultaIndividual] = useState("");
  const [filtroMovimentacao, setFiltroMovimentacao] = useState("todas");
  const [movimentacaoDe, setMovimentacaoDe] = useState("");
  const [movimentacaoAte, setMovimentacaoAte] = useState("");
  const [paginaExtrato, setPaginaExtrato] = useState(1);
  const consultaIndividualRequestRef = useRef(0);
  const [carregando, setCarregando] = useState(true);
  const [dadosCarregados, setDadosCarregados] = useState(false);
  const [analisando, setAnalisando] = useState("");
  const [erro, setErro] = useState("");
  const [sucesso, setSucesso] = useState("");
  const [pareceres, setPareceres] = useState({});
  const [opcoesFolgaPorSolicitacao, setOpcoesFolgaPorSolicitacao] = useState({});
  const [carregandoOpcoesFolgaId, setCarregandoOpcoesFolgaId] = useState("");
  const [salvandoIndicacaoFolgaId, setSalvandoIndicacaoFolgaId] = useState("");
  const [folgaEscolhidaPorSolicitacao, setFolgaEscolhidaPorSolicitacao] = useState({});
  const [podeExcluirMovimentacao, setPodeExcluirMovimentacao] = useState(false);
  const [podeEstornarMovimentacao, setPodeEstornarMovimentacao] = useState(false);
  const [podeEditarMovimentacao, setPodeEditarMovimentacao] = useState(false);
  const [excluindoMovimentacao, setExcluindoMovimentacao] = useState("");
  const [estornandoMovimentacao, setEstornandoMovimentacao] = useState("");
  const [editandoMovimentacao, setEditandoMovimentacao] = useState(null);
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);
  const [historicoAdministrativoAberto, setHistoricoAdministrativoAberto] = useState("");

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro("");
    try {
      const [resBH, policiaisLista] = await Promise.all([
        fetch("/api/banco-horas", { credentials: "include" }),
        getPoliciaisBancoHoras(),
      ]);
      const bh = await resBH.json();
      if (!resBH.ok)
        throw new Error(
          bh.error || "Não foi possível carregar as solicitações.",
        );
      setSolicitacoes(bh.solicitacoes || []);
      setMovimentacoes(bh.movimentacoes || []);
      setPoliciais(policiaisLista || []);
      setPodeEditarMovimentacao(Boolean(bh.permissoes?.editar_movimentacao));
      setPodeExcluirMovimentacao(Boolean(bh.permissoes?.excluir_movimentacao));
      setPodeEstornarMovimentacao(Boolean(bh.permissoes?.estornar_utilizacao_folga));
      setDadosCarregados(true);
    } catch (e) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);
  const policiaisPorId = useMemo(
    () => new Map(policiais.map((p) => [p.id, p])),
    [policiais],
  );
  const policiaisConsultaFiltrados = useMemo(
    () => filtrarPoliciaisBancoHoras(policiais, buscaPolicialConsulta)
      .sort((a, b) => (a.nome_guerra || a.nome_completo || "").localeCompare(b.nome_guerra || b.nome_completo || "", "pt-BR"))
      .slice(0, 10),
    [policiais, buscaPolicialConsulta],
  );
  const lista = useMemo(
    () => solicitacoes.filter((s) => (filtro === "todas" || s.status === filtro)
      && (filtroTipo === "todos" || s.tipo === filtroTipo)),
    [solicitacoes, filtro, filtroTipo],
  );
  const pendenciasPorCategoria = useMemo(() => {
    const pendentes = solicitacoes.filter((item) => item.status === "pendente");
    return {
      dispensa: pendentes.filter((item) => item.tipo === "dispensa").length,
      inclusao_horas: pendentes.filter((item) => item.tipo === "inclusao_horas").length,
      folga: pendentes.filter((item) => item.tipo === "folga").length,
    };
  }, [solicitacoes]);
  const decisoes = useMemo(
    () => solicitacoes.filter((item) =>
      ["deferida", "indeferida", "cancelada"].includes(item.status)
      && (filtroHistorico === "todas" || item.status === filtroHistorico)),
    [solicitacoes, filtroHistorico],
  );
  const movimentacoesIndividuais = consultaIndividual?.movimentacoes || MOVIMENTACOES_VAZIAS;
  const extratoFiltrado = useMemo(() => movimentacoesIndividuais.filter((item) => {
    const tipo = String(item.tipo || "");
    const data = dataFiltroMovimentacao(item);
    const correspondeTipo = filtroMovimentacao === "todas" || tipo === filtroMovimentacao;
    const correspondeInicio = !movimentacaoDe || data >= movimentacaoDe;
    const correspondeFim = !movimentacaoAte || data <= movimentacaoAte;
    return correspondeTipo && correspondeInicio && correspondeFim;
  }), [movimentacoesIndividuais, filtroMovimentacao, movimentacaoDe, movimentacaoAte]);
  const paginasExtrato = Math.max(1, Math.ceil(extratoFiltrado.length / 10));
  const movimentosPagina = extratoFiltrado.slice((paginaExtrato - 1) * 10, paginaExtrato * 10);
  const policialConsultado = policiaisPorId.get(policialConsultaId);
  const abas = [
    ["solicitacoes", "Solicitações", solicitacoes.filter((item) => item.status === "pendente").length],
    ["saldos", "Saldos e movimentações", null],
    ["historico", "Histórico de decisões", decisoes.length],
  ];
  const abaAtual = abaAtiva === "auditoria" ? "solicitacoes" : abaAtiva;

  const excluirMovimentacao = async (movimentacao) => {
    if (
      !window.confirm(
        movimentacao.tipo === "concessao_folga"
          ? "Confirma o estorno desta concessão? As unidades ainda disponíveis serão revogadas. O lançamento e o histórico serão preservados."
          : "Confirma a exclusão desta movimentação? Esta ação excluirá o lançamento do Banco de Horas e poderá alterar o saldo do policial.",
      )
    )
      return;

    const justificativa = window.prompt("Justificativa opcional para a exclusão:") || "";

    setExcluindoMovimentacao(movimentacao.id);
    setErro("");
    setSucesso("");
    try {
      const response = await fetch("/api/banco-horas", {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ movimentacao_id: movimentacao.id, justificativa }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          json.error || "Não foi possível excluir a movimentação.",
        );
      }
      setSucesso(json.estornada
        ? "Concessão estornada. As unidades disponíveis foram revogadas e o lançamento histórico foi preservado."
        : "Movimentação excluída com sucesso.");
      await carregar();
    } catch (e) {
      setErro(e.message || "Não foi possível excluir a movimentação.");
    } finally {
      setExcluindoMovimentacao("");
    }
  };

  const estornarMovimentacao = async (movimentacao) => {
    const respostaJustificativa = window.prompt("Justificativa obrigatória para o estorno:");
    if (respostaJustificativa === null) return;
    const justificativa = respostaJustificativa.trim();
    if (!justificativa) {
      setErro("Informe uma justificativa para estornar a utilização de folga.");
      return;
    }

    setEstornandoMovimentacao(movimentacao.id);
    setErro("");
    setSucesso("");
    try {
      const response = await fetch("/api/banco-horas", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          acao: "estornar_utilizacao_folga",
          movimentacao_id: movimentacao.id,
          justificativa,
        }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.error || "Não foi possível estornar a utilização de folga.");
      setSucesso("Utilização estornada. A mesma folga foi restabelecida.");
      await carregar();
    } catch (e) {
      setErro(e.message || "Não foi possível estornar a utilização de folga.");
    } finally {
      setEstornandoMovimentacao("");
    }
  };

  const editarMovimentacao = (movimentacao) => {
    if (!["credito", "debito", "concessao_folga"].includes(movimentacao.tipo)) {
      setErro("Este tipo de movimentação não pode ser editado por esta tela.");
      return;
    }

    setErro("");
    setSucesso("");
    setEditandoMovimentacao({
      ...movimentacao,
      horas: Number(movimentacao.horas || 0),
      quantidade_folgas: Number(movimentacao.quantidade_folgas || 0),
      descricao: movimentacao.descricao || "",
      data_referencia: movimentacao.data_referencia || "",
      turno: movimentacao.turno || "",
      turno_descricao: movimentacao.turno_descricao || "",
      justificativa_auditoria: "",
    });
  };

  const salvarEdicaoMovimentacao = async (event) => {
    event.preventDefault();

    if (!editandoMovimentacao) return;

    setSalvandoEdicao(true);
    setErro("");
    setSucesso("");

    try {
      const response = await fetch("/api/banco-horas", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          acao: "editar_movimentacao",
          movimentacao_id: editandoMovimentacao.id,
          tipo: editandoMovimentacao.tipo,
          horas: editandoMovimentacao.horas,
          quantidade_folgas: editandoMovimentacao.quantidade_folgas,
          descricao: editandoMovimentacao.descricao,
          data_referencia: editandoMovimentacao.data_referencia || null,
          turno: editandoMovimentacao.turno || null,
          turno_descricao: editandoMovimentacao.turno_descricao || "",
          justificativa: editandoMovimentacao.justificativa_auditoria || null,
        }),
      });

      const json = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          json.error || "Não foi possível editar a movimentação.",
        );
      }

      setSucesso("Movimentação atualizada com sucesso.");
      setEditandoMovimentacao(null);
      await carregar();
    } catch (e) {
      setErro(e.message || "Não foi possível editar a movimentação.");
    } finally {
      setSalvandoEdicao(false);
    }
  };

  const analisar = async (solicitacao, status) => {
    const parecer = (pareceres[solicitacao.id] || "").trim();
    if (status === "indeferida" && !parecer) {
      setErro("Informe o motivo do indeferimento no campo de parecer.");
      return;
    }
    const acao = status === "deferida" ? "deferir" : "indeferir";
    if (!window.confirm(`Confirma ${acao} esta solicitação?`)) return;
    setAnalisando(solicitacao.id);
    setErro("");
    setSucesso("");
    try {
      const response = await fetch("/api/banco-horas", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          solicitacao_id: solicitacao.id,
          status,
          parecer: parecer || null,
        }),
      });
      const json = await response.json();
      if (!response.ok)
        throw new Error(
          json.error || "Não foi possível analisar a solicitação.",
        );
      setSucesso(
        `Solicitação ${status === "deferida" ? "deferida" : "indeferida"} com sucesso.`,
      );
      await carregar();
    } catch (e) {
      setErro(e.message);
    } finally {
      setAnalisando("");
    }
  };

  const carregarOpcoesFolga = async (solicitacaoId) => {
    setCarregandoOpcoesFolgaId(solicitacaoId);
    try {
      const response = await fetch(`/api/banco-horas?acao=opcoes_folga_dispensa&solicitacao_id=${encodeURIComponent(solicitacaoId)}`, { credentials: "include" });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.error || "Não foi possível carregar as folgas disponíveis.");
      setOpcoesFolgaPorSolicitacao((atual) => ({ ...atual, [solicitacaoId]: json }));
      setFolgaEscolhidaPorSolicitacao((atual) => ({ ...atual, [solicitacaoId]: json.indicada_por ? json.unidade_reservada_id : "" }));
    } catch (error) {
      setErro(error.message);
    } finally {
      setCarregandoOpcoesFolgaId("");
    }
  };

  const indicarFolga = async (solicitacao, folgaUnidadeId) => {
    setSalvandoIndicacaoFolgaId(solicitacao.id);
    setErro("");
    setSucesso("");
    try {
      const response = await fetch("/api/banco-horas", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acao: "indicar_folga_dispensa", solicitacao_id: solicitacao.id, folga_unidade_id: folgaUnidadeId || null }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.error || "Não foi possível salvar a indicação da folga.");
      setSucesso(folgaUnidadeId ? "Folga indicada para esta dispensa." : "A escolha da folga foi deixada para o escalante.");
      await carregarOpcoesFolga(solicitacao.id);
      await carregar();
    } catch (error) {
      setErro(error.message);
    } finally {
      setSalvandoIndicacaoFolgaId("");
    }
  };

  const selecionarPolicialConsulta = (policial) => {
    consultaIndividualRequestRef.current += 1;
    setConsultandoIndividual(false);
    setPolicialConsultaId(policial.id);
    setBuscaPolicialConsulta(nomeExibicaoPolicial(policial));
    setListaPoliciaisConsultaAberta(false);
    setIndicePolicialConsultaAtivo(0);
    setConsultaIndividual(null);
    setErroConsultaIndividual("");
  };

  const consultarBancoIndividual = async (policialId = policialConsultaId) => {
    if (!policialId) {
      setErroConsultaIndividual("Selecione um policial para consultar o Banco de Horas.");
      return;
    }
    const requestId = ++consultaIndividualRequestRef.current;
    setPolicialConsultaId(policialId);
    const policialSelecionado = policiaisPorId.get(policialId);
    if (policialSelecionado) setBuscaPolicialConsulta(nomeExibicaoPolicial(policialSelecionado));
    setListaPoliciaisConsultaAberta(false);
    setAbaAtiva("saldos");
    setConsultandoIndividual(true);
    setErroConsultaIndividual("");
    setConsultaIndividual(null);
    setPaginaExtrato(1);
    try {
      const query = new URLSearchParams({ policial_id: policialId });
      const response = await fetch(`/api/banco-horas?${query}`, { credentials: "include" });
      const json = await response.json().catch(() => ({}));
      if (requestId !== consultaIndividualRequestRef.current) return;
      if (!response.ok) throw new Error(json.error || "Não foi possível consultar este Banco de Horas.");
      setConsultaIndividual({
        saldo: json.saldo,
        folgas_disponiveis: json.folgas_disponiveis,
        movimentacoes: Array.isArray(json.movimentacoes) ? json.movimentacoes : [],
      });
    } catch (error) {
      if (requestId === consultaIndividualRequestRef.current) {
        setErroConsultaIndividual(error.message || "Não foi possível consultar este Banco de Horas.");
      }
    } finally {
      if (requestId === consultaIndividualRequestRef.current) setConsultandoIndividual(false);
    }
  };

  const limparFiltrosExtrato = () => {
    setFiltroMovimentacao("todas");
    setMovimentacaoDe("");
    setMovimentacaoAte("");
    setPaginaExtrato(1);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">Banco de Horas</h1>
          <p className="text-sm text-slate-500">
            Análise das solicitações de inclusão de horas, crédito de folga e
            dispensa de serviço.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(() => {
            const usuarioSalvo = JSON.parse(
              localStorage.getItem("log2cia_user") || "{}",
            );
            const role = String(usuarioSalvo?.role || "")
              .trim()
              .toLowerCase();
            return ["master", "p1"].includes(role) ? (
              <button
                onClick={() => navigate("/banco-horas/nova")}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700"
              >
                <PlusCircle className="w-4 h-4" /> Nova inserção
              </button>
            ) : null;
          })()}
          <button
            onClick={carregar}
            disabled={carregando}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className="w-4 h-4" /> Atualizar
          </button>
        </div>
      </div>
      {erro && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          {erro}
        </div>
      )}
      {sucesso && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
          {sucesso}
        </div>
      )}
      <div role="tablist" aria-label="Áreas do Banco de Horas" className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
        {abas.map(([id, rotulo, total]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`aba-banco-horas-${id}`}
            aria-selected={abaAtual === id}
            aria-controls={`painel-banco-horas-${id}`}
            onClick={() => setAbaAtiva(id)}
            className={`flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors sm:px-4 ${abaAtual === id ? "bg-blue-700 text-white shadow-sm" : "text-slate-600 hover:bg-blue-50 hover:text-blue-800"}`}
          >
            {rotulo}
            {total !== null && <span className={`rounded-full px-2 py-0.5 text-xs ${abaAtual === id ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"}`}>{total}</span>}
          </button>
        ))}
      </div>
      {abaAtual === "solicitacoes" && (
        <div id="painel-banco-horas-solicitacoes" role="tabpanel" aria-labelledby="aba-banco-horas-solicitacoes" className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              ["Dispensas pendentes", pendenciasPorCategoria.dispensa, "border-blue-200 bg-blue-50 text-blue-800"],
              ["Inclusões de horas pendentes", pendenciasPorCategoria.inclusao_horas, "border-sky-200 bg-sky-50 text-sky-800"],
              ["Concessões de folgas pendentes", pendenciasPorCategoria.folga, "border-emerald-200 bg-emerald-50 text-emerald-800"],
            ].map(([rotulo, total, cores]) => (
              <article key={rotulo} className={`rounded-2xl border p-4 ${cores}`}>
                <p className="text-xs font-semibold uppercase tracking-wide opacity-80">{rotulo}</p>
                <p className="mt-1 text-2xl font-extrabold" aria-live="polite">{carregando && !dadosCarregados ? "—" : total}</p>
              </article>
            ))}
          </div>
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock3 className="w-5 h-5 text-slate-500" />
            <h2 className="font-bold text-slate-800">Solicitações</h2>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-600" aria-busy={carregando && !dadosCarregados}>
              {carregando && !dadosCarregados ? <Skeleton className="h-3 w-5" /> : erro && !dadosCarregados ? "—" : lista.length}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="sr-only" htmlFor="filtro-situacao-solicitacao">Situação</label>
            <select
              id="filtro-situacao-solicitacao"
              value={filtro}
              onChange={(e) => setFiltro(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="pendente">Pendentes</option>
              <option value="deferida">Deferidas</option>
              <option value="indeferida">Indeferidas</option>
              <option value="cancelada">Canceladas</option>
              <option value="todas">Todas as situações</option>
            </select>
            <label className="sr-only" htmlFor="filtro-tipo-solicitacao">Tipo de solicitação</label>
            <select
              id="filtro-tipo-solicitacao"
              value={filtroTipo}
              onChange={(e) => setFiltroTipo(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="todos">Todos os tipos</option>
              <option value="dispensa">Dispensa de serviço</option>
              <option value="inclusao_horas">Inclusão de horas</option>
              <option value="folga">Crédito de folga</option>
            </select>
          </div>
        </div>
        {carregando && !dadosCarregados ? (
          <div className="space-y-3 p-4" aria-busy="true" aria-label="Carregando solicitações do Banco de Horas">
            <SkeletonCard lines={3} />
            <SkeletonCard lines={3} />
            <SkeletonCard lines={3} />
          </div>
        ) : erro && !dadosCarregados ? null : lista.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">
            Nenhuma solicitação encontrada.
          </p>
        ) : (
          <div className="space-y-2">
            {lista.map((s) => {
              const p = policiaisPorId.get(s.policial_id);
              const pendente = s.status === "pendente";
              const expandida = Boolean(solicitacoesExpandidas[s.id]);
              const opcoesFolga = opcoesFolgaPorSolicitacao[s.id];
              const escolhaFolgaAtual = opcoesFolga?.indicada_por ? opcoesFolga.unidade_reservada_id : "";
              const escolhaFolga = folgaEscolhidaPorSolicitacao[s.id] ?? escolhaFolgaAtual;
              const escolhaFolgaAlterada = Boolean(opcoesFolga) && escolhaFolga !== escolhaFolgaAtual;
              return (
                <article key={s.id} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
                  <button
                    type="button"
                    aria-expanded={expandida}
                    aria-controls={expandida ? `detalhes-solicitacao-${s.id}` : undefined}
                    aria-label={`${expandida ? "Recolher" : "Expandir"} solicitação de ${p?.nome_guerra || p?.nome_completo || "policial sem identificação"}`}
                    onClick={() => {
                      setSolicitacoesExpandidas((atual) => ({ ...atual, [s.id]: !atual[s.id] }));
                      if (s.status === "pendente" && s.tipo === "dispensa" && s.origem_dispensa === "folga" && !opcoesFolgaPorSolicitacao[s.id] && carregandoOpcoesFolgaId !== s.id) void carregarOpcoesFolga(s.id);
                    }}
                    className="flex w-full min-w-0 flex-col gap-2 rounded-xl px-2 py-2 text-left transition hover:bg-blue-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 sm:flex-row sm:items-center sm:gap-3"
                  >
                    <span className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
                      <ChevronDown aria-hidden="true" className={`mt-0.5 h-5 w-5 shrink-0 text-blue-700 transition-transform sm:mt-0 ${expandida ? "rotate-180" : ""}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-bold text-slate-900">
                          {p?.posto_graduacao ? `${p.posto_graduacao} ` : ""}{p?.nome_guerra || p?.nome_completo || "Policial não localizado"}
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className={`rounded-lg px-2 py-1 text-xs font-semibold ${s.tipo === "dispensa" ? "bg-violet-100 text-violet-800" : s.tipo === "inclusao_horas" ? "bg-sky-100 text-sky-800" : "bg-teal-100 text-teal-800"}`}>
                            {s.tipo === "dispensa" ? "Dispensa" : s.tipo === "inclusao_horas" ? "Inclusão de horas" : s.tipo === "folga" ? "Crédito de folga" : "Outro tipo"}
                          </span>
                          <span className={`rounded-lg px-2 py-1 text-xs font-bold ${s.status === "pendente" ? "bg-amber-100 text-amber-700" : s.status === "deferida" ? "bg-emerald-100 text-emerald-700" : s.status === "cancelada" ? "bg-slate-100 text-slate-700" : "bg-rose-100 text-rose-700"}`}>
                            {s.status === "pendente" ? "Pendente" : s.status === "deferida" ? "Deferida" : s.status === "cancelada" ? "Cancelada" : "Indeferida"}
                          </span>
                        </span>
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pl-8 text-sm sm:justify-end sm:pl-0">
                      <span className="font-bold text-slate-800">{s.tipo === "folga" ? `${s.quantidade_folgas || 1} folga(s)` : horasBR(s.horas_solicitadas)}</span>
                      <span className="text-xs text-slate-500">Solicitada em {s.created_at ? new Date(s.created_at).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" }) : "Sem registro"}</span>
                    </span>
                  </button>
                  {expandida && (
                  <div id={`detalhes-solicitacao-${s.id}`} className="mt-3 space-y-3 border-t border-slate-100 px-2 pt-3">
                    <div className="flex flex-col gap-2 border-b border-slate-100 pb-3 text-sm text-slate-600 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
                      {p?.matricula && <span>Matrícula {p.matricula}</span>}
                      {s.tipo === "folga" ? (
                        <span>Fato gerador: {dataBR(s.data_fato_beneficio)}</span>
                      ) : (
                        <span>Data do serviço: {dataBR(s.data_servico)} · Turno {textoTurnoDispensa(s.turno, s.turno_descricao)}</span>
                      )}
                      {s.tipo === "dispensa" && s.origem_dispensa && <span>Compensação: {s.origem_dispensa === "folga" ? "Folga disponível" : "Banco de Horas"}</span>}
                      {s.tipo === "dispensa" && s.origem_dispensa === "folga" && s.reserva_folga && <span>Folga: {s.reserva_folga.origem_descricao} · Concessão {dataBR(s.reserva_folga.data_concessao)} · {s.reserva_folga.situacao_label}</span>}
                      {s.tipo === "dispensa" && s.origem_dispensa === "banco_horas" && <span>Duração do serviço dispensado: {horasBR(s.horas_solicitadas)} · Abatimento ocorrerá no deferimento</span>}
                      {s.numero_ocorrencia && <span>Referência da ocorrência: {s.numero_ocorrencia}</span>}
                    </div>
                  <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-3">
                    <p className="text-xs font-bold uppercase text-slate-500 mb-1">
                      Justificativa
                    </p>
                    <p className="text-sm text-slate-700 whitespace-pre-wrap">
                      {s.justificativa || "—"}
                    </p>
                  </div>
                  {s.tipo === "dispensa" && s.origem_dispensa === "folga" && s.reserva_folga && !pendente && <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-sm text-emerald-950">
                    <p><span className="font-semibold">Folga vinculada:</span> {s.reserva_folga.origem_descricao}</p>
                    <p className="mt-1 text-xs">Concedida em {dataHoraBR(s.reserva_folga.data_concessao)} por {s.reserva_folga.responsavel?.nome_guerra || "Responsável não registrado"} · Situação atual: {s.reserva_folga.situacao_unidade || s.reserva_folga.situacao_label}</p>
                  </div>}
                  {pendente && s.tipo === "dispensa" && s.origem_dispensa === "folga" && (
                    <section className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3" aria-label="Indicação da folga">
                      <h4 className="font-bold text-emerald-950">Saldo e unidade de folga</h4>
                      {carregandoOpcoesFolgaId === s.id ? <p className="mt-1 text-sm text-emerald-900" aria-live="polite">Carregando saldo e folgas…</p> : opcoesFolga ? <>
                        <p className="mt-1 text-sm text-emerald-900"><strong>Saldo contabilizado: {opcoesFolga.saldo_folgas ?? "—"} folgas.</strong> Uma unidade está comprometida nesta solicitação; o débito ocorre somente no deferimento.</p>
                        <label className="mt-3 block text-xs font-bold uppercase tracking-wide text-emerald-900" htmlFor={`folga-oficial-${s.id}`}>Folga para a dispensa</label>
                        <select id={`folga-oficial-${s.id}`} value={escolhaFolga || ""} onChange={(event) => setFolgaEscolhidaPorSolicitacao((atual) => ({ ...atual, [s.id]: event.target.value }))} disabled={salvandoIndicacaoFolgaId === s.id} className="mt-1 w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm text-slate-800">
                          <option value="">Deixar escolha para o escalante</option>
                          {(opcoesFolga.folgas_disponiveis_lista || []).map((folga) => <option key={folga.id} value={folga.id}>
                            {folga.origem_descricao || "Origem não registrada"} · cadastrada em {dataBR(folga.data_concessao)}{folga.responsavel?.nome_guerra ? ` · ${folga.responsavel.nome_guerra}` : ""}{folga.reservada_para_solicitacao ? " · reservada para esta solicitação" : ""}
                          </option>)}
                        </select>
                        <button type="button" disabled={salvandoIndicacaoFolgaId === s.id || !escolhaFolgaAlterada} onClick={() => indicarFolga(s, escolhaFolga || null)} className="mt-3 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{salvandoIndicacaoFolgaId === s.id ? "Salvando…" : "Salvar escolha"}</button>
                      </> : <button type="button" onClick={() => carregarOpcoesFolga(s.id)} className="mt-2 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm font-semibold text-emerald-900">Carregar saldo e folgas</button>}
                    </section>
                  )}
                  {(s.tipo === "inclusao_horas" || s.tipo === "folga") && (
                    <div className="rounded-xl border border-slate-200 p-3">
                      <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Comprovante</p>
                      <AnexoSolicitacao anexo={s.anexo_comprobatorio} solicitacaoId={s.id} aoAtualizar={carregar} />
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => void consultarBancoIndividual(s.policial_id)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100">
                      <Eye aria-hidden="true" className="h-4 w-4" /> Ver Banco de Horas
                    </button>
                    <button type="button" aria-expanded={historicoAdministrativoAberto === s.id} onClick={() => setHistoricoAdministrativoAberto((atual) => atual === s.id ? "" : s.id)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-blue-50">
                      <History aria-hidden="true" className="h-4 w-4" /> {historicoAdministrativoAberto === s.id ? "Fechar histórico" : "Histórico administrativo"}
                    </button>
                  </div>
                  {historicoAdministrativoAberto === s.id && <HistoricoAdministrativoSolicitacao solicitacao={s} solicitante={p} analisador={policiaisPorId.get(s.analisada_por)} movimentacoes={movimentacoes} aoAtualizar={carregar} mostrarAnexo={false} />}
                  {pendente && (
                    <div className="space-y-2">
                      <label className="block text-xs font-bold uppercase text-slate-500">
                        Parecer (obrigatório para indeferir)
                      </label>
                      <textarea
                        value={pareceres[s.id] || ""}
                        onChange={(e) =>
                          setPareceres((prev) => ({
                            ...prev,
                            [s.id]: e.target.value,
                          }))
                        }
                        rows={2}
                        maxLength={1000}
                        placeholder="Registre o parecer da análise..."
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm resize-y"
                      />
                      <div className="flex flex-wrap justify-end gap-2">
                        <button
                          onClick={() => analisar(s, "indeferida")}
                          disabled={!!analisando}
                          className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                        >
                          <XCircle className="w-4 h-4" />
                          {analisando === s.id ? "Processando..." : "Indeferir"}
                        </button>
                        <button
                          onClick={() => analisar(s, "deferida")}
                          disabled={!!analisando}
                          className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          {analisando === s.id ? "Processando..." : "Deferir"}
                        </button>
                      </div>
                    </div>
                  )}
                  </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
          </section>
        </div>
      )}
      {abaAtual === "saldos" && (
        <div id="painel-banco-horas-saldos" role="tabpanel" aria-labelledby="aba-banco-horas-saldos">
          <section className="space-y-5 rounded-2xl border border-blue-100 bg-white p-4 shadow-sm sm:p-6">
            <header>
              <h2 className="text-lg font-bold text-slate-900">Banco de Horas individual</h2>
              <p className="mt-1 text-sm text-slate-600">Consulte saldo, folgas e o extrato de movimentações de um policial.</p>
            </header>
            <form onSubmit={(event) => { event.preventDefault(); void consultarBancoIndividual(); }} className="grid gap-3 border-b border-blue-100 pb-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <div className="relative text-sm font-semibold text-slate-800">
                <label htmlFor="buscar-policial-banco-horas">Policial</label>
                <div className="relative mt-1">
                  <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="buscar-policial-banco-horas"
                    type="search"
                    role="combobox"
                    aria-label="Buscar policial por nome de guerra, matrícula ou numeral"
                    aria-autocomplete="list"
                    aria-expanded={listaPoliciaisConsultaAberta && !policialConsultaId}
                    aria-controls="lista-policiais-banco-horas"
                    aria-activedescendant={listaPoliciaisConsultaAberta && policiaisConsultaFiltrados[indicePolicialConsultaAtivo] ? `policial-banco-horas-opcao-${indicePolicialConsultaAtivo}` : undefined}
                    autoComplete="off"
                    required={!policialConsultaId}
                    value={buscaPolicialConsulta}
                    onFocus={() => setListaPoliciaisConsultaAberta(true)}
                    onBlur={() => window.setTimeout(() => setListaPoliciaisConsultaAberta(false), 120)}
                    onChange={(event) => {
                      consultaIndividualRequestRef.current += 1;
                      setConsultandoIndividual(false);
                      setPolicialConsultaId("");
                      setBuscaPolicialConsulta(event.target.value);
                      setIndicePolicialConsultaAtivo(0);
                      setListaPoliciaisConsultaAberta(true);
                      setConsultaIndividual(null);
                      setErroConsultaIndividual("");
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") setListaPoliciaisConsultaAberta(false);
                      if (!listaPoliciaisConsultaAberta || policialConsultaId || !policiaisConsultaFiltrados.length) return;
                      if (event.key === "ArrowDown") {
                        event.preventDefault();
                        setIndicePolicialConsultaAtivo((indice) => Math.min(indice + 1, policiaisConsultaFiltrados.length - 1));
                      } else if (event.key === "ArrowUp") {
                        event.preventDefault();
                        setIndicePolicialConsultaAtivo((indice) => Math.max(indice - 1, 0));
                      } else if (event.key === "Enter" && policiaisConsultaFiltrados[indicePolicialConsultaAtivo]) {
                        event.preventDefault();
                        selecionarPolicialConsulta(policiaisConsultaFiltrados[indicePolicialConsultaAtivo]);
                      }
                    }}
                    placeholder="Buscar por nome de guerra, matrícula ou numeral"
                    className="block min-h-11 w-full rounded-xl border border-blue-200 bg-white py-2 pl-10 pr-3 text-sm font-normal text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
                  />
                </div>
                {listaPoliciaisConsultaAberta && !policialConsultaId && buscaPolicialConsulta.trim() && (
                  <div id="lista-policiais-banco-horas" role="listbox" aria-label="Policiais encontrados" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
                    {policiaisConsultaFiltrados.length ? policiaisConsultaFiltrados.map((policial, indice) => (
                      <button
                        id={`policial-banco-horas-opcao-${indice}`}
                        key={policial.id}
                        type="button"
                        role="option"
                        aria-selected={indice === indicePolicialConsultaAtivo}
                        onMouseDown={(event) => event.preventDefault()}
                        onMouseEnter={() => setIndicePolicialConsultaAtivo(indice)}
                        onClick={() => selecionarPolicialConsulta(policial)}
                        className={`block w-full border-b border-slate-100 px-3 py-2.5 text-left last:border-0 hover:bg-blue-50 focus:bg-blue-50 ${indice === indicePolicialConsultaAtivo ? "bg-blue-50" : ""}`}
                      >
                        <span className="block text-sm font-bold text-slate-900">{nomeExibicaoPolicial(policial)}</span>
                        <span className="mt-0.5 block text-xs font-normal text-slate-600">
                          {[
                            policial.matricula ? `Matrícula ${policial.matricula}` : null,
                            policial.numeral !== null && policial.numeral !== undefined && policial.numeral !== "" ? `Numeral ${policial.numeral}` : null,
                          ].filter(Boolean).join(" · ") || "Matrícula e numeral sem registro"}
                        </span>
                      </button>
                    )) : <p className="px-3 py-3 text-sm font-normal text-slate-500">Nenhum policial encontrado.</p>}
                  </div>
                )}
              </div>
              <button type="submit" disabled={!policialConsultaId || consultandoIndividual} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-2 text-sm font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">
                <Search aria-hidden="true" className="h-4 w-4" />{consultandoIndividual ? "Consultando..." : "Consultar"}
              </button>
            </form>
            {erroConsultaIndividual && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{erroConsultaIndividual}</p>}
            {consultandoIndividual && <p role="status" className="rounded-xl bg-blue-50 p-4 text-sm text-slate-700">Carregando o Banco de Horas individual...</p>}
            {consultaIndividual && !consultandoIndividual && (
              <>
                <div className="grid gap-3 border-b border-blue-100 pb-5 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1fr)]">
                  <div className="flex min-h-24 items-center gap-3 rounded-2xl border border-blue-100 bg-blue-50/60 p-4">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white text-blue-700"><Eye aria-hidden="true" className="h-6 w-6" /></div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Policial</p>
                      <p className="mt-1 truncate font-bold text-slate-900">{policialConsultado?.posto_graduacao ? policialConsultado.posto_graduacao + " " : ""}{policialConsultado?.nome_guerra || policialConsultado?.nome_completo || "Sem registro de identificação"}</p>
                      {policialConsultado?.matricula && <p className="mt-0.5 text-xs text-slate-600">Matrícula {policialConsultado.matricula}</p>}
                    </div>
                  </div>
                  <article className="flex min-h-24 items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                    <div><p className="text-sm font-bold text-slate-800">Saldo de horas</p><p className="mt-1 text-xs text-slate-600">Créditos e débitos registrados</p></div>
                    <strong className="text-2xl font-extrabold text-emerald-800">{consultaIndividual.saldo === null || consultaIndividual.saldo === undefined ? "Sem registro" : horasBR(consultaIndividual.saldo)}</strong>
                  </article>
                  <article className="flex min-h-24 items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4">
                    <div><p className="text-sm font-bold text-slate-800">Folgas disponíveis</p><p className="mt-1 text-xs text-slate-600">Concessões e utilizações registradas</p></div>
                    <strong className="text-2xl font-extrabold text-blue-800">{consultaIndividual.folgas_disponiveis === null || consultaIndividual.folgas_disponiveis === undefined ? "Sem registro" : Number(consultaIndividual.folgas_disponiveis)}</strong>
                  </article>
                </div>
                <section aria-labelledby="extrato-banco-horas-titulo" className="space-y-3">
                  <div>
                    <h3 id="extrato-banco-horas-titulo" className="text-base font-bold text-slate-900">Movimentações</h3>
                    <p className="mt-1 text-xs text-slate-600">Horas e folgas aparecem em colunas separadas. O extrato usa os registros retornados pela API do Banco de Horas.</p>
                  </div>
                  <div className="grid gap-3 rounded-xl bg-blue-50/60 p-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.2fr_auto] lg:items-end">
                    <label className="text-xs font-semibold text-slate-800">De
                      <input type="date" aria-label="Movimentações desde" value={movimentacaoDe} max={movimentacaoAte || undefined} onChange={(event) => { setMovimentacaoDe(event.target.value); setPaginaExtrato(1); }} className="mt-1 block min-h-10 w-full rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm text-slate-900" />
                    </label>
                    <label className="text-xs font-semibold text-slate-800">Até
                      <input type="date" aria-label="Movimentações até" value={movimentacaoAte} min={movimentacaoDe || undefined} onChange={(event) => { setMovimentacaoAte(event.target.value); setPaginaExtrato(1); }} className="mt-1 block min-h-10 w-full rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm text-slate-900" />
                    </label>
                    <label className="text-xs font-semibold text-slate-800">Tipo de movimentação
                      <select aria-label="Filtrar movimentações por tipo" value={filtroMovimentacao} onChange={(event) => { setFiltroMovimentacao(event.target.value); setPaginaExtrato(1); }} className="mt-1 block min-h-10 w-full rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm text-slate-900">
                        <option value="todas">Todas</option>
                        <option value="credito">Inclusão de horas</option>
                        <option value="debito">Débito de horas</option>
                        <option value="ajuste_zeragem">Ajuste de saldo</option>
                        <option value="concessao_folga">Concessão de folga</option>
                        <option value="utilizacao_folga">Utilização de folga</option>
                      </select>
                    </label>
                    <button type="button" onClick={limparFiltrosExtrato} className="min-h-10 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-blue-50">Limpar filtros</button>
                  </div>
                  {movimentacoesIndividuais.length === 0 ? (
                    <p className="rounded-xl border border-blue-100 bg-white p-4 text-sm text-slate-600">Nenhuma movimentação registrada para este policial.</p>
                  ) : extratoFiltrado.length === 0 ? (
                    <p className="rounded-xl border border-blue-100 bg-white p-4 text-sm text-slate-600">Nenhuma movimentação corresponde aos filtros.</p>
                  ) : (
                    <>
                      <div className="overflow-x-auto rounded-xl border border-blue-100">
                        <table className="w-full min-w-[900px] text-left text-xs">
                          <thead className="bg-blue-50 text-[11px] uppercase tracking-wide text-slate-700">
                            <tr><th scope="col" className="px-3 py-3">Data</th><th scope="col" className="px-3 py-3">Movimentação</th><th scope="col" className="px-3 py-3">Descrição</th><th scope="col" className="px-3 py-3 text-right">Horas</th><th scope="col" className="px-3 py-3 text-right">Folgas</th><th scope="col" className="px-3 py-3">Responsável</th><th scope="col" className="px-3 py-3">Detalhes</th>{(podeEditarMovimentacao || podeExcluirMovimentacao || podeEstornarMovimentacao) && <th scope="col" className="px-3 py-3 text-right">Ações</th>}</tr>
                          </thead>
                          <tbody className="divide-y divide-blue-100 bg-white">
                            {movimentosPagina.map((item) => {
                              const eMovimentoFolga = ["concessao_folga", "utilizacao_folga"].includes(item.tipo);
                              const temHoras = item.horas !== null && item.horas !== undefined && Number.isFinite(Number(item.horas));
                              const horas = Number(item.horas);
                              const horasExibidas = !temHoras ? "Sem registro" : item.tipo === "debito" ? "−" + horasBR(Math.abs(horas)) : item.tipo === "credito" ? "+" + horasBR(Math.abs(horas)) : horas < 0 ? "−" + horasBR(Math.abs(horas)) : horas > 0 ? "+" + horasBR(horas) : horasBR(0);
                              const temFolgas = item.quantidade_folgas !== null && item.quantidade_folgas !== undefined && Number.isFinite(Number(item.quantidade_folgas));
                              const quantidadeFolgas = Number(item.quantidade_folgas);
                              const folgasExibidas = !eMovimentoFolga ? "—" : !temFolgas ? "Sem registro" : item.tipo === "utilizacao_folga" ? "−" + Math.abs(quantidadeFolgas) : "+" + Math.abs(quantidadeFolgas);
                              const responsavel = policiaisPorId.get(item.registrado_por);
                              const nomeResponsavel = responsavel ? (responsavel.posto_graduacao ? responsavel.posto_graduacao + " " : "") + (responsavel.nome_guerra || responsavel.nome_completo || "Sem registro") : "Sem registro";
                              return (
                                <tr key={item.id} className="align-top text-slate-800 hover:bg-blue-50/40">
                                  <td className="whitespace-nowrap px-3 py-3">{item.created_at ? dataHoraBR(item.created_at) : dataBR(item.data_referencia || item.data_beneficio)}</td>
                                  <td className="px-3 py-3 font-semibold">{rotuloMovimentacao(item.tipo)}{item.estorno_concessao && <span className="ml-2 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">Estornada</span>}</td>
                                  <td className="max-w-xs px-3 py-3">{item.descricao || "Sem descrição registrada"}</td>
                                  <td className={'whitespace-nowrap px-3 py-3 text-right font-bold ' + (eMovimentoFolga ? 'text-slate-400' : 'text-emerald-800')}>{eMovimentoFolga ? "—" : horasExibidas}</td>
                                  <td className={'whitespace-nowrap px-3 py-3 text-right font-bold ' + (!eMovimentoFolga ? 'text-slate-400' : item.tipo === 'utilizacao_folga' ? 'text-rose-700' : 'text-emerald-800')}>{folgasExibidas}</td>
                                  <td className="px-3 py-3">{nomeResponsavel}</td>
                                  <td className="px-3 py-3">
                                    <details>
                                      <summary className="cursor-pointer font-semibold text-blue-700 hover:underline">Ver detalhes</summary>
                                      <dl className="mt-2 min-w-48 space-y-1 rounded-lg border border-blue-100 bg-white p-3 text-[11px]">
                                        <div><dt className="inline font-semibold text-slate-600">Data de referência: </dt><dd className="inline text-slate-800">{dataBR(item.data_referencia)}</dd></div>
                                        {item.data_beneficio && <div><dt className="inline font-semibold text-slate-600">Data do benefício: </dt><dd className="inline text-slate-800">{dataBR(item.data_beneficio)}</dd></div>}
                                        {item.turno && <div><dt className="inline font-semibold text-slate-600">Turno: </dt><dd className="inline text-slate-800">{textoTurnoDispensa(item.turno, item.turno_descricao)}</dd></div>}
                                        {item.solicitacao_id && <div className="text-slate-600">Movimentação vinculada a uma solicitação.</div>}
                                        {item.tipo === "utilizacao_folga" && item.folga_unidade && <div className="border-t border-slate-100 pt-2"><dt className="font-semibold text-slate-600">Folga individual consumida</dt><dd className="mt-1 text-slate-800">{item.folga_unidade.origem_descricao}<br />Concessão: {dataBR(item.folga_unidade.data_concessao)} · {item.folga_unidade.responsavel?.nome_guerra || "Responsável não registrado"}<br />Situação: {item.folga_unidade.situacao || "Não registrada"}</dd></div>}
                                        {item.tipo === "utilizacao_folga" && !item.folga_unidade && <div className="border-t border-slate-100 pt-2 text-slate-600">Origem individual não registrada neste movimento histórico.</div>}
                                        {item.tipo === "utilizacao_folga" && item.estorno && <div className="border-t border-slate-100 pt-2"><dt className="font-semibold text-emerald-700">Estorno autorizado</dt><dd className="mt-1 text-slate-800">{dataHoraBR(item.estorno.ocorrido_em)} · {item.estorno.responsavel?.nome_guerra || "Responsável não registrado"}<br />Justificativa: {item.estorno.justificativa}</dd></div>}
                                        {item.tipo === "concessao_folga" && item.estorno_concessao && <div className="border-t border-slate-100 pt-2"><dt className="font-semibold text-amber-800">Concessão estornada</dt><dd className="mt-1 text-slate-800">{dataHoraBR(item.estorno_concessao.ocorrido_em)} · {item.estorno_concessao.responsavel?.nome_guerra || "Responsável não registrado"}<br />Unidades revogadas: {item.estorno_concessao.quantidade_folgas}<br />Justificativa: {item.estorno_concessao.justificativa || "Sem justificativa informada"}</dd></div>}
                                      </dl>
                                    </details>
                                  </td>
                                  {(podeEditarMovimentacao || podeExcluirMovimentacao || podeEstornarMovimentacao) && (
                                    <td className="px-3 py-3 text-right">
                                      <div className="inline-flex items-center gap-2">
                                        {podeEditarMovimentacao && !item.estorno_concessao && ["credito", "debito", "concessao_folga"].includes(item.tipo) && (
                                          <button type="button" onClick={() => editarMovimentacao(item)} className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-blue-50" title="Editar movimentação">
                                            <Pencil aria-hidden="true" className="h-3.5 w-3.5" />Editar
                                          </button>
                                        )}
                                        {item.tipo === "utilizacao_folga" ? (
                                          !item.solicitacao_id && item.folga_unidade_id && (item.estorno ? (
                                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800">Estornado</span>
                                          ) : podeEstornarMovimentacao ? (
                                            <button type="button" onClick={() => estornarMovimentacao(item)} disabled={estornandoMovimentacao === item.id} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50" title="Estornar utilização de folga">
                                              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />{estornandoMovimentacao === item.id ? "Estornando..." : "Estornar"}
                                            </button>
                                          ) : null)
                                        ) : podeExcluirMovimentacao && !item.estorno_concessao && (
                                          <button type="button" onClick={() => excluirMovimentacao(item)} disabled={excluindoMovimentacao === item.id} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50" title="Excluir movimentação">
                                            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />{excluindoMovimentacao === item.id ? "Excluindo..." : "Excluir"}
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      <footer className="flex items-center justify-between gap-3 pt-1 text-sm text-slate-700">
                        <button type="button" disabled={paginaExtrato <= 1} onClick={() => setPaginaExtrato((pagina) => Math.max(1, pagina - 1))} className="min-h-9 rounded-lg border border-blue-200 bg-white px-3 py-1.5 font-semibold disabled:cursor-not-allowed disabled:opacity-50">Anterior</button>
                        <span>Página {paginaExtrato} de {paginasExtrato} · {extratoFiltrado.length} movimentação(ões)</span>
                        <button type="button" disabled={paginaExtrato >= paginasExtrato} onClick={() => setPaginaExtrato((pagina) => Math.min(paginasExtrato, pagina + 1))} className="min-h-9 rounded-lg border border-blue-200 bg-white px-3 py-1.5 font-semibold disabled:cursor-not-allowed disabled:opacity-50">Próxima</button>
                      </footer>
                    </>
                  )}
                </section>
              </>
            )}
          </section>
        </div>
      )}
      {abaAtual === "historico" && (
        <div id="painel-banco-horas-historico" role="tabpanel" aria-labelledby="aba-banco-horas-historico">
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-bold text-slate-900">Histórico de decisões</h2>
                <p className="mt-1 text-sm text-slate-500">Decisões e responsáveis conforme os registros disponíveis.</p>
              </div>
              <label className="text-xs font-semibold text-slate-600">
                Situação
                <select aria-label="Filtrar decisões por situação" value={filtroHistorico} onChange={(event) => setFiltroHistorico(event.target.value)} className="mt-1 block min-w-44 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
                  <option value="todas">Todas as decisões</option>
                  <option value="deferida">Deferidas</option>
                  <option value="indeferida">Indeferidas</option>
                  <option value="cancelada">Canceladas</option>
                </select>
              </label>
            </div>
            {carregando && !dadosCarregados ? (
              <div className="space-y-3 p-4" aria-busy="true"><SkeletonCard lines={2} /><SkeletonCard lines={2} /></div>
            ) : decisoes.length === 0 ? (
              <p className="p-5 text-sm text-slate-500">Nenhuma decisão encontrada.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {decisoes.map((solicitacao) => {
                  const solicitante = policiaisPorId.get(solicitacao.policial_id);
                  const analisador = policiaisPorId.get(solicitacao.analisada_por);
                  const expandido = historicoAdministrativoAberto === solicitacao.id;
                  return (
                    <article key={solicitacao.id} className="p-4 sm:p-5">
                      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-bold text-slate-900">{solicitante?.posto_graduacao ? `${solicitante.posto_graduacao} ` : ""}{solicitante?.nome_guerra || solicitante?.nome_completo || "Solicitante sem registro"}</h3>
                            <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${solicitacao.status === "deferida" ? "bg-emerald-100 text-emerald-800" : solicitacao.status === "cancelada" ? "bg-slate-100 text-slate-700" : "bg-rose-100 text-rose-800"}`}>{solicitacao.status === "deferida" ? "Deferida" : solicitacao.status === "cancelada" ? "Cancelada pelo solicitante" : "Indeferida"}</span>
                            <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800">{solicitacao.tipo === "dispensa" ? "Dispensa" : solicitacao.tipo === "inclusao_horas" ? "Inclusão de horas" : solicitacao.tipo === "folga" ? "Concessão de folgas" : "Outro tipo"}</span>
                          </div>
                          <p className="mt-1 text-sm text-slate-600">{solicitacao.status === "cancelada" ? "Cancelada em" : "Analisada em"} {solicitacao.status === "cancelada" ? (solicitacao.cancelada_em ? new Date(solicitacao.cancelada_em).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" }) : "Sem registro") : (solicitacao.analisada_em ? new Date(solicitacao.analisada_em).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" }) : "Sem registro")} · Responsável: {solicitacao.status === "cancelada" ? (policiaisPorId.get(solicitacao.cancelada_por)?.nome_guerra || "Solicitante sem registro") : (analisador ? `${analisador.posto_graduacao ? `${analisador.posto_graduacao} ` : ""}${analisador.nome_guerra || analisador.nome_completo || "Sem registro"}` : "Sem registro")}</p>
                          <p className="mt-1 line-clamp-2 text-sm text-slate-500">{solicitacao.parecer || "Sem registro de parecer."}</p>
                        </div>
                        <button type="button" aria-expanded={expandido} onClick={() => setHistoricoAdministrativoAberto(expandido ? "" : solicitacao.id)} className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                          <History aria-hidden="true" className="h-4 w-4" />{expandido ? "Fechar detalhes" : "Ver decisão completa"}
                        </button>
                      </div>
                      {expandido && <div className="mt-4"><HistoricoAdministrativoSolicitacao solicitacao={solicitacao} solicitante={solicitante} analisador={analisador} movimentacoes={movimentacoes} aoAtualizar={carregar} /></div>}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
      {editandoMovimentacao && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Editar movimentação
                </h3>
                <p className="text-xs text-slate-500">
                  Altere somente os dados do lançamento.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditandoMovimentacao(null)}
                disabled={salvandoEdicao}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                title="Fechar"
              >
                <XCircle className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={salvarEdicaoMovimentacao}
              className="mt-4 space-y-4"
            >
              {editandoMovimentacao.tipo === "concessao_folga" ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-slate-600">
                      Tipo
                    </span>
                    <input
                      type="text"
                      value="Concessão de folga"
                      disabled
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-slate-600">
                      Quantidade de folgas
                    </span>
                    <input
                      type="number"
                      min="1"
                      max="99"
                      step="1"
                      required
                      value={editandoMovimentacao.quantidade_folgas}
                      onChange={(e) =>
                        setEditandoMovimentacao((atual) => ({
                          ...atual,
                          quantidade_folgas: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                    />
                  </label>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-slate-600">
                      Tipo
                    </span>
                    <select
                      value={editandoMovimentacao.tipo}
                      onChange={(e) =>
                        setEditandoMovimentacao((atual) => ({
                          ...atual,
                          tipo: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                    >
                      <option value="credito">Crédito</option>
                      <option value="debito">Débito</option>
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-slate-600">
                      Horas
                    </span>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      value={editandoMovimentacao.horas}
                      onChange={(e) =>
                        setEditandoMovimentacao((atual) => ({
                          ...atual,
                          horas: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                    />
                  </label>
                </div>
              )}

              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-slate-600">
                  Descrição
                </span>
                <textarea
                  required
                  rows={3}
                  value={editandoMovimentacao.descricao}
                  onChange={(e) =>
                    setEditandoMovimentacao((atual) => ({
                      ...atual,
                      descricao: e.target.value,
                    }))
                  }
                  className="w-full resize-y rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-slate-600">
                  Justificativa da edição (opcional)
                </span>
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={editandoMovimentacao.justificativa_auditoria || ""}
                  onChange={(e) => setEditandoMovimentacao((atual) => ({
                    ...atual,
                    justificativa_auditoria: e.target.value,
                  }))}
                  className="w-full resize-y rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                />
              </label>

              <div
                className={
                  editandoMovimentacao.tipo === "concessao_folga"
                    ? "grid grid-cols-1 gap-4"
                    : "grid grid-cols-1 gap-4 sm:grid-cols-2"
                }
              >
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold text-slate-600">
                    Data de referência
                  </span>
                  <input
                    type="date"
                    value={editandoMovimentacao.data_referencia}
                    onChange={(e) =>
                      setEditandoMovimentacao((atual) => ({
                        ...atual,
                        data_referencia: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                  />
                </label>

                {editandoMovimentacao.tipo !== "concessao_folga" && (
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-slate-600">
                      Turno
                    </span>
                    <select
                      value={editandoMovimentacao.turno}
                      onChange={(e) =>
                        setEditandoMovimentacao((atual) => ({
                          ...atual,
                          turno: e.target.value,
                          turno_descricao:
                            e.target.value === "OUTRO"
                              ? atual.turno_descricao
                              : "",
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                    >
                      <option value="">Não informado</option>
                      <option value="A">A</option>
                      <option value="B">B</option>
                      <option value="OUTRO">Outros</option>
                    </select>
                  </label>
                )}
              </div>

              {editandoMovimentacao.tipo !== "concessao_folga" &&
                editandoMovimentacao.turno === "OUTRO" && (
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-slate-600">
                      Descrição do turno
                    </span>
                    <input
                      type="text"
                      required
                      value={editandoMovimentacao.turno_descricao}
                      onChange={(e) =>
                        setEditandoMovimentacao((atual) => ({
                          ...atual,
                          turno_descricao: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                    />
                  </label>
                )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditandoMovimentacao(null)}
                  disabled={salvandoEdicao}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvandoEdicao}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {salvandoEdicao ? "Salvando..." : "Salvar alterações"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
