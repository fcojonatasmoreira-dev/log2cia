import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("..", import.meta.url);
const [policial, administrativo, overlay] = await Promise.all([
  readFile(new URL("src/pages/BancoHorasPolicial.jsx", root), "utf8"),
  readFile(new URL("src/pages/NovaInsercaoBancoHoras.jsx", root), "utf8"),
  readFile(new URL("src/components/ui/ProcessamentoOverlay.jsx", root), "utf8"),
]);

test("envio pessoal mantém overlay modal e torna o conteúdo de fundo inerte", () => {
  assert.match(policial, /<div className="space-y-5" inert=\{enviando\} aria-hidden=\{enviando\}>/);
  assert.match(policial, /<ProcessamentoOverlay aberto=\{enviando\} mensagem="Enviando solicitação\.\.\." \/>/);
  assert.match(policial, /const envioAtivoRef = useRef\(false\)/);
  assert.match(policial, /if \(envioAtivoRef\.current\) return/);
  assert.match(policial, /envioAtivoRef\.current = false;\s+setEnviando\(false\)/);
});

test("registro administrativo mantém overlay durante upload e preserva a reserva em caso de erro", () => {
  assert.match(administrativo, /<div className="space-y-5" inert=\{salvando\} aria-hidden=\{salvando\}>/);
  assert.match(administrativo, /<ProcessamentoOverlay aberto=\{salvando\} mensagem="Registrando movimentação\.\.\." \/>/);
  assert.match(administrativo, /const registroAtivoRef = useRef\(false\)/);
  assert.match(administrativo, /if \(registroAtivoRef\.current\) return/);
  assert.match(administrativo, /await enviarAnexoMovimentacaoBancoHoras\(\{movimentacaoId:movimentoId,arquivo:arquivoComprovante\}\)/);
  assert.match(administrativo, /setMovimentacaoAnexoPendente\(movimentoId\)/);
  assert.match(administrativo, /await carregarMovimentacoes\(policialId\);\s+setSucesso/);
});

test("overlay tem estado de diálogo acessível, indicador animado e bloqueia teclado", () => {
  assert.match(overlay, /role="dialog"/);
  assert.match(overlay, /aria-modal="true"/);
  assert.match(overlay, /aria-busy="true"/);
  assert.match(overlay, /backdrop-blur-md/);
  assert.match(overlay, /animate-spin/);
  assert.match(overlay, /event\.preventDefault\(\);\s+event\.stopPropagation\(\)/);
});
