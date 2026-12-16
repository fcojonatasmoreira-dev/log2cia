import { SITUACOES_TEMPORAIS_AFASTAMENTO, situacaoTemporalAfastamento } from "./licencasAtestados.js";

export const FILTROS_INDICADORES_LICENCAS = Object.freeze({
  aguardandoPericia: "lts_aguardando_pericia",
  periciasAgendadas: "pericias_agendadas",
  faltasPendentes: "faltas_sem_agendamento",
  retornosProximos: "retornos_proximos_7_dias",
});

export const ROTULOS_FILTROS_INDICADORES_LICENCAS = Object.freeze({
  [FILTROS_INDICADORES_LICENCAS.aguardandoPericia]: "LTS aguardando perícia",
  [FILTROS_INDICADORES_LICENCAS.periciasAgendadas]: "Perícias agendadas",
  [FILTROS_INDICADORES_LICENCAS.faltasPendentes]: "Faltas sem agendamento posterior",
  [FILTROS_INDICADORES_LICENCAS.retornosProximos]: "Retornos nos próximos 7 dias",
});

function dataLimiteRetorno(hoje) {
  const limite = new Date(`${hoje}T00:00:00.000Z`);
  limite.setUTCDate(limite.getUTCDate() + 7);
  return limite.toISOString().slice(0, 10);
}

function retornoEfetivo(item) {
  if (item.retorno_previsto_efetivo) return item.retorno_previsto_efetivo;
  if (!item.data_fim_efetiva) return item.retorno_previsto;
  const retorno = new Date(`${item.data_fim_efetiva}T00:00:00.000Z`);
  retorno.setUTCDate(retorno.getUTCDate() + 1);
  return retorno.toISOString().slice(0, 10);
}

function registrosAtivos(registros, hoje) {
  return registros.filter((item) => item.estado === "EM_ACOMPANHAMENTO"
    && situacaoTemporalAfastamento(item, hoje) === SITUACOES_TEMPORAIS_AFASTAMENTO.emAndamento);
}

export function registrosDoIndicadorLicencas(registros, pericias, indicador, hoje) {
  const atuais = Array.isArray(registros) ? registros : [];
  const eventos = Array.isArray(pericias) ? pericias : [];
  if (indicador === FILTROS_INDICADORES_LICENCAS.aguardandoPericia) {
    const acompanhadas = new Set(eventos.filter((item) => ["AGENDADA", "REALIZADA"].includes(item.estado)).map((item) => item.registro_id));
    return atuais.filter((item) => item.categoria === "LTS" && item.estado === "EM_ACOMPANHAMENTO" && !acompanhadas.has(item.id));
  }
  if (indicador === FILTROS_INDICADORES_LICENCAS.periciasAgendadas) {
    const agendadas = new Set(eventos.filter((item) => item.estado === "AGENDADA").map((item) => item.registro_id));
    return atuais.filter((item) => item.categoria === "LTS" && agendadas.has(item.id));
  }
  if (indicador === FILTROS_INDICADORES_LICENCAS.faltasPendentes) {
    const predecessoras = new Set(eventos.map((item) => item.substitui_pericia_id).filter(Boolean));
    const registrosComFalta = new Set(eventos.filter((item) => item.estado === "FALTA" && !predecessoras.has(item.id)).map((item) => item.registro_id));
    return atuais.filter((item) => item.categoria === "LTS" && registrosComFalta.has(item.id));
  }
  if (indicador === FILTROS_INDICADORES_LICENCAS.retornosProximos) {
    const limite = dataLimiteRetorno(hoje);
    return registrosAtivos(atuais, hoje).filter((item) => retornoEfetivo(item) <= limite);
  }
  return null;
}

export function calcularIndicadoresLicencas(registros, pericias, { hoje, agora = new Date().toISOString(), proprio = false } = {}) {
  const atuais = Array.isArray(registros) ? registros : [];
  const eventos = Array.isArray(pericias) ? pericias : [];
  const ativos = registrosAtivos(atuais, hoje);
  const agendadas = eventos.filter((item) => item.estado === "AGENDADA")
    .sort((a, b) => Date.parse(a.data_hora) - Date.parse(b.data_hora));
  const retornos = ativos.filter((item) => retornoEfetivo(item) >= hoje)
    .map((item) => ({ ...item, retorno_previsto_efetivo: retornoEfetivo(item) }))
    .sort((a, b) => a.retorno_previsto_efetivo.localeCompare(b.retorno_previsto_efetivo));
  const aguardandoPericia = registrosDoIndicadorLicencas(atuais, eventos, FILTROS_INDICADORES_LICENCAS.aguardandoPericia, hoje);
  const periciasAgendadas = registrosDoIndicadorLicencas(atuais, eventos, FILTROS_INDICADORES_LICENCAS.periciasAgendadas, hoje);
  const faltasPendentes = registrosDoIndicadorLicencas(atuais, eventos, FILTROS_INDICADORES_LICENCAS.faltasPendentes, hoje);
  const retornosProximos = registrosDoIndicadorLicencas(atuais, eventos, FILTROS_INDICADORES_LICENCAS.retornosProximos, hoje);

  return {
    total: atuais.length,
    declaracoesComparecimento: atuais.filter((item) => item.tipo_documental === "DECLARACAO_COMPARECIMENTO").length,
    atestadosAtivos: ativos.filter((item) => item.categoria === "ATESTADO").length,
    ltsAtivas: ativos.filter((item) => item.categoria === "LTS").length,
    aguardandoEntrega: atuais.filter((item) => item.entrega_fisica_status === "PENDENTE").length,
    afastamentosAtivos: ativos.length,
    aguardandoPericia: aguardandoPericia.length,
    periciasAgendadas: periciasAgendadas.length,
    faltasPendentesReagendamento: faltasPendentes.length,
    retornosProximos: retornosProximos.length,
    proximosRetornos: retornos.slice(0, 5).map(({ id, retorno_previsto_efetivo, categoria }) => ({ id, retorno_previsto: retorno_previsto_efetivo, categoria })),
    proximaPericia: proprio ? (() => {
      const proxima = agendadas.find((item) => item.data_hora >= agora);
      return proxima ? { registro_id: proxima.registro_id, data_hora: proxima.data_hora } : null;
    })() : null,
  };
}
