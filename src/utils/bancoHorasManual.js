export function criarPayloadUtilizacaoFolga({
  policialId,
  dataReferencia,
  turno,
  turnoDescricao,
  horasServico,
  descricao,
}) {
  return {
    acao: "utilizar_folga",
    policial_id: policialId,
    data_referencia: dataReferencia,
    horas_servico: turno === "OUTRO" ? Number(horasServico) : 12,
    turno: turno || null,
    turno_descricao: turno === "OUTRO" ? turnoDescricao.trim() : null,
    descricao: descricao.trim(),
  };
}
