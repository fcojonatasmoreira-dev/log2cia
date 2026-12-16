import { useEffect, useMemo, useState } from "react";
import { Filter, RotateCcw } from "lucide-react";

const LIMITE = 25;
const OPERACOES = Object.freeze({ INSERT: "Inclusão", UPDATE: "Alteração", DELETE: "Exclusão" });
const TIPOS_MOVIMENTO = Object.freeze({
  credito: "Crédito de horas",
  debito: "Débito de horas",
  ajuste_zeragem: "Ajuste de saldo",
  concessao_folga: "Concessão de folga",
  utilizacao_folga: "Utilização de folga",
});
const PERFIS = Object.freeze({ master: "Master", p1: "P1", oficial: "Oficial", policial: "Policial" });
const CAMPOS = Object.freeze([
  ["policial_id", "Policial beneficiado"],
  ["tipo", "Tipo de movimentação"],
  ["horas", "Horas"],
  ["quantidade_folgas", "Quantidade de folgas"],
  ["data_referencia", "Data de referência"],
  ["data_beneficio", "Data do benefício"],
  ["descricao", "Descrição"],
  ["solicitacao_id", "Solicitação relacionada"],
]);

function dataHora(valor) {
  if (!valor) return "Sem registro";
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? "Sem registro" : data.toLocaleString("pt-BR", { timeZone: "America/Fortaleza" });
}

function pessoa(policial) {
  if (!policial) return "Sem registro";
  const nome = policial.nome_guerra || policial.nome_completo;
  if (!nome) return "Sem registro";
  return [policial.posto_graduacao, nome, policial.matricula ? `Matrícula ${policial.matricula}` : null].filter(Boolean).join(" · ");
}

function valorCampo(chave, valor, policiaisPorId) {
  if (valor === null || valor === undefined || valor === "") return "Sem registro";
  if (chave === "policial_id") return pessoa(policiaisPorId.get(String(valor)));
  if (chave === "solicitacao_id") return "Solicitação vinculada";
  if (chave === "tipo") return TIPOS_MOVIMENTO[valor] || "Outro tipo";
  if (["data_referencia", "data_beneficio"].includes(chave)) {
    const texto = String(valor);
    const data = new Date(`${texto.slice(0, 10)}T12:00:00-03:00`);
    return Number.isNaN(data.getTime()) ? "Sem registro" : data.toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" });
  }
  if (chave === "horas") return `${Number(valor).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} h`;
  if (chave === "quantidade_folgas") return `${Number(valor)} folga(s)`;
  if (chave === "descricao") return String(valor);
  return "Sem registro";
}

