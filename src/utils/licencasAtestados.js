const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;
export const LIMITE_ARQUIVO_LICENCA = 5 * 1024 * 1024;
export const MAX_ANEXOS_LICENCA = 3;

// Recusa marcadores clínicos explícitos em texto administrativo. Não substitui
// revisão humana nem detecta, de forma confiável, diagnósticos descritos sem
// esses termos.
export function contemMarcadorClinicoExplicito(valor) {
  return typeof valor === "string" && /\b(?:CID(?:[ -]?10)?|diagn[oó]stic[oa]s?)\b/iu.test(valor);
}

function dataUtc(valor) {
  if (typeof valor !== "string" || !DATA_ISO.test(valor)) return null;
  const data = new Date(`${valor}T00:00:00.000Z`);
  return Number.isNaN(data.getTime()) || data.toISOString().slice(0, 10) !== valor ? null : data;
}

function somarDias(data, dias) {
  const resultado = new Date(data);
  resultado.setUTCDate(resultado.getUTCDate() + dias);
  return resultado.toISOString().slice(0, 10);
}

export function calcularAfastamento(dataInicio, diasPrescritos) {
  const inicio = dataUtc(dataInicio);
  const dias = Number(diasPrescritos);
  if (!inicio || !Number.isInteger(dias) || dias < 1 || dias > 365) {
    throw new TypeError("Informe uma data válida e de 1 a 365 dias corridos.");
  }
  const dataFim = somarDias(inicio, dias - 1);
  return {
    data_inicio: dataInicio,
    dias_prescritos: dias,
    data_fim: dataFim,
    retorno_previsto: somarDias(dataUtc(dataFim), 1),
    categoria: dias <= 3 ? "ATESTADO" : "LTS",
  };
}

export function validarDocumentoMedico({ emissao, inicio, dias, cid, medicoNome, crmUf } = {}) {
  const calculado = calcularAfastamento(inicio, dias);
  if (!dataUtc(emissao)) throw new TypeError("Data de emissão inválida.");
  if (typeof medicoNome !== "string" || !medicoNome.trim() || medicoNome.trim().length > 180) {
    throw new TypeError("Informe o nome do médico com até 180 caracteres.");
  }
  if (typeof crmUf !== "string" || !/^[0-9]{1,12}\s*\/\s*[A-Za-z]{2}$/.test(crmUf.trim())) {
    throw new TypeError("Informe CRM/UF em formato válido.");
  }
  if (cid != null && (typeof cid !== "string" || cid.trim().length > 32)) {
    throw new TypeError("CID inválido.");
  }
  return { data_emissao: emissao, ...calculado, medico_nome: medicoNome.trim(), crm_uf: crmUf.trim().toUpperCase(), cid: cid?.trim() || null };
}

const MIME_EXTENSOES = Object.freeze({
  "application/pdf": ["pdf"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
});

export function validarAnexoMedico({ nome, mime, tamanho, assinatura } = {}) {
  const extensao = String(nome || "").split(".").pop()?.toLowerCase();
  if (!MIME_EXTENSOES[mime]?.includes(extensao)) throw new TypeError("Tipo ou extensão de arquivo não permitido.");
  if (!Number.isInteger(tamanho) || tamanho < 1 || tamanho > LIMITE_ARQUIVO_LICENCA) {
    throw new TypeError("O arquivo deve ter até 5 MB.");
  }
  const bytes = assinatura instanceof Uint8Array ? assinatura : new Uint8Array(assinatura || []);
  const assinaturaValida = mime === "application/pdf"
    ? new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-"
    : mime === "image/jpeg"
      ? bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte);
  if (!assinaturaValida) throw new TypeError("A assinatura do arquivo não corresponde ao formato declarado.");
  return { extensao, mime, tamanho };
}

export function permissaoLicenca(usuario, operacao, registro) {
  const role = String(usuario?.role || "").trim().toLowerCase();
  const roleBase = String(usuario?.perfil_base || role).trim().toLowerCase();
  const admin = usuario?.modo_acesso === "administrativo";
  if (!usuario?.id) return false;
  if (roleBase === "p1_escalante_servico_ordinario") return operacao === "resumo_escala" && admin;
  const master = usuario?.is_master === true || role === "master" || roleBase === "master";
  if (master) {
    if (admin) return ["listar_admin", "ler_admin", "criar_presencial", "receber", "pericia", "periodo", "anexar", "validar_anexo_proprio", "anexo_download"].includes(operacao);
    return usuario.modo_acesso === "policial" && registro?.policial_id === usuario.id
      && ["listar_proprios", "ler_proprio", "criar_digital", "anexar", "validar_anexo_proprio", "anexo_download"].includes(operacao);
  }
  if (usuario.modo_acesso === "policial") {
    if (!new Set(["policial", "p1"]).has(roleBase)) return false;
    if (operacao === "criar_digital") return true;
    return registro?.policial_id === usuario.id && ["listar_proprios", "ler_proprio", "anexar", "validar_anexo_proprio", "anexo_download"].includes(operacao);
  }
  if (!admin) return false;
  if (role === "p1") return ["listar_admin", "ler_admin", "criar_presencial", "receber", "pericia", "periodo", "anexar", "validar_anexo_proprio", "anexo_download"].includes(operacao);
  if (role === "oficial") return ["listar_admin", "ler_admin", "resumo_escala", "anexo_download"].includes(operacao);
  if (role === "p1_escalante_servico_ordinario") return ["resumo_escala"].includes(operacao);
  return false;
}

export function podeAcessarModuloLicencas(usuario) {
  if (!usuario?.id) return false;
  const role = String(usuario.role || "").trim().toLowerCase();
  const roleBase = String(usuario.perfil_base || role).trim().toLowerCase();
  const master = usuario.is_master === true || role === "master" || roleBase === "master";
  if (roleBase === "p1_escalante_servico_ordinario" || role === "p1_escalante_servico_ordinario") {
    return usuario.modo_acesso === "administrativo";
  }
  if (usuario.modo_acesso === "administrativo") {
    return master || ["p1", "oficial"].includes(role) || roleBase === "p1";
  }
  if (usuario.modo_acesso === "policial") {
    return master || ["policial", "p1"].includes(role) || ["policial", "p1"].includes(roleBase);
  }
  return false;
}
