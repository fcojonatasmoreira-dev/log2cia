import { respostaErro, supabaseAdmin, usuarioAutenticado } from "../_server.js";
import { permissaoLicenca } from "../../../src/utils/licencasAtestados.js";

const TIPOS = Object.freeze({
  PERMUTA_RECEBIDA: { tipo: "Permuta recebida", descricao: "Você recebeu uma permuta para confirmar." },
  PERMUTA_AGUARDANDO_ANALISE: { tipo: "Permuta aguardando análise", descricao: "Uma permuta recebeu as confirmações e aguarda análise administrativa." },
  PERMUTA_DEFERIDA: { tipo: "Permuta deferida", descricao: "Uma permuta foi deferida." },
  PERMUTA_INDEFERIDA: { tipo: "Permuta indeferida", descricao: "Uma permuta foi indeferida." },
  PERMUTA_CANCELADA: { tipo: "Permuta cancelada", descricao: "Uma solicitação de permuta foi cancelada." },
  PERMUTA_ESCALA_APLICADA: { tipo: "Serviço aplicado à escala", descricao: "O serviço desta permuta foi atualizado na escala." },
  PERMUTA_ESCALA_REABERTA: { tipo: "Atualização da escala reaberta", descricao: "A atualização deste serviço voltou a ficar pendente de conferência." },
  PERMUTA_ESCALA_REVISAO_CONCLUIDA: { tipo: "Revisão da escala concluída", descricao: "A revisão deste serviço foi concluída." },
  BANCO_HORAS_NOVA: { tipo: "Nova solicitação no Banco de Horas", descricao: "Há uma solicitação aguardando análise." },
  BANCO_HORAS_DEFERIDA: { tipo: "Solicitação deferida", descricao: "Sua solicitação do Banco de Horas foi deferida." },
  BANCO_HORAS_INDEFERIDA: { tipo: "Solicitação indeferida", descricao: "Sua solicitação do Banco de Horas foi indeferida." },
  LICENCA_REGISTRO_CRIADO: { tipo: "Atestado ou licença enviado", descricao: "Um registro de saúde foi recebido e aguarda as etapas administrativas aplicáveis." },
  LICENCA_ENTREGA_FISICA_PENDENTE: { tipo: "Entrega física pendente", descricao: "A apresentação física do documento está pendente." },
  LICENCA_ENTREGA_FISICA_RECEBIDA: { tipo: "Entrega física confirmada", descricao: "A apresentação física do documento foi registrada." },
  LICENCA_LTS_AGUARDANDO_PERICIA: { tipo: "LTS aguardando perícia", descricao: "Há uma licença aguardando agendamento ou atualização administrativa de perícia." },
  LICENCA_PERICIA_AGENDADA: { tipo: "Perícia agendada", descricao: "Uma perícia foi agendada." },
  LICENCA_PERICIA_REAGENDADA: { tipo: "Perícia reagendada", descricao: "Uma perícia foi reagendada." },
  LICENCA_PERICIA_FALTA: { tipo: "Falta à perícia", descricao: "Foi registrada uma falta à perícia." },
  LICENCA_PERICIA_CANCELADA: { tipo: "Perícia cancelada", descricao: "Uma perícia foi cancelada." },
  LICENCA_PERICIA_COMPLEMENTAR: { tipo: "Perícia complementar agendada", descricao: "Uma perícia complementar foi agendada." },
});
const UUID_VALIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PERFIS_PERMUTAS = new Set(["policial", "p1", "p1_escalante_servico_ordinario", "oficial", "master"]);
const TIPOS_PESSOAIS_POLICIAL = [
  "PERMUTA_RECEBIDA",
  "BANCO_HORAS_DEFERIDA",
  "BANCO_HORAS_INDEFERIDA",
];
const TIPOS_LICENCAS_PESSOAIS = [
  "LICENCA_REGISTRO_CRIADO", "LICENCA_ENTREGA_FISICA_PENDENTE", "LICENCA_ENTREGA_FISICA_RECEBIDA",
  "LICENCA_LTS_AGUARDANDO_PERICIA", "LICENCA_PERICIA_AGENDADA", "LICENCA_PERICIA_REAGENDADA",
  "LICENCA_PERICIA_FALTA", "LICENCA_PERICIA_CANCELADA", "LICENCA_PERICIA_COMPLEMENTAR",
];
const TIPOS_LICENCAS_ADMINISTRATIVOS = [
  "LICENCA_ENTREGA_FISICA_PENDENTE", "LICENCA_ENTREGA_FISICA_RECEBIDA", "LICENCA_LTS_AGUARDANDO_PERICIA",
  "LICENCA_PERICIA_AGENDADA", "LICENCA_PERICIA_REAGENDADA", "LICENCA_PERICIA_FALTA",
  "LICENCA_PERICIA_CANCELADA", "LICENCA_PERICIA_COMPLEMENTAR",
];
const TIPOS_ADMINISTRATIVOS = [
  "PERMUTA_AGUARDANDO_ANALISE",
  "PERMUTA_DEFERIDA",
  "PERMUTA_INDEFERIDA",
  "PERMUTA_CANCELADA",
  "PERMUTA_ESCALA_APLICADA",
  "PERMUTA_ESCALA_REABERTA",
  "PERMUTA_ESCALA_REVISAO_CONCLUIDA",
  "BANCO_HORAS_NOVA",
];
const TIPOS_DECISAO_PERMUTA = ["PERMUTA_DEFERIDA", "PERMUTA_INDEFERIDA", "PERMUTA_CANCELADA"];
const TIPOS_ESCALA_PERMUTA = ["PERMUTA_ESCALA_APLICADA", "PERMUTA_ESCALA_REABERTA", "PERMUTA_ESCALA_REVISAO_CONCLUIDA"];
const TIPOS_PERMUTA_PROPRIA = [...TIPOS_DECISAO_PERMUTA, ...TIPOS_ESCALA_PERMUTA];
const CAMPOS_NOTIFICACAO = "id,permuta_id,escala_id,banco_horas_solicitacao_id,licenca_registro_id,licenca_evento_id,tipo,mensagem_disponivel,criado_em,lida_em";
const TAMANHO_LOTE_NOTIFICACOES = 100;
const RPC_MARCAR_LIDAS = "notificacoes_marcar_lidas_v1";

