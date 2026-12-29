const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;
export const LIMITE_ARQUIVO_LICENCA = 5 * 1024 * 1024;
export const MAX_ANEXOS_LICENCA = 3;

export const SITUACOES_TEMPORAIS_AFASTAMENTO = Object.freeze({
  aindaNaoIniciado: "AINDA_NAO_INICIADO",
  emAndamento: "EM_ANDAMENTO",
  periodoEncerrado: "PERIODO_ENCERRADO",
  semAfastamento: "SEM_AFASTAMENTO_INTEGRAL",
  indefinida: "INDEFINIDA",
});

export function dataAtualAmericaFortaleza(agora = new Date()) {
  const instante = agora instanceof Date ? agora : new Date(agora);
  if (Number.isNaN(instante.getTime())) throw new TypeError("Data atual inválida.");
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(instante);
  const porTipo = Object.fromEntries(partes.map(({ type, value }) => [type, value]));
  return `${porTipo.year}-${porTipo.month}-${porTipo.day}`;
}

export function situacaoTemporalAfastamento(registro, hoje = dataAtualAmericaFortaleza()) {
  if (registro?.tipo_documental === "DECLARACAO_COMPARECIMENTO") {
    return SITUACOES_TEMPORAIS_AFASTAMENTO.semAfastamento;
  }
  const dataFimEfetiva = registro?.data_fim_efetiva || registro?.data_fim;
  if (!dataUtc(registro?.data_inicio) || !dataUtc(dataFimEfetiva) || !dataUtc(hoje)) {
    return SITUACOES_TEMPORAIS_AFASTAMENTO.indefinida;
  }
  if (hoje < registro.data_inicio) return SITUACOES_TEMPORAIS_AFASTAMENTO.aindaNaoIniciado;
  if (hoje <= dataFimEfetiva) return SITUACOES_TEMPORAIS_AFASTAMENTO.emAndamento;
  return SITUACOES_TEMPORAIS_AFASTAMENTO.periodoEncerrado;
}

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

export function normalizarCrmUf(crmUf) {
  if (typeof crmUf !== "string" || !/^[A-Za-z0-9]{1,12}\s*\/\s*[A-Za-z]{2}$/.test(crmUf.trim())) {
    throw new TypeError("Informe CRM/UF em formato válido.");
  }
  return crmUf.trim().toUpperCase().replace(/\s*\/\s*/, "/");
}

export function validarDocumentoMedico({ emissao, inicio, dias, cid, medicoNome, crmUf } = {}) {
  const calculado = calcularAfastamento(inicio, dias);
  if (!dataUtc(emissao)) throw new TypeError("Data de emissão inválida.");
  if (typeof medicoNome !== "string" || !medicoNome.trim() || medicoNome.trim().length > 180) {
    throw new TypeError("Informe o nome do médico com até 180 caracteres.");
  }
  const crm = normalizarCrmUf(crmUf);
  if (cid != null && (typeof cid !== "string" || cid.trim().length > 32)) {
    throw new TypeError("CID inválido.");
  }
  return { data_emissao: emissao, ...calculado, medico_nome: medicoNome.trim(), crm_uf: crm, cid: cid?.trim() || null };
}

export function validarComparecimento({ data, chegada = "", saida = "", estabelecimento = "", profissional = "", registroProfissional = "", observacao = "" } = {}) {
  if (!dataUtc(data)) throw new TypeError("Informe uma data de comparecimento válida.");
  const texto = (valor) => {
    if (valor == null) return "";
    if (typeof valor !== "string") throw new TypeError("Os dados administrativos devem ser texto.");
    return valor.trim();
  };
  const local = texto(estabelecimento);
  const nomeProfissional = texto(profissional);
  const registro = texto(registroProfissional);
  const nota = texto(observacao);
  const normalizarHora = (valor) => {
    if (!valor) return null;
    if (typeof valor !== "string") throw new TypeError("Informe horários válidos.");
    const partes = valor.match(/^((?:[01]\d|2[0-3])):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,6}))?)?$/);
    if (!partes) throw new TypeError("Informe horários válidos.");
    const [, hora, minuto, segundo = "00", fracao = ""] = partes;
    const fracaoSignificativa = fracao.replace(/0+$/, "");
    if (segundo === "00" && !fracaoSignificativa) return `${hora}:${minuto}`;
    return `${hora}:${minuto}:${segundo}${fracaoSignificativa ? `.${fracaoSignificativa}` : ""}`;
  };
  const chegadaNormalizada = normalizarHora(chegada);
  const saidaNormalizada = normalizarHora(saida);
  if (!chegadaNormalizada && !saidaNormalizada) throw new TypeError("Informe o horário de chegada, de saída ou ambos.");
  const microssegundos = (valor) => {
    if (!valor) return null;
    const [horario, fracao = ""] = valor.split(".");
    const [hora, minuto, segundo = "00"] = horario.split(":").map(Number);
    return ((hora * 60 + minuto) * 60 + segundo) * 1_000_000 + Number((fracao + "000000").slice(0, 6));
  };
  if (chegadaNormalizada && saidaNormalizada && microssegundos(saidaNormalizada) <= microssegundos(chegadaNormalizada)) {
    throw new TypeError("O horário de saída deve ser posterior ao horário de chegada.");
  }
  if (local.length > 180 || nomeProfissional.length > 180 || registro.length > 24 || nota.length > 1000) {
    throw new TypeError("Os dados administrativos excedem o limite permitido.");
  }
  if (contemMarcadorClinicoExplicito(nota)) throw new TypeError("Não registre CID ou diagnóstico na observação administrativa.");
  return {
    data_comparecimento: data,
    horario_chegada: chegadaNormalizada,
    horario_saida: saidaNormalizada,
    estabelecimento: local || null,
    profissional: nomeProfissional || null,
    registro_profissional: registro || null,
    observacao_administrativa: nota || null,
  };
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
    if (admin) return ["listar_admin", "ler_admin", "criar_presencial", "receber", "pericia", "periodo", "editar_registro", "anexar", "anexar_laudo", "validar_anexo_proprio", "anexo_download", "excluir", "concluir_acompanhamento", "reabrir_acompanhamento"].includes(operacao);
    return usuario.modo_acesso === "policial" && registro?.policial_id === usuario.id
      && ["listar_proprios", "ler_proprio", "criar_digital", "anexar", "anexar_laudo", "validar_anexo_proprio", "anexo_download"].includes(operacao);
  }
  if (usuario.modo_acesso === "policial") {
    if (!new Set(["policial", "p1"]).has(roleBase)) return false;
    if (operacao === "criar_digital") return true;
    return registro?.policial_id === usuario.id && ["listar_proprios", "ler_proprio", "anexar", "anexar_laudo", "validar_anexo_proprio", "anexo_download"].includes(operacao);
  }
  if (!admin) return false;
  if (role === "p1") return ["listar_admin", "ler_admin", "criar_presencial", "receber", "pericia", "periodo", "editar_registro", "anexar", "anexar_laudo", "validar_anexo_proprio", "anexo_download", "concluir_acompanhamento", "reabrir_acompanhamento"].includes(operacao);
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
