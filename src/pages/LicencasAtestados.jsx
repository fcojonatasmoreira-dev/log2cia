import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Activity, AlertCircle, ArrowLeft, Ban, CalendarDays, Check, ChevronRight,
  CircleCheck, Clock3, Download, Eye, FileCheck2, FileText, HeartPulse, Pencil,
  Paperclip, Plus, RefreshCw, RotateCcw, Search, ShieldCheck, Stethoscope, Upload, UserRound, X,
} from "lucide-react";
import FilterPanel from "../components/ui/FilterPanel";
import { SkeletonCard, SkeletonPage, SkeletonTable } from "../components/ui/Skeleton";
import { filtrarPoliciaisPorBusca, ordenarPoliciaisHierarquicamente } from "../utils/hierarquiaPolicial.js";
import {
  agendarPericiaLicenca, concluirAcompanhamentoLicenca, confirmarEntregaFisica, criarRegistroLicenca, excluirRegistroLicenca,
  listarAfastamentosParaEscala, listarRegistrosLicencas, obterIndicadoresLicencas,
  obterRegistroLicenca, obterUrlAnexoLicenca, registrarEventoPericia, reservarAnexoLicenca,
  reservarLaudoPericiaLicenca, editarRegistroLicenca,
  reabrirAcompanhamentoLicenca,
} from "../services/licencasService";
import { getPoliciaisLicencas } from "../services/policiaisService";
import {
  calcularAfastamento, dataAtualAmericaFortaleza, LIMITE_ARQUIVO_LICENCA, MAX_ANEXOS_LICENCA, normalizarCrmUf,
  podeAcessarModuloLicencas, permissaoLicenca, situacaoTemporalAfastamento,
  SITUACOES_TEMPORAIS_AFASTAMENTO, validarComparecimento,
} from "../utils/licencasAtestados";
import { ROTULOS_FILTROS_INDICADORES_LICENCAS } from "../utils/licencasIndicadores";
import { formatarIdentificacaoPolicial } from "../utils/hierarquiaPolicial";
import { montarTimelineLicencas } from "../utils/licencasTimeline";
import {
  contarFiltrosAtivosLicencas, criarQueryFiltrosLicencas,
  obterAbaLicencas, obterFiltrosAplicadosLicencas, obterFiltrosLicencas,
} from "../utils/licencasFiltros.js";

const CAMPO = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100";
const CAMPO_FILTRO = `${CAMPO} min-h-11`;
function dataPt(valor) {
  if (!valor) return "—";
  const [ano, mes, dia] = String(valor).slice(0, 10).split("-");
  return ano && mes && dia ? `${dia}/${mes}/${ano}` : "—";
}

function dataHoraPt(valor) {
  if (!valor) return "—";
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? "—" : data.toLocaleString("pt-BR");
}

function hojeISO() {
  return dataAtualAmericaFortaleza();
}

function nomeCategoria(categoria) {
  return categoria === "LTS" ? "LTS · Licença para Tratamento de Saúde" : "Atestado";
}

function nomeEstadoAdministrativo(estado) {
  if (estado === "EM_ACOMPANHAMENTO") return "Em acompanhamento";
  if (estado === "CONCLUIDO") return "Concluído";
  if (estado === "CANCELADO") return "Cancelado";
  return estado || "Não informado";
}

function nomeSituacaoTemporal(registro) {
  const situacao = situacaoTemporalAfastamento(registro);
  if (situacao === SITUACOES_TEMPORAIS_AFASTAMENTO.semAfastamento) return "Sem afastamento integral";
  if (situacao === SITUACOES_TEMPORAIS_AFASTAMENTO.aindaNaoIniciado) return "Ainda não iniciado";
  if (situacao === SITUACOES_TEMPORAIS_AFASTAMENTO.emAndamento) return "Em andamento";
  if (situacao === SITUACOES_TEMPORAIS_AFASTAMENTO.periodoEncerrado) return "Período encerrado";
  return "Período indisponível";
}

function SituacoesRegistro({ registro, compacto = false }) {
  const comparecimento = registro.tipo_documental === "DECLARACAO_COMPARECIMENTO";
  const entrega = registro.entrega_fisica_status === "PENDENTE" ? "Pendente"
    : registro.entrega_fisica_status === "RECEBIDA" ? "Confirmada" : "Não informada";
  return <div className={`flex flex-wrap gap-1.5 ${compacto ? "max-w-72" : ""}`}>
    <span className="rounded-full bg-blue-100 px-2 py-1 text-[10px] font-bold text-blue-800">Administrativo · {nomeEstadoAdministrativo(registro.estado)}</span>
    <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${comparecimento ? "bg-indigo-100 text-indigo-900" : "bg-emerald-100 text-emerald-900"}`}>
      {comparecimento ? "Documento pontual · sem afastamento" : `Afastamento · ${nomeSituacaoTemporal(registro)}`}
    </span>
    <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${entrega === "Pendente" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700"}`}>Entrega física · {entrega}</span>
  </div>;
}

function identificar(policial, user) {
  return formatarIdentificacaoPolicial(policial || user);
}

function nomeExibicaoPolicial(policial) {
  return [policial?.posto_graduacao, policial?.nome_guerra || policial?.nome_completo || "Policial sem identificação"]
    .filter(Boolean).join(" ");
}

function CartaoIndicador({ titulo, valor, cor, icone: Icone, complemento }) {
  return (
    <article className={`theme-surface dashboard-metric--${cor} rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold leading-tight text-slate-600 sm:text-xs">{titulo}</p>
          <p className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">{valor ?? "—"}</p>
          {complemento && <p className="mt-1 text-[10px] text-slate-500">{complemento}</p>}
        </div>
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/70 text-blue-700 sm:h-10 sm:w-10"><Icone className="h-5 w-5" aria-hidden="true" /></span>
      </div>
    </article>
  );
}

function ResumoEscala({ afastamentos = [] }) {
  return (
    <section className="theme-surface rounded-2xl border border-blue-100 bg-white p-4 shadow-sm sm:p-6">
      <div className="flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700"><ShieldCheck className="h-6 w-6" /></span>
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">Resumo de afastamentos</h1>
          <p className="mt-1 text-sm text-slate-600">Consulta restrita aos dados administrativos necessários à escala.</p>
        </div>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <CartaoIndicador titulo="Afastamentos ativos" valor={afastamentos.length} cor="blue" icone={Activity} />
        <CartaoIndicador titulo="Retornos previstos" valor={afastamentos.filter((item) => item.retorno_previsto).length} cor="emerald" icone={CalendarDays} />
      </div>
      {afastamentos.length === 0 ? (
        <p className="mt-5 rounded-xl border border-dashed border-slate-300 p-5 text-center text-sm text-slate-500">Nenhum afastamento ativo no momento.</p>
      ) : (
        <ul className="mt-5 divide-y divide-slate-100 rounded-xl border border-slate-200">
          {afastamentos.map((item, index) => <li key={`${item.policial_id}-${item.data_inicio}-${index}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
            <span className="font-semibold text-slate-700">Afastamento ativo</span>
            <span className="text-slate-600">{dataPt(item.data_inicio)}–{dataPt(item.data_fim_efetiva || item.data_fim)}</span>
            <span className="text-slate-600">Retorno previsto: <strong className="text-slate-800">{dataPt(item.retorno_previsto)}</strong></span>
          </li>)}
        </ul>
      )}
    </section>
  );
}