function podeAcessar(usuario) {
  return usuario?.is_master === true || PERFIS_PERMUTAS.has(String(usuario?.role || "").trim().toLowerCase());
}

function statusDoErro(error) {
  if (["22P02", "22023"].includes(error?.code)) return 400;
  if (error?.code === "42P10") return 503;
  if (["42P01", "42703", "42883", "PGRST202", "PGRST204", "PGRST205"].includes(error?.code)) return 503;
  return 500;
}

function mensagemDoErro(error, status) {
  if (error?.code === "42P10") return "A reconciliação das notificações não corresponde ao índice parcial do Controle de Escala. Aplique a migration corretiva antes de tentar novamente.";
  if (["42703", "PGRST204"].includes(error?.code)) return "A estrutura de notificações está incompatível com o código publicado. Confira as migrations de Banco de Horas, Controle de Escala e Licenças.";
  if (["42P01", "PGRST205"].includes(error?.code)) return "A tabela necessária à central de notificações não foi encontrada. Confira as migrations aplicadas.";
  if (["42883", "PGRST202"].includes(error?.code)) return "A função de reconciliação de notificações não foi encontrada. Confira as migrations aplicadas.";
  if (status === 500) return "Não foi possível carregar as notificações.";
  return error?.message || "Dados de notificação inválidos.";
}

