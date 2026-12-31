import { mkdir, writeFile } from "node:fs/promises";
import { criarWorkbookEscalasFechadas, serializarWorkbookEscalasFechadas } from "../../src/utils/drsoExcel.js";

const policiais = new Map([
  ["local:p1", { posto_graduacao: "Capitão", matricula: "000127", numeral: "0018", nome_guerra: "CAPITÃO SINTÉTICO" }],
  ["local:p2", { posto_graduacao: "Cabo", matricula: "001204", numeral: "0102", nome_guerra: "CABO SINTÉTICO" }],
  ["local:p3", { posto_graduacao: "Soldado", matricula: "012345", numeral: "0027", nome_guerra: "SOLDADO SINTÉTICO" }],
  ["externo:p4", { posto_graduacao: "1º Sargento", matricula: "000045", numeral: "0006", nome_guerra: "SGT EXTERNO SINTÉTICO" }],
  ["externo:p5", { posto_graduacao: "Tenente", matricula: "98765", numeral: "321", nome_guerra: "TENENTE EXTERNO SINTÉTICO" }],
]);
const escalas = [
  { id: "SINT-A", data_servico: "2026-12-01", horario_inicio: "06:00", horario_fim: "12:00", local: "Posto Alfa", status: "fechada" },
  { id: "SINT-B", data_servico: "2026-12-01", horario_inicio: "06:00", horario_fim: "12:00", local: "Posto Bravo", status: "fechada" },
  { id: "SINT-C", data_servico: "2026-12-02", horario_inicio: "18:00", horario_fim: "00:00", local: "Posto Charlie", status: "fechada" },
  { id: "SINT-D", data_servico: "2026-12-03", horario_inicio: "10:00", horario_fim: "16:00", local: "Posto Delta", status: "fechada" },
  { id: "SINT-ABERTA", data_servico: "2026-12-03", horario_inicio: "18:00", horario_fim: "00:00", local: "Não exportar", status: "aberta" },
];
const vinculos = [
  { id: "V1", escala_id: "SINT-A", policial_id: "p2", status: "selecionado" },
  { id: "V2", escala_id: "SINT-A", policial_id: "p1", status: "selecionado" },
  { id: "V3", escala_id: "SINT-A", policial_id: "p3", status: "selecionado" },
  { id: "V4", escala_id: "SINT-B", policial_externo_id: "p4", status: "selecionado" },
  { id: "V5", escala_id: "SINT-C", policial_externo_id: "p5", status: "selecionado" },
  { id: "V6", escala_id: "SINT-D", policial_id: "p3", status: "selecionado" },
  { id: "V7", escala_id: "SINT-D", policial_id: "p2", status: "voluntario" },
];
const workbook = criarWorkbookEscalasFechadas({
  periodo: "01/12/2026 a 31/12/2026",
  escalas,
  vinculos,
  emitidoEm: new Date("2026-12-31T15:00:00Z"),
  policialDoVinculo: (vinculo) => policiais.get(`${vinculo.policial_externo_id ? "externo" : "local"}:${vinculo.policial_externo_id || vinculo.policial_id}`),
});
const destino = new URL("../../artifacts/", import.meta.url);
await mkdir(destino, { recursive: true });
await writeFile(new URL("../../artifacts/drso-escalas-fechadas-sintetico.xlsx", import.meta.url), serializarWorkbookEscalasFechadas(workbook));
