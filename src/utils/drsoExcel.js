import XLSX from "xlsx-js-style";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { compararAntiguidadePolicial } from "./hierarquiaPolicial.js";
import { coresHorarioDrso } from "./drsoHorarioCores.js";

const dataBR = (valor) => valor ? String(valor).slice(0, 10).split("-").reverse().join("/") : "—";
const horaBR = (valor) => String(valor || "").slice(0, 5);
const txt = (valor) => valor == null || valor === "" ? "" : String(valor);
const rgb = (hex) => String(hex).replace(/^#/, "").toUpperCase();

function ordenarEscalas(escalas) {
  return escalas.slice().sort((a, b) => `${a.data_servico}|${a.horario_inicio}|${a.local || ""}|${a.id}`.localeCompare(`${b.data_servico}|${b.horario_inicio}|${b.local || ""}|${b.id}`));
}

export function criarWorkbookEscalasFechadas({ periodo, escalas = [], vinculos = [], policialDoVinculo = () => ({}), emitidoEm = new Date() }) {
  const fechadas = ordenarEscalas(escalas.filter((escala) => escala.status === "fechada"));
  const blocos = fechadas.map((escala) => {
    const equipe = vinculos.filter((vinculo) => vinculo.escala_id === escala.id && vinculo.status === "selecionado")
      .slice().sort((a, b) => compararAntiguidadePolicial(policialDoVinculo(a) || {}, policialDoVinculo(b) || {}));
    return { escala, equipe };
  });
  if (!blocos.length) throw new Error("Não há escalas fechadas no período exibido para exportar.");
  const linhas = [
    ["POLÍCIA MILITAR DO CEARÁ"],
    ["6º CRPM — 15º BPM — 2ª CIA"],
    ["ESCALAS DE SERVIÇO DRSO"],
    [`PERÍODO: ${periodo || "—"}`],
    [`EMITIDO EM: ${emitidoEm.toLocaleString("pt-BR", { timeZone: "America/Fortaleza" })}`],
    [],
  ];
  const formatacoes = [];
  let totalGeral = 0;
  for (const { escala, equipe } of blocos) {
    const inicio = linhas.length;
    linhas.push([`DATA DO SERVIÇO: ${dataBR(escala.data_servico)}`]);
    linhas.push([`HORÁRIO: ${horaBR(escala.horario_inicio)} às ${horaBR(escala.horario_fim)}`]);
    linhas.push([`LOCAL: ${txt(escala.local) || "Não informado"}${escala.identificacao ? ` · ESCALA: ${escala.identificacao}` : escala.id ? ` · ESCALA: ${escala.id}` : ""}`]);
    linhas.push(["ORD.", "POSTO/GRAD.", "MATRÍCULA", "NUMERAL", "NOME DE GUERRA"]);
    for (const [indice, vinculo] of equipe.entries()) {
      const policial = policialDoVinculo(vinculo) || {};
      linhas.push([
        indice + 1,
        txt(policial.posto_graduacao || policial.posto || policial.graduacao),
        txt(policial.matricula),
        txt(policial.numeral || policial.numero || policial.numero_operacional),
        txt(policial.nome_guerra || policial.nome_de_guerra || policial.nome_completo || vinculo.nome_exibicao),
      ]);
    }
    linhas.push([`TOTAL DE POLICIAIS SELECIONADOS NA ESCALA: ${equipe.length}`]);
    linhas.push([]);
    totalGeral += equipe.length;
    formatacoes.push({ inicio, escala, primeiraLinhaEfetivo: inicio + 4, ultimaLinhaEfetivo: inicio + 3 + equipe.length, linhaTotal: inicio + 4 + equipe.length, quantidade: equipe.length });
  }
  linhas.push([`TOTAL GERAL DE PARTICIPAÇÕES DE POLICIAIS SELECIONADOS NO PERÍODO: ${totalGeral}`]);
  const ws = XLSX.utils.aoa_to_sheet(linhas);
  const ultimaLinha = linhas.length - 1;
  ws["!merges"] = [...Array(5).keys()].map((r) => ({ s: { r, c: 0 }, e: { r, c: 4 } }));
  ws["!merges"].push({ s: { r: ultimaLinha, c: 0 }, e: { r: ultimaLinha, c: 4 } });
  const quebrasImpressao = [];
  let linhasNaPagina = 6;
  for (const formato of formatacoes) {
    for (const r of [formato.inicio, formato.inicio + 1, formato.inicio + 2, formato.linhaTotal]) ws["!merges"].push({ s: { r, c: 0 }, e: { r, c: 4 } });
    const alturaBloco = formato.linhaTotal - formato.inicio + 2;
    if (linhasNaPagina > 6 && linhasNaPagina + alturaBloco > 25) {
      quebrasImpressao.push(formato.inicio);
      linhasNaPagina = 6;
    }
    linhasNaPagina += alturaBloco;
  }
  ws["!drsoRowBreaks"] = quebrasImpressao;
  ws["!cols"] = [{ wch: 7 }, { wch: 19 }, { wch: 17 }, { wch: 13 }, { wch: 31 }];
  ws["!rows"] = Array.from({ length: linhas.length }, (_, r) => ({ hpt: r < 3 ? 24 : 20 }));
  const style = (r, c, valor) => {
    const cell = ws[XLSX.utils.encode_cell({ r, c })];
    if (!cell) return;
    cell.s = valor;
  };
  const mergeStyle = (r, valor) => style(r, 0, valor);
  const comum = { vertical: "center", wrapText: true };
  mergeStyle(0, { font: { bold: true, sz: 16, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "12395B" } }, alignment: { ...comum, horizontal: "center" } });
  mergeStyle(1, { font: { bold: true, sz: 12, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "1D527A" } }, alignment: { ...comum, horizontal: "center" } });
  mergeStyle(2, { font: { bold: true, sz: 15, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "1D527A" } }, alignment: { ...comum, horizontal: "center" } });
  for (let r = 3; r <= 4; r += 1) mergeStyle(r, { font: { bold: r === 3, color: { rgb: "334155" } }, fill: { fgColor: { rgb: "EAF0F5" } }, alignment: { ...comum, horizontal: "center" } });

  for (const formato of formatacoes) {
    const cor = rgb(coresHorarioDrso(`${horaBR(formato.escala.horario_inicio)}–${horaBR(formato.escala.horario_fim)}`).xlsx || "DBEAFE");
    const suave = rgb(coresHorarioDrso(`${horaBR(formato.escala.horario_inicio)}–${horaBR(formato.escala.horario_fim)}`).xlsxSuave || "EFF6FF");
    for (const r of [formato.inicio, formato.inicio + 1, formato.inicio + 2]) mergeStyle(r, { font: { bold: r === formato.inicio, color: { rgb: "0F172A" } }, fill: { fgColor: { rgb: suave } }, alignment: { ...comum, horizontal: "left" }, border: { top: { style: "thin", color: { rgb: cor } }, bottom: { style: "thin", color: { rgb: cor } } } });
    for (let c = 0; c < 5; c += 1) style(formato.inicio + 3, c, { font: { bold: true, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "334155" } }, alignment: { ...comum, horizontal: "center" }, border: { bottom: { style: "thin", color: { rgb: "FFFFFF" } } } });
    for (let r = formato.primeiraLinhaEfetivo; r <= formato.ultimaLinhaEfetivo; r += 1) {
      for (let c = 0; c < 5; c += 1) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })];
        if (c === 2 || c === 3) { cell.t = "s"; cell.z = "@"; }
        style(r, c, { font: { color: { rgb: "172B3A" } }, fill: { fgColor: { rgb: r % 2 ? "FFFFFF" : "F8FAFC" } }, alignment: { ...comum, horizontal: c === 4 ? "left" : "center" }, border: { bottom: { style: "hair", color: { rgb: "CBD5E1" } } } });
      }
    }
    mergeStyle(formato.linhaTotal, { font: { bold: true, color: { rgb: "14532D" } }, fill: { fgColor: { rgb: "DCFCE7" } }, alignment: { ...comum, horizontal: "right" } });
  }
  mergeStyle(ultimaLinha, { font: { bold: true, sz: 11, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "14532D" } }, alignment: { ...comum, horizontal: "right" } });
  ws["!pageSetup"] = { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  ws["!margins"] = { left: 0.3, right: 0.3, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 };
  ws["!printTitleRows"] = "1:5";
  ws["!autofilter"] = undefined;
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Escalas DRSO");
  return wb;
}

