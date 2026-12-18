export function indicacaoAreaPendente(evento) {
  return !evento?.macroarea_responsavel_id;
}

export function contarIndicacoesAreaPendentes(eventos) {
  return (eventos || []).filter((evento) => !evento.arquivado_em && indicacaoAreaPendente(evento)).length;
}

export function filtrarEventosPorIndicacaoArea(eventos, filtro) {
  if (filtro === "pendentes") return (eventos || []).filter(indicacaoAreaPendente);
  if (filtro === "indicadas") return (eventos || []).filter((evento) => !indicacaoAreaPendente(evento));
  return eventos || [];
}

export function aplicarMacroareaIndicada(eventos, eventoId, macroareaId) {
  return (eventos || []).map((evento) => evento.id === eventoId
    ? { ...evento, macroarea_responsavel_id: macroareaId }
    : evento);
}

export async function confirmarIndicacaoArea({ eventoId, macroareaId, salvar, aoConfirmar }) {
  const resposta = await salvar();
  const eventoSalvo = resposta?.evento;
  if (!eventoSalvo || eventoSalvo.macroarea_responsavel_id !== macroareaId) {
    throw new Error("A API não confirmou a área indicada. Atualize a solicitação e tente novamente.");
  }
  aoConfirmar(eventoId, macroareaId);
  return eventoSalvo;
}
