import { CheckCircle2, Clock3, FileText, XCircle } from "lucide-react";
import AnexoSolicitacao from "./AnexoSolicitacao.jsx";
import { textoTurnoDispensa } from "../../utils/bancoHorasDispensa.js";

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

export default function HistoricoAdministrativoSolicitacao({ solicitacao, solicitante, analisador, movimentacoes = [], aoAtualizar, mostrarAnexo = true }) {
  const analisada = Boolean(solicitacao?.analisada_por || solicitacao?.analisada_em || solicitacao?.parecer);
  const decisao = solicitacao?.status === "deferida" ? "Deferida" : solicitacao?.status === "indeferida" ? "Indeferida" : "Pendente";
  const movimentosVinculados = movimentacoes.filter((item) => item.solicitacao_id === solicitacao?.id);

  return (
    <section aria-label="Histórico administrativo da solicitação" className="space-y-4 rounded-2xl border border-blue-100 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2">
        <Clock3 aria-hidden="true" className="h-4 w-4 text-blue-700" />
        <h4 className="text-sm font-bold text-slate-900">Histórico administrativo</h4>
      </div>
      <ol className="relative space-y-4 border-l-2 border-blue-100 pl-5">
        <li className="relative">
          <span className="absolute -left-[25px] top-1 h-3 w-3 rounded-full border-2 border-white bg-blue-600 ring-2 ring-blue-100" />
          <p className="text-sm font-bold text-slate-900">Solicitação registrada</p>
          <p className="mt-1 text-sm text-slate-700">Solicitante: {solicitante ? `${solicitante.posto_graduacao ? `${solicitante.posto_graduacao} ` : ""}${solicitante.nome_guerra || solicitante.nome_completo || "Sem registro"}${solicitante.matricula ? ` · Matrícula ${solicitante.matricula}` : ""}` : "Sem registro do solicitante"}</p>
          {solicitacao?.tipo === "dispensa" && <p className="mt-1 text-sm text-slate-700">Serviço: {solicitacao.data_servico || "Data não registrada"} · Turno {textoTurnoDispensa(solicitacao.turno, solicitacao.turno_descricao)} · {HORAS(solicitacao.horas_solicitadas)} · Compensação: {solicitacao.origem_dispensa === "folga" ? "Folga de serviço" : "Banco de Horas"}</p>}
          <p className="mt-0.5 text-xs text-slate-600">Data e hora: {dataHora(solicitacao?.created_at)}</p>
        </li>
        <li className="relative">
          <span className={`absolute -left-[26px] top-1 flex h-4 w-4 items-center justify-center rounded-full border-2 border-white ring-2 ring-blue-100 ${decisao === "Deferida" ? "bg-emerald-600" : decisao === "Indeferida" ? "bg-rose-600" : "bg-amber-500"}`}>
            {decisao === "Deferida" ? <CheckCircle2 aria-hidden="true" className="h-3 w-3 text-white" /> : decisao === "Indeferida" ? <XCircle aria-hidden="true" className="h-3 w-3 text-white" /> : null}
          </span>
          <p className="text-sm font-bold text-slate-900">Decisão registrada: {decisao}</p>
          {analisada ? (
            <>
              <p className="mt-1 text-sm text-slate-700">Responsável: {analisador ? `${analisador.posto_graduacao ? `${analisador.posto_graduacao} ` : ""}${analisador.nome_guerra || analisador.nome_completo || "Sem registro"}${analisador.matricula ? ` · Matrícula ${analisador.matricula}` : ""}` : "Sem registro"}</p>
              <p className="mt-0.5 text-xs text-slate-600">Data e hora da decisão: {dataHora(solicitacao?.analisada_em)}</p>
            </>
          ) : <p className="mt-1 text-sm text-slate-600">Sem registro de análise ou decisão.</p>}
          <div className="mt-3 rounded-xl border border-blue-100 bg-blue-50/60 p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-700">Parecer registrado</p>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-900">{solicitacao?.parecer || "Sem registro de parecer."}</p>
          </div>
        </li>
      </ol>

      <div className="space-y-2 border-t border-blue-100 pt-3">
        <h5 className="text-xs font-bold uppercase tracking-wide text-slate-800">Movimentações associadas</h5>
        {movimentosVinculados.length ? movimentosVinculados.map((item) => (
          <div key={item.id} className="flex flex-wrap justify-between gap-2 rounded-xl border border-blue-100 bg-white p-3 text-sm text-slate-800">
            <span>{rotuloMovimento(item.tipo)} · {dataHora(item.created_at || item.data_referencia)} · {item.descricao || "Sem descrição registrada"}</span>
            <strong>{item.tipo === "concessao_folga" || item.tipo === "utilizacao_folga" ? `${Number(item.quantidade_folgas || 0)} folga(s)` : HORAS(item.horas)}</strong>
          </div>
        )) : <p className="text-xs text-slate-500">Sem movimentação vinculada registrada.</p>}
      </div>

      {!!solicitacao?.reserva_folga?.historico?.length && (
        <div className="space-y-2 border-t border-blue-100 pt-3">
          <h5 className="text-xs font-bold uppercase tracking-wide text-slate-800">Histórico administrativo da reserva de folga</h5>
          <ol className="space-y-2">
            {solicitacao.reserva_folga.historico.map((evento) => (
              <li key={evento.id} className="rounded-xl border border-blue-100 bg-blue-50/50 p-3 text-sm text-slate-800">
                <p className="font-semibold">{evento.situacao_anterior ? `${evento.situacao_anterior} → ` : "Registro inicial: "}{evento.situacao_nova}</p>
                <p className="mt-1 text-xs text-slate-600">{dataHora(evento.ocorrido_em)} · {evento.responsavel?.nome_guerra || "Responsável não registrado"}</p>
                {evento.motivo && <p className="mt-1 text-sm text-slate-700">{evento.motivo}</p>}
              </li>
            ))}
          </ol>
        </div>
      )}

      {mostrarAnexo && (solicitacao?.tipo === "inclusao_horas" || solicitacao?.tipo === "folga") && (
        <div className="space-y-2 border-t border-blue-100 pt-3">
          <h5 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-800"><FileText aria-hidden="true" className="h-4 w-4 text-blue-700" /> Comprovante da solicitação</h5>
          <AnexoSolicitacao anexo={solicitacao.anexo_comprobatorio} solicitacaoId={solicitacao.id} aoAtualizar={aoAtualizar} />
        </div>
      )}
      <p className="text-xs leading-5 text-slate-600">Este painel mostra apenas os metadados disponíveis da solicitação. Transições históricas sem registro não são reconstruídas.</p>
    </section>
  );
}
