import { useMemo, useState } from "react";
import { CheckCircle2, Search } from "lucide-react";
import { acaoDrso } from "../../services/drsoService";
import { compararAntiguidadePolicial, policialCorrespondeBusca } from "../../utils/hierarquiaPolicial.js";

const OPCOES = ["REALIZADO", "CANCELADO", "DESISTENCIA", "AUSENCIA"];

export default function ResultadosServicosDRSO({ escalas, vinculos, policiais = [], aoAtualizar }) {
  const [rascunhos, setRascunhos] = useState({});
  const [busca, setBusca] = useState("");
  const [enviando, setEnviando] = useState("");
  const [erro, setErro] = useState("");
  const linhas = useMemo(() => {
    const pessoas = new Map(policiais.map((p) => [`${p.origem_efetivo === "externo" ? "e" : "i"}:${p.id}`, p]));
    return (vinculos || []).filter((v) => {
      if (v.status !== "selecionado" || escalas.find((e) => e.id === v.escala_id)?.status !== "fechada") return false;
      const pessoa = pessoas.get(`${v.policial_externo_id ? "e" : "i"}:${v.policial_externo_id || v.policial_id}`)
        || { nome_exibicao: v.nome_exibicao };
      return policialCorrespondeBusca(pessoa, busca);
    })
      .slice().sort((a, b) => {
        const escalaA = escalas.find((e) => e.id === a.escala_id);
        const escalaB = escalas.find((e) => e.id === b.escala_id);
        const cronologia = `${escalaA?.data_servico}|${escalaA?.horario_inicio}`.localeCompare(`${escalaB?.data_servico}|${escalaB?.horario_inicio}`);
        const pessoaA = pessoas.get(`${a.policial_externo_id ? "e" : "i"}:${a.policial_externo_id || a.policial_id}`) || {};
        const pessoaB = pessoas.get(`${b.policial_externo_id ? "e" : "i"}:${b.policial_externo_id || b.policial_id}`) || {};
        return cronologia || compararAntiguidadePolicial(pessoaA, pessoaB);
      });
  }, [vinculos, escalas, policiais, busca]);
  const salvar = async (vinculo) => {
    const form = rascunhos[vinculo.id] || { status_realizacao: vinculo.realizacao_status === "PROGRAMADO" ? "REALIZADO" : vinculo.realizacao_status, justificativa: "" };
    setEnviando(vinculo.id); setErro("");
    try {
      await acaoDrso({ acao: "registrar_realizacao", vinculo_id: vinculo.id, ...form });
      await aoAtualizar?.();
    } catch (e) { setErro(e.message); }
    finally { setEnviando(""); }
  };
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 drso-dark:border-slate-700 drso-dark:bg-slate-900 sm:p-5"><div className="mb-3 flex flex-wrap items-end justify-between gap-2"><div><h2 className="font-bold text-slate-900 drso-dark:text-slate-100">Acompanhamento dos serviços</h2><p className="text-xs text-slate-500">A modalidade e o resultado do serviço continuam registrados separadamente do VAR.</p></div><label className="relative"><span className="sr-only">Pesquisar policial</span><Search aria-hidden="true" className="absolute left-2 top-3 h-4 w-4 text-slate-400"/><input type="search" value={busca} onChange={(evento) => setBusca(evento.target.value)} placeholder="Matrícula, nome ou numeral" className="min-h-11 rounded-lg border border-slate-300 bg-white py-2 pl-8 pr-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100"/></label></div>{erro&&<p role="alert" className="mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{erro}</p>}{linhas.length ? <div className="space-y-3">{linhas.map(v=>{const escala=escalas.find(e=>e.id===v.escala_id);const form=rascunhos[v.id]||{status_realizacao:v.realizacao_status&&v.realizacao_status!=="LEGADO_NAO_CONFIRMADO"?v.realizacao_status:"REALIZADO",justificativa:""};return <div key={v.id} className="grid gap-2 rounded-xl border border-slate-100 p-3 drso-dark:border-slate-700 sm:grid-cols-[minmax(170px,1fr)_150px_minmax(180px,1fr)_auto] sm:items-center"><div className="text-sm"><span className="font-semibold text-slate-900 drso-dark:text-slate-100">{v.nome_exibicao||"Policial"}</span><span className="block text-xs text-slate-500">{escala.data_servico.split("-").reverse().join("/")} · {String(escala.horario_inicio).slice(0,5)}–{String(escala.horario_fim).slice(0,5)} · {v.modalidade_servico==="COMPULSORIA"?"Compulsória":"Voluntária"}</span></div><select aria-label={`Resultado do serviço de ${v.nome_exibicao||"policial"}`} value={form.status_realizacao} onChange={e=>setRascunhos(prev=>({...prev,[v.id]:{...form,status_realizacao:e.target.value}}))} className="min-h-11 rounded-lg border bg-white p-2 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100">{OPCOES.map(x=><option key={x} value={x}>{x==="REALIZADO"?"Realizado":x==="CANCELADO"?"Cancelado":x==="DESISTENCIA"?"Desistência":"Ausência"}</option>)}</select><input aria-label={`Justificativa do serviço de ${v.nome_exibicao||"policial"}`} value={form.justificativa} onChange={e=>setRascunhos(prev=>({...prev,[v.id]:{...form,justificativa:e.target.value}}))} maxLength={2000} placeholder="Justificativa opcional; obrigatória antes do fim" className="min-h-11 rounded-lg border bg-white p-2 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100"/><button type="button" disabled={Boolean(enviando)} onClick={()=>salvar(v)} className="inline-flex min-h-11 items-center justify-center gap-1 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60">{enviando===v.id?"Salvando...":<><CheckCircle2 className="h-4 w-4"/>Salvar</>}</button></div>})}</div> : <p className="py-5 text-sm text-slate-500">Não há serviços fechados correspondentes à pesquisa.</p>}</section>;
}
