import { sha256ArquivoBancoHoras, validarMetadadosAnexoBancoHoras } from "../utils/bancoHorasAnexos.js";

async function postAcaoAnexoBancoHoras(acao, dados) {
  const response = await fetch("/api/banco-horas", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ acao, ...dados }),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error || "Não foi possível processar o documento.");
  return json;
}

function putArquivoAssinado(url, arquivo, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("apikey", import.meta.env?.VITE_SUPABASE_ANON_KEY || "");
    xhr.setRequestHeader("Content-Type", arquivo.type);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.setRequestHeader("cache-control", "3600");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error("O armazenamento recusou o envio. Tente novamente."));
    };
    xhr.onerror = () => reject(new Error("Falha de rede durante o envio do documento."));
    xhr.onabort = () => reject(new Error("O envio do documento foi interrompido."));
    xhr.send(arquivo);
  });
}

export async function enviarAnexoSolicitacaoBancoHoras({ solicitacaoId, arquivo, sha256, onProgress }) {
  const validacao = validarMetadadosAnexoBancoHoras({ nome: arquivo?.name, mime: arquivo?.type, tamanho: arquivo?.size });
  if (validacao) throw new Error(validacao);
  const hash = sha256 || await sha256ArquivoBancoHoras(arquivo);
  if (!/^[0-9a-f]{64}$/i.test(hash)) throw new Error("Não foi possível verificar a integridade do arquivo.");

  const reserva = await postAcaoAnexoBancoHoras("anexo_reservar", {
    solicitacao_id: solicitacaoId,
    nome_arquivo: arquivo.name,
    mime_type: arquivo.type,
    tamanho_bytes: arquivo.size,
    sha256: hash.toLowerCase(),
  });
  if (reserva.ja_disponivel) return reserva.anexo;

  try {
    await putArquivoAssinado(reserva.signed_url, arquivo, onProgress);
  } catch (erroEnvio) {
    // A conexão pode cair depois que o Storage recebeu todos os bytes.
    // A validação no servidor torna a repetição segura e evita reenviar o registro.
    try {
      const confirmado = await postAcaoAnexoBancoHoras("anexo_validar_upload", {
        solicitacao_id: solicitacaoId,
        anexo_id: reserva.anexo.id,
      });
      return confirmado.anexo;
    } catch {
      throw erroEnvio;
    }
  }

  onProgress?.(100);
  const validado = await postAcaoAnexoBancoHoras("anexo_validar_upload", {
    solicitacao_id: solicitacaoId,
    anexo_id: reserva.anexo.id,
  });
  return validado.anexo;
}

export function cancelarAnexoPendenteBancoHoras(solicitacaoId) {
  return postAcaoAnexoBancoHoras("anexo_cancelar", { solicitacao_id: solicitacaoId });
}

export async function enviarAnexoMovimentacaoBancoHoras({ movimentacaoId, arquivo, onProgress }) {
  const validacao=validarMetadadosAnexoBancoHoras({nome:arquivo?.name,mime:arquivo?.type,tamanho:arquivo?.size});
  if(validacao)throw new Error(validacao);
  const sha256=await sha256ArquivoBancoHoras(arquivo);
  const reserva=await postAcaoAnexoBancoHoras("movimentacao_anexo_reservar",{movimentacao_id:movimentacaoId,nome_arquivo:arquivo.name,mime_type:arquivo.type,tamanho_bytes:arquivo.size,sha256});
  if(reserva.ja_disponivel)return reserva.anexo;
  let erroEnvio;
  try{await putArquivoAssinado(reserva.signed_url,arquivo,onProgress);}catch(error){erroEnvio=error;}
  const validado=await postAcaoAnexoBancoHoras("movimentacao_anexo_validar_upload",{movimentacao_id:movimentacaoId});
  if(erroEnvio&&!validado.anexo)throw erroEnvio;
  onProgress?.(100);
  return validado.anexo;
}
