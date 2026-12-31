import { respostaErro, supabaseAdmin, usuarioAutenticado } from "../_server.js";
import { enriquecerUnidadesFolgaComConcessoes } from "../_bancoHorasFolgas.js";
import { permissoesPermuta, validarServicoInformado } from "./rules.js";
import { ehPostoOficial } from "../../../src/utils/hierarquiaPolicial.js";
import { policialStatusAtivo } from "../../../src/utils/efetivoAtual.js";
import { dataHojeFortaleza, dispensaSobrepoePeriodo, periodoDispensasEscala, somarDiasIso } from "../../../src/utils/bancoHorasDispensasEscala.js";

const UUID_VALIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATA_VALIDA = /^\d{4}-\d{2}-\d{2}$/;
const LIMITE_MOTIVO_PERMUTA = 500;
const TAMANHO_PAGINA = 1000;
const TAMANHO_LOTE_IDS = 100;
const TAMANHO_LOTE_MINI_CALENDARIO = 25;
const texto = (valor) => typeof valor === "string" ? valor.trim() : "";
const origemFolgaEscala = (valor) => {
  const origem = texto(valor);
  return !origem || origem === "Saldo anterior — origem não identificada" ? "Origem não registrada" : origem;
};
const ERROS_CONFIRMAR = {
  confirmacaoDuplicada: "Este policial já confirmou a permuta.",
  estadoIncompativel: "A permuta não está aguardando confirmação.",
  conflitoServico: "Há conflito de horário com outra permuta ativa.",
};

export function classificarErroConfirmacao(error) {
  const codigo = ["23505", "40001"].includes(error?.code) ? error.code : "OUTRO";
  const mensagem = typeof error?.message === "string" ? error.message : "";

  if (codigo === "23505" && mensagem === ERROS_CONFIRMAR.confirmacaoDuplicada) {
    return { sqlstate: codigo, condicao: "CONFIRMACAO_DUPLICADA" };
  }
  if (codigo === "40001" && mensagem === ERROS_CONFIRMAR.estadoIncompativel) {
    return { sqlstate: codigo, condicao: "ESTADO_INCOMPATIVEL" };
  }
  if (codigo === "23505" && mensagem === ERROS_CONFIRMAR.conflitoServico) {
    return { sqlstate: codigo, condicao: "CONFLITO_SERVICO_RECIPROCO" };
  }
  if (codigo === "23505") return { sqlstate: codigo, condicao: "OUTRA_VIOLACAO_UNICIDADE" };
  if (codigo === "40001") return { sqlstate: codigo, condicao: "OUTRA_CONDICAO_CONCORRENCIA" };
  return { sqlstate: codigo, condicao: "OUTRO_ERRO" };
}

function dataIsoValida(valor) {
  if (!DATA_VALIDA.test(valor)) return false;
  const [ano, mes, dia] = valor.split("-").map(Number);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  return data.getUTCFullYear() === ano && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;
}

function statusDoErro(error) {
  if (error?.code === "P0002") return 404;
  if (["22023", "22P02", "23503"].includes(error?.code)) return 400;
  if (["23505", "40001", "42501"].includes(error?.code)) return error.code === "42501" ? 403 : 409;
  if (["42P01", "42883", "PGRST202", "PGRST205"].includes(error?.code)) return 503;
  return 500;
}

function mensagemDoErro(error) {
  if (statusDoErro(error) === 503) return "O módulo de Permutas depende da migration manual ainda não aplicada.";
  if (statusDoErro(error) === 500) return "Não foi possível concluir a operação de permuta.";
  return error?.message || "Não foi possível concluir a operação de permuta.";
}

function sanitizarEventoHistorico(evento, permuta, usuario, permissoes, policialPorId) {
  const seguro = { ...evento, ator: policialPorId.get(evento.ator_id) || null };
  const ehDecisao = ["DEFERIDA", "INDEFERIDA"].includes(evento.tipo_evento);
  if (!ehDecisao) {
    delete seguro.mensagem_escalante;
    delete seguro.mensagem_policial_1;
    delete seguro.mensagem_policial_2;
  } else {
    if (!permissoes.consultar_geral) delete seguro.mensagem_escalante;
    if (!permissoes.decidir && usuario.id !== permuta.solicitante_id) delete seguro.mensagem_policial_1;
    if (!permissoes.decidir && usuario.id !== permuta.destinatario_id) delete seguro.mensagem_policial_2;
  }
  // A justificativa única dos registros antigos é administrativa e não pode
  // ser reinterpretada nem apresentada como uma das mensagens privadas novas.
  if (!permissoes.decidir) delete seguro.justificativa;
  return seguro;
}

async function buscarTodasPaginas(criarConsulta) {
  const registros = [];
  for (let inicio = 0; ; inicio += TAMANHO_PAGINA) {
    const { data, error } = await criarConsulta(inicio, inicio + TAMANHO_PAGINA - 1);
    if (error) throw error;
    const pagina = data || [];
    registros.push(...pagina);
    if (pagina.length < TAMANHO_PAGINA) return registros;
  }
}

async function buscarRelacionadosPaginados(db, tabela, idsPermutas, colunaOrdem) {
  const registros = [];
  for (let inicio = 0; inicio < idsPermutas.length; inicio += TAMANHO_LOTE_IDS) {
    const lote = idsPermutas.slice(inicio, inicio + TAMANHO_LOTE_IDS);
    const pagina = await buscarTodasPaginas((inicioPagina, fimPagina) =>
      db.from(tabela).select("*").in("permuta_id", lote)
        .order(colunaOrdem).range(inicioPagina, fimPagina));
    registros.push(...pagina);
  }
  return registros;
}

async function buscarPorIdsPaginados(db, tabela, colunaId, ids, selecao = "*") {
  const registros = [];
  for (let inicio = 0; inicio < ids.length; inicio += TAMANHO_LOTE_IDS) {
    const lote = ids.slice(inicio, inicio + TAMANHO_LOTE_IDS);
    registros.push(...await buscarTodasPaginas((de, ate) => db.from(tabela).select(selecao).in(colunaId, lote).range(de, ate)));
  }
  return registros;
}

async function buscarDecisoesPermutaPaginadas(db, idsPermutas) {
  const registros = [];
  for (let inicio = 0; inicio < idsPermutas.length; inicio += TAMANHO_LOTE_IDS) {
    const lote = idsPermutas.slice(inicio, inicio + TAMANHO_LOTE_IDS);
    registros.push(...await buscarTodasPaginas((de, ate) => db.from("permutas_servico_historico")
      .select("id,permuta_id,ator_id,tipo_evento,estado_novo,ocorrido_em,mensagem_escalante,mensagem_policial_1,mensagem_policial_2")
      .in("permuta_id", lote).in("tipo_evento", ["DEFERIDA", "INDEFERIDA"])
      .order("ocorrido_em").order("id").range(de, ate)));
  }
  return registros;
}

async function buscarPoliciaisRelacionados(db, idsPoliciais) {
  const registros = [];
  for (let inicio = 0; inicio < idsPoliciais.length; inicio += TAMANHO_LOTE_IDS) {
    const lote = idsPoliciais.slice(inicio, inicio + TAMANHO_LOTE_IDS);
    const { data, error } = await db.from("policiais")
      .select("id,nome_completo,nome_guerra,posto_graduacao,numeral").in("id", lote);
    if (error) throw error;
    registros.push(...(data || []));
  }
  return registros;
}

