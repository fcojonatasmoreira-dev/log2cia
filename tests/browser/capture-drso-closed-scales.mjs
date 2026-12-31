import { spawn } from "node:child_process";
import { mkdir, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";

const chrome = process.env.CHROME_BIN || "/usr/bin/google-chrome";
const viteUrl = process.env.VITE_URL || "http://127.0.0.1:4178";
const portServer = createServer();
await new Promise((resolve) => portServer.listen(0, "127.0.0.1", resolve));
const debugPort = portServer.address().port;
await new Promise((resolve, reject) => portServer.close((error) => error ? reject(error) : resolve()));
const profile = await mkdtemp(join(tmpdir(), "log2cia-drso-cards-"));
const chromeProcess = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", "--disable-dev-shm-usage", `--remote-debugging-port=${debugPort}`, "--remote-allow-origins=*", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
let socket;
try {
  const deadline = Date.now() + 10000;
  let version;
  while (Date.now() < deadline) {
    try { version = await fetch(`http://127.0.0.1:${debugPort}/json/version`).then((response) => response.json()); break; }
    catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  if (!version?.webSocketDebuggerUrl) throw new Error("Chromium DevTools não iniciou.");
  const url = `${viteUrl}/tests/browser/drso-shell-workspace-harness.html?mode=policial&self=1`;
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`, { method: "PUT" }).then((response) => response.json());
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message)); else request.resolve(message.result);
  });
  const command = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  await command("Page.enable");
  await command("Runtime.enable");
  await command("Page.navigate", { url: target.url });
  await new Promise((resolve) => setTimeout(resolve, 1800));
  const initial = await command("Runtime.evaluate", { expression: `({collapsed:[...document.querySelectorAll("details")].filter((item)=>item.textContent.includes("Área sintética B")).every((item)=>!item.open)})`, returnByValue: true });
  if (!initial.result.value.collapsed) throw new Error("Escalas fechadas não iniciaram recolhidas.");
  await command("Runtime.evaluate", { expression: `document.querySelectorAll("button").forEach((button) => { if (button.textContent.includes("Ver VAR do dia") && button.getAttribute("aria-expanded") === "true") button.click(); }); [...document.querySelectorAll("summary")].find((summary) => summary.textContent.includes("Área sintética B"))?.click();` });
  await new Promise((resolve) => setTimeout(resolve, 400));
  await command("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1450, deviceScaleFactor: 1, mobile: false });
  await command("Runtime.evaluate", { expression: `const list=document.querySelector('[aria-label="Lista de escalas"]'); window.scrollTo({top:window.scrollY+list.getBoundingClientRect().top-24,behavior:"instant"});` });
  const desktop = await command("Runtime.evaluate", { expression: `({closed:document.body.innerText.includes("Fechada"), rank:document.body.innerText.includes("Soldado"), matricula:document.body.innerText.includes("900002"), numeral:document.body.innerText.includes("0102"), own:document.body.innerText.includes("VOCÊ"), volunteerMixed:document.body.innerText.includes("SINTÉTICO TRÊS"), adminAction:[...document.querySelectorAll("button")].some((button)=>button.textContent.includes("Fechar escala")), overflow:document.documentElement.scrollWidth > innerWidth})`, returnByValue: true });
  if (!desktop.result.value.closed || !desktop.result.value.rank || !desktop.result.value.matricula || !desktop.result.value.numeral || !desktop.result.value.own || desktop.result.value.volunteerMixed || desktop.result.value.adminAction || desktop.result.value.overflow) throw new Error(`Checagem desktop falhou: ${JSON.stringify(desktop.result.value)}`);
  const outputDir = new URL("../../artifacts/", import.meta.url);
  await mkdir(outputDir, { recursive: true });
  const desktopShot = await command("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 430, width: 1440, height: 1000, scale: 1 } });
  await writeFile(new URL("../../artifacts/drso-escalas-fechadas-desktop.png", import.meta.url), Buffer.from(desktopShot.data, "base64"));

  await command("Runtime.evaluate", { expression: `document.querySelectorAll("button").forEach((button) => { if (button.textContent.includes("Tema escuro")) button.click(); });` });
  await command("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await command("Runtime.evaluate", { expression: `const list=document.querySelector('[aria-label="Lista de escalas"]'); window.scrollTo({top:window.scrollY+list.getBoundingClientRect().top-24,behavior:"instant"});` });
  await new Promise((resolve) => setTimeout(resolve, 300));
  const mobile = await command("Runtime.evaluate", { expression: `({closed:document.body.innerText.includes("Fechada"), overflow:document.documentElement.scrollWidth > innerWidth, width:innerWidth, scrollY, scrollHeight:document.documentElement.scrollHeight, listTop:document.querySelector('[aria-label="Lista de escalas"]')?.getBoundingClientRect().top})`, returnByValue: true });
  if (!mobile.result.value.closed || mobile.result.value.overflow) throw new Error(`Checagem mobile falhou: ${JSON.stringify(mobile.result.value)}`);
  const mobileShot = await command("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 870, width: 390, height: 651, scale: 1 } });
  await writeFile(new URL("../../artifacts/drso-escalas-fechadas-mobile.png", import.meta.url), Buffer.from(mobileShot.data, "base64"));
  process.stdout.write(JSON.stringify({ desktop: desktop.result.value, mobile: mobile.result.value }));
} finally {
  socket?.close();
  chromeProcess.kill("SIGTERM");
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
}
