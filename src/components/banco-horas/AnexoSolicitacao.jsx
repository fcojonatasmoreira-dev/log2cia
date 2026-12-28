import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Eye, FileText, LoaderCircle, Minus, Plus, Upload, X } from "lucide-react";
import ProcessamentoOverlay from "../ui/ProcessamentoOverlay.jsx";
import { enviarAnexoSolicitacaoBancoHoras } from "../../services/bancoHorasAnexos.js";
import { validarMetadadosAnexoBancoHoras } from "../../utils/bancoHorasAnexos.js";

async function carregarArquivo(anexoId, visualizar = true) {
  const query = new URLSearchParams({ acao: "anexo_arquivo", id: anexoId });
  if (visualizar) query.set("visualizar", "1");
  const response = await fetch(`/api/banco-horas?${query}`, {
    credentials: "include",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || "O comprovante está indisponível ou a sessão expirou.");
  }
  const blob = await response.blob();
  if (!blob.size) throw new Error("O comprovante recebido está vazio.");
  return blob;
}

function baixarBlob(blob, nomeArquivo) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = nomeArquivo || "comprovante";
  link.rel = "noopener noreferrer";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function VisualizadorPdf({ arquivo }) {
  const canvasRef = useRef(null);
  const [documento, setDocumento] = useState(null);
  const [totalPaginas, setTotalPaginas] = useState(0);
  const [pagina, setPagina] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [carregando, setCarregando] = useState(true);
  const [renderizado, setRenderizado] = useState(null);
  const [erro, setErro] = useState("");
  const [erroPagina, setErroPagina] = useState(null);

  useEffect(() => {
    let ativo = true;
    let loadingTask;
    let pdfjs;
    void (async () => {
      try {
        pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
        const dados = new Uint8Array(await arquivo.arrayBuffer());
        loadingTask = pdfjs.getDocument({
          data: dados,
          enableScripting: false,
          isEvalSupported: false,
          maxImageSize: 16_777_216,
          useWorkerFetch: false,
        });
        const pdf = await loadingTask.promise;
        if (!ativo) {
          await pdf.destroy();
          return;
        }
        setDocumento(pdf);
        setTotalPaginas(pdf.numPages);
      } catch {
        if (ativo) setErro("Não foi possível abrir este PDF. Baixe o arquivo para tentar novamente.");
      } finally {
        if (ativo) setCarregando(false);
      }
    })();

    return () => {
      ativo = false;
      if (loadingTask) void loadingTask.destroy();
    };
  }, [arquivo]);

  useEffect(() => {
    if (!documento) return undefined;
    let ativo = true;
    let renderTask;
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        const page = await documento.getPage(pagina);
        if (!ativo) return;
        const viewport = page.getViewport({ scale: zoom });
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        const pixelWidth = Math.ceil(viewport.width * pixelRatio);
        const pixelHeight = Math.ceil(viewport.height * pixelRatio);
        if (!Number.isFinite(pixelWidth) || !Number.isFinite(pixelHeight)
          || pixelWidth > 8192 || pixelHeight > 8192 || pixelWidth * pixelHeight > 16_777_216) {
          throw new Error("PDF_PAGE_TOO_LARGE");
        }
        const canvas = canvasRef.current;
        if (!canvas) return;
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("PDF_CANVAS_UNAVAILABLE");
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        renderTask = page.render({
          canvasContext: context,
          viewport,
          transform: pixelRatio === 1 ? null : [pixelRatio, 0, 0, pixelRatio, 0, 0],
          annotationMode: pdfjs.AnnotationMode.DISABLE,
          intent: "display",
        });
        await renderTask.promise;
        if (ativo) setRenderizado({ documento, pagina, zoom });
      } catch (renderError) {
        if (ativo && renderError?.name !== "RenderingCancelledException") {
          setErroPagina({
            documento,
            pagina,
            zoom,
            mensagem: renderError?.message === "PDF_PAGE_TOO_LARGE"
              ? "Esta página excede o limite de visualização. Baixe o PDF para acessá-la."
              : "Não foi possível renderizar esta página do PDF. Baixe o arquivo para tentar novamente.",
          });
        }
      }
    })();
    return () => {
      ativo = false;
      renderTask?.cancel();
    };
  }, [documento, pagina, zoom]);

  const renderizando = Boolean(documento && renderizado?.documento !== documento
    || documento && renderizado?.pagina !== pagina
    || documento && renderizado?.zoom !== zoom)
    && !(erroPagina?.documento === documento && erroPagina?.pagina === pagina && erroPagina?.zoom === zoom);
  const erroPaginaAtual = erroPagina?.documento === documento && erroPagina?.pagina === pagina && erroPagina?.zoom === zoom
    ? erroPagina.mensagem
    : "";

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      {documento && (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800">
          <button type="button" onClick={() => setPagina((atual) => Math.max(1, atual - 1))} disabled={pagina <= 1} className="rounded-lg border border-slate-300 p-2 text-slate-700 disabled:opacity-40 dark:border-slate-600 dark:text-slate-100" aria-label="Página anterior"><span aria-hidden="true">‹</span></button>
          <span className="min-w-24 text-center text-sm text-slate-700 dark:text-slate-100" aria-live="polite">Página {pagina} de {totalPaginas}</span>
          <button type="button" onClick={() => setPagina((atual) => Math.min(totalPaginas, atual + 1))} disabled={pagina >= totalPaginas} className="rounded-lg border border-slate-300 p-2 text-slate-700 disabled:opacity-40 dark:border-slate-600 dark:text-slate-100" aria-label="Próxima página"><span aria-hidden="true">›</span></button>
          <span className="mx-1 h-6 border-l border-slate-200 dark:border-slate-600" />
          <button type="button" onClick={() => setZoom((atual) => Math.max(0.5, Number((atual - 0.25).toFixed(2))))} disabled={zoom <= 0.5} className="rounded-lg border border-slate-300 p-2 text-slate-700 disabled:opacity-40 dark:border-slate-600 dark:text-slate-100" aria-label="Diminuir zoom"><Minus aria-hidden="true" className="h-4 w-4" /></button>
          <span className="min-w-12 text-center text-xs text-slate-600 dark:text-slate-300">{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom((atual) => Math.min(2, Number((atual + 0.25).toFixed(2))))} disabled={zoom >= 2} className="rounded-lg border border-slate-300 p-2 text-slate-700 disabled:opacity-40 dark:border-slate-600 dark:text-slate-100" aria-label="Aumentar zoom"><Plus aria-hidden="true" className="h-4 w-4" /></button>
        </div>
      )}
      <div className="flex min-h-[50vh] flex-1 items-start justify-center overflow-auto bg-slate-100 p-2 sm:min-h-[62vh] dark:bg-slate-950">
        {carregando ? (
          <p role="status" className="m-auto inline-flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300"><LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin" />Carregando PDF...</p>
        ) : erro ? (
          <p role="alert" className="m-auto max-w-lg text-center text-sm text-rose-700 dark:text-rose-300">{erro}</p>
        ) : erroPaginaAtual ? (
          <p role="alert" className="m-auto max-w-lg text-center text-sm text-rose-700 dark:text-rose-300">{erroPaginaAtual}</p>
        ) : (
          <div className="relative flex max-w-full justify-center">
            <canvas ref={canvasRef} aria-label={`Página ${pagina} de ${totalPaginas} do comprovante PDF`} className="max-w-full bg-white shadow-md" />
            {renderizando && <div className="absolute inset-0 flex items-center justify-center bg-white/75 text-sm text-slate-600" role="status"><LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin" /><span className="sr-only">Renderizando página...</span></div>}
          </div>
        )}
      </div>
    </div>
  );
}

