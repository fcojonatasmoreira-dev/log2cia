const TITULOS = Object.freeze({
  REGISTRO_CRIADO: "Registro criado",
  ENTREGA_FISICA_RECEBIDA: "Entrega física recebida",
  PERIODO_ADICIONADO: "Período de afastamento registrado",
  PERICIA_AGENDADA: "Perícia agendada",
  PERICIA_REAGENDADA: "Reagendamento",
  PERICIA_REALIZADA: "Comparecimento registrado",
  PERICIA_FALTA: "Falta à perícia",
  PERICIA_CANCELADA: "Perícia cancelada",
  ESTADO_ALTERADO: "Acompanhamento alterado",
});

const ROTULOS_CAMPOS_EDITADOS = Object.freeze({
  data_emissao: "Emissão",
  data_inicio: "Início do período",
  data_fim: "Fim do período",
  retorno_previsto: "Retorno previsto",
  data_comparecimento: "Data do comparecimento",
  horario_chegada: "Chegada",
  horario_saida: "Saída",
  estabelecimento: "Estabelecimento",
  profissional: "Profissional",
  registro_profissional: "Registro profissional",
  observacao_administrativa: "Observação administrativa",
});

function valorAlteracao(valor, campo) {
  if (valor == null || valor === "") return "Não informado";
  if (campo.startsWith("data_") || campo === "retorno_previsto") {
    const [ano, mes, dia] = String(valor).slice(0, 10).split("-");
    return ano && mes && dia ? `${dia}/${mes}/${ano}` : "Não informado";
  }
  return String(valor);
}

function camposEditados(dados = {}) {
  if (dados.acao !== "REGISTRO_EDITADO" || !dados.campos_alterados || typeof dados.campos_alterados !== "object") return [];
  return Object.entries(dados.campos_alterados).map(([campo, valores]) => ({
    campo,
    rotulo: ROTULOS_CAMPOS_EDITADOS[campo] || "Campo administrativo",
    antes: valorAlteracao(valores?.antes, campo),
    depois: valorAlteracao(valores?.depois, campo),
  }));
}

function dadosPericiaSeguros(pericia) {
  if (!pericia) return null;
  return {
    id: pericia.id,
    estado: pericia.estado,
    data_hora: pericia.data_hora || null,
    local: pericia.local || null,
    substitui_pericia_id: pericia.substitui_pericia_id || null,
    criado_por: pericia.criado_por || null,
    criado_em: pericia.criado_em || null,
  };
}

function descricaoEvento(evento, pericia, registro) {
  if (evento.tipo === "ESTADO_ALTERADO") {
    if (evento.dados?.acao === "REGISTRO_EDITADO") return "Dados administrativos corrigidos; a comparação registrada está abaixo.";
    const anterior = evento.dados?.estado_anterior === "EM_ACOMPANHAMENTO" ? "Em acompanhamento"
      : evento.dados?.estado_anterior === "CONCLUIDO" ? "Concluído" : "estado anterior";
    const posterior = evento.dados?.estado_posterior === "EM_ACOMPANHAMENTO" ? "Em acompanhamento"
      : evento.dados?.estado_posterior === "CONCLUIDO" ? "Concluído" : "estado posterior";
    const detalhe = evento.dados?.justificativa || evento.dados?.observacao_administrativa;
    return `Estado administrativo alterado de ${anterior} para ${posterior}.${detalhe ? ` ${evento.dados?.justificativa ? "Justificativa" : "Observação administrativa"}: ${detalhe}` : ""}`;
  }
  if (evento.tipo === "REGISTRO_CRIADO") return registro.tipo_documental === "DECLARACAO_COMPARECIMENTO"
    ? "Declaração de comparecimento registrada no sistema; não representa afastamento integral."
    : "Cadastro do afastamento registrado no sistema.";
  if (evento.tipo === "ENTREGA_FISICA_RECEBIDA") return "A entrega física do documento foi registrada.";
  if (evento.tipo === "PERIODO_ADICIONADO") return "Um período de afastamento foi registrado.";
  if (evento.tipo === "PERICIA_AGENDADA" || evento.tipo === "PERICIA_REAGENDADA") {
    const complementar = evento.dados?.relacao === "COMPLEMENTAR";
    if (!pericia) return complementar ? "Agendamento complementar registrado; detalhes indisponíveis." : "Agendamento registrado; detalhes indisponíveis.";
    const horario = new Date(pericia.data_hora);
    const data = Number.isNaN(horario.getTime())
      ? "data indisponível"
      : new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Fortaleza" }).format(horario);
    const local = pericia.local ? ` · ${pericia.local}` : "";
    return `${complementar ? "Perícia complementar agendada" : "Atendimento previsto"} para ${data}${local}.`;
  }
  if (evento.tipo === "PERICIA_REALIZADA") return "O comparecimento à perícia foi registrado; isso não homologa o afastamento.";
  if (evento.tipo === "PERICIA_FALTA") return "A ausência ao agendamento foi registrada.";
  if (evento.tipo === "PERICIA_CANCELADA") return "O cancelamento do agendamento foi registrado.";
  return "";
}

