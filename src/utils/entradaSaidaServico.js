export function textoBuscaEfetivo(valor) {
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .trim();
}

export function policialCorrespondeBusca(policial, busca) {
  const termo = textoBuscaEfetivo(busca);
  if (!termo) return false;
  return [policial?.nome_guerra, policial?.matricula, policial?.numeral]
    .some((valor) => textoBuscaEfetivo(valor).includes(termo));
}

export function temIntegrantesDuplicados(ids) {
  return !Array.isArray(ids) || new Set(ids).size !== ids.length;
}

export function quilometragemPercorrida(inicial, final) {
  const kmInicial = Number(inicial);
  const kmFinal = Number(final);
  if (!Number.isFinite(kmInicial) || !Number.isFinite(kmFinal) || kmFinal < kmInicial) return null;
  return Number((kmFinal - kmInicial).toFixed(1));
}

export function calcularDuracaoServico(inicio, fim) {
  const inicioMs = new Date(inicio).getTime();
  const fimMs = new Date(fim).getTime();
  if (!Number.isFinite(inicioMs) || !Number.isFinite(fimMs) || fimMs < inicioMs) return "Não disponível";
  const minutos = Math.floor((fimMs - inicioMs) / 60_000);
  const dias = Math.floor(minutos / 1440);
  const horas = Math.floor((minutos % 1440) / 60);
  const resto = minutos % 60;
  return [dias ? `${dias} d` : "", horas ? `${horas} h` : "", `${resto} min`].filter(Boolean).join(" ");
}

export function filtrarHistoricoServico(registros, filtros = {}) {
  const policial = textoBuscaEfetivo(filtros.policial);
  return (registros || []).filter((item) => {
    const data = String(item.data_hora_inicio || "").slice(0, 10);
    const pessoas = [item.responsavel, item.motorista, ...(item.integrantes || [])];
    return (!filtros.de || data >= filtros.de)
      && (!filtros.ate || data <= filtros.ate)
      && (!filtros.viatura || item.viatura_id === filtros.viatura)
      && (!filtros.macroarea || item.macroarea_id === filtros.macroarea)
      && (!policial || pessoas.some((pessoa) => [pessoa?.nome_guerra, pessoa?.matricula, pessoa?.numeral]
        .some((valor) => textoBuscaEfetivo(valor).includes(policial))));
  });
}
