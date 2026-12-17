const CAMPOS_FILTRO_LISTA = Object.freeze([
  "indicador",
  "policial_id",
  "categoria",
  "tipo_documental",
  "estado",
  "situacao_temporal",
  "periodo_inicio",
  "periodo_fim",
]);

const ABAS = new Set(["todos", "pendentes", "acompanhamento", "concluidos"]);

export function obterAbaLicencas(params) {
  const aba = params.get("aba");
  if (ABAS.has(aba)) return aba;
  if (params.get("pendente") === "sim") return "pendentes";
  return "todos";
}

export function obterFiltrosLicencas(params) {
  const tipoDocumental = params.get("tipo_documental") || "";
  return {
    busca: "",
    policial_id: params.get("policial_id") || "",
    categoria: tipoDocumental === "DECLARACAO_COMPARECIMENTO" ? "" : params.get("categoria") || "",
    tipo_documental: tipoDocumental,
    estado: params.get("estado") || "",
    situacao_temporal: tipoDocumental === "DECLARACAO_COMPARECIMENTO" ? "" : params.get("situacao_temporal") || "",
    periodo_inicio: params.get("periodo_inicio") || "",
    periodo_fim: params.get("periodo_fim") || "",
  };
}

export function obterFiltrosAplicadosLicencas(params) {
  const filtros = Object.fromEntries(CAMPOS_FILTRO_LISTA.map((campo) => [campo, params.get(campo) || ""]));
  if (filtros.tipo_documental === "DECLARACAO_COMPARECIMENTO") {
    filtros.categoria = "";
    filtros.situacao_temporal = "";
  }
  return filtros;
}

export function criarQueryFiltrosLicencas(filtros, aba) {
  const query = new URLSearchParams();
  for (const campo of CAMPOS_FILTRO_LISTA) {
    if (filtros[campo]) query.set(campo, filtros[campo]);
  }
  if (aba !== "todos") query.set("aba", aba);
  if (aba === "pendentes") query.set("pendente", "sim");
  return query;
}

export function contarFiltrosAtivosLicencas(filtros, aba) {
  const filtrosPreenchidos = CAMPOS_FILTRO_LISTA.filter((campo) => Boolean(filtros[campo])).length;
  const abaNaoRepresentada = aba === "pendentes"
    ? 1
    : aba === "todos" || filtros.estado ? 0 : 1;
  return filtrosPreenchidos + abaNaoRepresentada;
}
