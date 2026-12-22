export function formatarIdentificacaoPermuta(policial) {
  if (!policial || typeof policial !== "object") return "";
  return [policial.posto_graduacao, policial.numeral, policial.nome_guerra || policial.nome_completo]
    .map((valor) => String(valor ?? "").trim())
    .filter(Boolean)
    .join(" ");
}

export function montarLinhaTempoPermuta(permuta) {
  if (!permuta || typeof permuta !== "object") return [];
  const historico = Array.isArray(permuta.historico) ? permuta.historico : [];
  const confirmacoes = Array.isArray(permuta.confirmacoes) ? permuta.confirmacoes : [];
  const status = String(permuta.status || "").toUpperCase();
  const nomeAtor = (evento) => formatarIdentificacaoPermuta(evento?.ator)
    || evento?.ator?.nome_guerra || evento?.ator?.nome_completo || "";
  const eventosDecisao = historico
    .filter((evento) => ["DEFERIDA", "INDEFERIDA"].includes(evento.tipo_evento))
    .map((evento) => ({
      id: evento.id || `${evento.tipo_evento}-${evento.ocorrido_em || "sem-data"}`,
      tipo: evento.tipo_evento,
      titulo: evento.tipo_evento === "DEFERIDA" ? "Deferimento" : "Indeferimento",
      responsavel: nomeAtor(evento),
      ocorrido_em: evento.ocorrido_em || null,
      situacao: evento.tipo_evento === "INDEFERIDA" ? "indeferida" : "concluida",
    }));
  if (!eventosDecisao.length && ["DEFERIDA", "INDEFERIDA"].includes(status)) {
    eventosDecisao.push({
      id: `decisao-${status}`,
      tipo: status,
      titulo: status === "DEFERIDA" ? "Deferimento" : "Indeferimento",
      responsavel: "",
      ocorrido_em: null,
      situacao: status === "INDEFERIDA" ? "indeferida" : "concluida",
    });
  }
  const cancelamentos = historico
    .filter((evento) => evento.tipo_evento === "CANCELADA")
    .map((evento) => ({
      id: evento.id || `CANCELADA-${evento.ocorrido_em || "sem-data"}`,
      tipo: "CANCELADA",
      titulo: "Cancelamento",
      responsavel: nomeAtor(evento),
      ocorrido_em: evento.ocorrido_em || null,
      situacao: "cancelada",
    }));
  if (!cancelamentos.length && status === "CANCELADA") {
    cancelamentos.push({ id: "cancelamento-status", tipo: "CANCELADA", titulo: "Cancelamento", responsavel: "", ocorrido_em: null, situacao: "cancelada" });
  }
  const etapas = [{
    id: "criada",
    tipo: "CRIADA",
    titulo: "Solicitação criada",
    responsavel: nomeAtor(historico.find((evento) => evento.tipo_evento === "CRIADA")),
    ocorrido_em: permuta.criada_em || historico.find((evento) => evento.tipo_evento === "CRIADA")?.ocorrido_em || null,
    situacao: "concluida",
  }];

  const participantes = [
    { id: permuta.solicitante_id, titulo: "Confirmação do solicitante", nome: permuta.solicitante?.nome_guerra || permuta.solicitante?.nome_completo },
    { id: permuta.destinatario_id, titulo: "Confirmação do substituto", nome: permuta.destinatario?.nome_guerra || permuta.destinatario?.nome_completo },
  ];
  const aguardandoConfirmacao = status === "AGUARDANDO_CONFIRMACAO";
  const proximaConfirmacao = participantes.find((participante) =>
    !confirmacoes.some((item) => item.policial_id === participante.id)
    && !historico.some((item) => item.tipo_evento === "CONFIRMADA" && item.ator_id === participante.id));
  for (const participante of participantes) {
    const confirmacao = confirmacoes.find((item) => item.policial_id === participante.id);
    const historicoConfirmacao = historico.find((item) => item.tipo_evento === "CONFIRMADA" && item.ator_id === participante.id);
    etapas.push({
      id: `confirmacao-${participante.id || participante.titulo}`,
      tipo: "CONFIRMADA",
      titulo: participante.titulo,
      responsavel: nomeAtor(historicoConfirmacao) || participante.nome || "",
      ocorrido_em: confirmacao?.confirmada_em || historicoConfirmacao?.ocorrido_em || null,
      situacao: confirmacao || historicoConfirmacao ? "concluida"
        : aguardandoConfirmacao && proximaConfirmacao?.id === participante.id ? "atual" : "futura",
    });
  }

  const decisao = [...eventosDecisao].sort((a, b) => String(a.ocorrido_em || "").localeCompare(String(b.ocorrido_em || ""))).at(-1);
  if (decisao) {
    etapas.push({
      id: "analise",
      tipo: "ANALISE",
      titulo: "Análise do Oficial",
      responsavel: "",
      ocorrido_em: null,
      situacao: "concluida",
    });
  } else {
    etapas.push({
      id: "analise",
      tipo: "ANALISE",
      titulo: "Análise do Oficial",
      responsavel: "",
      ocorrido_em: null,
      situacao: aguardandoConfirmacao ? "futura" : status === "AGUARDANDO_ANALISE" ? "atual" : "futura",
    });
  }
  if (decisao) etapas.push(...eventosDecisao);
  else etapas.push({ id: "decisao-pendente", tipo: "DECISAO_PENDENTE", titulo: "Decisão / autorização", responsavel: "", ocorrido_em: null, situacao: "futura" });
  if (cancelamentos.length) etapas.push(...cancelamentos);
  return etapas;
}