function apresentar(notificacao, usuario) {
  const conteudo = TIPOS[notificacao.tipo];
  if (!conteudo) return null;
  return {
    id: notificacao.id,
    permuta_id: notificacao.permuta_id,
    ...(notificacao.escala_id ? { escala_id: notificacao.escala_id } : {}),
    ...(notificacao.banco_horas_solicitacao_id ? { banco_horas_solicitacao_id: notificacao.banco_horas_solicitacao_id } : {}),
    ...(notificacao.licenca_registro_id ? { licenca_registro_id: notificacao.licenca_registro_id } : {}),
    tipo: conteudo.tipo,
    descricao: conteudo.descricao,
    criado_em: notificacao.criado_em,
    lida_em: notificacao.lida_em,
    ...((String(usuario?.role || "").trim().toLowerCase() === "master" || usuario?.is_master === true || ["p1", "p1_escalante_servico_ordinario"].includes(String(usuario?.role || "").trim().toLowerCase()))
      && ["PERMUTA_DEFERIDA", "PERMUTA_CANCELADA", "PERMUTA_ESCALA_APLICADA", "PERMUTA_ESCALA_REABERTA", "PERMUTA_ESCALA_REVISAO_CONCLUIDA"].includes(notificacao.tipo)
      ? { abrir_controle_escala: true } : {}),
  };
}

async function buscarPermutasParticipante(db, usuarioId) {
  const permutas = [];
  for (let inicio = 0; ; inicio += 1000) {
    const { data, error } = await db.from("permutas_servico")
      .select("id,solicitante_id,destinatario_id")
      .or(`solicitante_id.eq.${usuarioId},destinatario_id.eq.${usuarioId}`)
      .range(inicio, inicio + 999);
    if (error) throw error;
    permutas.push(...(data || []));
    if (!data || data.length < 1000) return permutas;
  }
}

async function buscarRegistrosLicencaProprios(db, usuarioId) {
  const ids = [];
  for (let inicio = 0; ; inicio += 1000) {
    const { data, error } = await db.from("licencas_registros").select("id")
      .eq("policial_id", usuarioId).is("excluido_em", null).range(inicio, inicio + 999);
    if (error) throw error;
    ids.push(...(data || []).map((item) => item.id));
    if (!data || data.length < 1000) return ids;
  }
}

async function buscarIdsRegistrosAtivos(db, ids) {
  const ativos = new Set();
  const unicos = [...new Set((ids || []).filter((id) => UUID_VALIDO.test(String(id || ""))))];
  for (let inicio = 0; inicio < unicos.length; inicio += 200) {
    const lote = unicos.slice(inicio, inicio + 200);
    const { data, error } = await db.from("licencas_registros").select("id")
      .in("id", lote).is("excluido_em", null);
    if (error) throw error;
    for (const registro of data || []) ativos.add(registro.id);
  }
  return ativos;
}

async function buscarNotificacoesLicencasNaoLidas(db, destinatarioId) {
  const notificacoes = [];
  for (let inicio = 0; ; inicio += 1000) {
    const { data, error } = await db.from("notificacoes_internas")
      .select("id,licenca_registro_id").eq("destinatario_id", destinatarioId)
      .in("tipo", TIPOS_LICENCAS_ADMINISTRATIVOS).is("lida_em", null)
      .not("licenca_registro_id", "is", null).order("id", { ascending: true }).range(inicio, inicio + 999);
    if (error) throw error;
    notificacoes.push(...(data || []));
    if (!data || data.length < 1000) return notificacoes;
  }
}

async function marcarIDsComoLidas(db, destinatarioId, ids) {
  if (!ids.length) return 0;
  const { data, error } = await db.rpc(RPC_MARCAR_LIDAS, {
    p_destinatario_id: destinatarioId,
    p_notificacao_ids: [...new Set(ids)],
  });
  if (error) throw error;
  return Number(data) || 0;
}

async function marcarCorrespondentesComoLidas(db, destinatarioId, { tipos, permutaIds, licencaIds, notificacaoId } = {}) {
  if (!tipos?.length || permutaIds?.length === 0 || licencaIds?.length === 0) return 0;
  let total = 0;
  for (;;) {
    let consulta = db.from("notificacoes_internas").select("id")
      .eq("destinatario_id", destinatarioId).in("tipo", tipos).is("lida_em", null)
      .order("id", { ascending: true }).limit(TAMANHO_LOTE_NOTIFICACOES);
    if (permutaIds) consulta = consulta.in("permuta_id", permutaIds);
    if (licencaIds) consulta = consulta.in("licenca_registro_id", licencaIds);
    if (notificacaoId) consulta = consulta.eq("id", notificacaoId);
    const { data, error } = await consulta;
    if (error) throw error;
    const ids = (data || []).map((item) => item.id).filter(Boolean);
    if (!ids.length) return total;
    total += await marcarIDsComoLidas(db, destinatarioId, ids);
    if (notificacaoId || ids.length < TAMANHO_LOTE_NOTIFICACOES) return total;
  }
}

