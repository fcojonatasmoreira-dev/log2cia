import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { filtrarDispensasEscala } from "../utils/bancoHorasDispensasEscala.js";
import { formatarIdentificacaoPolicial } from "../utils/hierarquiaPolicial";

function dataBrasileira(valor) {
  const partes = String(valor || "").slice(0, 10).split("-");
  return partes.length === 3 && partes.every(Boolean) ? `${partes[2]}/${partes[1]}/${partes[0]}` : "Data não registrada";
}

function dataHoraBrasileira(valor) {
  if (!valor) return "Data não registrada";
  const data = new Date(valor);
  return Number.isNaN(data.getTime())
    ? "Data não registrada"
    : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Fortaleza" }).format(data);
}

export default function DispensasAutorizadasEscala({ dispensas = [], carregando = false, busca = "", aplicadas = false, podeAplicar = false, aplicandoId = "", onAplicar }) {
  const [expandidas, setExpandidas] = useState({});
  const [folgasEscolhidas, setFolgasEscolhidas] = useState({});
  const filtradas = useMemo(() => filtrarDispensasEscala(dispensas, busca)
    .filter((dispensa) => (dispensa.aplicacao_escala_status === "APLICADA_NA_ESCALA") === aplicadas), [dispensas, busca, aplicadas]);

  return <>
    <p className="mt-3 text-xs font-semibold text-slate-600">{filtradas.length} {filtradas.length === 1 ? (aplicadas ? "dispensa aplicada" : "dispensa com aplicação pendente") : (aplicadas ? "dispensas aplicadas" : "dispensas com aplicação pendente")} no período</p>
    {carregando ? <div className="mt-3 space-y-2" aria-busy="true" aria-label="Carregando dispensas autorizadas"><div className="h-16 animate-pulse rounded-xl bg-slate-100" /><div className="h-16 animate-pulse rounded-xl bg-slate-100" /></div>
      : filtradas.length === 0 ? <div className="mt-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600">{busca ? "Nenhuma dispensa corresponde à busca." : "Nenhuma dispensa autorizada neste período."}</div>
        : <div className="mt-3 space-y-2">{filtradas.map((dispensa) => {
          const expandida = Boolean(expandidas[dispensa.id]);
          const responsavel = dispensa.responsavel;
          const aplicador = dispensa.aplicador;
          const descricaoEscala = dispensa.descricao_administrativa || "Descrição administrativa não registrada.";
          return <article key={dispensa.id} className="rounded-xl border border-slate-200 bg-white p-2.5">
            <button type="button" aria-expanded={expandida} aria-controls={expandida ? `dispensa-detalhes-${dispensa.id}` : undefined} onClick={() => setExpandidas((atual) => ({ ...atual, [dispensa.id]: !atual[dispensa.id] }))} className="flex w-full items-start gap-3 rounded-lg p-2 text-left hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 sm:items-center">
              <ChevronDown className={`mt-0.5 h-4 w-4 shrink-0 text-blue-700 transition-transform ${expandida ? "rotate-180" : ""}`} aria-hidden="true" />
              <span className="min-w-0 flex-1"><span className="block text-sm font-bold text-slate-900">{dispensa.policial?.posto_graduacao || "Graduação não registrada"} · {dispensa.policial?.nome_guerra || "Nome de guerra não registrado"}</span><span className="mt-0.5 block text-xs text-slate-600">Matrícula {dispensa.policial?.matricula || "—"} · Numeral {dispensa.policial?.numeral || "—"}</span></span>
              <span className="text-right"><span className="block text-xs font-bold text-slate-800">Dispensa em {dataBrasileira(dispensa.data_servico)} · Turno {dispensa.turno === "OUTRO" ? dispensa.turno_descricao || "Outros" : dispensa.turno || "—"}</span><span className="mt-1 block text-[11px] text-slate-600">Autorizada por {responsavel ? formatarIdentificacaoPolicial(responsavel) : "responsável não registrado"}</span><span className="mt-1 inline-flex flex-wrap justify-end gap-1"><span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">Autorizada</span><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${aplicadas ? "bg-slate-100 text-slate-700" : "bg-amber-50 text-amber-800"}`}>{aplicadas ? "Aplicada na escala" : "Aplicação pendente"}</span></span></span>
            </button>
            {expandida && <div id={`dispensa-detalhes-${dispensa.id}`} className="grid gap-3 border-t border-slate-100 px-3 pb-2 pt-3 text-sm sm:grid-cols-2">
              <p className="text-slate-700"><span className="font-semibold">Duração da dispensa:</span> {dispensa.duracao_dispensa_horas ?? dispensa.horas_solicitadas ?? "Não informada"} h</p>
              <p className="text-slate-700"><span className="font-semibold">Compensação:</span> {dispensa.origem_dispensa === "folga" ? `Utilização de ${dispensa.quantidade_folgas_utilizadas ?? 1} ${Number(dispensa.quantidade_folgas_utilizadas ?? 1) === 1 ? "folga disponível" : "folgas disponíveis"} no saldo de folgas` : dispensa.origem_dispensa === "banco_horas" ? (dispensa.quantidade_horas_abatidas == null ? "Quantidade abatida não registrada no Banco de Horas" : `Utilização de ${dispensa.quantidade_horas_abatidas} horas disponíveis no Banco de Horas`) : "Não registrada"}</p>
              {dispensa.origem_dispensa === "folga" && <>
                <p className="text-slate-700 sm:col-span-2"><span className="font-semibold">Origem da folga:</span> {dispensa.origem_folga || "Origem não individualizada no registro histórico"}</p>
                <p className="text-slate-700"><span className="font-semibold">Folga cadastrada em:</span> {dataHoraBrasileira(dispensa.data_concessao_folga)}</p>
                <p className="text-slate-700"><span className="font-semibold">Folga cadastrada por:</span> {dispensa.responsavel_concessao_folga ? formatarIdentificacaoPolicial(dispensa.responsavel_concessao_folga) : "Responsável não registrado"}</p>
              </>}
              <p className="text-slate-700"><span className="font-semibold">Decisão:</span> {dataHoraBrasileira(dispensa.analisada_em)}</p>
              <p className="text-slate-700"><span className="font-semibold">Responsável pela dispensa:</span> {responsavel ? formatarIdentificacaoPolicial(responsavel) : "Responsável não registrado"}</p>
              {dispensa.aplicacao_escala_status === "APLICADA_NA_ESCALA" && <>
                <p className="text-slate-700"><span className="font-semibold">Aplicação na escala:</span> {dataHoraBrasileira(dispensa.aplicacao_escala_em)}</p>
                <p className="text-slate-700"><span className="font-semibold">Aplicada por:</span> {aplicador ? formatarIdentificacaoPolicial(aplicador) : "Responsável pela aplicação não registrado"}</p>
              </>}
              {dispensa.parecer && <p className="whitespace-pre-wrap text-slate-700 sm:col-span-2"><span className="font-semibold">Parecer registrado:</span> {dispensa.parecer}</p>}
              <div className="rounded-lg border border-blue-100 bg-blue-50 p-3 sm:col-span-2">
                <p className="text-xs font-bold uppercase text-blue-900">Descrição administrativa para a escala</p>
                <p className="mt-1 text-sm text-blue-950">{descricaoEscala}</p>
              </div>
              <p className="text-xs text-slate-500 sm:col-span-2">Referência da solicitação: {dispensa.id}</p>
              {!aplicadas && podeAplicar && <div className="sm:col-span-2">
                {dispensa.origem_dispensa === "folga" && <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                  {dispensa.folga_indicada_por ? <p className="text-sm text-emerald-950"><strong>Folga indicada pelo Oficial:</strong> {dispensa.origem_folga || "Origem não registrada"} · cadastrada em {dataBrasileira(dispensa.data_concessao_folga)}.</p> : <>
                    <label htmlFor={`folga-escalante-${dispensa.id}`} className="block text-sm font-semibold text-emerald-950">Selecione a folga utilizada antes de confirmar a aplicação</label>
                    <select id={`folga-escalante-${dispensa.id}`} value={folgasEscolhidas[dispensa.id] || ""} onChange={(event) => setFolgasEscolhidas((atual) => ({ ...atual, [dispensa.id]: event.target.value }))} className="mt-2 w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm text-slate-800">
                      <option value="">Selecione uma folga</option>
                      {(dispensa.folgas_disponiveis_lista || []).map((folga) => <option key={folga.id} value={folga.id}>{folga.origem_descricao || "Origem não registrada"} · cadastrada em {dataBrasileira(folga.data_concessao)}{folga.reservada_para_solicitacao ? " · reservada para esta solicitação" : ""}</option>)}
                    </select>
                    {!!(dispensa.folgas_disponiveis_lista || []).length && <ul className="mt-2 space-y-1 text-xs text-emerald-950">{dispensa.folgas_disponiveis_lista.map((folga) => <li key={`folga-${folga.id}`}>{folga.origem_descricao || "Origem não registrada"} · cadastrada em {dataBrasileira(folga.data_concessao)} · cadastrada por {folga.responsavel ? formatarIdentificacaoPolicial(folga.responsavel) : "responsável não registrado"}</li>)}</ul>}
                  </>}
                </div>}
                <button type="button" disabled={aplicandoId === dispensa.id || (dispensa.origem_dispensa === "folga" && !dispensa.folga_indicada_por && !folgasEscolhidas[dispensa.id])} onClick={() => onAplicar?.(dispensa, dispensa.origem_dispensa === "folga" && !dispensa.folga_indicada_por ? folgasEscolhidas[dispensa.id] : null)} className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60">{aplicandoId === dispensa.id ? "Registrando aplicação…" : "Marcar como aplicada na escala"}</button>
              </div>}
            </div>}
          </article>;
        })}</div>}
  </>;
}
