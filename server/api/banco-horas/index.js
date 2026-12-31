import {
  respostaErro,
  supabaseAdmin,
  usuarioAutenticado,
  normalizarRole,
} from "../_server.js";
import { permissoesPermuta } from "../permutas/rules.js";
import { createHash, randomUUID } from "node:crypto";
import {
  LIMITE_ANEXO_BANCO_HORAS,
  assinaturaAnexoBancoHorasValida,
  nomeSeguroAnexoBancoHoras,
  podeAcessarAnexoBancoHoras,
  permiteAnexoComprobatorioBancoHoras,
  validarMetadadosAnexoBancoHoras,
} from "../../../src/utils/bancoHorasAnexos.js";
import { enriquecerUnidadesFolgaComConcessoes } from "../_bancoHorasFolgas.js";
import { validarCargaHorariaDispensa } from "../../../src/utils/bancoHorasDispensa.js";

const PERFIS_GESTAO = ["master", "p1", "oficial"];
const TIPOS_SOLICITACAO = ["inclusao_horas", "dispensa", "folga"];
const UUID_VALIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const BUCKET_ANEXOS = "banco-horas-comprovantes";
const CAMPOS_ANEXO = "id,solicitacao_id,nome_arquivo,mime_type,tamanho_bytes,estado,criado_em";
const CAMPOS_ANEXO_RESERVA = `${CAMPOS_ANEXO},objeto_path`;

function texto(valor) {
  return typeof valor === "string" ? valor.trim() : "";
}

function origemFolgaExibicao(valor) {
  const origem = texto(valor);
  return !origem || origem === "Saldo anterior — origem não identificada" ? "Origem não registrada" : origem;
}