export function exportarWorkbookEscalasFechadas(opcoes, nomeArquivo) {
  const workbook = criarWorkbookEscalasFechadas(opcoes);
  const blob = new Blob([serializarWorkbookEscalasFechadas(workbook)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = nomeArquivo;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return workbook;
}

export function serializarWorkbookEscalasFechadas(workbook) {
  const bruto = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
  const arquivos = unzipSync(new Uint8Array(bruto));
  let planilha = strFromU8(arquivos["xl/worksheets/sheet1.xml"]);
  planilha = planilha.replace(/(<worksheet\b[^>]*>)/, "$1<sheetPr><pageSetUpPr fitToPage=\"1\" autoPageBreaks=\"0\"/></sheetPr>");
  planilha = planilha.replace(/(<pageMargins\b[^>]*\/>)/, "$1<pageSetup paperSize=\"9\" orientation=\"landscape\" fitToWidth=\"1\" fitToHeight=\"0\"/> <printOptions horizontalCentered=\"1\"/>".replace("/> ", "/>"));
  const rowBreaks = workbook.Sheets["Escalas DRSO"]["!drsoRowBreaks"] || [];
  if (rowBreaks.length) {
    const rowsXml = `<rowBreaks count=\"${rowBreaks.length}\" manualBreakCount=\"${rowBreaks.length}\">${rowBreaks.map((row) => `<brk id=\"${row}\" max=\"16383\" man=\"1\"/>`).join("")}</rowBreaks>`;
    planilha = planilha.replace("</worksheet>", `${rowsXml}</worksheet>`);
  }
  arquivos["xl/worksheets/sheet1.xml"] = strToU8(planilha);
  let workbookXml = strFromU8(arquivos["xl/workbook.xml"]);
  const printTitles = "<definedNames><definedName name=\"_xlnm.Print_Titles\" localSheetId=\"0\">'Escalas DRSO'!$1:$5</definedName></definedNames>";
  workbookXml = workbookXml.includes("<calcPr") ? workbookXml.replace("<calcPr", `${printTitles}<calcPr`) : workbookXml.replace("</workbook>", `${printTitles}</workbook>`);
  arquivos["xl/workbook.xml"] = strToU8(workbookXml);
  return zipSync(arquivos, { level: 6 });
}