async function listar(db, usuario, res) {
  const role = String(usuario.role || "").trim().toLowerCase();
  const modoPolicial = usuario.modo_acesso === "policial";
  if (!modoPolicial && (role === "oficial" || role === "master" || usuario.is_master === true)) {
    const { error } = await db.rpc("permutas_notificacoes_reconciliar_v1", {
      p_destinatario_id: usuario.id,
    });
    if (error) throw error;
  }
  let notificacoesBase;
  let naoLidas;
  if (modoPolicial) {
    const [permutasDoUsuario, registrosLicenca] = await Promise.all([
      buscarPermutasParticipante(db, usuario.id),
      permissaoLicenca(usuario, "listar_proprios", { policial_id: usuario.id })
        ? buscarRegistrosLicencaProprios(db, usuario.id) : Promise.resolve([]),
    ]);
    const idsPermutasProprias = [...new Set(permutasDoUsuario.map((item) => item.id))];
    const carregarGrupo = async (tipos, ids = null) => {
      const lotes = ids
        ? Array.from({ length: Math.ceil(ids.length / TAMANHO_LOTE_NOTIFICACOES) }, (_, indice) => ids.slice(indice * TAMANHO_LOTE_NOTIFICACOES, (indice + 1) * TAMANHO_LOTE_NOTIFICACOES))
        : [null];
      const linhasGrupo = [];
      let totalNaoLidas = 0;
      for (const lote of lotes) {
        const consulta = (selecao, options, unread = false) => {
          let builder = db.from("notificacoes_internas").select(selecao, options)
            .eq("destinatario_id", usuario.id).in("tipo", tipos);
          if (lote) builder = builder.in("permuta_id", lote);
          if (unread) builder = builder.is("lida_em", null);
          return builder;
        };
        const [linhas, contagem] = await Promise.all([
          consulta(CAMPOS_NOTIFICACAO).order("criado_em", { ascending: false }).limit(50),
          consulta("id", { count: "exact", head: true }, true),
        ]);
        if (linhas.error) throw linhas.error;
        if (contagem.error) throw contagem.error;
        linhasGrupo.push(...(linhas.data || []));
        totalNaoLidas += contagem.count || 0;
      }
      return { linhas: linhasGrupo, naoLidas: totalNaoLidas };
    };
    const [pessoais, decisoes] = await Promise.all([
      carregarGrupo(TIPOS_PESSOAIS_POLICIAL),
      idsPermutasProprias.length
        ? carregarGrupo(TIPOS_PERMUTA_PROPRIA, idsPermutasProprias)
        : Promise.resolve({ linhas: [], naoLidas: 0 }),
    ]);
    const carregarLicencasProprias = async () => {
      if (!registrosLicenca.length) return { linhas: [], naoLidas: 0 };
      const linhas = [];
      let naoLidas = 0;
      for (let inicio = 0; inicio < registrosLicenca.length; inicio += TAMANHO_LOTE_NOTIFICACOES) {
        const lote = registrosLicenca.slice(inicio, inicio + TAMANHO_LOTE_NOTIFICACOES);
        const [resultado, contagem] = await Promise.all([
          db.from("notificacoes_internas").select(CAMPOS_NOTIFICACAO).eq("destinatario_id", usuario.id)
            .in("tipo", TIPOS_LICENCAS_PESSOAIS).in("licenca_registro_id", lote)
            .order("criado_em", { ascending: false }).limit(50),
          db.from("notificacoes_internas").select("id", { count: "exact", head: true }).eq("destinatario_id", usuario.id)
            .in("tipo", TIPOS_LICENCAS_PESSOAIS).in("licenca_registro_id", lote).is("lida_em", null),
        ]);
        if (resultado.error) throw resultado.error;
        if (contagem.error) throw contagem.error;
        linhas.push(...(resultado.data || []));
        naoLidas += contagem.count || 0;
      }
      return { linhas, naoLidas };
    };
    const licencas = await carregarLicencasProprias();
    const permutaPorId = new Map(permutasDoUsuario.map((item) => [item.id, item]));
    const idsDecididas = [...new Set(decisoes.linhas
      .filter((item) => ["PERMUTA_DEFERIDA", "PERMUTA_INDEFERIDA"].includes(item.tipo))
      .map((item) => item.permuta_id).filter(Boolean))];
    let decisoesHistorico = [];
    if (idsDecididas.length) {
      const { data, error } = await db.from("permutas_servico_historico")
        .select("permuta_id,tipo_evento,mensagem_policial_1,mensagem_policial_2")
        .in("permuta_id", idsDecididas).in("tipo_evento", ["DEFERIDA", "INDEFERIDA"]);
      if (error) throw error;
      decisoesHistorico = data || [];
    }
    const mensagensPoliciais = new Map();
    for (const evento of decisoesHistorico) {
      const permuta = permutaPorId.get(evento.permuta_id);
      const mensagem = permuta?.solicitante_id === usuario.id
        ? evento.mensagem_policial_1
        : permuta?.destinatario_id === usuario.id ? evento.mensagem_policial_2 : null;
      if (mensagem?.trim()) mensagensPoliciais.set(`${evento.permuta_id}:${evento.tipo_evento}`, true);
    }
    notificacoesBase = [...pessoais.linhas, ...decisoes.linhas, ...licencas.linhas]
      .map((item) => {
        if (!["PERMUTA_DEFERIDA", "PERMUTA_INDEFERIDA"].includes(item.tipo)) return item;
        const evento = item.tipo === "PERMUTA_DEFERIDA" ? "DEFERIDA" : "INDEFERIDA";
        return { ...item, mensagem_disponivel: mensagensPoliciais.has(`${item.permuta_id}:${evento}`) };
      })
      .sort((a, b) => Date.parse(b.criado_em) - Date.parse(a.criado_em))
      .slice(0, 50);
    naoLidas = pessoais.naoLidas + decisoes.naoLidas + licencas.naoLidas;
  } else {
    const podeLicencasAdmin = permissaoLicenca(usuario, "listar_admin");
    const tiposAdmin = podeLicencasAdmin ? [...TIPOS_ADMINISTRATIVOS, ...TIPOS_LICENCAS_ADMINISTRATIVOS] : TIPOS_ADMINISTRATIVOS;
    const [resultado, contagem] = await Promise.all([
      db.from("notificacoes_internas")
        .select(CAMPOS_NOTIFICACAO)
        .eq("destinatario_id", usuario.id).in("tipo", tiposAdmin)
        .order("criado_em", { ascending: false })
        .limit(50),
      db.from("notificacoes_internas")
        .select("id", { count: "exact", head: true })
        .eq("destinatario_id", usuario.id).in("tipo", tiposAdmin)
        .is("lida_em", null),
    ]);
    if (resultado.error) throw resultado.error;
    if (contagem.error) throw contagem.error;
    const licencasLidas = podeLicencasAdmin ? await buscarNotificacoesLicencasNaoLidas(db, usuario.id) : [];
    const idsLicencasExibidas = (resultado.data || [])
      .filter((item) => TIPOS_LICENCAS_ADMINISTRATIVOS.includes(item.tipo))
      .map((item) => item.licenca_registro_id).filter(Boolean);
    const idsLicencasNaoLidas = licencasLidas.map((item) => item.licenca_registro_id).filter(Boolean);
    const idsAtivos = await buscarIdsRegistrosAtivos(db, [...idsLicencasExibidas, ...idsLicencasNaoLidas]);
    const naoLidasLicencasAtivas = licencasLidas.filter((item) => idsAtivos.has(item.licenca_registro_id)).length;
    notificacoesBase = (resultado.data || []).filter((item) => !TIPOS_LICENCAS_ADMINISTRATIVOS.includes(item.tipo)
      || idsAtivos.has(item.licenca_registro_id));
    naoLidas = Math.max(0, (contagem.count || 0) - licencasLidas.length + naoLidasLicencasAtivas);
  }
  const idsEscala = [...new Set(notificacoesBase.map((item) => item.escala_id).filter(Boolean))];
  const idsPermuta = [...new Set(notificacoesBase.filter((item) => ["PERMUTA_DEFERIDA", "PERMUTA_CANCELADA"].includes(item.tipo)).map((item) => item.permuta_id).filter(Boolean))];
  const [escalasDiretas, escalasPorPermuta, manifestacoes] = await Promise.all([
    idsEscala.length ? db.from("permutas_servico_escala").select("id,permuta_id,manifestacao_id,situacao").in("id", idsEscala) : Promise.resolve({ data: [], error: null }),
    idsPermuta.length ? db.from("permutas_servico_escala").select("id,permuta_id,manifestacao_id,situacao").in("permuta_id", idsPermuta) : Promise.resolve({ data: [], error: null }),
    idsPermuta.length ? db.from("permutas_servico_manifestacoes").select("permuta_id,data_servico,turno").in("permuta_id", idsPermuta) : Promise.resolve({ data: [], error: null }),
  ]);
  if (escalasDiretas.error) throw escalasDiretas.error;
  if (escalasPorPermuta.error) throw escalasPorPermuta.error;
  if (manifestacoes.error) throw manifestacoes.error;
  const dadosEscalas = [...(escalasDiretas.data || []), ...(escalasPorPermuta.data || [])];
  const manifestacaoPorEscala = new Map();
  if (dadosEscalas.length) {
    const idsManifestacao = [...new Set(dadosEscalas.map((item) => item.manifestacao_id))];
    const { data, error } = await db.from("permutas_servico_manifestacoes").select("id,data_servico,turno").in("id", idsManifestacao);
    if (error) throw error;
    for (const item of data || []) manifestacaoPorEscala.set(item.id, item);
  }
  const escalaPorId = new Map(dadosEscalas.map((item) => [item.id, item]));
  const manifestacoesPorPermuta = new Map();
  for (const item of manifestacoes.data || []) manifestacoesPorPermuta.set(item.permuta_id, [...(manifestacoesPorPermuta.get(item.permuta_id) || []), item]);
  const dataTurno = (item) => item ? `${String(item.data_servico).split("-").reverse().join("/")} · turno ${item.turno}` : "";
  const notificacoes = notificacoesBase.map((item) => {
    const seguro = apresentar(item, usuario);
    if (seguro && item.escala_id) {
      const escala = escalaPorId.get(item.escala_id);
      const servico = escala ? manifestacaoPorEscala.get(escala.manifestacao_id) : null;
      const especificacao = dataTurno(servico);
      if (especificacao) seguro.descricao += ` Serviço: ${especificacao}.`;
    } else if (seguro && ["PERMUTA_DEFERIDA", "PERMUTA_CANCELADA"].includes(item.tipo)) {
      const especificacoes = (manifestacoesPorPermuta.get(item.permuta_id) || []).map(dataTurno);
      if (especificacoes.length) seguro.descricao += ` Serviços: ${especificacoes.join("; ")}.`;
      if (item.tipo === "PERMUTA_CANCELADA" && dadosEscalas.some((escala) => escala.permuta_id === item.permuta_id && escala.situacao === "REVISAO_NECESSARIA")) {
        seguro.descricao += " Há serviço que requer revisão da escala.";
      }
    }
    if (seguro && item.tipo === "PERMUTA_DEFERIDA" && !modoPolicial) seguro.descricao += " Atualize a escala no Controle de Escala.";
    if (seguro && item.mensagem_disponivel) seguro.descricao += " O Oficial deixou uma mensagem reservada para você.";
    return seguro;
  }).filter(Boolean);
  return res.status(200).json({ notificacoes, nao_lidas: naoLidas });
}

