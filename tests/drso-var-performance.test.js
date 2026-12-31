import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapearCoresHorariosDrso } from "../src/utils/drsoHorarioCores.js";

const fonteVar = readFileSync(new URL("../src/components/drso/VARDoDiaDRSO.jsx", import.meta.url), "utf8");
const fonteDrso = readFileSync(new URL("../src/pages/DRSO.jsx", import.meta.url), "utf8");

test("horários conhecidos têm cores distintas, estáveis e com variações para tema escuro", () => {
  const horarios = ["06:00–12:00", "10:00–16:00", "18:00–00:00", "17:00–23:00", "12:00–18:00"];
  const cores = mapearCoresHorariosDrso(horarios);
  assert.match(cores.get("06:00–12:00").aba, /blue/);
  assert.match(cores.get("10:00–16:00").aba, /orange/);
  assert.match(cores.get("18:00–00:00").aba, /emerald/);
  assert.equal(new Set(horarios.map((horario) => cores.get(horario).aba)).size, horarios.length);
  assert.match(cores.get("12:00–18:00").nome, /drso-dark:/);
});

test("a cor do nome vem da escala ativa e as cores não substituem os símbolos de estado", () => {
  assert.match(fonteVar, /coresPorHorario\.get\(faixa\(escalaAtiva\)\)/);
  assert.match(fonteVar, /<Plus aria-hidden/);
  assert.match(fonteVar, /<Circle aria-hidden/);
  assert.match(fonteVar, /<ArrowUp aria-hidden/);
});

test("seleção VAR atualiza estado local sem disparar reload do módulo ou da Pré-VAR", () => {
  const trecho = fonteDrso.slice(fonteDrso.indexOf("const aplicarAtualizacaoVarLocal"), fonteDrso.indexOf("const executar = async"));
  assert.match(trecho, /setDados\(/);
  assert.match(trecho, /var_disponibilidades/);
  assert.match(trecho, /var_voluntarios/);
  assert.match(trecho, /disponibilidade_id: disponibilidade\.id/);
  assert.match(trecho, /situacao: "DISPONIVEL", escala_id: null/);
  assert.match(trecho, /disponibilidade_id: null/);
  assert.doesNotMatch(trecho, /setRevisaoVar|await carregar/);
  assert.match(fonteVar, /pendentesRef\.current\.has\(linha\.chave\)/);
  assert.match(fonteVar, /horas_pre_selecionadas/);
  assert.match(fonteVar, /total_previsto/);
});
