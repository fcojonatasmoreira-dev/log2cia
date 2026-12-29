import { useEffect, useMemo, useState } from "react";
import { Search, RefreshCw } from "lucide-react";

const formato = (valor) => `${Number(valor || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} h`;
const dataLocal = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit" }).format(new Date());

export default function PreVARGeralDRSO() {
  const [ano, setAno] = useState(dataLocal.slice(0, 4));
  const [mes, setMes] = useState(dataLocal.slice(5, 7));
  const [busca, setBusca] = useState("");
  const [consulta, setConsulta] = useState({ chave: "", linhas: [], erro: "" });
  const periodo = `${ano}-${mes}`;
  const chaveConsulta = `${periodo}|${busca}`;
  const carregando = consulta.chave !== chaveConsulta;
  const linhas = carregando ? [] : consulta.linhas;
  const erro = carregando ? "" : consulta.erro;
  const anos = useMemo(() => Array.from({ length: 11 }, (_, indice) => String(Number(dataLocal.slice(0, 4)) - 5 + indice)), []);

  useEffect(() => {
    let ativo = true;
    const params = new URLSearchParams({ acao: "pre_var", mes: periodo, busca });
    fetch(`/api/drso?${params}`, { credentials: "include" })
      .then(async (response) => {
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || "Não foi possível consultar a Pré-VAR.");
        if (ativo) setConsulta({ chave: chaveConsulta, linhas: json.resultado || [], erro: "" });
      })
      .catch((error) => { if (ativo) setConsulta({ chave: chaveConsulta, linhas: [], erro: error.message }); });
    return () => { ativo = false; };
  }, [periodo, busca, chaveConsulta]);

  return <section className="rounded-2xl border border-slate-200 bg-white p-4 drso-dark:border-slate-700 drso-dark:bg-slate-900 sm:p-5">
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="font-bold text-slate-900 drso-dark:text-slate-100">Pré-VAR</h2><p className="text-xs text-slate-500">Horas oficiais das escalas fechadas e horas previstas nas escalas abertas.</p></div>
      <div className="flex flex-wrap gap-2">
        <label className="text-xs text-slate-600 drso-dark:text-slate-300">Mês<select aria-label="Mês da Pré-VAR" value={mes} onChange={(evento) => setMes(evento.target.value)} className="ml-2 min-h-11 rounded-lg border border-slate-300 bg-white p-2 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100">{Array.from({ length: 12 }, (_, indice) => String(indice + 1).padStart(2, "0")).map((valor) => <option key={valor} value={valor}>{valor}</option>)}</select></label>
        <label className="text-xs text-slate-600 drso-dark:text-slate-300">Ano<select aria-label="Ano da Pré-VAR" value={ano} onChange={(evento) => setAno(evento.target.value)} className="ml-2 min-h-11 rounded-lg border border-slate-300 bg-white p-2 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100">{anos.map((valor) => <option key={valor}>{valor}</option>)}</select></label>
        <label className="relative"><span className="sr-only">Pesquisar policial</span><Search aria-hidden="true" className="absolute left-2 top-3 h-4 w-4 text-slate-400"/><input type="search" value={busca} onChange={(evento) => setBusca(evento.target.value)} placeholder="Matrícula, nome ou numeral" className="min-h-11 rounded-lg border border-slate-300 bg-white py-2 pl-8 pr-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100"/></label>
      </div>
    </div>
    {erro ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{erro}</p> : carregando ? <p role="status" className="flex items-center gap-2 py-6 text-sm text-slate-500"><RefreshCw className="h-4 w-4 animate-spin"/>Carregando Pré-VAR…</p> : !linhas.length ? <p className="py-6 text-center text-sm text-slate-500">Nenhuma hora oficial ou pré-seleção neste período.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500 drso-dark:bg-slate-800 drso-dark:text-slate-300"><tr><th className="p-3 text-left">Policial</th><th className="p-3 text-right">VAR oficial</th><th className="p-3 text-right">Pré-seleções voluntárias</th><th className="p-3 text-right">Pré-seleções compulsórias</th><th className="p-3 text-right">Total previsto</th></tr></thead><tbody className="divide-y divide-slate-100 drso-dark:divide-slate-800">{linhas.map((p) => <tr key={`${p.externo ? "e" : "i"}:${p.id}`}><td className="p-3 font-medium">{p.nome}{p.externo && <span className="ml-2 rounded bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-700">Externo</span>}</td><td className="p-3 text-right tabular-nums">{formato(p.horas_oficiais)}</td><td className="p-3 text-right tabular-nums">{formato(p.pre_horas_voluntarias)}</td><td className="p-3 text-right tabular-nums">{formato(p.pre_horas_compulsorias)}</td><td className="p-3 text-right font-semibold tabular-nums">{formato(p.total_previsto)}</td></tr>)}</tbody></table></div>}
  </section>;
}