function diferencas(evento, policiaisPorId) {
  const antes = evento.valores_anteriores && typeof evento.valores_anteriores === "object" ? evento.valores_anteriores : {};
  const depois = evento.valores_posteriores && typeof evento.valores_posteriores === "object" ? evento.valores_posteriores : {};
  const campos = CAMPOS.filter(([chave]) => JSON.stringify(antes[chave] ?? null) !== JSON.stringify(depois[chave] ?? null));
  if (!campos.length) return <p className="text-xs text-slate-500">Sem diferenças de valores registradas.</p>;
  return (
    <dl className="grid gap-2 sm:grid-cols-2">
      {campos.map(([chave, rotulo]) => (
        <div key={chave} className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
          <dt className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{rotulo}</dt>
          <dd className="mt-1 break-words text-xs text-slate-700 dark:text-slate-200">{valorCampo(chave, antes[chave], policiaisPorId)} <span className="font-semibold text-slate-400">→</span> {valorCampo(chave, depois[chave], policiaisPorId)}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function HistoricoAuditoria({ policiais = [] }) {
  const [rascunho, setRascunho] = useState({ policial_id: "", operacao: "", de: "", ate: "" });
  const [filtros, setFiltros] = useState({ policial_id: "", operacao: "", de: "", ate: "" });
  const [pagina, setPagina] = useState(1);
  const [resultado, setResultado] = useState({ eventos: [], total: 0 });
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const policiaisPorId = useMemo(() => new Map(policiais.map((item) => [String(item.id), item])), [policiais]);

  useEffect(() => {
    const params = new URLSearchParams({ acao: "auditoria_movimentacoes", pagina: String(pagina), limite: String(LIMITE) });
    for (const [chave, valor] of Object.entries(filtros)) if (valor) params.set(chave, valor);
    const controller = new AbortController();
    setCarregando(true);
    setErro("");
    fetch(`/api/banco-horas?${params}`, { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "Não foi possível carregar a auditoria.");
        return body;
      })
      .then((body) => setResultado({ eventos: Array.isArray(body.eventos) ? body.eventos : [], total: Number(body.total || 0) }))
      .catch((error) => { if (error.name !== "AbortError") setErro(error.message || "Não foi possível carregar a auditoria."); })
      .finally(() => { if (!controller.signal.aborted) setCarregando(false); });
    return () => controller.abort();
  }, [filtros, pagina]);

  const filtrar = (event) => {
    event.preventDefault();
    if (rascunho.de && rascunho.ate && rascunho.de > rascunho.ate) {
      setErro("A data inicial não pode ser posterior à data final.");
      return;
    }
    setPagina(1);
    setFiltros({ ...rascunho });
  };

  const limpar = () => {
    const vazio = { policial_id: "", operacao: "", de: "", ate: "" };
    setRascunho(vazio);
    setFiltros(vazio);
    setPagina(1);
  };

  const paginas = Math.max(1, Math.ceil(resultado.total / LIMITE));

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <div className="border-b border-slate-100 p-4 dark:border-slate-800">
        <h2 className="font-bold text-slate-800 dark:text-slate-100">Auditoria das movimentações</h2>
        <p className="mt-1 text-sm text-slate-500">Inclusões, alterações e exclusões registradas na trilha integral, disponível somente ao Master.</p>
      </div>
      <form onSubmit={filtrar} className="grid grid-cols-1 gap-3 border-b border-slate-100 p-4 sm:grid-cols-2 lg:grid-cols-5 dark:border-slate-800">
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Policial
          <select aria-label="Filtrar policial" className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 text-sm dark:border-slate-600 dark:bg-slate-950" value={rascunho.policial_id} onChange={(event) => setRascunho({ ...rascunho, policial_id: event.target.value })}>
            <option value="">Todos os policiais</option>
            {policiais.map((item) => <option key={item.id} value={item.id}>{pessoa(item)}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Operação
          <select aria-label="Filtrar operação" className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 text-sm dark:border-slate-600 dark:bg-slate-950" value={rascunho.operacao} onChange={(event) => setRascunho({ ...rascunho, operacao: event.target.value })}>
            <option value="">Todas</option>
            {Object.entries(OPERACOES).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">De
          <input aria-label="Data inicial" type="date" className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 text-sm dark:border-slate-600 dark:bg-slate-950" value={rascunho.de} max={rascunho.ate || undefined} onChange={(event) => setRascunho({ ...rascunho, de: event.target.value })} />
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Até
          <input aria-label="Data final" type="date" className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 text-sm dark:border-slate-600 dark:bg-slate-950" value={rascunho.ate} min={rascunho.de || undefined} onChange={(event) => setRascunho({ ...rascunho, ate: event.target.value })} />
        </label>
        <div className="flex items-end gap-2">
          <button type="submit" className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800"><Filter aria-hidden="true" className="h-4 w-4" />Filtrar</button>
          <button type="button" onClick={limpar} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"><RotateCcw aria-hidden="true" className="h-4 w-4" />Limpar</button>
        </div>
      </form>
      <div className="flex items-center justify-between px-4 py-2 text-xs text-slate-500"><span>{resultado.total} evento(s)</span><span>Até {LIMITE} por página</span></div>
      {erro && <p role="alert" className="mx-4 mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/30 dark:text-rose-200">{erro}</p>}
      {carregando ? <p role="status" className="p-5 text-sm text-slate-500">Carregando histórico de movimentações...</p> : resultado.eventos.length === 0 ? <p className="p-5 text-sm text-slate-500">Nenhum evento de auditoria encontrado para estes filtros.</p> : (
        <ol className="space-y-4 px-4 pb-4">
          {resultado.eventos.map((evento) => {
            const ator = evento.ator_tipo === "tecnico" ? `Processo do sistema${evento.origem ? ` · ${evento.origem}` : ""}` : pessoa(policiaisPorId.get(String(evento.ator_id)));
            return (
              <li key={evento.id} className="relative border-l-2 border-blue-200 pl-4 dark:border-blue-900">
                <span aria-hidden="true" className="absolute -left-[7px] top-1.5 h-3 w-3 rounded-full border-2 border-white bg-blue-700 dark:border-slate-900" />
                <article className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/40">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div><h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">{OPERACOES[evento.operacao] || "Movimentação"}</h3><p className="mt-1 text-xs text-slate-500">{dataHora(evento.ocorrido_em)}</p></div>
                    <span className="rounded-full bg-blue-100 px-2 py-1 text-[11px] font-semibold text-blue-800 dark:bg-blue-950 dark:text-blue-200">{evento.ator_tipo === "tecnico" ? "Registro técnico" : PERFIS[String(evento.ator_perfil || "").toLowerCase()] || "Usuário autenticado"}</span>
                  </div>
                  <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                    <div><dt className="inline font-semibold text-slate-500">Policial beneficiado: </dt><dd className="inline text-slate-700 dark:text-slate-200">{pessoa(policiaisPorId.get(String(evento.policial_id)))}</dd></div>
                    <div><dt className="inline font-semibold text-slate-500">Responsável: </dt><dd className="inline text-slate-700 dark:text-slate-200">{ator}</dd></div>
                    {evento.justificativa && <div className="sm:col-span-2"><dt className="inline font-semibold text-slate-500">Justificativa: </dt><dd className="whitespace-pre-wrap text-slate-700 dark:text-slate-200">{evento.justificativa}</dd></div>}
                  </dl>
                  <details>
                    <summary className="cursor-pointer text-xs font-semibold text-blue-800 dark:text-blue-300">Ver diferenças registradas</summary>
                    <div className="mt-2">{diferencas(evento, policiaisPorId)}</div>
                  </details>
                </article>
              </li>
            );
          })}
        </ol>
      )}
      <footer className="flex items-center justify-between border-t border-slate-100 p-4 dark:border-slate-800">
        <button type="button" disabled={pagina <= 1 || carregando} onClick={() => setPagina((atual) => Math.max(1, atual - 1))} className="min-h-9 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 disabled:opacity-50 dark:border-slate-600 dark:text-slate-200">Anterior</button>
        <span className="text-sm text-slate-600 dark:text-slate-300">Página {pagina} de {paginas}</span>
        <button type="button" disabled={pagina >= paginas || carregando} onClick={() => setPagina((atual) => Math.min(paginas, atual + 1))} className="min-h-9 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 disabled:opacity-50 dark:border-slate-600 dark:text-slate-200">Próxima</button>
      </footer>
    </section>
  );
}
