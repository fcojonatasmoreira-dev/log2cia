import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { jsPDF } from "jspdf";
import AnexoSolicitacao from "../../src/components/banco-horas/AnexoSolicitacao.jsx";
import ProcessamentoOverlay from "../../src/components/ui/ProcessamentoOverlay.jsx";

const pdf = new jsPDF();
pdf.text("Comprovante de teste - página um", 20, 20);
pdf.addPage();
pdf.text("Comprovante de teste - página dois", 20, 20);
const pdfBlob = pdf.output("blob");
const pngCanvas = document.createElement("canvas");
pngCanvas.width = 1;
pngCanvas.height = 1;
const pngContext = pngCanvas.getContext("2d");
pngContext.fillStyle = "#2563eb";
pngContext.fillRect(0, 0, 1, 1);
const pngBlob = await new Promise((resolve) => pngCanvas.toBlob(resolve, "image/png"));
const jpegBlob = await new Promise((resolve) => pngCanvas.toBlob(resolve, "image/jpeg", 0.9));
const failures = [];
const check = (condition, label) => { if (!condition) failures.push(label); };

globalThis.fetch = async (url) => {
  const parsed = new URL(url, location.href);
  const id = parsed.searchParams.get("id");
  if (id === "expired") return new Response(JSON.stringify({ error: "A sessão expirou. Entre novamente." }), { status: 401, headers: { "Content-Type": "application/json" } });
  if (id === "invalid") return new Response(new Blob(["not a PDF"], { type: "application/pdf" }), { headers: { "Content-Type": "application/pdf" } });
  if (id === "pdf") return new Response(pdfBlob, { headers: { "Content-Type": "application/pdf" } });
  if (id === "image") return new Response(pngBlob, { headers: { "Content-Type": "image/png" } });
  if (id === "jpeg") return new Response(jpegBlob, { headers: { "Content-Type": "image/jpeg" } });
  return new Response(JSON.stringify({ error: "Documento não encontrado." }), { status: 404, headers: { "Content-Type": "application/json" } });
};

function Harness() {
  const [tipo, setTipo] = useState("pdf");
  const [busy, setBusy] = useState(false);
  const anexo = tipo === "pdf"
    ? { id: "pdf", mime_type: "application/pdf", nome_arquivo: "duas-paginas.pdf", tamanho_bytes: pdfBlob.size, estado: "DISPONIVEL" }
    : tipo === "image"
      ? { id: "image", mime_type: "image/png", nome_arquivo: "imagem.png", tamanho_bytes: pngBlob.size, estado: "DISPONIVEL" }
      : tipo === "jpeg"
        ? { id: "jpeg", mime_type: "image/jpeg", nome_arquivo: "imagem.jpg", tamanho_bytes: jpegBlob.size, estado: "DISPONIVEL" }
        : tipo === "invalid"
          ? { id: "invalid", mime_type: "application/pdf", nome_arquivo: "invalido.pdf", tamanho_bytes: 9, estado: "DISPONIVEL" }
          : { id: "expired", mime_type: "application/pdf", nome_arquivo: "expirado.pdf", tamanho_bytes: 1, estado: "DISPONIVEL" };
  return <div>
    <main inert={busy} aria-hidden={busy}>
      <button id="background-action" onClick={() => { window.__backgroundClicks = (window.__backgroundClicks || 0) + 1; }}>Ação ao fundo</button>
      <button id="start-processing" onClick={() => { setBusy(true); setTimeout(() => setBusy(false), 700); }}>Simular envio demorado</button>
      <button onClick={() => setTipo("pdf")}>PDF</button>
      <button onClick={() => setTipo("image")}>Imagem</button>
      <button onClick={() => setTipo("jpeg")}>JPEG</button>
      <button onClick={() => setTipo("invalid")}>PDF inválido</button>
      <button onClick={() => setTipo("expired")}>Sessão expirada</button>
      <AnexoSolicitacao key={tipo} anexo={anexo} solicitacaoId="solicitacao-teste" />
    </main>
    <ProcessamentoOverlay aberto={busy} mensagem="Enviando solicitação..." />
  </div>;
}

createRoot(document.getElementById("root")).render(<Harness />);

