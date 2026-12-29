import { createHash, randomUUID } from "node:crypto";
import { normalizarRole, supabaseAdmin, usuarioAutenticado } from "../_server.js";
import { calcularAfastamento, LIMITE_ARQUIVO_LICENCA, contemMarcadorClinicoExplicito, normalizarCrmUf, permissaoLicenca, validarAnexoMedico, validarComparecimento } from "../../../src/utils/licencasAtestados.js";
import { FILTROS_INDICADORES_LICENCAS, registrosDoIndicadorLicencas } from "../../../src/utils/licencasIndicadores.js";

const BUCKET = "licencas-medicas";
const CAMPOS_REGISTRO = "id,policial_id,tipo_documental,data_comparecimento,horario_chegada,horario_saida,data_emissao,data_inicio,dias_prescritos,data_fim,retorno_previsto,categoria,origem,entrega_fisica_status,recebido_por,recebido_em,estado,excluido_em,criado_por,criado_em,atualizado_em";
const CAMPOS_PERICIA = "id,registro_id,data_hora,local,observacoes,estado,substitui_pericia_id,criado_por,criado_em";
const CAMPOS_IDENTIFICACAO_POLICIAL = "id,nome_guerra,nome_completo,posto_graduacao,numeral,matricula,unidade";

async function identificarTitulares(db, registros) {
  const ids = [...new Set((registros || []).map((item) => item.policial_id).filter(validarUuid))];
  if (!ids.length) return registros || [];
  const { data, error } = await db.from("policiais").select(CAMPOS_IDENTIFICACAO_POLICIAL).in("id", ids);
  if (error) throw error;
  const porId = new Map((data || []).map((policial) => [policial.id, policial]));
  return (registros || []).map((item) => ({ ...item, policial: porId.get(item.policial_id) || null }));
}

function hojeLocal() {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const porTipo = Object.fromEntries(partes.map(({ type, value }) => [type, value]));
  return `${porTipo.year}-${porTipo.month}-${porTipo.day}`;
}

function diaSeguinteISO(data) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ""))) return null;
  const seguinte = new Date(`${data}T00:00:00.000Z`);
  seguinte.setUTCDate(seguinte.getUTCDate() + 1);
  return seguinte.toISOString().slice(0, 10);
}

function respostaPrivada(res, status, body) {
  res.setHeader?.("Cache-Control", "private, no-store, max-age=0");
  res.setHeader?.("X-Content-Type-Options", "nosniff");
  return res.status(status).json(body);
}

function validarUuid(valor) {
  return typeof valor === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(valor);
}

function redigirAlteracoesAdministrativas(dados) {
  if (!dados || typeof dados !== "object" || !dados.campos_alterados) return dados;
  const campos = { ...dados.campos_alterados };
  delete campos.observacao_administrativa;
  return { ...dados, campos_alterados: campos };
}

function validarEdicaoAdministrativa(registro, dados) {
  const nota = String(dados.observacao_administrativa || "").trim();
  if (nota.length > 1000 || contemMarcadorClinicoExplicito(nota)) {
    throw new TypeError("A observação administrativa deve ter até 1.000 caracteres e não pode conter CID ou diagnóstico.");
  }
  if (registro.tipo_documental === "LICENCA_ATESTADO") {
    const datas = [dados.data_emissao, dados.data_inicio, dados.data_fim, dados.retorno_previsto];
    if (datas.some((data) => typeof data !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(data))) {
      throw new TypeError("Informe datas válidas para emissão, início, fim e retorno.");
    }
    const dataFim = new Date(`${dados.data_fim}T00:00:00.000Z`);
    const dataInicio = new Date(`${dados.data_inicio}T00:00:00.000Z`);
    const dataEmissao = new Date(`${dados.data_emissao}T00:00:00.000Z`);
    const retorno = new Date(`${dados.retorno_previsto}T00:00:00.000Z`);
    if ([dataEmissao, dataInicio, dataFim, retorno].some((data, indice) => Number.isNaN(data.getTime())
      || data.toISOString().slice(0, 10) !== datas[indice])) {
      throw new TypeError("Informe datas válidas para emissão, início, fim e retorno.");
    }
    const dias = Math.round((dataFim - dataInicio) / 86400000) + 1;
    const calculado = calcularAfastamento(dados.data_inicio, dias);
    if (dados.data_fim !== calculado.data_fim || dados.retorno_previsto !== calculado.retorno_previsto
      || calculado.categoria !== registro.categoria) {
      throw new TypeError("As datas não correspondem ao período e à categoria atuais do registro.");
    }
    const crm = Object.hasOwn(dados, "crm_uf") ? normalizarCrmUf(dados.crm_uf) : null;
    return {
      data_emissao: dados.data_emissao,
      data_inicio: dados.data_inicio,
      data_fim: calculado.data_fim,
      retorno_previsto: calculado.retorno_previsto,
      observacao_administrativa: nota,
      ...(crm ? { crm_uf: crm } : {}),
    };
  }
  if (registro.tipo_documental === "DECLARACAO_COMPARECIMENTO") {
    const resultado = validarComparecimento({
      data: dados.data_comparecimento,
      chegada: dados.horario_chegada || "",
      saida: dados.horario_saida || "",
      estabelecimento: dados.estabelecimento,
      profissional: dados.profissional,
      registroProfissional: dados.registro_profissional,
      observacao: nota,
    });
    return resultado;
  }
  throw new TypeError("Tipo documental não permite esta edição.");
}

function podeAdministrarLista(usuario) {
  return permissaoLicenca(usuario, "listar_admin");
}

function aplicarFiltrosLista(consulta, req, proprio, usuario) {
  consulta = consulta.is("excluido_em", null);
  if (proprio) consulta = consulta.eq("policial_id", usuario.id);
  else if (req.query?.policial_id && validarUuid(req.query.policial_id)) consulta = consulta.eq("policial_id", req.query.policial_id);
  if (req.query?.estado) consulta = consulta.eq("estado", String(req.query.estado));
  if (["ATESTADO", "LTS"].includes(String(req.query?.categoria || ""))) consulta = consulta.eq("categoria", String(req.query.categoria));
  if (req.query?.tipo_documental === "DECLARACAO_COMPARECIMENTO") consulta = consulta.eq("tipo_documental", "DECLARACAO_COMPARECIMENTO");
  else if (req.query?.tipo_documental === "LICENCA_ATESTADO") consulta = consulta.eq("tipo_documental", "LICENCA_ATESTADO");
  if (req.query?.pendente === "sim") consulta = consulta.eq("entrega_fisica_status", "PENDENTE");
  return consulta;
}

