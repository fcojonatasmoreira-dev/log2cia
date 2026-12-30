import { useEffect, useState } from "react";
import { Search, RefreshCw } from "lucide-react";

const formatar = (valor) => Number(valor || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 });

export default function VARGeralDRSO() {
  const agoraFortaleza = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit" }).format(new Date());
  const [ano, setAno] = useState(agoraFortaleza.slice(0, 4));
  const [mes, setMes] = useState(agoraFortaleza.slice(5, 7));
  const [busca, setBusca] = useState("");
  const [linhas, setLinhas] = useState([]);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState("");
  const periodo = `${ano}-${mes}`;
  const anos = Array.from({ length: 11 }, (_, indice) => String(Number(agoraFortaleza.slice(0, 4)) - 5 + indice));

  useEffect(() => {
    let ativo = true;
    setCarregando(true);
    setErro("");
    const params = new URLSearchParams({ acao: "var_geral", mes: periodo, busca });
    fetch(`/api/drso?${params}`, { credentials: "include" })
      .then(async (response) => {
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || "Não foi possível consultar o VAR.");
        if (ativo) setLinhas(json.resultado || []);
      })
      .catch((error) => { if (ativo) setErro(error.message); })
      .finally(() => { if (ativo) setCarregando(false); });
    return () => { ativo = false; };
  }, [periodo, busca]);

  return <section className="rounded-2xl border border-slate-200 bg-white p-4 drso-dark:border-slate-700 drso-dark:bg-slate-900 sm:p-5">
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="font-bold text-slate-900 drso-dark:text-slate-100">VAR geral/oficial</h2><p className="text-xs text-slate-500">Serviços de escalas fechadas, separados por modalidade. A realização segue registrada em Serviços realizados.</p></div>
      <div className="flex flex-wrap gap-2">
        <label className="text-xs text-slate-600 drso-dark:text-slate-300">Mês<select aria-label="Mês do VAR" value={mes} onChange={e => setMes(e.target.value)} className="ml-2 min-h-11 rounded-lg border border-slate-300 bg-white p-2 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100">{Array.from({ length: 12 }, (_, indice) => String(indice + 1).padStart(2, "0")).map((valor) => <option key={valor} value={valor}>{valor}</option>)}</select></label>
        <label className="text-xs text-slate-600 drso-dark:text-slate-300">Ano<select aria-label="Ano do VAR" value={ano} onChange={e => setAno(e.target.value)} className="ml-2 min-h-11 rounded-lg border border-slate-300 bg-white p-2 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100">{anos.map((valor) => <option key={valor}>{valor}</option>)}</select></label>
        <label className="relative"><span className="sr-only">Pesquisar policial</span><Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400"/><input value={busca} onChange={e=>setBusca(e.target.value)} placeholder="Pesquisar policial" className="min-h-11 rounded-lg border border-slate-300 bg-white py-2 pl-8 pr-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100"/></label>
      </div>
    </div>
    {erro ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{erro}</p> : carregando ? <p className="flex items-center gap-2 py-6 text-sm text-slate-500"><RefreshCw className="h-4 w-4 animate-spin"/>Carregando VAR...</p> : linhas.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nenhum serviço realizado neste mês.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500 drso-dark:bg-slate-800 drso-dark:text-slate-300"><tr><th className="p-3 text-left">Policial</th><th className="p-3 text-right">Voluntárias</th><th className="p-3 text-right">Horas voluntárias</th><th className="p-3 text-right">Compulsórias</th><th className="p-3 text-right">Horas compulsórias</th><th className="p-3 text-right">Total de DRSOs</th><th className="p-3 text-right">Total de horas</th><th className="p-3 text-right">Última voluntária</th></tr></thead><tbody className="divide-y divide-slate-100 drso-dark:divide-slate-800">{linhas.map(p=><tr key={`${p.externo?'e':'i'}:${p.id}`}><td className="p-3 font-medium">{p.nome}{p.externo&&<span className="ml-2 rounded bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-700">Externo</span>}</td><td className="p-3 text-right tabular-nums">{p.qtd_voluntarias}</td><td className="p-3 text-right tabular-nums">{formatar(p.horas_voluntarias)} h</td><td className="p-3 text-right tabular-nums">{p.qtd_compulsorias}</td><td className="p-3 text-right tabular-nums">{formatar(p.horas_compulsorias)} h</td><td className="p-3 text-right font-semibold tabular-nums">{p.total_qtd}</td><td className="p-3 text-right font-semibold tabular-nums">{formatar(p.total_horas)} h</td><td className="p-3 text-right">{p.ultima_voluntaria ? p.ultima_voluntaria.split("-").reverse().join("/") : "—"}</td></tr>)}</tbody></table></div>}
  </section>;
}
