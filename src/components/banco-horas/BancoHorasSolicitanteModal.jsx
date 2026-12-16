import { useEffect, useState } from "react";
import { Clock3, X } from "lucide-react";

const HORAS = (valor) => `${Number(valor || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} h`;
const dataHora = (valor) => {
  if (!valor) return "Sem registro";
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? "Sem registro" : data.toLocaleString("pt-BR", { timeZone: "America/Fortaleza" });
};
const tipoMovimento = (tipo) => ({
  credito: "Crédito de horas",
  debito: "Débito de horas",
  ajuste_zeragem: "Ajuste de saldo",
  concessao_folga: "Concessão de folga",
  utilizacao_folga: "Utilização de folga",
}[tipo] || "Movimentação");

export default function BancoHorasSolicitanteModal({ solicitacao, policial, onClose }) {
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");

  useEffect(() => {
    if (!solicitacao?.policial_id) return undefined;
    const controller = new AbortController();
    setDados(null);
    setErro("");
    setCarregando(true);
    const query = new URLSearchParams({ policial_id: solicitacao.policial_id });
    fetch(`/api/banco-horas?${query}`, { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "Não foi possível consultar este Banco de Horas.");
        return body;
      })
      .then(setDados)
      .catch((error) => { if (error.name !== "AbortError") setErro(error.message || "Não foi possível carregar o saldo."); })
      .finally(() => { if (!controller.signal.aborted) setCarregando(false); });
    return () => controller.abort();
  }, [solicitacao?.policial_id]);

  useEffect(() => {
    const fecharComEscape = (event) => { if (event.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", fecharComEscape);
    return () => window.removeEventListener("keydown", fecharComEscape);
  }, [onClose]);

  const movimentos = (dados?.movimentacoes || [])
    .filter((item) => item.solicitacao_id === solicitacao?.id)
    .sort((a, b) => String(b.created_at || b.data_referencia || "").localeCompare(String(a.created_at || a.data_referencia || "")));

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/65 p-3 sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="banco-solicitante-titulo" className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
          <div>
            <h2 id="banco-solicitante-titulo" className="text-lg font-bold text-slate-900 dark:text-slate-100">Banco de Horas do solicitante</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{policial?.posto_graduacao ? `${policial.posto_graduacao} ` : ""}{policial?.nome_guerra || policial?.nome_completo || "Policial sem identificação"}{policial?.matricula ? ` · Matrícula ${policial.matricula}` : ""}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Voltar à análise" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"><X aria-hidden="true" className="h-5 w-5" /></button>
        </header>
        <div className="space-y-4 p-4">
          {carregando ? <p role="status" className="text-sm text-slate-600 dark:text-slate-300">Carregando saldo e movimentações...</p> : erro ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/30 dark:text-rose-200">{erro}</p> : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <article className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Saldo de horas</p>
                  <p className={`mt-1 text-2xl font-extrabold ${Number(dados?.saldo || 0) < 0 ? "text-rose-700" : "text-emerald-700"}`}>{HORAS(dados?.saldo)}</p>
                </article>
                <article className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Folgas disponíveis</p>
                  <p className="mt-1 text-2xl font-extrabold text-slate-800 dark:text-slate-100">{Number(dados?.folgas_disponiveis || 0)}</p>
                </article>
              </div>
              <section aria-labelledby="movimentos-vinculados-titulo" className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
                <div className="flex items-center gap-2 border-b border-slate-200 p-3 dark:border-slate-700">
                  <Clock3 aria-hidden="true" className="h-4 w-4 text-slate-500" />
                  <h3 id="movimentos-vinculados-titulo" className="text-sm font-bold text-slate-800 dark:text-slate-100">Movimentações vinculadas a esta solicitação</h3>
                </div>
                {movimentos.length === 0 ? <p className="p-4 text-sm text-slate-500">Sem movimentação vinculada registrada.</p> : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {movimentos.map((movimento) => (
                      <article key={movimento.id} className="flex flex-wrap items-start justify-between gap-2 p-3 text-sm">
                        <div><p className="font-semibold text-slate-800 dark:text-slate-100">{tipoMovimento(movimento.tipo)}</p><p className="mt-1 text-xs text-slate-500">{movimento.descricao || "Sem descrição registrada"} · {dataHora(movimento.created_at || movimento.data_referencia)}</p></div>
                        <strong className="text-slate-700 dark:text-slate-200">{movimento.tipo === "concessao_folga" || movimento.tipo === "utilizacao_folga" ? `${Number(movimento.quantidade_folgas || 0)} folga(s)` : HORAS(movimento.horas)}</strong>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
          <div className="flex justify-end border-t border-slate-100 pt-3 dark:border-slate-800"><button type="button" onClick={onClose} className="min-h-10 rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700">Voltar à análise</button></div>
        </div>
      </section>
    </div>
  );
}
