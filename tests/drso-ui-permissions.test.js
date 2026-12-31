import test from "node:test";
import assert from "node:assert/strict";
import { modulosDashboard } from "../src/utils/dashboardAccess.js";
import { ehPostoOficial } from "../src/utils/hierarquiaPolicial.js";

test("Master, P1, Oficial e Policial mantêm o módulo Escalas DRSO no menu", () => {
  for (const role of ["master", "p1", "oficial", "policial"]) {
    const modulos = modulosDashboard({ role });
    assert.ok(modulos.some((modulo) => modulo.caminho === "/drso"), `${role} deve ver o módulo DRSO`);
  }
});

test("a visibilidade dos totais oficiais segue a hierarquia centralizada", () => {
  assert.equal(ehPostoOficial("Aspirante"), true);
  assert.equal(ehPostoOficial("Subtenente"), false);
  assert.equal(ehPostoOficial("1º Sargento"), false);
});
