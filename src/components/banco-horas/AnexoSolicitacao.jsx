import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Eye, FileText, Upload, X } from "lucide-react";
import { enviarAnexoSolicitacaoBancoHoras } from "../../services/bancoHorasAnexos.js";
import { validarMetadadosAnexoBancoHoras } from "../../utils/bancoHorasAnexos.js";

async function carregarArquivo(anexoId, visualizar) {
  const query = new URLSearchParams({ acao: "anexo_arquivo", id: anexoId });
  if (visualizar) query.set("visualizar", "1");
  const response = await fetch(`/api/banco-horas?${query}`, {
    credentials: "include",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || "O comprovante está indisponível.");
  }
  return URL.createObjectURL(await response.blob());
}

export default function AnexoSolicitacao({ anexo, solicitacaoId, permitirEnvio = false, aoAtualizar }) {
  const [arquivoSelecionado, setArquivoSelecionado] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [progresso, setProgresso] = useState(0);
  const [erro, setErro] = useState("");
  const [modal, setModal] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [blobUrl, setBlobUrl] = useState("");
  const requisicaoAtual = useRef(0);

  useEffect(() => () => {
    if (blobUrl) URL.revokeObjectURL(blobUrl);
  }, [blobUrl]);

  const fecharVisualizacao = useCallback(() => {
    requisicaoAtual.current += 1;
    setModal(false);
    setCarregando(false);
    setBlobUrl("");
  }, []);

  useEffect(() => {
    if (!modal) return undefined;
    const fecharComEscape = (event) => {
      if (event.key === "Escape") fecharVisualizacao();
    };
    window.addEventListener("keydown", fecharComEscape);
    return () => window.removeEventListener("keydown", fecharComEscape);
  }, [modal, fecharVisualizacao]);

  const selecionarArquivo = (arquivo) => {
    setErro("");
    if (!arquivo) return;
    if (anexo?.estado === "REJEITADO"
      && (arquivo.name !== anexo.nome_arquivo || arquivo.type !== anexo.mime_type || Number(arquivo.size) !== Number(anexo.tamanho_bytes))) {
      setArquivoSelecionado(null);
      setErro("Para retomar o envio, selecione o mesmo arquivo informado anteriormente.");
      return;
    }
    const mensagem = validarMetadadosAnexoBancoHoras({ nome: arquivo.name, mime: arquivo.type, tamanho: arquivo.size });
    if (mensagem) {
      setArquivoSelecionado(null);
      setErro(mensagem);
      return;
    }
    setArquivoSelecionado(arquivo);
  };

  const enviar = async () => {
    if (!solicitacaoId || !arquivoSelecionado || enviando) return;
    setEnviando(true);
    setErro("");
    setProgresso(0);
    try {
      await enviarAnexoSolicitacaoBancoHoras({
        solicitacaoId,
        arquivo: arquivoSelecionado,
        onProgress: setProgresso,
      });
      setArquivoSelecionado(null);
      await aoAtualizar?.();
    } catch (error) {
      setErro(error.message || "Não foi possível enviar o comprovante.");
    } finally {
      setEnviando(false);
    }
  };

  const abrirArquivo = async (visualizar) => {
    if (!anexo?.id) return;
    const id = ++requisicaoAtual.current;
    setErro("");
    if (visualizar) {
      setModal(true);
      setCarregando(true);
    }
    try {
      const url = await carregarArquivo(anexo.id, visualizar);
      if (id !== requisicaoAtual.current) {
        URL.revokeObjectURL(url);
        return;
      }
      if (visualizar) setBlobUrl(url);
      else {
        const link = document.createElement("a");
        link.href = url;
        link.download = anexo.nome_arquivo || "comprovante";
        link.rel = "noopener noreferrer";
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
    } catch (error) {
      if (id === requisicaoAtual.current) {
        setErro(error.message || "Não foi possível acessar o comprovante.");
        if (visualizar) setModal(true);
      }
    } finally {
      if (id === requisicaoAtual.current && visualizar) setCarregando(false);
    }
  };

  const permiteRetomar = permitirEnvio && solicitacaoId
    && (!anexo || ["PENDENTE_UPLOAD", "REJEITADO"].includes(anexo.estado));

  return (
    <div className="space-y-2">
      {anexo?.estado === "DISPONIVEL" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
          <div className="flex min-w-0 items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <FileText aria-hidden="true" className="h-4 w-4 shrink-0 text-blue-600" />
            <span className="break-all">{anexo.nome_arquivo || "Comprovante"}</span>
            <span className="shrink-0 text-xs text-slate-500">({(Number(anexo.tamanho_bytes || 0) / (1024 * 1024)).toFixed(2)} MiB)</span>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => abrirArquivo(true)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200">
              <Eye aria-hidden="true" className="h-4 w-4" /> Visualizar
            </button>
            <button type="button" onClick={() => abrirArquivo(false)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200">
              <Download aria-hidden="true" className="h-4 w-4" /> Baixar
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
            <FileText aria-hidden="true" className="h-4 w-4 shrink-0" />
            {!anexo ? "Nenhum comprovante anexado" : anexo.estado === "PENDENTE_UPLOAD" ? "Envio do comprovante incompleto" : anexo.estado === "REJEITADO" ? "Comprovante não validado; tente novamente com o mesmo arquivo" : anexo.estado === "CANCELADO" ? "Envio cancelado; nenhum comprovante foi anexado" : "Comprovante indisponível"}
          </p>
          {permiteRetomar && anexo?.estado !== "CANCELADO" && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200">
                <Upload aria-hidden="true" className="h-4 w-4" /> {anexo ? "Selecionar novamente" : "Anexar comprovante"}
                <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" className="sr-only" disabled={enviando} onChange={(event) => { selecionarArquivo(event.target.files?.[0]); event.target.value = ""; }} />
              </label>
              {arquivoSelecionado && <span className="max-w-full break-all text-xs text-slate-600 dark:text-slate-300">{arquivoSelecionado.name}</span>}
              {arquivoSelecionado && <button type="button" onClick={enviar} disabled={enviando} aria-live="polite" className="inline-flex min-h-9 items-center rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{enviando ? `Enviando ${progresso}%` : "Enviar comprovante"}</button>}
            </div>
          )}
        </div>
      )}
      {erro && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{erro}</p>}
      {modal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/75 p-3 sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) fecharVisualizacao(); }}>
          <section role="dialog" aria-modal="true" aria-label="Visualização do comprovante" className="flex max-h-[95vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <header className="flex items-center justify-between gap-3 border-b border-slate-200 p-3 dark:border-slate-700">
              <h2 className="min-w-0 truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{anexo.nome_arquivo || "Comprovante"}</h2>
              <button type="button" onClick={fecharVisualizacao} aria-label="Fechar visualização" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"><X aria-hidden="true" className="h-5 w-5" /></button>
            </header>
            <div className="flex min-h-[55vh] items-center justify-center overflow-auto bg-slate-100 p-2 dark:bg-slate-950 sm:min-h-[70vh]">
              {carregando ? <p role="status" className="text-sm text-slate-600 dark:text-slate-300">Carregando comprovante...</p> : erro ? <p role="alert" className="max-w-lg text-center text-sm text-rose-700 dark:text-rose-300">{erro}</p> : anexo.mime_type === "application/pdf" ? <iframe title="Comprovante PDF" src={blobUrl} sandbox="" referrerPolicy="no-referrer" className="h-[75vh] w-full rounded-lg bg-white" /> : <img src={blobUrl} alt="Comprovante enviado" referrerPolicy="no-referrer" className="max-h-[78vh] max-w-full object-contain" />}
            </div>
            {anexo.mime_type === "application/pdf" && <p className="px-4 pb-3 text-xs text-slate-500">O PDF é aberto em quadro isolado. Se não renderizar no navegador, use Baixar.</p>}
          </section>
        </div>
      )}
    </div>
  );
}