async function atualizarLeitura(db, usuario, req, res) {
  const acao = req.body?.acao;
  if (acao !== "marcar_lida" && acao !== "marcar_todas_lidas") {
    return respostaErro(res, 400, "Ação de notificação inválida.");
  }
  const id = req.body?.id;
  if (acao === "marcar_lida" && (typeof id !== "string" || !UUID_VALIDO.test(id))) {
    return respostaErro(res, 400, "Identificador de notificação inválido.");
  }
  const modoPolicial = usuario.modo_acesso === "policial";
  const idsPermutasProprias = modoPolicial
    ? new Set((await buscarPermutasParticipante(db, usuario.id)).map((item) => item.id))
    : null;
  if (modoPolicial && acao === "marcar_lida") {
    const { data, error } = await db.from("notificacoes_internas")
      .select("id,tipo,permuta_id,licenca_registro_id")
      .eq("destinatario_id", usuario.id).eq("id", id).maybeSingle();
    if (error) throw error;
    const pessoal = TIPOS_PESSOAIS_POLICIAL.includes(data?.tipo);
    const eventoProprio = TIPOS_PERMUTA_PROPRIA.includes(data?.tipo)
      && idsPermutasProprias.has(data?.permuta_id);
    let licencaPropria = false;
    if (data?.licenca_registro_id && TIPOS_LICENCAS_PESSOAIS.includes(data.tipo)
      && permissaoLicenca(usuario, "listar_proprios", { policial_id: usuario.id })) {
      const titularidade = await db.from("licencas_registros").select("id")
        .eq("id", data.licenca_registro_id).eq("policial_id", usuario.id).is("excluido_em", null).maybeSingle();
      if (titularidade.error) throw titularidade.error;
      licencaPropria = Boolean(titularidade.data);
    }
    if (!data || (!pessoal && !eventoProprio && !licencaPropria)) return res.status(200).json({ atualizadas: 0 });
    const atualizadas = await marcarIDsComoLidas(db, usuario.id, [id]);
    return res.status(200).json({ atualizadas });
  }

  if (modoPolicial && acao === "marcar_todas_lidas") {
    const [pessoais, decisoes] = await Promise.all([
      marcarCorrespondentesComoLidas(db, usuario.id, { tipos: TIPOS_PESSOAIS_POLICIAL }),
      idsPermutasProprias.size
        ? marcarCorrespondentesComoLidas(db, usuario.id, { tipos: TIPOS_PERMUTA_PROPRIA, permutaIds: [...idsPermutasProprias] })
        : Promise.resolve(0),
    ]);
    let licencasAtualizadas = 0;
    if (permissaoLicenca(usuario, "listar_proprios", { policial_id: usuario.id })) {
      const idsRegistros = await buscarRegistrosLicencaProprios(db, usuario.id);
      licencasAtualizadas = await marcarCorrespondentesComoLidas(db, usuario.id, {
        tipos: TIPOS_LICENCAS_PESSOAIS,
        licencaIds: idsRegistros,
      });
    }
    return res.status(200).json({ atualizadas: pessoais + decisoes + licencasAtualizadas });
  }

  const tiposAdmin = permissaoLicenca(usuario, "listar_admin")
    ? [...TIPOS_ADMINISTRATIVOS, ...TIPOS_LICENCAS_ADMINISTRATIVOS]
    : TIPOS_ADMINISTRATIVOS;
  const atualizadas = await marcarCorrespondentesComoLidas(db, usuario.id, {
    tipos: tiposAdmin,
    ...(acao === "marcar_lida" ? { notificacaoId: id } : {}),
  });
  return res.status(200).json({ atualizadas });
}

export default async function handler(req, res) {
  try {
    const usuario = await usuarioAutenticado(req, res);
    if (!usuario) return;
    if (!podeAcessar(usuario)) return respostaErro(res, 403, "Seu perfil não tem acesso à central de notificações.");
    const db = supabaseAdmin();
    if (req.method === "GET") return await listar(db, usuario, res);
    if (req.method === "PATCH") return await atualizarLeitura(db, usuario, req, res);
    res.setHeader("Allow", "GET, PATCH");
    return respostaErro(res, 405, "Método não permitido.");
  } catch (error) {
    const status = statusDoErro(error);
    if (status === 500 || error?.code === "42P10") console.error("Erro na API de notificações:", error?.code || "erro interno");
    return respostaErro(res, status, mensagemDoErro(error, status));
  }
}