async function listarDispensasAutorizadasUnidade(db, usuario, permissoes, dataInicio, dataFim) {
  const policiaisUnidade = await buscarTodasPaginas((de, ate) => db.from("policiais")
    .select("id,nome_guerra,posto_graduacao,matricula,numeral")
    .eq("unidade", usuario.unidade).range(de, ate));
  const policialPorId = new Map(policiaisUnidade.map((policial) => [policial.id, policial]));
  const idsPoliciais = policiaisUnidade.map((policial) => policial.id);
  if (!idsPoliciais.length) return [];

  const inicioBusca = somarDiasIso(dataInicio, -1);
  const camposSolicitacao = "id,policial_id,tipo,status,data_servico,turno,turno_descricao,horas_solicitadas,origem_dispensa,analisada_por,analisada_em,aplicacao_escala_status,aplicacao_escala_por,aplicacao_escala_em"
    + (permissoes.decidir ? ",parecer" : "");
  const registros = [];
  for (let inicioIds = 0; inicioIds < idsPoliciais.length; inicioIds += TAMANHO_LOTE_IDS) {
    const lote = idsPoliciais.slice(inicioIds, inicioIds + TAMANHO_LOTE_IDS);
    registros.push(...await buscarTodasPaginas((de, ate) => db.from("banco_horas_solicitacoes")
      .select(camposSolicitacao)
      .eq("tipo", "dispensa").eq("status", "deferida")
      .in("policial_id", lote).gte("data_servico", inicioBusca).lte("data_servico", dataFim)
      .order("data_servico", { ascending: true }).order("id", { ascending: true })
      .range(de, ate)));
  }

  const idsDispensas = registros.map((item) => item.id).filter(Boolean);
  const movimentosPorSolicitacao = new Map();
  const reservasPorSolicitacao = new Map();
  if (idsDispensas.length) {
    const movimentos = await buscarPorIdsPaginados(db, "banco_horas_movimentacoes", "solicitacao_id", idsDispensas,
      "id,solicitacao_id,tipo,horas,quantidade_folgas,folga_unidade_id,descricao");
    for (const movimento of movimentos) movimentosPorSolicitacao.set(movimento.solicitacao_id, movimento);
    const reservas = await buscarPorIdsPaginados(db, "banco_horas_folgas_reservas", "solicitacao_id", idsDispensas,
      "id,solicitacao_id,folga_unidade_id,situacao,indicada_por,indicada_em,identificada_por,identificada_em");
    for (const reserva of reservas) reservasPorSolicitacao.set(reserva.solicitacao_id, reserva);
  }
  const idsPoliciaisComFolga = [...new Set(registros.filter((item) => item.origem_dispensa === "folga").map((item) => item.policial_id))];
  const unidadesFolgaRelacionadas = idsPoliciaisComFolga.length
    ? await buscarTodasPaginas((de, ate) => db.from("banco_horas_folgas_unidades")
      .select("id,policial_id,concessao_movimentacao_id,origem_movimentacao_uuid,origem_descricao,data_concessao,concedida_por,legado,situacao")
      .in("policial_id", idsPoliciaisComFolga).range(de, ate))
    : [];
  const unidadesFolgaEnriquecidas = await enriquecerUnidadesFolgaComConcessoes(db, unidadesFolgaRelacionadas);
  const unidadeFolgaPorId = new Map(unidadesFolgaEnriquecidas.map((item) => [item.id, item]));

  return registros.filter((item) => item.tipo === "dispensa" && item.status === "deferida" && dispensaSobrepoePeriodo(item, dataInicio, dataFim))
    .map((item) => {
      const movimento = movimentosPorSolicitacao.get(item.id) || null;
      const reserva = reservasPorSolicitacao.get(item.id) || null;
      const unidadeRelacionada = reserva ? unidadeFolgaPorId.get(reserva.folga_unidade_id) : null;
      const unidade = unidadeRelacionada?.policial_id === item.policial_id ? unidadeRelacionada : null;
      const origemFolga = origemFolgaEscala(unidade?.origem_descricao);
      const quantidadeHorasAbatidas = item.origem_dispensa === "banco_horas" && movimento?.tipo === "debito"
        ? Number(movimento.horas)
        : null;
      const quantidadeFolgasUtilizadas = item.origem_dispensa === "folga" && movimento?.tipo === "utilizacao_folga"
        ? Number(movimento.quantidade_folgas)
        : null;
      const descricaoAdministrativa = item.origem_dispensa === "folga"
        ? unidade
          ? `Dispensado do serviço mediante utilização de folga cadastrada por ${origemFolga}`
          : "Dispensado do serviço mediante utilização de folga; origem não registrada"
        : quantidadeHorasAbatidas === null
          ? "Dispensa do serviço mediante compensação pelo Banco de Horas; quantidade abatida não registrada"
          : `Dispensado do serviço mediante utilização de ${quantidadeHorasAbatidas} horas disponíveis no Banco de Horas`;
      return ({
      id: item.id,
      policial: policialPorId.get(item.policial_id) || null,
      data_servico: item.data_servico,
      turno: item.turno,
      turno_descricao: item.turno_descricao || null,
      horas_solicitadas: item.horas_solicitadas,
      origem_dispensa: item.origem_dispensa || null,
      duracao_dispensa_horas: item.horas_solicitadas == null ? null : Number(item.horas_solicitadas),
      quantidade_horas_abatidas: quantidadeHorasAbatidas,
      quantidade_folgas_utilizadas: quantidadeFolgasUtilizadas,
      origem_folga: item.origem_dispensa === "folga" ? origemFolga : null,
      data_concessao_folga: item.origem_dispensa === "folga" ? unidade?.data_concessao || null : null,
      responsavel_concessao_folga: unidade ? policialPorId.get(unidade.concedida_por) || null : null,
      situacao_reserva_folga: reserva?.situacao || null,
      unidade_folga_id: reserva?.folga_unidade_id || null,
      folga_indicada_por: reserva?.indicada_por || null,
      folga_indicada_em: reserva?.indicada_em || null,
      folga_identificada_por: reserva?.identificada_por || null,
      folga_identificada_em: reserva?.identificada_em || null,
      folga_identificacao_pendente: item.origem_dispensa === "folga" && !reserva?.indicada_por && !reserva?.identificada_por,
      folgas_disponiveis_lista: item.origem_dispensa === "folga"
        ? unidadesFolgaRelacionadas
          .filter((candidata) => candidata.policial_id === item.policial_id
            && (candidata.situacao === "disponivel" || candidata.id === reserva?.folga_unidade_id))
          .map((candidata) => ({
            id: candidata.id,
            origem_descricao: origemFolgaEscala(candidata.origem_descricao),
            data_concessao: candidata.data_concessao || null,
            legado: Boolean(candidata.legado),
            situacao: candidata.situacao,
            reservada_para_solicitacao: candidata.id === reserva?.folga_unidade_id,
            responsavel: policialPorId.get(candidata.concedida_por) || null,
          }))
        : [],
      descricao_administrativa: descricaoAdministrativa,
      status: item.status,
      analisada_em: item.analisada_em || null,
      responsavel: policialPorId.get(item.analisada_por) || null,
      aplicacao_escala_status: item.aplicacao_escala_status || "PENDENTE_NA_ESCALA",
      aplicacao_escala_por: item.aplicacao_escala_por || null,
      aplicacao_escala_em: item.aplicacao_escala_em || null,
      aplicador: policialPorId.get(item.aplicacao_escala_por) || null,
      ...(permissoes.decidir ? { parecer: item.parecer || null } : {}),
    });
    })
    .sort((a, b) => a.data_servico.localeCompare(b.data_servico) || String(a.turno || "").localeCompare(String(b.turno || "")) || a.id.localeCompare(b.id));
}