export default function LicencasAtestados({ user }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const detalheId = params.get("id");
  const novoRegistro = params.get("novo") === "1";
  const modoEscala = String(user?.perfil_base || user?.role || "").toLowerCase() === "p1_escalante_servico_ordinario";
  const administrativo = user?.modo_acesso === "administrativo";
  const podeCriarDigital = permissaoLicenca(user, "criar_digital");
  const podeCriarPresencial = permissaoLicenca(user, "criar_presencial");
  const podeCriar = podeCriarDigital || podeCriarPresencial;

  const [registros, setRegistros] = useState([]);
  const [totalResultados, setTotalResultados] = useState(0);
  const [indicadores, setIndicadores] = useState(null);
  const [policiais, setPoliciais] = useState([]);
  const [detalhe, setDetalhe] = useState(null);
  const [afastamentos, setAfastamentos] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState(() => obterAbaLicencas(params));
  const [filtros, setFiltros] = useState(() => obterFiltrosLicencas(params));
  const [filtrosAplicados, setFiltrosAplicados] = useState(() => obterFiltrosAplicadosLicencas(params));
  const [listaPoliciaisFiltroAberta, setListaPoliciaisFiltroAberta] = useState(false);
  const [indicePolicialFiltroAtivo, setIndicePolicialFiltroAtivo] = useState(0);
  const [policialSelecionado, setPolicialSelecionado] = useState(administrativo ? "" : user?.id || "");
  const [buscaPolicialCadastro, setBuscaPolicialCadastro] = useState("");
  const [dados, setDados] = useState({ tipo_documental: "LICENCA_ATESTADO", data_emissao: hojeISO(), data_inicio: hojeISO(), dias_prescritos: "1", data_comparecimento: hojeISO(), horario_chegada: "", horario_saida: "", estabelecimento: "", profissional: "", registro_profissional: "", observacao_administrativa: "", cid: "", medico_nome: "", crm_uf: "" });
  const [formStep, setFormStep] = useState(1);
  const [arquivos, setArquivos] = useState([]);
  const [salvando, setSalvando] = useState(false);
  const [registroCriadoId, setRegistroCriadoId] = useState("");
  const [confirmandoEntrega, setConfirmandoEntrega] = useState(false);
  const [modalEstado, setModalEstado] = useState(null);
  const [dadosEstado, setDadosEstado] = useState({ observacao_administrativa: "", justificativa: "" });
  const [salvandoEstado, setSalvandoEstado] = useState(false);
  const [modalEdicao, setModalEdicao] = useState(false);
  const [dadosEdicao, setDadosEdicao] = useState(null);
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);
  const [anexandoLaudo, setAnexandoLaudo] = useState("");
  const [arquivoAbrindo, setArquivoAbrindo] = useState("");
  const [visualizacaoAnexo, setVisualizacaoAnexo] = useState(null);
  const visualizacaoSequencia = useRef(0);
  const [avisoOperacao, setAvisoOperacao] = useState("");
  const [modalPericia, setModalPericia] = useState(null);
  const [dadosAgendamento, setDadosAgendamento] = useState({ data_hora: "", local: "", observacoes: "" });
  const [dadosEventoPericia, setDadosEventoPericia] = useState({ motivo_informado: "", observacoes_administrativas: "" });
  const [salvandoPericia, setSalvandoPericia] = useState(false);

  const porId = useMemo(() => new Map(policiais.map((item) => [item.id, item])), [policiais]);
  const fecharVisualizacaoAnexo = useCallback(() => {
    visualizacaoSequencia.current += 1;
    setVisualizacaoAnexo(null);
  }, []);
  const policiaisFiltrados = useMemo(
    () => filtrarPoliciaisPorBusca(policiais, { busca: filtros.busca }).slice(0, 8),
    [filtros.busca, policiais],
  );
  const policiaisCadastroFiltrados = useMemo(() => {
    const encontrados = filtrarPoliciaisPorBusca(policiais, { busca: buscaPolicialCadastro });
    const selecionado = policiais.find((item) => String(item.id) === String(policialSelecionado));
    return ordenarPoliciaisHierarquicamente(selecionado && !encontrados.some((item) => item.id === selecionado.id) ? [...encontrados, selecionado] : encontrados);
  }, [policiais, buscaPolicialCadastro, policialSelecionado]);
  const valorBuscaPolicial = filtros.policial_id && !filtros.busca
    ? nomeExibicaoPolicial(porId.get(filtros.policial_id)) : filtros.busca;

  const voltarPainel = useCallback(() => {
    fecharVisualizacaoAnexo();
    setCarregando(true);
    setErro("");
    const query = criarQueryFiltrosLicencas(filtrosAplicados, aba);
    navigate(`/licencas-atestados${query.size ? `?${query}` : ""}`);
  }, [aba, filtrosAplicados, navigate, fecharVisualizacaoAnexo]);
  const abrirNovoRegistro = () => {
    setRegistroCriadoId("");
    setAvisoOperacao("");
    setDados({ tipo_documental: "LICENCA_ATESTADO", data_emissao: hojeISO(), data_inicio: hojeISO(), dias_prescritos: "1", data_comparecimento: hojeISO(), horario_chegada: "", horario_saida: "", estabelecimento: "", profissional: "", registro_profissional: "", observacao_administrativa: "", cid: "", medico_nome: "", crm_uf: "" });
    setArquivos([]);
    setFormStep(1);
    setPolicialSelecionado(administrativo ? "" : user?.id || "");
    navigate("/licencas-atestados?novo=1");
  };

  const carregarPainel = useCallback(async (aplicados = filtrosAplicados, abaAtual = aba) => {
    try {
      const consulta = {
        ...aplicados,
        pendente: abaAtual === "pendentes",
        estado: aplicados.estado || (abaAtual === "acompanhamento" ? "EM_ACOMPANHAMENTO" : abaAtual === "concluidos" ? "CONCLUIDO" : ""),
      };
      const [lista, resumo] = await Promise.all([listarRegistrosLicencas(consulta), obterIndicadoresLicencas()]);
      setRegistros(lista.registros || []);
      setTotalResultados(lista.total ?? (lista.registros || []).length);
      setIndicadores(resumo.indicadores || null);
    } catch (errorConsulta) {
      setErro(errorConsulta.message || "Não foi possível carregar os registros.");
    } finally { setCarregando(false); }
  }, [aba, filtrosAplicados]);

  useEffect(() => {
    if (!administrativo || modoEscala || !podeAcessarModuloLicencas(user)) return undefined;
    let ativo = true;
    getPoliciaisLicencas().then((lista) => { if (ativo) setPoliciais(lista); })
      .catch((errorConsulta) => { if (ativo) setErro(errorConsulta.message || "Não foi possível carregar o efetivo para os filtros."); });
    return () => { ativo = false; };
  }, [administrativo, modoEscala, user]);

  useEffect(() => {
    if (!detalheId) return undefined;
    let ativo = true;
    obterRegistroLicenca(detalheId).then((resultado) => { if (ativo) setDetalhe(resultado); })
      .catch((errorConsulta) => { if (ativo) setErro(errorConsulta.message || "Não foi possível carregar o registro."); })
      .finally(() => { if (ativo) setCarregando(false); });
    return () => { ativo = false; };
  }, [detalheId]);

  useEffect(() => {
    const fecharAoNavegar = () => fecharVisualizacaoAnexo();
    window.addEventListener("popstate", fecharAoNavegar);
    return () => window.removeEventListener("popstate", fecharAoNavegar);
  }, [fecharVisualizacaoAnexo]);

  useEffect(() => {
    if (detalheId) return undefined;
    let ativo = true;
    if (modoEscala) {
      listarAfastamentosParaEscala().then((resultado) => { if (ativo) setAfastamentos(resultado.afastamentos || []); })
        .catch((errorConsulta) => { if (ativo) setErro(errorConsulta.message || "Não foi possível carregar o resumo."); })
        .finally(() => { if (ativo) setCarregando(false); });
    } else if (!novoRegistro) {
      const consulta = {
        ...filtrosAplicados,
        pendente: aba === "pendentes",
        estado: filtrosAplicados.estado || (aba === "acompanhamento" ? "EM_ACOMPANHAMENTO" : aba === "concluidos" ? "CONCLUIDO" : ""),
      };
      Promise.all([listarRegistrosLicencas(consulta), obterIndicadoresLicencas()])
        .then(([lista, resumo]) => {
          if (!ativo) return;
          setRegistros(lista.registros || []);
          setTotalResultados(lista.total ?? (lista.registros || []).length);
          setIndicadores(resumo.indicadores || null);
        })
        .catch((errorConsulta) => { if (ativo) setErro(errorConsulta.message || "Não foi possível carregar os registros."); })
        .finally(() => { if (ativo) setCarregando(false); });
    }
    return () => { ativo = false; };
  }, [aba, detalheId, filtrosAplicados, modoEscala, novoRegistro]);

  const atualizarCampo = (campo) => (evento) => setDados((atual) => ({ ...atual, [campo]: evento.target.value }));
  const calculo = useMemo(() => {
    if (dados.tipo_documental === "DECLARACAO_COMPARECIMENTO") return null;
    try { return calcularAfastamento(dados.data_inicio, Number(dados.dias_prescritos)); }
    catch { return null; }
  }, [dados.tipo_documental, dados.data_inicio, dados.dias_prescritos]);

  const comparecimento = useMemo(() => {
    if (dados.tipo_documental !== "DECLARACAO_COMPARECIMENTO") return null;
    try { return validarComparecimento({ data: dados.data_comparecimento, chegada: dados.horario_chegada, saida: dados.horario_saida, estabelecimento: dados.estabelecimento, profissional: dados.profissional, registroProfissional: dados.registro_profissional, observacao: dados.observacao_administrativa }); }
    catch { return null; }
  }, [dados.tipo_documental, dados.data_comparecimento, dados.horario_chegada, dados.horario_saida, dados.estabelecimento, dados.profissional, dados.registro_profissional, dados.observacao_administrativa]);

  const aplicarFiltros = (evento) => {
    evento.preventDefault();
    setCarregando(true);
    setErro("");
    const estadosDasAbas = { acompanhamento: "EM_ACOMPANHAMENTO", concluidos: "CONCLUIDO" };
    const estadoDaAba = estadosDasAbas[aba];
    const abaFinal = estadoDaAba && filtros.estado && filtros.estado !== estadoDaAba ? "todos" : aba;
    const novos = {
      ...filtrosAplicados,
      policial_id: filtros.policial_id,
      categoria: filtros.categoria,
      tipo_documental: filtros.tipo_documental,
      estado: filtros.estado || (abaFinal === aba ? estadoDaAba || "" : ""),
      situacao_temporal: filtros.situacao_temporal,
      periodo_inicio: filtros.periodo_inicio,
      periodo_fim: filtros.periodo_fim,
    };
    setAba(abaFinal);
    setFiltrosAplicados(novos);
    const query = criarQueryFiltrosLicencas(novos, abaFinal);
    navigate(`/licencas-atestados${query.size ? `?${query}` : ""}`);
  };

  const limparFiltros = () => {
    setCarregando(true);
    setErro("");
    const limpos = { busca: "", policial_id: "", categoria: "", tipo_documental: "", estado: "", situacao_temporal: "", periodo_inicio: "", periodo_fim: "" };
    setAba("todos");
    setFiltros(limpos);
    const aplicados = { indicador: "", policial_id: "", categoria: "", tipo_documental: "", estado: "", situacao_temporal: "", periodo_inicio: "", periodo_fim: "" };
    setFiltrosAplicados(aplicados);
    const query = criarQueryFiltrosLicencas(aplicados, "todos");
    navigate(`/licencas-atestados${query.size ? `?${query}` : ""}`);
  };

  const removerFiltroIndicador = () => {
    const aplicados = { ...filtrosAplicados, indicador: "" };
    setFiltrosAplicados(aplicados);
    setCarregando(true);
    setErro("");
    const query = criarQueryFiltrosLicencas(aplicados, aba);
    navigate(`/licencas-atestados${query.size ? `?${query}` : ""}`);
  };

  const abrirDetalhe = (id) => {
    fecharVisualizacaoAnexo();
    const query = criarQueryFiltrosLicencas(filtrosAplicados, aba);
    query.set("id", id);
    navigate(`/licencas-atestados?${query}`);
  };

  const mudarAba = (proxima) => {
    if (proxima === aba) return;
    setCarregando(true);
    setErro("");
    setAba(proxima);
    const estadoAtualDerivadoDaAba = aba === "acompanhamento" || aba === "concluidos";
    const estadoPorAba = { acompanhamento: "EM_ACOMPANHAMENTO", concluidos: "CONCLUIDO" };
    const estado = estadoPorAba[proxima] || (estadoAtualDerivadoDaAba ? "" : filtrosAplicados.estado);
    setFiltros((atual) => ({ ...atual, estado }));
    const aplicados = { ...filtrosAplicados, estado };
    setFiltrosAplicados(aplicados);
    const query = criarQueryFiltrosLicencas(aplicados, proxima);
    navigate(`/licencas-atestados${query.size ? `?${query}` : ""}`);
  };

  const escolherArquivos = (lista) => {
    const selecionados = Array.from(lista || []);
    const todos = [...arquivos, ...selecionados];
    if (todos.length > MAX_ANEXOS_LICENCA) return setAvisoOperacao("O limite é de três documentos por registro.");
    const permitidos = { "application/pdf": ["pdf"], "image/jpeg": ["jpg", "jpeg"], "image/png": ["png"] };
    const invalidos = selecionados.find((arquivo) => arquivo.size < 1 || arquivo.size > LIMITE_ARQUIVO_LICENCA
      || !permitidos[arquivo.type]?.includes(arquivo.name.split(".").pop()?.toLowerCase()));
    if (invalidos) return setAvisoOperacao("Anexe PDF, JPEG ou PNG com até 5 MiB cada. A assinatura será conferida pelo servidor.");
    setAvisoOperacao("");
    setArquivos(todos);
  };

  const salvarRegistro = async (evento) => {
    evento.preventDefault();
    if (formStep < 3) {
      setFormStep((atual) => atual + 1);
      return;
    }
    setAvisoOperacao("");
    const policialId = administrativo ? policialSelecionado : user.id;
    if (!policialId) return setAvisoOperacao("Selecione o policial titular do registro.");
    if (arquivos.length > MAX_ANEXOS_LICENCA) return setAvisoOperacao("O limite é de três documentos por registro.");
    setSalvando(true);
    let idCriado = "";
    try {
      const resposta = await criarRegistroLicenca({
        policial_id: policialId,
        origem: administrativo ? "PRESENCIAL_P1" : "DIGITAL_POLICIAL",
        tipo_documental: dados.tipo_documental,
        ...(dados.tipo_documental === "DECLARACAO_COMPARECIMENTO" ? comparecimento : {
          data_emissao: dados.data_emissao,
          data_inicio: dados.data_inicio,
          dias_prescritos: Number(dados.dias_prescritos),
          cid: dados.cid.trim() || null,
          medico_nome: dados.medico_nome.trim(),
          crm_uf: normalizarCrmUf(dados.crm_uf),
        }),
      });
      idCriado = resposta.resultado?.id || "";
      if (!idCriado) throw new Error("O registro foi processado, mas o protocolo não foi retornado.");
      setRegistroCriadoId(idCriado);
    } catch (errorSalvar) {
      setAvisoOperacao(errorSalvar.message || "Não foi possível criar o registro.");
      setSalvando(false);
      return;
    }
    const falhas = [];
    for (const arquivo of arquivos) {
      try { await reservarAnexoLicenca(idCriado, arquivo); }
      catch { falhas.push(arquivo.name); }
    }
    setSalvando(false);
    if (falhas.length) {
      setAvisoOperacao(`Registro criado. Não foi possível validar ${falhas.length} anexo(s); consulte o protocolo e procure o P1 para regularização.`);
      return;
    }
    navigate(`/licencas-atestados?id=${encodeURIComponent(idCriado)}`);
  };

  const confirmarRecebimento = async () => {
    if (!detalhe?.registro || !permissaoLicenca(user, "receber", detalhe.registro)) return;
    setConfirmandoEntrega(true);
    setErro("");
    try {
      await confirmarEntregaFisica(detalhe.registro.id);
      const [registroAtualizado] = await Promise.all([
        obterRegistroLicenca(detalhe.registro.id),
        carregarPainel(),
      ]);
      setDetalhe(registroAtualizado);
    } catch (errorConfirmar) { setErro(errorConfirmar.message || "Não foi possível registrar o recebimento."); }
    finally { setConfirmandoEntrega(false); }
  };

  const abrirTransicaoAcompanhamento = (acao) => {
    const registro = detalhe?.registro;
    if (!registro || !permissaoLicenca(user, acao, registro) || salvandoEstado) return;
    setErro("");
    setDadosEstado({ observacao_administrativa: "", justificativa: "" });
    setModalEstado(acao);
  };

  const salvarTransicaoAcompanhamento = async (evento) => {
    evento.preventDefault();
    const registro = detalhe?.registro;
    const acao = modalEstado;
    if (!registro || !["concluir_acompanhamento", "reabrir_acompanhamento"].includes(acao)
      || !permissaoLicenca(user, acao, registro) || salvandoEstado) return;
    setSalvandoEstado(true);
    setErro("");
    try {
      if (acao === "concluir_acompanhamento") {
        await concluirAcompanhamentoLicenca(registro.id, dadosEstado.observacao_administrativa);
        setAvisoOperacao("Acompanhamento concluído. As datas e a entrega física foram preservadas.");
      } else {
        await reabrirAcompanhamentoLicenca(registro.id, dadosEstado.justificativa);
        setAvisoOperacao("Acompanhamento reaberto. O histórico anterior foi preservado.");
      }
      setDetalhe(await obterRegistroLicenca(registro.id));
      setModalEstado(null);
    } catch (errorTransicao) {
      setErro(errorTransicao.message || "Não foi possível alterar o acompanhamento.");
      try { setDetalhe(await obterRegistroLicenca(registro.id)); } catch { /* mantém o erro original visível */ }
    } finally {
      setSalvandoEstado(false);
    }
  };

  const solicitarExclusao = async (registro) => {
    if (!registro || !permissaoLicenca(user, "excluir", registro) || salvando) return;
    if (!window.confirm("A exclusão será lógica: o registro deixa as consultas ativas, mas anexos e histórico serão preservados. Continuar?")) return;
    const justificativa = window.prompt("Justificativa administrativa obrigatória (10 a 500 caracteres):")?.trim();
    if (!justificativa) return;
    setSalvando(true);
    setErro("");
    try {
      await excluirRegistroLicenca(registro.id, justificativa);
      voltarPainel();
    } catch (erroExclusao) {
      setErro(erroExclusao.message || "Não foi possível excluir o registro.");
    } finally { setSalvando(false); }
  };

  const abrirEdicaoRegistro = () => {
    const registro = detalhe?.registro;
    if (!registro || registro.estado !== "EM_ACOMPANHAMENTO" || !permissaoLicenca(user, "editar_registro", registro)) return;
    const periodos = [...(detalhe.periodos || [])].sort((a, b) => new Date(a.criado_em) - new Date(b.criado_em));
    const periodoEfetivo = periodos.at(-1);
    setDadosEdicao(registro.tipo_documental === "DECLARACAO_COMPARECIMENTO" ? {
      data_comparecimento: registro.data_comparecimento || "",
      horario_chegada: registro.horario_chegada || "",
      horario_saida: registro.horario_saida || "",
      estabelecimento: detalhe.dados_restritos?.estabelecimento || "",
      profissional: detalhe.dados_restritos?.profissional || "",
      registro_profissional: detalhe.dados_restritos?.registro_profissional || "",
      observacao_administrativa: detalhe.dados_restritos?.observacao_administrativa || "",
    } : {
      data_emissao: registro.data_emissao || "",
      data_inicio: periodoEfetivo?.data_inicio || registro.data_inicio || "",
      data_fim: periodoEfetivo?.data_fim || registro.data_fim_efetiva || registro.data_fim || "",
      retorno_previsto: periodoEfetivo?.retorno_previsto || registro.retorno_previsto_efetivo || registro.retorno_previsto || "",
      crm_uf: detalhe.dados_restritos?.crm_uf || "",
      observacao_administrativa: detalhe.dados_restritos?.observacao_administrativa || "",
    });
    setErro("");
    setModalEdicao(true);
  };

  const salvarEdicaoRegistro = async (evento) => {
    evento.preventDefault();
    const registro = detalhe?.registro;
    if (!registro || !dadosEdicao || !permissaoLicenca(user, "editar_registro", registro) || salvandoEdicao) return;
    let campos = { ...dadosEdicao };
    try {
      if (registro.tipo_documental === "LICENCA_ATESTADO") {
        campos.crm_uf = normalizarCrmUf(campos.crm_uf);
        const inicio = new Date(`${campos.data_inicio}T00:00:00.000Z`);
        const fim = new Date(`${campos.data_fim}T00:00:00.000Z`);
        const dias = Math.round((fim - inicio) / 86400000) + 1;
        const calculado = calcularAfastamento(campos.data_inicio, dias);
        campos = { ...campos, data_fim: calculado.data_fim, retorno_previsto: calculado.retorno_previsto };
      } else {
        campos = validarComparecimento({
          data: campos.data_comparecimento,
          chegada: campos.horario_chegada,
          saida: campos.horario_saida,
          estabelecimento: campos.estabelecimento,
          profissional: campos.profissional,
          registroProfissional: campos.registro_profissional,
          observacao: campos.observacao_administrativa,
        });
      }
    } catch (erroValidacao) {
      setErro(erroValidacao.message || "Confira os campos informados.");
      return;
    }
    setSalvandoEdicao(true);
    setErro("");
    try {
      await editarRegistroLicenca(registro.id, campos);
      setDetalhe(await obterRegistroLicenca(registro.id));
      setModalEdicao(false);
      setAvisoOperacao("Correção administrativa registrada com responsável, horário e diferenças no histórico.");
    } catch (errorEditar) {
      setErro(errorEditar.message || "Não foi possível corrigir o registro.");
    } finally {
      setSalvandoEdicao(false);
    }
  };

  const abrirAgendamentoPericia = (anterior = null) => {
    setErro("");
    setDadosAgendamento({
      data_hora: "",
      local: anterior?.local || "",
      observacoes: "",
    });
    setModalPericia({ tipo: "agendar", anterior });
  };

  const salvarAgendamentoPericia = async (evento) => {
    evento.preventDefault();
    const registro = detalhe?.registro;
    if (!registro || registro.estado === "CONCLUIDO" || registro.categoria !== "LTS" || !permissaoLicenca(user, "pericia", registro)) return;
    setSalvandoPericia(true);
    setErro("");
    try {
      await agendarPericiaLicenca(registro.id, {
        data_hora: new Date(dadosAgendamento.data_hora).toISOString(),
        local: dadosAgendamento.local.trim(),
        observacoes: dadosAgendamento.observacoes.trim(),
        substitui_pericia_id: modalPericia.anterior?.id,
      });
      setDetalhe(await obterRegistroLicenca(registro.id));
      setModalPericia(null);
      setAvisoOperacao("Agendamento registrado no histórico. Nenhuma notificação foi enviada.");
    } catch (errorAgendar) {
      setErro(errorAgendar.message || "Não foi possível agendar a perícia.");
    } finally {
      setSalvandoPericia(false);
    }
  };

  const salvarEventoPericia = async (evento) => {
    evento.preventDefault();
    const registro = detalhe?.registro;
    if (!registro || registro.estado === "CONCLUIDO" || !permissaoLicenca(user, "pericia", registro) || !modalPericia?.pericia) return;
    setSalvandoPericia(true);
    setErro("");
    try {
      await registrarEventoPericia(registro.id, modalPericia.pericia.id, modalPericia.estado, dadosEventoPericia);
      setDetalhe(await obterRegistroLicenca(registro.id));
      setModalPericia(null);
      setDadosEventoPericia({ motivo_informado: "", observacoes_administrativas: "" });
      setAvisoOperacao("Situação da perícia registrada no histórico.");
    } catch (errorEvento) {
      setErro(errorEvento.message || "Não foi possível atualizar a perícia.");
    } finally {
      setSalvandoPericia(false);
    }
  };

  const anexarAoRegistro = async (lista) => {
    if (!detalhe?.registro || detalhe.registro.estado === "CONCLUIDO" || !permissaoLicenca(user, "anexar", detalhe.registro)) return;
    const novos = Array.from(lista || []);
    const documentosExistentes = (detalhe.anexos || []).filter((anexo) => anexo.tipo_anexo !== "LAUDO_PERICIA").length;
    if (novos.length + documentosExistentes > MAX_ANEXOS_LICENCA) return setErro("O limite de três documentos do registro foi atingido.");
    const permitidos = { "application/pdf": ["pdf"], "image/jpeg": ["jpg", "jpeg"], "image/png": ["png"] };
    if (novos.some((arquivo) => arquivo.size < 1 || arquivo.size > LIMITE_ARQUIVO_LICENCA
      || !permitidos[arquivo.type]?.includes(arquivo.name.split(".").pop()?.toLowerCase()))) {
      return setErro("Anexe PDF, JPEG ou PNG com até 5 MiB cada.");
    }
    setSalvando(true);
    setErro("");
    try {
      for (const arquivo of novos) await reservarAnexoLicenca(detalhe.registro.id, arquivo);
      setDetalhe(await obterRegistroLicenca(detalhe.registro.id));
    } catch (errorAnexo) { setErro(errorAnexo.message || "Não foi possível anexar o documento."); }
    finally { setSalvando(false); }
  };

  const anexarLaudo = async (pericia, lista) => {
    const registro = detalhe?.registro;
    if (!registro || registro.estado === "CONCLUIDO" || registro.categoria !== "LTS"
      || !permissaoLicenca(user, "anexar_laudo", registro)) return;
    const novos = Array.from(lista || []);
    const permitidos = { "application/pdf": ["pdf"], "image/jpeg": ["jpg", "jpeg"], "image/png": ["png"] };
    if (novos.some((arquivo) => arquivo.size < 1 || arquivo.size > LIMITE_ARQUIVO_LICENCA
      || !permitidos[arquivo.type]?.includes(arquivo.name.split(".").pop()?.toLowerCase()))) {
      setErro("O laudo deve ser PDF, JPEG ou PNG, com até 5 MiB.");
      return;
    }
    if (!novos.length) return;
    setAnexandoLaudo(pericia.id);
    setErro("");
    try {
      for (const arquivo of novos) await reservarLaudoPericiaLicenca(registro.id, pericia.id, arquivo);
      setDetalhe(await obterRegistroLicenca(registro.id));
    } catch (errorLaudo) {
      setErro(errorLaudo.message || "Não foi possível anexar o laudo da perícia.");
    } finally {
      setAnexandoLaudo("");
    }
  };

  const visualizarAnexo = async (anexo) => {
    const sequencia = ++visualizacaoSequencia.current;
    setVisualizacaoAnexo({ anexo, url: "", carregando: true, erro: "" });
    try {
      const resultado = await obterUrlAnexoLicenca(anexo.id, { visualizar: true });
      if (visualizacaoSequencia.current === sequencia) {
        setVisualizacaoAnexo({ anexo, url: resultado.url, carregando: true, erro: "" });
      }
    } catch (errorVisualizacao) {
      if (visualizacaoSequencia.current === sequencia) {
        setVisualizacaoAnexo({ anexo, url: "", carregando: false, erro: errorVisualizacao.message || "Não foi possível visualizar o documento." });
      }
    }
  };

  const baixarAnexo = async (anexo) => {
    setArquivoAbrindo(anexo.id);
    setErro("");
    try {
      const resultado = await obterUrlAnexoLicenca(anexo.id);
      const link = document.createElement("a");
      link.href = resultado.url;
      link.rel = "noopener";
      document.body.append(link);
      link.click();
      link.remove();
    } catch (errorDownload) {
      setErro(errorDownload.message || "Não foi possível baixar o documento.");
    } finally {
      setArquivoAbrindo("");
    }
  };

  const classePainel = "theme-surface rounded-2xl border border-blue-100 bg-white p-4 shadow-[0_8px_22px_#163b7210] sm:p-5";
  const classeBotaoPrimario = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-wait disabled:opacity-60";
  const classeBotaoSecundario = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60";

  if (!podeAcessarModuloLicencas(user)) return <div className={classePainel} role="alert">Seu perfil não tem acesso a este módulo.</div>;
  if ((detalheId && !erro && detalhe?.registro?.id !== detalheId) || (carregando && (modoEscala || (!novoRegistro && !registros.length)))) {
    return <SkeletonPage className="space-y-4" label="Carregando Licenças e Atestados"><div className="grid gap-3 sm:grid-cols-3">{Array.from({ length: 3 }, (_, i) => <SkeletonCard key={i} lines={2} />)}</div><div className={classePainel}><SkeletonTable rows={5} columns={5} /></div></SkeletonPage>;
  }

  if (erro && !detalheId && !modoEscala && !novoRegistro && registros.length === 0) return <section className={`${classePainel} text-center`} role="alert"><AlertCircle className="mx-auto h-8 w-8 text-rose-600" /><p className="mt-2 text-sm text-rose-700">{erro}</p><button type="button" className={`${classeBotaoSecundario} mt-4`} onClick={() => { setCarregando(true); setErro(""); void carregarPainel(); }}>Tentar novamente</button></section>;
  if (modoEscala) return <>{erro && <p className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{erro}</p>}<ResumoEscala afastamentos={afastamentos} /></>;

  if (novoRegistro) {
    const policial = policialSelecionadoParaForm(policialSelecionado, policiais, user, administrativo);
    return (
      <section className={`${classePainel} mx-auto max-w-4xl`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-3"><button type="button" aria-label="Voltar" className="grid h-10 w-10 place-items-center rounded-full border border-slate-200 text-slate-700 hover:bg-slate-50" onClick={voltarPainel}><ArrowLeft className="h-5 w-5" /></button><div><h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">Novo Registro de Atestado / Licença</h1><p className="mt-1 text-xs text-slate-500">Etapa {formStep} de 3</p></div></div>
          <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700">{administrativo ? "Cadastro presencial · P1" : "Envio digital · Policial"}</span>
        </div>
        {avisoOperacao && <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status">{avisoOperacao}{registroCriadoId && <button type="button" className="ml-2 font-bold underline" onClick={() => navigate(`/licencas-atestados?id=${encodeURIComponent(registroCriadoId)}`)}>Abrir protocolo</button>}</p>}
        <ol aria-label="Etapas do registro" className="mb-4 grid grid-cols-3 gap-2">
          {["Dados do Registro", "Documento", "Confirmação"].map((titulo, index) => <li key={titulo} aria-current={formStep === index + 1 ? "step" : undefined} className={`flex min-h-11 items-center gap-2 rounded-lg border px-2 text-[10px] font-bold sm:justify-center sm:text-xs ${formStep === index + 1 ? "border-blue-500 bg-blue-50 text-blue-800" : formStep > index + 1 ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-slate-200 text-slate-500"}`}><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-current">{formStep > index + 1 ? <Check className="h-3.5 w-3.5" /> : index + 1}</span><span>{titulo}</span></li>)}
        </ol>
        <form className="space-y-4" onSubmit={salvarRegistro}>
          {formStep === 1 && <>
          <section className="rounded-xl border border-blue-100 bg-slate-50/50 p-4">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900"><UserRound className="h-4 w-4 text-blue-700" />Identificação</h2>
            {administrativo ? <label className="grid gap-1.5 text-xs font-semibold text-slate-700" htmlFor="licenca-policial">Policial titular <span className="text-rose-600">*</span>
              <input type="search" aria-label="Pesquisar policial titular por matrícula, nome ou numeral" value={buscaPolicialCadastro} onChange={(evento) => setBuscaPolicialCadastro(evento.target.value)} placeholder="Matrícula, nome de guerra ou numeral" className={CAMPO} />
              <select id="licenca-policial" required className={CAMPO} value={policialSelecionado} onChange={(evento) => setPolicialSelecionado(evento.target.value)}>
                <option value="">Selecione o policial</option>
                {policiaisCadastroFiltrados.map((item) => <option key={item.id} value={item.id}>{formatarIdentificacaoPolicial(item)}{item.matricula ? ` · Matrícula ${item.matricula}` : ""}</option>)}
              </select>
              {policial && <span className="mt-1 text-[11px] text-slate-500">{policial.matricula ? `Matrícula ${policial.matricula}` : "Matrícula não informada"}</span>}
            </label> : <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-blue-50 text-blue-700"><UserRound className="h-5 w-5" /></span><div><p className="text-sm font-bold text-slate-900">{identificar(user, user)}</p><p className="text-xs text-slate-500">Matrícula {user?.matricula || "não informada"} · identificação vinculada à sessão</p></div></div>}
          </section>
          <section className="rounded-xl border border-blue-100 p-4">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900"><FileText className="h-4 w-4 text-blue-700" />Tipo documental</h2>
            <label className="grid max-w-lg gap-1.5 text-xs font-semibold text-slate-700">Documento<select className={CAMPO} value={dados.tipo_documental} onChange={(evento) => setDados((atual) => ({ ...atual, tipo_documental: evento.target.value }))}><option value="LICENCA_ATESTADO">Atestado / Licença para tratamento de saúde</option><option value="DECLARACAO_COMPARECIMENTO">Declaração de Comparecimento</option></select></label>
            {dados.tipo_documental === "DECLARACAO_COMPARECIMENTO" ? <>
              <p className="mt-3 rounded-lg border border-blue-100 bg-blue-50 p-3 text-xs text-blue-900">Este documento registra comparecimento e não cria afastamento integral, alteração de escala ou lançamento no Banco de Horas.</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Data do comparecimento *<input className={CAMPO} required type="date" value={dados.data_comparecimento} onChange={atualizarCampo("data_comparecimento")} /></label>
                <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Horário de chegada<input className={CAMPO} type="time" value={dados.horario_chegada} onChange={atualizarCampo("horario_chegada")} /></label>
                <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Horário de saída<input className={CAMPO} type="time" value={dados.horario_saida} onChange={atualizarCampo("horario_saida")} /></label>
                <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Estabelecimento de saúde<input className={CAMPO} maxLength={180} value={dados.estabelecimento} onChange={atualizarCampo("estabelecimento")} /></label>
                <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Profissional responsável<input className={CAMPO} maxLength={180} value={dados.profissional} onChange={atualizarCampo("profissional")} /></label>
                <label className="grid gap-1.5 text-xs font-semibold text-slate-700">CRM/UF ou registro profissional<input className={CAMPO} maxLength={24} value={dados.registro_profissional} onChange={atualizarCampo("registro_profissional")} /></label>
              </div>
              <label className="mt-3 grid gap-1.5 text-xs font-semibold text-slate-700">Observação administrativa opcional<textarea className={`${CAMPO} min-h-20 resize-y`} maxLength={1000} value={dados.observacao_administrativa} onChange={atualizarCampo("observacao_administrativa")} /><span className="font-normal text-slate-500">Não informe CID nem diagnóstico.</span></label>
              {!dados.horario_chegada && !dados.horario_saida && <p className="mt-2 text-xs text-rose-700" role="alert">Informe ao menos o horário de chegada ou de saída.</p>}
              {dados.horario_chegada && dados.horario_saida && dados.horario_saida <= dados.horario_chegada && <p className="mt-2 text-xs text-rose-700" role="alert">O horário de saída deve ser posterior ao horário de chegada.</p>}
            </> : <>
            <h3 className="mb-3 mt-4 flex items-center gap-2 text-sm font-extrabold text-slate-900"><Stethoscope className="h-4 w-4 text-blue-700" />Dados do Atestado / Licença</h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Data de emissão <span className="text-rose-600">*</span><input className={CAMPO} required type="date" value={dados.data_emissao} onChange={atualizarCampo("data_emissao")} /></label>
              <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Início do afastamento <span className="text-rose-600">*</span><input className={CAMPO} required type="date" value={dados.data_inicio} onChange={atualizarCampo("data_inicio")} /></label>
              <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Dias prescritos <span className="text-rose-600">*</span><input className={CAMPO} required type="number" min="1" max="365" step="1" value={dados.dias_prescritos} onChange={atualizarCampo("dias_prescritos")} /></label>
              <label className="grid gap-1.5 text-xs font-semibold text-slate-700">CID <span className="font-normal text-slate-500">(opcional)</span><input className={CAMPO} maxLength={32} value={dados.cid} onChange={atualizarCampo("cid")} autoComplete="off" /></label>
              <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Nome do médico <span className="text-rose-600">*</span><input className={CAMPO} required maxLength={180} value={dados.medico_nome} onChange={atualizarCampo("medico_nome")} autoComplete="off" /></label>
              <label className="grid gap-1.5 text-xs font-semibold text-slate-700">CRM/UF <span className="text-rose-600">*</span><input className={CAMPO} required maxLength={16} placeholder="12345/CE" value={dados.crm_uf} onChange={atualizarCampo("crm_uf")} autoComplete="off" /></label>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
              <span className="flex items-center gap-2 font-bold text-amber-900"><Stethoscope className="h-4 w-4" />Categoria automática: {calculo ? nomeCategoria(calculo.categoria) : "—"}</span>
              {calculo?.categoria === "LTS" && <span className="text-xs text-amber-900">Acima de três dias exige perícia.</span>}
            </div>
            <div className="mt-3 grid gap-2 rounded-lg border border-blue-100 bg-blue-50/70 p-3 sm:grid-cols-3">
              <div><p className="text-[11px] text-slate-600">Último dia do afastamento</p><p className="font-extrabold text-slate-900">{dataPt(calculo?.data_fim)}</p></div>
              <div><p className="text-[11px] text-slate-600">Previsão de retorno</p><p className="font-extrabold text-slate-900">{dataPt(calculo?.retorno_previsto)}</p></div>
              <div><p className="text-[11px] text-slate-600">Total de dias</p><p className="font-extrabold text-slate-900">{calculo ? `${calculo.dias_prescritos} dias` : "—"}</p></div>
            </div>
            </>}
          </section>
          </>}
          {formStep === 2 && <section className="rounded-xl border border-blue-100 p-4">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-extrabold text-slate-900"><Paperclip className="h-4 w-4 text-blue-700" />Documento anexado</h2>
            <p className="mb-3 text-xs text-slate-600">PDF, JPEG ou PNG · até 5 MiB por arquivo · no máximo três arquivos. A assinatura é validada pelo servidor.</p>
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Upload className="h-4 w-4" />Selecionar documentos<input className="sr-only" type="file" accept="application/pdf,image/jpeg,image/png" multiple onChange={(evento) => { escolherArquivos(evento.target.files); evento.target.value = ""; }} /></label>
            {arquivos.length > 0 && <ul className="mt-3 space-y-1">{arquivos.map((arquivo, index) => <li key={`${arquivo.name}-${index}`} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"><span className="min-w-0 truncate text-slate-700">{arquivo.name} · {(arquivo.size / 1024 / 1024).toFixed(2)} MiB</span><button type="button" className="font-bold text-rose-700" onClick={() => setArquivos((atuais) => atuais.filter((_, i) => i !== index))}>Remover</button></li>)}</ul>}
          </section>}
          {formStep === 3 && <section className="rounded-xl border border-blue-100 bg-slate-50/50 p-4">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900"><ShieldCheck className="h-4 w-4 text-blue-700" />Confirme os dados do registro</h2>
            {dados.tipo_documental === "DECLARACAO_COMPARECIMENTO" ? <dl className="grid gap-3 sm:grid-cols-2"><Info label="Policial titular" value={identificar(policial, user)} /><Info label="Tipo" value="Declaração de Comparecimento · sem afastamento integral" /><Info label="Data" value={dataPt(dados.data_comparecimento)} /><Info label="Chegada" value={dados.horario_chegada || "Não informada"} /><Info label="Saída" value={dados.horario_saida || "Não informada"} /><Info label="Documentos selecionados" value={`${arquivos.length} de ${MAX_ANEXOS_LICENCA}`} /></dl> : <dl className="grid gap-3 sm:grid-cols-2"><Info label="Policial titular" value={identificar(policial, user)} /><Info label="Categoria" value={calculo ? nomeCategoria(calculo.categoria) : "—"} /><Info label="Data de emissão" value={dataPt(dados.data_emissao)} /><Info label="Período" value={`${dataPt(dados.data_inicio)} a ${dataPt(calculo?.data_fim)}`} /><Info label="Retorno previsto" value={dataPt(calculo?.retorno_previsto)} /><Info label="Documentos selecionados" value={`${arquivos.length} de ${MAX_ANEXOS_LICENCA}`} /><Info label="CID" value={dados.cid.trim() || "Não informado"} /><Info label="Médico / CRM/UF" value={`${dados.medico_nome.trim()} · ${dados.crm_uf.trim()}`} /></dl>}
            <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">O registro inicia com entrega física pendente. {administrativo ? "O P1 Administrativo confirma o recebimento em ação própria após receber o documento." : "Apresente o documento original ao P1 para confirmação."}</p>
          </section>}
              <div className="flex flex-col-reverse justify-between gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center">
            <p className="text-xs text-slate-600">A apresentação física do documento continua obrigatória.</p>
            <div className="flex justify-end gap-2"><button type="button" className={classeBotaoSecundario} onClick={formStep > 1 ? () => setFormStep((atual) => atual - 1) : voltarPainel} disabled={salvando}>{formStep > 1 ? "Voltar" : "Cancelar"}</button><button type="submit" className={classeBotaoPrimario} disabled={salvando || (dados.tipo_documental === "DECLARACAO_COMPARECIMENTO" ? !comparecimento : !calculo)}>{salvando ? <><RefreshCw className="h-4 w-4 animate-spin" />Salvando…</> : formStep < 3 ? <>Avançar <ChevronRight className="h-4 w-4" /></> : <><Check className="h-4 w-4" />Criar registro</>}</button></div>
          </div>
        </form>
      </section>
    );
  }

  if (detalheId) {
    const registro = detalhe?.registro?.id === detalheId ? detalhe.registro : null;
    const policial = registro?.policial || porId.get(registro?.policial_id) || (registro?.policial_id === user?.id ? user : null);
    const eventoRecebimento = detalhe?.eventos?.find((item) => item.tipo === "ENTREGA_FISICA_RECEBIDA");
    const recebedor = porId.get(registro?.recebido_por)
      || eventoRecebimento?.ator
      || (registro?.recebido_por === user?.id ? user : null);
    if (erro && !registro) return <section className={`${classePainel} text-center`} role="alert"><AlertCircle className="mx-auto h-8 w-8 text-rose-600" /><p className="mt-2 text-sm text-rose-700">{erro}</p><button type="button" className={`${classeBotaoSecundario} mt-4`} onClick={voltarPainel}>Voltar ao painel</button></section>;
    if (!registro) return null;
    const podeReceber = registro.estado !== "CONCLUIDO" && permissaoLicenca(user, "receber", registro);
    const podeAnexar = registro.estado !== "CONCLUIDO" && permissaoLicenca(user, "anexar", registro);
    const anexos = detalhe.anexos || [];
    const documentosRegistro = anexos.filter((anexo) => anexo.tipo_anexo !== "LAUDO_PERICIA");
    const laudosPericia = anexos.filter((anexo) => anexo.tipo_anexo === "LAUDO_PERICIA");
    const restritos = detalhe.dados_restritos;
    const timeline = montarTimelineLicencas(registro, detalhe.eventos, detalhe.pericias);
    const periciasOrdenadas = [...(detalhe.pericias || [])].sort((a, b) => new Date(a.criado_em) - new Date(b.criado_em));
    const numeroPericia = new Map(periciasOrdenadas.map((item, indice) => [item.id, indice + 1]));
    const ultimaPericia = periciasOrdenadas.at(-1);
    const ultimaLinhaPorPericia = new Map();
    timeline.forEach((item) => { if (item.pericia) ultimaLinhaPorPericia.set(item.pericia.id, item.id); });
    const ultimaLinhaPericiaId = ultimaPericia
      ? ultimaLinhaPorPericia.get(ultimaPericia.id)
      : null;
    const indiceEtapaAtual = timeline.findIndex((item) => item.situacao === "atual");
    const progressoTimeline = timeline.length <= 1 ? 100
      : Math.round((Math.max(indiceEtapaAtual, 0) / (timeline.length - 1)) * 100);
    const estiloTimeline = {
      "--licenca-timeline-etapas": timeline.length,
      "--licenca-timeline-largura": `${Math.max(timeline.length, 1) * 9}rem`,
      "--licenca-timeline-recuo": `${50 / Math.max(timeline.length, 1)}%`,
      "--licenca-timeline-progresso-linha": `${timeline.length > 1
        ? (((timeline.length - 1) / timeline.length) * (indiceEtapaAtual < 0 ? 100 : progressoTimeline))
        : 0}%`,
    };
    const podeGerirPericias = registro.estado !== "CONCLUIDO" && permissaoLicenca(user, "pericia", registro);
    const podeEditarRegistro = registro.estado === "EM_ACOMPANHAMENTO" && permissaoLicenca(user, "editar_registro", registro);
    const podeAnexarLaudo = registro.estado !== "CONCLUIDO" && registro.categoria === "LTS"
      && permissaoLicenca(user, "anexar_laudo", registro);
    return (
      <section className={`${classePainel} mx-auto max-w-6xl`}>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex min-w-0 items-start gap-3"><button type="button" aria-label="Voltar ao painel" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-slate-200 text-slate-700 hover:bg-slate-50" onClick={voltarPainel}><ArrowLeft className="h-5 w-5" /></button><div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Licenças e Atestados Médicos</p><h1 className="mt-0.5 break-words text-xl font-extrabold text-slate-900 sm:text-2xl">Registro · {registro.id.slice(0, 8).toUpperCase()}</h1><p className="mt-1 text-xs text-slate-600">Criado em {dataHoraPt(registro.criado_em)}</p></div></div>
          <div className="flex flex-wrap items-center gap-2">{registro.tipo_documental === "DECLARACAO_COMPARECIMENTO" ? <span className="rounded-full bg-indigo-100 px-3 py-1 text-xs font-bold text-indigo-900">Declaração de Comparecimento</span> : <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">{nomeCategoria(registro.categoria)}</span>}<SituacoesRegistro registro={registro} />{podeEditarRegistro && <button type="button" className={`${classeBotaoSecundario} min-h-10`} onClick={abrirEdicaoRegistro}><Pencil className="h-4 w-4" />Editar registro</button>}{registro.estado === "EM_ACOMPANHAMENTO" && permissaoLicenca(user, "concluir_acompanhamento", registro) && <button type="button" className={`${classeBotaoPrimario} min-h-10`} onClick={() => abrirTransicaoAcompanhamento("concluir_acompanhamento")} disabled={salvandoEstado}><Check className="h-4 w-4" />Concluir acompanhamento</button>}{registro.estado === "CONCLUIDO" && permissaoLicenca(user, "reabrir_acompanhamento", registro) && <button type="button" className={`${classeBotaoSecundario} min-h-10`} onClick={() => abrirTransicaoAcompanhamento("reabrir_acompanhamento")} disabled={salvandoEstado}><RotateCcw className="h-4 w-4" />Reabrir acompanhamento</button>}{permissaoLicenca(user, "excluir", registro) && <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-rose-200 bg-white px-3 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50" onClick={() => void solicitarExclusao(registro)} disabled={salvando}><Ban className="h-4 w-4" />Excluir logicamente</button>}</div>
        </div>
        {erro && <p className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{erro}</p>}
        {avisoOperacao && <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800" role="status">{avisoOperacao}</p>}
        {modalEstado && <div className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/60 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="licenca-estado-dialog-titulo">
          <form className="relative max-h-[94vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl sm:rounded-2xl sm:p-6" onSubmit={salvarTransicaoAcompanhamento}>
            <button type="button" onClick={() => setModalEstado(null)} disabled={salvandoEstado} className="absolute right-3 top-3 rounded-full p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-50" aria-label="Fechar"><X className="h-5 w-5" /></button>
            <h2 id="licenca-estado-dialog-titulo" className="pr-12 text-lg font-extrabold text-slate-900">{modalEstado === "concluir_acompanhamento" ? "Concluir acompanhamento" : "Reabrir acompanhamento"}</h2>
            <p className="mt-2 text-sm text-slate-600">{modalEstado === "concluir_acompanhamento"
              ? "A conclusão é administrativa. Ela não registra retorno efetivo ao serviço e não altera datas, anexos ou entrega física. Confirme somente após verificar o encerramento do período, quando houver, e as pendências administrativas."
              : "O registro voltará para Em acompanhamento. As datas médicas, anexos e entrega física serão preservados; a conclusão anterior continuará no histórico."}</p>
            {modalEstado === "concluir_acompanhamento" ? <>
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700"><p>Entrega física: <strong>{registro.entrega_fisica_status === "RECEBIDA" ? "confirmada" : "pendente"}</strong></p>{registro.tipo_documental === "DECLARACAO_COMPARECIMENTO" ? <p className="mt-1">Comparecimento pontual em {dataPt(registro.data_comparecimento)}; não há período integral de afastamento.</p> : <p className="mt-1">Último dia efetivo registrado: {dataPt(registro.data_fim_efetiva || registro.data_fim)} · situação temporal: {nomeSituacaoTemporal(registro)}.</p>}</div>
              <label className="mt-4 grid gap-1.5 text-sm font-semibold text-slate-700">Observação administrativa (opcional)<textarea className={`${CAMPO} min-h-24 resize-y`} maxLength={1000} value={dadosEstado.observacao_administrativa} onChange={(evento) => setDadosEstado((atual) => ({ ...atual, observacao_administrativa: evento.target.value }))} /><span className="text-xs font-normal text-slate-500">Não inclua CID ou diagnóstico.</span></label>
            </> : <label className="mt-4 grid gap-1.5 text-sm font-semibold text-slate-700">Justificativa administrativa obrigatória<textarea className={`${CAMPO} min-h-24 resize-y`} required minLength={10} maxLength={500} value={dadosEstado.justificativa} onChange={(evento) => setDadosEstado((atual) => ({ ...atual, justificativa: evento.target.value }))} /><span className="text-xs font-normal text-slate-500">Informe de 10 a 500 caracteres. Não inclua CID ou diagnóstico.</span></label>}
            {erro && <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{erro}</p>}
            <div className="mt-5 flex justify-end gap-2 border-t border-slate-200 pt-4"><button type="button" className={classeBotaoSecundario} onClick={() => setModalEstado(null)} disabled={salvandoEstado}>Cancelar</button><button type="submit" className={classeBotaoPrimario} disabled={salvandoEstado || (modalEstado === "reabrir_acompanhamento" && dadosEstado.justificativa.trim().length < 10)}>{salvandoEstado ? <RefreshCw className="h-4 w-4 animate-spin" /> : modalEstado === "concluir_acompanhamento" ? <Check className="h-4 w-4" /> : <RotateCcw className="h-4 w-4" />}{salvandoEstado ? "Processando…" : modalEstado === "concluir_acompanhamento" ? "Confirmar conclusão" : "Confirmar reabertura"}</button></div>
          </form>
        </div>}
        {modalEdicao && dadosEdicao && <div className="fixed inset-0 z-[105] flex items-end justify-center bg-slate-950/60 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="licenca-edicao-titulo" onMouseDown={(evento) => { if (evento.target === evento.currentTarget && !salvandoEdicao) setModalEdicao(false); }}>
          <form className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl sm:rounded-2xl sm:p-6" onSubmit={salvarEdicaoRegistro}>
            <div className="flex items-start justify-between gap-3"><div><h2 id="licenca-edicao-titulo" className="text-lg font-extrabold text-slate-900">Editar registro</h2><p className="mt-1 text-sm text-slate-600">A alteração será registrada no histórico com responsável, data e diferenças.</p></div><button type="button" onClick={() => setModalEdicao(false)} disabled={salvandoEdicao} className="rounded-full p-2 text-slate-600 hover:bg-slate-100" aria-label="Fechar edição"><X className="h-5 w-5" /></button></div>
            {registro.categoria === "LTS" && podeGerirPericias && periciasOrdenadas.length > 0 && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-100 bg-blue-50 p-3"><p className="text-xs text-blue-900">A correção da data da perícia usa o reagendamento, preservando cada agendamento no histórico.</p><button type="button" className={`${classeBotaoSecundario} min-h-9 px-3 py-1.5 text-xs`} disabled={salvandoEdicao} onClick={() => { setModalEdicao(false); abrirAgendamentoPericia(periciasOrdenadas.at(-1)); }}><CalendarDays className="h-4 w-4" />Corrigir data da perícia</button></div>}
            {registro.tipo_documental === "LICENCA_ATESTADO" ? <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Data de emissão<input className={CAMPO} type="date" required value={dadosEdicao.data_emissao} onChange={(evento) => setDadosEdicao((atual) => ({ ...atual, data_emissao: evento.target.value }))} /></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">CRM/UF<input className={CAMPO} required maxLength={16} placeholder="12345/CE ou AB123/CE" value={dadosEdicao.crm_uf} onChange={(evento) => setDadosEdicao((atual) => ({ ...atual, crm_uf: evento.target.value }))} autoComplete="off" /></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Início do afastamento<input className={CAMPO} type="date" required value={dadosEdicao.data_inicio} onChange={(evento) => setDadosEdicao((atual) => {
                try { const dias = Math.round((new Date(`${atual.data_fim}T00:00:00Z`) - new Date(`${evento.target.value}T00:00:00Z`)) / 86400000) + 1; const calculado = calcularAfastamento(evento.target.value, dias); return { ...atual, data_inicio: evento.target.value, retorno_previsto: calculado.retorno_previsto }; } catch { return { ...atual, data_inicio: evento.target.value }; }
              })} /></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Fim do afastamento<input className={CAMPO} type="date" required value={dadosEdicao.data_fim} onChange={(evento) => setDadosEdicao((atual) => {
                try { const dias = Math.round((new Date(`${evento.target.value}T00:00:00Z`) - new Date(`${atual.data_inicio}T00:00:00Z`)) / 86400000) + 1; const calculado = calcularAfastamento(atual.data_inicio, dias); return { ...atual, data_fim: calculado.data_fim, retorno_previsto: calculado.retorno_previsto }; } catch { return { ...atual, data_fim: evento.target.value }; }
              })} /></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Retorno previsto · calculado<input className={`${CAMPO} bg-slate-50`} type="date" readOnly value={dadosEdicao.retorno_previsto} /><span className="text-xs font-normal text-slate-500">O retorno é o dia seguinte ao fim do afastamento.</span></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700 sm:col-span-2">Observação administrativa<textarea className={`${CAMPO} min-h-24 resize-y`} maxLength={1000} value={dadosEdicao.observacao_administrativa} onChange={(evento) => setDadosEdicao((atual) => ({ ...atual, observacao_administrativa: evento.target.value }))} /><span className="text-xs font-normal text-slate-500">Não inclua CID ou diagnóstico. A categoria atual do registro será preservada.</span></label>
            </div> : <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Data do comparecimento<input className={CAMPO} type="date" required value={dadosEdicao.data_comparecimento} onChange={(evento) => setDadosEdicao((atual) => ({ ...atual, data_comparecimento: evento.target.value }))} /></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Estabelecimento<input className={CAMPO} maxLength={180} value={dadosEdicao.estabelecimento} onChange={(evento) => setDadosEdicao((atual) => ({ ...atual, estabelecimento: evento.target.value }))} /></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Horário de chegada<input className={CAMPO} type="time" step="any" value={dadosEdicao.horario_chegada} onChange={(evento) => setDadosEdicao((atual) => ({ ...atual, horario_chegada: evento.target.value }))} /></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Horário de saída<input className={CAMPO} type="time" step="any" value={dadosEdicao.horario_saida} onChange={(evento) => setDadosEdicao((atual) => ({ ...atual, horario_saida: evento.target.value }))} /></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Profissional<input className={CAMPO} maxLength={180} value={dadosEdicao.profissional} onChange={(evento) => setDadosEdicao((atual) => ({ ...atual, profissional: evento.target.value }))} /></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Registro profissional<input className={CAMPO} maxLength={24} value={dadosEdicao.registro_profissional} onChange={(evento) => setDadosEdicao((atual) => ({ ...atual, registro_profissional: evento.target.value }))} /></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700 sm:col-span-2">Observação administrativa<textarea className={`${CAMPO} min-h-24 resize-y`} maxLength={1000} value={dadosEdicao.observacao_administrativa} onChange={(evento) => setDadosEdicao((atual) => ({ ...atual, observacao_administrativa: evento.target.value }))} /><span className="text-xs font-normal text-slate-500">Não inclua CID ou diagnóstico.</span></label>
            </div>}
            {erro && <p className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{erro}</p>}
            <div className="mt-5 flex justify-end gap-2 border-t border-slate-200 pt-4"><button type="button" className={classeBotaoSecundario} onClick={() => setModalEdicao(false)} disabled={salvandoEdicao}>Cancelar</button><button type="submit" className={classeBotaoPrimario} disabled={salvandoEdicao}>{salvandoEdicao ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{salvandoEdicao ? "Salvando…" : "Salvar correção"}</button></div>
          </form>
        </div>}
        <div className="mt-4 grid gap-3 lg:grid-cols-3">
          <article className="rounded-xl border border-blue-100 p-4 lg:col-span-1"><h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900"><UserRound className="h-4 w-4 text-blue-700" />Dados do Policial</h2><p className="font-bold text-slate-900">{identificar(policial, registro.policial_id === user?.id ? user : null)}</p><p className="mt-1 text-xs text-slate-600">Matrícula: {policial?.matricula || "—"}</p><p className="mt-1 text-xs text-slate-600">Nome completo: {policial?.nome_completo || "—"}</p><p className="mt-1 text-xs text-slate-600">Unidade: {policial?.unidade || "—"}</p></article>
          <article className="rounded-xl border border-blue-100 p-4 lg:col-span-2">{registro.tipo_documental === "DECLARACAO_COMPARECIMENTO" ? <><h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900"><CalendarDays className="h-4 w-4 text-blue-700" />Comparecimento · sem afastamento integral</h2><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Info label="Data" value={dataPt(registro.data_comparecimento)} /><Info label="Chegada" value={registro.horario_chegada || "Não informada"} /><Info label="Saída" value={registro.horario_saida || "Não informada"} /><Info label="Origem" value={registro.origem === "PRESENCIAL_P1" ? "Cadastro presencial" : "Envio digital · Policial"} /><Info label="Estabelecimento" value={restritos?.estabelecimento} /><Info label="Profissional" value={restritos?.profissional} /><Info label="Registro profissional" value={restritos?.registro_profissional} /><Info label="Observação administrativa" value={restritos?.observacao_administrativa} /></div><p className="mt-3 text-xs text-slate-600">Este comparecimento não gera afastamento, indisponibilidade diária ou lançamento no Banco de Horas.</p></> : <><h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900"><CalendarDays className="h-4 w-4 text-blue-700" />Período do Afastamento</h2><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Info label="Emissão" value={dataPt(registro.data_emissao)} /><Info label="Início" value={dataPt(registro.data_inicio)} /><Info label="Dias prescritos" value={`${registro.dias_prescritos} dias`} /><Info label="Fim do período original" value={dataPt(registro.data_fim)} /><Info label="Fim efetivo registrado" value={dataPt(registro.data_fim_efetiva || registro.data_fim)} /><Info label="Retorno previsto" value={dataPt(registro.retorno_previsto_efetivo || registro.retorno_previsto)} /><Info label="Origem" value={registro.origem === "PRESENCIAL_P1" ? "Cadastro presencial" : "Envio digital · Policial"} /></div></>}</article>
        </div>
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <article className="rounded-xl border border-blue-100 p-4"><h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900"><Stethoscope className="h-4 w-4 text-blue-700" />{registro.tipo_documental === "DECLARACAO_COMPARECIMENTO" ? "Dados da declaração" : "Dados do Atestado / Licença"}</h2>{restritos ? <div className="grid gap-3 sm:grid-cols-2">{registro.tipo_documental === "DECLARACAO_COMPARECIMENTO" ? <><Info label="Estabelecimento" value={restritos.estabelecimento} /><Info label="Profissional" value={restritos.profissional} /><Info label="Registro profissional" value={restritos.registro_profissional} /><Info label="Observação administrativa" value={restritos.observacao_administrativa} /></> : <><Info label="CID" value={restritos.cid || "Não informado"} /><Info label="Médico emissor" value={restritos.medico_nome || "—"} /><Info label="CRM/UF" value={restritos.crm_uf || "—"} /></>}<Info label="Atualizado em" value={dataHoraPt(restritos.atualizado_em)} /></div> : <p className="text-sm text-slate-500">Dados do documento não disponíveis.</p>}</article>
          <article className="rounded-xl border border-blue-100 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900"><FileCheck2 className="h-4 w-4 text-blue-700" />Entrega Física</h2>{registro.entrega_fisica_status === "RECEBIDA" ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800"><CircleCheck className="h-3.5 w-3.5" />Recebimento confirmado</span> : <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">Pendente</span>}</div><p className="mt-3 text-xs text-slate-600">{registro.recebido_em ? `Recebido em ${dataHoraPt(registro.recebido_em)} · responsável ${recebedor ? identificar(recebedor, user) : "não identificado"}` : "A apresentação física do documento ainda está pendente."}</p>{podeReceber && registro.entrega_fisica_status === "PENDENTE" && <button type="button" className={`${classeBotaoPrimario} mt-4`} onClick={confirmarRecebimento} disabled={confirmandoEntrega}>{confirmandoEntrega ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Confirmar recebimento físico</button>}</article>
        </div>
        <section className="mt-3 rounded-xl border border-blue-100 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900"><Paperclip className="h-4 w-4 text-blue-700" />Documentos do registro ({documentosRegistro.length})</h2><p className="mt-1 text-xs text-slate-500">Os documentos originais permanecem separados dos laudos periciais.</p></div>
            {podeAnexar && documentosRegistro.length < MAX_ANEXOS_LICENCA && <label className={`${classeBotaoSecundario} cursor-pointer`}><Plus className="h-4 w-4" />Adicionar documento<input className="sr-only" type="file" accept="application/pdf,image/jpeg,image/png" multiple onChange={(evento) => { void anexarAoRegistro(evento.target.files); evento.target.value = ""; }} disabled={salvando} /></label>}
          </div>
          {documentosRegistro.length === 0 ? <p className="mt-3 text-sm text-slate-500">Nenhum documento do registro anexado.</p> : <ul className="mt-3 grid gap-2 sm:grid-cols-2">{documentosRegistro.map((anexo) => <li key={anexo.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3"><div className="flex min-w-0 flex-1 items-center gap-2"><FileText className="h-4 w-4 shrink-0 text-rose-600" /><div className="min-w-0"><p className="truncate text-xs font-semibold text-slate-800">{anexo.nome_original}</p><p className="text-[10px] text-slate-500">{anexo.estado === "VALIDADO" ? "Validado" : anexo.estado === "REJEITADO" ? "Rejeitado" : "Aguardando validação"} · {(anexo.tamanho_bytes / 1024 / 1024).toFixed(2)} MiB</p></div></div>{anexo.estado === "VALIDADO" && <div className="flex shrink-0 gap-1"><button type="button" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-xs font-bold text-blue-700 hover:bg-blue-50 disabled:opacity-50" onClick={() => void visualizarAnexo(anexo)} disabled={arquivoAbrindo === anexo.id} aria-label={`Visualizar ${anexo.nome_original}`}><Eye className="h-4 w-4" />Visualizar</button><button type="button" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-xs font-bold text-blue-700 hover:bg-blue-50 disabled:opacity-50" onClick={() => void baixarAnexo(anexo)} disabled={arquivoAbrindo === anexo.id} aria-label={`Baixar ${anexo.nome_original}`}><Download className="h-4 w-4" />Baixar</button></div>}</li>)}</ul>}
        </section>
        {registro.categoria === "LTS" && <section className="mt-3 rounded-xl border border-blue-100 bg-blue-50/40 p-4" aria-label="Laudo da perícia">
          <div><h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900"><FileCheck2 className="h-4 w-4 text-blue-700" />Laudo da perícia</h2><p className="mt-1 text-xs text-slate-600">Laudos ficam vinculados ao agendamento correspondente e separados do atestado original.</p></div>
          {periciasOrdenadas.length === 0 ? <p className="mt-3 text-sm text-slate-600">Ainda não há perícia registrada para vincular um laudo.</p> : <div className="mt-3 space-y-3">{periciasOrdenadas.map((pericia, indice) => {
            const anexosDaPericia = laudosPericia.filter((anexo) => anexo.pericia_id === pericia.id);
            const responsavel = pericia.criador || porId.get(pericia.criado_por) || null;
            return <article key={pericia.id} className="rounded-xl border border-blue-200 bg-white p-3 sm:p-4">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-sm font-bold text-slate-900">Perícia {String(indice + 1).padStart(2, "0")}</h3><p className="mt-1 text-xs text-slate-700">{dataHoraPt(pericia.data_hora)} · {pericia.local || "Local não informado"}</p><p className="mt-1 text-xs text-slate-600">Agendada por {responsavel ? identificar(responsavel, user) : "responsável não identificado"} · {pericia.criado_em ? dataHoraPt(pericia.criado_em) : "data do envio não registrada"}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-700">{pericia.estado || "Situação não informada"}</span></div>
              {anexosDaPericia.length === 0 ? <p className="mt-3 text-xs text-slate-500">Nenhum laudo anexado a esta perícia.</p> : <ul className="mt-3 space-y-2">{anexosDaPericia.map((anexo) => <li key={anexo.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3"><div className="min-w-0"><p className="truncate text-xs font-semibold text-slate-800">{anexo.nome_original}</p><p className="text-[10px] text-slate-600">Enviado por {anexo.criador ? identificar(anexo.criador, user) : "responsável não identificado"} · {anexo.criado_em ? dataHoraPt(anexo.criado_em) : "data do envio não registrada"} · {anexo.estado === "VALIDADO" ? "Validado" : anexo.estado === "REJEITADO" ? "Rejeitado" : "Aguardando validação"}</p></div>{anexo.estado === "VALIDADO" && <div className="flex gap-1"><button type="button" className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs font-bold text-blue-700 hover:bg-blue-50" onClick={() => void visualizarAnexo(anexo)} disabled={arquivoAbrindo === anexo.id}><Eye className="h-4 w-4" />Visualizar</button><button type="button" className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs font-bold text-blue-700 hover:bg-blue-50" onClick={() => void baixarAnexo(anexo)} disabled={arquivoAbrindo === anexo.id}><Download className="h-4 w-4" />Baixar</button></div>}</li>)}</ul>}
              {podeAnexarLaudo && <label className={`${classeBotaoSecundario} mt-3 inline-flex cursor-pointer`}><Upload className="h-4 w-4" />{anexandoLaudo === pericia.id ? "Enviando laudo…" : "Anexar laudo"}<input className="sr-only" type="file" accept="application/pdf,image/jpeg,image/png" multiple disabled={Boolean(anexandoLaudo)} onChange={(evento) => { void anexarLaudo(pericia, evento.target.files); evento.target.value = ""; }} /></label>}
            </article>;
          })}</div>}
        </section>}
        <section className="mt-3 rounded-xl border border-blue-100 p-4" aria-label="Linha do tempo do registro">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900"><Activity className="h-4 w-4 text-blue-700" />Linha do tempo do registro</h2><p className="mt-1 text-xs text-slate-600">Eventos administrativos registrados, em ordem cronológica.</p></div>
            {podeGerirPericias && registro.categoria === "LTS" && periciasOrdenadas.length === 0 && <button type="button" className={classeBotaoPrimario} onClick={() => abrirAgendamentoPericia()}><CalendarDays className="h-4 w-4" />Agendar primeira perícia</button>}
          </div>
          {timeline.length === 0 ? <p className="text-sm text-slate-500">Nenhum evento administrativo registrado.</p> : <div className="licenca-timeline-scroll" role="region" aria-label="Linha do tempo cronológica" tabIndex={0}>
            <ol className="licenca-timeline-track" style={estiloTimeline} aria-label="Etapas cronológicas">
            {timeline.map((item) => {
              const ator = item.ator || porId.get(item.ator_id) || (item.ator_id === user?.id ? user : null);
              const pericia = item.pericia;
              const anteriorNumero = numeroPericia.get(pericia?.substitui_pericia_id);
              const ultimaLinhaDaPericia = pericia && item.id === ultimaLinhaPericiaId;
              const rotuloEtapa = item.situacao === "concluida" ? "Concluída"
                : item.situacao === "atual" ? "Em andamento"
                  : item.situacao === "falha" ? "Falta registrada"
                    : item.situacao === "cancelada" ? "Cancelada" : "Pendente";
              const classeEstado = item.situacao === "concluida" ? "licenca-timeline-state--concluida"
                : item.situacao === "atual" ? "licenca-timeline-state--atual"
                  : item.situacao === "falha" ? "licenca-timeline-state--falha"
                    : item.situacao === "cancelada" ? "licenca-timeline-state--cancelada" : "licenca-timeline-state--pendente";
              const IconeEtapa = item.situacao === "concluida" ? Check
                : item.situacao === "falha" ? AlertCircle
                  : item.situacao === "cancelada" ? Ban
                    : item.tipo.includes("PERICIA") ? CalendarDays : Clock3;
              return <li key={item.id} className="licenca-timeline-stage">
                <span className={`licenca-timeline-marker licenca-timeline-marker--${item.situacao}`} aria-label={rotuloEtapa}><IconeEtapa className="h-4 w-4" /></span>
                <div className="licenca-timeline-content">
                  <h3 className="licenca-timeline-title">{item.titulo}</h3>
                  {ator && <p className="licenca-timeline-responsavel">{identificar(ator, user)}</p>}
                  {item.criado_em && <time className="licenca-timeline-date" dateTime={item.criado_em}>{dataHoraPt(item.criado_em)}</time>}
                  <span className={`licenca-timeline-state ${classeEstado}`}>{item.derivada ? `Estado atual · ${rotuloEtapa}` : rotuloEtapa}</span>
                  <p className="licenca-timeline-description">{item.descricao}</p>
                  {item.alteracoes?.length > 0 && <dl className="mt-3 space-y-2 rounded-lg border border-blue-100 bg-blue-50/70 p-3 text-xs">
                    {item.alteracoes.map((alteracao) => <div key={alteracao.campo} className="grid gap-1 sm:grid-cols-[minmax(8rem,0.7fr)_1fr_auto_1fr] sm:items-center"><dt className="font-bold text-slate-700">{alteracao.rotulo}</dt><dd className="break-words text-slate-600">{alteracao.antes}</dd><span className="font-bold text-blue-700" aria-label="mudou para">→</span><dd className="break-words font-semibold text-slate-800">{alteracao.depois}</dd></div>)}
                  </dl>}
                  {anteriorNumero && <p className="licenca-timeline-link">Vinculada à perícia {String(anteriorNumero).padStart(2, "0")}.</p>}
                  {podeGerirPericias && ultimaLinhaDaPericia && <div className="mt-3 flex flex-wrap gap-2">
                    {pericia.estado === "AGENDADA" && <>
                      <button type="button" className={`${classeBotaoSecundario} min-h-9 px-3 py-1.5 text-xs`} onClick={() => { setDadosEventoPericia({ motivo_informado: "", observacoes_administrativas: "" }); setModalPericia({ tipo: "evento", pericia, estado: "REALIZADA" }); }}><Check className="h-3.5 w-3.5" />Registrar comparecimento</button>
                      <button type="button" className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-50" onClick={() => { setDadosEventoPericia({ motivo_informado: "", observacoes_administrativas: "" }); setModalPericia({ tipo: "evento", pericia, estado: "FALTA" }); }}><AlertCircle className="h-3.5 w-3.5" />Registrar falta</button>
                      <button type="button" className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50" onClick={() => { setDadosEventoPericia({ motivo_informado: "", observacoes_administrativas: "" }); setModalPericia({ tipo: "evento", pericia, estado: "CANCELADA" }); }}><Ban className="h-3.5 w-3.5" />Cancelar</button>
                    </>}
                    <button type="button" className={`${classeBotaoSecundario} min-h-9 px-3 py-1.5 text-xs`} onClick={() => abrirAgendamentoPericia(pericia)}><CalendarDays className="h-3.5 w-3.5" />{pericia.estado === "REALIZADA" ? "Agendar perícia complementar" : pericia.estado === "AGENDADA" ? "Reagendar" : "Agendar perícia relacionada"}</button>
                  </div>}
                </div>
              </li>;
            })}
            </ol>
          </div>}
          {registro.categoria === "LTS" && podeGerirPericias && <p className="mt-4 text-[11px] text-slate-500">Quarta-feira é preferencial, mas outros dias podem ser agendados. Comparecimento não homologa nem altera o período do afastamento.</p>}
        </section>
        {visualizacaoAnexo && <div className="fixed inset-0 z-[110] flex items-end justify-center bg-slate-950/70 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="licenca-anexo-dialog-titulo" onMouseDown={(evento) => { if (evento.target === evento.currentTarget) fecharVisualizacaoAnexo(); }}>
          <section className="theme-surface flex max-h-[96vh] w-full max-w-5xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl">
            <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3"><div className="min-w-0"><h2 id="licenca-anexo-dialog-titulo" className="truncate text-sm font-extrabold text-slate-900">Visualizar documento</h2><p className="truncate text-xs text-slate-500">{visualizacaoAnexo.anexo.nome_original} · acesso temporário</p></div><button type="button" onClick={fecharVisualizacaoAnexo} className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" aria-label="Fechar visualização"><X className="h-5 w-5" /></button></header>
            <div className="relative flex min-h-[55vh] flex-1 items-center justify-center overflow-auto bg-slate-100 p-2 sm:min-h-[68vh] sm:p-4">
              {visualizacaoAnexo.erro ? <div className="max-w-md rounded-xl border border-rose-200 bg-rose-50 p-4 text-center text-sm text-rose-800" role="alert"><AlertCircle className="mx-auto mb-2 h-6 w-6" />{visualizacaoAnexo.erro}</div> : visualizacaoAnexo.url && (visualizacaoAnexo.anexo.mime_type === "application/pdf" ? <iframe title={`Visualização de ${visualizacaoAnexo.anexo.nome_original}`} src={visualizacaoAnexo.url} onLoad={() => setVisualizacaoAnexo((atual) => atual?.anexo.id === visualizacaoAnexo.anexo.id ? { ...atual, carregando: false } : atual)} onError={() => setVisualizacaoAnexo((atual) => atual?.anexo.id === visualizacaoAnexo.anexo.id ? { ...atual, carregando: false, erro: "Não foi possível carregar a pré-visualização deste PDF." } : atual)} className="h-[68vh] w-full rounded-lg border border-slate-300 bg-white" /> : <img src={visualizacaoAnexo.url} alt={visualizacaoAnexo.anexo.nome_original} onLoad={() => setVisualizacaoAnexo((atual) => atual?.anexo.id === visualizacaoAnexo.anexo.id ? { ...atual, carregando: false } : atual)} onError={() => setVisualizacaoAnexo((atual) => atual?.anexo.id === visualizacaoAnexo.anexo.id ? { ...atual, carregando: false, erro: "Não foi possível carregar a pré-visualização desta imagem." } : atual)} className="max-h-[68vh] max-w-full object-contain" />)}
              {visualizacaoAnexo.carregando && !visualizacaoAnexo.erro && <div className="absolute inset-0 grid place-items-center bg-slate-100/80" role="status"><RefreshCw className="h-6 w-6 animate-spin text-blue-700" /><span className="sr-only">Carregando documento</span></div>}
            </div>
            <footer className="flex justify-end border-t border-slate-200 p-3"><button type="button" className={classeBotaoSecundario} onClick={fecharVisualizacaoAnexo}>Fechar</button></footer>
          </section>
        </div>}
        {modalPericia && <div className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/60 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="licenca-pericia-dialog-titulo" onMouseDown={(evento) => { if (evento.target === evento.currentTarget && !salvandoPericia) setModalPericia(null); }}>
          <section className="relative max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl sm:rounded-2xl sm:p-6">
            <button type="button" onClick={() => setModalPericia(null)} disabled={salvandoPericia} className="absolute right-3 top-3 rounded-full p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-50" aria-label="Fechar"><X className="h-5 w-5" /></button>
            <h2 id="licenca-pericia-dialog-titulo" className="pr-12 text-lg font-extrabold text-slate-900">{modalPericia.tipo === "agendar" ? (modalPericia.anterior?.estado === "REALIZADA" ? "Agendar Perícia Complementar" : modalPericia.anterior ? "Reagendar Perícia" : "Agendar Perícia") : modalPericia.estado === "REALIZADA" ? "Registrar Comparecimento" : modalPericia.estado === "FALTA" ? "Registrar Não Comparecimento" : "Cancelar Perícia"}</h2>
            <p className="mt-1 text-sm text-slate-600">{identificar(policial, registro.policial_id === user?.id ? user : null)} · LTS · {dataPt(registro.data_inicio)} a {dataPt(registro.data_fim_efetiva || registro.data_fim)}</p>
            {erro && <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{erro}</p>}
            {modalPericia.tipo === "agendar" ? <form className="mt-5 space-y-4" onSubmit={salvarAgendamentoPericia}>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Data e horário *<input className={CAMPO} type="datetime-local" required value={dadosAgendamento.data_hora} onChange={(evento) => setDadosAgendamento((atual) => ({ ...atual, data_hora: evento.target.value }))} /></label>
                <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Local *<input className={CAMPO} required maxLength={240} value={dadosAgendamento.local} onChange={(evento) => setDadosAgendamento((atual) => ({ ...atual, local: evento.target.value }))} placeholder="Local da perícia" /></label>
              </div>
              <p className="rounded-lg border border-blue-100 bg-blue-50 p-3 text-xs text-blue-900">Quarta-feira é o dia preferencial; outros dias continuam permitidos.</p>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Orientações administrativas (opcional)<textarea className={`${CAMPO} min-h-24 resize-y`} maxLength={2000} value={dadosAgendamento.observacoes} onChange={(evento) => setDadosAgendamento((atual) => ({ ...atual, observacoes: evento.target.value }))} placeholder="Orientações relacionadas à apresentação para a perícia" /><span className="text-xs font-normal text-slate-500">Informe apenas dados administrativos. Não registre CID ou diagnóstico.</span></label>
              <p className="text-xs text-slate-500">A LTS e as datas do afastamento não serão alteradas por este agendamento.</p>
              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4"><button type="button" className={classeBotaoSecundario} disabled={salvandoPericia} onClick={() => setModalPericia(null)}>Cancelar</button><button type="submit" className={classeBotaoPrimario} disabled={salvandoPericia}>{salvandoPericia ? <RefreshCw className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />}{salvandoPericia ? "Salvando…" : modalPericia.anterior?.estado === "REALIZADA" ? "Agendar perícia complementar" : "Agendar perícia"}</button></div>
            </form> : <form className="mt-5 space-y-4" onSubmit={salvarEventoPericia}>
              {modalPericia.estado === "REALIZADA" && <p className="rounded-lg border border-blue-100 bg-blue-50 p-3 text-sm text-blue-900">Este registro confirma somente o comparecimento. Resultado administrativo e eventual alteração do afastamento não são registrados por esta ação.</p>}
              {modalPericia.estado === "FALTA" && <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Motivo informado (opcional)<textarea className={`${CAMPO} min-h-20 resize-y`} maxLength={500} value={dadosEventoPericia.motivo_informado} onChange={(evento) => setDadosEventoPericia((atual) => ({ ...atual, motivo_informado: evento.target.value }))} /></label>}
              {modalPericia.estado !== "REALIZADA" && <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Observações administrativas (opcional)<textarea className={`${CAMPO} min-h-20 resize-y`} maxLength={2000} value={dadosEventoPericia.observacoes_administrativas} onChange={(evento) => setDadosEventoPericia((atual) => ({ ...atual, observacoes_administrativas: evento.target.value }))} /></label>}
              <p className="text-xs text-slate-500">Informe apenas dados administrativos. Não registre CID ou diagnóstico. A LTS e suas datas não serão alteradas.</p>
              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4"><button type="button" className={classeBotaoSecundario} disabled={salvandoPericia} onClick={() => setModalPericia(null)}>Voltar</button><button type="submit" className={classeBotaoPrimario} disabled={salvandoPericia}>{salvandoPericia ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{salvandoPericia ? "Salvando…" : "Registrar no histórico"}</button></div>
            </form>}
          </section>
        </div>}
      </section>
    );
  }

  const activeCount = contarFiltrosAtivosLicencas(filtrosAplicados, aba);
  const abas = [["todos", "Todos"], ["pendentes", "Entrega pendente"], ["acompanhamento", "Administrativo · acompanhamento"], ["concluidos", "Administrativo · concluídos"]];
  const metricas = indicadores || {};
  return (
    <main className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-blue-100 text-blue-800"><HeartPulse className="h-6 w-6" /></span><div><h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">{administrativo ? "Licenças e Atestados Médicos" : "Meus atestados e licenças"}</h1><p className="text-xs text-slate-600 sm:text-sm">Controle de atestados e licenças para tratamento de saúde.</p></div></div>
        {podeCriar && <button type="button" className={classeBotaoPrimario} onClick={abrirNovoRegistro}><Plus className="h-4 w-4" />Novo Registro</button>}
      </header>
      {erro && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{erro}</p>}
      {filtrosAplicados.indicador && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900"><span>Recorte do indicador: <strong>{ROTULOS_FILTROS_INDICADORES_LICENCAS[filtrosAplicados.indicador] || "Indicador"}</strong></span><button type="button" className="min-h-9 rounded-lg px-3 font-bold text-blue-800 hover:bg-blue-100" onClick={removerFiltroIndicador}>Remover recorte</button></div>}
      <section aria-label="Indicadores de licenças e comparecimentos" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-7">
        <CartaoIndicador titulo="Total de registros" valor={metricas.total} cor="sky" icone={FileText} />
        <CartaoIndicador titulo="Atestados · até 3 dias" valor={metricas.atestados} cor="emerald" icone={CircleCheck} />
        <CartaoIndicador titulo="LTS · acima de 3 dias" valor={metricas.lts} cor="amber" icone={Stethoscope} />
        <CartaoIndicador titulo="Declarações de comparecimento" valor={metricas.declaracoes_comparecimento} cor="blue" icone={Clock3} />
        <CartaoIndicador titulo="Aguardando entrega física" valor={metricas.aguardando_entrega} cor="violet" icone={Paperclip} />
        <CartaoIndicador titulo="Aguardando perícia" valor={metricas.aguardando_pericia} cor="amber" icone={Clock3} complemento="LTS em acompanhamento sem perícia agendada ou realizada" />
        <CartaoIndicador titulo="Perícias agendadas" valor={metricas.pericias_agendadas} cor="blue" icone={CalendarDays} />
      </section>
      <section className={`${classePainel} !p-0`}>
        <div role="tablist" aria-label="Acompanhamento dos registros" className="flex gap-1 overflow-x-auto border-b border-slate-200 px-3 pt-2">
          {abas.map(([id, titulo]) => <button key={id} type="button" role="tab" aria-selected={aba === id} onClick={() => mudarAba(id)} className={`min-h-11 shrink-0 border-b-2 px-3 text-xs font-bold transition sm:px-4 sm:text-sm ${aba === id ? "border-blue-700 text-blue-800" : "border-transparent text-slate-500 hover:text-slate-800"}`}>{titulo}</button>)}
        </div>
        <div className="p-3 sm:p-4">
          <FilterPanel activeCount={activeCount}>
            <form className="mt-2 grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2 xl:grid-cols-4" onSubmit={aplicarFiltros}>
              {administrativo && <div className="relative grid min-w-0 gap-1.5 text-xs font-semibold text-slate-700 xl:col-span-2"><label htmlFor="licenca-busca-policial">Policial</label><div className="relative"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input id="licenca-busca-policial" type="search" role="combobox" aria-label="Buscar policial por nome de guerra, matrícula ou numeral" aria-autocomplete="list" aria-expanded={listaPoliciaisFiltroAberta && !filtros.policial_id && Boolean(filtros.busca.trim())} aria-controls="licenca-lista-policiais" aria-activedescendant={listaPoliciaisFiltroAberta && !filtros.policial_id && policiaisFiltrados[indicePolicialFiltroAtivo] ? `licenca-policial-opcao-${indicePolicialFiltroAtivo}` : undefined} autoComplete="off" className={`${CAMPO_FILTRO} pl-10`} value={valorBuscaPolicial} placeholder="Buscar por nome de guerra, matrícula ou numeral" onFocus={() => setListaPoliciaisFiltroAberta(true)} onBlur={() => window.setTimeout(() => setListaPoliciaisFiltroAberta(false), 120)} onChange={(evento) => { setFiltros((atual) => ({ ...atual, busca: evento.target.value, policial_id: "" })); setIndicePolicialFiltroAtivo(0); setListaPoliciaisFiltroAberta(true); }} onKeyDown={(evento) => { if (evento.key === "Escape") setListaPoliciaisFiltroAberta(false); if (!listaPoliciaisFiltroAberta || filtros.policial_id || !policiaisFiltrados.length) return; if (evento.key === "ArrowDown") { evento.preventDefault(); setIndicePolicialFiltroAtivo((indice) => Math.min(indice + 1, policiaisFiltrados.length - 1)); } else if (evento.key === "ArrowUp") { evento.preventDefault(); setIndicePolicialFiltroAtivo((indice) => Math.max(indice - 1, 0)); } else if (evento.key === "Enter" && policiaisFiltrados[indicePolicialFiltroAtivo]) { evento.preventDefault(); const policial = policiaisFiltrados[indicePolicialFiltroAtivo]; setFiltros((atual) => ({ ...atual, policial_id: policial.id, busca: nomeExibicaoPolicial(policial) })); setListaPoliciaisFiltroAberta(false); } }} />{listaPoliciaisFiltroAberta && !filtros.policial_id && filtros.busca.trim() && <div id="licenca-lista-policiais" role="listbox" aria-label="Policiais encontrados" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">{policiaisFiltrados.length ? policiaisFiltrados.map((item, indice) => <button id={`licenca-policial-opcao-${indice}`} key={item.id} type="button" role="option" aria-selected={indice === indicePolicialFiltroAtivo} onMouseDown={(evento) => evento.preventDefault()} onMouseEnter={() => setIndicePolicialFiltroAtivo(indice)} onClick={() => { setFiltros((atual) => ({ ...atual, policial_id: item.id, busca: nomeExibicaoPolicial(item) })); setListaPoliciaisFiltroAberta(false); }} className={`block min-h-14 w-full border-b border-slate-100 px-3 py-2.5 text-left last:border-0 hover:bg-blue-50 focus:bg-blue-50 ${indice === indicePolicialFiltroAtivo ? "bg-blue-50" : ""}`}><span className="block text-sm font-bold text-slate-900">{nomeExibicaoPolicial(item)}</span><span className="mt-0.5 block text-xs font-normal text-slate-600">{[item.matricula ? `Matrícula ${item.matricula}` : null, item.numeral !== null && item.numeral !== undefined && item.numeral !== "" ? `Numeral ${item.numeral}` : null].filter(Boolean).join(" · ") || "Matrícula e numeral sem registro"}</span></button>) : <p className="px-3 py-3 text-sm font-normal text-slate-500">Nenhum policial encontrado.</p>}</div>}</div></div>}
              <label className="grid min-w-0 gap-1.5 text-xs font-semibold text-slate-700" htmlFor="licenca-filtro-categoria">Categoria<select id="licenca-filtro-categoria" className={CAMPO_FILTRO} value={filtros.categoria} disabled={filtros.tipo_documental === "DECLARACAO_COMPARECIMENTO"} onChange={(evento) => setFiltros((atual) => ({ ...atual, categoria: evento.target.value }))}><option value="">Todas</option><option value="ATESTADO">Atestado</option><option value="LTS">LTS</option></select></label>
              <label className="grid min-w-0 gap-1.5 text-xs font-semibold text-slate-700" htmlFor="licenca-filtro-tipo">Tipo documental<select id="licenca-filtro-tipo" className={CAMPO_FILTRO} value={filtros.tipo_documental} onChange={(evento) => setFiltros((atual) => ({ ...atual, tipo_documental: evento.target.value, categoria: evento.target.value === "DECLARACAO_COMPARECIMENTO" ? "" : atual.categoria, situacao_temporal: evento.target.value === "DECLARACAO_COMPARECIMENTO" ? "" : atual.situacao_temporal }))}><option value="">Todos</option><option value="LICENCA_ATESTADO">Atestado / Licença</option><option value="DECLARACAO_COMPARECIMENTO">Declaração de Comparecimento</option></select></label>
              <label className="grid min-w-0 gap-1.5 text-xs font-semibold text-slate-700" htmlFor="licenca-filtro-estado">Estado administrativo<select id="licenca-filtro-estado" className={CAMPO_FILTRO} value={filtros.estado} onChange={(evento) => setFiltros((atual) => ({ ...atual, estado: evento.target.value }))}><option value="">Todos</option><option value="EM_ACOMPANHAMENTO">Em acompanhamento</option><option value="CONCLUIDO">Concluído</option><option value="CANCELADO">Cancelado</option></select></label>
              <label className="grid min-w-0 gap-1.5 text-xs font-semibold text-slate-700" htmlFor="licenca-filtro-temporal">Situação temporal do afastamento<select id="licenca-filtro-temporal" className={CAMPO_FILTRO} value={filtros.situacao_temporal} disabled={filtros.tipo_documental === "DECLARACAO_COMPARECIMENTO"} onChange={(evento) => setFiltros((atual) => ({ ...atual, situacao_temporal: evento.target.value }))}><option value="">Todas</option><option value="AINDA_NAO_INICIADO">Ainda não iniciado</option><option value="EM_ANDAMENTO">Em andamento</option><option value="PERIODO_ENCERRADO">Período encerrado</option></select></label>
              <label className="grid min-w-0 gap-1.5 text-xs font-semibold text-slate-700" htmlFor="licenca-data-inicio">Período a partir de<input id="licenca-data-inicio" className={CAMPO_FILTRO} type="date" max={filtros.periodo_fim || undefined} value={filtros.periodo_inicio} onChange={(evento) => setFiltros((atual) => ({ ...atual, periodo_inicio: evento.target.value }))} /></label>
              <label className="grid min-w-0 gap-1.5 text-xs font-semibold text-slate-700" htmlFor="licenca-data-fim">Período até<input id="licenca-data-fim" className={CAMPO_FILTRO} type="date" min={filtros.periodo_inicio || undefined} value={filtros.periodo_fim} onChange={(evento) => setFiltros((atual) => ({ ...atual, periodo_fim: evento.target.value }))} /></label>
              <div className="flex items-end gap-2 sm:col-span-2 xl:col-span-4"><button type="submit" className={classeBotaoPrimario}><Activity className="h-4 w-4" />Buscar</button><button type="button" className={classeBotaoSecundario} onClick={limparFiltros}>Limpar</button></div>
            </form>
          </FilterPanel>
          {carregando ? <div className="mt-4 overflow-x-auto"><SkeletonTable rows={5} columns={5} /></div> : registros.length === 0 ? <div className="p-8 text-center"><FileText className="mx-auto h-8 w-8 text-slate-300" /><p className="mt-2 text-sm font-semibold text-slate-700">Nenhum registro encontrado.</p><p className="mt-1 text-xs text-slate-500">Ajuste os filtros ou tente outra aba.</p></div> : <>
            <div className="mt-4 hidden overflow-x-auto rounded-xl border border-slate-200 md:block"><table className="w-full min-w-[900px] text-left text-xs"><thead className="bg-slate-50 text-slate-600"><tr>{["Policial", "Tipo", "Período / comparecimento", "Situação", "Ações"].map((titulo) => <th key={titulo} className="px-3 py-3 font-bold">{titulo}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{registros.map((registro) => { const comparecimento = registro.tipo_documental === "DECLARACAO_COMPARECIMENTO"; return <tr key={registro.id} className="hover:bg-blue-50/50"><td className="px-3 py-3 font-bold text-slate-900">{identificar(registro.policial || porId.get(registro.policial_id), registro.policial_id === user?.id ? user : null)}</td><td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-[10px] font-bold ${comparecimento ? "bg-indigo-100 text-indigo-900" : registro.categoria === "LTS" ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"}`}>{comparecimento ? "Declaração de Comparecimento" : registro.categoria}</span></td><td className="px-3 py-3 text-slate-700">{comparecimento ? `${dataPt(registro.data_comparecimento)} · chegada ${registro.horario_chegada || "—"} · saída ${registro.horario_saida || "—"}` : <>{dataPt(registro.data_inicio)}–{dataPt(registro.data_fim_efetiva || registro.data_fim)} <span className="text-slate-500">({registro.dias_prescritos} dias prescritos)</span></>}</td><td className="px-3 py-3"><SituacoesRegistro registro={registro} compacto /></td><td className="px-3 py-3"><button type="button" className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2.5 font-bold text-blue-700 hover:bg-blue-50" onClick={() => abrirDetalhe(registro.id)}>Detalhes <ChevronRight className="h-4 w-4" /></button></td></tr>; })}</tbody></table></div>
            <ul className="mt-3 space-y-2 md:hidden">{registros.map((registro) => { const comparecimento = registro.tipo_documental === "DECLARACAO_COMPARECIMENTO"; return <li key={registro.id} className="rounded-xl border border-slate-200 p-3"><div className="flex items-start justify-between gap-2"><p className="text-sm font-bold text-slate-900">{identificar(registro.policial || porId.get(registro.policial_id), registro.policial_id === user?.id ? user : null)}</p><span className="shrink-0 rounded-full bg-blue-100 px-2 py-1 text-[10px] font-bold text-blue-800">{comparecimento ? "Declaração de Comparecimento" : registro.categoria}</span></div><p className="mt-2 text-xs text-slate-600">{comparecimento ? `${dataPt(registro.data_comparecimento)} · chegada ${registro.horario_chegada || "—"} · saída ${registro.horario_saida || "—"}` : `${dataPt(registro.data_inicio)}–${dataPt(registro.data_fim_efetiva || registro.data_fim)} · ${registro.dias_prescritos} dias prescritos`}</p><SituacoesRegistro registro={registro} compacto /><div className="mt-2 flex justify-end"><button type="button" className="min-h-10 rounded-lg px-3 text-xs font-bold text-blue-700 hover:bg-blue-50" onClick={() => abrirDetalhe(registro.id)}>Ver detalhes</button></div></li>; })}</ul>
            {totalResultados > registros.length && <p className="mt-3 text-center text-[11px] text-slate-500">Exibindo {registros.length} de {totalResultados} resultados. Refine os filtros para localizar outros registros.</p>}
          </>}
          <div className="mt-3 flex justify-end"><button type="button" className={`${classeBotaoSecundario} min-h-10 px-3 text-xs`} onClick={() => { setCarregando(true); setErro(""); void carregarPainel(); }}><RefreshCw className="h-3.5 w-3.5" />Atualizar</button></div>
        </div>
      </section>
    </main>
  );
}

function Info({ label, value }) {
  return <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-0.5 break-words text-xs font-bold text-slate-900 sm:text-sm">{value || "—"}</p></div>;
}

function policialSelecionadoParaForm(id, policiais, user, administrativo) {
  if (!administrativo) return user;
  return policiais.find((item) => item.id === id) || null;
}
