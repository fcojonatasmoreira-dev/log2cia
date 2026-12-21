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

export default function DispensasAutorizadasEscala({ dispensas = [], carregando = false }) {
  const [busca, setBusca] = useState("");
  const [expandidas, setExpandidas] = useState({});
  const filtradas = useMemo(() => filtrarDispensasEscala(dispensas, busca), [dispensas, busca]);

  return <section className="rounded-2xl border border-rose-200 bg-white p-4 shadow-sm" aria-labelledby="dispensas-autorizadas-titulo">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div><h2 id="dispensas-autorizadas-titulo" className="text-lg font-bold text-slate-900">Dispensas de serviço autorizadas</h2><p className="mt-1 text-xs text-slate-600">Fonte: decisões do Banco de Horas. A consulta não exibe saldos nem documentos.</p></div>
      <label className="grid w-full gap-1 text-xs font-semibold text-slate-600 sm:max-w-xs">Buscar policial
        <input type="search" value={busca} onChange={(evento) => setBusca(evento.target.value)} placeholder="Nome de guerra, matrícula ou numeral" className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
      </label>
    </div>
    <p className="mt-3 text-xs font-semibold text-slate-600">{filtradas.length} {filtradas.length === 1 ? "dispensa autorizada" : "dispensas autorizadas"} no período</p>
    {carregando ? <div className="mt-3 space-y-2" aria-busy="true" aria-label="Carregando dispensas autorizadas"><div className="h-16 animate-pulse rounded-xl bg-slate-100" /><div className="h-16 animate-pulse rounded-xl bg-slate-100" /></div>
      : filtradas.length === 0 ? <div className="mt-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600">{busca ? "Nenhuma dispensa corresponde à busca." : "Nenhuma dispensa autorizada neste período."}</div>
        : <div className="mt-3 space-y-2">{filtradas.map((dispensa) => {
          const expandida = Boolean(expandidas[dispensa.id]);
          const responsavel = dispensa.responsavel;
          return <article key={dispensa.id} className="rounded-xl border border-slate-200 bg-white p-2.5">
            <button type="button" aria-expanded={expandida} aria-controls={expandida ? `dispensa-detalhes-${dispensa.id}` : undefined} onClick={() => setExpandidas((atual) => ({ ...atual, [dispensa.id]: !atual[dispensa.id] }))} className="flex w-full items-start gap-3 rounded-lg p-2 text-left hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 sm:items-center">
              <ChevronDown className={`mt-0.5 h-4 w-4 shrink-0 text-blue-700 transition-transform ${expandida ? "rotate-180" : ""}`} aria-hidden="true" />
              <span className="min-w-0 flex-1"><span className="block text-sm font-bold text-slate-900">{dispensa.policial?.posto_graduacao || "Graduação não registrada"} · {dispensa.policial?.nome_guerra || "Nome de guerra não registrado"}</span><span className="mt-0.5 block text-xs text-slate-600">Matrícula {dispensa.policial?.matricula || "—"} · Numeral {dispensa.policial?.numeral || "—"}</span></span>
              <span className="text-right"><span className="block text-xs font-bold text-slate-800">{dataBrasileira(dispensa.data_servico)} · Turno {dispensa.turno === "OUTRO" ? dispensa.turno_descricao || "Outros" : dispensa.turno || "—"}</span><span className="mt-1 inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">Autorizada</span></span>
            </button>
            {expandida && <div id={`dispensa-detalhes-${dispensa.id}`} className="grid gap-3 border-t border-slate-100 px-3 pb-2 pt-3 text-sm sm:grid-cols-2">
              <p className="text-slate-700"><span className="font-semibold">Duração:</span> {dispensa.horas_solicitadas == null ? "Não informada" : `${dispensa.horas_solicitadas} h`}</p>
              <p className="text-slate-700"><span className="font-semibold">Compensação:</span> {dispensa.origem_dispensa === "folga" ? "Folga de serviço" : dispensa.origem_dispensa === "banco_horas" ? "Banco de Horas" : "Não registrada"}</p>
              <p className="text-slate-700"><span className="font-semibold">Decisão:</span> {dataHoraBrasileira(dispensa.analisada_em)}</p>
              <p className="text-slate-700"><span className="font-semibold">Responsável:</span> {responsavel ? formatarIdentificacaoPolicial(responsavel) : "Responsável não registrado"}</p>
              {dispensa.parecer && <p className="whitespace-pre-wrap text-slate-700 sm:col-span-2"><span className="font-semibold">Parecer registrado:</span> {dispensa.parecer}</p>}
              <p className="text-xs text-slate-500 sm:col-span-2">Referência da solicitação: {dispensa.id}</p>
            </div>}
          </article>;
        })}</div>}
  </section>;
}
