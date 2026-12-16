import { useEffect, useState } from "react";

const LIMITE = 25;

export default function HistoricoAuditoria({ policiais = [] }) {
  const [filtros, setFiltros] = useState({ policial_id: "", operacao: "", de: "", ate: "" });
  const [pagina, setPagina] = useState(1);
  const [resultado, setResultado] = useState({ eventos: [], total: 0 });
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState("");

  useEffect(() => {
    const params = new URLSearchParams({ acao: "auditoria_movimentacoes", pagina: String(pagina), limite: String(LIMITE) });
    for (const [chave, valor] of Object.entries(filtros)) if (valor) params.set(chave, valor);
    let ativo = true;
    setCarregando(true);
    setErro("");
    fetch(`/api/banco-horas?${params}`, { credentials: "include" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "Não foi possível carregar a auditoria.");
        if (ativo) setResultado(body);
      })
      .catch((error) => { if (ativo) setErro(error.message); })
      .finally(() => { if (ativo) setCarregando(false); });
    return () => { ativo = false; };
  }, [filtros, pagina]);

  const nome = (id) => {
    const policial = policiais.find((item) => item.id === id);
    return policial?.nome_guerra || policial?.nome_completo || (id ? `ID ${id}` : "—");
  };

  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="p-4 border-b border-slate-100">
        <h2 className="font-bold text-slate-800">Auditoria das movimentações</h2>
        <p className="text-sm text-slate-500 mt-1">Histórico integral de inclusões, alterações e exclusões.</p>
      </div>
      <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
        <select aria-label="Filtrar policial" className="rounded-lg border border-slate-300 p-2 text-sm" value={filtros.policial_id} onChange={(e) => { setPagina(1); setFiltros({ ...filtros, policial_id: e.target.value }); }}>
          <option value="">Todos os policiais</option>
          {policiais.map((item) => <option key={item.id} value={item.id}>{item.nome_guerra || item.nome_completo}</option>)}
        </select>
        <select aria-label="Filtrar operação" className="rounded-lg border border-slate-300 p-2 text-sm" value={filtros.operacao} onChange={(e) => { setPagina(1); setFiltros({ ...filtros, operacao: e.target.value }); }}>
          <option value="">Todas as operações</option><option>INSERT</option><option>UPDATE</option><option>DELETE</option>
        </select>
        <label className="text-xs text-slate-600">De<input aria-label="Data inicial" type="date" className="block w-full rounded-lg border border-slate-300 p-2 text-sm" value={filtros.de} onChange={(e) => { setPagina(1); setFiltros({ ...filtros, de: e.target.value }); }} /></label>
        <label className="text-xs text-slate-600">Até<input aria-label="Data final" type="date" className="block w-full rounded-lg border border-slate-300 p-2 text-sm" value={filtros.ate} onChange={(e) => { setPagina(1); setFiltros({ ...filtros, ate: e.target.value }); }} /></label>
        <div className="self-end text-sm text-slate-600">{resultado.total} evento(s)</div>
      </div>
      {erro && <p role="alert" className="px-4 pb-3 text-sm text-rose-700">{erro}</p>}
      {carregando ? <p className="px-4 pb-4 text-sm text-slate-500">Carregando histórico…</p> : (
        <div className="divide-y divide-slate-100">
          {resultado.eventos.map((evento) => (
            <article key={evento.id} className="p-4 space-y-2">
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <strong>{evento.operacao}</strong><span>{new Date(evento.ocorrido_em).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" })}</span>
                <span>Beneficiado: {nome(evento.policial_id)}</span>
                <span>Ator: {evento.ator_tipo === "tecnico" ? `Técnico (${evento.origem})` : `${nome(evento.ator_id)} (${evento.ator_perfil || "autenticado"})`}</span>
                {evento.justificativa && <span>Justificativa: {evento.justificativa}</span>}
              </div>
              <details>
                <summary className="cursor-pointer text-sm text-blue-700">Ver valores anteriores e posteriores</summary>
                <div className="grid md:grid-cols-2 gap-3 mt-2">
                  <pre className="overflow-auto rounded-lg bg-slate-50 p-3 text-xs">{JSON.stringify(evento.valores_anteriores, null, 2) || "—"}</pre>
                  <pre className="overflow-auto rounded-lg bg-slate-50 p-3 text-xs">{JSON.stringify(evento.valores_posteriores, null, 2) || "—"}</pre>
                </div>
              </details>
            </article>
          ))}
          {!resultado.eventos.length && <p className="p-4 text-sm text-slate-500">Nenhum evento encontrado.</p>}
        </div>
      )}
      <div className="p-4 flex items-center justify-between border-t border-slate-100">
        <button type="button" disabled={pagina <= 1 || carregando} onClick={() => setPagina(pagina - 1)} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50">Anterior</button>
        <span className="text-sm text-slate-600">Página {pagina} de {Math.max(1, Math.ceil(resultado.total / LIMITE))}</span>
        <button type="button" disabled={pagina * LIMITE >= resultado.total || carregando} onClick={() => setPagina(pagina + 1)} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50">Próxima</button>
      </div>
    </section>
  );
}