async function listarCalendariosMini(db, usuario, res, query = {}) {
  const permissoes = permissoesPermuta(usuario);
  const textoIds = texto(query.policiais_ids);
  let idsPoliciais = textoIds ? [...new Set(textoIds.split(",").map((id) => id.trim()))] : [];
  if (idsPoliciais.some((id) => !UUID_VALIDO.test(id))) return respostaErro(res, 400, "Lista de policiais inválida para os mini calendários.");
  if (!permissoes.consultar_geral) {
    if (idsPoliciais.some((id) => id !== usuario.id)) return respostaErro(res, 403, "Você só pode consultar seu próprio calendário.");
    idsPoliciais = [usuario.id];
  } else if (!idsPoliciais.length) {
    return respostaErro(res, 400, "Informe os policiais dos mini calendários.");
  }
  if (idsPoliciais.length > TAMANHO_LOTE_MINI_CALENDARIO) return respostaErro(res, 400, "Consulte até 25 policiais por lote de mini calendário.");

  const dataInicio = texto(query.data_inicio);
  const dataFim = texto(query.data_fim);
  if (!dataIsoValida(dataInicio) || !dataIsoValida(dataFim) || dataInicio > dataFim) return respostaErro(res, 400, "Período inválido para os mini calendários.");
  const intervaloDias = (Date.parse(`${dataFim}T00:00:00Z`) - Date.parse(`${dataInicio}T00:00:00Z`)) / 86400000;
  if (intervaloDias > 44) return respostaErro(res, 400, "O período do mini calendário não pode exceder 45 dias.");

  const filtroIds = idsPoliciais.join(",");
  const manifestacoesNoPeriodo = await buscarTodasPaginas((inicio, fim) =>
    db.from("permutas_servico_manifestacoes").select("permuta_id")
      .gte("data_servico", dataInicio).lte("data_servico", dataFim)
      .or(`policial_id.in.(${filtroIds}),substituto_id.in.(${filtroIds})`)
      .range(inicio, fim));
  const idsPermutas = [...new Set(manifestacoesNoPeriodo.map((item) => item.permuta_id))];
  if (!idsPermutas.length) {
    return res.status(200).json({ calendarios: idsPoliciais.map((policial_id) => ({ policial_id, permutas: [] })) });
  }

  const permutas = [];
  for (let inicio = 0; inicio < idsPermutas.length; inicio += TAMANHO_LOTE_IDS) {
    const lote = idsPermutas.slice(inicio, inicio + TAMANHO_LOTE_IDS);
    const { data, error } = await db.from("permutas_servico")
      .select("id,tipo,status,motivo,solicitante_id,destinatario_id").in("id", lote);
    if (error) throw error;
    permutas.push(...(data || []));
  }
  const ids = permutas.map((permuta) => permuta.id);
  const manifestacoes = await buscarRelacionadosPaginados(db, "permutas_servico_manifestacoes", ids, "criada_em");
  const manifestacoesNoCalendario = manifestacoes.filter((item) =>
    item.data_servico >= dataInicio && item.data_servico <= dataFim);
  const idsParticipantes = [...new Set(permutas.flatMap((item) => [item.solicitante_id, item.destinatario_id]))];
  const policiais = await buscarPoliciaisRelacionados(db, idsParticipantes);
  const policialPorId = new Map(policiais.map((item) => [item.id, item]));
  const manifestacoesPorPermuta = new Map();
  for (const item of manifestacoesNoCalendario) {
    manifestacoesPorPermuta.set(item.permuta_id, [...(manifestacoesPorPermuta.get(item.permuta_id) || []), {
      id: item.id,
      permuta_id: item.permuta_id,
      policial_id: item.policial_id,
      substituto_id: item.substituto_id,
      data_servico: item.data_servico,
      turno: item.turno,
      horario_inicio: item.horario_inicio,
      horario_fim: item.horario_fim,
    }]);
  }
  const permutasDoCalendario = permutas.map((item) => ({
    ...item,
    solicitante: policialPorId.get(item.solicitante_id) || null,
    destinatario: policialPorId.get(item.destinatario_id) || null,
    manifestacoes: manifestacoesPorPermuta.get(item.id) || [],
  }));
  const calendarios = idsPoliciais.map((policial_id) => ({
    policial_id,
    permutas: permutasDoCalendario.filter((permuta) =>
      permuta.manifestacoes.some((item) => item.policial_id === policial_id || item.substituto_id === policial_id)),
  }));
  return res.status(200).json({ calendarios });
}