function numeroPositivo(valor) {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function buscarTodasPaginas(consultaPagina) {
  const resultados = [];
  for (let inicio = 0; ; inicio += 1000) {
    const { data, error } = await consultaPagina(inicio, inicio + 999);
    if (error) throw error;
    const pagina = data || [];
    resultados.push(...pagina);
    if (pagina.length < 1000) return resultados;
  }
}

function dataValida(valor) {
  if (!DATA_ISO.test(valor || "")) return false;
  const [ano, mes, dia] = valor.split("-").map(Number);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  return data.getUTCFullYear() === ano && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;
}

function hashConteudoSolicitacaoBancoHoras(solicitacao, anexo) {
  return createHash("sha256").update(JSON.stringify({ ...solicitacao, anexo_comprobatorio: anexo || null })).digest("hex");
}

async function buscarSolicitacaoIdempotente(db, policialId, chave) {
  const { data, error } = await db.from("banco_horas_solicitacoes")
    .select("*").eq("policial_id", policialId).eq("chave_idempotencia", chave).maybeSingle();
  if (error) {
    if (error.code === "42703" || error.code === "PGRST204" || /chave_idempotencia|hash_idempotencia/i.test(error.message || "")) {
      const indisponivel = new Error("A proteção contra solicitações repetidas ainda não foi instalada.");
      indisponivel.status = 503;
      throw indisponivel;
    }
    throw error;
  }
  return data;
}

function respostaSolicitacaoRepetida(res, existente, hash) {
  if (!existente) return null;
  if (existente.hash_idempotencia !== hash) return respostaErro(res, 409, "A chave de envio já foi usada com dados diferentes. Gere uma nova solicitação.");
  const solicitacao = { ...existente };
  delete solicitacao.chave_idempotencia;
  delete solicitacao.hash_idempotencia;
  return res.status(200).json({ solicitacao, repetida: true });
}

function rpcLinha(data) {
  return Array.isArray(data) ? data[0] || null : data || null;
}

function respostaPrivada(res, status, body) {
  res.setHeader?.("Cache-Control", "private, no-store, max-age=0");
  res.setHeader?.("X-Content-Type-Options", "nosniff");
  res.setHeader?.("Referrer-Policy", "no-referrer");
  return res.status(status).json(body);
}

function validarUuid(valor) {
  return typeof valor === "string" && UUID_VALIDO.test(valor);
}

function tabelaAnexoAusente(error) {
  return ["42P01", "42703", "PGRST204", "PGRST205"].includes(error?.code)
    || /banco_horas_solicitacao_anexos.*(does not exist|not find|could not find)|(?:sha256|upload_token_expira_em).*does not exist/i.test(error?.message || "");
}

function anexoPublico(anexo) {
  if (!anexo) return null;
  return {
    id: anexo.id,
    solicitacao_id: anexo.solicitacao_id,
    nome_arquivo: anexo.nome_arquivo,
    mime_type: anexo.mime_type,
    tamanho_bytes: anexo.tamanho_bytes,
    estado: anexo.estado,
    criado_em: anexo.criado_em,
  };
}

async function buscarSolicitacaoAnexo(db, solicitacaoId) {
  const { data, error } = await db.from("banco_horas_solicitacoes")
    .select("id,policial_id,tipo,status,anexo_submissao_pendente,anexo_submissao_sha256")
    .eq("id", solicitacaoId)
    .maybeSingle();
  if (error) {
    const indisponivel = new Error(error.code === "42703" || error.code === "PGRST204"
      ? "A sincronização segura dos comprovantes ainda não está instalada."
      : "Não foi possível verificar a solicitação do anexo.");
    if (error.code === "42703" || error.code === "PGRST204") indisponivel.status = 503;
    throw indisponivel;
  }
  return data;
}

async function carregarAnexo(db, anexoId, solicitacaoId = null) {
  let consulta = db.from("banco_horas_solicitacao_anexos")
    .select("id,solicitacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,upload_token_expira_em,estado,criado_em")
    .eq("id", anexoId);
  if (solicitacaoId) consulta = consulta.eq("solicitacao_id", solicitacaoId);
  const { data, error } = await consulta.maybeSingle();
  if (error) {
    const indisponivel = new Error(tabelaAnexoAusente(error)
      ? "A estrutura de anexos do Banco de Horas ainda não foi instalada."
      : "Não foi possível consultar os dados do anexo.");
    if (tabelaAnexoAusente(error)) indisponivel.status = 503;
    throw indisponivel;
  }
  return data;
}

function eSolicitanteNoModoPolicial(usuario, solicitacao) {
  return usuario.modo_acesso === "policial" && usuario.id === solicitacao?.policial_id;
}

async function removerObjetoAnexoSeExistir(db, objetoPath) {
  const storage = db.storage.from(BUCKET_ANEXOS);
  const { data: arquivo, error: erroLeitura } = await storage.download(objetoPath);
  if (erroLeitura) {
    const inexistente = erroLeitura.status === 404 || erroLeitura.statusCode === "404"
      || erroLeitura.code === "404" || /not found|does not exist/i.test(erroLeitura.message || "");
    return inexistente;
  }
  if (!arquivo) return true;
  const { error } = await storage.remove([objetoPath]);
  return !error;
}

async function rejeitarAnexoPendente(db, anexo) {
  const { data: rejeitado, error } = await db.from("banco_horas_solicitacao_anexos")
    .update({ estado: "REJEITADO", atualizado_em: new Date().toISOString() })
    .eq("id", anexo.id).eq("estado", "PENDENTE_UPLOAD")
    .select("id").maybeSingle();
  if (error) return false;
  if (rejeitado) return true;

  const atual = await carregarAnexo(db, anexo.id, anexo.solicitacao_id);
  return atual?.estado === "REJEITADO";
}

function expiracaoTokenUpload(signed) {
  const token = signed?.token || new URL(signed?.signedUrl || "").searchParams.get("token");
  const partePayload = token?.split(".")[1];
  if (!partePayload) return null;
  try {
    const payload = JSON.parse(Buffer.from(partePayload, "base64url").toString("utf8"));
    return Number.isInteger(payload.exp) && payload.exp > Math.floor(Date.now() / 1000)
      ? new Date(payload.exp * 1000).toISOString()
      : null;
  } catch {
    return null;
  }
}

function disposicaoAnexo(nomeArquivo, visualizar) {
  const nome = nomeSeguroAnexoBancoHoras(nomeArquivo) || "documento";
  const nomeFallback = nome.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const nomeCodificado = encodeURIComponent(nome).replace(/[!'()*]/g, (caractere) => `%${caractere.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${visualizar ? "inline" : "attachment"}; filename="${nomeFallback}"; filename*=UTF-8''${nomeCodificado}`;
}

async function emitirArquivoAnexo(req, res, db, usuario) {
  const anexoId = texto(req.query?.id);
  if (!validarUuid(anexoId)) return respostaPrivada(res, 400, { error: "Identificador do documento inválido." });
  const anexo = await carregarAnexo(db, anexoId);
  if (!anexo || anexo.estado !== "DISPONIVEL") return respostaPrivada(res, 404, { error: "Documento não encontrado." });
  const solicitacao = await buscarSolicitacaoAnexo(db, anexo.solicitacao_id);
  if (!permiteAnexoComprobatorioBancoHoras(solicitacao?.tipo)
    || solicitacao?.anexo_submissao_pendente !== false
    || !podeAcessarAnexoBancoHoras({ ...usuario, role: normalizarRole(usuario) }, solicitacao)) {
    return respostaPrivada(res, 404, { error: "Documento não encontrado." });
  }
  const visualizar = req.query?.visualizar === "1";
  if (visualizar && !["application/pdf", "image/jpeg", "image/png"].includes(anexo.mime_type)) {
    return respostaPrivada(res, 415, { error: "Este formato não pode ser visualizado no navegador." });
  }
  if (validarMetadadosAnexoBancoHoras({ nome: anexo.nome_arquivo, mime: anexo.mime_type, tamanho: Number(anexo.tamanho_bytes) })) {
    return respostaPrivada(res, 422, { error: "Os metadados do documento são inválidos." });
  }
  const { data: arquivo, error } = await db.storage.from(BUCKET_ANEXOS).download(anexo.objeto_path);
  if (error || !arquivo) return respostaPrivada(res, 404, { error: "Documento não encontrado." });
  const buffer = Buffer.from(await arquivo.arrayBuffer());
  if (buffer.length !== Number(anexo.tamanho_bytes)
    || validarMetadadosAnexoBancoHoras({ nome: anexo.nome_arquivo, mime: anexo.mime_type, tamanho: buffer.length })
    || !assinaturaAnexoBancoHorasValida(anexo.mime_type, buffer.subarray(0, 16))
    || createHash("sha256").update(buffer).digest("hex") !== anexo.sha256) {
    return respostaPrivada(res, 422, { error: "O documento está indisponível ou não corresponde ao formato registrado." });
  }

  res.setHeader?.("Cache-Control", "private, no-store, max-age=0");
  res.setHeader?.("X-Content-Type-Options", "nosniff");
  res.setHeader?.("Content-Type", anexo.mime_type);
  if (visualizar) res.setHeader?.("Content-Security-Policy", "sandbox; default-src 'none'");
  res.setHeader?.("Content-Disposition", disposicaoAnexo(anexo.nome_arquivo, visualizar));
  res.setHeader?.("Content-Length", String(buffer.length));
  res.status(200);
  return res.end(buffer);
}

async function validarUploadAnexo(req, res, db, usuario) {
  const { anexo_id: anexoId, solicitacao_id: solicitacaoId } = req.body || {};
  if (!validarUuid(anexoId) || !validarUuid(solicitacaoId)) return respostaPrivada(res, 400, { error: "Identificadores do documento inválidos." });
  const anexo = await carregarAnexo(db, anexoId, solicitacaoId);
  const solicitacao = anexo ? await buscarSolicitacaoAnexo(db, solicitacaoId) : null;
  if (!anexo || !solicitacao || !eSolicitanteNoModoPolicial(usuario, solicitacao)) return respostaPrivada(res, 404, { error: "Documento não encontrado." });
  if (anexo.estado === "DISPONIVEL" && solicitacao.anexo_submissao_pendente === false) {
    return respostaPrivada(res, 200, { anexo: anexoPublico(anexo) });
  }
  if (!['PENDENTE_UPLOAD', 'DISPONIVEL'].includes(anexo.estado)) return respostaPrivada(res, 409, { error: "Este documento não pode ser validado." });
  if (!permiteAnexoComprobatorioBancoHoras(solicitacao.tipo) || solicitacao.status !== "pendente") {
    return respostaPrivada(res, 409, { error: "A solicitação não permite concluir o envio deste documento." });
  }
  if (validarMetadadosAnexoBancoHoras({ nome: anexo.nome_arquivo, mime: anexo.mime_type, tamanho: Number(anexo.tamanho_bytes) })) {
    if (!await rejeitarAnexoPendente(db, anexo)) return respostaPrivada(res, 503, { error: "Não foi possível isolar o documento com metadados inválidos." });
    return respostaPrivada(res, 422, { error: "Os metadados do documento são inválidos." });
  }

  const { data: arquivo, error: erroArquivo } = await db.storage.from(BUCKET_ANEXOS).download(anexo.objeto_path);
  if (erroArquivo || !arquivo) return respostaPrivada(res, 422, { error: "O arquivo ainda não foi recebido. Tente enviar novamente." });
  const buffer = Buffer.from(await arquivo.arrayBuffer());
  const metadadosInvalidos = validarMetadadosAnexoBancoHoras({ nome: anexo.nome_arquivo, mime: anexo.mime_type, tamanho: buffer.length });
  const assinaturaValida = assinaturaAnexoBancoHorasValida(anexo.mime_type, buffer.subarray(0, 16));
  const hashValido = createHash("sha256").update(buffer).digest("hex") === anexo.sha256;
  if (metadadosInvalidos || buffer.length !== anexo.tamanho_bytes || !assinaturaValida || !hashValido) {
    if (!await rejeitarAnexoPendente(db, anexo)) return respostaPrivada(res, 503, { error: "Não foi possível isolar o documento inválido. Tente novamente." });
    return respostaPrivada(res, 422, { error: "O conteúdo do arquivo não corresponde ao formato selecionado." });
  }

  const solicitacaoAtual = await buscarSolicitacaoAnexo(db, solicitacaoId);
  if (!permiteAnexoComprobatorioBancoHoras(solicitacaoAtual?.tipo) || solicitacaoAtual.status !== "pendente") {
    if (!await rejeitarAnexoPendente(db, anexo)) return respostaPrivada(res, 503, { error: "Não foi possível remover o envio incompleto." });
    return respostaPrivada(res, 409, { error: "A solicitação não permite concluir o envio deste documento." });
  }

  const { data: atualizado, error } = await db.rpc("confirmar_anexo_solicitacao_banco_horas_v1", {
    p_actor_id: usuario.id,
    p_solicitacao_id: solicitacaoId,
    p_anexo_id: anexo.id,
  });
  if (error?.message?.includes("ANEXO_SOLICITACAO_NAO_PENDENTE")) {
    if (!await rejeitarAnexoPendente(db, anexo)) return respostaPrivada(res, 503, { error: "Não foi possível isolar o envio incompleto." });
    return respostaPrivada(res, 409, { error: "A solicitação não permite concluir o envio deste documento." });
  }
  if (error?.message?.includes("ANEXO_HASH_DIVERGENTE")) return respostaPrivada(res, 409, { error: "O arquivo enviado não corresponde ao comprovante informado na solicitação." });
  if (error?.code === "PGRST202" || error?.code === "42883") return respostaPrivada(res, 503, { error: "A confirmação segura dos comprovantes ainda não está instalada." });
  if (error) throw new Error("Não foi possível confirmar o arquivo e liberar a solicitação.");
  if (atualizado) return respostaPrivada(res, 200, { anexo: anexoPublico(rpcLinha(atualizado)) });
  const atual = await carregarAnexo(db, anexo.id, solicitacaoId);
  if (atual?.estado === "DISPONIVEL") return respostaPrivada(res, 200, { anexo: anexoPublico(atual) });
  return respostaPrivada(res, 409, { error: "O estado do documento mudou. Atualize e tente novamente." });
}

async function reservarAnexo(req, res, db, usuario) {
  const dados = req.body || {};
  const solicitacaoId = texto(dados.solicitacao_id);
  if (!validarUuid(solicitacaoId)) return respostaPrivada(res, 400, { error: "Identificador da solicitação inválido." });
  const solicitacao = await buscarSolicitacaoAnexo(db, solicitacaoId);
  if (!solicitacao || !eSolicitanteNoModoPolicial(usuario, solicitacao)) return respostaPrivada(res, 404, { error: "Solicitação não encontrada." });
  if (!permiteAnexoComprobatorioBancoHoras(solicitacao.tipo) || solicitacao.status !== "pendente") return respostaPrivada(res, 409, { error: "Documento disponível somente para solicitação pendente de horas ou folga." });

  const nome = nomeSeguroAnexoBancoHoras(dados.nome_arquivo);
  const mime = texto(dados.mime_type);
  const tamanho = Number(dados.tamanho_bytes);
  const hashArquivo = texto(dados.sha256).toLowerCase();
  const validacao = validarMetadadosAnexoBancoHoras({ nome, mime, tamanho });
  if (validacao) return respostaPrivada(res, 400, { error: validacao });
  if (!/^[0-9a-f]{64}$/.test(hashArquivo)) return respostaPrivada(res, 400, { error: "O hash do documento é inválido." });
  if (solicitacao.anexo_submissao_pendente && solicitacao.anexo_submissao_sha256
    && solicitacao.anexo_submissao_sha256 !== hashArquivo) {
    return respostaPrivada(res, 409, { error: "Para retomar esta submissão, selecione o mesmo arquivo informado originalmente." });
  }
  const extensao = nome.split(".").pop().toLowerCase();
  let anexo = await (async () => {
    const { data, error } = await db.from("banco_horas_solicitacao_anexos")
      .select("id,solicitacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,upload_token_expira_em,estado,criado_em")
      .eq("solicitacao_id", solicitacaoId).maybeSingle();
    if (error) {
      const indisponivel = new Error(tabelaAnexoAusente(error)
        ? "A estrutura de anexos do Banco de Horas ainda não foi instalada."
        : "Não foi possível consultar o documento existente.");
      if (tabelaAnexoAusente(error)) indisponivel.status = 503;
      throw indisponivel;
    }
    return data;
  })();

  if (anexo?.estado === "DISPONIVEL") {
    if (anexo.nome_arquivo !== nome || anexo.mime_type !== mime || Number(anexo.tamanho_bytes) !== tamanho || anexo.sha256 !== hashArquivo) {
      return respostaPrivada(res, 409, { error: "Já existe um documento validado e ele não pode ser substituído." });
    }
    return respostaPrivada(res, 200, { anexo: anexoPublico(anexo), ja_disponivel: true });
  }
  if (anexo?.estado === "CANCELADO") {
    return respostaPrivada(res, 409, { error: "O envio deste documento foi cancelado e não pode ser retomado." });
  }
  if (anexo && ["PENDENTE_UPLOAD", "REJEITADO"].includes(anexo.estado)
    && (anexo.nome_arquivo !== nome || anexo.mime_type !== mime || Number(anexo.tamanho_bytes) !== tamanho || anexo.sha256 !== hashArquivo)) {
    return respostaPrivada(res, 409, { error: "Já existe uma reserva para outro arquivo. Reenvie o documento original ou continue sem anexo." });
  }
  if (anexo?.estado === "REJEITADO") {
    const expiracao = Date.parse(anexo.upload_token_expira_em || "");
    if (!Number.isFinite(expiracao)) return respostaPrivada(res, 503, { error: "Não foi possível confirmar a expiração da autorização de envio. Procure a administração." });
    if (Date.now() <= expiracao + 5 * 60 * 1000) return respostaPrivada(res, 409, { error: "A autorização de envio anterior ainda pode estar ativa. Aguarde a expiração antes de tentar novamente." });
    if (!await removerObjetoAnexoSeExistir(db, anexo.objeto_path)) return respostaPrivada(res, 503, { error: "Não foi possível limpar o envio rejeitado para retomá-lo." });
    const { data: reaberto, error: erroReabertura } = await db.from("banco_horas_solicitacao_anexos")
      .update({ estado: "PENDENTE_UPLOAD", atualizado_em: new Date().toISOString() })
      .eq("id", anexo.id).eq("estado", "REJEITADO")
      .select("id,solicitacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,upload_token_expira_em,estado,criado_em").maybeSingle();
    if (erroReabertura || !reaberto) return respostaPrivada(res, 409, { error: "O estado do documento mudou. Atualize e tente novamente." });
    anexo = reaberto;
  }
  if (anexo && anexo.estado !== "PENDENTE_UPLOAD") {
    return respostaPrivada(res, 409, { error: "O documento não pode ser substituído nesta solicitação." });
  }

  if (!anexo) {
    const objetoPath = `${solicitacao.policial_id}/${solicitacao.id}/${randomUUID()}.${extensao}`;
    const { data, error } = await db.from("banco_horas_solicitacao_anexos")
      .insert({ solicitacao_id: solicitacao.id, objeto_path: objetoPath, nome_arquivo: nome, mime_type: mime, tamanho_bytes: tamanho, sha256: hashArquivo, estado: "PENDENTE_UPLOAD", criado_por: usuario.id })
      .select(CAMPOS_ANEXO_RESERVA).single();
    if (error?.code === "23505") return respostaPrivada(res, 409, { error: "Já existe um documento associado. Atualize e tente novamente." });
    if (error?.code === "23514" && error.message?.includes("ANEXO_SOLICITACAO_NAO_PENDENTE")) {
      return respostaPrivada(res, 409, { error: "A solicitação deixou de estar pendente e não aceita documentos." });
    }
    if (error || !data) throw new Error("Não foi possível reservar o documento.");
    anexo = data;
  }

  const { data: signed, error: erroUrl } = await db.storage.from(BUCKET_ANEXOS).createSignedUploadUrl(anexo.objeto_path, { upsert: false });
  if (erroUrl || !signed?.signedUrl) {
    return respostaPrivada(res, 503, { error: "O armazenamento privado não está disponível para receber documentos." });
  }
  const tokenExpiraEm = expiracaoTokenUpload(signed);
  if (!tokenExpiraEm) return respostaPrivada(res, 503, { error: "Não foi possível confirmar a validade da autorização de envio." });
  const { data: reservado, error: erroRegistroToken } = await db.from("banco_horas_solicitacao_anexos")
    .update({ upload_token_expira_em: tokenExpiraEm, atualizado_em: new Date().toISOString() })
    .eq("id", anexo.id).eq("estado", "PENDENTE_UPLOAD")
    .select("id").maybeSingle();
  if (erroRegistroToken || !reservado) {
    return respostaPrivada(res, 409, { error: "O estado do documento mudou. Atualize antes de enviar." });
  }
  return respostaPrivada(res, 201, { anexo: anexoPublico(anexo), signed_url: signed.signedUrl, limite_bytes: LIMITE_ANEXO_BANCO_HORAS });
}

async function cancelarAnexoPendente(req, res, db, usuario) {
  const solicitacaoId = texto(req.body?.solicitacao_id);
  if (!validarUuid(solicitacaoId)) return respostaPrivada(res, 400, { error: "Identificador da solicitação inválido." });
  const solicitacao = await buscarSolicitacaoAnexo(db, solicitacaoId);
  if (!solicitacao || !eSolicitanteNoModoPolicial(usuario, solicitacao)) return respostaPrivada(res, 404, { error: "Solicitação não encontrada." });
  const { data: anexo, error } = await db.from("banco_horas_solicitacao_anexos")
    .select("id,objeto_path,estado").eq("solicitacao_id", solicitacaoId).maybeSingle();
  if (error) {
    if (tabelaAnexoAusente(error)) return respostaPrivada(res, 200, { sucesso: true });
    throw new Error("Não foi possível consultar o documento pendente.");
  }
  if (!anexo) return respostaPrivada(res, 200, { sucesso: true });
  if (anexo.estado === "DISPONIVEL") return respostaPrivada(res, 409, { error: "Um documento já validado não pode ser removido por esta operação." });
  if (anexo.estado !== "CANCELADO") {
    if (!["PENDENTE_UPLOAD", "REJEITADO"].includes(anexo.estado)) {
      return respostaPrivada(res, 409, { error: "Este documento não pode ser cancelado." });
    }
    const { data: cancelado, error: erroCancelamento } = await db.from("banco_horas_solicitacao_anexos")
      .update({ estado: "CANCELADO", atualizado_em: new Date().toISOString() })
      .eq("id", anexo.id).eq("estado", anexo.estado)
      .select("id").maybeSingle();
    if (erroCancelamento || !cancelado) return respostaPrivada(res, 409, { error: "O estado do documento mudou. Atualize e tente novamente." });
  }
  // O token emitido continua válido até sua expiração. Preserve o tombstone e
  // deixe a conferência manual remover o objeto após esse prazo.
  return respostaPrivada(res, 200, { sucesso: true });
}

async function concluirSolicitacaoSemAnexo(req, res, db, usuario) {
  if (usuario.modo_acesso !== "policial") return respostaPrivada(res, 403, { error: "Somente o solicitante pode concluir o envio sem comprovante." });
  const solicitacaoId = texto(req.body?.solicitacao_id);
  if (!validarUuid(solicitacaoId)) return respostaPrivada(res, 400, { error: "Identificador da solicitação inválido." });
  const { data, error } = await db.rpc("concluir_solicitacao_sem_anexo_banco_horas_v1", {
    p_actor_id: usuario.id,
    p_solicitacao_id: solicitacaoId,
  });
  if (error?.message?.includes("SOLICITACAO_NAO_ENCONTRADA")) return respostaPrivada(res, 404, { error: "Solicitação não encontrada." });
  if (error?.message?.includes("ANEXO_JA_DISPONIVEL")) return respostaPrivada(res, 409, { error: "O comprovante já foi confirmado e não pode ser removido nesta ação." });
  if (error?.message?.includes("SUBMISSAO_NAO_PENDENTE")) return respostaPrivada(res, 409, { error: "Esta solicitação não está aguardando a conclusão de um comprovante." });
  if (error?.code === "PGRST202" || error?.code === "42883") return respostaPrivada(res, 503, { error: "A conclusão segura da submissão ainda não está instalada." });
  if (error) throw new Error("Não foi possível concluir a solicitação sem comprovante.");
  return respostaPrivada(res, 200, { sucesso: true, solicitacao: rpcLinha(data) });
}

async function permissaoMovimentacaoAnexo(db, usuario, movimentacaoId) {
  const {data,error}=await db.from("banco_horas_movimentacoes").select("id,policial_id,tipo").eq("id",movimentacaoId).maybeSingle();
  if(error)throw error;
  const titular=usuario.modo_acesso==="policial"&&usuario.id===data?.policial_id;
  const gestor=usuario.modo_acesso==="administrativo"&&PERFIS_GESTAO.includes(normalizarRole(usuario));
  return data&&data.tipo==="concessao_folga"&&(titular||gestor)?data:null;
}

function anexoMovimentacaoPublico(a){return a?{id:a.id,movimentacao_id:a.movimentacao_id,nome_arquivo:a.nome_arquivo,mime_type:a.mime_type,tamanho_bytes:a.tamanho_bytes,estado:a.estado,criado_em:a.criado_em}:null;}

async function listarAnexosMovimentacao(req,res,db,usuario){
  const id=texto(req.query?.movimentacao_id); if(!validarUuid(id))return respostaPrivada(res,400,{error:"Identificador da movimentação inválido."});
  const movimento=await permissaoMovimentacaoAnexo(db,usuario,id);if(!movimento)return respostaPrivada(res,404,{error:"Movimentação não encontrada."});
  const {data,error}=await db.from("banco_horas_movimentacao_anexos").select("id,movimentacao_id,nome_arquivo,mime_type,tamanho_bytes,estado,criado_em").eq("movimentacao_id",id).eq("estado","DISPONIVEL");
  if(error){if(tabelaAnexoAusente(error))return respostaPrivada(res,200,{anexos:[]});throw error;}
  return respostaPrivada(res,200,{anexos:(data||[]).map(anexoMovimentacaoPublico)});
}

async function emitirAnexoMovimentacao(req,res,db,usuario){
  const id=texto(req.query?.id);if(!validarUuid(id))return respostaPrivada(res,400,{error:"Identificador do documento inválido."});
  const {data:a,error}=await db.from("banco_horas_movimentacao_anexos").select("id,movimentacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,estado").eq("id",id).maybeSingle();
  if(error)throw error;
  const movimento=a?await permissaoMovimentacaoAnexo(db,usuario,a.movimentacao_id):null;
  if(!a||!movimento||a.estado!=="DISPONIVEL")return respostaPrivada(res,404,{error:"Documento não encontrado."});
  const {data:arquivo,error:erroArquivo}=await db.storage.from(BUCKET_ANEXOS).download(a.objeto_path);
  if(erroArquivo||!arquivo)return respostaPrivada(res,404,{error:"Documento não encontrado."});
  const buffer=Buffer.from(await arquivo.arrayBuffer());
  if(buffer.length!==Number(a.tamanho_bytes)||createHash("sha256").update(buffer).digest("hex")!==a.sha256||!assinaturaAnexoBancoHorasValida(a.mime_type,buffer.subarray(0,16)))return respostaPrivada(res,422,{error:"O documento não passou na verificação de integridade."});
  res.setHeader?.("Content-Type",a.mime_type);res.setHeader?.("Content-Length",String(buffer.length));res.setHeader?.("Content-Disposition",disposicaoAnexo(a.nome_arquivo,true));res.setHeader?.("Content-Security-Policy","sandbox; default-src 'none'");res.setHeader?.("Cache-Control","private, no-store, max-age=0");res.setHeader?.("X-Content-Type-Options","nosniff");res.setHeader?.("Referrer-Policy","no-referrer");
  return res.status(200).send(buffer);
}

async function reservarAnexoMovimentacao(req,res,db,usuario){
  if(usuario.modo_acesso!=="administrativo"||!["master","p1"].includes(normalizarRole(usuario)))return respostaPrivada(res,403,{error:"Somente P1 e Master no modo administrativo podem anexar comprovantes à concessão."});
  const body=req.body||{},id=texto(body.movimentacao_id);if(!validarUuid(id))return respostaPrivada(res,400,{error:"Identificador da movimentação inválido."});
  const movimento=await permissaoMovimentacaoAnexo(db,usuario,id);if(!movimento)return respostaPrivada(res,404,{error:"Concessão de folga não encontrada."});
  const nome=nomeSeguroAnexoBancoHoras(body.nome_arquivo),mime=texto(body.mime_type),tamanho=Number(body.tamanho_bytes),sha256=texto(body.sha256).toLowerCase();
  const validacao=validarMetadadosAnexoBancoHoras({nome,mime,tamanho});if(validacao)return respostaPrivada(res,400,{error:validacao});if(!/^[0-9a-f]{64}$/.test(sha256))return respostaPrivada(res,400,{error:"O hash do documento é inválido."});
  let {data:a,error}=await db.from("banco_horas_movimentacao_anexos").select("id,movimentacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,upload_token_expira_em,estado,criado_em").eq("movimentacao_id",id).maybeSingle();
  if(error)throw error;
  if(a?.estado==="REJEITADO"){
    const expiracao=Date.parse(a.upload_token_expira_em||"");
    if(!Number.isFinite(expiracao)||Date.now()<=expiracao+5*60*1000)return respostaPrivada(res,409,{error:"A autorização anterior ainda pode estar ativa. Aguarde sua expiração para tentar outro arquivo."});
    if(!await removerObjetoAnexoSeExistir(db,a.objeto_path))return respostaPrivada(res,503,{error:"Não foi possível limpar o envio anterior para tentar novamente."});
    const extensaoNova=nome.split(".").pop().toLowerCase();
    const {data:reaberto,error:erroReabertura}=await db.from("banco_horas_movimentacao_anexos").update({objeto_path:`movimentacoes/${id}/${randomUUID()}.${extensaoNova}`,nome_arquivo:nome,mime_type:mime,tamanho_bytes:tamanho,sha256,estado:"PENDENTE_UPLOAD",upload_token_expira_em:null,atualizado_em:new Date().toISOString()}).eq("id",a.id).eq("estado","REJEITADO").select("id,movimentacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,upload_token_expira_em,estado,criado_em").maybeSingle();
    if(erroReabertura||!reaberto)return respostaPrivada(res,409,{error:"A reserva mudou durante a nova tentativa."});a=reaberto;
  }
  if(a&&[a.nome_arquivo!==nome,a.mime_type!==mime,Number(a.tamanho_bytes)!==tamanho,a.sha256!==sha256].some(Boolean))return respostaPrivada(res,409,{error:"A movimentação já possui uma reserva de comprovante para outro arquivo."});
  if(a?.estado==="DISPONIVEL")return respostaPrivada(res,200,{anexo:anexoMovimentacaoPublico(a),ja_disponivel:true});
  if(a&&a.estado!=="PENDENTE_UPLOAD")return respostaPrivada(res,409,{error:"O comprovante desta concessão não pode ser retomado."});
  if(!a){const extensao=nome.split(".").pop().toLowerCase(),path=`movimentacoes/${id}/${randomUUID()}.${extensao}`;
    const criado=await db.from("banco_horas_movimentacao_anexos").insert({movimentacao_id:id,objeto_path:path,nome_arquivo:nome,mime_type:mime,tamanho_bytes:tamanho,sha256,estado:"PENDENTE_UPLOAD",criado_por:usuario.id}).select("id,movimentacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,upload_token_expira_em,estado,criado_em").single();
    if(criado.error?.code==="23505"){return respostaPrivada(res,409,{error:"O comprovante já está reservado; tente novamente."});}if(criado.error)throw criado.error;a=criado.data;
  }
  const {data:signed,error:erroSigned}=await db.storage.from(BUCKET_ANEXOS).createSignedUploadUrl(a.objeto_path,{upsert:false});if(erroSigned||!signed?.signedUrl)return respostaPrivada(res,503,{error:"O armazenamento privado não está disponível."});
  const expira=expiracaoTokenUpload(signed);if(!expira)return respostaPrivada(res,503,{error:"Não foi possível confirmar a validade da autorização de envio."});
  const {data:atual,error:erroAtual}=await db.from("banco_horas_movimentacao_anexos").update({upload_token_expira_em:expira,atualizado_em:new Date().toISOString()}).eq("id",a.id).eq("estado","PENDENTE_UPLOAD").select("id").maybeSingle();
  if(erroAtual||!atual)return respostaPrivada(res,409,{error:"A reserva mudou durante o envio."});
  return respostaPrivada(res,201,{anexo:anexoMovimentacaoPublico(a),signed_url:signed.signedUrl,limite_bytes:LIMITE_ANEXO_BANCO_HORAS});
}

async function validarUploadAnexoMovimentacao(req,res,db,usuario){
  if(usuario.modo_acesso!=="administrativo"||!["master","p1"].includes(normalizarRole(usuario)))return respostaPrivada(res,403,{error:"Permissão insuficiente para concluir o envio."});
  const id=texto(req.body?.movimentacao_id);if(!validarUuid(id))return respostaPrivada(res,400,{error:"Identificador da movimentação inválido."});
  const movimento=await permissaoMovimentacaoAnexo(db,usuario,id);if(!movimento)return respostaPrivada(res,404,{error:"Concessão de folga não encontrada."});
  const {data:a,error}=await db.from("banco_horas_movimentacao_anexos").select("id,movimentacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,estado").eq("movimentacao_id",id).maybeSingle();if(error)throw error;
  if(!a)return respostaPrivada(res,404,{error:"Comprovante não encontrado."});if(a.estado==="DISPONIVEL")return respostaPrivada(res,200,{anexo:anexoMovimentacaoPublico(a)});if(a.estado!=="PENDENTE_UPLOAD")return respostaPrivada(res,409,{error:"O envio não pode ser concluído."});
  const {data:arquivo,error:erroArquivo}=await db.storage.from(BUCKET_ANEXOS).download(a.objeto_path);if(erroArquivo||!arquivo)return respostaPrivada(res,422,{error:"O arquivo ainda não chegou ao armazenamento; tente reenviar."});
  const buffer=Buffer.from(await arquivo.arrayBuffer());const valido=buffer.length===Number(a.tamanho_bytes)&&!validarMetadadosAnexoBancoHoras({nome:a.nome_arquivo,mime:a.mime_type,tamanho:buffer.length})&&assinaturaAnexoBancoHorasValida(a.mime_type,buffer.subarray(0,16))&&createHash("sha256").update(buffer).digest("hex")===a.sha256;
  if(!valido){if(!await removerObjetoAnexoSeExistir(db,a.objeto_path))return respostaPrivada(res,503,{error:"O documento inválido não pôde ser isolado para uma nova tentativa."});const {error:erroRejeicao}=await db.from("banco_horas_movimentacao_anexos").update({estado:"REJEITADO",atualizado_em:new Date().toISOString()}).eq("id",a.id).eq("estado","PENDENTE_UPLOAD");if(erroRejeicao)throw erroRejeicao;return respostaPrivada(res,422,{error:"O conteúdo do arquivo não corresponde aos metadados informados."});}
  const {data:validado,error:erroValidacao}=await db.from("banco_horas_movimentacao_anexos").update({estado:"DISPONIVEL",atualizado_em:new Date().toISOString()}).eq("id",a.id).eq("estado","PENDENTE_UPLOAD").select("id,movimentacao_id,nome_arquivo,mime_type,tamanho_bytes,estado,criado_em").maybeSingle();
  if(erroValidacao)throw erroValidacao;if(!validado)return respostaPrivada(res,409,{error:"O estado do documento mudou."});return respostaPrivada(res,200,{anexo:anexoMovimentacaoPublico(validado)});
}


async function listarAuditoriaMovimentacoes(db, req, res, usuario) {
  if (normalizarRole(usuario) !== "master" || usuario.modo_acesso !== "administrativo") {
    return respostaPrivada(res, 403, { error: "Somente Master no modo administrativo pode consultar a auditoria do Banco de Horas." });
  }
  const pagina = Number(req.query?.pagina || 1);
  const limite = Number(req.query?.limite || 50);
  const policialId = texto(req.query?.policial_id);
  const operacao = texto(req.query?.operacao).toUpperCase();
  const inicio = texto(req.query?.de);
  const fim = texto(req.query?.ate);
  if (!Number.isInteger(pagina) || pagina < 1 || !Number.isInteger(limite) || limite < 1 || limite > 100
    || (policialId && !UUID_VALIDO.test(policialId))
    || (operacao && !["INSERT", "UPDATE", "DELETE"].includes(operacao))
    || (inicio && !dataValida(inicio)) || (fim && !dataValida(fim))
    || (inicio && fim && inicio > fim)) {
    return respostaPrivada(res, 400, { error: "Filtros de auditoria inválidos." });
  }
  const offset = (pagina - 1) * limite;
  let consulta = db.from("banco_horas_movimentacoes_auditoria")
    .select("id,movimentacao_id,policial_id,operacao,ocorrido_em,ator_id,ator_tipo,ator_perfil,origem,justificativa,valores_anteriores,valores_posteriores", { count: "exact" })
    .order("ocorrido_em", { ascending: false }).order("id", { ascending: false })
    .range(offset, offset + limite - 1);
  if (policialId) consulta = consulta.eq("policial_id", policialId);
  if (operacao) consulta = consulta.eq("operacao", operacao);
  if (inicio) consulta = consulta.gte("ocorrido_em", `${inicio}T00:00:00-03:00`);
  if (fim) consulta = consulta.lt("ocorrido_em", new Date(Date.parse(`${fim}T00:00:00-03:00`) + 86400000).toISOString());
  const { data, error, count } = await consulta;
  if (error) throw error;
  return respostaPrivada(res, 200, { eventos: data || [], total: count || 0, pagina, limite });
}

async function listarDispensasCalendario(db, usuario, res, query) {
  const permissoes = permissoesPermuta(usuario);
  if (!permissoes.consultar_proprias) {
    return respostaErro(res, 403, "Seu perfil não pode consultar dispensas neste calendário.");
  }

  const idsSolicitados = texto(query.policiais_ids)
    ? [...new Set(texto(query.policiais_ids).split(",").map((id) => id.trim()))]
    : [usuario.id];
  if (!idsSolicitados.length || idsSolicitados.length > 25 || idsSolicitados.some((id) => !UUID_VALIDO.test(id))) {
    return respostaErro(res, 400, "Informe até 25 policiais válidos para o calendário.");
  }
  if (!permissoes.consultar_geral && idsSolicitados.some((id) => id !== usuario.id)) {
    return respostaErro(res, 403, "Você só pode consultar suas próprias dispensas.");
  }

  const dataInicio = texto(query.data_inicio);
  const dataFim = texto(query.data_fim);
  if (!dataValida(dataInicio) || !dataValida(dataFim) || dataInicio > dataFim
    || (Date.parse(`${dataFim}T00:00:00Z`) - Date.parse(`${dataInicio}T00:00:00Z`)) / 86400000 > 44) {
    return respostaErro(res, 400, "Período inválido para o calendário de dispensas.");
  }

  const dispensas = [];
  for (let inicio = 0; ; inicio += 1000) {
    const { data, error } = await db.from("banco_horas_solicitacoes")
      .select("id,policial_id,data_servico,turno,turno_descricao,horas_solicitadas,origem_dispensa,status")
      .eq("tipo", "dispensa")
      .eq("status", "deferida")
      .in("policial_id", idsSolicitados)
      .gte("data_servico", dataInicio)
      .lte("data_servico", dataFim)
      .order("data_servico", { ascending: true })
      .order("id", { ascending: true })
      .range(inicio, inicio + 999);
    if (error) throw error;
    const pagina = data || [];
    dispensas.push(...pagina);
    if (pagina.length < 1000) break;
  }

  return res.status(200).json({ dispensas });
}

async function listarOpcoesFolgaDispensa(db, usuario, res, solicitacaoId) {
  if (!PERFIS_GESTAO.includes(normalizarRole(usuario)) || usuario.modo_acesso !== "administrativo") {
    return respostaErro(res, 403, "Somente a gestão no modo Administrativo pode consultar as folgas desta análise.");
  }
  if (!validarUuid(solicitacaoId)) return respostaErro(res, 400, "Identificador da solicitação inválido.");
  const { data: solicitacao, error: erroSolicitacao } = await db.from("banco_horas_solicitacoes")
    .select("id,policial_id,tipo,origem_dispensa,status,anexo_submissao_pendente")
    .eq("id", solicitacaoId).maybeSingle();
  if (erroSolicitacao) throw erroSolicitacao;
  if (!solicitacao || solicitacao.tipo !== "dispensa" || solicitacao.origem_dispensa !== "folga"
    || solicitacao.anexo_submissao_pendente !== false) {
    return respostaErro(res, 404, "Solicitação não encontrada.");
  }
  const { data: policial, error: erroPolicial } = await db.from("policiais")
    .select("id,unidade").eq("id", solicitacao.policial_id).maybeSingle();
  if (erroPolicial) throw erroPolicial;
  if (!policial || !texto(usuario.unidade) || policial.unidade !== usuario.unidade) {
    return respostaErro(res, 404, "Solicitação não encontrada.");
  }
  const { data: reserva, error: erroReserva } = await db.from("banco_horas_folgas_reservas")
    .select("id,folga_unidade_id,situacao,indicada_por,indicada_em,identificada_por,identificada_em")
    .eq("solicitacao_id", solicitacao.id).maybeSingle();
  if (erroReserva) throw erroReserva;
  if (!reserva || solicitacao.status !== "pendente" || reserva.situacao !== "reservada") {
    return respostaErro(res, 409, "A solicitação não está pendente de análise de folga.");
  }
  const { data: unidades, error: erroUnidades } = await db.from("banco_horas_folgas_unidades")
    .select("id,policial_id,concessao_movimentacao_id,origem_movimentacao_uuid,origem_descricao,data_concessao,concedida_por,legado,situacao")
    .eq("policial_id", policial.id).eq("situacao", "disponivel")
    .order("data_concessao", { ascending: true }).order("id", { ascending: true });
  if (erroUnidades) throw erroUnidades;
  const opcoesPorId = new Map((unidades || []).map((item) => [item.id, { ...item, reservada_para_solicitacao: false }]));
  if (!opcoesPorId.has(reserva.folga_unidade_id)) {
    const { data: unidadeReservada, error: erroUnidadeReservada } = await db.from("banco_horas_folgas_unidades")
      .select("id,policial_id,concessao_movimentacao_id,origem_movimentacao_uuid,origem_descricao,data_concessao,concedida_por,legado,situacao")
      .eq("id", reserva.folga_unidade_id).eq("policial_id", policial.id).maybeSingle();
    if (erroUnidadeReservada) throw erroUnidadeReservada;
    if (unidadeReservada) opcoesPorId.set(unidadeReservada.id, { ...unidadeReservada, reservada_para_solicitacao: true });
  } else {
    opcoesPorId.get(reserva.folga_unidade_id).reservada_para_solicitacao = true;
  }
  const opcoes = await enriquecerUnidadesFolgaComConcessoes(db, [...opcoesPorId.values()]);
  const idsResponsaveis = [...new Set(opcoes.map((item) => item.concedida_por).filter(Boolean))];
  const { data: responsaveis, error: erroResponsaveis } = idsResponsaveis.length
    ? await db.from("policiais").select("id,nome_guerra,posto_graduacao").in("id", idsResponsaveis)
    : { data: [], error: null };
  if (erroResponsaveis) throw erroResponsaveis;
  const responsavelPorId = new Map((responsaveis || []).map((item) => [item.id, item]));
  const movimentos = await buscarTodasPaginas((de, ate) => db.from("banco_horas_movimentacoes")
    .select("tipo,quantidade_folgas").eq("policial_id", policial.id).range(de, ate));
  const saldoFolgas = movimentos.reduce((total, item) => total
    + (item.tipo === "concessao_folga" ? Number(item.quantidade_folgas || 0)
      : item.tipo === "utilizacao_folga" ? -Number(item.quantidade_folgas || 0) : 0), 0);
  return respostaPrivada(res, 200, {
    solicitacao_id: solicitacao.id,
    saldo_folgas: saldoFolgas,
    unidade_reservada_id: reserva.folga_unidade_id,
    indicada_por: reserva.indicada_por || null,
    indicada_em: reserva.indicada_em || null,
    folgas_disponiveis_lista: opcoes.map((item) => ({
      id: item.id,
      origem_descricao: origemFolgaExibicao(item.origem_descricao),
      data_concessao: item.data_concessao || null,
      legado: Boolean(item.legado),
      situacao: item.situacao,
      reservada_para_solicitacao: item.reservada_para_solicitacao,
      responsavel: responsavelPorId.get(item.concedida_por) || null,
    })),
  });
}

export default async function handler(req, res) {
  try {
    const usuario = await usuarioAutenticado(req, res);
    if (!usuario) return;

    const db = supabaseAdmin();
    const gestor = PERFIS_GESTAO.includes(normalizarRole(usuario));

    if (req.method === "GET") {
      if (texto(req.query?.acao) === "auditoria_movimentacoes") {
        return await listarAuditoriaMovimentacoes(db, req, res, usuario);
      }
      if (texto(req.query?.acao) === "anexo_arquivo") {
        return await emitirArquivoAnexo(req, res, db, usuario);
      }
      if (texto(req.query?.acao) === "movimentacao_anexos") return await listarAnexosMovimentacao(req,res,db,usuario);
      if (texto(req.query?.acao) === "movimentacao_anexo_arquivo") return await emitirAnexoMovimentacao(req,res,db,usuario);
      if (texto(req.query?.acao) === "opcoes_folga_dispensa") {
        return await listarOpcoesFolgaDispensa(db, usuario, res, texto(req.query?.solicitacao_id));
      }
      if (texto(req.query?.uso) === "permutas-calendario") {
        return await listarDispensasCalendario(db, usuario, res, req.query || {});
      }
      const solicitado = texto(req.query?.policial_id);
      const gestorAdministrativo = gestor && usuario.modo_acesso === "administrativo";

      if (!gestorAdministrativo && solicitado && solicitado !== usuario.id) {
        return respostaErro(
          res,
          403,
          "Você só pode consultar seu próprio banco de horas.",
        );
      }

      const policialId = gestorAdministrativo ? solicitado || null : usuario.id;

      let movQuery = db
        .from("banco_horas_movimentacoes")
        .select("*")
        .order("created_at", { ascending: false });

      let solQuery = db
        .from("banco_horas_solicitacoes")
        .select("*")
        .order("created_at", { ascending: false });

      if (policialId) {
        movQuery = movQuery.eq("policial_id", policialId);
        solQuery = solQuery.eq("policial_id", policialId);
      }
      if (gestorAdministrativo) solQuery = solQuery.eq("anexo_submissao_pendente", false);

      const [
        { data: movimentacoes, error: erroMov },
        { data: solicitacoes, error: erroSol },
      ] = await Promise.all([movQuery, solQuery]);

      if (erroMov) throw erroMov;
      if (erroSol) throw erroSol;

      const unidadesPorId = new Map();
      const idsUnidadesMovimentadas = [...new Set((movimentacoes || [])
        .map((item) => item.folga_unidade_id)
        .filter(Boolean))];
      for (let inicio = 0; inicio < idsUnidadesMovimentadas.length; inicio += 200) {
        const { data: unidades, error: erroUnidades } = await db
          .from("banco_horas_folgas_unidades")
          .select("id,policial_id,concessao_movimentacao_id,origem_movimentacao_uuid,origem_descricao,data_concessao,concedida_por,legado,situacao")
          .in("id", idsUnidadesMovimentadas.slice(inicio, inicio + 200));
        if (erroUnidades) throw erroUnidades;
        const enriquecidas = await enriquecerUnidadesFolgaComConcessoes(db, unidades || []);
        for (const unidade of enriquecidas) unidadesPorId.set(unidade.id, unidade);
      }
      const idsUtilizacoesManuais = [...new Set((movimentacoes || [])
        .filter((item) => item.tipo === "utilizacao_folga" && !item.solicitacao_id)
        .map((item) => item.id)
        .filter(Boolean))];
      const { data: estornos, error: erroEstornos } = idsUtilizacoesManuais.length
        ? await db.from("banco_horas_folgas_estornos")
          .select("id,movimentacao_original_id,folga_unidade_id,ator_id,ocorrido_em,justificativa")
          .in("movimentacao_original_id", idsUtilizacoesManuais)
        : { data: [], error: null };
      if (erroEstornos) throw erroEstornos;
      const estornoPorMovimentacao = new Map((estornos || []).map((item) => [item.movimentacao_original_id, item]));
      const idsConcedentesMovimentacoes = [...new Set([
        ...[...unidadesPorId.values()].map((item) => item.concedida_por),
        ...(estornos || []).map((item) => item.ator_id),
      ].filter(Boolean))];
      const { data: concedentesMovimentacoes, error: erroConcedentesMovimentacoes } = idsConcedentesMovimentacoes.length
        ? await db.from("policiais")
          .select("id,nome_guerra,posto_graduacao")
          .in("id", idsConcedentesMovimentacoes)
        : { data: [], error: null };
      if (erroConcedentesMovimentacoes) throw erroConcedentesMovimentacoes;
      const concedenteMovimentacaoPorId = new Map((concedentesMovimentacoes || []).map((item) => [item.id, item]));
      const movimentacoesComFolga = (movimentacoes || []).map((item) => {
        const unidade = item.folga_unidade_id ? unidadesPorId.get(item.folga_unidade_id) : null;
        const estorno = estornoPorMovimentacao.get(item.id);
        return {
          ...item,
          ...(item.folga_unidade_id ? {
            folga_unidade: unidade ? {
              id: unidade.id,
              origem_descricao: origemFolgaExibicao(unidade.origem_descricao),
              data_concessao: unidade.data_concessao || null,
              legado: Boolean(unidade.legado),
              situacao: unidade.situacao || null,
              responsavel: concedenteMovimentacaoPorId.get(unidade.concedida_por) || null,
            } : null,
          } : {}),
          ...(item.tipo === "utilizacao_folga" && !item.solicitacao_id ? {
            estorno: estorno ? {
              id: estorno.id,
              folga_unidade_id: estorno.folga_unidade_id,
              ator_id: estorno.ator_id,
              ocorrido_em: estorno.ocorrido_em,
              justificativa: estorno.justificativa,
              responsavel: concedenteMovimentacaoPorId.get(estorno.ator_id) || null,
            } : null,
          } : {}),
        };
      });

      const anexosPorSolicitacao = new Map();
      const solicitacoesLista = solicitacoes || [];
      for (let inicio = 0; inicio < solicitacoesLista.length; inicio += 200) {
        const ids = solicitacoesLista.slice(inicio, inicio + 200).map((item) => item.id);
        const { data: anexos, error: erroAnexos } = await db
          .from("banco_horas_solicitacao_anexos")
          .select(CAMPOS_ANEXO)
          .in("solicitacao_id", ids);
        if (erroAnexos && !tabelaAnexoAusente(erroAnexos)) {
          throw new Error("Não foi possível carregar os documentos das solicitações.");
        }
        if (erroAnexos) break;
        for (const item of anexos || []) anexosPorSolicitacao.set(item.solicitacao_id, anexoPublico(item));
      }
      const solicitacoesComAnexo = solicitacoesLista.map((item) => ({
        ...item,
        anexo_comprobatorio: anexosPorSolicitacao.get(item.id) || null,
      }));

      const idsSolicitacoes = solicitacoesLista.map((item) => item.id).filter(Boolean);
      const reservasPorSolicitacao = new Map();
      if (idsSolicitacoes.length) {
        const { data: reservas, error: erroReservas } = await db
          .from("banco_horas_folgas_reservas")
          .select("id,solicitacao_id,folga_unidade_id,situacao,reservada_em,consumida_em,liberada_em,motivo_liberacao")
          .in("solicitacao_id", idsSolicitacoes);
        if (erroReservas) throw erroReservas;
        const idsUnidades = [...new Set((reservas || []).map((item) => item.folga_unidade_id).filter(Boolean))];
        const { data: unidadesReservadas, error: erroUnidadesReservadas } = idsUnidades.length
          ? await db.from("banco_horas_folgas_unidades")
            .select("id,policial_id,concessao_movimentacao_id,origem_movimentacao_uuid,origem_descricao,data_concessao,concedida_por,legado,situacao")
            .in("id", idsUnidades)
          : { data: [], error: null };
        if (erroUnidadesReservadas) throw erroUnidadesReservadas;
        const unidadesReservadasEnriquecidas = await enriquecerUnidadesFolgaComConcessoes(db, unidadesReservadas || []);
        const { data: historicoUnidades, error: erroHistoricoUnidades } = idsUnidades.length
          ? await db.from("banco_horas_folgas_unidades_historico")
            .select("id,folga_unidade_id,reserva_id,situacao_anterior,situacao_nova,ator_id,ocorrido_em,motivo")
            .in("folga_unidade_id", idsUnidades)
            .order("ocorrido_em", { ascending: true })
          : { data: [], error: null };
        if (erroHistoricoUnidades) throw erroHistoricoUnidades;
        const idsResponsaveis = [...new Set([
          ...unidadesReservadasEnriquecidas.map((item) => item.concedida_por),
          ...(historicoUnidades || []).map((item) => item.ator_id),
        ].filter(Boolean))];
        const { data: responsaveis, error: erroResponsaveis } = idsResponsaveis.length
          ? await db.from("policiais").select("id,nome_guerra,posto_graduacao").in("id", idsResponsaveis)
          : { data: [], error: null };
        if (erroResponsaveis) throw erroResponsaveis;
        const unidadePorId = new Map(unidadesReservadasEnriquecidas.map((item) => [item.id, item]));
        const responsavelPorId = new Map((responsaveis || []).map((item) => [item.id, item]));
        const historicoPorUnidade = new Map();
        for (const evento of historicoUnidades || []) {
          const eventos = historicoPorUnidade.get(evento.folga_unidade_id) || [];
          eventos.push({
            id: evento.id,
            reserva_id: evento.reserva_id || null,
            situacao_anterior: evento.situacao_anterior || null,
            situacao_nova: evento.situacao_nova,
            ocorrido_em: evento.ocorrido_em,
            motivo: evento.motivo || null,
            responsavel: responsavelPorId.get(evento.ator_id) || null,
          });
          historicoPorUnidade.set(evento.folga_unidade_id, eventos);
        }
        for (const reserva of reservas || []) {
          const unidade = unidadePorId.get(reserva.folga_unidade_id);
          reservasPorSolicitacao.set(reserva.solicitacao_id, {
            id: reserva.id,
            folga_unidade_id: reserva.folga_unidade_id,
            situacao: reserva.situacao,
            situacao_label: reserva.situacao === "reservada" ? "Reservada" : reserva.situacao === "consumida" ? "Utilizada" : "Liberada",
            reservada_em: reserva.reservada_em,
            consumida_em: reserva.consumida_em,
            liberada_em: reserva.liberada_em,
            motivo_liberacao: reserva.motivo_liberacao,
            origem_descricao: origemFolgaExibicao(unidade?.origem_descricao),
            data_concessao: unidade?.data_concessao || null,
            legado: Boolean(unidade?.legado),
            situacao_unidade: unidade?.situacao || null,
            responsavel: responsavelPorId.get(unidade?.concedida_por) || null,
            historico: historicoPorUnidade.get(reserva.folga_unidade_id) || [],
          });
        }
      }
      const solicitacoesComDetalhes = solicitacoesComAnexo.map((item) => ({
        ...item,
        reserva_folga: reservasPorSolicitacao.get(item.id) || null,
      }));

      let unidadesFolgaDisponiveis = [];
      if (policialId) {
        const { data: unidades, error: erroUnidades } = await db
          .from("banco_horas_folgas_unidades")
          .select("id,policial_id,concessao_movimentacao_id,origem_movimentacao_uuid,origem_descricao,data_concessao,concedida_por,legado")
          .eq("policial_id", policialId)
          .eq("situacao", "disponivel")
          .order("data_concessao", { ascending: true });
        if (erroUnidades) throw erroUnidades;
        const unidadesEnriquecidas = await enriquecerUnidadesFolgaComConcessoes(db, unidades || []);
        const idsResponsaveis = [...new Set(unidadesEnriquecidas.map((item) => item.concedida_por).filter(Boolean))];
        const { data: responsaveis, error: erroResponsaveis } = idsResponsaveis.length
          ? await db.from("policiais").select("id,nome_guerra,posto_graduacao").in("id", idsResponsaveis)
          : { data: [], error: null };
        if (erroResponsaveis) throw erroResponsaveis;
        const responsavelPorId = new Map((responsaveis || []).map((item) => [item.id, item]));
        unidadesFolgaDisponiveis = unidadesEnriquecidas.map((item) => ({
          id: item.id,
          origem_descricao: origemFolgaExibicao(item.origem_descricao),
          data_concessao: item.data_concessao || null,
          legado: Boolean(item.legado),
          responsavel: responsavelPorId.get(item.concedida_por) || null,
        }));
      }

      const movimentacoesAtivas = movimentacoesComFolga;
      const idsConcessoesFolga = movimentacoesComFolga.filter(item=>item.tipo==="concessao_folga").map(item=>item.id);
      const anexosMovimentacaoPorId = new Map();
      for(let inicio=0;inicio<idsConcessoesFolga.length;inicio+=200){
        const {data,error}=await db.from("banco_horas_movimentacao_anexos").select("id,movimentacao_id,nome_arquivo,mime_type,tamanho_bytes,estado,criado_em").in("movimentacao_id",idsConcessoesFolga.slice(inicio,inicio+200)).eq("estado","DISPONIVEL");
        if(error){if(!tabelaAnexoAusente(error))throw error;break;}
        for(const anexo of data||[]){const lista=anexosMovimentacaoPorId.get(anexo.movimentacao_id)||[];lista.push(anexoMovimentacaoPublico(anexo));anexosMovimentacaoPorId.set(anexo.movimentacao_id,lista);}
      }
      const { data: estornosConcessao, error: erroEstornosConcessao } = idsConcessoesFolga.length
        ? await db.from("banco_horas_folgas_concessao_estornos").select("movimentacao_id,quantidade_folgas,estornado_por,ocorrido_em,justificativa").in("movimentacao_id", idsConcessoesFolga)
        : { data: [], error: null };
      if (erroEstornosConcessao) throw erroEstornosConcessao;
      const idsEstornadores = [...new Set((estornosConcessao || []).map((item) => item.estornado_por).filter(Boolean))];
      const { data: estornadores, error: erroEstornadores } = idsEstornadores.length
        ? await db.from("policiais").select("id,nome_guerra,posto_graduacao").in("id", idsEstornadores)
        : { data: [], error: null };
      if (erroEstornadores) throw erroEstornadores;
      const estornoConcessaoPorId = new Map((estornosConcessao || []).map((item) => [item.movimentacao_id, {
        quantidade_folgas: item.quantidade_folgas,
        ocorrido_em: item.ocorrido_em,
        justificativa: item.justificativa,
        responsavel: (estornadores || []).find((ator) => ator.id === item.estornado_por) || null,
      }]));
      const movimentacoesComAnexos=movimentacoesComFolga.map(item=>({...item,anexos_comprobatorios:anexosMovimentacaoPorId.get(item.id)||[],estorno_concessao:estornoConcessaoPorId.get(item.id)||null}));

      const saldo = movimentacoesAtivas.reduce((total, item) => {
        const horas = Number(item.horas || 0);

        if (item.tipo === "credito") return total + horas;
        if (item.tipo === "debito") return total - horas;
        if (item.tipo === "ajuste_zeragem") return total + horas;

        return total;
      }, 0);

      const folgasHistoricas = movimentacoesAtivas.reduce((total, item) => {
        if (item.tipo === "concessao_folga") {
          return total + Number(item.quantidade_folgas || 0);
        }

        if (item.tipo === "utilizacao_folga") {
          const quantidade = Number(item.quantidade_folgas || 0);
          return total - quantidade + (item.estorno ? quantidade : 0);
        }

        return total;
      }, 0);

      return respostaPrivada(res, 200, {
        movimentacoes: movimentacoesComAnexos,
        solicitacoes: solicitacoesComDetalhes,
        saldo: Number(saldo.toFixed(2)),
        folgas_disponiveis: policialId ? unidadesFolgaDisponiveis.length : Math.max(0, folgasHistoricas),
        folgas_disponiveis_lista: unidadesFolgaDisponiveis,
        permissoes: {
          editar_movimentacao: ["master", "p1"].includes(
            normalizarRole(usuario),
          ),
          excluir_movimentacao: ["master", "p1", "oficial"].includes(
            normalizarRole(usuario),
          ),
          estornar_utilizacao_folga: ["master", "oficial"].includes(
            normalizarRole(usuario),
          ),
          consultar_auditoria: normalizarRole(usuario) === "master",
        },
      });
    }

    if (req.method === "DELETE") {
      if (!["master", "p1", "oficial"].includes(normalizarRole(usuario))) {
        return respostaErro(
          res,
          403,
          "Apenas Master, P1 e Oficial podem excluir movimentações.",
        );
      }

      const body = req.body;

      const movimentacaoId = texto(
        body?.movimentacao_id || req.query?.movimentacao_id,
      );

      if (!movimentacaoId) {
        return respostaErro(res, 400, "Informe a movimentação a ser excluída.");
      }

      const justificativa = texto(body?.justificativa);
      if (justificativa.length > 2000) return respostaErro(res, 400, "A justificativa deve ter até 2.000 caracteres.");
      const { data: alvoMovimentacao, error: erroAlvoMovimentacao } = await db
        .from("banco_horas_movimentacoes")
        .select("id,tipo")
        .eq("id", movimentacaoId)
        .maybeSingle();
      if (erroAlvoMovimentacao) throw erroAlvoMovimentacao;
      if (!alvoMovimentacao) return respostaErro(res, 404, "Movimentação não encontrada.");

      if (alvoMovimentacao.tipo === "concessao_folga") {
        const { data, error } = await db.rpc("estornar_concessao_folga_banco_horas_v1", {
          p_actor_id: usuario.id,
          p_actor_role: normalizarRole(usuario),
          p_movimentacao_id: movimentacaoId,
          p_justificativa: justificativa || null,
        });
        if (error) {
          if (error.message?.includes("FOLGA_COM_RESERVA_OU_UTILIZACAO")) {
            return respostaErro(res, 409, "A concessão contém folga reservada, consumida ou sem conciliação histórica. Nenhuma unidade foi alterada.");
          }
          if (error.message?.includes("CONCESSAO_FOLGA_JA_ESTORNADA")) {
            return respostaErro(res, 409, "Esta concessão já foi estornada.");
          }
          if (error.message?.includes("CONCESSAO_FOLGA_SEM_UNIDADES_DISPONIVEIS")) {
            return respostaErro(res, 409, "Esta concessão não possui unidades disponíveis para estorno.");
          }
          if (error.message?.includes("MOVIMENTACAO_NAO_E_CONCESSAO_FOLGA")) {
            return respostaErro(res, 409, "A movimentação mudou de tipo. Atualize a tela e tente novamente.");
          }
          throw error;
        }
        if (!data) return respostaErro(res, 404, "Movimentação não encontrada.");
        return res.status(200).json({ ok: true, estornada: true, movimentacao_id: data });
      }

      const { data, error } = await db.rpc("excluir_movimentacao_banco_horas_audit_v1", {
        p_actor_id: usuario.id,
        p_actor_role: normalizarRole(usuario),
        p_movimentacao_id: movimentacaoId,
        p_justificativa: justificativa || null,
      });

      if (error) {
        if (error.message?.includes("CONCESSAO_FOLGA_DEVE_SER_ESTORNADA")) {
          return respostaErro(res, 409, "Concessões de folga devem ser estornadas para preservar o lançamento e a auditoria.");
        }
        if (error.message?.includes("FOLGA_COM_RESERVA_OU_UTILIZACAO")) {
          return respostaErro(res, 409, "A concessão possui folga reservada, utilizada ou sem conciliação histórica; a movimentação foi preservada.");
        }
        if (error.message?.includes("UTILIZACAO_FOLGA_CONTABIL_IMUTAVEL")) {
          return respostaErro(res, 409, "Uma utilização de folga não pode ser editada ou excluída; preserve o histórico contábil e solicite uma correção autorizada.");
        }
        throw error;
      }

      if (!data) {
        return respostaErro(res, 404, "Movimentação não encontrada.");
      }

      return res.status(200).json({
        sucesso: true,
        movimentacao_id: typeof data === "string" ? data : data.id,
      });
    }

    if (req.method === "POST") {
      const body = req.body;

      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return respostaErro(res, 400, "Dados inválidos.");
      }

      if (body.acao === "anexo_reservar") return await reservarAnexo(req, res, db, usuario);
      if (body.acao === "anexo_validar_upload") return await validarUploadAnexo(req, res, db, usuario);
      if (body.acao === "anexo_cancelar") return await cancelarAnexoPendente(req, res, db, usuario);
      if (body.acao === "concluir_solicitacao_sem_anexo") return await concluirSolicitacaoSemAnexo(req, res, db, usuario);
      if (body.acao === "movimentacao_anexo_reservar") return await reservarAnexoMovimentacao(req,res,db,usuario);
      if (body.acao === "movimentacao_anexo_validar_upload") return await validarUploadAnexoMovimentacao(req,res,db,usuario);
      if (body.acao === "cancelar_solicitacao") {
        if (usuario.modo_acesso !== "policial") {
          return respostaErro(res, 403, "Somente o modo Policial pode cancelar solicitações próprias.");
        }
        const solicitacaoId = texto(body.solicitacao_id);
        if (!validarUuid(solicitacaoId)) return respostaErro(res, 400, "Informe uma solicitação válida.");
        const { data, error } = await db.rpc("cancelar_solicitacao_banco_horas_v1", {
          p_solicitacao_id: solicitacaoId,
          p_actor_id: usuario.id,
        });
        if (error) {
          if (error.message?.includes("SOLICITACAO_NAO_ENCONTRADA")) return respostaErro(res, 404, "Solicitação não encontrada.");
          if (error.message?.includes("SOLICITACAO_NAO_PERTENCE_AO_POLICIAL")) return respostaErro(res, 403, "Você só pode cancelar solicitações próprias.");
          if (error.message?.includes("SOLICITACAO_NAO_PENDENTE")) return respostaErro(res, 409, "Somente solicitações pendentes podem ser canceladas.");
          throw error;
        }
        return res.status(200).json({ solicitacao: rpcLinha(data) });
      }

      if (body.acao === "movimentar") {
        if (!["master", "p1"].includes(normalizarRole(usuario))) {
          return respostaErro(
            res,
            403,
            "Apenas P1 e Master podem registrar movimentações.",
          );
        }

        const policialId = texto(body.policial_id);
        const tipo = texto(body.tipo);
        const horas = numeroPositivo(body.horas);
        const descricao = texto(body.descricao);

        const turno =
          body.turno == null || body.turno === ""
            ? null
            : texto(body.turno).toUpperCase();

        const turnoDescricao = texto(body.turno_descricao);

        if (
          !policialId ||
          !["credito", "debito"].includes(tipo) ||
          !horas ||
          !descricao ||
          (turno !== null && !["A", "B", "OUTRO"].includes(turno)) ||
          (turno === "OUTRO" && !turnoDescricao)
        ) {
          return respostaErro(
            res,
            400,
            "Informe policial, tipo, quantidade positiva de horas e o turno. Se escolher Outros, descreva o turno.",
          );
        }

        const { data, error } = await db.rpc("registrar_movimentacao_banco_horas_audit_v1", {
          p_actor_id: usuario.id,
          p_actor_role: normalizarRole(usuario),
          p_payload: {
            policial_id: policialId, tipo, horas, quantidade_folgas: 0,
            descricao, data_referencia: texto(body.data_referencia) || null,
            turno, turno_descricao: turno === "OUTRO" ? turnoDescricao : null,
          },
        });

        if (error) throw error;

        return res.status(201).json({ movimentacao: rpcLinha(data) });
      }

      if (body.acao === "conceder_folga") {
        if (!["master", "p1"].includes(normalizarRole(usuario))) {
          return respostaErro(
            res,
            403,
            "Apenas P1 e Master podem conceder folgas.",
          );
        }

        const policialId = texto(body.policial_id);
        const quantidade = Number(body.quantidade_folgas);
        const descricao = texto(body.descricao);

        if (
          !policialId ||
          !Number.isInteger(quantidade) ||
          quantidade <= 0 ||
          quantidade > 99 ||
          !descricao
        ) {
          return respostaErro(
            res,
            400,
            "Informe policial, quantidade inteira de folgas e a justificativa.",
          );
        }
        const chaveIdempotencia = texto(body.chave_idempotencia);
        if (!validarUuid(chaveIdempotencia)) return respostaErro(res,400,"A chave de envio da concessão é inválida.");
        let anexo = null;
        if (body.anexo_comprobatorio != null) {
          const arquivo=body.anexo_comprobatorio;
          const nome=nomeSeguroAnexoBancoHoras(arquivo?.nome_arquivo),mime=texto(arquivo?.mime_type),tamanho=Number(arquivo?.tamanho_bytes),sha256=texto(arquivo?.sha256).toLowerCase();
          const erroArquivo=validarMetadadosAnexoBancoHoras({nome,mime,tamanho});
          if(erroArquivo||!/^[0-9a-f]{64}$/.test(sha256))return respostaErro(res,400,erroArquivo||"O hash do comprovante é inválido.");
          anexo={nome_arquivo:nome,mime_type:mime,tamanho_bytes:tamanho,sha256};
        }
        const payload={policial_id:policialId,quantidade_folgas:quantidade,descricao,data_referencia:texto(body.data_referencia)||null};
        const hashIdempotencia=hashConteudoSolicitacaoBancoHoras(payload,anexo);
        const { data, error } = await db.rpc("conceder_folga_banco_horas_idempotente_v1", {
          p_actor_id: usuario.id,
          p_actor_role: normalizarRole(usuario),
          p_payload: payload,
          p_chave: chaveIdempotencia,
          p_hash: hashIdempotencia,
        });

        if (error?.message?.includes("IDEMPOTENCY_KEY_REUSED")) return respostaErro(res,409,"A chave de envio já foi usada com dados diferentes. Gere uma nova concessão.");
        if (error) throw error;

        return res.status(201).json({ movimentacao: rpcLinha(data) });
      }

      if (body.acao === "utilizar_folga") {
        if (!["master", "p1"].includes(normalizarRole(usuario))) {
          return respostaErro(
            res,
            403,
            "Apenas P1 e Master podem registrar utilização de folga.",
          );
        }

        const policialId = texto(body.policial_id);

        const dataReferencia = texto(body.data_referencia);

        const turno =
          body.turno == null || body.turno === ""
            ? null
            : texto(body.turno).toUpperCase();

        const turnoDescricao = texto(body.turno_descricao);
        const descricao = texto(body.descricao);
        // A v2 exige uma duração informativa. Ela não altera o saldo de horas:
        // a movimentação de utilização grava horas=0 e consome uma folga.
        // A/B e turno não informado usam 12h como valor convencional.
        const horasServico = turno === "A" || turno === "B" || turno === null
          ? 12
          : body.horas_servico == null || body.horas_servico === ""
            ? null
            : numeroPositivo(body.horas_servico);

        if (
          !policialId ||
          !/^\d{4}-\d{2}-\d{2}$/.test(dataReferencia) ||
          !descricao ||
          !horasServico ||
          (turno !== null && !["A", "B", "OUTRO"].includes(turno)) ||
          (turno === "OUTRO" && !turnoDescricao)
        ) {
          return respostaErro(
            res,
            400,
            "Informe policial, data, duração do serviço e justificativa. Para A/B ou turno não informado são consideradas 12 horas; se escolher Outros, informe a duração e descreva o turno.",
          );
        }

        const { data, error } = await db.rpc("utilizar_folga_banco_horas_audit_v1", {
          p_actor_id: usuario.id, p_actor_role: normalizarRole(usuario),
          p_policial_id: policialId, p_data_referencia: dataReferencia,
          p_horas_servico: horasServico, p_turno: turno,
          p_turno_descricao: turno === "OUTRO" ? turnoDescricao : null,
          p_descricao: descricao,
        });

        if (error) {
          if (error.message?.includes("FOLGA_INDISPONIVEL")) {
            return respostaErro(
              res,
              409,
              "O policial não possui folga de serviço disponível.",
            );
          }

          if (error.message?.includes("TURNO_DESCRICAO_OBRIGATORIA")) {
            return respostaErro(res, 400, "Descreva o outro turno.");
          }

          if (error.message?.includes("DADOS_FOLGA_INVALIDOS")) {
            return respostaErro(res, 400, "Informe uma duração de serviço válida para utilizar a folga.");
          }

          throw error;
        }

        return res.status(201).json({ movimentacao: rpcLinha(data) });
      }

      if (usuario.modo_acesso !== "policial") {
        return respostaErro(res, 403, "Solicitações pessoais do Banco de Horas estão disponíveis somente no modo Policial.");
      }

      const tipo = texto(body.tipo);

      const origemDispensa =
        tipo === "dispensa" ? texto(body.origem_dispensa) : null;
      const eDispensaFolga = tipo === "dispensa" && origemDispensa === "folga";

      const eFolga = tipo === "folga";
      const horas = eFolga ? 0 : numeroPositivo(body.horas_solicitadas);

      const quantidadeFolgas = eFolga ? Number(body.quantidade_folgas || 1) : 0;

      const dataFatoBeneficio = eFolga ? texto(body.data_fato_beneficio) : null;

      const dataServico = eFolga ? null : texto(body.data_servico);
      const turno = eFolga ? null : texto(body.turno).toUpperCase();
      const turnoDescricao = eFolga ? null : texto(body.turno_descricao);
      const turnoValido = ["A", "B", "OUTRO"].includes(turno)
        || (tipo === "dispensa" && origemDispensa === "banco_horas" && turno === "A+B");

      const justificativa = texto(body.justificativa);
      const ocorrencia = texto(body.numero_ocorrencia);

      const dadosValidos = eFolga
        ? TIPOS_SOLICITACAO.includes(tipo) &&
          Number.isInteger(quantidadeFolgas) &&
          quantidadeFolgas > 0 &&
          quantidadeFolgas <= 99 &&
          /^\d{4}-\d{2}-\d{2}$/.test(dataFatoBeneficio) &&
          !!justificativa &&
          !!ocorrencia
        : TIPOS_SOLICITACAO.includes(tipo) &&
          !!horas &&
          /^\d{4}-\d{2}-\d{2}$/.test(dataServico) &&
          turnoValido &&
          (turno !== "OUTRO" || !!turnoDescricao) &&
          !!justificativa;

      const erroCargaDispensa = tipo === "dispensa"
        ? validarCargaHorariaDispensa({ horas: body.horas_solicitadas, turno, origemDispensa })
        : "";

      if (!dadosValidos || erroCargaDispensa) {
        return respostaErro(
          res,
          400,
          erroCargaDispensa || (eFolga
            ? "Informe a quantidade de folgas, a data do fato gerador, a referência da ocorrência e a justificativa."
            : "Informe tipo, data do serviço, carga horária, turno e justificativa. A e B exigem 12 horas; A + B exige 24 horas e compensação pelo Banco de Horas; para outra duração, selecione Outros. Se escolher Outros, descreva o turno."),
        );
      }

      if (
        tipo === "dispensa" &&
        !["banco_horas", "folga"].includes(origemDispensa)
      ) {
        return respostaErro(
          res,
          400,
          "Informe se a dispensa será abatida do Banco de Horas ou de uma folga disponível.",
        );
      }

      if (tipo === "inclusao_horas" && !ocorrencia) {
        return respostaErro(
          res,
          400,
          "Informe a referência da ocorrência no livro.",
        );
      }

      if (body.protocolo_submissao !== 2) {
        return respostaErro(res, 426, "Esta versão do formulário não é compatível com o envio seguro. Atualize a página e tente novamente.");
      }
      const chaveIdempotencia = texto(body.chave_idempotencia);
      if (!validarUuid(chaveIdempotencia)) return respostaErro(res, 400, "A chave de envio da solicitação é inválida.");
      let metadadosAnexo = null;
      if (body.anexo_comprobatorio != null) {
        const anexo = body.anexo_comprobatorio;
        const nome = nomeSeguroAnexoBancoHoras(anexo?.nome_arquivo);
        const mime = texto(anexo?.mime_type);
        const tamanho = Number(anexo?.tamanho_bytes);
        const sha256 = texto(anexo?.sha256).toLowerCase();
        const erro = validarMetadadosAnexoBancoHoras({ nome, mime, tamanho });
        if (!permiteAnexoComprobatorioBancoHoras(tipo) || erro || !/^[0-9a-f]{64}$/.test(sha256)) return respostaErro(res, 400, erro || "Os dados do comprovante são inválidos para esta solicitação.");
        metadadosAnexo = { nome_arquivo: nome, mime_type: mime, tamanho_bytes: tamanho, sha256 };
      }
      const camposSolicitacao = {
        policial_id: usuario.id, tipo, origem_dispensa: origemDispensa,
        horas_solicitadas: horas, quantidade_folgas: quantidadeFolgas,
        data_fato_beneficio: dataFatoBeneficio, data_servico: dataServico,
        turno, turno_descricao: turno === "OUTRO" ? turnoDescricao : null,
        numero_ocorrencia: ocorrencia || null, justificativa,
      };
      const hashIdempotencia = hashConteudoSolicitacaoBancoHoras(camposSolicitacao, metadadosAnexo);
      const existente = await buscarSolicitacaoIdempotente(db, usuario.id, chaveIdempotencia);
      const repetida = respostaSolicitacaoRepetida(res, existente, hashIdempotencia);
      if (repetida) return repetida;

      if (eDispensaFolga) {
        const { data, error } = await db.rpc("solicitar_dispensa_folga_banco_horas_protocolo_v2", {
          p_actor_id: usuario.id,
          p_horas_solicitadas: horas,
          p_data_servico: dataServico,
          p_turno: turno,
          p_turno_descricao: turno === "OUTRO" ? turnoDescricao : null,
          p_justificativa: justificativa,
          p_numero_ocorrencia: ocorrencia || null,
          p_chave_idempotencia: chaveIdempotencia,
          p_hash_idempotencia: hashIdempotencia,
          p_protocolo_submissao: 2,
          p_anexo_submissao_pendente: Boolean(metadadosAnexo),
          p_anexo_submissao_sha256: metadadosAnexo?.sha256 || null,
        });
        if (error) {
          if (error.message?.includes("IDEMPOTENCY_KEY_REUSED")) return respostaErro(res,409,"A chave de envio já foi usada com dados diferentes. Gere uma nova solicitação.");
          if (error.message?.includes("FOLGA_INDISPONIVEL")) return respostaErro(res, 409, "O saldo de folgas foi reservado por outra solicitação. Atualize o Banco de Horas.");
          if (error.message?.includes("DADOS_DISPENSA_INVALIDOS")) return respostaErro(res, 400, "Os dados da dispensa são inválidos.");
          throw error;
        }
        return res.status(201).json({ solicitacao: rpcLinha(data) });
      }

      const { data, error } = await db
        .from("banco_horas_solicitacoes")
        .insert({
          ...camposSolicitacao,
          chave_idempotencia: chaveIdempotencia,
          hash_idempotencia: hashIdempotencia,
          anexo_submissao_pendente: Boolean(metadadosAnexo),
          anexo_submissao_sha256: metadadosAnexo?.sha256 || null,
        })
        .select("*")
        .single();

      if (error?.code === "23505") {
        const atual = await buscarSolicitacaoIdempotente(db, usuario.id, chaveIdempotencia);
        const resposta = respostaSolicitacaoRepetida(res, atual, hashIdempotencia);
        if (resposta) return resposta;
      }
      if (error?.code === "42703" || error?.code === "PGRST204") {
        return respostaErro(res, 503, "A sincronização segura do envio de comprovantes ainda não está instalada.");
      }
      if (error) throw error;
      const solicitacao = { ...data };
      delete solicitacao.chave_idempotencia;
      delete solicitacao.hash_idempotencia;
      return res.status(201).json({ solicitacao });
    }

    if (req.method === "PATCH") {
      const body = req.body;

      if (body?.acao === "estornar_utilizacao_folga") {
        if (!["master", "oficial"].includes(normalizarRole(usuario))) {
          return respostaErro(res, 403, "Apenas Master e Oficial podem estornar utilizações manuais de folga.");
        }
        const movimentacaoId = texto(body.movimentacao_id);
        const justificativa = texto(body.justificativa);
        if (!validarUuid(movimentacaoId)) {
          return respostaErro(res, 400, "Informe uma movimentação válida para o estorno.");
        }
        if (!justificativa || justificativa.length > 2000) {
          return respostaErro(res, 400, "Informe uma justificativa de até 2.000 caracteres para o estorno.");
        }

        const { data, error } = await db.rpc("estornar_utilizacao_folga_banco_horas_v1", {
          p_actor_id: usuario.id,
          p_actor_role: normalizarRole(usuario),
          p_movimentacao_id: movimentacaoId,
          p_justificativa: justificativa,
        });
        if (error) {
          if (error.message?.includes("BH_FOLGA_ESTORNO_ATOR_NAO_AUTORIZADO")) return respostaErro(res, 403, "Apenas Master e Oficial podem estornar utilizações manuais de folga.");
          if (error.message?.includes("BH_FOLGA_ESTORNO_MOVIMENTACAO_NAO_ENCONTRADA")) return respostaErro(res, 404, "Utilização de folga não encontrada.");
          if (error.message?.includes("BH_FOLGA_ESTORNO_UTILIZACAO_VINCULADA")) return respostaErro(res, 409, "Esta utilização está vinculada a uma dispensa deferida e deve seguir o fluxo administrativo próprio.");
          if (error.message?.includes("BH_FOLGA_ESTORNO_JA_REALIZADO")) return respostaErro(res, 409, "Esta utilização de folga já foi estornada.");
          if (error.message?.includes("BH_FOLGA_ESTORNO_UNIDADE_RESERVADA")) return respostaErro(res, 409, "A folga está vinculada a uma reserva ou dispensa; atualize o Banco de Horas antes de estornar.");
          if (error.message?.includes("BH_FOLGA_ESTORNO_TIPO_INVALIDO")) return respostaErro(res, 409, "Somente utilizações de folga podem ser estornadas por este fluxo.");
          if (error.message?.includes("BH_FOLGA_ESTORNO_UNIDADE_INCONSISTENTE") || error.message?.includes("BH_FOLGA_ESTORNO_MOVIMENTACAO_INCONSISTENTE")) return respostaErro(res, 409, "A folga não pode ser restabelecida com o estado atual do histórico.");
          if (error.message?.includes("BH_FOLGA_ESTORNO_DADOS_INVALIDOS")) return respostaErro(res, 400, "Os dados do estorno são inválidos.");
          throw error;
        }
        return respostaPrivada(res, 200, { sucesso: true, estorno: rpcLinha(data) });
      }

      if (body?.acao === "indicar_folga_dispensa") {
        if (!PERFIS_GESTAO.includes(normalizarRole(usuario)) || usuario.modo_acesso !== "administrativo") {
          return respostaErro(res, 403, "Somente a gestão no modo Administrativo pode indicar a folga da dispensa.");
        }
        const solicitacaoId = texto(body.solicitacao_id);
        const folgaUnidadeId = body.folga_unidade_id == null || body.folga_unidade_id === "" ? null : texto(body.folga_unidade_id);
        if (!validarUuid(solicitacaoId) || (folgaUnidadeId && !validarUuid(folgaUnidadeId))) {
          return respostaErro(res, 400, "Identificador da solicitação ou da folga inválido.");
        }
        const { data: solicitacaoEscopo, error: erroEscopo } = await db.from("banco_horas_solicitacoes")
          .select("id,policial_id").eq("id", solicitacaoId).maybeSingle();
        if (erroEscopo) throw erroEscopo;
        if (!solicitacaoEscopo) return respostaErro(res, 404, "Solicitação não encontrada.");
        const { data: policialEscopo, error: erroPolicialEscopo } = await db.from("policiais")
          .select("id").eq("id", solicitacaoEscopo.policial_id).eq("unidade", usuario.unidade).maybeSingle();
        if (erroPolicialEscopo) throw erroPolicialEscopo;
        if (!policialEscopo) return respostaErro(res, 404, "Solicitação não encontrada.");
        const { data, error } = await db.rpc("indicar_folga_dispensa_banco_horas_v1", {
          p_solicitacao_id: solicitacaoId,
          p_folga_unidade_id: folgaUnidadeId,
          p_ator_id: usuario.id,
        });
        if (error) {
          if (error.message?.includes("FOLGA_INDISPONIVEL")) return respostaErro(res, 409, "A folga não está mais disponível. Atualize a lista.");
          if (error.message?.includes("SOLICITACAO_NAO_PENDENTE")) return respostaErro(res, 409, "A solicitação já foi analisada.");
          if (error.message?.includes("ATOR_NAO_AUTORIZADO")) return respostaErro(res, 403, "Seu perfil não pode indicar a folga.");
          throw error;
        }
        return respostaPrivada(res, 200, { sucesso: true, reserva: rpcLinha(data) });
      }

      if (body?.acao === "editar_movimentacao") {
        if (!["master", "p1"].includes(normalizarRole(usuario))) {
          return respostaErro(
            res,
            403,
            "Apenas P1 e Master podem editar movimentações.",
          );
        }

        const movimentacaoId = texto(body.movimentacao_id);
        const tipo = texto(body.tipo);
        const eConcessaoFolga = tipo === "concessao_folga";
        const horas = eConcessaoFolga ? 0 : numeroPositivo(body.horas);

        const quantidadeFolgas = eConcessaoFolga
          ? Number(body.quantidade_folgas)
          : 0;

        const descricao = texto(body.descricao);

        const dataReferencia =
          body.data_referencia == null || body.data_referencia === ""
            ? null
            : texto(body.data_referencia);

        const turno =
          body.turno == null || body.turno === ""
            ? null
            : texto(body.turno).toUpperCase();

        const turnoDescricao = texto(body.turno_descricao);

        const dadosValidos = eConcessaoFolga
          ? Number.isInteger(quantidadeFolgas) &&
            quantidadeFolgas > 0 &&
            quantidadeFolgas <= 99 &&
            !!descricao &&
            (turno === null || turno === "")
          : !!horas &&
            ["credito", "debito"].includes(tipo) &&
            !!descricao &&
            (turno === null || ["A", "B", "OUTRO"].includes(turno)) &&
            (turno !== "OUTRO" || !!turnoDescricao);

        if (!movimentacaoId || !dadosValidos) {
          return respostaErro(
            res,
            400,
            eConcessaoFolga
              ? "Informe a quantidade de folgas e a descrição da concessão."
              : "Informe tipo, quantidade positiva de horas, descrição e turno válido.",
          );
        }

        const justificativa = texto(body.justificativa);
        if (justificativa.length > 2000) return respostaErro(res, 400, "A justificativa deve ter até 2.000 caracteres.");
        const { data, error } = await db.rpc("editar_movimentacao_banco_horas_audit_v1", {
          p_actor_id: usuario.id, p_actor_role: normalizarRole(usuario),
          p_movimentacao_id: movimentacaoId,
          p_payload: {
            tipo, horas, quantidade_folgas: eConcessaoFolga ? quantidadeFolgas : 0,
            descricao, data_referencia: dataReferencia,
            turno: eConcessaoFolga ? null : turno,
            turno_descricao: eConcessaoFolga ? null : turno === "OUTRO" ? turnoDescricao : null,
          },
          p_justificativa: justificativa || null,
        });

        if (error) {
          if (error.message?.includes("CONCESSAO_FOLGA_ESTORNADA_IMUTAVEL")) {
            return respostaErro(res, 409, "Uma concessão estornada é imutável; o lançamento e o saldo histórico foram preservados.");
          }
          if (error.message?.includes("FOLGA_COM_RESERVA_OU_UTILIZACAO")) {
            return respostaErro(res, 409, "A concessão possui folga reservada, utilizada ou sem conciliação histórica; a movimentação foi preservada.");
          }
          if (error.message?.includes("UTILIZACAO_FOLGA_CONTABIL_IMUTAVEL")) {
            return respostaErro(res, 409, "Uma utilização de folga não pode ser editada ou excluída; preserve o histórico contábil e solicite uma correção autorizada.");
          }
          throw error;
        }

        const movimentacaoAtualizada = rpcLinha(data);
        if (!movimentacaoAtualizada) {
          return respostaErro(res, 404, "Movimentação não encontrada.");
        }

        return res.status(200).json({
          sucesso: true,
          movimentacao: movimentacaoAtualizada,
        });
      }

      if (!gestor) {
        return respostaErro(
          res,
          403,
          "Apenas P1 e Master podem analisar solicitações.",
        );
      }

      const solicitacaoId = texto(body?.solicitacao_id);
      const status = texto(body?.status);
      const parecer = texto(body?.parecer);

      if (!solicitacaoId || !["deferida", "indeferida"].includes(status)) {
        return respostaErro(
          res,
          400,
          "Informe a solicitação e o resultado da análise.",
        );
      }

      if (status === "indeferida" && !parecer) {
        return respostaErro(res, 400, "Informe o motivo do indeferimento.");
      }

      // Também fecha o intervalo entre deploy do código e instalação da
      // migration: sem a coluna, a API não encaminha uma decisão à RPC legada.
      const { data: submissao, error: erroSubmissao } = await db
        .from("banco_horas_solicitacoes")
        .select("id,anexo_submissao_pendente")
        .eq("id", solicitacaoId)
        .maybeSingle();
      if (erroSubmissao) {
        if (erroSubmissao.code === "42703" || erroSubmissao.code === "PGRST204") {
          return respostaErro(res, 503, "A sincronização segura das submissões ainda não está instalada.");
        }
        throw erroSubmissao;
      }
      if (!submissao) return respostaErro(res, 404, "Solicitação não encontrada.");
      if (submissao.anexo_submissao_pendente !== false) {
        return respostaErro(res, 409, "A solicitação ainda não está liberada para análise.");
      }

      const { data, error } = await db.rpc(
        "analisar_solicitacao_banco_horas_v3",
        {
          p_solicitacao_id: solicitacaoId,
          p_status: status,
          p_parecer: parecer || null,
          p_analisada_por: usuario.id,
        },
      );

      if (error) {
        if (error.message?.includes("SUBMISSAO_ANEXO_INCOMPLETA")) {
          return respostaErro(res, 409, "A solicitação ainda está concluindo o envio do comprovante e não pode ser analisada.");
        }
        if (error.message?.includes("SOLICITACAO_NAO_PENDENTE")) {
          return respostaErro(
            res,
            409,
            "Esta solicitação já foi analisada ou não está pendente.",
          );
        }

        if (error.message?.includes("SOLICITACAO_NAO_ENCONTRADA")) {
          return respostaErro(res, 404, "Solicitação não encontrada.");
        }

        if (error.message?.includes("PARECER_OBRIGATORIO")) {
          return respostaErro(res, 400, "Informe o motivo do indeferimento.");
        }

        if (error.message?.includes("FOLGA_INDISPONIVEL")) {
          return respostaErro(
            res,
            409,
            "A folga disponível já foi utilizada ou não está mais disponível.",
          );
        }

        throw error;
      }

      return res.status(200).json({ solicitacao: data });
    }

    res.setHeader("Allow", "GET, POST, PATCH, DELETE");

    return respostaErro(res, 405, "Método não permitido.");
  } catch (error) {
    if (error?.status === 503) {
      return respostaPrivada(res, 503, { error: error.message || "A estrutura de anexos não está disponível." });
    }
    console.error("Erro na API do Banco de Horas:", error);

    return respostaErro(
      res,
      500,
      "Não foi possível concluir a operação do Banco de Horas.",
    );
  }
}
