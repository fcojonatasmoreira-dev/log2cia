import { CheckCircle2, Clock3, FileText, XCircle } from "lucide-react";
import AnexoSolicitacao from "./AnexoSolicitacao.jsx";

const dataHora = (valor) => {
  if (!valor) return "Sem registro";
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? "Sem registro" : data.toLocaleString("pt-BR", { timeZone: "America/Fortaleza" });
};
const HORAS = (valor) => `${Number(valor || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} h`;
const rotuloMovimento = (tipo) => ({
  credito: "Crédito de horas",
  debito: "Débito de horas",
  ajuste_zeragem: "Ajuste de saldo",
  concessao_folga: "Concessão de folga",
  utilizacao_folga: "Utilização de folga",
}[tipo] || "Movimentação");

export default function HistoricoAdministrativoSolicitacao({ solicitacao, solicitante, analisador, movimentacoes = [], aoAtualizar }) {
  const analisada = Boolean(solicitacao?.analisada_por || solicitacao?.analisada_em || solicitacao?.parecer);
  const decisao = solicitacao?.status === "deferida" ? "Deferida" : solicitacao?.status === "indeferida" ? "Indeferida" : "Pendente";
  const movimentosVinculados = movimentacoes.filter((item) => item.solicitacao_id === solicitacao?.id);

  return (
    <section aria-label="Histórico administrativo da solicitação" className="space-y-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3 dark:border-indigo-900 dark:bg-indigo-950/20">
      <div className="flex items-center gap-2">
        <Clock3 aria-hidden="true" className="h-4 w-4 text-indigo-700 dark:text-indigo-300" />
        <h4 className="text-sm font-bold text-indigo-950 dark:text-indigo-100">Histórico administrativo</h4>
      </div>
      <ol className="relative space-y-3 border-l border-indigo-200 pl-4 dark:border-indigo-800">
        <li className="relative">
          <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-indigo-500 ring-4 ring-indigo-50 dark:ring-indigo-950" />
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">Solicitação registrada</p>
          <p className="text-xs text-slate-600 dark:text-slate-300">Solicitante: {solicitante ? `${solicitante.posto_graduacao ? `${solicitante.posto_graduacao} ` : ""}${solicitante.nome_guerra || solicitante.nome_completo || "Sem registro"}${solicitante.matricula ? ` · Matrícula ${solicitante.matricula}` : ""}` : "Sem registro do solicitante"}</p>
          <p className="text-xs text-slate-500">Data e hora: {dataHora(solicitacao?.created_at)}</p>
        </li>
        <li className="relative">
          <span className={`absolute -left-[21px] top-1 flex h-3 w-3 items-center justify-center rounded-full ring-4 ring-indigo-50 dark:ring-indigo-950 ${decisao === "Deferida" ? "bg-emerald-600" : decisao === "Indeferida" ? "bg-rose-600" : "bg-amber-500"}`}>
            {decisao === "Deferida" ? <CheckCircle2 aria-hidden="true" className="h-3 w-3 text-white" /> : decisao === "Indeferida" ? <XCircle aria-hidden="true" className="h-3 w-3 text-white" /> : null}
          </span>
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">Situação atual: {decisao}</p>
          {analisada ? (
            <>
              <p className="text-xs text-slate-600 dark:text-slate-300">Responsável pela análise: {analisador ? `${analisador.posto_graduacao ? `${analisador.posto_graduacao} ` : ""}${analisador.nome_guerra || analisador.nome_completo || "Sem registro"}${analisador.matricula ? ` · Matrícula ${analisador.matricula}` : ""}` : "Sem registro"}</p>
              <p className="text-xs text-slate-500">Data e hora da análise: {dataHora(solicitacao?.analisada_em)}</p>
            </>
          ) : <p className="text-xs text-slate-500">Sem registro de análise ou decisão.</p>}
          <p className="mt-1 text-xs font-semibold text-slate-600 dark:text-slate-300">Parecer</p>
          <p className="whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-200">{solicitacao?.parecer || "Sem registro de parecer."}</p>
        </li>
      </ol>

      <div className="space-y-2 border-t border-indigo-100 pt-3 dark:border-indigo-900">
        <h5 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">Movimentações associadas</h5>
        {movimentosVinculados.length ? movimentosVinculados.map((item) => (
          <div key={item.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-white/70 p-2 text-xs dark:bg-slate-900/60">
            <span>{rotuloMovimento(item.tipo)} · {dataHora(item.created_at || item.data_referencia)} · {item.descricao || "Sem descrição registrada"}</span>
            <strong>{item.tipo === "concessao_folga" || item.tipo === "utilizacao_folga" ? `${Number(item.quantidade_folgas || 0)} folga(s)` : HORAS(item.horas)}</strong>
          </div>
        )) : <p className="text-xs text-slate-500">Sem movimentação vinculada registrada.</p>}
      </div>

      {solicitacao?.tipo === "inclusao_horas" && (
        <div className="space-y-2 border-t border-indigo-100 pt-3 dark:border-indigo-900">
          <h5 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300"><FileText aria-hidden="true" className="h-4 w-4" /> Comprovante da solicitação</h5>
          <AnexoSolicitacao anexo={solicitacao.anexo_comprobatorio} solicitacaoId={solicitacao.id} aoAtualizar={aoAtualizar} />
        </div>
      )}
      <p className="text-[11px] text-slate-500">Este painel mostra apenas os metadados disponíveis da solicitação. Transições históricas sem registro não são reconstruídas.</p>
    </section>
  );
}