async function listarControleEscala(db, usuario, res, query = {}) {
  const permissoes = permissoesPermuta(usuario);
  if (!permissoes.consultar_geral) return respostaErro(res, 403, "Seu perfil não pode consultar o Controle de Escala.");
  if (!texto(usuario.unidade)) return respostaErro(res, 403, "A unidade da sessão não está definida para consultar dispensas.");
  const inicio = texto(query.data_inicio);
  const fim = texto(query.data_fim);
  const data = texto(query.data);
  const inicioDispensas = texto(query.dispensas_data_inicio);
  const fimDispensas = texto(query.dispensas_data_fim);
  const situacao = texto(query.situacao);
  const tipo = texto(query.tipo);
  const policialId = texto(query.policial_id);
  const turno = texto(query.turno);
  const permutaId = texto(query.permuta_id);
  if (Boolean(inicio) !== Boolean(fim) || (data && (inicio || fim))) return respostaErro(res, 400, "Informe uma data ou um intervalo completo.");
  const dataInicio = data || inicio;
  const dataFim = data || fim;
  if (dataInicio && (!dataIsoValida(dataInicio) || !dataIsoValida(dataFim) || dataInicio > dataFim
    || (Date.parse(`${dataFim}T00:00:00Z`) - Date.parse(`${dataInicio}T00:00:00Z`)) / 86400000 > 44)) {
    return respostaErro(res, 400, "Período inválido. O intervalo máximo é de 45 dias.");
  }
  if (Boolean(inicioDispensas) !== Boolean(fimDispensas) || (inicioDispensas && (!dataIsoValida(inicioDispensas)
    || !dataIsoValida(fimDispensas) || inicioDispensas > fimDispensas
    || (Date.parse(`${fimDispensas}T00:00:00Z`) - Date.parse(`${inicioDispensas}T00:00:00Z`)) / 86400000 > 44))) {
    return respostaErro(res, 400, "Período de dispensas inválido. O intervalo máximo é de 45 dias.");
  }
  if (situacao && !["PENDENTE_NA_ESCALA", "APLICADA_NA_ESCALA", "REVISAO_NECESSARIA"].includes(situacao)) return respostaErro(res, 400, "Situação operacional inválida.");
  if (tipo && !["SUBSTITUICAO_SIMPLES", "TROCA_RECIPROCA"].includes(tipo)) return respostaErro(res, 400, "Tipo de permuta inválido.");
  if (policialId && !UUID_VALIDO.test(policialId)) return respostaErro(res, 400, "Filtro de policial inválido.");
  if (permutaId && !UUID_VALIDO.test(permutaId)) return respostaErro(res, 400, "Identificador da permuta inválido.");
  const periodoDispensas = inicioDispensas && fimDispensas
    ? { inicio: inicioDispensas, fim: fimDispensas }
    : dataInicio && dataFim
      ? { inicio: dataInicio, fim: dataFim }
    : periodoDispensasEscala("7", dataHojeFortaleza());
  const dispensasAutorizadas = await listarDispensasAutorizadasUnidade(db, usuario, permissoes, periodoDispensas.inicio, periodoDispensas.fim);
  const escalas = await buscarTodasPaginas((de, ate) => {
    let consulta = db.from("permutas_servico_escala").select("*").order("atualizada_em", { ascending: false }).order("id").range(de, ate);
    if (situacao) consulta = consulta.eq("situacao", situacao);
    return consulta;
  });
  const escalaIds = escalas.map((item) => item.id);
  if (!escalaIds.length) return res.status(200).json({ servicos: [], dispensas_autorizadas: dispensasAutorizadas, indicadores: { pendentes: 0, aplicados: 0, revisao: 0, total: 0, dispensas_autorizadas: dispensasAutorizadas.length } });
  const [manifestacoes, historicoResult, retificacoesResult] = await Promise.all([
    buscarPorIdsPaginados(db, "permutas_servico_manifestacoes", "id", escalas.map((item) => item.manifestacao_id)),
    buscarPorIdsPaginados(db, "permutas_servico_escala_historico", "escala_id", escalaIds),
    buscarPorIdsPaginados(db, "permutas_servico_escala_retificacoes", "escala_id", escalaIds),
  ]);
  const permutaIds = [...new Set((escalas || []).map((item) => item.permuta_id))];
  const [permutasData, confirmacoes, decisoes] = await Promise.all([
    buscarPorIdsPaginados(db, "permutas_servico", "id", permutaIds, "id,tipo,status,solicitante_id,destinatario_id"),
    buscarPorIdsPaginados(db, "permutas_servico_confirmacoes", "permuta_id", permutaIds, "permuta_id,policial_id,confirmada_em"),
    buscarDecisoesPermutaPaginadas(db, permutaIds),
  ]);
  const manifestacaoPorId = new Map(manifestacoes.map((item) => [item.id, item]));
  const permutaPorId = new Map(permutasData.map((item) => [item.id, item]));
  const confirmacoesPorPermuta = new Map();
  for (const item of confirmacoes) confirmacoesPorPermuta.set(item.permuta_id, [...(confirmacoesPorPermuta.get(item.permuta_id) || []), item]);
  const decisoesPorPermuta = new Map();
  for (const item of decisoes) decisoesPorPermuta.set(item.permuta_id, [...(decisoesPorPermuta.get(item.permuta_id) || []), item]);
  const policiais = await buscarPoliciaisRelacionados(db, [...new Set([
    ...(manifestacoes || []).flatMap((item) => [item.policial_id, item.substituto_id]),
    ...escalas.map((item) => item.responsavel_id),
    ...historicoResult.map((item) => item.ator_id),
    ...retificacoesResult.map((item) => item.ator_id),
    ...decisoes.map((item) => item.ator_id),
    ...dispensasAutorizadas.map((item) => item.aplicacao_escala_por),
  ].filter(Boolean))]);
  const policialPorId = new Map(policiais.map((item) => [item.id, item]));
  const historicoPorEscala = new Map();
  for (const item of historicoResult) historicoPorEscala.set(item.escala_id, [...(historicoPorEscala.get(item.escala_id) || []), { ...item, ator: policialPorId.get(item.ator_id) || null }]);
  const retificacoesPorEscala = new Map();
  for (const item of retificacoesResult) retificacoesPorEscala.set(item.escala_id, [...(retificacoesPorEscala.get(item.escala_id) || []), { ...item, ator: policialPorId.get(item.ator_id) || null }]);
  let servicos = escalas.flatMap((item) => {
    const manifestacao = manifestacaoPorId.get(item.manifestacao_id);
    const permuta = permutaPorId.get(item.permuta_id);
    if (!manifestacao || !permuta) return [];
    return [{ ...item, manifestacao,
      policial: policialPorId.get(manifestacao.policial_id) || null,
      substituto: policialPorId.get(manifestacao.substituto_id) || null,
      responsavel: policialPorId.get(item.responsavel_id) || null,
      historico: historicoPorEscala.get(item.id) || [],
      retificacoes: retificacoesPorEscala.get(item.id) || [],
      permuta: {
        ...permuta,
        solicitante: policialPorId.get(permuta.solicitante_id) || null,
        destinatario: policialPorId.get(permuta.destinatario_id) || null,
        confirmacoes: confirmacoesPorPermuta.get(permuta.id) || [],
        historico_decisao: (decisoesPorPermuta.get(permuta.id) || []).map((evento) => ({
          id: evento.id,
          tipo_evento: evento.tipo_evento,
          estado_novo: evento.estado_novo,
          ocorrido_em: evento.ocorrido_em,
          ator: policialPorId.get(evento.ator_id) || null,
          mensagem_escalante: evento.mensagem_escalante || null,
          ...(permissoes.decidir ? {
            mensagem_policial_1: evento.mensagem_policial_1 || null,
            mensagem_policial_2: evento.mensagem_policial_2 || null,
          } : {}),
        })),
      },
    }];
  });
  if (dataInicio) servicos = servicos.filter((item) => item.manifestacao.data_servico >= dataInicio && item.manifestacao.data_servico <= dataFim);
  if (policialId) servicos = servicos.filter((item) => [item.manifestacao.policial_id, item.manifestacao.substituto_id].includes(policialId));
  if (tipo) servicos = servicos.filter((item) => item.permuta.tipo === tipo);
  if (turno) servicos = servicos.filter((item) => item.manifestacao.turno === turno);
  if (permutaId) servicos = servicos.filter((item) => item.permuta_id === permutaId);
  // Pendências encerradas de permutas canceladas não entram nos indicadores normais;
  // revisões continuam visíveis até o P1 concluir a conferência.
  const ativos = servicos.filter((item) => !item.encerrada_em);
  const indicadores = {
    pendentes: ativos.filter((item) => item.situacao === "PENDENTE_NA_ESCALA" && item.permuta.status === "DEFERIDA").length,
    aplicados: ativos.filter((item) => item.situacao === "APLICADA_NA_ESCALA" && item.permuta.status === "DEFERIDA").length,
    revisao: servicos.filter((item) => item.situacao === "REVISAO_NECESSARIA" && !item.revisao_concluida_em).length,
    total: servicos.length,
  };
  return res.status(200).json({ servicos, dispensas_autorizadas: dispensasAutorizadas, indicadores: { ...indicadores, dispensas_autorizadas: dispensasAutorizadas.length } });
}

