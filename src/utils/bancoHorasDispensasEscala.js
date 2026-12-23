const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

export function somarDiasIso(dataIso, quantidade) {
  if (!DATA_ISO.test(String(dataIso || ""))) return "";
  const [ano, mes, dia] = dataIso.split("-").map(Number);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  if (data.getUTCFullYear() !== ano || data.getUTCMonth() !== mes - 1 || data.getUTCDate() !== dia) return "";
  data.setUTCDate(data.getUTCDate() + quantidade);
  return `${data.getUTCFullYear()}-${String(data.getUTCMonth() + 1).padStart(2, "0")}-${String(data.getUTCDate()).padStart(2, "0")}`;
}

export function dispensaSobrepoePeriodo(dispensa, dataInicio, dataFim) {
  const dataServico = dispensa?.data_servico;
  if (!DATA_ISO.test(String(dataServico || "")) || !DATA_ISO.test(String(dataInicio || "")) || !DATA_ISO.test(String(dataFim || ""))) return false;
  if (dataServico >= dataInicio && dataServico <= dataFim) return true;
  // O turno B começa às 18h e termina às 6h do dia seguinte. Assim, a dispensa
  // iniciada na véspera ainda se sobrepõe ao primeiro dia consultado.
  return ["B", "A+B"].includes(dispensa.turno) && dataServico === somarDiasIso(dataInicio, -1);
}

export function normalizarBuscaDispensa(valor) {
  return String(valor || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();
}

export function filtrarDispensasEscala(dispensas, busca) {
  const termo = normalizarBuscaDispensa(busca);
  if (!termo) return [...(dispensas || [])];
  return (dispensas || []).filter(({ policial }) => [policial?.nome_guerra, policial?.matricula, policial?.numeral]
    .some((valor) => normalizarBuscaDispensa(valor).includes(termo)));
}

export function dispensaConflitaServico(dispensa, servico) {
  const dataServicoEscala = servico?.manifestacao?.data_servico;
  const turnoManifestacao = servico?.manifestacao?.turno;
  const dispensaMesmaDataTurno = dispensa?.data_servico === dataServicoEscala
    && (dispensa?.turno === "A+B" || dispensa?.turno === turnoManifestacao);
  if (dispensaMesmaDataTurno) return true;
  // B e A+B terminam às 6h do dia seguinte; serviços que comecem antes disso
  // ainda se sobrepõem ao intervalo liberado pela dispensa.
  return ["B", "A+B"].includes(dispensa?.turno)
    && dispensa?.data_servico === somarDiasIso(dataServicoEscala, -1)
    && /^0[0-5]:/.test(String(servico?.manifestacao?.horario_inicio || ""));
}

export function dataHojeFortaleza(agora = new Date()) {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Fortaleza",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(agora);
  const valor = Object.fromEntries(partes.map(({ type, value }) => [type, value]));
  return `${valor.year}-${valor.month}-${valor.day}`;
}

export function periodoDispensasEscala(opcao, hoje, inicioPersonalizado = "", fimPersonalizado = "") {
  if (!DATA_ISO.test(String(hoje || ""))) return { inicio: "", fim: "", erro: "Data atual inválida." };
  if (opcao === "personalizado") {
    if (!DATA_ISO.test(inicioPersonalizado) || !DATA_ISO.test(fimPersonalizado) || inicioPersonalizado > fimPersonalizado) {
      return { inicio: "", fim: "", erro: "Informe um período válido." };
    }
    return { inicio: inicioPersonalizado, fim: fimPersonalizado, erro: "" };
  }
  const dias = ({ 7: 7, 15: 15, 30: 30 })[opcao];
  if (!dias) return { inicio: "", fim: "", erro: "Selecione um período válido." };
  return { inicio: somarDiasIso(hoje, 1), fim: somarDiasIso(hoje, dias), erro: "" };
}
