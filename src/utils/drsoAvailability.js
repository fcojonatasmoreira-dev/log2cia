const pad = (value) => String(value).padStart(2, "0");
const HORARIOS_OFICIAIS_DISPONIBILIDADE = Object.freeze({
  "06_12_FEIRA": ["06:00", "12:00"],
  "10_16": ["10:00", "16:00"],
  "17_23": ["17:00", "23:00"],
  "18_00": ["18:00", "00:00"],
});

export function chaveHorarioDisponibilidade(item) {
  if (item?.tipo_horario === "QUALQUER") return "QUALQUER";
  const [inicioOficial, fimOficial] = HORARIOS_OFICIAIS_DISPONIBILIDADE[item?.tipo_horario] || [];
  const inicio = String(item?.horario_inicio || inicioOficial || "").slice(0, 5);
  const fim = String(item?.horario_fim || fimOficial || "").slice(0, 5);
  return inicio && fim ? `${inicio}|${fim}` : "";
}

export function disponibilidadesAtivasDuplicadas(opcoes, existentes, dataServico) {
  const chavesAtivas = new Set((existentes || [])
    .filter((item) => item?.data_servico === dataServico && item?.situacao !== "CANCELADA")
    .map(chaveHorarioDisponibilidade)
    .filter(Boolean));
  return (opcoes || []).filter((item) => {
    const chave = chaveHorarioDisponibilidade(item);
    return Boolean(chave && chavesAtivas.has(chave));
  });
}

function deslocarDataIso(dataIso, dias) {
  const [ano, mes, dia] = String(dataIso || "").split("-").map(Number);
  if (!ano || !mes || !dia) return null;
  return new Date(Date.UTC(ano, mes - 1, dia + dias)).toISOString().slice(0, 10);
}

export function prazoVoluntariedade(dataServico) {
  if (!dataIsoDrsoValida(dataServico)) return null;
  const [ano, mes, dia] = dataServico.split("-").map(Number);
  const diaSemana = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
  const diasAtras = diaSemana === 1 ? 3 : diaSemana === 0 ? 2 : 1;
  const dataLimite = deslocarDataIso(dataServico, -diasAtras);
  return { data: dataLimite, hora: "10:00", local: `${dataLimite} 10:00:00`, timeZone: "America/Fortaleza" };
}

export function voluntariedadeBloqueada(dataServico, agora = new Date()) {
  const prazo = prazoVoluntariedade(dataServico);
  if (!prazo || !(agora instanceof Date) || !Number.isFinite(agora.getTime())) return true;
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(agora);
  const localAgora = `${partes.find((item) => item.type === "year").value}-${partes.find((item) => item.type === "month").value}-${partes.find((item) => item.type === "day").value} ${partes.find((item) => item.type === "hour").value}:${partes.find((item) => item.type === "minute").value}:${partes.find((item) => item.type === "second").value}`;
  return localAgora >= prazo.local;
}

export function dataIsoDrsoValida(valor) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(valor || ""))) return false;
  const data = new Date(`${valor}T00:00:00.000Z`);
  return Number.isFinite(data.getTime()) && data.toISOString().slice(0, 10) === valor;
}

export function minutosHorario(valor) {
  const match = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(String(valor || ""));
  if (!match) return null;
  const horas = Number(match[1]);
  const minutos = Number(match[2]);
  return horas <= 23 && minutos <= 59 ? horas * 60 + minutos : null;
}

export function intervaloDrso(data, inicio, fim) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ""))) return null;
  const inicioMin = minutosHorario(inicio);
  const fimMin = minutosHorario(fim);
  if (inicioMin === null || fimMin === null || inicioMin === fimMin) return null;
  const dia = Date.parse(`${data}T00:00:00Z`);
  if (!Number.isFinite(dia)) return null;
  const inicioMs = dia + inicioMin * 60_000;
  let fimMs = dia + fimMin * 60_000;
  if (fimMin < inicioMin) fimMs += 86_400_000;
  return { inicio: inicioMs, fim: fimMs };
}

export function disponibilidadeCobreServico(disponibilidade, escala) {
  if (!disponibilidade || !escala || disponibilidade.data_servico !== escala.data_servico) return false;
  if (disponibilidade.tipo_horario === "QUALQUER") return true;
  const disponivel = intervaloDrso(escala.data_servico, disponibilidade.horario_inicio, disponibilidade.horario_fim);
  const servico = intervaloDrso(escala.data_servico, escala.horario_inicio, escala.horario_fim);
  return Boolean(disponivel && servico && disponivel.inicio <= servico.inicio && disponivel.fim >= servico.fim);
}

export function filtrarDisponibilidadesCompativeis(disponibilidades, escala) {
  const vistos = new Set();
  return (disponibilidades || []).filter((item) => {
    if (!disponibilidadeCobreServico(item, escala)) return false;
    const chave = item.policial_externo_id ? `externo:${item.policial_externo_id}` : `local:${item.policial_id}`;
    if (vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
}

export function ultimosDrsosRealizados(vinculos, escalas, agoraLocal) {
  const escalasPorId = new Map((escalas || []).map((escala) => [escala.id, escala]));
  const porPolicial = {};
  for (const vinculo of vinculos || []) {
    if (!["REALIZADO", "PROGRAMADO"].includes(vinculo.realizacao_status)) continue;
    const escala = escalasPorId.get(vinculo.escala_id);
    if (!escala) continue;
    if (vinculo.realizacao_status === "PROGRAMADO") {
      let dataFim = escala.data_servico;
      if (String(escala.horario_fim).slice(0, 5) <= String(escala.horario_inicio).slice(0, 5)) {
        const [ano, mes, dia] = dataFim.split("-").map(Number);
        dataFim = new Date(Date.UTC(ano, mes - 1, dia + 1)).toISOString().slice(0, 10);
      }
      if (`${dataFim} ${String(escala.horario_fim).slice(0, 5)}:00` > agoraLocal) continue;
    }
    const idPolicial = vinculo.policial_externo_id || vinculo.policial_id;
    if (!idPolicial) continue;
    const chave = `${vinculo.policial_externo_id ? "e" : "i"}:${idPolicial}`;
    if (!porPolicial[chave] || escala.data_servico > porPolicial[chave]) porPolicial[chave] = escala.data_servico;
  }
  return porPolicial;
}

export function rotuloHorarioDisponibilidade(item) {
  if (item?.tipo_horario === "QUALQUER") return "Qualquer horário";
  if (item?.tipo_horario === "OUTRO") return `Outro horário · ${pad(minutosHorario(item.horario_inicio) / 60)}:${pad(minutosHorario(item.horario_inicio) % 60)}–${pad(minutosHorario(item.horario_fim) / 60)}:${pad(minutosHorario(item.horario_fim) % 60)}`;
  const inicio = pad(minutosHorario(item?.horario_inicio) / 60);
  const minutoInicio = pad(minutosHorario(item?.horario_inicio) % 60);
  const fim = pad(minutosHorario(item?.horario_fim) / 60);
  const minutoFim = pad(minutosHorario(item?.horario_fim) % 60);
  return `${inicio}:${minutoInicio}–${fim}:${minutoFim}`;
}