async function aguardar(condicao, rotulo, timeout = 8000) {
  const inicio = performance.now();
  while (!condicao() && performance.now() - inicio < timeout) await new Promise((resolve) => setTimeout(resolve, 30));
  if (!condicao()) throw new Error(`Timeout no teste de navegador: ${rotulo}`);
}

async function executar() {
  await aguardar(() => document.querySelector("#start-processing"), "harness carregou");
  document.querySelector("#start-processing").click();
  await aguardar(() => document.querySelector('[role="dialog"] h2')?.textContent === "Enviando solicitação...", "overlay de processamento visível");
  check(document.querySelector("main").inert, "fundo inerte durante processamento");
  const tabEvent = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
  document.querySelector('[role="dialog"]').dispatchEvent(tabEvent);
  check(tabEvent.defaultPrevented, "Tab bloqueado no overlay");
  await aguardar(() => !document.querySelector('[role="dialog"]'), "overlay removido ao concluir");

  document.querySelector("button:nth-of-type(3)").click();
  const botoes = [...document.querySelectorAll("button")];
  const abrirPdf = botoes.find((button) => button.textContent.includes("Visualizar"));
  abrirPdf.focus();
  abrirPdf.click();
  await aguardar(() => document.querySelector("canvas")?.width > 0, "PDF renderizado em canvas");
  await aguardar(() => document.body.textContent.includes("Página 1 de 2"), "PDF de duas páginas carregado");
  check(document.querySelector("[role=dialog]").getBoundingClientRect().width <= window.innerWidth, "modal responsivo em celular");
  check(document.querySelector("main").inert && document.querySelector("main").getAttribute("aria-hidden") === "true", "conteúdo inerte e oculto enquanto o modal está aberto");
  check(document.body.style.overflow === "hidden", "rolagem de fundo bloqueada durante visualização");
  const proxima = document.querySelector('[aria-label="Próxima página"]');
  proxima.click();
  await aguardar(() => document.body.textContent.includes("Página 2 de 2"), "navegação para a página dois");
  document.querySelector('[aria-label="Aumentar zoom"]').click();
  await aguardar(() => document.querySelector("[role=dialog]")?.textContent.includes("125%"), "controle de zoom funciona");
  const downloadClickOriginal = HTMLAnchorElement.prototype.click;
  let downloadInterceptado = false;
  HTMLAnchorElement.prototype.click = function interceptarDownload() { downloadInterceptado = Boolean(this.download && this.href.startsWith("blob:")); };
  document.querySelector('[role="dialog"] header button').click();
  HTMLAnchorElement.prototype.click = downloadClickOriginal;
  check(downloadInterceptado, "download do PDF disponível no modal");
  const alvosModal = [...document.querySelectorAll('[role="dialog"] button:not([disabled]), [role="dialog"] a[href], [role="dialog"] [tabindex]:not([tabindex="-1"])')];
  const primeiroFoco = alvosModal[0];
  const ultimoFocoModal = alvosModal.at(-1);
  ultimoFocoModal.focus();
  const tabParaDownload = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
  ultimoFocoModal.dispatchEvent(tabParaDownload);
  check(tabParaDownload.defaultPrevented && document.activeElement === primeiroFoco, "foco de teclado permanece dentro do modal");
  primeiroFoco.focus();
  const shiftTabParaFechar = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
  primeiroFoco.dispatchEvent(shiftTabParaFechar);
  check(shiftTabParaFechar.defaultPrevented && document.activeElement === ultimoFocoModal, "Tab reverso permanece dentro do modal");
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  document.activeElement.dispatchEvent(escape);
  await aguardar(() => !document.querySelector('[role="dialog"]'), "modal PDF fechado");
  check(!document.querySelector("main").inert && document.querySelector("main").getAttribute("aria-hidden") === "false", "estado de acessibilidade de fundo restaurado");
  check(document.body.style.overflow === "", "rolagem restaurada ao fechar modal");
  check(document.activeElement === abrirPdf, "foco restaurado ao botão que abriu o modal");
  [...document.querySelectorAll("button")].find((button) => button.textContent.includes("Visualizar")).click();
  await aguardar(() => document.querySelector("canvas")?.width > 0, "PDF reaberto e renderizado");
  document.querySelector('[aria-label="Fechar visualização"]').click();
  await aguardar(() => !document.querySelector('[role="dialog"]'), "modal PDF reaberto fechado");

  document.querySelectorAll("button").forEach((button) => { if (button.textContent.trim() === "Imagem") button.click(); });
  await aguardar(() => document.body.textContent.includes("imagem.png"), "anexo de imagem selecionado");
  const createUrlOriginal = URL.createObjectURL;
  const revokeUrlOriginal = URL.revokeObjectURL;
  let imageBlobUrl = "";
  const urlsRevogadas = new Set();
  URL.createObjectURL = (blob) => {
    const url = createUrlOriginal.call(URL, blob);
    if (blob.type === "image/png") imageBlobUrl = url;
    return url;
  };
  URL.revokeObjectURL = (url) => { urlsRevogadas.add(url); return revokeUrlOriginal.call(URL, url); };
  [...document.querySelectorAll("button")].find((button) => button.textContent.includes("Visualizar")).click();
  await aguardar(() => document.querySelector("[role=dialog] img")?.complete && document.querySelector("[role=dialog] img")?.naturalWidth === 1, "imagem exibida dentro do modal");
  document.querySelector('[aria-label="Fechar visualização"]').click();
  await aguardar(() => !document.querySelector('[role="dialog"]'), "modal de imagem fechado");
  check(Boolean(imageBlobUrl && urlsRevogadas.has(imageBlobUrl)), "Blob URL da imagem revogada ao fechar");
  URL.createObjectURL = createUrlOriginal;
  URL.revokeObjectURL = revokeUrlOriginal;

  document.querySelectorAll("button").forEach((button) => { if (button.textContent.trim() === "JPEG") button.click(); });
  await aguardar(() => document.body.textContent.includes("imagem.jpg"), "anexo JPEG selecionado");
  [...document.querySelectorAll("button")].find((button) => button.textContent.includes("Visualizar")).click();
  await aguardar(() => document.querySelector("[role=dialog] img")?.complete && document.querySelector("[role=dialog] img")?.naturalWidth === 1, "JPEG exibido dentro do modal");
  document.querySelector('[aria-label="Fechar visualização"]').click();
  await aguardar(() => !document.querySelector('[role="dialog"]'), "modal JPEG fechado");

  document.querySelectorAll("button").forEach((button) => { if (button.textContent.trim() === "PDF inválido") button.click(); });
  await aguardar(() => document.body.textContent.includes("invalido.pdf"), "PDF inválido selecionado");
  [...document.querySelectorAll("button")].find((button) => button.textContent.includes("Visualizar")).click();
  await aguardar(() => document.querySelector('[role="alert"]')?.textContent.includes("Não foi possível abrir este PDF"), "PDF inválido recusado com mensagem compreensível");
  document.querySelector('[aria-label="Fechar visualização"]').click();
  await aguardar(() => !document.querySelector('[role="dialog"]'), "modal PDF inválido fechado");

  document.querySelectorAll("button").forEach((button) => { if (button.textContent.trim() === "Sessão expirada") button.click(); });
  await aguardar(() => document.body.textContent.includes("expirado.pdf"), "anexo expirado selecionado");
  [...document.querySelectorAll("button")].find((button) => button.textContent.includes("Visualizar")).click();
  await aguardar(() => document.querySelector('[role="alert"]')?.textContent.includes("A sessão expirou"), "erro de sessão expirada mostrado");
  document.querySelector('[aria-label="Fechar visualização"]').click();
  await aguardar(() => !document.querySelector('[role="dialog"]'), "modal de sessão expirada fechado");
  if (failures.length) {
    document.documentElement.dataset.browserTest = "FAIL";
    document.documentElement.dataset.browserFailures = failures.join(" | ");
  } else {
    document.documentElement.dataset.browserTest = "PASS";
  }
}

void executar().catch((error) => {
  document.documentElement.dataset.browserTest = "FAIL";
  document.documentElement.dataset.browserFailures = error.message;
  const image = document.querySelector("[role=dialog] img");
  document.documentElement.dataset.browserDetail = JSON.stringify({
    modal: Boolean(document.querySelector("[role=dialog]")),
    image: image ? { complete: image.complete, width: image.naturalWidth, src: image.src } : null,
    alert: document.querySelector("[role=alert]")?.textContent || "",
    body: document.body.textContent.slice(-500),
  });
});