async function incluirFimEfetivo(db, registros) {
  const fimPorRegistro = new Map();
  const licencas = (registros || []).filter((item) => item.tipo_documental === "LICENCA_ATESTADO");
  for (let inicio = 0; inicio < licencas.length; inicio += 200) {
    const grupo = licencas.slice(inicio, inicio + 200);
    const ids = grupo.map((item) => item.id).filter(validarUuid);
    if (!ids.length) continue;
    let offset = 0;
    for (;;) {
      const { data, error, count } = await db.from("licencas_periodos")
        .select("id,registro_id,data_fim,criado_em", { count: "exact" }).in("registro_id", ids)
        .order("criado_em", { ascending: false }).order("id", { ascending: false })
        .range(offset, offset + 499);
      if (error) throw error;
      if (!Number.isInteger(count) || (!(data || []).length && offset < count)) {
        throw new Error("Não foi possível confirmar o limite da consulta de períodos de Licenças.");
      }
      for (const periodo of data || []) if (!fimPorRegistro.has(periodo.registro_id)) {
        fimPorRegistro.set(periodo.registro_id, periodo.data_fim);
      }
      offset += (data || []).length;
      if (offset >= count) break;
    }
  }
  return (registros || []).map((item) => ({
    ...item,
    data_fim_efetiva: item.tipo_documental === "DECLARACAO_COMPARECIMENTO"
      ? null : fimPorRegistro.get(item.id) || item.data_fim || null,
  }));
}

function filtrarPeriodoEfetivo(registros, req) {
  const situacao = String(req.query?.situacao_temporal || "");
  const dataInicio = String(req.query?.periodo_inicio || "");
  const dataFim = String(req.query?.periodo_fim || "");
  const inicioValido = /^\d{4}-\d{2}-\d{2}$/.test(dataInicio);
  const fimValido = /^\d{4}-\d{2}-\d{2}$/.test(dataFim);
  const hoje = hojeLocal();
  return (registros || []).filter((item) => {
    const comparecimento = item.tipo_documental === "DECLARACAO_COMPARECIMENTO";
    const inicio = comparecimento ? item.data_comparecimento : item.data_inicio;
    const fim = comparecimento ? item.data_comparecimento : (item.data_fim_efetiva || item.data_fim);
    if (situacao) {
      if (comparecimento) return false;
      if (situacao === "AINDA_NAO_INICIADO" && !(inicio > hoje)) return false;
      if (situacao === "EM_ANDAMENTO" && !(inicio <= hoje && fim >= hoje)) return false;
      if (situacao === "PERIODO_ENCERRADO" && !(fim < hoje)) return false;
    }
    if (inicioValido && !(fim >= dataInicio)) return false;
    if (fimValido && !(inicio <= dataFim)) return false;
    return true;
  });
}

async function listarPorIndicador(req, res, db, usuario, proprio, indicador) {
  if (!Object.values(FILTROS_INDICADORES_LICENCAS).includes(indicador)) {
    return respostaPrivada(res, 400, { error: "Indicador de Licenças inválido." });
  }
  const registros = [];
  for (let inicio = 0; ; inicio += 1000) {
    let consulta = db.from("licencas_registros").select(CAMPOS_REGISTRO)
      .order("data_inicio", { ascending: false }).range(inicio, inicio + 999);
    consulta = aplicarFiltrosLista(consulta, req, proprio, usuario);
    const { data, error } = await consulta;
    if (error) throw error;
    registros.push(...(data || []));
    if (!data || data.length < 1000) break;
  }

  const registrosComFimEfetivo = filtrarPeriodoEfetivo(await incluirFimEfetivo(db, registros), req);
  const lts = registrosComFimEfetivo.filter((item) => item.categoria === "LTS");
  const pericias = [];
  if ([FILTROS_INDICADORES_LICENCAS.aguardandoPericia, FILTROS_INDICADORES_LICENCAS.periciasAgendadas, FILTROS_INDICADORES_LICENCAS.faltasPendentes].includes(indicador)) {
    for (let inicio = 0; inicio < lts.length; inicio += 200) {
      const ids = lts.slice(inicio, inicio + 200).map((item) => item.id);
      if (!ids.length) continue;
      const { data, error } = await db.from("licencas_pericias")
        .select("id,registro_id,data_hora,estado,substitui_pericia_id").in("registro_id", ids);
      if (error) throw error;
      pericias.push(...(data || []));
    }
  }
  const selecionados = registrosDoIndicadorLicencas(registrosComFimEfetivo, pericias, indicador, hojeLocal());
  if (!selecionados) return respostaPrivada(res, 400, { error: "Indicador de Licenças inválido." });
  return respostaPrivada(res, 200, {
    registros: await identificarTitulares(db, selecionados.slice(0, 100)), total: selecionados.length, limite: 100,
    dados_clinicos_incluidos: false,
  });
}

function diagnosticoLocalDisponivel(req) {
  if (req?.__log2ciaLocalApi === true) return true;

  const host = String(req?.headers?.host || "").toLowerCase().replace(/:\d+$/, "");
  return process.env.VERCEL_ENV === "development"
    && process.env.LOG2CIA_DIAGNOSTICO_LICENCAS_LOCAL === "1"
    && ["localhost", "127.0.0.1", "[::1]"].includes(host);
}