async function listar(db, usuario, res, query = {}) {
  const permissoes = permissoesPermuta(usuario);
  const policialId = texto(usuario.id);
  const permutaIdAlvo = texto(query.permuta_id);
  if (permutaIdAlvo) {
    if (!UUID_VALIDO.test(permutaIdAlvo)) return respostaErro(res, 400, "Identificador da permuta inválido.");
    const { data: permutaAlvo, error } = await db.from("permutas_servico")
      .select("id,solicitante_id,destinatario_id").eq("id", permutaIdAlvo).maybeSingle();
    if (error) throw error;
    if (!permutaAlvo) return respostaErro(res, 404, "Permuta não encontrada.");
    if (!permissoes.consultar_geral
      && ![permutaAlvo.solicitante_id, permutaAlvo.destinatario_id].includes(policialId)) {
      return respostaErro(res, 404, "Permuta não encontrada.");
    }
  }
  const filtroPolicial = texto(query.policial_id);
  const calendarioIndividual = query.calendario === "individual";
  const policialCalendarioId = filtroPolicial || policialId;
  const filtroParticipacao = texto(query.participacao);
  if (filtroPolicial && !UUID_VALIDO.test(filtroPolicial)) return respostaErro(res, 400, "Filtro de policial inválido.");
  if (filtroPolicial && !permissoes.consultar_geral && filtroPolicial !== policialId) return respostaErro(res, 403, "Você só pode consultar suas próprias permutas.");
  if (query.calendario && !calendarioIndividual) return respostaErro(res, 400, "Modo de calendário inválido.");
  if (calendarioIndividual && !permissoes.consultar_proprias) return respostaErro(res, 403, "Seu perfil não pode consultar calendários de Permutas.");
  if (filtroParticipacao && !["foi_substituido", "substituiu"].includes(filtroParticipacao)) return respostaErro(res, 400, "Filtro de participação inválido.");
  if (filtroParticipacao && !calendarioIndividual) return respostaErro(res, 400, "O filtro de participação só pode ser usado no calendário individual.");
  const policialConsultado = calendarioIndividual ? policialCalendarioId : filtroPolicial || (permissoes.consultar_geral ? "" : policialId);
  const filtroTipo = texto(query.tipo);
  if (filtroTipo && !["SUBSTITUICAO_SIMPLES", "TROCA_RECIPROCA"].includes(filtroTipo)) return respostaErro(res, 400, "Filtro de tipo inválido.");
  const filtroStatus = texto(query.status);
  if (filtroStatus && !["AGUARDANDO_CONFIRMACAO", "AGUARDANDO_ANALISE", "AGUARDANDO_ESCALANTE", "DEFERIDA", "INDEFERIDA", "CANCELADA"].includes(filtroStatus)) return respostaErro(res, 400, "Filtro de situação inválido.");
  const dataInicio = texto(query.data_inicio);
  const dataFim = texto(query.data_fim);
  if (Boolean(dataInicio) !== Boolean(dataFim)) return respostaErro(res, 400, "Informe o início e o fim do período.");
  if (calendarioIndividual && !dataInicio) return respostaErro(res, 400, "Informe o período do calendário individual.");
  let idsNoPeriodo = null;
  if (dataInicio && dataFim) {
    if (!dataIsoValida(dataInicio) || !dataIsoValida(dataFim) || dataInicio > dataFim) return respostaErro(res, 400, "Período inválido.");
    const intervaloDias = (Date.parse(`${dataFim}T00:00:00Z`) - Date.parse(`${dataInicio}T00:00:00Z`)) / 86400000;
    if (intervaloDias > 44) return respostaErro(res, 400, "O período do calendário não pode exceder 45 dias.");
    if (calendarioIndividual) {
      const manifestacoesNoPeriodo = await buscarTodasPaginas((inicio, fim) => {
        let consulta = db.from("permutas_servico_manifestacoes")
          .select("permuta_id").gte("data_servico", dataInicio).lte("data_servico", dataFim);
        if (filtroParticipacao === "foi_substituido") consulta = consulta.eq("policial_id", policialCalendarioId);
        else if (filtroParticipacao === "substituiu") consulta = consulta.eq("substituto_id", policialCalendarioId);
        else consulta = consulta.or(`policial_id.eq.${policialCalendarioId},substituto_id.eq.${policialCalendarioId}`);
        return consulta.range(inicio, fim);
      });
      idsNoPeriodo = [...new Set(manifestacoesNoPeriodo.map((item) => item.permuta_id))];
    } else {
      let consultaPeriodo = db.from("permutas_servico_manifestacoes")
        .select("permuta_id").gte("data_servico", dataInicio).lte("data_servico", dataFim);
      if (filtroPolicial) consultaPeriodo = consultaPeriodo.or(`policial_id.eq.${filtroPolicial},substituto_id.eq.${filtroPolicial}`);
      const { data: manifestacoesNoPeriodo, error: erroPeriodo } = await consultaPeriodo.limit(1000);
      if (erroPeriodo) throw erroPeriodo;
      idsNoPeriodo = [...new Set((manifestacoesNoPeriodo || []).map((item) => item.permuta_id))];
    }
    if (!idsNoPeriodo.length) return res.status(200).json({ permutas: [], permissoes });
  }
  let permutas;
  if (calendarioIndividual) {
    permutas = [];
    for (let inicio = 0; inicio < idsNoPeriodo.length; inicio += TAMANHO_LOTE_IDS) {
      const lote = idsNoPeriodo.slice(inicio, inicio + TAMANHO_LOTE_IDS);
      let consulta = db.from("permutas_servico").select("*").in("id", lote).order("criada_em", { ascending: false });
      if (filtroTipo) consulta = consulta.eq("tipo", filtroTipo);
      if (filtroStatus) consulta = consulta.eq("status", filtroStatus);
      const { data, error } = await consulta;
      if (error) throw error;
      permutas.push(...(data || []));
    }
  } else {
    let consulta = db.from("permutas_servico").select("*").order("criada_em", { ascending: false }).limit(1000);
    if (permutaIdAlvo) consulta = consulta.eq("id", permutaIdAlvo);
    if (policialConsultado) consulta = consulta.or(`solicitante_id.eq.${policialConsultado},destinatario_id.eq.${policialConsultado}`);
    if (idsNoPeriodo) consulta = consulta.in("id", idsNoPeriodo);
    if (filtroTipo) consulta = consulta.eq("tipo", filtroTipo);
    if (filtroStatus) consulta = consulta.eq("status", filtroStatus);
    const resultado = await consulta;
    if (resultado.error) throw resultado.error;
    permutas = resultado.data || [];
  }
  const ids = permutas.map((item) => item.id);
  if (!ids.length) return res.status(200).json({ permutas: [], permissoes });
  let manifestacoesData;
  let confirmacoesData;
  let historicoData;
  let escalaData = [];
  let escalaHistoricoData = [];
  if (calendarioIndividual) {
    [manifestacoesData, confirmacoesData, historicoData] = await Promise.all([
      buscarRelacionadosPaginados(db, "permutas_servico_manifestacoes", ids, "criada_em"),
      buscarRelacionadosPaginados(db, "permutas_servico_confirmacoes", ids, "confirmada_em"),
      buscarRelacionadosPaginados(db, "permutas_servico_historico", ids, "ocorrido_em"),
    ]);
  } else {
    const [manifestacoesResult, confirmacoesResult, historicoResult] = await Promise.all([
      db.from("permutas_servico_manifestacoes").select("*").in("permuta_id", ids).order("criada_em"),
      db.from("permutas_servico_confirmacoes").select("*").in("permuta_id", ids).order("confirmada_em"),
      db.from("permutas_servico_historico").select("*").in("permuta_id", ids).order("ocorrido_em").order("id"),
    ]);
    if (manifestacoesResult.error) throw manifestacoesResult.error;
    if (confirmacoesResult.error) throw confirmacoesResult.error;
    if (historicoResult.error) throw historicoResult.error;
    manifestacoesData = manifestacoesResult.data;
    confirmacoesData = confirmacoesResult.data;
    historicoData = historicoResult.data;
  }
  [escalaData, escalaHistoricoData] = await Promise.all([
    buscarRelacionadosPaginados(db, "permutas_servico_escala", ids, "atualizada_em"),
    buscarRelacionadosPaginados(db, "permutas_servico_escala_historico", ids, "ocorrido_em"),
  ]);
  const agrupar = (itens) => {
    const mapa = new Map();
    for (const item of itens || []) mapa.set(item.permuta_id, [...(mapa.get(item.permuta_id) || []), item]);
    return mapa;
  };
  const manifestacoes = agrupar(manifestacoesData);
  const confirmacoes = agrupar(confirmacoesData);
  const historico = agrupar(historicoData);
  const idsPoliciais = [...new Set([
    ...permutas.flatMap((item) => [item.solicitante_id, item.destinatario_id]),
    ...(historicoData || []).map((evento) => evento.ator_id),
    ...escalaData.map((item) => item.responsavel_id),
    ...escalaHistoricoData.map((evento) => evento.ator_id),
  ].filter((id) => UUID_VALIDO.test(String(id || ""))))];
  const policiais = await buscarPoliciaisRelacionados(db, idsPoliciais);
  const policialPorId = new Map(policiais.map((item) => [item.id, item]));
  const escalaHistorico = agrupar(escalaHistoricoData);
  const resultado = permutas.map((item) => ({
    ...item,
    solicitante: policialPorId.get(item.solicitante_id) || null,
    destinatario: policialPorId.get(item.destinatario_id) || null,
    manifestacoes: manifestacoes.get(item.id) || [],
    controle_escala: escalaData.filter((escala) => escala.permuta_id === item.id).map((escala) => ({
      ...escala,
      responsavel: policialPorId.get(escala.responsavel_id) || null,
      historico: (escalaHistorico.get(escala.id) || []).map((evento) => ({ ...evento, ator: policialPorId.get(evento.ator_id) || null })),
    })),
    confirmacoes: confirmacoes.get(item.id) || [],
    historico: (historico.get(item.id) || []).map((evento) =>
      sanitizarEventoHistorico(evento, item, usuario, permissoes, policialPorId)),
  }));
  return res.status(200).json({ permutas: resultado, permissoes });
}

