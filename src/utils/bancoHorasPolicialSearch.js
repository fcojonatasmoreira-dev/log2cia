export function normalizarBuscaPolicial(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .trim();
}

export function filtrarPoliciaisBancoHoras(policiais, termo) {
  const consulta = normalizarBuscaPolicial(termo);
  if (!consulta) return [];

  return (policiais || []).filter((policial) => [
    policial.nome_guerra,
    policial.matricula,
    policial.numeral,
  ].some((campo) => normalizarBuscaPolicial(campo).includes(consulta)));
}
