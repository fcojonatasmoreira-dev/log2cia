import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const base = new URL("..", import.meta.url);
const paginaUrl = new URL("src/pages/BancoHoras.jsx", base);
const dispensasEscalaUrl = new URL("src/components/DispensasAutorizadasEscala.jsx", base);
const auditoriaUrl = new URL("src/components/banco-horas/HistoricoAuditoria.jsx", base);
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

test("área administrativa oferece as três abas solicitadas e não expõe Auditoria na interface", async () => {
  const source = await readFile(paginaUrl, "utf8");
  for (const label of ["Solicitações", "Saldos e movimentações", "Histórico de decisões"]) {
    assert.ok(source.includes(label), `aba ausente: ${label}`);
  }
  assert.doesNotMatch(source, /HistoricoAuditoria|podeConsultarAuditoria|abaAtual === "auditoria"/);
  assert.match(source, /useState\("solicitacoes"\)/);
  assert.match(source, /role="tablist"/);
  assert.match(source, /Dispensas pendentes/);
  assert.match(source, /Inclusões de horas pendentes/);
  assert.match(source, /Concessões de folgas pendentes/);
  for (const [valor, rotulo] of [
    ["pendente", "Pendentes"], ["deferida", "Deferidas"], ["indeferida", "Indeferidas"], ["todas", "Todas as situações"],
    ["dispensa", "Dispensa de serviço"], ["inclusao_horas", "Inclusão de horas"], ["folga", "Crédito de folga"],
  ]) {
    assert.match(source, new RegExp(`<option value="${valor}">${rotulo}<\\/option>`));
  }
  assert.match(source, /Ver Banco de Horas/);
  assert.match(source, /consultarBancoIndividual\(s\.policial_id\)/);
  assert.match(source, /setAbaAtiva\("saldos"\)/);
  assert.match(source, /new URLSearchParams\(\{ policial_id: policialId \}\)/);
  assert.match(source, /fetch\(`\/api\/banco-horas\?\$\{query\}`/);
  assert.match(source, /requestId !== consultaIndividualRequestRef\.current/);
  assert.match(source, /consultaIndividualRequestRef\.current \+= 1/);
  assert.match(source, /role="combobox"/);
  assert.match(source, /aria-label="Buscar policial por nome de guerra, matrícula ou numeral"/);
  assert.match(source, /role="listbox" aria-label="Policiais encontrados"/);
  assert.match(source, /Matrícula \$\{policial\.matricula\}/);
  assert.match(source, /Numeral \$\{policial\.numeral\}/);
  assert.match(source, /setPolicialConsultaId\(""\)/);
  assert.doesNotMatch(source, /<select value=\{policialConsultaId\}/);
  assert.match(source, /saldo: json\.saldo/);
  assert.match(source, /folgas_disponiveis: json\.folgas_disponiveis/);
  assert.match(source, /Movimentações/);
  assert.match(source, /Horas<\/th><th scope="col"[^>]*>Folgas<\/th>/);
  assert.match(source, /Movimentações desde/);
  assert.match(source, /Filtrar movimentações por tipo/);
  assert.match(source, /Página \{paginaExtrato\} de \{paginasExtrato\}/);
  assert.match(source, /timeZone: "America\/Fortaleza"/);
  assert.match(source, /podeEditarMovimentacao \|\| podeExcluirMovimentacao/);
  assert.match(source, /onClick=\{\(\) => editarMovimentacao\(item\)\}/);
  assert.match(source, /onClick=\{\(\) => excluirMovimentacao\(item\)\}/);
  assert.doesNotMatch(source, /const saldoIndividual\s*=|reduce\(\(total, item\).*horas/);
  assert.match(source, /Histórico administrativo/);
  assert.match(source, /<HistoricoAdministrativoSolicitacao/);
  assert.doesNotMatch(source, /<BancoHorasSolicitanteModal/);
  assert.doesNotMatch(source, /dark:/);
});

test("solicitações iniciam recolhidas individualmente e preservam o parecer ao recolher", async () => {
  const source = await readFile(paginaUrl, "utf8");
  assert.match(source, /const \[solicitacoesExpandidas, setSolicitacoesExpandidas\] = useState\(\{\}\)/);
  assert.match(source, /const expandida = Boolean\(solicitacoesExpandidas\[s\.id\]\)/);
  assert.match(source, /aria-expanded=\{expandida\}/);
  assert.match(source, /\[s\.id\]: !atual\[s\.id\]/);
  assert.match(source, /\{expandida && \(/);
  assert.match(source, /value=\{pareceres\[s\.id\] \|\| ""\}/);
  assert.match(source, /setPareceres\(\(prev\) => \(/);
  assert.match(source, /\.\.\.prev,/);
  for (const marker of ["posto_graduacao", "nome_guerra", "quantidade_folgas", "horas_solicitadas", "Solicitada em", "Justificativa", "Comprovante", "Ver Banco de Horas", "Histórico administrativo", "Indeferir", "Deferir"]) {
    assert.ok(source.includes(marker), `informação ou ação ausente: ${marker}`);
  }
});

test("seletores de folga mantêm uma escolha compacta nos painéis administrativo e do escalante", async () => {
  const [admin, escalante] = await Promise.all([
    readFile(paginaUrl, "utf8"),
    readFile(dispensasEscalaUrl, "utf8"),
  ]);
  assert.match(admin, /Saldo contabilizado: \{opcoesFolga\.saldo_folgas/);
  assert.match(admin, /<option value="">Deixar escolha para o escalante<\/option>/);
  assert.match(admin, /onClick=\{\(\) => indicarFolga\(s, escolhaFolga \|\| null\)\}/);
  assert.match(admin, /Salvar escolha/);
  assert.doesNotMatch(admin, />Indicar folga<\/button>|Deixar escolha para o escalante<\/button>/);
  assert.doesNotMatch(admin, /key=\{`info-\$\{folga\.id\}`\}/);
  assert.match(admin, /s\.reserva_folga && !pendente/);
  assert.match(admin, /<HistoricoAdministrativoSolicitacao solicitacao=\{s\}/);
  assert.match(escalante, /formatarIdentificacaoPolicial\(folga\.responsavel\)/);
  assert.doesNotMatch(escalante, /key=\{`folga-\$\{folga\.id\}`\}/);
  const historico = await readFile(historicoUrl, "utf8");
  assert.match(historico, /Histórico administrativo da reserva de folga/);
  assert.match(historico, /solicitacao\.reserva_folga\.historico\.map/);
});

test("auditoria mantém filtros funcionais e apresentação humanizada das operações", async () => {
  const source = await readFile(auditoriaUrl, "utf8");
  for (const label of ["Inclusão", "Alteração", "Exclusão", "Filtrar", "Limpar", "Diferenças registradas"]) {
    assert.ok(source.includes(label), `rótulo ausente: ${label}`);
  }
  assert.match(source, /name="auditoria_movimentacoes"|acao: "auditoria_movimentacoes"/);
  assert.match(source, /Sem registro/);
  assert.match(source, /aria-label="Filtrar policial"/);
  assert.match(source, /table-fixed/);
  assert.match(source, /<details/);
  assert.match(source, /<th scope="col"/);
  assert.match(source, /bg-white/);
  assert.doesNotMatch(source, /dark:/);
});

test("histórico administrativo usa superfícies claras e indica ausência sem inventar dados", async () => {
  const source = await readFile(historicoUrl, "utf8");
  assert.match(source, /bg-white/);
  assert.match(source, /bg-blue-50/);
  assert.doesNotMatch(source, /dark:|bg-(?:slate|gray|zinc|indigo|purple)-/);
  for (const label of ["Responsável:", "Data e hora da decisão:", "Decisão registrada:", "Parecer registrado"]) {
    assert.ok(source.includes(label), `campo administrativo ausente: ${label}`);
  }
});
