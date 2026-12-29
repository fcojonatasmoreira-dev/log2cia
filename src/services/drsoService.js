import { solicitarRevalidacaoSessao } from "./sessionService.js";

const API = "/api/drso";
async function request(options = {}, mes, acao) {
  const params = new URLSearchParams();
  if (mes) params.set("mes", mes);
  if (acao) params.set("acao", acao);
  const query = params.toString();
  const url = query ? `${API}?${query}` : API;
  const response = await fetch(url, { credentials: "include", headers: { "Content-Type": "application/json", ...(options.headers || {}) }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) solicitarRevalidacaoSessao();
    const error = new Error(data.error || "Não foi possível concluir a operação DRSO.");
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}
export const listarDrso = (mes) => request({}, mes);
export const acaoDrso = (body) => request({ method: "POST", body: JSON.stringify(body) });
export const consultarUltimoDrso = () => request({}, undefined, "ultimo_drso");
