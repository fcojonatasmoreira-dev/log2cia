export const STATUS_POLICIAL_EM_ATIVIDADE = "EM ATIVIDADE";
export const STATUS_POLICIAL_TRANSFERIDO = "TRANSFERIDO";

const STATUS_OPERACIONAL_ATIVO = new Set(["ATIVO", "OPERANDO", "EM_ATIVIDADE"]);

export function normalizarSituacaoPolicial(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_");
}

export function policialTransferido(policialOuSituacao) {
  const situacao = typeof policialOuSituacao === "object"
    ? policialOuSituacao?.status
    : policialOuSituacao;
  return normalizarSituacaoPolicial(situacao) === STATUS_POLICIAL_TRANSFERIDO;
}

export function pertenceAoEfetivoAtual(policial) {
  return Boolean(policial?.id) && !policialTransferido(policial);
}

export function policialElegivelParaNovaOperacao(policial) {
  if (!policial?.id || policialTransferido(policial)) return false;
  const situacao = normalizarSituacaoPolicial(policial.status);
  return !situacao || STATUS_OPERACIONAL_ATIVO.has(situacao);
}

export function policialStatusAtivo(policial) {
  return Boolean(policial?.id)
    && !policialTransferido(policial)
    && normalizarSituacaoPolicial(policial.status) === "EM_ATIVIDADE";
}

export function policialAtivoOuSemSituacao(policial) {
  return Boolean(policial?.id)
    && !policialTransferido(policial)
    && (!normalizarSituacaoPolicial(policial.status)
      || normalizarSituacaoPolicial(policial.status) === "EM_ATIVIDADE");
}

export function filtrarEfetivoAtual(policiais) {
  return (policiais || []).filter(pertenceAoEfetivoAtual);
}

export function filtrarPoliciaisElegiveisParaNovaOperacao(policiais) {
  return (policiais || []).filter(policialElegivelParaNovaOperacao);
}

export function filtrarDisponibilidadesParaNovaOperacao(disponibilidades, policiaisElegiveis) {
  const idsElegiveis = new Set((policiaisElegiveis || []).map((policial) => policial.id));
  return (disponibilidades || []).filter((item) => !item.policial_id || idsElegiveis.has(item.policial_id));
}

export function aplicarFiltroPoliciaisAtivos(consulta) {
  return consulta
    .eq("status", STATUS_POLICIAL_EM_ATIVIDADE)
    .neq("status", STATUS_POLICIAL_TRANSFERIDO);
}
