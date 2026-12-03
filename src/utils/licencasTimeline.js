const TITULOS = Object.freeze({
  REGISTRO_CRIADO: "Registro criado",
  ENTREGA_FISICA_RECEBIDA: "Entrega física recebida",
  PERIODO_ADICIONADO: "Período de afastamento registrado",
  PERICIA_AGENDADA: "Perícia agendada",
  PERICIA_REAGENDADA: "Perícia reagendada",
  PERICIA_REALIZADA: "Comparecimento registrado",
  PERICIA_FALTA: "Falta à perícia registrada",
  PERICIA_CANCELADA: "Perícia cancelada",
});

function descricaoEvento(evento, pericia) {
  if (evento.tipo === "REGISTRO_CRIADO") return "Cadastro do afastamento registrado no sistema.";
  if (evento.tipo === "ENTREGA_FISICA_RECEBIDA") return "A entrega física do documento foi registrada.";
  if (evento.tipo === "PERIODO_ADICIONADO") return "Um período de afastamento foi registrado.";
  if (evento.tipo === "PERICIA_AGENDADA" || evento.tipo === "PERICIA_REAGENDADA") {
    const complemento = evento.dados?.relacao === "COMPLEMENTAR" ? "Perícia complementar. " : "";
    if (!pericia) return `${complemento}Agendamento registrado; detalhes de data não disponíveis.`;
    const horario = new Date(pericia.data_hora);
    const data = Number.isNaN(horario.getTime())
      ? "data indisponível"
      : new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Fortaleza" }).format(horario);
    const local = pericia.local ? ` · ${pericia.local}` : "";
    return `${complemento}Atendimento previsto para ${data}${local}.`;
  }
  if (evento.tipo === "PERICIA_REALIZADA") return "O comparecimento à perícia foi registrado; isso não homologa o afastamento.";
  if (evento.tipo === "PERICIA_FALTA") return "A ausência ao agendamento foi registrada.";
  if (evento.tipo === "PERICIA_CANCELADA") return "O cancelamento do agendamento foi registrado.";
  return "";
}

/** Monta uma timeline apenas a partir de eventos persistidos e descrições permitidas. */
export function montarTimelineLicencas(eventos = [], pericias = []) {
  const periciaPorId = new Map((pericias || []).map((item) => [item.id, item]));
  return (eventos || [])
    .filter((evento) => Object.hasOwn(TITULOS, evento.tipo))
    .map((evento, indice) => {
      const pericia = evento.pericia_id ? periciaPorId.get(evento.pericia_id) || null : null;
      return {
        id: evento.id || `${evento.criado_em}-${indice}`,
        tipo: evento.tipo,
        titulo: TITULOS[evento.tipo],
        descricao: descricaoEvento(evento, pericia),
        criado_em: evento.criado_em,
        ator_id: evento.ator_id || null,
        ator: evento.ator || null,
        pericia,
        relacao: evento.dados?.relacao === "COMPLEMENTAR" ? "COMPLEMENTAR" : null,
      };
    })
    .sort((a, b) => Date.parse(a.criado_em) - Date.parse(b.criado_em));
}
