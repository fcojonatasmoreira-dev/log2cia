import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { compararAntiguidadePolicial, policialCorrespondeBusca } from "../../utils/hierarquiaPolicial.js";

const dataBR = (valor) => valor ? String(valor).split("-").reverse().join("/") : "—";
const hora = (valor) => String(valor || "").slice(0, 5);

export default function DisponibilidadesGerenciaDRSO({ disponibilidades = [], policiais = [], mes, setMes, carregando }) {
  const [data, setData] = useState("");
  const [horario, setHorario] = useState("");
  const [busca, setBusca] = useState("");
  const pessoas = useMemo(() => new Map(policiais.map((pessoa) => [`${pessoa.origem_efetivo === "externo" ? "e" : "i"}:${pessoa.id}`, pessoa])), [policiais]);
  const horarios = useMemo(() => [...new Set(disponibilidades.map((item) => item.tipo_horario === "QUALQUER" ? "Qualquer horário" : `${hora(item.horario_inicio)}–${hora(item.horario_fim)}`))].sort((a, b) => a.localeCompare(b, "pt-BR")), [disponibilidades]);
  const filtradas = useMemo(() => disponibilidades.filter((item) => {
    const pessoa = pessoas.get(`${item.policial_externo_id ? "e" : "i"}:${item.policial_externo_id || item.policial_id}`);
    const faixa = item.tipo_horario === "QUALQUER" ? "Qualquer horário" : `${hora(item.horario_inicio)}–${hora(item.horario_fim)}`;
    return (!data || item.data_servico === data)
      && (!horario || faixa === horario)
      && policialCorrespondeBusca(pessoa, busca);
  }).slice().sort((a, b) => `${a.data_servico}|${a.horario_inicio || ""}`.localeCompare(`${b.data_servico}|${b.horario_inicio || ""}`) || compararAntiguidadePolicial(pessoas.get(`${a.policial_externo_id ? "e" : "i"}:${a.policial_externo_id || a.policial_id}`), pessoas.get(`${b.policial_externo_id ? "e" : "i"}:${b.policial_externo_id || b.policial_id}`)) || String(a.id).localeCompare(String(b.id))), [disponibilidades, pessoas, data, horario, busca]);

  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white drso-dark:border-slate-700 drso-dark:bg-slate-900">
    <div className="border-b border-slate-200 p-4 drso-dark:border-slate-700 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="font-bold text-slate-900 drso-dark:text-slate-100">Disponibilidades</h2><p className="mt-1 text-xs text-slate-500">Registros voluntários, separados de seleções e serviços realizados.</p></div>
        <label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Mês
          <input aria-label="Mês das disponibilidades" type="month" value={mes} onChange={(evento) => { setMes(evento.target.value); setData(""); }} className="mt-1 block min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100" />
        </label>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        <label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Data
          <input type="date" value={data} min={`${mes}-01`} max={`${mes}-31`} onChange={(evento) => setData(evento.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100" />
        </label>
        <label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Horário
          <select value={horario} onChange={(evento) => setHorario(evento.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100">
            <option value="">Todos os horários</option>{horarios.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Policial
          <span className="relative mt-1 block"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" /><input type="search" value={busca} onChange={(evento) => setBusca(evento.target.value)} placeholder="Nome, posto ou numeral" className="min-h-11 w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100" /></span>
        </label>
      </div>
    </div>
    {carregando ? <p className="p-5 text-sm text-slate-500" role="status">Carregando disponibilidades…</p> : filtradas.length ? <ul className="divide-y divide-slate-100 drso-dark:divide-slate-800">{filtradas.map((item) => {
      const pessoa = pessoas.get(`${item.policial_externo_id ? "e" : "i"}:${item.policial_externo_id || item.policial_id}`);
      return <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
        <div><p className="text-sm font-semibold text-slate-900 drso-dark:text-slate-100">{[pessoa?.posto_graduacao, pessoa?.numeral, pessoa?.nome_guerra || pessoa?.nome_completo].filter(Boolean).join(" ") || "Policial"}{item.policial_externo_id && <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-800">Externo</span>}</p><p className="mt-1 text-xs text-slate-600 drso-dark:text-slate-300">{dataBR(item.data_servico)} · {item.tipo_horario === "QUALQUER" ? "Qualquer horário" : `${hora(item.horario_inicio)}–${hora(item.horario_fim)}`} · {item.situacao === "DISPONIVEL" ? "Disponível" : item.situacao === "SELECIONADA" ? "Selecionada para escala" : "Cancelada"}</p></div>
      </li>;
    })}</ul> : <p className="p-5 text-sm text-slate-500">Nenhuma disponibilidade corresponde aos filtros.</p>}
  </section>;
}
