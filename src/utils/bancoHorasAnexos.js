export const LIMITE_ANEXO_BANCO_HORAS = 5 * 1024 * 1024;

export function permiteAnexoComprobatorioBancoHoras(tipo) {
  return tipo === "inclusao_horas" || tipo === "folga";
}

const EXTENSOES_POR_MIME = {
  "application/pdf": ["pdf"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
};

export function nomeSeguroAnexoBancoHoras(valor) {
  return String(valor || "")
    .replaceAll("/", "_")
    .replaceAll("\\", "_")
    .replace(/\p{Cc}/gu, "")
    .trim()
    .slice(0, 255);
}

export function validarMetadadosAnexoBancoHoras({ nome, mime, tamanho }) {
  const nomeSeguro = nomeSeguroAnexoBancoHoras(nome);
  const extensao = nomeSeguro.split(".").pop()?.toLowerCase();
  const bytes = Number(tamanho);
  if (!nomeSeguro || nomeSeguro === extensao || nomeSeguro.length > 255) return "Informe um nome de arquivo válido.";
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > LIMITE_ANEXO_BANCO_HORAS) return "O documento deve ter até 5 MiB.";
  if (!EXTENSOES_POR_MIME[mime]) return "Envie um arquivo PDF, JPEG ou PNG.";
  if (!EXTENSOES_POR_MIME[mime].includes(extensao)) return "A extensão do arquivo não corresponde ao formato informado.";
  return null;
}

export function assinaturaAnexoBancoHorasValida(mime, assinatura) {
  const bytes = assinatura || [];
  if (mime === "application/pdf") return String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-";
  if (mime === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte);
  return false;
}

export async function sha256ArquivoBancoHoras(arquivo) {
  if (!arquivo || typeof arquivo.arrayBuffer !== "function" || !globalThis.crypto?.subtle) {
    throw new Error("Não foi possível verificar o arquivo neste navegador.");
  }
  const digest = await globalThis.crypto.subtle.digest("SHA-256", await arquivo.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function podeAcessarAnexoBancoHoras(usuario, solicitacao) {
  if (!usuario?.id || !solicitacao?.policial_id) return false;
  if (usuario.id === solicitacao.policial_id) return true;
  return usuario.modo_acesso === "administrativo"
    && ["master", "p1", "oficial"].includes(String(usuario.role || usuario.perfil_base || "").toLowerCase());
}