function diagnosticarCriacaoDigital(req, res, usuario) {
  const operacao = "criar_digital";
  const permissaoInicial = usuario.modo_acesso === "policial"
    ? permissaoLicenca(usuario, operacao, { policial_id: usuario.id })
    : permissaoLicenca(usuario, operacao);
  const permissaoEscopo = permissaoLicenca(usuario, operacao, { policial_id: usuario.id });
  const titularInformado = req.body?.policial_id;
  const titularCorresponde = !titularInformado || titularInformado === usuario.id;
  const permitido = usuario.modo_acesso === "policial"
    && permissaoInicial && permissaoEscopo && titularCorresponde;
  const motivo = usuario.modo_acesso !== "policial"
    ? "MODO_INCOMPATIVEL_COM_ENVIO_DIGITAL"
    : !permissaoInicial
      ? "PERFIL_OU_MODO_NAO_AUTORIZA"
      : !permissaoEscopo
        ? "ESCOPO_PROPRIO_NEGADO"
        : !titularCorresponde
          ? "TITULAR_DIVERGE_DA_SESSAO"
          : "API_AUTORIZARIA;_RPC_NAO_CONSULTADA";

  return respostaPrivada(res, 200, {
    diagnostico_local: true,
    gravacao_realizada: false,
    perfil_cadastral: usuario.is_master === true ? "master" : (usuario.perfil_base || normalizarRole(usuario)),
    perfil_efetivo: normalizarRole(usuario),
    modo_sessao: usuario.modo_acesso,
    operacao,
    permissao_inicial: permissaoInicial,
    permissao_escopo_proprio: permissaoEscopo,
    titular_informado: Boolean(titularInformado),
    titular_corresponde_a_sessao: titularCorresponde,
    autorizaria_api: Boolean(permitido),
    rpc_consultada: false,
    motivo,
  });
}

