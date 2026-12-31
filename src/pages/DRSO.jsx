import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, CheckCircle2, X, LoaderCircle, FileSpreadsheet, ChevronDown, ChevronRight } from "lucide-react";
import * as XLSX from "xlsx-js-style";
import { listarDrso, acaoDrso } from "../services/drsoService";
import { Link } from "react-router-dom";
import { listarViaturas } from "../services/viaturasService";
import { Skeleton } from "../components/ui/Skeleton";
import { createLatestRequestGuard } from "../utils/latestRequestGuard";
import MinhasDisponibilidades from "../components/drso/MinhasDisponibilidades.jsx";
import VoluntariarMeDRSO from "../components/drso/VoluntariarMeDRSO.jsx";
import VARGeralDRSO from "../components/drso/VARGeralDRSO.jsx";
import ResultadosServicosDRSO from "../components/drso/ResultadosServicosDRSO.jsx";
import EscalasWorkspaceDRSO from "../components/drso/EscalasWorkspaceDRSO.jsx";
import DisponibilidadesGerenciaDRSO from "../components/drso/DisponibilidadesGerenciaDRSO.jsx";
import MeusServicosDRSO from "../components/drso/MeusServicosDRSO.jsx";
import PreVARGeralDRSO from "../components/drso/PreVARGeralDRSO.jsx";
import { compararAntiguidadePolicial, filtrarPoliciaisPorBusca, normalizarTextoPolicial } from "../utils/hierarquiaPolicial.js";

const DADOS_DRSO_VAZIOS = { escalas: [], voluntarios: [], policiais: [], viaturas: [], permissoes: { gerenciar: false } };

const dataPartesHoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
const hojeISO = `${dataPartesHoje.find(p=>p.type==="year").value}-${dataPartesHoje.find(p=>p.type==="month").value}-${dataPartesHoje.find(p=>p.type==="day").value}`;
const mesAtual = hojeISO.slice(0, 7);
const dataBR = (v) => v ? String(v).split("-").reverse().join("/") : "—";
const horaBR = (v) => String(v || "").slice(0,5);
const chavePolicialDRSO = (id, externo = false) => `${externo ? "externo" : "local"}:${id}`;
const chaveVinculoDRSO = (v) => v.chave_policial || chavePolicialDRSO(v.policial_externo_id || v.policial_id, Boolean(v.policial_externo_id));

