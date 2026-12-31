import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const fonte = readFileSync(new URL("../src/components/drso/EscalasWorkspaceDRSO.jsx", import.meta.url), "utf8");

test("VAR do dia aparece antes da lista e os botões seguem a mesma ordem", () => {
  assert.ok(fonte.indexOf("Ver VAR do dia") < fonte.indexOf("Ver escalas do dia"));
  assert.ok(fonte.indexOf("{mostrarVar && <VARDoDiaDRSO") < fonte.indexOf("{mostrarEscalas && lista()}"));
});

test("as escalas começam recolhidas e os detalhes ficam dentro do cartão expandido", () => {
  assert.match(fonte, /const \[selecionadaId, setSelecionadaId\] = useState\(""\)/);
  assert.match(fonte, /<details key=\{item\.id\} open=\{ativo\}/);
  assert.match(fonte, /\{ativo && <div className="border-t[^>]*>\{detalhe\}<\/div>\}/);
  assert.doesNotMatch(fonte, /mobileDetalhe|grid-cols-\[42fr_58fr\]/);
});