export function podeConsultarCalendario(usuario) {
  const role = String(usuario?.role || "").trim().toLowerCase();
  return usuario?.modo_acesso !== "policial" && (role === "master" || usuario?.is_master === true
    || ["oficial", "p1", "p1_escalante_servico_ordinario"].includes(role));
}

export function podeConsultarCalendarioProprio(usuario) {
  const role = String(usuario?.role || "").trim().toLowerCase();
  return Boolean(usuario?.id) && (
    usuario?.is_master === true
    || ["policial", "p1", "p1_escalante_servico_ordinario", "oficial", "master"].includes(role)
  );
}

export function podeAtualizarControleEscala(usuario) {
  const role = String(usuario?.role || "").trim().toLowerCase();
  return usuario?.modo_acesso !== "policial" && (usuario?.is_master === true || ["p1", "p1_escalante_servico_ordinario", "master"].includes(role));
}

export function podeRetificarServicoEscala(usuario) {
  const role = String(usuario?.role || "").trim().toLowerCase();
  return usuario?.modo_acesso === "administrativo"
    && (usuario?.is_master === true || ["master", "oficial", "p1", "p1_escalante_servico_ordinario"].includes(role));
}

export function obterIdsMiniCalendariosAbertos(permutas, calendariosAbertos, { usuarioId, podeConsultarGeral }) {
  const ids = new Set();
  for (const permuta of permutas || []) {
    for (const policialId of [permuta.solicitante_id, permuta.destinatario_id]) {
      if (!policialId || (!podeConsultarGeral && policialId !== usuarioId)) continue;
      if (calendariosAbertos?.[`${permuta.id}:${policialId}`]) ids.add(policialId);
    }
  }
  return [...ids].sort();
}

export function alternarEstadoLinhaPermuta(linhasAbertas, permutaId) {
  return { ...linhasAbertas, [permutaId]: !linhasAbertas?.[permutaId] };
}

export function podeDecidirPermuta(usuario, status) {
  const role = String(usuario?.role || "").trim().toLowerCase();
  const podeAdministrar = usuario?.modo_acesso !== "policial" && (role === "oficial" || role === "master" || usuario?.is_master === true);
  return podeAdministrar && status === "AGUARDANDO_ANALISE";
}

export function podeCancelarPermuta(usuario, permuta) {
  const role = String(usuario?.role || "").trim().toLowerCase();
  const podeAdministrar = usuario?.modo_acesso !== "policial" && (role === "oficial" || role === "master" || usuario?.is_master === true);
  if (podeAdministrar && permuta?.status === "DEFERIDA") return true;
  return usuario?.modo_acesso === "policial" && usuario?.id === permuta?.solicitante_id
    && ["AGUARDANDO_CONFIRMACAO", "AGUARDANDO_ANALISE"].includes(permuta?.status);
}

export function atualizarStatusPermuta(permutas, permutaId, status) {
  return permutas.map((permuta) => permuta.id === permutaId ? { ...permuta, status } : permuta);
}
