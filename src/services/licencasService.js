const API = "/api/licencas";

async function request(options = {}, query = "") {
  const response = await fetch(`${API}${query ? `?${query}` : ""}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Não foi possível concluir a operação de licença médica.");
  return body;
}

function post(body) {
  return request({ method: "POST", body: JSON.stringify(body) });
}

export function listarRegistrosLicencas({ estado, policial_id, categoria, tipo_documental, situacao_temporal, periodo_inicio, periodo_fim, pendente, indicador } = {}) {
  const query = new URLSearchParams({ acao: "lista" });
  if (estado) query.set("estado", estado);
  if (policial_id) query.set("policial_id", policial_id);
  if (categoria) query.set("categoria", categoria);
  if (tipo_documental) query.set("tipo_documental", tipo_documental);
  if (situacao_temporal) query.set("situacao_temporal", situacao_temporal);
  if (periodo_inicio) query.set("periodo_inicio", periodo_inicio);
  if (periodo_fim) query.set("periodo_fim", periodo_fim);
  if (pendente) query.set("pendente", "sim");
  if (indicador) query.set("indicador", indicador);
  return request({}, query.toString());
}

export function obterIndicadoresLicencas() {
  return request({}, new URLSearchParams({ acao: "indicadores" }).toString());
}

export function obterRegistroLicenca(id) {
  return request({}, new URLSearchParams({ acao: "detalhe", id }).toString());
}

export function listarAfastamentosParaEscala() {
  return request({}, new URLSearchParams({ acao: "resumo_escala" }).toString());
}

export function obterUrlAnexoLicenca(id, { visualizar = false } = {}) {
  const query = new URLSearchParams({ acao: "anexo_download", id });
  if (visualizar) query.set("visualizar", "1");
  return request({}, query.toString());
}

export function criarRegistroLicenca(dados) {
  return post({ acao: "criar", ...dados });
}

export function confirmarEntregaFisica(registro_id) {
  return post({ acao: "receber", registro_id });
}

export function excluirRegistroLicenca(registro_id, justificativa) {
  return post({ acao: "excluir", registro_id, justificativa, confirmacao_explicita: true });
}

export function concluirAcompanhamentoLicenca(registro_id, observacao_administrativa = "") {
  return post({ acao: "concluir_acompanhamento", registro_id, observacao_administrativa });
}

export function reabrirAcompanhamentoLicenca(registro_id, justificativa) {
  return post({ acao: "reabrir_acompanhamento", registro_id, justificativa });
}

export function registrarPeriodoLicenca(registro_id, data_inicio, data_fim, origem = "PRORROGACAO") {
  return post({ acao: "periodo", registro_id, data_inicio, data_fim, origem });
}

export function agendarPericiaLicenca(registro_id, { data_hora, local, observacoes, substitui_pericia_id } = {}) {
  return post({ acao: "pericia_agendar", registro_id, data_hora, local, observacoes, substitui_pericia_id });
}

export function registrarEventoPericia(registro_id, pericia_id, estado, { motivo_informado = "", observacoes_administrativas = "" } = {}) {
  return post({ acao: "pericia_evento", registro_id, pericia_id, estado, motivo_informado, observacoes_administrativas });
}

export function editarRegistroLicenca(registro_id, campos) {
  return post({ acao: "editar_registro", registro_id, ...campos });
}

async function enviarAnexoReservado(reserva, registro_id, arquivo, tipo_anexo) {
  const envio = await fetch(reserva.signed_url, {
    method: "PUT",
    headers: {
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
      "Content-Type": arquivo.type,
      "x-upsert": "false",
      "cache-control": "3600",
    },
    body: arquivo,
  });
  if (!envio.ok) throw new Error("Não foi possível enviar o anexo reservado.");
  return post({ acao: "anexo_validar_upload", registro_id, anexo_id: reserva.anexo_id, tipo_anexo });
}

export async function reservarAnexoLicenca(registro_id, arquivo) {
  const reserva = await post({ acao: "anexo_reservar", registro_id, nome_original: arquivo.name, mime_type: arquivo.type, tamanho_bytes: arquivo.size });
  return enviarAnexoReservado(reserva, registro_id, arquivo, "DOCUMENTO_REGISTRO");
}

export async function reservarLaudoPericiaLicenca(registro_id, pericia_id, arquivo) {
  const reserva = await post({ acao: "laudo_reservar", registro_id, pericia_id, nome_original: arquivo.name, mime_type: arquivo.type, tamanho_bytes: arquivo.size });
  return enviarAnexoReservado(reserva, registro_id, arquivo, "LAUDO_PERICIA");
}
