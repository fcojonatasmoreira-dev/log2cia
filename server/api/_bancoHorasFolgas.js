const UUID_VALIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Resolve a descrição a partir da concessão exata, sem alterar associações. */
export async function enriquecerUnidadesFolgaComConcessoes(db, unidades = []) {
  const lista = Array.isArray(unidades) ? unidades : [];
  const idsMovimentacao = [...new Set(lista.flatMap((unidade) => {
    const concessaoId = unidade.concessao_movimentacao_id;
    const origemId = unidade.origem_movimentacao_uuid;
    if (concessaoId && origemId && concessaoId !== origemId) return [];
    const id = concessaoId || origemId;
    return UUID_VALIDO.test(String(id || "")) ? [id] : [];
  }))];
  const movimentosPorId = new Map();

  for (let inicio = 0; inicio < idsMovimentacao.length; inicio += 200) {
    const { data, error } = await db.from("banco_horas_movimentacoes")
      .select("id,policial_id,tipo,descricao,created_at,registrado_por")
      .in("id", idsMovimentacao.slice(inicio, inicio + 200))
      .eq("tipo", "concessao_folga");
    if (error) throw error;
    for (const movimento of data || []) movimentosPorId.set(movimento.id, movimento);
  }

  return lista.map((unidade) => {
    const concessaoId = unidade.concessao_movimentacao_id;
    const origemId = unidade.origem_movimentacao_uuid;
    if (concessaoId && origemId && concessaoId !== origemId) return unidade;
    const movimento = movimentosPorId.get(concessaoId || origemId);
    if (!movimento || movimento.policial_id !== unidade.policial_id || !String(movimento.descricao || "").trim()) {
      return unidade;
    }
    return {
      ...unidade,
      origem_descricao: movimento.descricao,
      data_concessao: movimento.created_at || unidade.data_concessao || null,
      concedida_por: movimento.registrado_por || unidade.concedida_por || null,
    };
  });
}