export default function AnexoSolicitacao({ anexo, solicitacaoId, permitirEnvio = false, submissaoAnexoPendente = false, aoAtualizar, aoConcluirSemComprovante }) {
  const [arquivoSelecionado, setArquivoSelecionado] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [concluindoSemAnexo, setConcluindoSemAnexo] = useState(false);
  const [baixando, setBaixando] = useState(false);
  const [progresso, setProgresso] = useState(0);
  const [erro, setErro] = useState("");
  const [modal, setModal] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [arquivoVisualizado, setArquivoVisualizado] = useState(null);
  const [imagemUrl, setImagemUrl] = useState("");
  const imagemUrlRef = useRef("");
  const requisicaoAtual = useRef(0);
  const envioAtivoRef = useRef(false);
  const modalRef = useRef(null);
  const fecharRef = useRef(null);
  const focoAnteriorRef = useRef(null);

  useEffect(() => () => {
    if (imagemUrlRef.current) URL.revokeObjectURL(imagemUrlRef.current);
  }, []);

  const fecharVisualizacao = useCallback(() => {
    requisicaoAtual.current += 1;
    setModal(false);
    setCarregando(false);
    setArquivoVisualizado(null);
    if (imagemUrlRef.current) URL.revokeObjectURL(imagemUrlRef.current);
    imagemUrlRef.current = "";
    setImagemUrl("");
  }, []);

  useEffect(() => {
    if (!modal) return undefined;
    const anterior = focoAnteriorRef.current;
    fecharRef.current?.focus();
    const bloquearFundo = document.body.style.overflow;
    const paginaFundo = anterior?.closest?.("main");
    const inertAnterior = paginaFundo?.inert;
    const ariaAnterior = paginaFundo?.getAttribute("aria-hidden");
    if (paginaFundo) {
      paginaFundo.inert = true;
      paginaFundo.setAttribute("aria-hidden", "true");
    }
    document.body.style.overflow = "hidden";
    const controlarTeclado = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        fecharVisualizacao();
        return;
      }
      if (event.key !== "Tab") return;
      const alvos = modalRef.current?.querySelectorAll("button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])") || [];
      if (!alvos.length) {
        event.preventDefault();
        modalRef.current?.focus();
        return;
      }
      const primeiro = alvos[0];
      const ultimo = alvos[alvos.length - 1];
      if (event.shiftKey && document.activeElement === primeiro) {
        event.preventDefault();
        ultimo.focus();
      } else if (!event.shiftKey && document.activeElement === ultimo) {
        event.preventDefault();
        primeiro.focus();
      }
    };
    document.addEventListener("keydown", controlarTeclado);
    return () => {
      document.removeEventListener("keydown", controlarTeclado);
      document.body.style.overflow = bloquearFundo;
      if (paginaFundo) {
        paginaFundo.inert = inertAnterior;
        if (ariaAnterior === null) paginaFundo.removeAttribute("aria-hidden");
        else paginaFundo.setAttribute("aria-hidden", ariaAnterior);
      }
      anterior?.focus?.();
    };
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
    if (!solicitacaoId || !arquivoSelecionado || envioAtivoRef.current) return;
    envioAtivoRef.current = true;
    setEnviando(true);
    setErro("");
    setProgresso(0);
    try {
      await enviarAnexoSolicitacaoBancoHoras({ solicitacaoId, arquivo: arquivoSelecionado, onProgress: setProgresso });
      setArquivoSelecionado(null);
      await aoAtualizar?.();
    } catch (error) {
      setErro(error.message || "Não foi possível enviar o comprovante.");
    } finally {
      envioAtivoRef.current = false;
      setEnviando(false);
    }
  };

  const concluirSemComprovante = async () => {
    if (!solicitacaoId || !submissaoAnexoPendente || envioAtivoRef.current) return;
    if (!window.confirm("Concluir esta solicitação sem comprovante? A solicitação será liberada para análise e o arquivo reservado, se houver, não poderá ser retomado.")) return;
    envioAtivoRef.current = true;
    setConcluindoSemAnexo(true);
    setErro("");
    try {
      const response = await fetch("/api/banco-horas", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acao: "concluir_solicitacao_sem_anexo", solicitacao_id: solicitacaoId }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Não foi possível concluir sem comprovante.");
      setArquivoSelecionado(null);
      await aoConcluirSemComprovante?.();
      await aoAtualizar?.();
    } catch (error) {
      setErro(error.message || "Não foi possível concluir sem comprovante.");
    } finally {
      envioAtivoRef.current = false;
      setConcluindoSemAnexo(false);
    }
  };

  const abrirArquivo = async () => {
    if (!anexo?.id) return;
    focoAnteriorRef.current = document.activeElement;
    const id = ++requisicaoAtual.current;
    setErro("");
    setArquivoVisualizado(null);
    if (imagemUrlRef.current) URL.revokeObjectURL(imagemUrlRef.current);
    imagemUrlRef.current = "";
    setImagemUrl("");
    setModal(true);
    setCarregando(true);
    try {
      const blob = await carregarArquivo(anexo.id);
      if (id !== requisicaoAtual.current) return;
      if (blob.type && blob.type !== anexo.mime_type) throw new Error("O tipo do comprovante recebido não corresponde ao documento registrado.");
      if (anexo.mime_type !== "application/pdf") {
        imagemUrlRef.current = URL.createObjectURL(blob);
        setImagemUrl(imagemUrlRef.current);
      }
      setArquivoVisualizado(blob);
    } catch (error) {
      if (id === requisicaoAtual.current) setErro(error.message || "Não foi possível acessar o comprovante.");
    } finally {
      if (id === requisicaoAtual.current) setCarregando(false);
    }
  };

  const baixarArquivo = async () => {
    if (!anexo?.id || baixando) return;
    setBaixando(true);
    setErro("");
    try {
      const blob = await carregarArquivo(anexo.id, false);
      if (blob.type && blob.type !== anexo.mime_type) throw new Error("O tipo do comprovante recebido não corresponde ao documento registrado.");
      baixarBlob(blob, anexo.nome_arquivo);
    } catch (error) {
      setErro(error.message || "Não foi possível baixar o comprovante.");
    } finally {
      setBaixando(false);
    }
  };

  const permiteRetomar = permitirEnvio && solicitacaoId
    && (!anexo || ["PENDENTE_UPLOAD", "REJEITADO"].includes(anexo.estado));

  return (
    <div className="space-y-2">
      {anexo?.estado === "DISPONIVEL" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-100 bg-blue-50/60 p-3 dark:border-slate-700 dark:bg-slate-800/60">
          <div className="flex min-w-0 items-center gap-2 text-sm text-slate-700 dark:text-slate-100">
            <FileText aria-hidden="true" className="h-4 w-4 shrink-0 text-blue-600" />
            <span className="break-all">{anexo.nome_arquivo || "Comprovante"}</span>
            <span className="shrink-0 text-xs text-slate-500">({(Number(anexo.tamanho_bytes || 0) / (1024 * 1024)).toFixed(2)} MiB)</span>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={abrirArquivo} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-blue-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-700"><Eye aria-hidden="true" className="h-4 w-4" /> Visualizar</button>
            <button type="button" onClick={baixarArquivo} disabled={baixando} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-blue-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-700"><Download aria-hidden="true" className="h-4 w-4" /> {baixando ? "Baixando..." : "Baixar"}</button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <p className={`flex items-center gap-2 text-sm ${submissaoAnexoPendente ? "font-semibold text-amber-700 dark:text-amber-300" : "text-slate-500 dark:text-slate-300"}`}><FileText aria-hidden="true" className="h-4 w-4 shrink-0" />{submissaoAnexoPendente ? "A solicitação aguarda o comprovante e ainda não está disponível para análise." : !anexo ? "Nenhum comprovante anexado" : anexo.estado === "PENDENTE_UPLOAD" ? "Envio do comprovante incompleto" : anexo.estado === "REJEITADO" ? "Comprovante não validado; tente novamente com o mesmo arquivo" : anexo.estado === "CANCELADO" ? "Envio cancelado; nenhum comprovante foi anexado" : "Comprovante indisponível"}</p>
          {permiteRetomar && anexo?.estado !== "CANCELADO" && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-blue-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-700"><Upload aria-hidden="true" className="h-4 w-4" />{anexo ? "Selecionar novamente" : "Anexar comprovante"}<input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" className="sr-only" disabled={enviando} onChange={(event) => { selecionarArquivo(event.target.files?.[0]); event.target.value = ""; }} /></label>
              {arquivoSelecionado && <span className="max-w-full break-all text-xs text-slate-600 dark:text-slate-300">{arquivoSelecionado.name}</span>}
              {arquivoSelecionado && <button type="button" onClick={enviar} disabled={enviando} aria-live="polite" className="inline-flex min-h-9 items-center rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{enviando ? `Enviando ${progresso}%` : "Enviar comprovante"}</button>}
              {submissaoAnexoPendente && <button type="button" onClick={concluirSemComprovante} disabled={enviando || concluindoSemAnexo} className="inline-flex min-h-9 items-center rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 disabled:opacity-50 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200">Concluir sem comprovante</button>}
            </div>
          )}
        </div>
      )}
      {erro && !modal && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{erro}</p>}
      <ProcessamentoOverlay aberto={enviando || concluindoSemAnexo} mensagem={concluindoSemAnexo ? "Concluindo sem comprovante..." : "Concluindo envio do comprovante..."} />
      {modal && typeof document !== "undefined" && createPortal((
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/75 p-2 sm:p-5" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) fecharVisualizacao(); }}>
          <section ref={modalRef} role="dialog" aria-modal="true" aria-label="Visualização do comprovante" tabIndex={-1} className="flex max-h-[96vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-blue-100 bg-white text-slate-900 shadow-2xl outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-blue-100 p-3 dark:border-slate-700">
              <h2 className="min-w-0 truncate text-sm font-semibold">{anexo.nome_arquivo || "Comprovante"}</h2>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" onClick={() => arquivoVisualizado && baixarBlob(arquivoVisualizado, anexo.nome_arquivo)} disabled={!arquivoVisualizado || carregando} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-40 dark:text-blue-300 dark:hover:bg-slate-800"><Download aria-hidden="true" className="h-4 w-4" /><span className="hidden sm:inline">Baixar</span></button>
                <button ref={fecharRef} type="button" onClick={fecharVisualizacao} aria-label="Fechar visualização" className="rounded-lg p-2 text-slate-600 hover:bg-blue-50 dark:text-slate-300 dark:hover:bg-slate-800"><X aria-hidden="true" className="h-5 w-5" /></button>
              </div>
            </header>
            {carregando ? (
              <div className="flex min-h-[50vh] items-center justify-center gap-2 bg-slate-100 text-sm text-slate-600 dark:bg-slate-950 dark:text-slate-300" role="status"><LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin" />Carregando comprovante...</div>
            ) : erro ? (
              <div className="flex min-h-[50vh] items-center justify-center bg-slate-100 p-6 text-center text-sm text-rose-700 dark:bg-slate-950 dark:text-rose-300" role="alert">{erro}</div>
            ) : anexo.mime_type === "application/pdf" && arquivoVisualizado ? (
              <VisualizadorPdf arquivo={arquivoVisualizado} />
            ) : imagemUrl ? (
              <div className="flex min-h-[50vh] flex-1 items-center justify-center overflow-auto bg-slate-100 p-2 dark:bg-slate-950"><img src={imagemUrl} alt={`Visualização de ${anexo.nome_arquivo || "comprovante"}`} onError={() => setErro("Não foi possível exibir esta imagem. Baixe o arquivo para tentar novamente.")} className="max-h-[78vh] max-w-full object-contain" /></div>
            ) : null}
          </section>
        </div>
      ), document.body)}
    </div>
  );
}