async function listar(req, res, db, usuario) {
  const acao = String(req.query?.acao || "lista");
  if (acao === "anexo_download") return await downloadAnexo(req, res, db, usuario);
  if (usuario.perfil_base === "p1_escalante_servico_ordinario" && acao !== "resumo_escala") return respostaPrivada(res, 403, { error: "Este perfil consulta somente o resumo necessário à escala." });
  if (acao === "resumo_escala") {
    if (!permissaoLicenca(usuario, "resumo_escala")) return respostaPrivada(res, 403, { error: "Sem permissão para consultar afastamentos da escala." });
    const hoje = hojeLocal();
    const { data, error } = await db.from("licencas_registros")
      .select("id,policial_id,tipo_documental,data_inicio,data_fim,retorno_previsto,categoria,estado")
      .eq("tipo_documental", "LICENCA_ATESTADO").is("excluido_em", null)
      .in("estado", ["EM_ACOMPANHAMENTO", "CONCLUIDO"]).lte("data_inicio", hoje);
    if (error) throw error;
    const registros = await incluirFimEfetivo(db, data || []);
    return respostaPrivada(res, 200, {
      afastamentos: registros.filter((item) => item.data_inicio <= hoje && (item.data_fim_efetiva || item.data_fim) >= hoje)
        .map((item) => {
          const dataFim = item.data_fim_efetiva || item.data_fim;
          return {
            policial_id: item.policial_id, data_inicio: item.data_inicio, data_fim: dataFim,
            retorno_previsto: diaSeguinteISO(dataFim), categoria: item.categoria, estado: item.estado,
          };
        }),
    });
  }
  if (acao === "indicadores") {
    const proprio = usuario.modo_acesso === "policial";
    const escopoProprio = proprio ? { policial_id: usuario.id } : undefined;
    if (proprio ? !permissaoLicenca(usuario, "listar_proprios", escopoProprio) : !podeAdministrarLista(usuario)) {
      return respostaPrivada(res, 403, { error: "Sem permissão para consultar indicadores médicos." });
    }
    const contar = async (tabela, configurar = (consulta) => consulta) => {
      let consulta = db.from(tabela).select("id", { count: "exact", head: true });
      if (tabela === "licencas_registros") consulta = consulta.is("excluido_em", null);
      if (proprio && tabela === "licencas_registros") consulta = consulta.eq("policial_id", usuario.id);
      const resultado = await configurar(consulta);
      if (resultado.error) throw resultado.error;
      return resultado.count || 0;
    };
    const idsRegistrosVisiveis = [];
    for (let inicio = 0; ; inicio += 1000) {
      let consulta = db.from("licencas_registros").select("id").is("excluido_em", null).eq("tipo_documental", "LICENCA_ATESTADO");
      if (proprio) consulta = consulta.eq("policial_id", usuario.id);
      const { data, error } = await consulta.range(inicio, inicio + 999);
      if (error) throw error;
      idsRegistrosVisiveis.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    const contarPericiasAgendadas = async () => {
      let quantidade = 0;
      for (let inicio = 0; inicio < idsRegistrosVisiveis.length; inicio += 200) {
        const ids = idsRegistrosVisiveis.slice(inicio, inicio + 200).map(({ id }) => id);
        if (!ids.length) continue;
        const { count, error } = await db.from("licencas_pericias").select("id", { count: "exact", head: true })
          .in("registro_id", ids).eq("estado", "AGENDADA");
        if (error) throw error;
        quantidade += count || 0;
      }
      return quantidade;
    };
    const [total, atestados, lts, comparecimentos, aguardandoEntrega, periciasAgendadas] = await Promise.all([
      contar("licencas_registros"),
      contar("licencas_registros", (query) => query.eq("categoria", "ATESTADO")),
      contar("licencas_registros", (query) => query.eq("categoria", "LTS")),
      contar("licencas_registros", (query) => query.eq("tipo_documental", "DECLARACAO_COMPARECIMENTO")),
      contar("licencas_registros", (query) => query.eq("entrega_fisica_status", "PENDENTE")),
      contarPericiasAgendadas(),
    ]);
    let ltsEmAcompanhamento = [];
    for (let inicio = 0; ; inicio += 1000) {
      let consulta = db.from("licencas_registros").select("id")
        .eq("tipo_documental", "LICENCA_ATESTADO").is("excluido_em", null)
        .eq("categoria", "LTS").eq("estado", "EM_ACOMPANHAMENTO").range(inicio, inicio + 999);
      if (proprio) consulta = consulta.eq("policial_id", usuario.id);
      const { data, error } = await consulta;
      if (error) throw error;
      ltsEmAcompanhamento = ltsEmAcompanhamento.concat(data || []);
      if (!data || data.length < 1000) break;
    }
    const comPericiaAtivaOuRealizada = new Set();
    for (let inicio = 0; inicio < ltsEmAcompanhamento.length; inicio += 200) {
      const ids = ltsEmAcompanhamento.slice(inicio, inicio + 200).map(({ id }) => id);
      if (!ids.length) continue;
      const { data, error } = await db.from("licencas_pericias").select("registro_id")
        .in("registro_id", ids).in("estado", ["AGENDADA", "REALIZADA"]);
      if (error) throw error;
      for (const item of data || []) comPericiaAtivaOuRealizada.add(item.registro_id);
    }
    return respostaPrivada(res, 200, {
      indicadores: {
        total, atestados, lts, declaracoes_comparecimento: comparecimentos, aguardando_entrega: aguardandoEntrega,
        aguardando_pericia: ltsEmAcompanhamento.filter(({ id }) => !comPericiaAtivaOuRealizada.has(id)).length,
        pericias_agendadas: periciasAgendadas,
      },
    });
  }
  const proprio = usuario.modo_acesso === "policial";
  const escopoProprio = proprio ? { policial_id: usuario.id } : undefined;
  if (proprio ? !permissaoLicenca(usuario, "listar_proprios", escopoProprio) : !podeAdministrarLista(usuario)) return respostaPrivada(res, 403, { error: "Sem permissão para consultar registros médicos." });
  if (req.query?.indicador) return listarPorIndicador(req, res, db, usuario, proprio, String(req.query.indicador));
  const filtrosPrecisao = Boolean(req.query?.situacao_temporal
    || /^\d{4}-\d{2}-\d{2}$/.test(String(req.query?.periodo_inicio || ""))
    || /^\d{4}-\d{2}-\d{2}$/.test(String(req.query?.periodo_fim || "")));
  if (filtrosPrecisao) {
    const candidatos = [];
    for (let inicio = 0; ; inicio += 1000) {
      let query = db.from("licencas_registros").select(CAMPOS_REGISTRO).order("data_inicio", { ascending: false });
      query = aplicarFiltrosLista(query, req, proprio, usuario);
      const { data, error } = await query.range(inicio, inicio + 999);
      if (error) throw error;
      candidatos.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    const registros = filtrarPeriodoEfetivo(await incluirFimEfetivo(db, candidatos), req);
    return respostaPrivada(res, 200, {
      registros: await identificarTitulares(db, registros.slice(0, 100)),
      total: registros.length, limite: 100, dados_clinicos_incluidos: false,
    });
  }
  let query = db.from("licencas_registros").select(CAMPOS_REGISTRO, { count: "exact" }).order("data_inicio", { ascending: false });
  query = aplicarFiltrosLista(query, req, proprio, usuario);
  const { data, error, count } = await query.limit(100);
  if (error) throw error;
  const registros = await incluirFimEfetivo(db, data || []);
  return respostaPrivada(res, 200, { registros: await identificarTitulares(db, registros), total: count ?? registros.length, limite: 100, dados_clinicos_incluidos: false });
}

async function downloadAnexo(req, res, db, usuario) {
  const anexoId = String(req.query?.id || "");
  if (!validarUuid(anexoId)) return respostaPrivada(res, 400, { error: "Identificador do anexo inválido." });
  const escopoProprio = { policial_id: usuario.id };
  const podeConsultarAntesDoRegistro = usuario.modo_acesso === "policial"
    ? permissaoLicenca(usuario, "listar_proprios", escopoProprio)
    : permissaoLicenca(usuario, "anexo_download");
  if (!podeConsultarAntesDoRegistro) return respostaPrivada(res, 403, { error: "Sem permissão para acessar este anexo." });
  const { data: anexo, error } = await db.from("licencas_anexos")
    .select("id,registro_id,objeto_path,nome_original,mime_type,estado,tipo_anexo")
    .eq("id", anexoId).eq("estado", "VALIDADO").maybeSingle();
  if (error) throw error;
  if (!anexo) return respostaPrivada(res, 404, { error: "Anexo não encontrado." });
  const { data: registro, error: erroRegistro } = await db.from("licencas_registros")
    .select("id,policial_id,excluido_em").eq("id", anexo.registro_id).is("excluido_em", null).maybeSingle();
  if (erroRegistro) throw erroRegistro;
  if (!registro || !permissaoLicenca(usuario, "anexo_download", registro)) return respostaPrivada(res, 403, { error: "Sem permissão para acessar este anexo." });
  const visualizar = req.query?.visualizar === "1";
  if (visualizar && !["application/pdf", "image/jpeg", "image/png"].includes(anexo.mime_type)) {
    return respostaPrivada(res, 415, { error: "Este formato não pode ser visualizado no navegador." });
  }
  const { data, error: erroUrl } = await db.storage.from(BUCKET).createSignedUrl(
    anexo.objeto_path, 60, { download: visualizar ? false : anexo.nome_original },
  );
  if (erroUrl) throw erroUrl;
  const { error: erroAuditoria } = await db.rpc("licencas_operar_v2", {
    p_acao: "anexo_url_emitida", p_ator_id: usuario.id,
    p_dados: { registro_id: registro.id, anexo_id: anexo.id, modo_acesso: usuario.modo_acesso },
  });
  if (erroAuditoria) throw erroAuditoria;
  return respostaPrivada(res, 200, { url: data.signedUrl, expira_em_segundos: 60 });
}

async function detalhe(req, res, db, usuario) {
  if (usuario.perfil_base === "p1_escalante_servico_ordinario") return respostaPrivada(res, 403, { error: "Este perfil não tem acesso aos detalhes médicos." });
  const permissaoInicial = usuario.modo_acesso === "policial"
    ? permissaoLicenca(usuario, "ler_proprio", { policial_id: usuario.id })
    : permissaoLicenca(usuario, "ler_admin");
  if (!permissaoInicial) return respostaPrivada(res, 403, { error: "Sem permissão para consultar este registro." });
  const id = String(req.query?.id || "");
  if (!validarUuid(id)) return respostaPrivada(res, 400, { error: "Identificador do registro inválido." });
  const { data: registro, error } = await db.from("licencas_registros").select(CAMPOS_REGISTRO).eq("id", id).is("excluido_em", null).maybeSingle();
  if (error) throw error;
  if (!registro) return respostaPrivada(res, 404, { error: "Registro não encontrado." });
  const proprio = registro.policial_id === usuario.id;
  const op = proprio && usuario.modo_acesso === "policial" ? "ler_proprio" : "ler_admin";
  if (!permissaoLicenca(usuario, op, registro)) return respostaPrivada(res, 403, { error: "Sem permissão para consultar este registro." });
  const [periodos, pericias, eventos, policiaisTitulares] = await Promise.all([
    db.from("licencas_periodos").select("id,registro_id,data_inicio,data_fim,retorno_previsto,origem,criado_por,criado_em").eq("registro_id", id).order("criado_em").order("id"),
    db.from("licencas_pericias").select(CAMPOS_PERICIA).eq("registro_id", id).order("data_hora"),
    db.from("licencas_eventos").select("id,registro_id,ator_id,tipo,pericia_id,anexo_id,dados,criado_em").eq("registro_id", id).order("criado_em"),
    db.from("policiais").select(CAMPOS_IDENTIFICACAO_POLICIAL).eq("id", registro.policial_id).maybeSingle(),
  ]);
  for (const resultado of [periodos, pericias, eventos]) if (resultado.error) throw resultado.error;
  if (policiaisTitulares.error) throw policiaisTitulares.error;
  const eventosRegistros = eventos.data || [];
  const periodosRegistros = periodos.data || [];
  const ultimoPeriodo = periodosRegistros.at(-1) || null;
  const [{ data: restritos, error: erroRestritos }, { data: anexos, error: erroAnexos }] = await Promise.all([
    db.from("licencas_dados_restritos").select("registro_id,cid,medico_nome,crm_uf,estabelecimento,profissional,registro_profissional,observacao_administrativa,atualizado_em").eq("registro_id", id).maybeSingle(),
    db.from("licencas_anexos").select("id,registro_id,nome_original,mime_type,tamanho_bytes,estado,criado_em,validado_em,tipo_anexo,pericia_id,criado_por").eq("registro_id", id).order("criado_em"),
  ]);
  if (erroRestritos) throw erroRestritos;
  if (erroAnexos) throw erroAnexos;
  const periciasRegistros = pericias.data || [];
  const anexosRegistros = anexos || [];
  const atoresIds = [...new Set([
    ...eventosRegistros.map((item) => item.ator_id),
    ...periciasRegistros.map((item) => item.criado_por),
    ...anexosRegistros.map((item) => item.criado_por),
  ].filter(validarUuid))];
  let atoresPorId = new Map();
  if (atoresIds.length) {
    const { data: atores, error: erroAtores } = await db.from("policiais")
      .select(CAMPOS_IDENTIFICACAO_POLICIAL)
      .in("id", atoresIds);
    if (erroAtores) throw erroAtores;
    atoresPorId = new Map((atores || []).map((ator) => [ator.id, ator]));
  }
  const roleDetalhe = normalizarRole(usuario);
  const podeConsultarObservacoesAdministrativas = usuario.modo_acesso === "administrativo"
    && (roleDetalhe === "p1" || roleDetalhe === "master" || usuario.is_master === true
      || String(usuario.perfil_base || "").trim().toLowerCase() === "master");
  const body = {
    registro: {
      ...registro,
      data_fim_efetiva: ultimoPeriodo?.data_fim || registro.data_fim || null,
      retorno_previsto_efetivo: ultimoPeriodo?.retorno_previsto || registro.retorno_previsto || null,
      policial: policiaisTitulares.data || null,
    }, periodos: periodosRegistros,
    pericias: periciasRegistros.map((item) => ({ ...item, criador: atoresPorId.get(item.criado_por) || null })),
    eventos: eventosRegistros.map((item) => {
      const dados = item.tipo === "ESTADO_ALTERADO" && !podeConsultarObservacoesAdministrativas
        ? redigirAlteracoesAdministrativas(Object.fromEntries(Object.entries(item.dados || {}).filter(([chave]) => !["observacao_administrativa", "justificativa"].includes(chave))))
        : item.dados;
      return { ...item, dados, ator: atoresPorId.get(item.ator_id) || null };
    }),
    dados_restritos: restritos, anexos: anexosRegistros.map((item) => ({ ...item, criador: atoresPorId.get(item.criado_por) || null })),
  };
  return respostaPrivada(res, 200, body);
}

async function executarMutacao(req, res, db, usuario) {
  const dados = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const acao = String(dados.acao || "");
  const role = normalizarRole(usuario);
  const operacao = {
    criar: dados.origem === "PRESENCIAL_P1" ? "criar_presencial" : "criar_digital",
    receber: "receber", periodo: "periodo", pericia_agendar: "pericia",
    pericia_evento: "pericia", editar_registro: "editar_registro",
    anexo_reservar: "anexar", laudo_reservar: "anexar_laudo", excluir: "excluir",
    concluir_acompanhamento: "concluir_acompanhamento",
    reabrir_acompanhamento: "reabrir_acompanhamento",
  }[acao];
  if (!operacao) return respostaPrivada(res, 400, { error: "Operação inválida." });
  const permissaoInicial = usuario.modo_acesso === "policial"
    ? permissaoLicenca(usuario, operacao, { policial_id: usuario.id })
    : permissaoLicenca(usuario, operacao);
  if (!permissaoInicial) return respostaPrivada(res, 403, { error: "Sem permissão para esta operação." });
  if (acao === "excluir" && dados.confirmacao_explicita !== true) return respostaPrivada(res, 400, { error: "Confirme explicitamente a exclusão lógica do registro." });
  const id = dados.registro_id;
  let registro = null;
  if (acao !== "criar") {
    if (!validarUuid(id)) return respostaPrivada(res, 400, { error: "Identificador do registro inválido." });
    const { data, error } = await db.from("licencas_registros").select("id,policial_id,categoria,tipo_documental,estado,excluido_em").eq("id", id).is("excluido_em", null).maybeSingle();
    if (error) throw error;
    if (!data) return respostaPrivada(res, 404, { error: "Registro não encontrado." });
    registro = data;
  }
  const escopoPermissao = acao === "criar" && dados.origem === "DIGITAL_POLICIAL"
    ? { policial_id: usuario.id }
    : registro;
  if (!permissaoLicenca(usuario, operacao, escopoPermissao)) return respostaPrivada(res, 403, { error: "Sem permissão para esta operação." });

  if (acao === "editar_registro") {
    if (usuario.modo_acesso !== "administrativo") return respostaPrivada(res, 403, { error: "A edição exige modo administrativo." });
    if (registro.estado !== "EM_ACOMPANHAMENTO") return respostaPrivada(res, 409, { error: "Somente registros em acompanhamento podem ser corrigidos." });
    try {
      const campos = validarEdicaoAdministrativa(registro, dados);
      for (const chave of Object.keys(dados)) {
        if (!new Set(["acao", "registro_id", ...Object.keys(campos)]).has(chave)) {
          return respostaPrivada(res, 400, { error: "Campo não permitido para edição." });
        }
      }
      Object.assign(dados, campos, { registro_id: id });
    } catch (erroValidacao) {
      return respostaPrivada(res, 400, { error: erroValidacao.message || "Dados inválidos para edição." });
    }
  }

  if (acao.startsWith("pericia_") && (registro.tipo_documental !== "LICENCA_ATESTADO" || registro.categoria !== "LTS")) {
    return respostaPrivada(res, 403, { error: "Perícias são permitidas somente para registros LTS." });
  }

  if (acao === "excluir") {
    const justificativa = String(dados.justificativa || "").trim();
    if (justificativa.length < 10 || justificativa.length > 500) return respostaPrivada(res, 400, { error: "Informe uma justificativa administrativa de 10 a 500 caracteres." });
    if (contemMarcadorClinicoExplicito(justificativa)) return respostaPrivada(res, 400, { error: "A justificativa deve ser administrativa e não pode incluir CID ou diagnóstico." });
    dados.justificativa = justificativa;
  }
  if (acao === "concluir_acompanhamento") {
    dados.observacao_administrativa = String(dados.observacao_administrativa || "").trim();
    if (dados.observacao_administrativa.length > 1000) return respostaPrivada(res, 400, { error: "A observação administrativa deve ter até 1.000 caracteres." });
    if (contemMarcadorClinicoExplicito(dados.observacao_administrativa)) return respostaPrivada(res, 400, { error: "A observação deve ser administrativa e não pode incluir CID ou diagnóstico." });
  }
  if (acao === "reabrir_acompanhamento") {
    dados.justificativa = String(dados.justificativa || "").trim();
    if (dados.justificativa.length < 10 || dados.justificativa.length > 500) return respostaPrivada(res, 400, { error: "Informe uma justificativa administrativa de 10 a 500 caracteres." });
    if (contemMarcadorClinicoExplicito(dados.justificativa)) return respostaPrivada(res, 400, { error: "A justificativa deve ser administrativa e não pode incluir CID ou diagnóstico." });
  }

  dados.modo_acesso = usuario.modo_acesso;
  if (acao === "pericia_agendar") {
    const dataHora = new Date(dados.data_hora);
    const local = String(dados.local || "").trim();
    const observacoes = String(dados.observacoes || "").trim();
    if (!dados.data_hora || Number.isNaN(dataHora.getTime()) || !local || local.length > 240 || observacoes.length > 2000) {
      return respostaPrivada(res, 400, { error: "Informe data, horário e local válidos para a perícia." });
    }
    if (contemMarcadorClinicoExplicito(observacoes)) return respostaPrivada(res, 400, { error: "Informe apenas dados administrativos. Não registre CID ou diagnóstico." });
    if (dados.substitui_pericia_id && !validarUuid(dados.substitui_pericia_id)) {
      return respostaPrivada(res, 400, { error: "Identificador do agendamento anterior inválido." });
    }
    dados.data_hora = dataHora.toISOString();
    dados.local = local;
    dados.observacoes = observacoes || null;
  }
  if (acao === "pericia_evento") {
    if (!validarUuid(dados.pericia_id) || !["REALIZADA", "FALTA", "CANCELADA"].includes(dados.estado)) {
      return respostaPrivada(res, 400, { error: "Situação ou identificador da perícia inválido." });
    }
    dados.motivo_informado = String(dados.motivo_informado || "").trim();
    dados.observacoes_administrativas = String(dados.observacoes_administrativas || "").trim();
    if (dados.motivo_informado.length > 500 || dados.observacoes_administrativas.length > 2000) {
      return respostaPrivada(res, 400, { error: "As informações administrativas excedem o limite permitido." });
    }
    if (contemMarcadorClinicoExplicito(dados.motivo_informado) || contemMarcadorClinicoExplicito(dados.observacoes_administrativas)) {
      return respostaPrivada(res, 400, { error: "Informe apenas dados administrativos. Não registre CID ou diagnóstico." });
    }
  }
  if (acao === "criar") {
    if (dados.origem === "DIGITAL_POLICIAL") {
      if (usuario.modo_acesso !== "policial") return respostaPrivada(res, 403, { error: "O envio digital exige o modo Policial." });
      if (dados.policial_id && dados.policial_id !== usuario.id) return respostaPrivada(res, 403, { error: "O policial só pode enviar registro próprio." });
      dados.policial_id = usuario.id;
    } else if (typeof dados.policial_id !== "string" || !validarUuid(dados.policial_id)) {
      return respostaPrivada(res, 400, { error: "Policial inválido." });
    }
    if (dados.origem === "PRESENCIAL_P1") {
      const master = usuario.is_master === true || role === "master"
        || String(usuario.perfil_base || "").trim().toLowerCase() === "master";
      if (usuario.modo_acesso !== "administrativo" || (role !== "p1" && !master)) {
        return respostaPrivada(res, 403, { error: "Somente P1 ou Master administrativo pode cadastrar presencialmente." });
      }
      if (!master && !usuario.unidade) return respostaPrivada(res, 403, { error: "A unidade do P1 não está definida para validar o titular." });
      const { data: titular, error: erroTitular } = await db.from("policiais").select("id,unidade").eq("id", dados.policial_id).maybeSingle();
      if (erroTitular) throw erroTitular;
      if (!titular || (!master && titular.unidade !== usuario.unidade)) return respostaPrivada(res, 403, { error: "O cadastro presencial deve pertencer à unidade autorizada." });
    }
    if (dados.tipo_documental === "DECLARACAO_COMPARECIMENTO") {
      try {
        Object.assign(dados, validarComparecimento({
          data: dados.data_comparecimento,
          chegada: String(dados.horario_chegada || ""),
          saida: String(dados.horario_saida || ""),
          estabelecimento: dados.estabelecimento,
          profissional: dados.profissional,
          registroProfissional: dados.registro_profissional,
          observacao: dados.observacao_administrativa,
        }));
      } catch (erroValidacao) { return respostaPrivada(res, 400, { error: erroValidacao.message }); }
      dados.tipo_documental = "DECLARACAO_COMPARECIMENTO";
      dados.cid = null;
    } else {
      dados.tipo_documental = "LICENCA_ATESTADO";
      const medicoNome = String(dados.medico_nome || "").trim();
      let crm;
      try { crm = normalizarCrmUf(dados.crm_uf); } catch { return respostaPrivada(res, 400, { error: "Dados do profissional de saúde inválidos." }); }
      if (!medicoNome || medicoNome.length > 180) return respostaPrivada(res, 400, { error: "Dados do profissional de saúde inválidos." });
      dados.medico_nome = medicoNome;
      dados.crm_uf = crm;
      if (dados.cid != null && (typeof dados.cid !== "string" || dados.cid.trim().length > 32)) return respostaPrivada(res, 400, { error: "CID inválido." });
      dados.cid = typeof dados.cid === "string" ? dados.cid.trim() || null : null;
    }
  }

  if (acao === "anexo_reservar" || acao === "laudo_reservar") {
    if (registro.estado === "CONCLUIDO") return respostaPrivada(res, 409, { error: "Reabra o acompanhamento antes de anexar documentos." });
    if (acao === "laudo_reservar" && (registro.tipo_documental !== "LICENCA_ATESTADO"
      || registro.categoria !== "LTS" || !validarUuid(dados.pericia_id))) {
      return respostaPrivada(res, 400, { error: "O laudo deve estar associado a uma perícia de registro LTS." });
    }
    const nome = Array.from(String(dados.nome_original || ""), (caractere) => {
      const codigo = caractere.charCodeAt(0);
      return caractere === "/" || caractere === "\\" ? "_" : codigo < 32 || codigo === 127 ? "" : caractere;
    }).join("").slice(0, 180);
    const mime = String(dados.mime_type || "");
    const tamanho = Number(dados.tamanho_bytes);
    if (!nome || !Number.isInteger(tamanho) || tamanho < 1 || tamanho > LIMITE_ARQUIVO_LICENCA || !["application/pdf", "image/jpeg", "image/png"].includes(mime)) {
      return respostaPrivada(res, 400, { error: "Arquivo inválido ou acima do limite de 5 MB." });
    }
    const extensao = nome.split(".").pop().toLowerCase();
    const permitidas = { "application/pdf": ["pdf"], "image/jpeg": ["jpg", "jpeg"], "image/png": ["png"] };
    if (!permitidas[mime]?.includes(extensao)) return respostaPrivada(res, 400, { error: "Extensão não corresponde ao tipo do arquivo." });
    dados.nome_original = nome;
    dados.objeto_path = acao === "laudo_reservar"
      ? `${registro.policial_id}/${id}/pericias/${dados.pericia_id}/${randomUUID()}.${extensao}`
      : `${registro.policial_id}/${id}/${randomUUID()}.${extensao}`;
  }

  const acaoRpc = acao === "pericia_agendar" && dados.substitui_pericia_id
    ? "pericia_agendar_v2"
    : acao === "pericia_evento" && (dados.motivo_informado || dados.observacoes_administrativas)
      ? "pericia_evento_v2"
      : acao;
  const usaV5 = acao === "receber" || (acao === "editar_registro" && Object.hasOwn(dados, "crm_uf"));
  const usaV4 = ["editar_registro", "anexo_reservar", "laudo_reservar"].includes(acao);
  if (acao === "editar_registro" || acao === "anexo_reservar" || acao === "laudo_reservar") dados.modo_acesso = usuario.modo_acesso;
  const rpc = usaV5 ? "licencas_operar_v5" : usaV4 ? "licencas_operar_v4" : "licencas_operar_v3";
  const rpcAcao = acao === "laudo_reservar" ? "laudo_reservar" : acao === "anexo_reservar" ? "anexo_reservar" : acaoRpc;
  const dadosRpc = acao === "editar_registro" ? { ...dados } : dados;
  if (acao === "editar_registro") delete dadosRpc.acao;
  const { data: resultado, error } = await db.rpc(rpc, { p_acao: rpcAcao, p_ator_id: usuario.id, p_dados: dadosRpc });
  if (error) {
    if (error.code === "42883") return respostaPrivada(res, 503, { error: usaV5
      ? "A atualização manual de recebimento e CRM ainda não foi aplicada. Nenhuma alteração foi registrada."
      : usaV4 ? "A atualização manual de edição e laudos ainda não foi aplicada. Nenhuma alteração foi registrada."
      : "A atualização manual das operações de Licenças ainda não foi aplicada. Nenhuma alteração foi registrada." });
    if (["pericia_agendar_v2", "pericia_evento_v2"].includes(acaoRpc) && error.code === "22023" && /Operação inválida/i.test(error.message || "")) {
      return respostaPrivada(res, 503, { error: "O controle completo de perícias depende da atualização manual da RPC. Nenhuma alteração foi registrada." });
    }
    if (error.code === "42501") return respostaPrivada(res, 403, { error: "Operação não autorizada." });
    if (["22023", "22P02", "23514"].includes(error.code)) return respostaPrivada(res, 400, { error: "Dados inválidos para esta operação." });
    if (error.code === "P0002") return respostaPrivada(res, 404, { error: "Registro não encontrado." });
    if (error.code === "40001") return respostaPrivada(res, 409, { error: "O estado do registro mudou. Atualize e tente novamente." });
    if (error.code === "55000") return respostaPrivada(res, 409, { error: error.message || "Há pendências administrativas que impedem esta transição." });
    throw error;
  }
  if (acao === "anexo_reservar" || acao === "laudo_reservar") {
    const { data: signed, error: signedError } = await db.storage.from(BUCKET).createSignedUploadUrl(dados.objeto_path);
    if (signedError || !signed?.token) {
      await db.rpc("licencas_operar_v3", {
        p_acao: "anexo_rejeitar", p_ator_id: usuario.id,
        p_dados: { registro_id: registro.id, anexo_id: resultado?.anexo_id, modo_acesso: usuario.modo_acesso },
      });
      return respostaPrivada(res, 503, { error: "O armazenamento privado ainda não está configurado para receber anexos." });
    }
    return respostaPrivada(res, 201, { anexo_id: resultado?.anexo_id, signed_url: signed.signedUrl, limite_bytes: LIMITE_ARQUIVO_LICENCA });
  }
  return respostaPrivada(res, 200, { resultado });
}

async function validarAnexo(req, res, db, usuario) {
  const dados = req.body || {};
  if (!validarUuid(dados.registro_id) || !validarUuid(dados.anexo_id)) return respostaPrivada(res, 400, { error: "Identificadores inválidos." });
  if (!permissaoLicenca(usuario, "validar_anexo_proprio", { policial_id: usuario.id })) return respostaPrivada(res, 403, { error: "Sem permissão para validar este anexo." });
  const { data: registro, error: erroRegistro } = await db.from("licencas_registros").select("id,policial_id,estado").eq("id", dados.registro_id).is("excluido_em", null).maybeSingle();
  if (erroRegistro) throw erroRegistro;
  if (!registro) return respostaPrivada(res, 404, { error: "Registro não encontrado." });
  if (registro.estado === "CONCLUIDO") return respostaPrivada(res, 409, { error: "Reabra o acompanhamento antes de validar anexos." });
  const podeValidar = permissaoLicenca(usuario, "validar_anexo_proprio", registro);
  if (!podeValidar) return respostaPrivada(res, 403, { error: "Sem permissão para validar este anexo." });
  const { data: anexo, error: erroAnexo } = await db.from("licencas_anexos").select("id,objeto_path,nome_original,mime_type,tamanho_bytes,estado,tipo_anexo").eq("id", dados.anexo_id).eq("registro_id", dados.registro_id).maybeSingle();
  if (erroAnexo) throw erroAnexo;
  if (!anexo || anexo.estado !== "PENDENTE_VALIDACAO") return respostaPrivada(res, 404, { error: "Anexo pendente não encontrado." });
  if (dados.tipo_anexo && dados.tipo_anexo !== anexo.tipo_anexo) return respostaPrivada(res, 400, { error: "O tipo do anexo não corresponde à reserva." });
  const { data: arquivo, error: erroDownload } = await db.storage.from(BUCKET).download(anexo.objeto_path);
  if (erroDownload || !arquivo) {
    await db.rpc("licencas_operar_v3", { p_acao: "anexo_rejeitar", p_ator_id: usuario.id, p_dados: { registro_id: dados.registro_id, anexo_id: anexo.id, modo_acesso: usuario.modo_acesso } });
    return respostaPrivada(res, 422, { error: "Arquivo não recebido ou inválido." });
  }
  const buffer = Buffer.from(await arquivo.arrayBuffer());
  try {
    validarAnexoMedico({ nome: anexo.nome_original, mime: anexo.mime_type, tamanho: buffer.length, assinatura: buffer.subarray(0, 16) });
    if (buffer.length !== anexo.tamanho_bytes) throw new TypeError("O tamanho recebido difere do reservado.");
  } catch {
    await db.rpc("licencas_operar_v3", { p_acao: "anexo_rejeitar", p_ator_id: usuario.id, p_dados: { registro_id: dados.registro_id, anexo_id: anexo.id, modo_acesso: usuario.modo_acesso } });
    return respostaPrivada(res, 422, { error: "Assinatura ou tamanho do arquivo não confere." });
  }
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  const { data: resultado, error } = await db.rpc("licencas_operar_v3", { p_acao: "anexo_validar", p_ator_id: usuario.id, p_dados: { registro_id: dados.registro_id, anexo_id: anexo.id, sha256, modo_acesso: usuario.modo_acesso } });
  if (error) throw error;
  return respostaPrivada(res, 200, { anexo: resultado });
}

export default async function handler(req, res) {
  try {
    const pediuDiagnostico = req.method === "POST" && req.body?.acao === "diagnostico_local_criar";
    if (pediuDiagnostico && !diagnosticoLocalDisponivel(req)) {
      return respostaPrivada(res, 404, { error: "Rota não encontrada." });
    }
    const usuario = await usuarioAutenticado(req, res);
    if (!usuario) return;
    const db = supabaseAdmin();
    const { data: perfilReal, error: erroPerfil } = await db.from("policiais")
      .select("*").eq("id", usuario.id).maybeSingle();
    if (erroPerfil) throw erroPerfil;
    usuario.perfil_base = String(perfilReal?.role || "").trim().toLowerCase();
    usuario.is_master = perfilReal?.is_master === true;
    usuario.unidade = perfilReal?.unidade || usuario.unidade;
    if (pediuDiagnostico) return diagnosticarCriacaoDigital(req, res, usuario);
    if (req.method === "GET") {
      if (req.query?.acao === "detalhe") return await detalhe(req, res, db, usuario);
      return await listar(req, res, db, usuario);
    }
    if (req.method === "POST") {
      if (req.body?.acao === "anexo_validar_upload") return await validarAnexo(req, res, db, usuario);
      return await executarMutacao(req, res, db, usuario);
    }
    res.setHeader?.("Allow", "GET, POST");
    return respostaPrivada(res, 405, { error: "Método não permitido." });
  } catch {
    return respostaPrivada(res, 500, { error: "Não foi possível processar o módulo de licenças médicas." });
  }
}
