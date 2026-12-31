import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx-js-style";
import { strFromU8, unzipSync } from "fflate";
import { criarWorkbookEscalasFechadas, serializarWorkbookEscalasFechadas } from "../src/utils/drsoExcel.js";

test("relatório fechado separa escalas, ordena efetivo e preserva identificadores como texto", () => {
  const policiais = new Map([
    ["local:cb", { posto_graduacao: "Cabo", matricula: "001234", numeral: "0102", nome_guerra: "CABO SINTÉTICO" }],
    ["local:cap", { posto_graduacao: "Capitão", matricula: "000078", numeral: "0009", nome_guerra: "CAPITÃO SINTÉTICO" }],
    ["externo:sd", { posto_graduacao: "Soldado", matricula: "009876", numeral: "0003", nome_guerra: "SOLDADO EXTERNO" }],
  ]);
  const escalas = [
    { id: "esc-2", data_servico: "2026-12-02", horario_inicio: "06:00", horario_fim: "12:00", local: "Posto Bravo", status: "fechada" },
    { id: "esc-1", data_servico: "2026-12-01", horario_inicio: "18:00", horario_fim: "00:00", local: "Posto Alfa", status: "fechada" },
    { id: "aberta", data_servico: "2026-12-01", horario_inicio: "10:00", horario_fim: "16:00", local: "Não exportar", status: "aberta" },
  ];
  const vinculos = [
    { id: "l-cb", escala_id: "esc-1", policial_id: "cb", status: "selecionado" },
    { id: "l-cap", escala_id: "esc-1", policial_id: "cap", status: "selecionado" },
    { id: "l-ext", escala_id: "esc-2", policial_externo_id: "sd", status: "selecionado" },
    { id: "l-vol", escala_id: "esc-1", policial_id: "cb", status: "voluntario" },
  ];
  const workbook = criarWorkbookEscalasFechadas({
    periodo: "12/2026",
    escalas,
    vinculos,
    emitidoEm: new Date("2026-12-20T12:00:00Z"),
    policialDoVinculo: (vinculo) => policiais.get(`${vinculo.policial_externo_id ? "externo" : "local"}:${vinculo.policial_externo_id || vinculo.policial_id}`),
  });
  const sheet = workbook.Sheets["Escalas DRSO"];
  const values = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" }).flat().join("\n");
  assert.match(values, /POLÍCIA MILITAR DO CEARÁ/);
  assert.match(values, /6º CRPM — 15º BPM — 2ª CIA/);
  assert.match(values, /ESCALAS DE SERVIÇO DRSO/);
  assert.match(values, /PERÍODO: 12\/2026/);
  assert.match(values, /01\/12\/2026/);
  assert.match(values, /Posto Alfa/);
  assert.match(values, /Posto Bravo/);
  assert.match(values, /SOLDADO EXTERNO/);
  assert.doesNotMatch(values, /Não exportar|voluntário/i);
  assert.ok(values.indexOf("CAPITÃO SINTÉTICO") < values.indexOf("CABO SINTÉTICO"));
  assert.equal(sheet["C11"].v, "000078");
  assert.equal(sheet["C11"].t, "s");
  assert.equal(sheet["D11"].v, "0009");
  assert.equal(sheet["D11"].t, "s");
  assert.equal(sheet["!pageSetup"].paperSize, 9);
  assert.equal(sheet["!pageSetup"].orientation, "landscape");
  assert.equal(sheet["!pageSetup"].fitToWidth, 1);
  assert.ok(sheet["!margins"].left > 0);
  assert.ok(sheet["!merges"].length >= 10);
  assert.match(values, /TOTAL DE POLICIAIS SELECIONADOS NA ESCALA: 2/);
  assert.match(values, /TOTAL GERAL DE PARTICIPAÇÕES DE POLICIAIS SELECIONADOS NO PERÍODO: 3/);
  assert.ok(sheet["!merges"].some((merge) => merge.s.r === XLSX.utils.decode_range(sheet["!ref"]).e.r && merge.e.c === 4));
  const xlsx = serializarWorkbookEscalasFechadas(workbook);
  const reopened = XLSX.read(xlsx, { type: "array" }).Sheets["Escalas DRSO"];
  assert.equal(reopened["C11"].v, "000078");
  const arquivos = unzipSync(xlsx);
  const sheetXml = strFromU8(arquivos["xl/worksheets/sheet1.xml"]);
  const workbookXml = strFromU8(arquivos["xl/workbook.xml"]);
  assert.match(sheetXml, /paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/);
  assert.match(sheetXml, /fitToPage="1"/);
  assert.match(workbookXml, /_xlnm\.Print_Titles/);
});
