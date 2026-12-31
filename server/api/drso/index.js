import { supabaseAdmin, normalizarRole, respostaErro } from "../_server.js";
import { usuarioDaSessao } from "../auth/_accessMode.js";
import { lerSessao } from "../auth/_session.js";
import { chaveHorarioDisponibilidade, dataIsoDrsoValida, disponibilidadesAtivasDuplicadas, prazoVoluntariedade, rotuloHorarioDisponibilidade, ultimosDrsosRealizados, voluntariedadeBloqueada } from "../../../src/utils/drsoAvailability.js";
import { agregarHorasDrso } from "../../../src/utils/drsoVar.js";
import { podeVerTotaisOficiaisVar } from "../../../src/utils/drsoVarPermissions.js";
import { compararAntiguidadePolicial, ehPostoOficial, policialCorrespondeBusca } from "../../../src/utils/hierarquiaPolicial.js";
import { filtrarDisponibilidadesParaNovaOperacao, filtrarPoliciaisElegiveisParaNovaOperacao, policialElegivelParaNovaOperacao, policialTransferido } from "../../../src/utils/efetivoAtual.js";
const ehEscalante = (usuario) => usuario?.drso_escalante === true && normalizarRole(usuario) === "p1";
const podeGerenciar = (usuario) => normalizarRole(usuario) === "master" || usuario?.is_master === true || ehEscalante(usuario);
const txt = (v) => typeof v === "string" ? v.trim() : "";
const validarPayloadAreas = (valor) => {
  if (!Array.isArray(valor)) return null;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const areas = [];
  const vistos = new Set();
  for (const item of valor) {
    if (!item || !uuid.test(String(item.macroarea_id || ""))) return null;
    const microareaId = item.microarea_id == null || item.microarea_id === "" ? null : String(item.microarea_id);
    if (microareaId !== null && !uuid.test(microareaId)) return null;
    const chave = `${item.macroarea_id}:${microareaId || "integral"}`;
    if (vistos.has(chave)) return null;
    vistos.add(chave);
    areas.push({ macroarea_id: item.macroarea_id, microarea_id: microareaId });
  }
  return areas;
};
const TIPOS_DISPONIBILIDADE = new Set(["06_12_FEIRA", "10_16", "17_23", "18_00", "QUALQUER", "OUTRO"]);
const HORARIOS_DISPONIBILIDADE = Object.freeze({ "06_12_FEIRA": ["06:00", "12:00"], "10_16": ["10:00", "16:00"], "17_23": ["17:00", "23:00"], "18_00": ["18:00", "00:00"] });
const uuidValido = (valor) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(valor || ""));
const hojeFortalezaApi = () => {
  const partes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  return `${partes.find((item) => item.type === "year").value}-${partes.find((item) => item.type === "month").value}-${partes.find((item) => item.type === "day").value}`;
};
const horaValida = (valor) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(valor || ""));
const prazoRpcEncerrado = (error) => error?.code === "P0001" && error?.message === "PRAZO_VOLUNTARIADO_ENCERRADO";
const mensagemRpcIndisponivel = (nome) => `A operação transacional ${nome} não está disponível no schema PostgREST consultado. Verifique a assinatura RPC, o projeto Supabase configurado e o cache de schema.`;
const registrarRpcPostgrestIndisponivel = (erro) => {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  let supabaseProjectRef = null;
  try {
    const hostname = new URL(url).hostname;
    const correspondencia = hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    if (correspondencia) supabaseProjectRef = correspondencia[1];
  } catch { /* URL inválida não deve vazar para o log. */ }
  console.warn("[drso] postgrest_rpc_unavailable", {
    supabaseProjectRef,
    postgrestCode: erro?.code === "PGRST202" ? erro.code : null,
  });
};
async function diagnosticarDuplicidadesDisponibilidade(db, usuario, externo, dataServico, opcoes) {
  const colunaPolicial = externo ? "policial_externo_id" : "policial_id";
  const { data, error } = await db.from("drso_disponibilidades")
    .select("data_servico,tipo_horario,horario_inicio,horario_fim,situacao")
    .eq(colunaPolicial, usuario.id)
    .eq("data_servico", dataServico)
    .in("situacao", ["DISPONIVEL", "SELECIONADA"]);
  if (error) return null;
  const repetidas = disponibilidadesAtivasDuplicadas(opcoes, data || [], dataServico);
  const unicas = new Map();
  for (const opcao of repetidas) {
    const chave = chaveHorarioDisponibilidade(opcao);
    const oficial = HORARIOS_DISPONIBILIDADE[opcao.tipo_horario];
    const rotulo = rotuloHorarioDisponibilidade({ ...opcao, ...(oficial ? { horario_inicio: oficial[0], horario_fim: oficial[1] } : {}) });
    unicas.set(chave, { ...opcao, chave, rotulo });
  }
  return [...unicas.values()];
}
async function listarPaginado(criarConsulta, tamanho = 1000) {
  const itens = [];
  for (let inicio = 0; ; inicio += tamanho) {
    const { data, error } = await criarConsulta().range(inicio, inicio + tamanho - 1);
    if (error) throw error;
    itens.push(...(data || []));
    if (!data || data.length < tamanho) return itens;
  }
}
async function verificarConflitoNoDia(db, dataServico, policialId, escalaAtualId, externo = false) {
  const { data: escalasDia, error: e1 } = await db.from("drso_escalas").select("id,local,horario_inicio,horario_fim").eq("data_servico", dataServico).neq("id", escalaAtualId);
  if (e1) throw e1;
  const ids = (escalasDia || []).map(e => e.id);
  if (!ids.length) return null;
  const { data: vinculos, error: e2 } = await db.from("drso_voluntarios").select("escala_id").eq(externo ? "policial_externo_id" : "policial_id", policialId).in("status", ["selecionado", "desistencia_solicitada"]).in("escala_id", ids);
  if (e2) throw e2;
  const conflito = (vinculos || []).find(v => ids.includes(v.escala_id));
  if (!conflito) return null;
  const escala = escalasDia.find(e => e.id === conflito.escala_id);
  return escala ? `Este policial já está escalado em outra DRSO nesta data (${escala.horario_inicio?.slice(0,5)}–${escala.horario_fim?.slice(0,5)}${escala.local ? `, ${escala.local}` : ""}).` : "Este policial já está escalado em outra DRSO nesta data.";
}
async function conflitosNoDia(db, dataServico, escalaAtualId) {
  const { data: escalasDia, error: e1 } = await db.from("drso_escalas")
    .select("id,local,horario_inicio,horario_fim").eq("data_servico", dataServico).neq("id", escalaAtualId);
  if (e1) throw e1;
  const ids = (escalasDia || []).map(e => e.id);
  if (!ids.length) return new Map();
  const { data: vinculos, error: e2 } = await db.from("drso_voluntarios")
    .select("escala_id,policial_id,policial_externo_id").eq("status", "selecionado").in("escala_id", ids);
  if (e2) throw e2;
  const escalaPorId = new Map(escalasDia.map(e => [e.id, e]));
  const conflitos = new Map();
  for (const vinculo of vinculos || []) {
    const escala = escalaPorId.get(vinculo.escala_id);
    if (!escala) continue;
    const mensagem = `Este policial já está escalado em outra DRSO nesta data (${escala.horario_inicio?.slice(0,5)}–${escala.horario_fim?.slice(0,5)}${escala.local ? `, ${escala.local}` : ""}).`;
    for (const id of [vinculo.policial_id, vinculo.policial_externo_id].filter(Boolean)) conflitos.set(id, mensagem);
  }
  return conflitos;
}
export default async function handler(req, res) {
  try {
    const sessao = lerSessao(req);
    if (!sessao?.sub) return respostaErro(res, 401, "Sessão inválida ou expirada.");
    const db = supabaseAdmin();
    let { data: usuario, error: erroUsuario } = await db.from("policiais")
      .select("id,nome_completo,nome_guerra,matricula,posto_graduacao,numeral,role,unidade,status,drso_escalante,auth_version,primeiro_acesso,credencial_provisionada,conta_suspensa")
      .eq("id", sessao.sub).maybeSingle();
    if (erroUsuario) throw erroUsuario;
    let externo = false;
    if (!usuario) {
      const { data: contaExterna, error: erroExterno } = await db.from("drso_policiais_externos")
        .select("id,nome_completo,nome_guerra,matricula,posto_graduacao,numeral,unidade_origem,tipo,auth_version,ativo,primeiro_acesso,credencial_provisionada,conta_suspensa")
        .eq("id", sessao.sub).eq("ativo", true).maybeSingle();
      if (erroExterno) throw erroExterno;
      if (!contaExterna || contaExterna.conta_suspensa === true || contaExterna.auth_version !== sessao.ver) return respostaErro(res, 401, "Conta externa inválida ou desativada.");
      usuario = { ...contaExterna, role: "drso_externo", tipo_acesso: "drso_externo", unidade: contaExterna.unidade_origem, drso_tipo: contaExterna.tipo };
      externo = true;
    } else if (usuario.conta_suspensa === true || usuario.auth_version !== sessao.ver) return respostaErro(res, 401, "Sessão revogada. Entre novamente.");
    if (usuario.credencial_provisionada === false) {
      return respostaErro(res, 403, "A credencial ainda precisa ser provisionada pelo Master.");
    }
    if (usuario.primeiro_acesso === true) {
      return respostaErro(res, 403, "Altere a senha temporária antes de acessar este recurso.");
    }
    if (!externo) {
      usuario = usuarioDaSessao(usuario, sessao);
      if (!usuario) return respostaErro(res, 403, "Modo de acesso incompatível com o perfil atual.");
    }
    const gestor = !externo && podeGerenciar(usuario);
    if (externo && req.method === "POST" && !["voluntariar", "retirar_voluntariado", "disponibilidade_criar", "disponibilidades_registrar", "disponibilidade_editar", "disponibilidade_cancelar"].includes(String(req.body?.acao || ""))) return respostaErro(res, 403, "Contas externas só podem gerenciar o próprio voluntariado DRSO.");
    if (req.method === "GET") {
      if (txt(req.query?.acao) === "ultimo_drso") {
        if (!gestor) return respostaErro(res, 403, "Somente escalantes autorizados podem consultar o histórico de voluntários.");
        const vinculosHistoricos = await listarPaginado(() => db.from("drso_voluntarios")
          .select("policial_id,policial_externo_id,escala_id,modalidade_servico,realizacao_status")
          .in("realizacao_status", ["REALIZADO", "PROGRAMADO"]));
        const idsEscalasHistoricas = [...new Set(vinculosHistoricos.map((item) => item.escala_id).filter(Boolean))];
        if (!idsEscalasHistoricas.length) return res.status(200).json({ por_policial: {} });
        const gruposEscalasHistoricas = Array.from({ length: Math.ceil(idsEscalasHistoricas.length / 200) }, (_, indice) => idsEscalasHistoricas.slice(indice * 200, (indice + 1) * 200));
        const escalasHistoricas = (await Promise.all(gruposEscalasHistoricas.map((ids) => listarPaginado(() => db.from("drso_escalas")
          .select("id,data_servico,horario_inicio,horario_fim")
          .in("id", ids))))).flat();
        const agoraParts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
        const agoraLocal = `${agoraParts.find((item) => item.type === "year").value}-${agoraParts.find((item) => item.type === "month").value}-${agoraParts.find((item) => item.type === "day").value} ${agoraParts.find((item) => item.type === "hour").value}:${agoraParts.find((item) => item.type === "minute").value}:${agoraParts.find((item) => item.type === "second").value}`;
        const porPolicial = ultimosDrsosRealizados(vinculosHistoricos, escalasHistoricas, agoraLocal);
        return res.status(200).json({ por_policial: porPolicial });
      }
      if (["var_geral", "pre_var"].includes(txt(req.query?.acao))) {
        const acaoVar = txt(req.query?.acao);
        const modoPolicialInterno = !externo && usuario.modo_acesso === "policial";
        // A autorização de leitura completa do VAR depende do perfil e modo
        // efetivos da sessão, separados das permissões para editar escalas.
        const roleVar = normalizarRole(usuario);
        const podeConsultar = modoPolicialInterno || gestor || ehPostoOficial(usuario.posto_graduacao) || ["p1", "p1_escalante_servico_ordinario"].includes(roleVar);
        if (externo || !podeConsultar) return respostaErro(res,403,"Esta consulta do VAR não está disponível para o perfil atual.");
        const mesVar = txt(req.query?.mes);
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mesVar)) return respostaErro(res,400,"Informe um mês válido para consultar o VAR.");
        const inicioVar = `${mesVar}-01`;
        const fimVar = new Date(Number(mesVar.slice(0,4)),Number(mesVar.slice(5,7)),1).toISOString().slice(0,10);
        const [escalasVar, efetivoVar, externoVar] = await Promise.all([
          listarPaginado(() => db.from("drso_escalas").select("id,data_servico,horario_inicio,horario_fim,status").gte("data_servico",inicioVar).lt("data_servico",fimVar)),
          listarPaginado(() => db.from("policiais").select("id,nome_guerra,nome_completo,numeral,matricula,posto_graduacao")),
          listarPaginado(() => db.from("drso_policiais_externos").select("id,nome_guerra,nome_completo,numeral,matricula,posto_graduacao,ativo").eq("ativo",true)),
        ]);
        const idsVar = escalasVar.map(item=>item.id);
        const vinculosVar = idsVar.length ? await listarPaginado(() => db.from("drso_voluntarios").select("id,policial_id,policial_externo_id,modalidade_servico,realizacao_status,status,escala_id").in("escala_id",idsVar).in("realizacao_status",["REALIZADO","PROGRAMADO","LEGADO_NAO_CONFIRMADO"])) : [];
        const policiaisVar = [...efetivoVar.map(p=>({...p,externo:false})), ...externoVar.map(p=>({...p,externo:true}))];
        const modo = acaoVar === "pre_var" ? "pre_var" : "oficial";
        const podeVerTotaisOficiais = podeVerTotaisOficiaisVar(usuario);
        const resultado = agregarHorasDrso({ policiais: policiaisVar, escalas: escalasVar, vinculos: vinculosVar, modo })
          .filter(p => (podeVerTotaisOficiais || !ehPostoOficial(p.posto_graduacao)) && policialCorrespondeBusca(p, txt(req.query?.busca)));
        return res.status(200).json({mes:mesVar,servicos_realizados:acaoVar === "var_geral",pode_ver_totais_oficiais:podeVerTotaisOficiais,resultado});
      }
      const mes = txt(req.query?.mes) || new Date().toISOString().slice(0, 7);
      const inicio = `${mes}-01`; const fim = new Date(Number(mes.slice(0,4)), Number(mes.slice(5,7)), 1).toISOString().slice(0,10);
      const consultas = await Promise.all([
        listarPaginado(() => db.from("drso_escalas").select("*").gte("data_servico", inicio).lt("data_servico", fim).order("data_servico").order("horario_inicio").order("id")),
        db.from("policiais").select("id, nome_guerra, nome_completo, numeral, matricula, posto_graduacao, role, status, drso_escalante, unidade"),
        gestor
          ? db.from("viaturas").select("id, identificacao, placa, situacao, ativo").eq("situacao", "operando").eq("ativo", true).order("identificacao")
          : Promise.resolve({ data: [], error: null }),
        db.from("drso_policiais_externos").select("id,nome_guerra,nome_completo,numeral,matricula,posto_graduacao,unidade_origem,tipo,ativo"),
      ]);
      const [escalasBrutas,policiaisResult,viaturasResult,externosResult] = consultas;
      const [policiaisR,viaturasR,externosR] = [policiaisResult.data,viaturasResult.data,externosResult.data];
      if (policiaisResult.error) throw policiaisResult.error;
      if (viaturasResult.error) throw viaturasResult.error;
      if (externosResult.error) throw externosResult.error;
      const modoPolicialInterno = !externo && usuario.modo_acesso === "policial";
      let disponibilidades = [];
      let disponibilidadesParaVar = [];
      try {
        const { data, error } = await db.from("drso_disponibilidades")
          .select("id,policial_id,policial_externo_id,data_servico,tipo_horario,horario_inicio,horario_fim,situacao,escala_id,criado_em,atualizado_em")
          .gte("data_servico", inicio).lt("data_servico", fim).order("data_servico").order("horario_inicio").order("criado_em");
        if (error) throw error;
        disponibilidadesParaVar = data || [];
        disponibilidades = gestor ? (data || []) : (data || []).filter((item) => externo
          ? item.policial_externo_id === usuario.id
          : item.policial_id === usuario.id);
      } catch (error) {
        if (["42P01", "PGRST205"].includes(error?.code)) disponibilidades = [];
        else throw error;
      }
      const escalasVinculadasAoUsuario = modoPolicialInterno || externo
        ? await listarPaginado(() => db.from("drso_voluntarios").select("escala_id").eq(externo ? "policial_externo_id" : "policial_id", usuario.id))
        : [];
      const idsEscalasDoUsuario = new Set(escalasVinculadasAoUsuario.map((item) => item.escala_id));
      const escalasR = externo
        ? escalasBrutas.filter(e=>e.status==="aberta" || idsEscalasDoUsuario.has(e.id))
        : modoPolicialInterno
          ? escalasBrutas.filter(e=>e.status==="aberta" || idsEscalasDoUsuario.has(e.id))
          : escalasBrutas;
      const ids = new Set(escalasR.map(x => x.id));
      const idsEscalas = [...ids];
      const [voluntariosR, areasEscalasR] = await Promise.all([
        idsEscalas.length ? listarPaginado(() => db.from("drso_voluntarios").select("*").in("escala_id", idsEscalas).order("escala_id").order("id")) : Promise.resolve([]),
        idsEscalas.length ? listarPaginado(() => db.from("drso_escalas_areas").select("escala_id,macroarea_id,microarea_id,macroarea:macroareas_operacao(id,nome,ativa),microarea:microareas_operacao(id,nome,ativa)").in("escala_id", idsEscalas).order("escala_id").order("id")).catch(error => { if (["42P01", "PGRST205"].includes(error.code)) return []; throw error; }) : Promise.resolve([]),
      ]);
      const efetivo = filtrarPoliciaisElegiveisParaNovaOperacao(policiaisR).map(p => ({...p, origem_efetivo:"local", nome_exibicao:[p.posto_graduacao,p.numeral,p.nome_guerra||p.nome_completo].filter(Boolean).join(" ")}));
      const externosAtivos = externosR.filter(p=>p.ativo).map(p=>({...p, unidade:p.unidade_origem, role:"drso_externo", origem_efetivo:"externo", is_oficial_externo:p.tipo==="oficial", nome_exibicao:[p.posto_graduacao,p.numeral,p.nome_guerra||p.nome_completo].filter(Boolean).join(" ")}));
      const todosPoliciais = [...efetivo,...externosAtivos];
      const chavePolicial = (id, externoPessoa) => `${externoPessoa ? "externo" : "local"}:${id}`;
      const nomesPorId = new Map([
        ...policiaisR.map(p=>[chavePolicial(p.id,false),[p.posto_graduacao,p.numeral,p.nome_guerra||p.nome_completo].filter(Boolean).join(" ")]),
        ...externosR.map(p=>[chavePolicial(p.id,true),[p.posto_graduacao,p.numeral,p.nome_guerra||p.nome_completo].filter(Boolean).join(" ")]),
      ]);
      const vinculosCompletos = voluntariosR.map(v=>{
        const isExterno=Boolean(v.policial_externo_id);
        const idPessoa=v.policial_externo_id||v.policial_id;
        return {...v,chave_policial:chavePolicial(idPessoa,isExterno),is_externo:isExterno,nome_exibicao:nomesPorId.get(chavePolicial(idPessoa,isExterno))||"Policial"};
      });
      const vinculos = modoPolicialInterno
        ? vinculosCompletos.filter((v) => ["selecionado", "desistencia_solicitada"].includes(v.status))
        : externo
          ? vinculosCompletos.filter((v) => v.policial_externo_id === usuario.id)
          : vinculosCompletos;
      const chaveUsuario = chavePolicial(usuario.id, externo);
      const idsPoliciaisDaComposicao = modoPolicialInterno
        ? new Set(vinculosCompletos.filter((v) => v.policial_id && (v.status === "selecionado" || v.status === "desistencia_solicitada")).map((v) => v.policial_id))
        : new Set();
      const policiaisDaComposicao = modoPolicialInterno ? efetivo.filter((p) => idsPoliciaisDaComposicao.has(p.id)) : [];
      const policiaisVisiveis = externo
        ? todosPoliciais.filter(p => chavePolicial(p.id,p.origem_efetivo==="externo") === chaveUsuario)
        : modoPolicialInterno
          ? [...new Map([...efetivo.filter((p) => p.id === usuario.id), ...policiaisDaComposicao].map((p) => [p.id, p])).values()]
          : todosPoliciais;
      const escalasVisiveisPorId = new Map(escalasR.map((item) => [item.id, item]));
      const varVinculos = modoPolicialInterno
        ? vinculosCompletos.filter((item) => escalasVisiveisPorId.has(item.escala_id) && ["voluntario", "selecionado", "desistencia_solicitada"].includes(item.status))
          .map(({ id, escala_id, policial_id, policial_externo_id, status, origem }) => ({ id, escala_id, policial_id, policial_externo_id, status, origem }))
        : vinculos;
      const disponibilidadesVarElegiveis = filtrarDisponibilidadesParaNovaOperacao(disponibilidades, efetivo);
      const disponibilidadesVoluntariasDoDia = filtrarDisponibilidadesParaNovaOperacao(disponibilidadesParaVar, efetivo);
      const idsPoliciaisVar = new Set([
        ...disponibilidadesVarElegiveis.map((item) => item.policial_externo_id || item.policial_id),
        ...varVinculos.map((item) => item.policial_externo_id || item.policial_id),
      ].filter(Boolean));
      const policiaisVarDia = modoPolicialInterno
        ? [...policiaisR.map((item) => ({ ...item, origem_efetivo: "local" })), ...externosR.map((item) => ({ ...item, origem_efetivo: "externo" }))]
          .filter((item) => idsPoliciaisVar.has(item.id))
          .map(({ id, nome_guerra, nome_completo, numeral, matricula, posto_graduacao, origem_efetivo }) => ({ id, nome_guerra, nome_completo, numeral, matricula, posto_graduacao, origem_efetivo }))
        : policiaisVisiveis;
      const varDisponibilidadesFiltradas = modoPolicialInterno
        ? disponibilidadesVoluntariasDoDia.filter((item) => item.situacao === "DISPONIVEL" && escalasR.some((escala) => escala.status === "aberta" && escala.data_servico === item.data_servico))
          .map(({ id, policial_id, policial_externo_id, data_servico, tipo_horario, horario_inicio, horario_fim, situacao, escala_id }) => ({ id, policial_id, policial_externo_id, data_servico, tipo_horario, horario_inicio, horario_fim, situacao, escala_id }))
        : disponibilidadesVarElegiveis;
      const quantidadeVoluntariosPorEscala = new Map();
      for (const vinculo of vinculosCompletos) if (vinculo.status === "selecionado") quantidadeVoluntariosPorEscala.set(vinculo.escala_id, (quantidadeVoluntariosPorEscala.get(vinculo.escala_id) || 0) + 1);
      const areasPorEscala = new Map();
      for (const area of areasEscalasR) {
        if (!areasPorEscala.has(area.escala_id)) areasPorEscala.set(area.escala_id, []);
        areasPorEscala.get(area.escala_id).push(area);
      }
      const escalasComAreas = escalasR.map(escala => ({ ...escala, quantidade_voluntarios: quantidadeVoluntariosPorEscala.get(escala.id) || 0, areas_selecionadas: areasPorEscala.get(escala.id) || [] }));
      const podeConsultarVar = !externo && (modoPolicialInterno || gestor || ehPostoOficial(usuario.posto_graduacao) || ["p1", "p1_escalante_servico_ordinario"].includes(normalizarRole(usuario)));
      const podeConsultarPreVar = !externo && !modoPolicialInterno && podeConsultarVar;
      const resposta = { escalas: escalasComAreas, voluntarios: vinculos, disponibilidades, var_disponibilidades: varDisponibilidadesFiltradas, var_voluntarios: varVinculos, var_policiais: [...policiaisVarDia].sort(compararAntiguidadePolicial), policiais: [...policiaisVisiveis].sort(compararAntiguidadePolicial), viaturas: externo || modoPolicialInterno ? [] : viaturasR, usuario_id: usuario.id, conta_externa: externo, permissoes: { gerenciar: gestor, externo: externo, consultar_var: podeConsultarVar, consultar_pre_var: podeConsultarPreVar, cadastrar_externos: gestor, escalante_drso: !modoPolicialInterno && !externo && (ehEscalante(usuario) || normalizarRole(usuario) === "master" || usuario.is_master === true) } };
      if (gestor) {
        const { data: areasOperacao, error: erroAreas } = await db.from("macroareas_operacao")
          .select("id,nome,ativa,microareas_operacao(id,macroarea_id,nome,ativa)")
          .order("nome");
        if (erroAreas) throw erroAreas;
        resposta.policiais_externos = externosAtivos;
        resposta.areas_operacao = areasOperacao || [];
      }
      return res.status(200).json(resposta);
    }
    if (req.method !== "POST") { res.setHeader("Allow", "GET, POST"); return respostaErro(res,405,"Método não permitido."); }
    const body = req.body || {}; const acao = txt(body.acao);
    if (!externo && policialTransferido(usuario)
      && ["voluntariar", "disponibilidade_criar", "disponibilidades_registrar"].includes(acao)) {
      return respostaErro(res, 409, "Policiais transferidos não podem iniciar novas participações em escalas DRSO.");
    }
    if (acao === "selecionar_disponibilidade") {
      if (!gestor) return respostaErro(res, 403, "Somente um escalante autorizado pode selecionar voluntários.");
      if (!uuidValido(body.disponibilidade_id) || !uuidValido(body.escala_id)) return respostaErro(res, 400, "Disponibilidade ou escala inválida.");
      const [{ data: disponibilidade, error: erroDisponibilidade }, { data: escala, error: erroEscala }] = await Promise.all([
        db.from("drso_disponibilidades").select("data_servico,policial_id,policial_externo_id").eq("id", body.disponibilidade_id).maybeSingle(),
        db.from("drso_escalas").select("data_servico").eq("id", body.escala_id).maybeSingle(),
      ]);
      if (erroDisponibilidade) throw erroDisponibilidade;
      if (erroEscala) throw erroEscala;
      const [policialAlvo, conflito] = await Promise.all([
        disponibilidade?.policial_id
          ? db.from("policiais").select("id,status").eq("id", disponibilidade.policial_id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        disponibilidade && escala
          ? verificarConflitoNoDia(db, escala.data_servico, disponibilidade.policial_externo_id || disponibilidade.policial_id, body.escala_id, Boolean(disponibilidade.policial_externo_id))
          : Promise.resolve(null),
      ]);
      if (policialAlvo.error) throw policialAlvo.error;
      if (disponibilidade?.policial_id && !policialElegivelParaNovaOperacao(policialAlvo.data)) {
        return respostaErro(res, 409, "Policiais transferidos ou fora de atividade não podem ser selecionados para novas escalas DRSO.");
      }
      if (conflito) return respostaErro(res, 409, conflito);
      const { data, error } = await db.rpc("selecionar_drso_disponibilidade_v1", {
        p_disponibilidade_id: body.disponibilidade_id,
        p_escala_id: body.escala_id,
        p_usuario_id: usuario.id,
      });
      if (error?.code === "PGRST202") { registrarRpcPostgrestIndisponivel(error); return respostaErro(res, 503, mensagemRpcIndisponivel("de seleção")); }
      const mensagens = {
        ESCALA_NAO_ABERTA: "A escala não está aberta para seleção.",
        DISPONIBILIDADE_INDISPONIVEL: "Esta disponibilidade já foi selecionada ou cancelada.",
        DATA_INCOMPATIVEL: "A data da disponibilidade não corresponde à data do serviço.",
        HORARIO_INCOMPATIVEL: "O horário informado não cobre todo o período do serviço.",
        CONFLITO_SERVICO: "Este policial já tem outro serviço que coincide com este horário.",
        CONFLITO_DRSO_NO_DIA: "Este policial já está selecionado para outra DRSO nesta data. Retire a pré-seleção anterior antes de trocar.",
        VAGAS_PREENCHIDAS: "Todas as vagas já foram preenchidas.",
        POLICIAL_JA_INCLUIDO_DIRETAMENTE: "Este policial já foi incluído diretamente na escala.",
      };
      const mensagem = mensagens[error?.message];
      if (mensagem) return respostaErro(res, 409, mensagem);
      if (error) throw error;
      return res.status(200).json({ sucesso: true, vinculo_id: data });
    }
    if (["disponibilidade_criar", "disponibilidades_registrar", "disponibilidade_editar"].includes(acao)) {
      if (!externo && usuario.modo_acesso !== "policial") return respostaErro(res, 403, "A disponibilidade pessoal só pode ser alterada no modo Policial.");
      if (acao === "disponibilidade_editar") return respostaErro(res, 409, "A voluntariedade confirmada não pode ser editada. Cancele e registre novamente antes do prazo limite.");
      const dataServico = txt(body.data_servico);
      if (!dataIsoDrsoValida(dataServico) || dataServico < hojeFortalezaApi()) return respostaErro(res, 400, "Informe uma data válida, atual ou futura.");
      if (dataIsoDrsoValida(dataServico) && voluntariedadeBloqueada(dataServico)) {
        const prazo = prazoVoluntariedade(dataServico);
        return respostaErro(res, 409, `O prazo para voluntariar-se encerrou em ${prazo.data} às 10h (America/Fortaleza).`);
      }
      const tipoHorario = txt(body.tipo_horario);
      if (acao === "disponibilidades_registrar") {
        if (!Array.isArray(body.opcoes) || body.opcoes.length < 1 || body.opcoes.length > 40) return respostaErro(res, 400, "Informe de 1 a 40 opções de horário.");
        const opcoes = [];
        const chaves = new Set();
        for (const opcao of body.opcoes) {
          const tipo = txt(opcao?.tipo_horario);
          if (!TIPOS_DISPONIBILIDADE.has(tipo)) return respostaErro(res, 400, "Uma das opções de horário é inválida.");
          const fixo = HORARIOS_DISPONIBILIDADE[tipo];
          const inicioOpcao = tipo === "QUALQUER" ? null : fixo?.[0] || txt(opcao.horario_inicio);
          const fimOpcao = tipo === "QUALQUER" ? null : fixo?.[1] || txt(opcao.horario_fim);
          if (tipo !== "QUALQUER" && (!horaValida(inicioOpcao) || !horaValida(fimOpcao) || inicioOpcao === fimOpcao)) return respostaErro(res, 400, "Informe intervalos válidos em todas as opções.");
          const chave = tipo === "QUALQUER" ? "QUALQUER" : `${inicioOpcao}|${fimOpcao}`;
          if (chaves.has(chave)) return respostaErro(res, 400, "Remova opções repetidas antes de confirmar.");
          chaves.add(chave);
          opcoes.push({ tipo_horario: tipo, horario_inicio: inicioOpcao, horario_fim: fimOpcao });
        }
        const { data, error } = await db.rpc("registrar_drso_disponibilidades_v1", {
          p_policial_id: externo ? null : usuario.id,
          p_policial_externo_id: externo ? usuario.id : null,
          p_data_servico: dataServico,
          p_opcoes: opcoes,
        });
        if (prazoRpcEncerrado(error)) return respostaErro(res, 409, "O prazo de voluntariado para esta DRSO já encerrou às 10h (America/Fortaleza).");
        if (error?.code === "23505") {
          const duplicadas = await diagnosticarDuplicidadesDisponibilidade(db, usuario, externo, dataServico, opcoes);
          if (duplicadas?.length) {
            const rotulos = duplicadas.map((item) => item.rotulo);
            return res.status(409).json({ error: `Já registrados nesta data: ${rotulos.join(", ")}. Os demais horários não foram registrados; confirme novamente para cadastrá-los.`, horarios_duplicados: rotulos, opcoes_duplicadas: duplicadas });
          }
          return respostaErro(res, 409, "Uma ou mais opções já estão cadastradas; nenhuma opção foi registrada.");
        }
        if (error?.code === "PGRST202") { registrarRpcPostgrestIndisponivel(error); return respostaErro(res, 503, mensagemRpcIndisponivel("de voluntariado")); }
        if (error) throw error;
        return res.status(201).json({ sucesso: true, disponibilidade_ids: data || [] });
      }
      if (!dataIsoDrsoValida(dataServico) || dataServico < hojeFortalezaApi() || !TIPOS_DISPONIBILIDADE.has(tipoHorario)) return respostaErro(res, 400, "Informe uma data futura ou atual e um horário disponível.");
      const fixo = HORARIOS_DISPONIBILIDADE[tipoHorario];
      const inicio = tipoHorario === "QUALQUER" ? null : fixo?.[0] || txt(body.horario_inicio);
      const fim = tipoHorario === "QUALQUER" ? null : fixo?.[1] || txt(body.horario_fim);
      if (tipoHorario !== "QUALQUER" && (!horaValida(inicio) || !horaValida(fim) || inicio === fim)) return respostaErro(res, 400, "Informe um intervalo de horário válido.");
      if (acao === "disponibilidade_criar") {
        const { data, error } = await db.rpc("registrar_drso_disponibilidades_v1", {
          p_policial_id: externo ? null : usuario.id,
          p_policial_externo_id: externo ? usuario.id : null,
          p_data_servico: dataServico,
          p_opcoes: [{ tipo_horario: tipoHorario, horario_inicio: inicio, horario_fim: fim }],
        });
        if (prazoRpcEncerrado(error)) return respostaErro(res, 409, "O prazo de voluntariado para esta DRSO já encerrou às 10h (America/Fortaleza).");
        if (error?.code === "23505") return respostaErro(res, 409, "Esta disponibilidade já está cadastrada.");
        if (error?.code === "PGRST202") { registrarRpcPostgrestIndisponivel(error); return respostaErro(res, 503, mensagemRpcIndisponivel("de voluntariado")); }
        if (error) throw error;
        return res.status(201).json({ sucesso: true, disponibilidade_ids: data || [] });
      }
      const valores = { policial_id: externo ? null : usuario.id, policial_externo_id: externo ? usuario.id : null, data_servico: dataServico, tipo_horario: tipoHorario, horario_inicio: inicio, horario_fim: fim, atualizado_em: new Date().toISOString() };
      let resultado;
      if (!uuidValido(body.disponibilidade_id)) return respostaErro(res, 400, "Identificador de disponibilidade inválido.");
      resultado = await db.from("drso_disponibilidades").update(valores).eq("id", body.disponibilidade_id).eq(externo ? "policial_externo_id" : "policial_id", usuario.id).eq("situacao", "DISPONIVEL").select("id,policial_id,policial_externo_id,data_servico,tipo_horario,horario_inicio,horario_fim,situacao,criado_em").maybeSingle();
      if (resultado.error?.code === "23505") return respostaErro(res, 409, "Esta disponibilidade já está cadastrada.");
      if (["42P01", "PGRST205"].includes(resultado.error?.code)) return respostaErro(res, 503, "A estrutura de disponibilidades DRSO ainda precisa ser instalada.");
      if (resultado.error) throw resultado.error;
      if (!resultado.data) return respostaErro(res, 409, "Esta disponibilidade já foi selecionada e não pode ser alterada.");
      return res.status(200).json({ disponibilidade: resultado.data });
    }
    if (acao === "disponibilidade_cancelar") {
      if (!externo && usuario.modo_acesso !== "policial") return respostaErro(res, 403, "A disponibilidade pessoal só pode ser cancelada no modo Policial.");
      const cancelarTodos = body.cancelar_todos === true;
      if (cancelarTodos ? !dataIsoDrsoValida(txt(body.data_servico)) : !uuidValido(body.disponibilidade_id)) return respostaErro(res, 400, cancelarTodos ? "Data inválida para cancelar as disponibilidades." : "Identificador de disponibilidade inválido.");
      if (cancelarTodos && voluntariedadeBloqueada(body.data_servico)) return respostaErro(res, 409, "O prazo encerrou às 10h (America/Fortaleza); os horários não podem mais ser cancelados.");
      if (!cancelarTodos) {
        const { data: disponibilidade, error: erroDisponibilidade } = await db.from("drso_disponibilidades")
          .select("data_servico").eq("id", body.disponibilidade_id)
          .eq(externo ? "policial_externo_id" : "policial_id", usuario.id).maybeSingle();
        if (erroDisponibilidade) throw erroDisponibilidade;
        if (!disponibilidade) return respostaErro(res, 409, "A disponibilidade não existe, não pertence à sua conta ou não pode ser cancelada.");
        if (voluntariedadeBloqueada(disponibilidade.data_servico)) return respostaErro(res, 409, "O prazo encerrou às 10h (America/Fortaleza); os horários não podem mais ser cancelados.");
      }
      const { data, error } = await db.rpc("cancelar_drso_disponibilidades_v1", {
        p_policial_id: externo ? null : usuario.id,
        p_policial_externo_id: externo ? usuario.id : null,
        p_disponibilidade_id: cancelarTodos ? null : body.disponibilidade_id,
        p_data_servico: cancelarTodos ? body.data_servico : null,
        p_cancelar_todos: cancelarTodos,
      });
      const mensagens = {
        PRAZO_VOLUNTARIADO_ENCERRADO: "O prazo encerrou às 10h (America/Fortaleza); os horários não podem mais ser cancelados.",
        ESCALA_FECHADA: "Esta disponibilidade já está vinculada a uma escala fechada. O histórico e a escala foram preservados.",
        DISPONIBILIDADE_NAO_CANCELAVEL: "A disponibilidade não existe, não pertence à sua conta ou não pode ser cancelada.",
        PRESELECAO_INCONSISTENTE: "Não foi possível sincronizar a pré-seleção; nenhuma alteração foi concluída.",
        CONCORRENCIA_REPETIR: "A disponibilidade foi selecionada durante o cancelamento. Atualize a tela e tente novamente.",
      };
      if (prazoRpcEncerrado(error)) return respostaErro(res, 409, mensagens.PRAZO_VOLUNTARIADO_ENCERRADO);
      if (mensagens[error?.message]) return respostaErro(res, 409, mensagens[error.message]);
      if (error?.code === "PGRST202") { registrarRpcPostgrestIndisponivel(error); return respostaErro(res, 503, mensagemRpcIndisponivel("de cancelamento")); }
      if (error) throw error;
      return res.status(200).json({ sucesso: true, disponibilidade_ids: data || [], quantidade_cancelada: (data || []).length });
    }
    if (acao === "voluntariar") {
      if (!externo && usuario.modo_acesso !== "policial") return respostaErro(res, 403, "O voluntariado pessoal está disponível somente no modo Policial.");
      const escalaId = txt(body.escala_id); if (!uuidValido(escalaId)) return respostaErro(res,400,"Selecione uma escala válida.");
      const vinculoBase=externo?{policial_id:null,policial_externo_id:usuario.id}:{policial_id:usuario.id,policial_externo_id:null};
      const {data,error}=await db.rpc("registrar_drso_vinculo_voluntario_v1",{p_escala_id:escalaId,...vinculoBase});
      if(prazoRpcEncerrado(error))return respostaErro(res,409,"O prazo para voluntariar-se encerrou às 10h (America/Fortaleza).");
      if(error?.message==="ESCALA_NAO_ABERTA")return respostaErro(res,409,"Esta escala não está recebendo voluntários.");
      if(error?.code==="PGRST202"){registrarRpcPostgrestIndisponivel(error);return respostaErro(res,503,mensagemRpcIndisponivel("de voluntariado"));}
      if(error?.code==="23505"){
        const {data:existente,error:erroExistente}=await db.from("drso_voluntarios").select("*").eq("escala_id",escalaId).eq(externo?"policial_externo_id":"policial_id",usuario.id).maybeSingle();
        if(erroExistente)throw erroExistente;
        if(existente?.status==="selecionado")return respostaErro(res,409,"Você já está selecionado; a alteração da escala deve ser feita pelo escalante.");
        if(existente?.status==="voluntario")return res.status(200).json({voluntario:existente,repetido:true});
        return respostaErro(res,409,"O vínculo existente precisa ser analisado pelo escalante.");
      }
      if(error)throw error;
      const {data:vinculo,error:erroVinculo}=await db.from("drso_voluntarios").select("*").eq("id",data).single();
      if(erroVinculo)throw erroVinculo;
      return res.status(201).json({voluntario:vinculo});
    }
    if (acao === "retirar_voluntariado") {
      if (!externo && usuario.modo_acesso !== "policial") return respostaErro(res, 403, "A retirada do voluntariado pessoal está disponível somente no modo Policial.");
      const escalaId=txt(body.escala_id); if(!uuidValido(escalaId))return respostaErro(res,400,"Selecione uma escala válida.");
      const { data: escalaPrazo, error: erroEscalaPrazo } = await db.from("drso_escalas").select("data_servico").eq("id", escalaId).maybeSingle();
      if (erroEscalaPrazo) throw erroEscalaPrazo;
      if (!escalaPrazo) return respostaErro(res, 404, "Escala não localizada.");
      if (voluntariedadeBloqueada(escalaPrazo.data_servico)) return respostaErro(res, 409, "O prazo de cancelamento encerrou às 10h (America/Fortaleza).");
      const {error}=await db.rpc("retirar_drso_vinculo_voluntario_v1",{p_escala_id:escalaId,p_policial_id:externo?null:usuario.id,p_policial_externo_id:externo?usuario.id:null});
      if(prazoRpcEncerrado(error))return respostaErro(res,409,"O prazo de cancelamento encerrou às 10h (America/Fortaleza).");
      if(error?.message==="ESCALA_NAO_ABERTA")return respostaErro(res,409,"Após o fechamento, solicite desistência ao escalante.");
      if(error?.message==="VINCULO_VOLUNTARIO_NAO_REMOVIVEL")return respostaErro(res,409,"Uma seleção da pré-escala só pode ser alterada pelo escalante.");
      if(error?.code==="PGRST202"){registrarRpcPostgrestIndisponivel(error);return respostaErro(res,503,mensagemRpcIndisponivel("de retirada do voluntariado"));}
      if(error)throw error;
      return res.status(200).json({sucesso:true});
    }
    if (acao === "solicitar_desistencia") {
      if (!externo && usuario.modo_acesso !== "policial") return respostaErro(res, 403, "A desistência pessoal está disponível somente no modo Policial.");
      const escalaId = txt(body.escala_id);
      const { data: escala, error: e1 } = await db.from("drso_escalas").select("id,status").eq("id", escalaId).maybeSingle();
      if (e1) throw e1;
      if (!escala || escala.status !== "fechada") return respostaErro(res, 409, "A desistência só pode ser solicitada após o fechamento da escala.");
      const { data: vinculo, error: e2 } = await db.from("drso_voluntarios").select("id,status").eq("escala_id", escalaId).eq(externo?"policial_externo_id":"policial_id", usuario.id).eq("status", "selecionado").maybeSingle();
      if (e2) throw e2;
      if (!vinculo) return respostaErro(res, 404, "Você não está escalado nesta atividade.");
      const { error } = await db.from("drso_voluntarios").update({ status: "desistencia_solicitada", atualizado_em: new Date().toISOString() }).eq("id", vinculo.id);
      if (error) throw error;
      return res.status(200).json({ sucesso: true });
    }
    if (["criar_policial_externo", "listar_policiais_externos", "alternar_policial_externo", "editar_policial_externo", "excluir_policial_externo"].includes(acao)) {
      if (!gestor) return respostaErro(res,403,"Apenas o escalante DRSO autorizado pode administrar policiais externos.");
      if (acao === "listar_policiais_externos") {
        const {data,error}=await db.from("drso_policiais_externos").select("id,nome_completo,nome_guerra,matricula,numeral,posto_graduacao,unidade_origem,tipo,ativo,created_at").order("nome_guerra");
        if(error)throw error; return res.status(200).json({policiais_externos:data||[]});
      }
      if (acao === "editar_policial_externo") {
        const id=txt(body.policial_id);
        const nome_completo=txt(body.nome_completo),nome_guerra=txt(body.nome_guerra),matricula=txt(body.matricula),posto_graduacao=txt(body.posto_graduacao),unidade_origem=txt(body.unidade_origem),tipo=body.tipo==="oficial"?"oficial":"policial",numeral=txt(body.numeral);
        if(!id||!nome_completo||!nome_guerra||!matricula||!posto_graduacao||!unidade_origem)return respostaErro(res,400,"Informe nome completo, nome de guerra, matrícula, posto/graduação e unidade de origem.");
        const {data:atual,error:e1}=await db.from("drso_policiais_externos").select("id").eq("id",id).maybeSingle();if(e1)throw e1;if(!atual)return respostaErro(res,404,"Policial externo não encontrado.");
        const {data:matriculaLocal,error:e2}=await db.from("policiais").select("id").eq("matricula",matricula).maybeSingle();if(e2)throw e2;if(matriculaLocal)return respostaErro(res,409,"Essa matrícula já pertence ao efetivo oficial do sistema.");
        const {data:matriculaExterna,error:e3}=await db.from("drso_policiais_externos").select("id").eq("matricula",matricula).neq("id",id).maybeSingle();if(e3)throw e3;if(matriculaExterna)return respostaErro(res,409,"Já existe um policial externo com essa matrícula.");
        const {data,error}=await db.from("drso_policiais_externos").update({nome_completo,nome_guerra,matricula,numeral:numeral||null,posto_graduacao,unidade_origem,tipo,updated_at:new Date().toISOString()}).eq("id",id).select("id,nome_completo,nome_guerra,matricula,numeral,posto_graduacao,unidade_origem,tipo,ativo,created_at").single();
        if(error){if(error.code==="23505")return respostaErro(res,409,"Já existe um policial externo com essa matrícula.");throw error;}return res.status(200).json({policial_externo:data});
      }
      if (acao === "excluir_policial_externo") {
        const id=txt(body.policial_id);if(!id)return respostaErro(res,400,"Policial externo inválido.");
        const {data:atual,error:e1}=await db.from("drso_policiais_externos").select("id").eq("id",id).maybeSingle();if(e1)throw e1;if(!atual)return respostaErro(res,404,"Policial externo não encontrado.");
        const {data:vinculo,error:e2}=await db.from("drso_voluntarios").select("id").eq("policial_externo_id",id).limit(1).maybeSingle();if(e2)throw e2;if(vinculo)return respostaErro(res,409,"Não é possível excluir cadastro com histórico de DRSO. Desative o acesso para preservar o histórico.");
        const {error}=await db.from("drso_policiais_externos").delete().eq("id",id);if(error)throw error;return res.status(200).json({sucesso:true});
      }
      if (acao === "alternar_policial_externo") {
        const id=txt(body.policial_id); if(!id)return respostaErro(res,400,"Policial externo inválido.");
        const {data:atual,error:e1}=await db.from("drso_policiais_externos").select("id,ativo,auth_version").eq("id",id).maybeSingle();if(e1)throw e1;if(!atual)return respostaErro(res,404,"Policial externo não encontrado.");
        const {error}=await db.from("drso_policiais_externos").update({ativo:!atual.ativo,auth_version:(atual.auth_version||0)+1,updated_at:new Date().toISOString()}).eq("id",id);if(error)throw error;return res.status(200).json({sucesso:true,ativo:!atual.ativo});
      }
      const nome_completo=txt(body.nome_completo),nome_guerra=txt(body.nome_guerra),matricula=txt(body.matricula),posto_graduacao=txt(body.posto_graduacao),unidade_origem=txt(body.unidade_origem),tipo=body.tipo==="oficial"?"oficial":"policial",numeral=txt(body.numeral);
      const {data:matriculaLocal,error:erroMatriculaLocal}=await db.from("policiais").select("id").eq("matricula",matricula).maybeSingle();if(erroMatriculaLocal)throw erroMatriculaLocal;if(matriculaLocal)return respostaErro(res,409,"Essa matrícula já pertence ao efetivo oficial do sistema.");
      if(!nome_completo||!nome_guerra||!matricula||!posto_graduacao||!unidade_origem)return respostaErro(res,400,"Informe nome completo, nome de guerra, matrícula, posto/graduação e unidade de origem.");
      const {data,error}=await db.from("drso_policiais_externos").insert({nome_completo,nome_guerra,matricula,posto_graduacao,unidade_origem,tipo,numeral:numeral||null,senha:null,primeiro_acesso:true,credencial_provisionada:false,auth_version:0,criado_por:usuario.id}).select("id,nome_completo,nome_guerra,matricula,numeral,posto_graduacao,unidade_origem,tipo,ativo,created_at").single();
      if(error){if(error.code==="23505")return respostaErro(res,409,"Já existe um policial externo com essa matrícula.");if(["42703","23502","PGRST204"].includes(error.code))return respostaErro(res,503,"O provisionamento de credenciais DRSO depende da migração manual pendente.");throw error;}return res.status(201).json({policial_externo:data,credencialPendente:true});
    }
    if(!gestor)return respostaErro(res,403,"Apenas o escalante DRSO autorizado pode gerenciar escalas.");
    if (acao === "atualizar_escala") {
      const escalaId = txt(body.escala_id);
      const dataServico = txt(body.data_servico);
      const horarioInicio = txt(body.horario_inicio);
      const horarioFim = txt(body.horario_fim);
      const local = txt(body.local);
      const viatura = txt(body.viatura);
      const vagas = Number(body.vagas);
      const formatoDataValido = /^\d{4}-\d{2}-\d{2}$/.test(dataServico) && !Number.isNaN(Date.parse(`${dataServico}T00:00:00Z`)) && new Date(`${dataServico}T00:00:00Z`).toISOString().slice(0, 10) === dataServico;
      const formatoHoraValido = (hora) => /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(hora);
      const regrasValidas = body.regras && typeof body.regras === "object" && !Array.isArray(body.regras) && ["composicao_hierarquica", "excecao_equipe_soldados", "escolha_equipe_oficial", "compulsoria"].every(chave => typeof body.regras[chave] === "boolean");
      if (!escalaId || !formatoDataValido || !formatoHoraValido(horarioInicio) || !formatoHoraValido(horarioFim) || !local || !viatura || !Number.isInteger(vagas) || vagas < 1 || vagas > 100 || !regrasValidas) {
        return respostaErro(res, 400, "Informe data, horários, área/local, viatura, vagas e regras válidas para a escala.");
      }
      const { data: escalaAtual, error: erroEscala } = await db.from("drso_escalas").select("id,data_servico,status").eq("id", escalaId).maybeSingle();
      if (erroEscala) throw erroEscala;
      if (!escalaAtual) return respostaErro(res, 404, "Escala não encontrada.");
      if (escalaAtual.status !== "aberta") return respostaErro(res, 409, "Só é possível editar escalas abertas.");
      const { data: participantes, error: erroParticipantes } = await db.from("drso_voluntarios").select("policial_id,policial_externo_id").eq("escala_id", escalaId).eq("status", "selecionado");
      if (erroParticipantes) throw erroParticipantes;
      if (vagas < (participantes || []).length) return respostaErro(res, 409, "A quantidade de vagas não pode ser menor que a equipe já selecionada.");
      if (dataServico !== escalaAtual.data_servico) {
        for (const participante of participantes || []) {
          const policialId = participante.policial_externo_id || participante.policial_id;
          if (!policialId) continue;
          const conflito = await verificarConflitoNoDia(db, dataServico, policialId, escalaId, Boolean(participante.policial_externo_id));
          if (conflito) return respostaErro(res, 409, conflito);
        }
      }
      const areas = validarPayloadAreas(body.areas);
      if (!areas) return respostaErro(res,400,"Seleção de áreas inválida.");
      const { data, error } = await db.rpc("salvar_drso_escala_areas", {
        p_escala_id: escalaId, p_data_servico: dataServico, p_horario_inicio: horarioInicio,
        p_horario_fim: horarioFim, p_local: local, p_viatura: viatura, p_vagas: vagas,
        p_observacoes: txt(body.observacoes) || null, p_regras: body.regras,
        p_area_manual: txt(body.area_manual) || null, p_areas: areas, p_usuario_id: usuario.id,
      });
      if (error?.code === "PGRST202") return respostaErro(res,503,"A migration das áreas DRSO ainda precisa ser aplicada.");
      if (error) { if (error.code === "P0001") return respostaErro(res,409,error.message); throw error; }
      return res.status(200).json({ escala: data });
    }
    if (acao === "excluir_escala") {
      const escalaId = txt(body.escala_id);
      if (!escalaId) return respostaErro(res, 400, "Selecione uma escala para excluir.");
      const { data: escala, error: erroBuscaEscala } = await db.from("drso_escalas").select("id,status").eq("id", escalaId).maybeSingle();
      if (erroBuscaEscala) throw erroBuscaEscala;
      if (!escala) return respostaErro(res, 404, "Escala não encontrada.");
      if (escala.status !== "aberta") {
        return respostaErro(res, 409, "O banco só permite remover áreas vinculadas a escalas abertas; nenhuma relação foi alterada.");
      }

      // Guardamos os vínculos completos para poder restaurá-los se outra FK
      // impedir a exclusão da escala. São removidas apenas relações da escala,
      // nunca os cadastros dos policiais ou das áreas.
      const [{ data: participantes, error: erroBuscaParticipantes }, { data: areas, error: erroBuscaAreas }] = await Promise.all([
        db.from("drso_voluntarios").select("*").eq("escala_id", escalaId),
        db.from("drso_escalas_areas").select("*").eq("escala_id", escalaId),
      ]);
      if (erroBuscaParticipantes) throw erroBuscaParticipantes;
      if (erroBuscaAreas) throw erroBuscaAreas;

      const restaurar = async (tabela, linhas) => {
        if (!linhas?.length) return null;
        const { error } = await db.from(tabela).insert(linhas);
        return error || null;
      };
      const restaurarDependencias = async () => {
        const erros = await Promise.all([
          restaurar("drso_voluntarios", participantes),
          restaurar("drso_escalas_areas", areas),
        ]);
        return erros.find(Boolean) || null;
      };

      // A FK reportada pelo ambiente aponta para áreas da escala; os vínculos
      // de participantes também são dependências diretas e precisam ser limpos.
      const { error: erroAreas } = await db.from("drso_escalas_areas").delete().eq("escala_id", escalaId);
      if (erroAreas) throw erroAreas;
      const { error: erroParticipantes } = await db.from("drso_voluntarios").delete().eq("escala_id", escalaId);
      if (erroParticipantes) {
        const erroRestauracao = await restaurar("drso_escalas_areas", areas);
        if (erroRestauracao) {
          console.error("Falha ao restaurar áreas da escala após erro ao remover participantes:", erroRestauracao);
          return respostaErro(res, 500, "A exclusão falhou e não foi possível restaurar todos os vínculos da escala. Acione o suporte.");
        }
        throw erroParticipantes;
      }

      const { data: removida, error: erroExclusao } = await db.from("drso_escalas").delete().eq("id", escalaId).select("id").maybeSingle();
      if (erroExclusao || !removida) {
        const erroRestauracao = await restaurarDependencias();
        if (erroRestauracao) {
          console.error("Falha ao restaurar vínculos da escala após erro de exclusão:", erroRestauracao);
          return respostaErro(res, 500, "A exclusão falhou e não foi possível restaurar todos os vínculos da escala. Acione o suporte.");
        }
        if (!erroExclusao) return respostaErro(res, 404, "Escala não encontrada; os vínculos foram preservados.");
        if (erroExclusao.code === "23503") {
          const textoErro = `${erroExclusao.message || ""} ${erroExclusao.details || ""}`;
          const tabela = textoErro.match(/(?:from|on) table "([^"]+)"/i)?.[1];
          const constraint = textoErro.match(/constraint "([^"]+)"/i)?.[1];
          const relacao = [tabela, constraint].filter(Boolean).join(" / ");
          return respostaErro(res, 409, `A exclusão foi bloqueada${relacao ? ` pela relação ${relacao}` : " por outro registro relacionado"}. Os vínculos da escala foram restaurados.`);
        }
        throw erroExclusao;
      }
      return res.status(200).json({ sucesso: true, escala_id: removida.id });
    }
    if (acao === "escalar_diretamente") {
      if (!gestor) return respostaErro(res, 403, "Somente um escalante autorizado pode selecionar policiais.");
      const escalaId = txt(body.escala_id), policialId = txt(body.policial_id), funcao = txt(body.funcao);
      if (!escalaId || !policialId || !["Comandante", "Patrulheiro", "Motorista"].includes(funcao)) return respostaErro(res, 400, "Selecione a escala, o policial e uma função válida.");
      const [{ data: escala, error: e1 }, { data: local, error: e2 }, { data: externo, error: e3 }] = await Promise.all([
        db.from("drso_escalas").select("id,status,data_servico").eq("id", escalaId).maybeSingle(),
        db.from("policiais").select("id,status").eq("id", policialId).maybeSingle(),
        db.from("drso_policiais_externos").select("id,ativo,tipo").eq("id", policialId).maybeSingle(),
      ]);
      if (e1) throw e1;
      if (e2) throw e2;
      if (e3) throw e3;
      if (!escala || escala.status !== "aberta") return respostaErro(res, 409, "Só é possível incluir diretamente em uma escala aberta.");
      if (!local && (!externo || externo.ativo === false)) return respostaErro(res,404,"Policial não encontrado ou inativo.");
      if (!externo && !policialElegivelParaNovaOperacao(local)) return respostaErro(res,409,"Policiais transferidos ou fora de atividade não podem ser selecionados para novas escalas DRSO.");
      const conflito = await verificarConflitoNoDia(db, escala.data_servico, policialId, escalaId, Boolean(externo)); if (conflito) return respostaErro(res, 409, conflito);
      if (externo && body.determinacao_oficial !== true) return respostaErro(res,400,"A inclusão direta de policial externo exige confirmação de determinação do oficial responsável.");
      const { data: vinculoId, error } = await db.rpc("incluir_drso_diretamente_v1", {
        p_escala_id: escalaId, p_pessoa_id: policialId, p_externo: Boolean(externo),
        p_funcao: funcao, p_usuario_id: usuario.id,
      });
      if (error) {
        if (error.message?.includes("VAGAS_PREENCHIDAS")) return respostaErro(res,409,"Todas as vagas já estão preenchidas na pré-escala.");
        if (error.message?.includes("CONFLITO_DRSO_NO_DIA")) return respostaErro(res,409,"Este policial já está selecionado para outra DRSO nesta data. Retire a pré-seleção anterior antes de trocar.");
        if (error.message?.includes("CONFLITO_SERVICO")) return respostaErro(res,409,"O policial já está selecionado em serviço com horário conflitante.");
        if (error.message?.includes("ESCALA_NAO_ABERTA")) return respostaErro(res,409,"Só é possível incluir diretamente em uma escala aberta.");
        throw error;
      }
      const { data, error: erroVinculo } = await db.from("drso_voluntarios").select("*").eq("id",vinculoId).single();
      if (erroVinculo) throw erroVinculo;
      return res.status(201).json({ vinculo: data });
    }
    if (acao === "remover_inclusao_direta") {
      const escalaId = txt(body.escala_id), vinculoId = txt(body.vinculo_id);
      if (!escalaId || !vinculoId) return respostaErro(res,400,"Selecione a inclusão direta que deseja remover.");
      const [{ data: escala, error: erroEscala }, { data: vinculo, error: erroVinculo }] = await Promise.all([
        db.from("drso_escalas").select("id,status").eq("id",escalaId).maybeSingle(),
        db.from("drso_voluntarios").select("id,origem").eq("id",vinculoId).eq("escala_id",escalaId).maybeSingle(),
      ]);
      if (erroEscala) throw erroEscala;
      if (erroVinculo) throw erroVinculo;
      if (!escala) return respostaErro(res,404,"Escala não encontrada.");
      if (escala.status !== "aberta") return respostaErro(res,409,"Só é possível remover inclusões de escalas abertas.");
      if (!vinculo || vinculo.origem !== "direto") return respostaErro(res,404,"Inclusão direta não encontrada nesta escala.");
      const { data: removido, error } = await db.rpc("retirar_vinculo_drso_v1", {
        p_escala_id: escalaId, p_vinculo_id: vinculoId, p_usuario_id: usuario.id, p_remover_direto: true,
      });
      if (error) throw error;
      if (!removido) return respostaErro(res,404,"A inclusão direta já não está vinculada à escala.");
      return res.status(200).json({ sucesso:true, vinculo_id:removido.id });
    }
    if (acao === "selecionar_voluntario") {
      if (!gestor) return respostaErro(res, 403, "Somente um escalante autorizado pode selecionar voluntários.");
      const escalaId = txt(body.escala_id), policialId = txt(body.policial_id), selecionar = body.selecionar === true;
      const [{ data, error }, { data: escala, error: erroEscala }] = await Promise.all([
        db.from("drso_voluntarios").select("id,policial_id,policial_externo_id").eq("escala_id",escalaId).or(`policial_id.eq.${policialId},policial_externo_id.eq.${policialId}`).maybeSingle(),
        selecionar ? db.from("drso_escalas").select("data_servico").eq("id", escalaId).maybeSingle() : Promise.resolve({ data: null, error: null }),
      ]);
      if (error) throw error;
      if (erroEscala) throw erroEscala;
      if (!data) return respostaErro(res,404,"Voluntário não encontrado para seleção manual.");
      if (selecionar && escala) {
        const idPessoa = data.policial_externo_id || data.policial_id;
        const conflito = await verificarConflitoNoDia(db, escala.data_servico, idPessoa, escalaId, Boolean(data.policial_externo_id));
        if (conflito) return respostaErro(res, 409, conflito);
      }
      const { error: erroSelecao } = await db.rpc("selecionar_vinculo_drso_v1", {
        p_escala_id: escalaId, p_vinculo_id: data.id, p_selecionar: selecionar, p_usuario_id: usuario.id,
      });
      if (erroSelecao) {
        if (erroSelecao.message?.includes("VAGAS_PREENCHIDAS")) return respostaErro(res,409,"Todas as vagas já estão preenchidas na pré-escala.");
        if (erroSelecao.message?.includes("CONFLITO_SERVICO")) return respostaErro(res,409,"O policial já está selecionado em serviço com horário conflitante.");
        if (erroSelecao.message?.includes("CONFLITO_DRSO_NO_DIA")) return respostaErro(res,409,"Este policial já está selecionado para outra DRSO nesta data. Retire a pré-seleção anterior antes de trocar.");
        if (erroSelecao.message?.includes("ESCALA_NAO_ABERTA")) return respostaErro(res,409,"A pré-escala só pode ser alterada enquanto estiver aberta.");
        throw erroSelecao;
      }
      return res.status(200).json({ sucesso: true });
    }
    if (acao === "definir_funcao") {
      const escalaId = txt(body.escala_id), policialId = txt(body.policial_id), funcao = txt(body.funcao);
      if (!escalaId || !policialId || !["Comandante", "Patrulheiro", "Motorista"].includes(funcao)) return respostaErro(res, 400, "Selecione uma escala, um policial e uma função válida.");
      const { data: escala, error: e1 } = await db.from("drso_escalas").select("id,status").eq("id", escalaId).maybeSingle();
      if (e1) throw e1;
      if (!escala || escala.status !== "aberta") return respostaErro(res, 409, "As funções só podem ser ajustadas enquanto a escala estiver aberta.");
      const { data: vinculo, error: e2 } = await db.from("drso_voluntarios").select("id").eq("escala_id", escalaId).or(`policial_id.eq.${policialId},policial_externo_id.eq.${policialId}`).eq("status", "selecionado").maybeSingle();
      if (e2) throw e2;
      if (!vinculo) return respostaErro(res, 404, "O policial não está selecionado nesta pré-escala.");
      if (funcao === "Comandante") {
        const { data: equipe, error: e3 } = await db.from("drso_voluntarios").select("policial_id,policial_externo_id").eq("escala_id", escalaId).eq("status", "selecionado");
        if (e3) throw e3;
        const idsEquipe = [...new Set((equipe || []).map(v => v.policial_externo_id || v.policial_id).filter(Boolean))];
        const [{ data: locais, error: e4 }, { data: externosEquipe, error: e5 }] = await Promise.all([
          idsEquipe.length ? db.from("policiais").select("id,nome_guerra,nome_completo,numeral,posto_graduacao").in("id", idsEquipe) : Promise.resolve({ data: [], error: null }),
          idsEquipe.length ? db.from("drso_policiais_externos").select("id,nome_guerra,nome_completo,numeral,posto_graduacao").in("id", idsEquipe) : Promise.resolve({ data: [], error: null }),
        ]);
        if (e4) throw e4;
        if (e5) throw e5;
        const antiguidade = [...(locais || []), ...(externosEquipe || [])].sort(compararAntiguidadePolicial);
        if (antiguidade[0]?.id !== policialId) return respostaErro(res, 409, "O comandante deve ser o policial mais antigo da equipe.");
      }
      const { error } = await db.from("drso_voluntarios").update({ funcao, atualizado_em: new Date().toISOString() }).eq("id", vinculo.id);
      if (error) throw error;
      return res.status(200).json({ sucesso: true });
    }
    if (acao === "registrar_realizacao") {
      if (!gestor) return respostaErro(res,403,"Apenas o escalante autorizado pode registrar o resultado do serviço.");
      const vinculoId=txt(body.vinculo_id), statusResultado=txt(body.status_realizacao), justificativa=txt(body.justificativa);
      if (!vinculoId || !["REALIZADO","CANCELADO","DESISTENCIA","AUSENCIA"].includes(statusResultado) || justificativa.length>2000) return respostaErro(res,400,"Informe o vínculo, o resultado e uma justificativa válida.");
      const {data,error}=await db.rpc("registrar_realizacao_drso_v1",{p_vinculo_id:vinculoId,p_status:statusResultado,p_ator_id:usuario.id,p_justificativa:justificativa||null});
      if(error){
        if(error.message?.includes("SERVICO_AINDA_NAO_ENCERRADO"))return respostaErro(res,409,"O horário do serviço ainda não terminou. Informe a justificativa da exceção para registrar antes do encerramento.");
        if(error.message?.includes("VINCULO_NAO_ENCONTRADO"))return respostaErro(res,404,"Vínculo de serviço não encontrado.");
        if(error.message?.includes("SERVICO_NAO_PUBLICADO"))return respostaErro(res,409,"Somente serviços publicados podem receber resultado.");
        throw error;
      }
      return res.status(200).json({realizacao:data});
    }
    if (acao === "retirar_da_escala") {
      const escalaId = txt(body.escala_id), policialId = txt(body.policial_id);
      const { data: escala, error: e1 } = await db.from("drso_escalas").select("id,status").eq("id", escalaId).maybeSingle();
      if (e1) throw e1;
      if (!escala || escala.status !== "aberta") return respostaErro(res, 409, "Só é possível retirar da pré-escala enquanto ela estiver aberta.");
      const { data: vinculo, error: e2 } = await db.from("drso_voluntarios").select("id,status,origem").eq("escala_id", escalaId).or(`policial_id.eq.${policialId},policial_externo_id.eq.${policialId}`).eq("status", "selecionado").maybeSingle();
      if (e2) throw e2;
      if (!vinculo) {
        const { data: jaRetirado, error: e3 } = await db.from("drso_voluntarios")
          .select("id,origem").eq("escala_id", escalaId)
          .or(`policial_id.eq.${policialId},policial_externo_id.eq.${policialId}`)
          .eq("status", "retirado").maybeSingle();
        if (e3) throw e3;
        if (jaRetirado?.origem !== "direto" && jaRetirado) {
          const { error } = await db.from("drso_voluntarios").update({ status: "voluntario", atualizado_em: new Date().toISOString() }).eq("id", jaRetirado.id);
          if (error) throw error;
          return res.status(200).json({ sucesso: true, inscricao_restaurada: true });
        }
        if (jaRetirado) return res.status(200).json({ sucesso: true, ja_retirado: true });
        return respostaErro(res, 404, "O policial não está selecionado nesta pré-escala.");
      }
      const { error } = await db.rpc("retirar_vinculo_drso_v1", { p_escala_id: escalaId, p_vinculo_id: vinculo.id, p_usuario_id: usuario.id, p_remover_direto: false });
      if (error?.message?.includes("ESCALA_NAO_ABERTA")) return respostaErro(res,409,"Só é possível retirar da pré-escala enquanto ela estiver aberta.");
      if (error) throw error;
      return res.status(200).json({ sucesso: true });
    }
    if (acao === "decidir_desistencia") {
      const escalaId = txt(body.escala_id), policialId = txt(body.policial_id), aprovar = body.aprovar === true;
      const { data: vinculo, error: e1 } = await db.from("drso_voluntarios").select("id,status,origem").eq("escala_id", escalaId).or(`policial_id.eq.${policialId},policial_externo_id.eq.${policialId}`).eq("status", "desistencia_solicitada").maybeSingle();
      if (e1) throw e1;
      if (!vinculo) return respostaErro(res, 404, "Não existe solicitação de desistência pendente para esse policial.");
      const { error } = await db.rpc("decidir_desistencia_drso_v1",{p_escala_id:escalaId,p_vinculo_id:vinculo.id,p_aprovar:aprovar,p_usuario_id:usuario.id});
      if(error?.message?.includes("CONFLITO_SERVICO"))return respostaErro(res,409,"A recusa da desistência criaria conflito com outro serviço já selecionado.");
      if(error)throw error;
      return res.status(200).json({ sucesso: true });
    }
    if(acao==="criar_escala"){
      const data_servico=txt(body.data_servico),horario_inicio=txt(body.horario_inicio),horario_fim=txt(body.horario_fim),local=txt(body.local),viatura=txt(body.viatura),vagas=Number(body.vagas);
      if(!data_servico||!horario_inicio||!horario_fim||!local||!viatura||!Number.isInteger(vagas)||vagas<1)return respostaErro(res,400,"Informe data, horários, local, viatura e quantidade de vagas.");
      const areas=validarPayloadAreas(body.areas);if(!areas)return respostaErro(res,400,"Seleção de áreas inválida.");
      const {data,error}=await db.rpc("salvar_drso_escala_areas",{p_escala_id:null,p_data_servico:data_servico,p_horario_inicio:horario_inicio,p_horario_fim:horario_fim,p_local:local,p_viatura:viatura,p_vagas:vagas,p_observacoes:txt(body.observacoes)||null,p_regras:body.regras&&typeof body.regras==="object"&&!Array.isArray(body.regras)?body.regras:{},p_area_manual:txt(body.area_manual)||null,p_areas:areas,p_usuario_id:usuario.id});if(error?.code==="PGRST202")return respostaErro(res,503,"A migration das áreas DRSO ainda precisa ser aplicada.");if(error){if(error.code==="P0001")return respostaErro(res,409,error.message);throw error;}return res.status(201).json({escala:data});
    }
    if(acao==="fechar_escala"){
      const id=txt(body.escala_id);
      const { data: publicada, error: erroPublicacao } = await db.rpc("publicar_drso_escala_v1", { p_escala_id: id, p_usuario_id: usuario.id });
      if (erroPublicacao) {
        if (erroPublicacao.message?.includes("QUANTIDADE_VAGAS_INCORRETA")) return respostaErro(res,409,"A quantidade de policiais selecionados deve corresponder exatamente às vagas antes da publicação.");
        if (erroPublicacao.message?.includes("ESCALA_NAO_ABERTA")) return respostaErro(res,409,"Esta escala já está fechada ou não foi encontrada.");
        throw erroPublicacao;
      }
      const { data: equipePublicada, error: erroEquipe } = await db.from("drso_voluntarios")
        .select("id,escala_id,policial_id,policial_externo_id,status,origem,funcao,disponibilidade_id,modalidade_servico,realizacao_status,realizacao_atualizada_em,realizacao_por")
        .eq("escala_id", id).eq("status", "selecionado");
      if (erroEquipe) throw erroEquipe;
      return res.status(200).json({ escala: publicada, voluntarios: equipePublicada || [], selecionados: (equipePublicada || []).length });
    }
    if(acao==="reabrir_escala"){
      const id=txt(body.escala_id);
      const {data,error}=await db.rpc("reabrir_drso_escala_v1",{p_escala_id:id,p_usuario_id:usuario.id});
      if(error?.message==="ESCALA_NAO_FECHADA")return respostaErro(res,409,"Esta escala não está fechada ou já foi reaberta.");
      if(error?.code==="PGRST202")return respostaErro(res,503,"A migration de auditoria e reabertura DRSO ainda precisa ser aplicada.");
      if(error)throw error;
      return res.status(200).json({escala:data});
    }
    return respostaErro(res,400,"Ação não reconhecida.");
  } catch(error){console.error("Erro no módulo DRSO:",error);return respostaErro(res,500,"Não foi possível concluir a operação DRSO.");}
}
