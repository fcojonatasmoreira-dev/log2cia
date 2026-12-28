import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";

const chrome = process.env.CHROME_BIN || "/usr/bin/google-chrome";
const viteUrl = process.env.VITE_URL || "http://127.0.0.1:5173";
const portServer = createServer();
await new Promise((resolve) => portServer.listen(0, "127.0.0.1", resolve));
const debugPort = portServer.address().port;
await new Promise((resolve, reject) => portServer.close((error) => error ? reject(error) : resolve()));
const profile = await mkdtemp(join(tmpdir(), "log2cia-chrome-bh-"));
const fixtureUrl = new URL("/tests/browser/banco-horas-anexo-viewer.html", viteUrl).toString();
const fixtureResponse = await fetch(fixtureUrl).catch(() => null);
if (!fixtureResponse?.ok) {
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  throw new Error(`Vite fixture indisponível em ${fixtureUrl}; inicie npm run dev -- --host 127.0.0.1 ou defina VITE_URL.`);
}
const processChrome = spawn(chrome, [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run",
  "--disable-dev-shm-usage", `--remote-debugging-port=${debugPort}`,
  "--remote-allow-origins=*", `--user-data-dir=${profile}`, "about:blank",
], { stdio: "ignore" });
let socket;
try {
  const deadline = Date.now() + 10_000;
  let version;
  while (Date.now() < deadline) {
    try {
      version = await fetch(`http://127.0.0.1:${debugPort}/json/version`).then((r) => r.json());
      break;
    } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  if (!version?.webSocketDebuggerUrl) throw new Error("Chromium DevTools não iniciou.");
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(fixtureUrl)}`, { method: "PUT" }).then((r) => r.json());
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let nextId = 0;
  const waiting = new Map();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const pending = waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    if (message.error) pending.reject(new Error(message.error.message));
    else pending.resolve(message.result);
  });
  const command = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  await command("Page.enable");
  await command("Runtime.enable");
  await command("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await command("Page.navigate", { url: target.url });
  const testDeadline = Date.now() + 30_000;
  let result;
  while (Date.now() < testDeadline) {
    const response = await command("Runtime.evaluate", {
      expression: "({status:document.documentElement.dataset.browserTest, failures:document.documentElement.dataset.browserFailures, detail:document.documentElement.dataset.browserDetail})",
      returnByValue: true,
    });
    result = response.result?.value;
    if (result?.status === "PASS" || result?.status === "FAIL") break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (result?.status === "PASS") {
    await command("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await command("Runtime.evaluate", {
      expression: `document.querySelectorAll("button").forEach((button) => { if (button.textContent.trim() === "PDF") button.click(); }); new Promise((resolve) => setTimeout(() => { [...document.querySelectorAll("button")].find((button) => button.textContent.includes("Visualizar"))?.click(); resolve(); }, 50))`,
      awaitPromise: true,
    });
    const desktopDeadline = Date.now() + 8000;
    let desktopWidth;
    while (Date.now() < desktopDeadline) {
      const desktop = await command("Runtime.evaluate", {
        expression: "document.querySelector('canvas') ? ({canvas:document.querySelector('canvas').width, modal:document.querySelector('[role=dialog]')?.getBoundingClientRect().width, viewport:window.innerWidth}) : null",
        returnByValue: true,
      });
      if (desktop.result?.value?.canvas > 0) { desktopWidth = desktop.result.value; break; }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!desktopWidth || desktopWidth.modal > desktopWidth.viewport) {
      result.status = "FAIL";
      result.failures = "visualizador PDF não se ajustou ao viewport desktop";
    }
    await command("Runtime.evaluate", { expression: "document.querySelector('[aria-label=\"Fechar visualização\"]')?.click()" });
  }
  console.log(JSON.stringify({ browser: version.Browser, ...result }));
  if (result?.status !== "PASS") process.exitCode = 1;
} finally {
  socket?.close();
  const exited = new Promise((resolve) => processChrome.once("exit", resolve));
  if (processChrome.exitCode === null && processChrome.signalCode === null) {
    processChrome.kill("SIGTERM");
    if (processChrome.exitCode === null && processChrome.signalCode === null) await exited;
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
