export function reconciliarMacroarea(macroareas, area) {
  if (!area?.id) throw new Error("A API não retornou a macroárea atualizada.");
  const existe = macroareas.some((macroarea) => macroarea.id === area.id);
  if (!existe) return [...macroareas, { ...area, microareas_operacao: area.microareas_operacao || [] }];
  return macroareas.map((macroarea) => macroarea.id === area.id
    ? { ...macroarea, ...area, microareas_operacao: macroarea.microareas_operacao || [] }
    : macroarea);
}

export function reconciliarMicroarea(macroareas, area) {
  if (!area?.id) throw new Error("A API não retornou a microárea atualizada.");
  const macroareaAnterior = macroareas.find((macroarea) => (
    (macroarea.microareas_operacao || []).some((microarea) => microarea.id === area.id)
  ));
  const macroareaId = area.macroarea_id || macroareaAnterior?.id;
  const destinoExiste = macroareas.some((macroarea) => macroarea.id === macroareaId);
  if (!destinoExiste) throw new Error("A macroárea da microárea não está disponível na lista atual.");

  let atualizadaNoDestino = false;
  const resultado = macroareas.map((macroarea) => {
    const microareasRestantes = (macroarea.microareas_operacao || [])
      .filter((microarea) => microarea.id !== area.id);
    if (macroarea.id !== macroareaId) {
      return { ...macroarea, microareas_operacao: microareasRestantes };
    }

    const anterior = (macroarea.microareas_operacao || []).find((microarea) => microarea.id === area.id);
    const microareaAtualizada = { ...anterior, ...area, macroarea_id: macroareaId };
    atualizadaNoDestino = true;
    return {
      ...macroarea,
      microareas_operacao: anterior
        ? (macroarea.microareas_operacao || []).map((microarea) => microarea.id === area.id ? microareaAtualizada : microarea)
        : [...microareasRestantes, microareaAtualizada],
    };
  });
  if (!atualizadaNoDestino) throw new Error("Não foi possível atualizar a microárea no estado atual.");
  return resultado;
}

export function removerMacroarea(macroareas, id) {
  return macroareas.filter((macroarea) => macroarea.id !== id);
}

export function removerMicroarea(macroareas, id) {
  return macroareas.map((macroarea) => ({
    ...macroarea,
    microareas_operacao: (macroarea.microareas_operacao || []).filter((microarea) => microarea.id !== id),
  }));
}

export function resumirAreasOperacao(macroareas) {
  return {
    macroareas: macroareas.length,
    microareas: macroareas.reduce((total, macroarea) => total + (macroarea.microareas_operacao || []).length, 0),
    ativas: macroareas.filter((macroarea) => macroarea.ativa).length
      + macroareas.reduce((total, macroarea) => total + (macroarea.microareas_operacao || []).filter((microarea) => microarea.ativa).length, 0),
  };
}

export async function executarExclusaoConfirmada(requisicao, atualizarEstado) {
  const resposta = await requisicao();
  if (resposta?.excluida !== true) throw new Error("A API não confirmou a exclusão.");
  atualizarEstado(resposta);
  return resposta;
}
