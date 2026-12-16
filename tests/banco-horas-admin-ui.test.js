import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const base = new URL("..", import.meta.url);
const paginaUrl = new URL("src/pages/BancoHoras.jsx", base);
const auditoriaUrl = new URL("src/components/banco-horas/HistoricoAuditoria.jsx", base);
const modalUrl = new URL("src/components/banco-horas/BancoHorasSolicitanteModal.jsx", base);
const historicoUrl = new URL("src/components/banco-horas/HistoricoAdministrativoSolicitacao.jsx", base);

test("histórico administrativo tem estados explícitos para dados ausentes e limita decisão ao registro existente", async () => {
  const source = await readFile(historicoUrl, "utf8");
  for (const marker of ["Sem registro do solicitante", "Sem registro de análise ou decisão.", "Sem registro de parecer.", "Sem movimentação vinculada registrada.", "Transições históricas sem registro não são reconstruídas."]) {
    assert.ok(source.includes(marker), `estado ausente: ${marker}`);
  }
  assert.match(source, /solicitacao\?\.analisada_por\s*\|\|\s*solicitacao\?\.analisada_em\s*\|\|\s*solicitacao\?\.parecer/);
  assert.match(source, /movimentacoes\.filter\(\(item\) => item\.solicitacao_id === solicitacao\?\.id\)/);
  assert.match(source, /Movimentações associadas/);
});

test("modal de saldo mantém retorno à análise e solicita saldo do policial escolhido via API", async () => {
  const source = await readFile(modalUrl, "utf8");
  assert.match(source, /role="dialog"/);
  assert.match(source, /Saldo de horas/);
  assert.match(source, /Folgas disponíveis/);
  assert.match(source, /Voltar à análise/);
  assert.match(source, /new URLSearchParams\(\{ policial_id: solicitacao\.policial_id \}\)/);
  assert.match(source, /fetch\(`\/api\/banco-horas\?\$\{query\}`/);
});

test("área administrativa separa filtros por situação e categoria e oferece histórico e consulta de saldo", async () => {
  const source = await readFile(paginaUrl, "utf8");
  for (const [valor, rotulo] of [
    ["pendente", "Pendentes"], ["deferida", "Deferidas"], ["indeferida", "Indeferidas"], ["todas", "Todas as situações"],
    ["dispensa", "Dispensa de serviço"], ["inclusao_horas", "Inclusão de horas"], ["folga", "Crédito de folga"],
  ]) {
    assert.match(source, new RegExp(`<option value="${valor}">${rotulo}<\\/option>`));
  }
  assert.match(source, /Ver Banco de Horas/);
  assert.match(source, /Histórico administrativo/);
  assert.match(source, /<HistoricoAdministrativoSolicitacao/);
  assert.match(source, /<BancoHorasSolicitanteModal/);
});

test("auditoria mantém filtros funcionais e apresentação humanizada das operações", async () => {
  const source = await readFile(auditoriaUrl, "utf8");
  for (const label of ["Inclusão", "Alteração", "Exclusão", "Filtrar", "Limpar", "Ver diferenças registradas"]) {
    assert.ok(source.includes(label), `rótulo ausente: ${label}`);
  }
  assert.match(source, /name="auditoria_movimentacoes"|acao: "auditoria_movimentacoes"/);
  assert.match(source, /Sem registro/);
  assert.match(source, /aria-label="Filtrar policial"/);
});
