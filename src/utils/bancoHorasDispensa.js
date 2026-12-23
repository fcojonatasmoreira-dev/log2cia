export const CARGA_PADRAO_DISPENSA = "12";

export function validarCargaHorariaDispensa({ horas, turno, origemDispensa }) {
  const valor = String(horas ?? "").trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(valor) || !Number.isFinite(Number(valor)) || Number(valor) <= 0) {
    return "Informe uma carga horária positiva com até duas casas decimais.";
  }

  const quantidade = Number(valor);
  if ((turno === "A" || turno === "B") && quantidade !== 12) {
    return "Os turnos A e B correspondem a 12 horas. Para outra duração, selecione Outros.";
  }
  if (turno === "A+B" && (quantidade !== 24 || origemDispensa !== "banco_horas")) {
    return "O turno A + B corresponde a 24 horas e só pode ser abatido do Banco de Horas.";
  }
  if (quantidade === 24 && (turno !== "A+B" || origemDispensa !== "banco_horas")) {
    return "A dispensa de 24 horas exige o turno A + B e compensação pelo Banco de Horas.";
  }
  return "";
}

export function textoTurnoDispensa(turno, descricao) {
  if (turno === "A") return "A (06h às 18h)";
  if (turno === "B") return "B (18h às 06h do dia seguinte)";
  if (turno === "A+B") return "A + B (06h às 06h do dia seguinte)";
  if (turno === "OUTRO") return descricao?.trim() || "Outros";
  return turno || "—";
}
