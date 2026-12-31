import { ordenarRegistrosPorAntiguidade } from "./hierarquiaPolicial.js";

const faixaEscala = (escala) => `${String(escala?.horario_inicio || "").slice(0, 5)}–${String(escala?.horario_fim || "").slice(0, 5)}`;

export function resolverEscalaDestinoVar(escalasDoDia = [], horarioAtivo = "todos", escalaEscolhidaId = "") {
  const candidatas = horarioAtivo === "todos"
    ? escalasDoDia
    : escalasDoDia.filter((escala) => faixaEscala(escala) === horarioAtivo);
  if (horarioAtivo !== "todos" && candidatas.length === 1) return candidatas[0];
  return candidatas.find((escala) => escala.id === escalaEscolhidaId) || null;
}

export function filtrarLinhasVarPorHorario(linhas = [], horarioAtivo = "todos") {
  const candidatas = horarioAtivo === "todos"
    ? linhas
    : linhas.filter((linha) => linha.horarios?.includes(horarioAtivo));
  const unicas = new Map();
  for (const linha of candidatas) {
    const chave = linha.chave || `${linha.policial?.origem_efetivo === "externo" ? "e" : "i"}:${linha.policial?.id || ""}`;
    if (!unicas.has(chave)) unicas.set(chave, linha);
  }
  return [...unicas.values()];
}

export function horasDaEscala(escala) {
  const [hi, mi] = String(escala?.horario_inicio || "00:00").slice(0, 5).split(":").map(Number);
  const [hf, mf] = String(escala?.horario_fim || "00:00").slice(0, 5).split(":").map(Number);
  let minutos = hf * 60 + mf - hi * 60 - mi;
  if (minutos <= 0) minutos += 1440;
  return minutos / 60;
}

const chavePessoa = (vinculo) => `${vinculo.policial_externo_id ? "e" : "i"}:${vinculo.policial_externo_id || vinculo.policial_id}`;

export function agregarHorasDrso({ policiais = [], escalas = [], vinculos = [], modo = "oficial" } = {}) {
  const porEscala = new Map(escalas.map((escala) => [escala.id, escala]));
  const pessoas = new Map(policiais.map((policial) => {
    const externo = Boolean(policial.externo || policial.origem_efetivo === "externo");
    return [`${externo ? "e" : "i"}:${policial.id}`, {
      ...policial,
      externo,
      nome: [policial.posto_graduacao, policial.numeral, policial.nome_guerra || policial.nome_completo].filter(Boolean).join(" "),
      horas_oficiais: 0,
      horas_pre_selecionadas: 0,
      pre_horas_voluntarias: 0,
      pre_horas_compulsorias: 0,
      total_previsto: 0,
      qtd_voluntarias: 0,
      horas_voluntarias: 0,
      qtd_compulsorias: 0,
      horas_compulsorias: 0,
      total_qtd: 0,
      total_horas: 0,
      ultima_voluntaria: null,
    }];
  }));
  const contabilizados = new Set();
  for (const vinculo of vinculos) {
    const escala = porEscala.get(vinculo.escala_id);
    if (!escala) continue;
    const aberta = escala.status === "aberta";
    const selecionado = vinculo.status === "selecionado";
    const realizado = vinculo.realizacao_status === "REALIZADO";
    const elegivelOficial = realizado
      || (selecionado && escala.status === "fechada" && vinculo.realizacao_status === "PROGRAMADO");
    const elegivelPre = selecionado && aberta && ["PROGRAMADO", "LEGADO_NAO_CONFIRMADO"].includes(vinculo.realizacao_status);
    if (modo === "pre_var" ? (!elegivelOficial && !elegivelPre) : !elegivelOficial) continue;
    const chaveLinha = `${vinculo.id || `${vinculo.escala_id}:${chavePessoa(vinculo)}`}:${modo}`;
    if (contabilizados.has(chaveLinha)) continue;
    contabilizados.add(chaveLinha);
    const pessoa = pessoas.get(chavePessoa(vinculo));
    if (!pessoa) continue;
    const horas = horasDaEscala(escala);
    if (modo === "pre_var" && elegivelPre && !elegivelOficial) {
      pessoa.horas_pre_selecionadas += horas;
      if (vinculo.modalidade_servico === "COMPULSORIA") pessoa.pre_horas_compulsorias += horas;
      else pessoa.pre_horas_voluntarias += horas;
    } else {
      pessoa.horas_oficiais += horas;
      pessoa.total_horas += horas;
      pessoa.total_qtd += 1;
      if (vinculo.modalidade_servico === "COMPULSORIA") {
        pessoa.qtd_compulsorias += 1;
        pessoa.horas_compulsorias += horas;
      } else {
        pessoa.qtd_voluntarias += 1;
        pessoa.horas_voluntarias += horas;
        pessoa.ultima_voluntaria = !pessoa.ultima_voluntaria || escala.data_servico > pessoa.ultima_voluntaria ? escala.data_servico : pessoa.ultima_voluntaria;
      }
    }
    pessoa.total_previsto = pessoa.horas_oficiais + pessoa.horas_pre_selecionadas;
  }
  return ordenarRegistrosPorAntiguidade([...pessoas.values()], (pessoa) => pessoa);
}