async function executarAcao(db, usuario, body, res) {
  const acao = texto(body?.acao);
  const permissoes = permissoesPermuta(usuario);
  if (acao === "configurar_fluxo") {
    if (!permissoes.configurar_fluxo) return respostaErro(res, 403, "Somente Master no modo Administrativo pode alterar o Fluxo de Permutas.");
    const fluxo = Number(body.fluxo);
    if (![1, 2].includes(fluxo)) return respostaErro(res, 400, "Selecione um fluxo de Permutas válido.");
    const { data, error } = await db.rpc("permutas_fluxo_configurar_v1", { p_fluxo: fluxo, p_ator_id: usuario.id });
    if (error) throw error;
    return res.status(200).json({ fluxo: data });
  }
  if (["encaminhar_ao_oficial", "aplicar_fluxo_direto"].includes(acao)) {
    if (!permissoes.operar_fluxo) return respostaErro(res, 403, "Somente P1, P1 escalante ou Master no modo Administrativo pode operar o Fluxo 2.");
    const permutaId = texto(body.permuta_id);
    if (!UUID_VALIDO.test(permutaId)) return respostaErro(res, 400, "Identificador da permuta inválido.");
    const rpc = acao === "encaminhar_ao_oficial" ? "permutas_fluxo_encaminhar_v1" : "permutas_fluxo_aplicar_direto_v1";
    const { data, error } = await db.rpc(rpc, { p_permuta_id: permutaId, p_ator_id: usuario.id });
    if (error) {
      if (error.code === "42501") return respostaErro(res, 403, "Seu perfil não pode operar esta permuta.");
      if (error.code === "P0002") return respostaErro(res, 404, "Permuta não encontrada.");
      if (["40001", "23505"].includes(error.code)) return respostaErro(res, 409, "A permuta mudou ou já foi processada. Atualize a lista.");
      if (error.code === "22023") return respostaErro(res, 409, "A permuta não está em uma situação compatível com esta ação.");
      throw error;
    }
    return res.status(200).json({ id: permutaId, status: data });
  }
  if (acao === "controle_escala") {
    const role = String(usuario.role || "").trim().toLowerCase();
    const master = role === "master" || usuario.is_master === true;
    const p1 = ["p1", "p1_escalante_servico_ordinario"].includes(role);
    const operacao = texto(body.operacao);
    const oficial = role === "oficial";
    if (usuario.modo_acesso !== "administrativo" || (operacao === "RETIFICAR" ? (!master && !p1 && !oficial) : (!master && !p1))) {
      return respostaErro(res, 403, operacao === "RETIFICAR"
        ? "Somente Master, Oficial ou P1 no modo Administrativo pode retificar serviços."
        : "Somente P1 ou Master no modo Administrativo pode atualizar o Controle de Escala.");
    }
    if (operacao === "RETIFICAR") {
      const escalaId = texto(body.escala_id);
      const dataServico = texto(body.data_servico);
      const turno = texto(body.turno);
      const horarioInicio = texto(body.horario_inicio);
      const horarioFim = texto(body.horario_fim);
      const justificativa = texto(body.justificativa);
      if (!UUID_VALIDO.test(escalaId) || !dataIsoValida(dataServico) || !turno || turno.length > 80
        || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(horarioInicio)
        || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(horarioFim) || horarioInicio === horarioFim
        || justificativa.length < 3 || justificativa.length > 500) {
        return respostaErro(res, 400, "Informe data, turno, horários diferentes e justificativa válida para a retificação.");
      }
      const { data, error } = await db.rpc("permutas_servico_escala_retificar_v1", {
        p_escala_id: escalaId, p_ator_id: usuario.id, p_data_servico: dataServico,
        p_turno: turno, p_horario_inicio: horarioInicio, p_horario_fim: horarioFim,
        p_justificativa: justificativa,
      });
      if (error) {
        if (error.code === "42501") return respostaErro(res, 403, "Seu perfil não pode retificar este serviço.");
        if (error.code === "P0002") return respostaErro(res, 404, "Serviço não encontrado.");
        if (["40001", "23505"].includes(error.code)) return respostaErro(res, 409, "O serviço mudou ou há conflito de escala. Atualize os dados e tente novamente.");
        if (error.code === "22023") return respostaErro(res, 400, "Os dados informados para retificação são inválidos.");
        throw error;
      }
      return res.status(200).json({ id: escalaId, retificado: true, valores: data });
    }
    if (operacao === "APLICAR_DISPENSA") {
      const solicitacaoId = texto(body.solicitacao_id);
      if (!UUID_VALIDO.test(solicitacaoId)) return respostaErro(res, 400, "Identificador da solicitação inválido.");
      const folgaUnidadeId = body.folga_unidade_id == null || body.folga_unidade_id === "" ? null : texto(body.folga_unidade_id);
      if (folgaUnidadeId && !UUID_VALIDO.test(folgaUnidadeId)) return respostaErro(res, 400, "Identificador da folga inválido.");
      if (!texto(usuario.unidade)) return respostaErro(res, 403, "A unidade da sessão não está definida para atualizar a dispensa.");

      const { data: solicitacao, error: erroSolicitacao } = await db.from("banco_horas_solicitacoes")
        .select("id,policial_id,tipo,status,origem_dispensa")
        .eq("id", solicitacaoId).maybeSingle();
      if (erroSolicitacao) throw erroSolicitacao;
      if (!solicitacao) return respostaErro(res, 404, "Solicitação não encontrada.");
      const { data: policialUnidade, error: erroPolicialUnidade } = await db.from("policiais")
        .select("id").eq("id", solicitacao.policial_id).eq("unidade", usuario.unidade).maybeSingle();
      if (erroPolicialUnidade) throw erroPolicialUnidade;
      if (!policialUnidade) return respostaErro(res, 404, "Solicitação não encontrada.");
      if (solicitacao.tipo !== "dispensa" || solicitacao.status !== "deferida") {
        return respostaErro(res, 409, "Somente uma dispensa autorizada pode ser marcada como aplicada.");
      }

      if (solicitacao.origem_dispensa === "folga") {
        const { data: aplicada, error: erroAplicacao } = await db.rpc("aplicar_dispensa_folga_escala_banco_horas_v1", {
          p_solicitacao_id: solicitacaoId,
          p_folga_unidade_id: folgaUnidadeId,
          p_ator_id: usuario.id,
        });
        if (erroAplicacao) {
          if (erroAplicacao.message?.includes("FOLGA_ESCALANTE_OBRIGATORIA")) return respostaErro(res, 409, "Selecione a folga utilizada antes de confirmar a aplicação.");
          if (erroAplicacao.message?.includes("FOLGA_INDISPONIVEL")) return respostaErro(res, 409, "A folga selecionada não está mais disponível. Atualize a escala.");
          if (erroAplicacao.message?.includes("FOLGA_JA_INDICADA")) return respostaErro(res, 409, "O Oficial já indicou a folga desta dispensa.");
          if (erroAplicacao.message?.includes("DISPENSA_JA_APLICADA")) return respostaErro(res, 409, "A dispensa já foi aplicada ou não está mais pendente.");
          if (erroAplicacao.message?.includes("ATOR_NAO_AUTORIZADO")) return respostaErro(res, 403, "Seu perfil não pode confirmar a aplicação da dispensa.");
          throw erroAplicacao;
        }
        const reserva = (await db.from("banco_horas_folgas_reservas").select("folga_unidade_id,indicada_por,indicada_em,identificada_por,identificada_em")
          .eq("solicitacao_id", solicitacaoId).maybeSingle()).data;
        const unidade = reserva?.folga_unidade_id ? (await db.from("banco_horas_folgas_unidades")
          .select("id,policial_id,concessao_movimentacao_id,origem_movimentacao_uuid,origem_descricao,data_concessao,concedida_por")
          .eq("id", reserva.folga_unidade_id).eq("policial_id", solicitacao.policial_id).maybeSingle()).data : null;
        const unidadeEnriquecida = unidade
          ? (await enriquecerUnidadesFolgaComConcessoes(db, [unidade]))[0]
          : null;
        const concessor = unidadeEnriquecida?.concedida_por ? (await db.from("policiais").select("id,nome_guerra,posto_graduacao,matricula,numeral")
          .eq("id", unidadeEnriquecida.concedida_por).maybeSingle()).data : null;
        return res.status(200).json({
          solicitacao_id: aplicada?.id || solicitacaoId,
          autorizada_por: aplicada?.analisada_por || null,
          autorizada_em: aplicada?.analisada_em || null,
          aplicacao_escala_status: aplicada?.aplicacao_escala_status || "APLICADA_NA_ESCALA",
          aplicacao_escala_por: aplicada?.aplicacao_escala_por || usuario.id,
          aplicacao_escala_em: aplicada?.aplicacao_escala_em || new Date().toISOString(),
          folga_unidade_id: unidadeEnriquecida?.id || null,
          origem_folga: origemFolgaEscala(unidadeEnriquecida?.origem_descricao),
          data_concessao_folga: unidadeEnriquecida?.data_concessao || null,
          responsavel_concessao_folga: concessor || null,
          folga_identificada_por: reserva?.identificada_por || null,
          folga_identificada_em: reserva?.identificada_em || null,
        });
      }

      const aplicadoEm = new Date().toISOString();
      const { data: aplicada, error: erroAplicacao } = await db.from("banco_horas_solicitacoes")
        .update({
          aplicacao_escala_status: "APLICADA_NA_ESCALA",
          aplicacao_escala_por: usuario.id,
          aplicacao_escala_em: aplicadoEm,
        })
        .eq("id", solicitacaoId).eq("policial_id", solicitacao.policial_id)
        .eq("tipo", "dispensa").eq("status", "deferida")
        .eq("aplicacao_escala_status", "PENDENTE_NA_ESCALA")
        .select("id,status,analisada_por,analisada_em,aplicacao_escala_status,aplicacao_escala_por,aplicacao_escala_em")
        .maybeSingle();
      if (erroAplicacao) throw erroAplicacao;
      if (!aplicada) return respostaErro(res, 409, "A dispensa já foi aplicada ou não está mais pendente.");
      return res.status(200).json({
        solicitacao_id: aplicada.id,
        autorizada_por: aplicada.analisada_por || null,
        autorizada_em: aplicada.analisada_em || null,
        aplicacao_escala_status: aplicada.aplicacao_escala_status,
        aplicacao_escala_por: aplicada.aplicacao_escala_por,
        aplicacao_escala_em: aplicada.aplicacao_escala_em,
      });
    }
    const escalaId = texto(body.escala_id);
    if (!UUID_VALIDO.test(escalaId) || !["APLICAR", "REABRIR", "CONCLUIR_REVISAO"].includes(operacao)) return respostaErro(res, 400, "Ação do Controle de Escala inválida.");
    const { data, error } = await db.rpc("permutas_servico_escala_atualizar_v1", {
      p_escala_id: escalaId, p_ator_id: usuario.id, p_acao: operacao,
    });
    if (error) throw error;
    return res.status(200).json({ id: escalaId, situacao: data });
  }
  if (acao === "criar") {
    if (!permissoes.criar) return respostaErro(res, 403, "A criação e as confirmações pessoais de permutas estão disponíveis somente no modo Policial.");
    if (!policialStatusAtivo(usuario)) return respostaErro(res, 409, "Somente policiais em atividade podem iniciar uma nova permuta.");
    const destinatarioId = texto(body.destinatario_id);
    const tipo = texto(body.tipo);
    const servico = body.servico;
    const motivo = texto(body.motivo);
    if (!UUID_VALIDO.test(destinatarioId) || destinatarioId === usuario.id) return respostaErro(res, 400, "Policial destinatário inválido.");
    if (!["SUBSTITUICAO_SIMPLES", "TROCA_RECIPROCA"].includes(tipo)) return respostaErro(res, 400, "Tipo de permuta inválido.");
    if (!motivo || Array.from(motivo).length > LIMITE_MOTIVO_PERMUTA) return respostaErro(res, 400, "Informe o motivo da permuta (até 500 caracteres).");
    const erroServico = validarServicoInformado(servico);
    if (erroServico) return respostaErro(res, 400, erroServico);
    const { data: destinatario, error: erroDestinatario } = await db.from("policiais")
      .select("id,status,posto_graduacao").eq("id", destinatarioId).maybeSingle();
    if (erroDestinatario) throw erroDestinatario;
    if (!policialStatusAtivo(destinatario) || ehPostoOficial(destinatario.posto_graduacao)) {
      return respostaErro(res, 400, "O substituto precisa ser outro policial em atividade e não pode ocupar posto de oficial.");
    }
    const { data, error } = await db.rpc("permutas_servico_criar_v1", {
      p_tipo: tipo,
      p_solicitante_id: usuario.id,
      p_destinatario_id: destinatarioId,
      p_data: servico.data,
      p_turno: servico.turno.trim(),
      p_inicio: servico.horario_inicio,
      p_fim: servico.horario_fim,
      p_descricao: servico.descricao.trim(),
      p_motivo: motivo,
    });
    if (error) throw error;
    return res.status(201).json({ id: data, status: "AGUARDANDO_CONFIRMACAO", confirmacoes_pendentes: [destinatarioId] });
  }

  if (acao === "editar") {
    if (!permissoes.criar) return respostaErro(res, 403, "A edição de solicitações pessoais está disponível somente no modo Policial.");
    if (!policialStatusAtivo(usuario)) return respostaErro(res, 409, "Somente policiais em atividade podem editar uma solicitação de permuta.");
    const permutaId = texto(body?.permuta_id);
    const destinatarioId = texto(body?.destinatario_id);
    const versaoEsperada = texto(body?.atualizada_em);
    const motivo = texto(body?.motivo);
    const servico = body?.servico;
    if (!UUID_VALIDO.test(permutaId)) return respostaErro(res, 400, "Identificador da permuta inválido.");
    if (!versaoEsperada || Number.isNaN(Date.parse(versaoEsperada))) return respostaErro(res, 400, "Atualize a solicitação antes de editar.");
    if (!UUID_VALIDO.test(destinatarioId) || destinatarioId === usuario.id) return respostaErro(res, 400, "Policial substituto inválido.");
    if (!motivo || Array.from(motivo).length > LIMITE_MOTIVO_PERMUTA) return respostaErro(res, 400, "Informe o motivo da permuta (até 500 caracteres).");
    const erroServico = validarServicoInformado(servico);
    if (erroServico) return respostaErro(res, 400, erroServico);
    const { data: destinatario, error: erroDestinatario } = await db.from("policiais")
      .select("id,status,posto_graduacao").eq("id", destinatarioId).maybeSingle();
    if (erroDestinatario) throw erroDestinatario;
    if (!policialStatusAtivo(destinatario) || ehPostoOficial(destinatario.posto_graduacao)) {
      return respostaErro(res, 400, "O substituto precisa ser outro policial em atividade e não pode ocupar posto de oficial.");
    }
    const { data, error } = await db.rpc("permutas_servico_editar_v1", {
      p_permuta_id: permutaId,
      p_ator_id: usuario.id,
      p_versao_esperada: versaoEsperada,
      p_destinatario_id: destinatarioId,
      p_motivo: motivo,
      p_data: servico.data,
      p_turno: servico.turno.trim(),
      p_inicio: servico.horario_inicio,
      p_fim: servico.horario_fim,
      p_descricao: servico.descricao.trim(),
    });
    if (error) throw error;
    return res.status(200).json({ id: permutaId, status: data, confirmacao_pendente: destinatarioId });
  }

  const permutaId = texto(body?.permuta_id);
  if (!UUID_VALIDO.test(permutaId)) return respostaErro(res, 400, "Identificador da permuta inválido.");
  if (acao === "confirmar") {
    if (!permissoes.confirmar) return respostaErro(res, 403, "A confirmação pessoal está disponível somente no modo Policial.");
    const { data: permuta, error: erroPermuta } = await db.from("permutas_servico")
      .select("id,tipo,solicitante_id,destinatario_id,status").eq("id", permutaId).maybeSingle();
    if (erroPermuta) throw erroPermuta;
    if (!permuta) return respostaErro(res, 404, "Permuta não encontrada.");
    if (![permuta.solicitante_id, permuta.destinatario_id].includes(usuario.id)) return respostaErro(res, 403, "Somente os policiais envolvidos podem confirmar esta permuta.");
    const servico = body.servico || {};
    const registraServicoReciproco = permuta.tipo === "TROCA_RECIPROCA" && usuario.id === permuta.destinatario_id;
    if (registraServicoReciproco) {
      const erroServico = validarServicoInformado(servico);
      if (erroServico) return respostaErro(res, 400, erroServico);
    }
    const { data, error } = await db.rpc("permutas_servico_confirmar_v1", {
      p_permuta_id: permutaId,
      p_ator_id: usuario.id,
      p_data: registraServicoReciproco ? servico.data : null,
      p_turno: registraServicoReciproco ? servico.turno.trim() : null,
      p_inicio: registraServicoReciproco ? servico.horario_inicio : null,
      p_fim: registraServicoReciproco ? servico.horario_fim : null,
      p_descricao: registraServicoReciproco ? servico.descricao.trim() : null,
    });
    if (error) {
      if (statusDoErro(error) === 409) console.warn("Falha de confirmação de permuta", classificarErroConfirmacao(error));
      throw error;
    }
    return res.status(200).json({ id: permutaId, status: data });
  }

  if (acao === "decidir") {
    if (!permissoes.decidir) return respostaErro(res, 403, "Somente Oficial ou Master pode decidir permutas.");
    if (typeof body.deferir !== "boolean") return respostaErro(res, 400, "Informe se a decisão é deferimento ou indeferimento.");
    if (body.servicos_conferidos !== true) return respostaErro(res, 400, "Confirme que os serviços informados foram conferidos antes da decisão.");
    const mensagens = {
      mensagem_escalante: texto(body.mensagem_escalante),
      mensagem_policial_1: texto(body.mensagem_policial_1),
      mensagem_policial_2: texto(body.mensagem_policial_2),
    };
    if (Object.values(mensagens).some((mensagem) => Array.from(mensagem).length > 3000)) {
      return respostaErro(res, 400, "Cada mensagem pode ter até 3000 caracteres.");
    }
    const { data, error } = await db.rpc("permutas_servico_decidir_v2", {
      p_permuta_id: permutaId, p_ator_id: usuario.id,
      p_servicos_conferidos: body.servicos_conferidos,
      p_deferir: body.deferir,
      p_mensagem_escalante: mensagens.mensagem_escalante || null,
      p_mensagem_policial_1: mensagens.mensagem_policial_1 || null,
      p_mensagem_policial_2: mensagens.mensagem_policial_2 || null,
    });
    if (error) throw error;
    return res.status(200).json({ id: permutaId, status: data });
  }

  if (acao === "cancelar") {
    const justificativa = texto(body.justificativa);
    if (justificativa.length > 3000) return respostaErro(res, 400, "O motivo pode ter até 3000 caracteres.");
    const { data: permuta, error: erroPermuta } = await db.from("permutas_servico")
      .select("id,solicitante_id,status").eq("id", permutaId).maybeSingle();
    if (erroPermuta) throw erroPermuta;
    if (!permuta) return respostaErro(res, 404, "Permuta não encontrada.");
    const cancelamentoSolicitante = permissoes.criar && usuario.id === permuta.solicitante_id
      && ["AGUARDANDO_CONFIRMACAO", "AGUARDANDO_ANALISE", "AGUARDANDO_ESCALANTE"].includes(permuta.status);
    const cancelamentoAdministrativo = permissoes.cancelar_deferida && permuta.status === "DEFERIDA";
    if (!cancelamentoSolicitante && !cancelamentoAdministrativo) {
      return respostaErro(res, 403, "Você não pode cancelar esta permuta ou situação.");
    }
    if (cancelamentoAdministrativo && !justificativa) {
      return respostaErro(res, 400, "Informe justificativa de cancelamento de até 3000 caracteres.");
    }
    const { data, error } = await db.rpc("permutas_servico_cancelar_v1", {
      p_permuta_id: permutaId, p_ator_id: usuario.id, p_justificativa: justificativa,
    });
    if (error) throw error;
    return res.status(200).json({ id: permutaId, status: data });
  }
  return respostaErro(res, 400, "Ação de permuta inválida.");
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  try {
    const usuario = await usuarioAutenticado(req, res);
    if (!usuario) return;
    const permissoes = permissoesPermuta(usuario);
    if (!permissoes.criar && !permissoes.consultar_geral) return respostaErro(res, 403, "Seu perfil não tem acesso ao módulo de Permutas.");
    const db = supabaseAdmin();
    if (req.method === "GET") {
      if (req.query?.configuracao_fluxo === "1") {
        if (!permissoes.configurar_fluxo) return respostaErro(res, 403, "Somente Master no modo Administrativo pode consultar a configuração do Fluxo de Permutas.");
        const { data: configuracao, error } = await db.from("permutas_fluxo_configuracao").select("fluxo,alterado_por,alterado_em").eq("singleton", true).maybeSingle();
        if (error) throw error;
        const responsavel = configuracao?.alterado_por ? (await db.from("policiais").select("id,nome_completo,nome_guerra,posto_graduacao,numeral").eq("id", configuracao.alterado_por).maybeSingle()).data : null;
        return res.status(200).json({ configuracao: configuracao ? { ...configuracao, responsavel } : { fluxo: 1, alterado_por: null, alterado_em: null, responsavel: null } });
      }
      if (req.query?.controle_escala === "1") return await listarControleEscala(db, usuario, res, req.query);
      if (req.query?.calendario === "mini") return await listarCalendariosMini(db, usuario, res, req.query);
      return await listar(db, usuario, res, req.query);
    }
    if (req.method === "POST") return await executarAcao(db, usuario, req.body, res);
    res.setHeader("Allow", "GET, POST");
    return respostaErro(res, 405, "Método não permitido.");
  } catch (error) {
    const status = statusDoErro(error);
    if (status === 500) console.error("Erro na API de permutas:", error?.code || "erro interno");
    return respostaErro(res, status, mensagemDoErro(error));
  }
}
