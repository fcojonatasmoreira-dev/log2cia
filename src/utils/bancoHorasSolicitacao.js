import { validarCargaHorariaDispensa } from "./bancoHorasDispensa.js";

export function textoOpcaoFolgaDispensa(quantidade) {
  const total = Math.max(0, Number(quantidade) || 0);
  if (total === 0) return "Nenhuma folga disponível";
  if (total === 1) return "Abater do saldo de folgas (1 disponível)";
  return `Abater do saldo de folgas (${total} disponíveis)`;
}
export function valorHorasFormularioBancoHoras(tipo, horas) {
  return tipo === "dispensa" && !horas ? "12" : horas;
}

export function validarSolicitacaoBancoHoras({
  tipo,
  dataFatoFolga,
  dataServico,
  turno,
  turnoDescricao,
  justificativa,
  ocorrencia,
  horas,
  origemDispensa,
}) {
  if (tipo === "folga") {
    if (!dataFatoFolga || !justificativa?.trim() || !ocorrencia?.trim()) {
      return "Para solicitar folga, informe a data do fato gerador, a referência da ocorrência e a justificativa.";
    }
  } else {
    if (
      !dataServico ||
      !["A", "B", "OUTRO", ...(tipo === "dispensa" ? ["A+B"] : [])].includes(turno) ||
      !justificativa?.trim()
    ) {
      return "Informe a data do serviço, o turno e a justificativa.";
    }
    if (tipo === "dispensa") {
      const erroCarga = validarCargaHorariaDispensa({ horas, turno, origemDispensa });
      if (erroCarga) return erroCarga;
    }
    if (turno === "OUTRO" && !turnoDescricao?.trim()) {
      return "Descreva o outro turno.";
    }
  }

  if (
    tipo === "inclusao_horas" &&
    (!Number.isFinite(Number(horas)) || Number(horas) <= 0 || !ocorrencia?.trim())
  ) {
    return "Para solicitar inclusão, informe uma quantidade válida de horas e a referência da ocorrência.";
  }

  return "";
}

export function montarPayloadSolicitacaoBancoHoras({
  tipo,
  origemDispensa,
  horas,
  quantidadeFolgas,
  dataFatoFolga,
  dataServico,
  turno,
  turnoDescricao,
  ocorrencia,
  justificativa,
}) {
  return {
    tipo,
    origem_dispensa: tipo === "dispensa" ? origemDispensa : null,
    folga_unidade_id: null,
    horas_solicitadas:
      tipo === "folga" ? 0 : Number(horas),
    quantidade_folgas: tipo === "folga" ? Number(quantidadeFolgas) : 0,
    data_fato_beneficio: tipo === "folga" ? dataFatoFolga : null,
    data_servico: tipo === "folga" ? null : dataServico,
    turno: tipo === "folga" ? null : turno,
    turno_descricao:
      tipo !== "folga" && turno === "OUTRO" ? turnoDescricao.trim() : null,
    numero_ocorrencia:
      tipo === "inclusao_horas" || tipo === "folga" ? ocorrencia.trim() : null,
    justificativa: justificativa.trim(),
  };
}
