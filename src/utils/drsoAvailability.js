const pad = (value) => String(value).padStart(2, "0");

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