function ordenarCronologicamente(a, b) {
  const dataA = Date.parse(a.criado_em || "");
  const dataB = Date.parse(b.criado_em || "");
  if (Number.isNaN(dataA) && Number.isNaN(dataB)) return 0;
  if (Number.isNaN(dataA)) return 1;
  if (Number.isNaN(dataB)) return -1;
  return dataA - dataB;
}

/**
 * Monta etapas para a timeline sem transformar estados derivados em eventos
 * históricos. Os textos são fixos e os campos clínicos não são repassados.
 */
export function montarTimelineLicencas(registro = {}, eventos = [], pericias = []) {
  const periciaPorId = new Map((pericias || []).map((item) => [item.id, item]));
  const etapas = (eventos || [])
    .filter((evento) => Object.hasOwn(TITULOS, evento.tipo)
      && (registro.categoria === "LTS" || !evento.tipo.startsWith("PERICIA_")))
    .map((evento, indice) => {
      const pericia = evento.pericia_id ? periciaPorId.get(evento.pericia_id) || null : null;
      const complementar = evento.dados?.relacao === "COMPLEMENTAR";
      return {
        id: evento.id || `${evento.tipo}-${evento.criado_em || indice}`,
        tipo: evento.tipo,
        titulo: evento.tipo === "ESTADO_ALTERADO" && evento.dados?.acao === "REGISTRO_EDITADO" ? "Registro corrigido"
          : evento.tipo === "ESTADO_ALTERADO" && evento.dados?.acao === "CONCLUSAO_ACOMPANHAMENTO" ? "Acompanhamento concluído"
            : evento.tipo === "ESTADO_ALTERADO" && evento.dados?.acao === "REABERTURA_ACOMPANHAMENTO" ? "Acompanhamento reaberto"
            : complementar && evento.tipo === "PERICIA_AGENDADA" ? "Perícia complementar" : TITULOS[evento.tipo],
        descricao: descricaoEvento(evento, pericia, registro),
        acao: evento.dados?.acao || null,
        alteracoes: camposEditados(evento.dados),
        criado_em: evento.criado_em || null,
        ator_id: evento.ator_id || null,
        ator: evento.ator || null,
        pericia: dadosPericiaSeguros(pericia),
        relacao: complementar ? "COMPLEMENTAR" : null,
        situacao: evento.tipo === "PERICIA_FALTA" ? "falha"
          : evento.tipo === "PERICIA_CANCELADA" ? "cancelada" : "concluida",
        derivada: false,
      };
    })
    .sort(ordenarCronologicamente);

  if (!etapas.some((etapa) => etapa.tipo === "REGISTRO_CRIADO") && registro.criado_em) {
    etapas.unshift({
      id: `estado-registro-${registro.id || "atual"}`,
      tipo: "REGISTRO_CRIADO",
      titulo: "Registro criado",
      descricao: "Data de criação informada no registro.",
      criado_em: registro.criado_em,
      ator_id: registro.criado_por || null,
      ator: null,
      pericia: null,
      relacao: null,
      situacao: "concluida",
      derivada: true,
    });
  }

  if (registro.entrega_fisica_status === "PENDENTE"
    && !etapas.some((etapa) => etapa.tipo === "ENTREGA_FISICA_RECEBIDA")) {
    const indiceCriacao = etapas.findIndex((etapa) => etapa.tipo === "REGISTRO_CRIADO");
    etapas.splice(indiceCriacao < 0 ? 0 : indiceCriacao + 1, 0, {
      id: `estado-entrega-pendente-${registro.id || "atual"}`,
      tipo: "ENTREGA_FISICA_PENDENTE",
      titulo: "Entrega física pendente",
      descricao: "A apresentação física ainda não foi confirmada.",
      criado_em: null,
      ator_id: null,
      ator: null,
      pericia: null,
      relacao: null,
      situacao: "atual",
      derivada: true,
    });
  } else if (registro.entrega_fisica_status === "RECEBIDA"
    && !etapas.some((etapa) => etapa.tipo === "ENTREGA_FISICA_RECEBIDA")) {
    const recebida = {
      id: `estado-entrega-recebida-${registro.id || "atual"}`,
      tipo: "ENTREGA_FISICA_RECEBIDA",
      titulo: "Entrega física recebida",
      descricao: "Situação atual do registro indica recebimento físico.",
      criado_em: registro.recebido_em || null,
      ator_id: registro.recebido_por || null,
      ator: null,
      pericia: null,
      relacao: null,
      situacao: "concluida",
      derivada: true,
    };
    const indiceData = etapas.findIndex((etapa) => Date.parse(etapa.criado_em || "") > Date.parse(recebida.criado_em || ""));
    etapas.splice(indiceData < 0 ? etapas.length : indiceData, 0, recebida);
  }

  if (registro.categoria === "LTS") {
    const porCriacao = [...(pericias || [])].sort(ordenarCronologicamente);
    const ultimaPericia = porCriacao.at(-1) || null;
    const eventosPericia = etapas.filter((etapa) => etapa.pericia);
    const temEtapaDaUltima = ultimaPericia && eventosPericia.some((etapa) => etapa.pericia.id === ultimaPericia.id);

    if (ultimaPericia?.estado === "AGENDADA") {
      if (temEtapaDaUltima) {
        const etapaAgendada = [...eventosPericia].reverse().find((etapa) => etapa.pericia.id === ultimaPericia.id);
        etapaAgendada.situacao = "atual";
      } else {
        etapas.push({
          id: `estado-pericia-${ultimaPericia.id}`,
          tipo: "PERICIA_AGENDADA",
          titulo: "Perícia agendada",
          descricao: "Há um agendamento ativo para esta LTS.",
          criado_em: ultimaPericia.criado_em || null,
          ator_id: ultimaPericia.criado_por || null,
          ator: null,
          pericia: dadosPericiaSeguros(ultimaPericia),
          relacao: null,
          situacao: "atual",
          derivada: true,
        });
      }
    } else if (!ultimaPericia || ["FALTA", "CANCELADA", "REAGENDADA"].includes(ultimaPericia.estado)) {
      etapas.push({
        id: `estado-pericia-aguardando-${registro.id || "atual"}`,
        tipo: "PERICIA_AGUARDANDO",
        titulo: ultimaPericia ? "Aguardando novo agendamento" : "Perícia aguardando agendamento",
        descricao: ultimaPericia ? "O histórico foi preservado; ainda não há novo agendamento ativo." : "Esta LTS ainda não possui agendamento de perícia.",
        criado_em: null,
        ator_id: null,
        ator: null,
        pericia: null,
        relacao: null,
        situacao: "atual",
        derivada: true,
      });
    }
  }

  const etapaAtual = etapas.find((etapa) => etapa.situacao === "atual");
  if (etapaAtual && etapaAtual.tipo.startsWith("PERICIA_")) {
    const agendamentoAtual = etapaAtual.pericia?.id;
    for (const etapa of etapas) {
      if (etapa.pericia?.id === agendamentoAtual && etapa.id !== etapaAtual.id) etapa.situacao = "concluida";
    }
  }

  return etapas;
}