export default function DRSO() {
  const [mes, setMes] = useState(mesAtual);
  const mesAtualRef = useRef(mes);
  mesAtualRef.current = mes;
  const [diaSelecionado, setDiaSelecionado] = useState(hojeISO);
  const [aba, setAba] = useState("escalas");
  const [revisaoVar, setRevisaoVar] = useState(0);
  const referenciasAbas = useRef({});
  const [dadosArmazenados, setDadosArmazenados] = useState(DADOS_DRSO_VAZIOS);
  const [mesCarregado, setMesCarregado] = useState("");
  const dados = mesCarregado === mes ? dadosArmazenados : DADOS_DRSO_VAZIOS;
  const setDados = (atualizar) => setDadosArmazenados((anterior) => {
    if (mesCarregado !== mes) return anterior;
    return typeof atualizar === "function" ? atualizar(anterior) : atualizar;
  });
  const [carregando, setCarregando] = useState(true);
  const [atualizando, setAtualizando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [erroConsultaMes, setErroConsultaMes] = useState({ mes: "", mensagem: "" });
  const [carregandoViaturas, setCarregandoViaturas] = useState(false);
  const [viaturasCarregadas, setViaturasCarregadas] = useState(false);
  const [erroViaturas, setErroViaturas] = useState("");
  const [sucesso, setSucesso] = useState("");
  const [baixandoExcel, setBaixandoExcel] = useState(false);
  const [sucessoExcel, setSucessoExcel] = useState(false);
  const [formAberto, setFormAberto] = useState(false);
  const [escalaEditandoId, setEscalaEditandoId] = useState(null);
  const [externoFormAberto, setExternoFormAberto] = useState(false);
  const [areaSelecionada, setAreaSelecionada] = useState("");
  const [localOutroRascunho, setLocalOutroRascunho] = useState("");
  const [areasSelecionadas, setAreasSelecionadas] = useState([]);
  const [areasExpandidas, setAreasExpandidas] = useState([]);
  const [externoForm, setExternoForm] = useState({ nome_completo:"", nome_guerra:"", matricula:"", numeral:"", posto_graduacao:"Soldado", unidade_origem:"", tipo:"policial" });
  const [policialDireto, setPolicialDireto] = useState({});
  const [viaturas, setViaturas] = useState([]);
  const [consultaMes] = useState(() => createLatestRequestGuard());
  const [consultaViaturas] = useState(() => createLatestRequestGuard());
  const [regrasEscalaBase, setRegrasEscalaBase] = useState({});
  const [form, setForm] = useState({ data_servico: "", horario_inicio: "06:00", horario_fim: "12:00", local: "", viatura: "", viaturaOutra: "", vagas: 3, observacoes: "", regra_composicao: true, excecao_soldados: false, equipe_oficial: true, compulsoria: false });
  const carregandoMes = carregando || (mesCarregado !== mes && erroConsultaMes.mes !== mes);
  const carregar = useCallback(async () => {
    const mesConsultado = mes;
    const resultado = await consultaMes.run(() => listarDrso(mesConsultado), {
      onSuccess: (resultadoConsulta) => {
        setDadosArmazenados(resultadoConsulta);
        setMesCarregado(mesConsultado);
        setErroConsultaMes({ mes: "", mensagem: "" });
        setErro("");
      },
      onError: (error) => {
        const mensagem = error.message || "Não foi possível carregar as escalas DRSO.";
        setErroConsultaMes({ mes: mesConsultado, mensagem });
        setErro(mensagem);
      },
      onSettled: () => setCarregando(false),
    });
    return resultado.status === "success";
  }, [mes, consultaMes]);
  const atualizarManualmente = async () => { setAtualizando(true); setSucesso(""); try { if (await carregar()) { setRevisaoVar((atual) => atual + 1); setSucesso("Dados atualizados."); } } finally { setAtualizando(false); } };
  useEffect(() => {
    void carregar();
    return () => consultaMes.invalidate();
  }, [carregar, consultaMes]);
  useEffect(() => {
    if (!dados.permissoes.gerenciar) {
      consultaViaturas.invalidate();
      setCarregandoViaturas(false);
      setViaturasCarregadas(false);
      setViaturas([]);
      setErroViaturas("");
      return undefined;
    }
    setCarregandoViaturas(true);
    void consultaViaturas.run(listarViaturas, {
      onSuccess: (resultado) => {
        setViaturas((resultado.viaturas || []).filter((viatura) => viatura.ativo !== false && viatura.situacao === "operando"));
        setViaturasCarregadas(true);
        setErroViaturas("");
      },
      onError: (error) => {
        setViaturas([]);
        setViaturasCarregadas(false);
        setErroViaturas(error.message || "Não foi possível carregar as viaturas operacionais.");
      },
      onSettled: () => setCarregandoViaturas(false),
    });
    return () => consultaViaturas.invalidate();
  }, [consultaViaturas, dados.permissoes.gerenciar]);
  const policiaisPorChave = useMemo(() => new Map(dados.policiais.map(p => [chavePolicialDRSO(p.id, p.origem_efetivo === "externo"), p])), [dados.policiais]);
  const policialDoVinculo = (v) => policiaisPorChave.get(chaveVinculoDRSO(v)) || { nome_exibicao: v.nome_exibicao };
  const funcoesPorEscala = useCallback((escalaId) => {
    const equipe = dados.voluntarios.filter(v => v.escala_id === escalaId && v.status === "selecionado");
    const ordenados = equipe.map(v => ({ ...v, policial: policiaisPorChave.get(chaveVinculoDRSO(v)) })).sort((a,b) => compararAntiguidadePolicial(a.policial,b.policial));
    const funcoes = new Map();
    if (!ordenados.length) return funcoes;
    // O mais antigo é sempre comandante, independentemente da função salva anteriormente.
    funcoes.set(chaveVinculoDRSO(ordenados[0]), "Comandante");
    if (ordenados.length >= 3) {
      const motorista = ordenados.at(-1);
      const patrulheiro = ordenados.at(-2);
      const modernos = [patrulheiro, motorista];
      const funcoesAtuais = modernos.map(v => v.funcao);
      const validas = funcoesAtuais.map((funcao, i) => ["Patrulheiro", "Motorista"].includes(funcao) && !funcoesAtuais.some((outra, j) => j !== i && outra === funcao) ? funcao : null);
      const primeira = validas[0] || (validas[1] === "Patrulheiro" ? "Motorista" : "Patrulheiro");
      const segunda = validas[1] || (primeira === "Patrulheiro" ? "Motorista" : "Patrulheiro");
      funcoes.set(chaveVinculoDRSO(modernos[0]), primeira);
      funcoes.set(chaveVinculoDRSO(modernos[1]), segunda);
    } else if (ordenados.length === 2) {
      funcoes.set(chaveVinculoDRSO(ordenados[1]), ordenados[1].funcao === "Motorista" ? "Motorista" : "Patrulheiro");
    }
    return funcoes;
  }, [dados.voluntarios, policiaisPorChave]);
  const policiaisEncontrados = (termo) => {
    const busca = normalizarTextoPolicial(termo);
    if (!busca) return [];
    return filtrarPoliciaisPorBusca(dados.policiais, { busca })
      .slice(0, 8);
  };
  const nomeViatura = (v) => [v?.identificacao, v?.placa].filter(Boolean).join(" · ");
  const macroareas = dados.areas_operacao || [];
  const idsMacroIntegrais = new Set(areasSelecionadas.filter(item => !item.microarea_id).map(item => item.macroarea_id));
  const idsMicroSelecionadas = new Set(areasSelecionadas.filter(item => item.microarea_id).map(item => item.microarea_id));
  const macroareaParcial = (macroarea) => !idsMacroIntegrais.has(macroarea.id) && (macroarea.microareas_operacao || []).some(micro => idsMicroSelecionadas.has(micro.id));
  const alternarMacroarea = (macroarea, selecionar) => setAreasSelecionadas(atual => [
    ...atual.filter(item => item.macroarea_id !== macroarea.id),
    ...(selecionar && macroarea.ativa ? [{ macroarea_id: macroarea.id, microarea_id: null }] : []),
  ]);
  const alternarMicroarea = (macroarea, microarea, selecionar) => setAreasSelecionadas(atual => {
    const atuaisDoGrupo = atual.filter(item => item.macroarea_id === macroarea.id);
    const haviaIntegral = atuaisDoGrupo.some(item => !item.microarea_id);
    let ids = haviaIntegral
      ? (macroarea.microareas_operacao || []).filter(item => item.ativa).map(item => item.id)
      : atuaisDoGrupo.filter(item => item.microarea_id).map(item => item.microarea_id);
    ids = selecionar ? [...new Set([...ids, microarea.id])] : ids.filter(id => id !== microarea.id);
    const microareasAtivas = (macroarea.microareas_operacao || []).filter(item => item.ativa);
    const todosMarcados = microareasAtivas.length > 0 && microareasAtivas.every(item => ids.includes(item.id));
    return [
      ...atual.filter(item => item.macroarea_id !== macroarea.id),
      ...(todosMarcados ? [{ macroarea_id: macroarea.id, microarea_id: null }] : ids.map(id => ({ macroarea_id: macroarea.id, microarea_id: id }))),
    ];
  });
  const alternarTodasAreas = (selecionar) => setAreasSelecionadas(atual => {
    const inativas = atual.filter(item => !macroareas.find(macro => macro.id === item.macroarea_id)?.ativa);
    const ativas = selecionar ? macroareas.filter(macro => macro.ativa).map(macro => ({ macroarea_id: macro.id, microarea_id: null })) : [];
    return [...inativas, ...ativas];
  });
  const rotuloAreas = (escala) => {
    const vinculadas = escala.areas_selecionadas || [];
    if (!vinculadas.length) return escala.local || "—";
    const nomesMacro = [...new Set(vinculadas.map(item => item.macroarea?.nome).filter(Boolean))];
    return [...nomesMacro, escala.area_manual].filter(Boolean).join(" · ") || escala.local || "—";
  };
  const notaMicroareasParciais = (escala) => {
    const porMacro = new Map();
    for (const item of escala.areas_selecionadas || []) {
      if (!item.microarea_id || !item.microarea?.nome) continue;
      const macro = item.macroarea?.nome || "Macroárea";
      if (!porMacro.has(macro)) porMacro.set(macro, []);
      porMacro.get(macro).push(item.microarea.nome);
    }
    return [...porMacro].map(([macro, micros]) => `${macro}: ${micros.join(", ")}`).join("; ");
  };
  const abrirEdicaoEscala = (escala) => {
    const viaturaCadastrada = viaturas.some(item => nomeViatura(item) === escala.viatura);
    setAreasSelecionadas((escala.areas_selecionadas || []).map(area => ({ macroarea_id: area.macroarea_id, microarea_id: area.microarea_id })));
    setAreasExpandidas([...new Set((escala.areas_selecionadas || []).filter(area => area.microarea_id).map(area => area.macroarea_id))]);
    setAreaSelecionada(escala.area_manual ? "__outro__" : "");
    setLocalOutroRascunho(escala.area_manual || "");
    setRegrasEscalaBase(escala.regras && typeof escala.regras === "object" ? escala.regras : {});
    setForm({
      data_servico: escala.data_servico || "",
      horario_inicio: horaBR(escala.horario_inicio),
      horario_fim: horaBR(escala.horario_fim),
      local: escala.local || "",
      viatura: viaturaCadastrada ? escala.viatura : "__outra__",
      viaturaOutra: viaturaCadastrada ? "" : escala.viatura || "",
      vagas: escala.vagas || 1,
      observacoes: escala.observacoes || "",
      regra_composicao: escala.regras?.composicao_hierarquica !== false,
      excecao_soldados: escala.regras?.excecao_equipe_soldados === true,
      equipe_oficial: escala.regras?.escolha_equipe_oficial !== false,
      compulsoria: escala.regras?.compulsoria === true,
    });
    setEscalaEditandoId(escala.id);
    setFormAberto(true);
  };
  const iniciarNovaEscala = (dataPreselecionada = diaSelecionado) => {
    setEscalaEditandoId(null);
    setAreaSelecionada("");
    setLocalOutroRascunho("");
    setAreasSelecionadas([]);
    setAreasExpandidas([]);
    setRegrasEscalaBase({});
    setForm({ data_servico: dataPreselecionada || "", horario_inicio: "06:00", horario_fim: "12:00", local: "", viatura: "", viaturaOutra: "", vagas: 3, observacoes: "", regra_composicao: true, excecao_soldados: false, equipe_oficial: true, compulsoria: false });
    setFormAberto(true);
  };
  const voluntariosPorEscala = (id) => dados.voluntarios.filter(v => v.escala_id === id);
  const escalasVisiveis = dados.escalas;
  const aplicarAtualizacaoLocal = (body, resultado) => {
    if (body.acao === "escalar_diretamente" && resultado?.vinculo) {
      const vinculo = resultado.vinculo;
      const externoVinculo = Boolean(vinculo.policial_externo_id);
      const pessoaId = vinculo.policial_externo_id || vinculo.policial_id;
      const chave = chavePolicialDRSO(pessoaId, externoVinculo);
      const policial = policiaisPorChave.get(chave);
      const atualizado = { ...vinculo, chave_policial: chave, is_externo: externoVinculo, nome_exibicao: policial?.nome_exibicao || "Policial" };
      setDados(prev => ({ ...prev, voluntarios: [...prev.voluntarios.filter(v => v.id !== vinculo.id && !(v.escala_id === vinculo.escala_id && chaveVinculoDRSO(v) === chave)), atualizado] }));
      return true;
    }
    if (body.acao === "remover_inclusao_direta" && resultado?.vinculo_id) {
      setDados(prev => ({ ...prev, voluntarios: prev.voluntarios.filter(v => v.id !== resultado.vinculo_id) }));
      return true;
    }
    if ((body.acao === "reabrir_escala" || body.acao === "fechar_escala") && resultado?.escala) {
      setDados(prev => {
        const voluntariosPorId = new Map(prev.voluntarios.map(v => [v.id, v]));
        const atualizadosPorId = new Map((resultado.voluntarios || []).map(v => [v.id, v]));
        const voluntariosAtualizados = resultado.voluntarios
          ? [...prev.voluntarios.map(v => atualizadosPorId.has(v.id) ? { ...v, ...atualizadosPorId.get(v.id) } : v), ...resultado.voluntarios.filter(v => !voluntariosPorId.has(v.id))]
          : prev.voluntarios;
        return { ...prev, escalas: prev.escalas.map(e => e.id === resultado.escala.id ? { ...e, ...resultado.escala } : e), voluntarios: voluntariosAtualizados };
      });
      return true;
    }
    return false;
  };
  const aplicarAtualizacaoVarLocal = (body, resultado) => {
    setDados((prev) => {
      if (body.acao === "selecionar_disponibilidade") {
        const disponibilidade = [...(prev.var_disponibilidades || []), ...(prev.disponibilidades || [])]
          .find((item) => item.id === body.disponibilidade_id);
        if (!disponibilidade) return prev;
        const pessoaId = disponibilidade.policial_externo_id || disponibilidade.policial_id;
        const externo = Boolean(disponibilidade.policial_externo_id);
        const idVinculo = resultado?.vinculo_id || `var-${disponibilidade.id}`;
        const novoVinculo = {
          id: idVinculo,
          escala_id: body.escala_id,
          policial_id: externo ? null : pessoaId,
          policial_externo_id: externo ? pessoaId : null,
          disponibilidade_id: disponibilidade.id,
          status: "selecionado",
          origem: "voluntariado",
          modalidade_servico: "VOLUNTARIA",
          realizacao_status: "LEGADO_NAO_CONFIRMADO",
        };
        const atualizarDisponibilidades = (lista = []) => lista.map((item) => item.id === disponibilidade.id
          ? { ...item, situacao: "SELECIONADA", escala_id: body.escala_id }
          : item);
        const semDuplicata = (lista = []) => [...lista.filter((item) => item.id !== idVinculo), novoVinculo];
        return {
          ...prev,
          disponibilidades: atualizarDisponibilidades(prev.disponibilidades),
          var_disponibilidades: atualizarDisponibilidades(prev.var_disponibilidades),
          voluntarios: semDuplicata(prev.voluntarios),
          var_voluntarios: semDuplicata(prev.var_voluntarios),
        };
      }
      if (body.acao === "selecionar_voluntario") {
        const novoStatus = body.selecionar ? "selecionado" : "voluntario";
        const vinculoAtual = (prev.var_voluntarios || prev.voluntarios || []).find((item) =>
          item.escala_id === body.escala_id
            && (item.policial_id === body.policial_id || item.policial_externo_id === body.policial_id));
        const disponibilidadeId = !body.selecionar ? vinculoAtual?.disponibilidade_id : null;
        const atualizarVinculos = (lista = []) => lista.map((item) =>
          item.escala_id === body.escala_id
            && (item.policial_id === body.policial_id || item.policial_externo_id === body.policial_id)
            ? { ...item, status: novoStatus, ...(disponibilidadeId ? { disponibilidade_id: null } : {}) }
            : item);
        const reabrirDisponibilidade = (lista = []) => disponibilidadeId
          ? lista.map((item) => item.id === disponibilidadeId ? { ...item, situacao: "DISPONIVEL", escala_id: null } : item)
          : lista;
        return {
          ...prev,
          disponibilidades: reabrirDisponibilidade(prev.disponibilidades),
          var_disponibilidades: reabrirDisponibilidade(prev.var_disponibilidades),
          voluntarios: atualizarVinculos(prev.voluntarios),
          var_voluntarios: atualizarVinculos(prev.var_voluntarios),
        };
      }
      return prev;
    });
  };
  const executarVar = async (body) => {
    const mesOperacao = mes;
    const resultado = await acaoDrso(body);
    if (mesAtualRef.current === mesOperacao) aplicarAtualizacaoVarLocal(body, resultado);
    return resultado;
  };
  const executar = async (body, mensagem) => { setEnviando(true); setErro(""); setSucesso(""); try { const resultado = await acaoDrso(body); setRevisaoVar((atual) => atual + 1); setSucesso(mensagem); if (!aplicarAtualizacaoLocal(body, resultado)) await carregar(); return resultado; } catch(e) { setErro(e.message); return null; } finally { setEnviando(false); } };
  const salvarEscala = async (e) => {
    e.preventDefault();
    const nomesMacroSelecionadas = [...new Set(areasSelecionadas.map(item => macroareas.find(macro => macro.id === item.macroarea_id)?.nome).filter(Boolean))];
    const areaManual = areaSelecionada === "__outro__" ? localOutroRascunho.trim() : "";
    const localCompatibilidade = [...nomesMacroSelecionadas, areaManual].filter(Boolean).join(" · ") || form.local.trim();
    if (!localCompatibilidade) {
      setErro("Selecione ao menos uma área cadastrada ou informe um local em “Outro”.");
      return;
    }
    const dadosEscala = {
      data_servico: form.data_servico,
      horario_inicio: form.horario_inicio,
      horario_fim: form.horario_fim,
      local: localCompatibilidade,
      area_manual: areaManual || null,
      areas: areasSelecionadas,
      viatura: form.viatura === "__outra__" ? form.viaturaOutra.trim() : form.viatura,
      vagas: Number(form.vagas),
      observacoes: form.observacoes,
      regras: { ...regrasEscalaBase, composicao_hierarquica: form.regra_composicao, excecao_equipe_soldados: form.excecao_soldados, escolha_equipe_oficial: form.equipe_oficial, compulsoria: form.compulsoria },
    };
    const editando = Boolean(escalaEditandoId);
    const resultado = await executar(editando ? { acao: "atualizar_escala", escala_id: escalaEditandoId, ...dadosEscala } : { acao: "criar_escala", ...dadosEscala }, editando ? "Escala atualizada." : "Escala cadastrada.");
    if (!resultado) return;
    setForm(prev => ({ ...prev, compulsoria: false }));
    setFormAberto(false);
    setEscalaEditandoId(null);
    if (editando && dadosEscala.data_servico.slice(0, 7) !== mes) {
      setMes(dadosEscala.data_servico.slice(0, 7));
    }
  };
  const criarExterno = async (e) => { e.preventDefault(); const resultado = await executar({acao:"criar_policial_externo",...externoForm}, "Cadastro criado; o Master deverá provisionar a credencial."); if (!resultado) return; setExternoForm({nome_completo:"",nome_guerra:"",matricula:"",numeral:"",posto_graduacao:"Soldado",unidade_origem:"",tipo:"policial"}); setExternoFormAberto(false); };
  const usuarioLogado = (()=>{try{return JSON.parse(localStorage.getItem("log2cia_user")||"{}")}catch{return {}}})();
  const externo = usuarioLogado.tipo_acesso === "drso_externo" || dados.permissoes.externo;
  const podeAcoesPessoais = externo || usuarioLogado.modo_acesso === "policial";
  const exportarEscalasFechadas = async () => {
    if (baixandoExcel || externo) return;
    setBaixandoExcel(true);
    setSucessoExcel(false);
    setErro("");
    setSucesso("");
    try {
      await new Promise(resolve => setTimeout(resolve, 0));
      const escalasFechadas = escalasVisiveis
        .filter(escala => escala.status === "fechada")
        .slice()
        .sort((a, b) => `${a.data_servico}|${a.horario_inicio}|${a.local || ""}|${a.id}`.localeCompare(`${b.data_servico}|${b.horario_inicio}|${b.local || ""}|${b.id}`));
      if (!escalasFechadas.length) throw new Error("Não há escalas fechadas no período exibido para exportar.");

      const paletaEscalas = ["E2F0D9", "DDEBF7", "FFF2CC", "E4DFEC", "FCE4D6", "D9EAD3", "CFE2F3", "F4CCCC"];
      const coresPorEscala = new Map(escalasFechadas.map((escala, indice) => [escala.id, paletaEscalas[indice % paletaEscalas.length]]));
      const linhas = [];
      for (const escala of escalasFechadas) {
        const equipe = voluntariosPorEscala(escala.id)
          .filter(vinculo => vinculo.status === "selecionado")
          .slice()
          .sort((a, b) => {
            const policialA = policiaisPorChave.get(chaveVinculoDRSO(a));
            const policialB = policiaisPorChave.get(chaveVinculoDRSO(b));
            return compararAntiguidadePolicial(policialA, policialB);
          });
        for (const vinculo of equipe) {
          const policial = policiaisPorChave.get(chaveVinculoDRSO(vinculo)) || {};
          linhas.push({ escala, vinculo, policial });
        }
      }
      if (!linhas.length) throw new Error("As escalas fechadas do período não têm participantes selecionados para exportar.");

      const agora = new Date();
      const perfilEmissor = dados.policiais.find(policial => policial.id === dados.usuario_id) || usuarioLogado;
      const emissor = [
        perfilEmissor?.posto_graduacao || perfilEmissor?.posto || perfilEmissor?.graduacao,
        perfilEmissor?.numeral || perfilEmissor?.numero || perfilEmissor?.numero_operacional,
        perfilEmissor?.nome_guerra || perfilEmissor?.nome_de_guerra || perfilEmissor?.nome_completo,
        perfilEmissor?.matricula,
      ].filter(Boolean).join(" - ") || "Usuário autenticado não identificado";
      const cabecalhos = ["ORD.", "POSTO/GRAD.", "MATRÍCULA", "NUMERAL", "NOME", "FUNÇÃO"];
      const planilha = [
        ["LOG2CIA — RELATÓRIO DE ESCALAS DRSO FECHADAS"],
        [`Emitido em: ${agora.toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" })} às ${agora.toLocaleTimeString("pt-BR", { timeZone: "America/Fortaleza" })}`],
        [`Emitido por: ${emissor}`],
        [`Período exibido: ${mes}`],
      ];
      const linhasDeEquipe = [];
      const ordemPorEscala = new Map();
      let escalaAtualId = null;
      for (const registro of linhas) {
        const { escala, vinculo, policial } = registro;
        if (escala.id !== escalaAtualId) {
          escalaAtualId = escala.id;
          const identificacaoEquipe = [
            escala.viatura,
            rotuloAreas(escala),
            dataBR(escala.data_servico),
            `${horaBR(escala.horario_inicio)} às ${horaBR(escala.horario_fim)}`,
          ].filter(Boolean).join(" – ");
          linhasDeEquipe.push({ tipo: "titulo", escala, valores: [identificacaoEquipe] });
          const notaAreas = notaMicroareasParciais(escala);
          if (notaAreas) linhasDeEquipe.push({ tipo: "nota", escala, valores: [`Microáreas selecionadas: ${notaAreas}`] });
          linhasDeEquipe.push({ tipo: "cabecalho", escala, valores: cabecalhos });
        }
        const ordem = (ordemPorEscala.get(escala.id) || 0) + 1;
        ordemPorEscala.set(escala.id, ordem);
        linhasDeEquipe.push({
          tipo: "policial",
          escala,
          valores: [
            ordem,
            policial.posto_graduacao || "—",
            policial.matricula || "—",
            policial.numeral || "—",
            policial.nome_guerra || policial.nome_completo || vinculo.nome_exibicao || "Policial",
            vinculo.funcao || "—",
          ],
        });
      }
      const linhaDadosInicial = planilha.length;
      planilha.push(...linhasDeEquipe.map(item => item.valores));
      const ws = XLSX.utils.aoa_to_sheet(planilha);
      const ultimaColuna = cabecalhos.length - 1;
      ws["!merges"] = [0, 1, 2, 3, ...linhasDeEquipe.flatMap((item, indice) => ["titulo", "nota"].includes(item.tipo) ? [linhaDadosInicial + indice] : [])]
        .map(r => ({ s: { r, c: 0 }, e: { r, c: ultimaColuna } }));
      ws["!cols"] = [8, 20, 18, 14, 28, 18].map(wch => ({ wch }));
      ws["A1"].s = { font: { bold: true, sz: 14, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "1F4E78" } }, alignment: { horizontal: "center", vertical: "center" } };
      for (let linha = 1; linha <= 3; linha += 1) ws[`A${linha + 1}`].s = { font: { bold: linha === 2, color: { rgb: "334155" } }, alignment: { vertical: "center" } };
      linhasDeEquipe.forEach((item, indice) => {
        const linhaPlanilha = linhaDadosInicial + indice;
        const cor = coresPorEscala.get(item.escala.id);
        if (item.tipo === "cabecalho") {
          for (let coluna = 0; coluna <= ultimaColuna; coluna += 1) {
            ws[XLSX.utils.encode_cell({ r: linhaPlanilha, c: coluna })].s = {
              font: { bold: true, color: { rgb: "FFFFFF" } },
              fill: { fgColor: { rgb: "475569" } },
              alignment: { horizontal: "center", vertical: "center", wrapText: true },
              border: { bottom: { style: "thin", color: { rgb: "FFFFFF" } } },
            };
          }
          return;
        }
        if (item.tipo === "titulo" || item.tipo === "nota") {
          ws[XLSX.utils.encode_cell({ r: linhaPlanilha, c: 0 })].s = {
            font: { bold: item.tipo === "titulo", italic: item.tipo === "nota", color: { rgb: "0F172A" } },
            fill: { fgColor: { rgb: cor } },
            alignment: { horizontal: "center", vertical: "center", wrapText: true },
            border: { top: { style: "thin", color: { rgb: "64748B" } }, bottom: { style: "thin", color: { rgb: "64748B" } } },
          };
          return;
        }
        for (let coluna = 0; coluna <= ultimaColuna; coluna += 1) {
          const celula = XLSX.utils.encode_cell({ r: linhaPlanilha, c: coluna });
          ws[celula].s = {
            font: coluna === 5 ? { bold: true, color: { rgb: "1E3A8A" } } : undefined,
            fill: { fgColor: { rgb: cor } },
            alignment: { horizontal: "center", vertical: "center", wrapText: true },
            border: { bottom: { style: "thin", color: { rgb: "FFFFFF" } } },
          };
        }
      });
      ws["!rows"] = [{ hpt: 24 }, { hpt: 20 }, { hpt: 20 }, { hpt: 20 }, { hpt: 8 }, ...linhasDeEquipe.map(item => ({ hpt: item.tipo === "cabecalho" ? 24 : item.tipo === "titulo" ? 22 : item.tipo === "nota" ? 20 : 20 }))];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Escalas DRSO");
      const dataArquivo = agora.toLocaleDateString("en-CA", { timeZone: "America/Fortaleza" });
      XLSX.writeFile(wb, `relatorio_escalas_drso_fechadas_${dataArquivo}.xlsx`);
      setSucesso("Relatório Excel das escalas fechadas baixado.");
      setSucessoExcel(true);
      setTimeout(() => setSucessoExcel(false), 3000);
    } catch (e) {
      setErro(e.message || "Não foi possível gerar ou baixar o relatório Excel.");
    } finally {
      setBaixandoExcel(false);
    }
  };
  const abasDrso = [
    ["escalas", "Escalas"],
    ...(podeAcoesPessoais || dados.permissoes.gerenciar ? [["disponibilidades", "Disponibilidades"]] : []),
    ...(podeAcoesPessoais || dados.permissoes.gerenciar ? [["servicos", "Serviços realizados"]] : []),
    ...(dados.permissoes.consultar_pre_var ? [["pre_var", "Pré-VAR"]] : []),
    ...(dados.permissoes.consultar_var ? [["var", "VAR geral"]] : []),
  ];
  const abaAtualDrso = abasDrso.some(([id]) => id === aba) ? aba : "escalas";
  const ativarAbaPorTecla = (evento, indice) => {
    const proximo = evento.key === "ArrowRight" ? (indice + 1) % abasDrso.length : evento.key === "ArrowLeft" ? (indice + abasDrso.length - 1) % abasDrso.length : evento.key === "Home" ? 0 : evento.key === "End" ? abasDrso.length - 1 : -1;
    if (proximo < 0) return;
    evento.preventDefault();
    const id = abasDrso[proximo][0];
    setAba(id);
    referenciasAbas.current[id]?.focus();
  };

  return <div className="space-y-4">
    <header className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 drso-dark:border-slate-700 drso-dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div><h1 className="mt-1 text-2xl font-bold text-slate-900 drso-dark:text-slate-100">DRSO</h1><p className="mt-1 text-sm text-slate-500">Disponibilidades, escalas e serviços.</p></div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={atualizarManualmente} disabled={carregandoMes || baixandoExcel || atualizando} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-60 drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100"><RefreshCw aria-hidden="true" className={`h-4 w-4 ${atualizando ? "animate-spin" : ""}`} />{atualizando ? "Atualizando…" : "Atualizar"}</button>
        {!externo && !podeAcoesPessoais && <button type="button" onClick={exportarEscalasFechadas} disabled={carregandoMes || baixandoExcel} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-sm font-semibold text-emerald-800 disabled:cursor-not-allowed disabled:opacity-60">{baixandoExcel ? <RefreshCw aria-hidden="true" className="h-4 w-4 animate-spin" /> : sucessoExcel ? <CheckCircle2 aria-hidden="true" className="h-4 w-4" /> : <FileSpreadsheet aria-hidden="true" className="h-4 w-4" />}{baixandoExcel ? "Gerando…" : sucessoExcel ? "Relatório baixado" : "Exportar escalas fechadas"}</button>}
        {dados.permissoes.gerenciar && <details className="group relative"><summary className="flex min-h-11 cursor-pointer list-none items-center rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100">Efetivo externo</summary><div className="absolute right-0 z-40 mt-1 w-56 rounded-xl border border-slate-200 bg-white p-1 shadow-xl drso-dark:border-slate-700 drso-dark:bg-slate-900"><button type="button" onClick={() => { setAba("escalas"); setExternoFormAberto(true); }} className="block min-h-11 w-full rounded-lg px-3 text-left text-sm hover:bg-slate-50 drso-dark:text-slate-100 drso-dark:hover:bg-slate-800">Cadastrar policial externo</button><Link to="/drso/efetivo-externo" className="flex min-h-11 items-center rounded-lg px-3 text-sm hover:bg-slate-50 drso-dark:text-slate-100 drso-dark:hover:bg-slate-800">Gerenciar efetivo externo</Link></div></details>}
      </div>
    </header>
    {podeAcoesPessoais && <VoluntariarMeDRSO aoSelecionarData={(data) => { const periodo = data.slice(0, 7); if (periodo && periodo !== mes) setMes(periodo); }} atualizar={(periodo) => { if (periodo === mes) return carregar(); setMes(periodo); return true; }} />}
    {erro && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{erro}</div>}
    {dados.permissoes.gerenciar && erroViaturas && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{erroViaturas}</div>}
    {sucesso && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{sucesso}</div>}
    {externoFormAberto && dados.permissoes.gerenciar && <form onSubmit={criarExterno} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3"><div className="flex items-center justify-between"><h2 className="font-bold">Cadastrar policial externo para DRSO</h2><button type="button" onClick={()=>setExternoFormAberto(false)}><X className="h-4 w-4"/></button></div><div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"><label className="text-sm">Nome completo<input required value={externoForm.nome_completo} onChange={e=>setExternoForm({...externoForm,nome_completo:e.target.value})} className="mt-1 w-full rounded-lg border p-2"/></label><label className="text-sm">Nome de guerra<input required value={externoForm.nome_guerra} onChange={e=>setExternoForm({...externoForm,nome_guerra:e.target.value})} className="mt-1 w-full rounded-lg border p-2"/></label><label className="text-sm">Matrícula (login)<input required value={externoForm.matricula} onChange={e=>setExternoForm({...externoForm,matricula:e.target.value})} className="mt-1 w-full rounded-lg border p-2"/></label><label className="text-sm">Numeral<input value={externoForm.numeral} onChange={e=>setExternoForm({...externoForm,numeral:e.target.value})} className="mt-1 w-full rounded-lg border p-2"/></label><label className="text-sm">Posto/graduação<select required value={externoForm.posto_graduacao} onChange={e=>setExternoForm({...externoForm,posto_graduacao:e.target.value})} className="mt-1 w-full rounded-lg border p-2">{["Soldado","Cabo","3º Sargento","2º Sargento","1º Sargento","Subtenente","Aspirante a Oficial","2º Tenente","1º Tenente","Capitão","Major","Tenente-Coronel","Coronel"].map(x=><option key={x}>{x}</option>)}</select></label><label className="text-sm">Unidade de origem<input required value={externoForm.unidade_origem} onChange={e=>setExternoForm({...externoForm,unidade_origem:e.target.value})} className="mt-1 w-full rounded-lg border p-2"/></label><label className="text-sm">Categoria<select value={externoForm.tipo} onChange={e=>setExternoForm({...externoForm,tipo:e.target.value})} className="mt-1 w-full rounded-lg border p-2"><option value="policial">Policial externo</option><option value="oficial">Oficial externo</option></select></label></div><p className="text-xs text-slate-500">O cadastro não cria credencial. O Master fará o provisionamento e entregará a senha temporária ao usuário; a troca será obrigatória no primeiro acesso.</p><div className="flex justify-end"><button disabled={enviando} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white">Cadastrar conta externa</button></div></form>}
    <div role="tablist" aria-label="Seções do DRSO" className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm drso-dark:border-slate-700 drso-dark:bg-slate-900">
      {abasDrso.map(([id, titulo], indice) => <button key={id} ref={(elemento) => { referenciasAbas.current[id] = elemento; }} id={`drso-tab-${id}`} type="button" role="tab" aria-selected={abaAtualDrso === id} aria-controls={`drso-panel-${id}`} tabIndex={abaAtualDrso === id ? 0 : -1} onClick={() => setAba(id)} onKeyDown={(evento) => ativarAbaPorTecla(evento, indice)} className={`min-h-11 shrink-0 rounded-xl px-3 text-sm font-bold transition sm:px-4 ${abaAtualDrso === id ? "bg-blue-700 text-white shadow-sm" : "text-slate-600 hover:bg-slate-50 drso-dark:text-slate-300 drso-dark:hover:bg-slate-800"}`}>{titulo}</button>)}
    </div>
    <div id={`drso-panel-${abaAtualDrso}`} role="tabpanel" aria-labelledby={`drso-tab-${abaAtualDrso}`} tabIndex={0} className="min-w-0 outline-none">
      <div className={abaAtualDrso === "escalas" ? "space-y-3" : "hidden"}>{formAberto && <form onSubmit={salvarEscala} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4"><h2 className="font-bold text-slate-800">{escalaEditandoId ? "Editar escala" : "Cadastrar escala"}</h2><div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
      <label className="text-sm">Data<input required type="date" value={form.data_servico} onChange={e=>setForm({...form,data_servico:e.target.value})} className="mt-1 w-full rounded-lg border p-2"/></label><label className="text-sm">Horário inicial<input required type="time" value={form.horario_inicio} onChange={e=>setForm({...form,horario_inicio:e.target.value})} className="mt-1 w-full rounded-lg border p-2"/></label><label className="text-sm">Horário final<input required type="time" value={form.horario_fim} onChange={e=>setForm({...form,horario_fim:e.target.value})} className="mt-1 w-full rounded-lg border p-2"/></label><fieldset className="text-sm sm:col-span-2 rounded-xl border border-slate-200 p-3"><legend className="px-1 font-medium">Áreas de atuação</legend><div className="mb-2 flex flex-wrap items-center justify-between gap-2"><label className="flex items-center gap-2"><input type="checkbox" checked={macroareas.filter(m=>m.ativa).length>0&&macroareas.filter(m=>m.ativa).every(m=>idsMacroIntegrais.has(m.id))} onChange={e=>alternarTodasAreas(e.target.checked)}/>Selecionar todas as macroáreas</label><span className="text-xs text-slate-500">Áreas inativas já vinculadas são preservadas.</span></div><div className="max-h-64 space-y-2 overflow-y-auto">{macroareas.filter(m=>m.ativa||areasSelecionadas.some(a=>a.macroarea_id===m.id)).map(macro=>{const selecionada=idsMacroIntegrais.has(macro.id);const parcial=macroareaParcial(macro);const microareas=(macro.microareas_operacao||[]).filter(m=>m.ativa||idsMicroSelecionadas.has(m.id));return <div key={macro.id} className="rounded-lg border border-slate-100 bg-slate-50"><div className="flex items-center gap-2 p-2"><button type="button" aria-label={`${areasExpandidas.includes(macro.id)?"Recolher":"Expandir"} ${macro.nome}`} onClick={()=>setAreasExpandidas(atual=>atual.includes(macro.id)?atual.filter(id=>id!==macro.id):[...atual,macro.id])} className="rounded p-1 hover:bg-white">{areasExpandidas.includes(macro.id)?<ChevronDown className="h-4 w-4"/>:<ChevronRight className="h-4 w-4"/>}</button><input type="checkbox" checked={selecionada} ref={el=>{if(el)el.indeterminate=parcial}} disabled={!macro.ativa&&areasSelecionadas.some(a=>a.macroarea_id===macro.id)} onChange={e=>alternarMacroarea(macro,e.target.checked)}/><span className="font-medium">{macro.nome}</span>{!macro.ativa&&<span className="text-xs text-amber-700">Inativa</span>}{parcial&&<span className="text-xs text-slate-500">Seleção parcial</span>}</div>{areasExpandidas.includes(macro.id)&&<div className="space-y-1 border-t bg-white p-2 pl-10">{microareas.map(micro=><label key={micro.id} className="flex items-center gap-2 py-1"><input type="checkbox" checked={selecionada||idsMicroSelecionadas.has(micro.id)} disabled={!macro.ativa||!micro.ativa} onChange={e=>alternarMicroarea(macro,micro,e.target.checked)}/><span>{micro.nome}</span>{!micro.ativa&&<span className="text-xs text-amber-700">Inativa</span>}</label>)}</div>}</div>})}</div><div className="mt-3 border-t pt-3"><label className="flex items-center gap-2"><input type="checkbox" checked={areaSelecionada==="__outro__"} onChange={e=>setAreaSelecionada(e.target.checked?"__outro__":"")}/>Outro</label>{areaSelecionada==="__outro__"&&<input required={areaSelecionada==="__outro__"} value={localOutroRascunho} onChange={e=>setLocalOutroRascunho(e.target.value)} className="mt-2 w-full rounded-lg border p-2" placeholder="Informe outra área de atuação"/>}</div>{escalaEditandoId&&!areasSelecionadas.length&&areaSelecionada!=="__outro__"&&form.local&&<p className="mt-2 text-xs text-slate-500">Escala antiga sem áreas estruturadas. O local registrado será preservado: {form.local}</p>}</fieldset><label className="text-sm">Viatura<select required value={form.viatura} onChange={e=>setForm({...form,viatura:e.target.value,viaturaOutra:""})} className="mt-1 w-full rounded-lg border p-2" aria-busy={carregandoViaturas}><option value="">Selecione a viatura</option>{viaturas.map(v=><option key={v.id} value={nomeViatura(v)}>{nomeViatura(v)}</option>)}{viaturasCarregadas&&viaturas.length===0&&!erroViaturas&&<option disabled value="">Nenhuma viatura operacional disponível</option>}<option value="__outra__">Outra</option></select>{carregandoViaturas&&<Skeleton className="mt-2 h-7 w-full rounded-md"/>}{erroViaturas&&<span role="alert" className="mt-1 block text-xs text-rose-700">{erroViaturas}</span>}{form.viatura === "__outra__" && <input required value={form.viaturaOutra} onChange={e=>setForm({...form,viaturaOutra:e.target.value})} className="mt-2 w-full rounded-lg border p-2" placeholder="Informe o prefixo e a placa da viatura"/>}{viaturasCarregadas&&viaturas.length===0&&!erroViaturas&&<span className="mt-1 block text-xs text-amber-700">Nenhuma viatura operacional disponível no cadastro. Você pode selecionar “Outra”.</span>}</label><label className="text-sm">Quantidade de vagas<input required type="number" min="1" max="100" value={form.vagas} onChange={e=>setForm({...form,vagas:e.target.value})} className="mt-1 w-full rounded-lg border p-2"/></label></div><div className="grid gap-2 sm:grid-cols-2"><label className="flex gap-2 text-sm"><input type="checkbox" checked={form.regra_composicao} onChange={e=>setForm({...form,regra_composicao:e.target.checked})}/>Exigir composição hierárquica da equipe</label><label className="flex gap-2 text-sm"><input type="checkbox" checked={form.excecao_soldados} onChange={e=>setForm({...form,excecao_soldados:e.target.checked})}/>Autorizar exceção: equipe só de soldados</label><label className="flex gap-2 text-sm"><input type="checkbox" checked={form.equipe_oficial} onChange={e=>setForm({...form,equipe_oficial:e.target.checked})}/>Permitir escolha de equipe pelo oficial</label><label className="flex gap-2 text-sm"><input type="checkbox" checked={form.compulsoria} onChange={e=>setForm({...form,compulsoria:e.target.checked})}/>Escala compulsória</label></div><label className="block text-sm">Observações<textarea value={form.observacoes} onChange={e=>setForm({...form,observacoes:e.target.value})} className="mt-1 w-full rounded-lg border p-2" rows="2"/></label><div className="flex justify-end gap-2"><button type="button" onClick={()=>{setFormAberto(false);setEscalaEditandoId(null);}} className="rounded-xl border px-4 py-2 text-sm">Cancelar</button><button disabled={enviando} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white">{enviando?"Salvando...":escalaEditandoId?"Salvar alterações":"Cadastrar escala"}</button></div></form>}<EscalasWorkspaceDRSO escalas={dados.escalas} vinculos={dados.voluntarios} disponibilidades={dados.disponibilidades || []} varDisponibilidades={dados.var_disponibilidades} varVinculos={dados.var_voluntarios} varPoliciais={dados.var_policiais} policiais={dados.policiais} usuarioId={dados.usuario_id} gerenciar={dados.permissoes.gerenciar && !podeAcoesPessoais} pessoal={podeAcoesPessoais} consultarVar={abaAtualDrso === "escalas" && dados.permissoes.consultar_var} consultarPreVar={abaAtualDrso === "escalas" && dados.permissoes.consultar_pre_var} refreshToken={revisaoVar} carregando={carregandoMes} diaSelecionado={diaSelecionado} setDiaSelecionado={(novaData) => { setDiaSelecionado(novaData); if (novaData.slice(0, 7) !== mes) setMes(novaData.slice(0, 7)); }} executando={enviando} executar={executar} executarVar={executarVar} atualizarDados={carregar} editarEscala={abrirEdicaoEscala} iniciarNovaEscala={iniciarNovaEscala} policiaisEncontrados={policiaisEncontrados} policialDireto={policialDireto} setPolicialDireto={setPolicialDireto} funcoesPorEscala={funcoesPorEscala} policialDoVinculo={policialDoVinculo} /></div>
      {abaAtualDrso === "disponibilidades" && (podeAcoesPessoais ? <MinhasDisponibilidades key={mes} periodoInicial={mes} disponibilidades={dados.disponibilidades || []} atualizar={carregar} aoAlterarPeriodo={(periodo) => { if (periodo !== mes) setMes(periodo); }} /> : dados.permissoes.gerenciar ? <DisponibilidadesGerenciaDRSO disponibilidades={dados.disponibilidades || []} policiais={dados.policiais} mes={mes} setMes={setMes} carregando={carregandoMes} /> : null)}
      {abaAtualDrso === "servicos" && (podeAcoesPessoais ? <MeusServicosDRSO escalas={dados.escalas} vinculos={dados.voluntarios} /> : dados.permissoes.gerenciar ? <ResultadosServicosDRSO escalas={dados.escalas} vinculos={dados.voluntarios} policiais={dados.policiais} aoAtualizar={carregar} /> : null)}
      {abaAtualDrso === "var" && dados.permissoes.consultar_var && <VARGeralDRSO />}
      {abaAtualDrso === "pre_var" && dados.permissoes.consultar_pre_var && <PreVARGeralDRSO />}
    </div>
    {enviando && <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[2px]" role="alertdialog" aria-modal="true" aria-live="assertive" aria-label="Operação em andamento"><div className="flex min-w-[250px] flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-white px-8 py-6 text-center shadow-2xl"><LoaderCircle aria-hidden="true" className="h-9 w-9 animate-spin text-blue-600" /><p className="font-semibold text-slate-800">Processando operação…</p><p className="text-sm text-slate-500">Aguarde e não clique novamente.</p></div></div>}
  </div>;
}
