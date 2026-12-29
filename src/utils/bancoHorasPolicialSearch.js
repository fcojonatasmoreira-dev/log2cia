import { filtrarPoliciaisPorBusca, normalizarTextoPolicial } from "./hierarquiaPolicial.js";

export function normalizarBuscaPolicial(valor) {
  return normalizarTextoPolicial(valor);
}

export function filtrarPoliciaisBancoHoras(policiais, termo) {
  if (!normalizarBuscaPolicial(termo)) return [];
  return filtrarPoliciaisPorBusca(policiais, { busca: termo });
}
