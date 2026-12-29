import { useEffect, useMemo, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { ordenarRegistrosPorAntiguidade, policialCorrespondeBusca } from "../../utils/hierarquiaPolicial.js";

const chavePessoa = (id, externo = false) => `${externo ? "e" : "i"}:${id}`;
const faixa = (item) => item.tipo_horario === "QUALQUER" ? "Qualquer horário" : `${String(item.horario_inicio || "").slice(0, 5)}–${String(item.horario_fim || "").slice(0, 5)}`;
const formatarHoras = (valor) => `${Number(valor || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} h`;

export default function VARDoDiaDRSO({ data, escalas = [], vinculos = [], disponibilidades = [], policiais = [], aoFechar }) {
  const periodo = data?.slice(0, 7) || "";
  const [busca, setBusca] = useState("");
  const [filtroHorario, setFiltroHorario] = useState("");
  const [consulta, setConsulta] = useState({ chave: "", linhas: [], erro: "" });
  const chaveConsulta = `${periodo}|${busca}`;
  const carregando = consulta.chave !== chaveConsulta;
  const linhasVAR = consulta.linhas;
  const erro = carregando ? "" : consulta.erro;

  useEffect(() => {
    if (!periodo) return undefined;
    let ativa = true;
    const params = new URLSearchParams({ acao: "pre_var", mes: periodo });
    fetch(`/api/drso?${params}`, { credentials: "include" })
      .then(async (response) => {
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || "Não foi possível consultar o VAR do mês.");
        if (ativa) setConsulta({ chave: chaveConsulta, linhas: json.resultado || [], erro: "" });
      })
      .catch((errorConsulta) => { if (ativa) setConsulta({ chave: chaveConsulta, linhas: [], erro: errorConsulta.message }); });
    return () => { ativa = false; };
  }, [periodo, chaveConsulta, escalas, vinculos, disponibilidades]);

  const linhas = useMemo(() => {
    const escalasDoDia = escalas.filter((item) => item.data_servico === data);
    const idsEscalasDoDia = new Set(escalasDoDia.map((item) => item.id));
    const porPessoa = new Map();
    const garantir = (id, externo) => {
      const chave = chavePessoa(id, externo);
      if (porPessoa.has(chave)) return porPessoa.get(chave);
      const policial = policiais.find((item) => item.id === id && Boolean(item.origem_efetivo === "externo") === externo) || {};
      const linha = { chave, policial, horarios: new Set(), situacoes: new Set(), voluntariedades: 0 };
      porPessoa.set(chave, linha);
      return linha;
    };
    for (const disponibilidade of disponibilidades.filter((item) => item.data_servico === data)) {
      const externo = Boolean(disponibilidade.policial_externo_id);
      const linha = garantir(disponibilidade.policial_externo_id || disponibilidade.policial_id, externo);
      linha.horarios.add(faixa(disponibilidade));
      linha.voluntariedades += 1;
      if (disponibilidade.situacao === "CANCELADA") linha.situacoes.add("Voluntariedade cancelada");
      else if (disponibilidade.situacao === "DISPONIVEL") linha.situacoes.add("Disponível");
      else if (!disponibilidade.escala_id) linha.situacoes.add("Pré-selecionado");
      if (disponibilidade.escala_id && idsEscalasDoDia.has(disponibilidade.escala_id)) {
        const escala = escalasDoDia.find((item) => item.id === disponibilidade.escala_id);
        if (escala) linha.situacoes.add(`${escala.status === "fechada" ? "Escala fechada" : "Escala aberta"} · ${String(escala.horario_inicio).slice(0, 5)}–${String(escala.horario_fim).slice(0, 5)}`);
      }
    }
    for (const vinculo of vinculos.filter((item) => idsEscalasDoDia.has(item.escala_id) && ["voluntario", "selecionado", "desistencia_solicitada"].includes(item.status))) {
      const externo = Boolean(vinculo.policial_externo_id);
      const linha = garantir(vinculo.policial_externo_id || vinculo.policial_id, externo);
      const escala = escalasDoDia.find((item) => item.id === vinculo.escala_id);
      const estado = vinculo.status === "selecionado" ? "Pré-selecionado" : vinculo.status === "desistencia_solicitada" ? "Desistência pendente" : "Voluntário da escala";
      linha.situacoes.add(`${estado} · ${escala?.status === "fechada" ? "fechada" : "aberta"} · ${String(escala?.horario_inicio || "").slice(0, 5)}–${String(escala?.horario_fim || "").slice(0, 5)}`);
      if (escala) linha.horarios.add(`${String(escala.horario_inicio).slice(0, 5)}–${String(escala.horario_fim).slice(0, 5)}`);
    }
    const metricas = new Map(linhasVAR.map((item) => [chavePessoa(item.id, item.externo), item]));
    return ordenarRegistrosPorAntiguidade([...porPessoa.values()].map((linha) => {
      const horas = metricas.get(linha.chave) || {};
      return { ...linha, horarios: [...linha.horarios], situacoes: [...linha.situacoes], horasOficiais: Number(horas.horas_oficiais || 0), horasPreSelecionadas: Number(horas.horas_pre_selecionadas || 0), totalPrevisto: Number(horas.total_previsto || 0) };
    }), (item) => item.policial);
  }, [data, escalas, vinculos, disponibilidades, policiais, linhasVAR]);

  const horarios = useMemo(() => [...new Set(linhas.flatMap((item) => item.horarios))].sort(), [linhas]);
  const filtradas = linhas.filter((item) => (!filtroHorario || item.horarios.includes(filtroHorario)) && (!busca.trim() || policialCorrespondeBusca(item.policial, busca)));

  return <section aria-label={`VAR do dia ${data}`} className="rounded-2xl border border-blue-200 bg-white p-4 shadow-sm drso-dark:border-blue-900 drso-dark:bg-slate-900 sm:p-5">
    <header className="mb-4 flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-bold text-slate-900 drso-dark:text-slate-100">VAR do dia · {String(data || "").split("-").reverse().join("/")}</h2><p className="text-xs text-slate-500">Disponibilidades não somam horas. O VAR considera somente seleções e serviços elegíveis.</p></div><button type="button" onClick={aoFechar} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold drso-dark:border-slate-600 drso-dark:text-slate-100">Fechar VAR</button></header>
    <div className="mb-3 grid gap-2 sm:grid-cols-[minmax(180px,1fr)_220px]"><label className="relative"><span className="sr-only">Pesquisar matrícula, numeral ou nome de guerra</span><Search aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-slate-400"/><input value={busca} onChange={(evento) => setBusca(evento.target.value)} placeholder="Matrícula, numeral ou nome de guerra" className="min-h-11 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100" /></label><label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Horário<select value={filtroHorario} onChange={(evento) => setFiltroHorario(evento.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100"><option value="">Todos os horários</option>{horarios.map((horario) => <option key={horario}>{horario}</option>)}</select></label></div>
    {erro ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{erro}</p> : carregando ? <p role="status" className="flex items-center gap-2 py-6 text-sm text-slate-500"><RefreshCw className="h-4 w-4 animate-spin"/>Carregando VAR mensal…</p> : !filtradas.length ? <p className="py-6 text-center text-sm text-slate-500">Nenhum voluntário corresponde à data e aos filtros.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500 drso-dark:bg-slate-800 drso-dark:text-slate-300"><tr><th className="p-3 text-left">Policial</th><th className="p-3 text-left">Voluntariedades e horários</th><th className="p-3 text-left">Situação nas escalas</th><th className="p-3 text-right">VAR oficial do mês</th><th className="p-3 text-right">Pré-selecionado</th><th className="p-3 text-right">Total previsto</th></tr></thead><tbody className="divide-y divide-slate-100 drso-dark:divide-slate-800">{filtradas.map((item) => <tr key={item.chave}><td className="p-3 font-semibold">{[item.policial.posto_graduacao, item.policial.numeral, item.policial.nome_guerra || item.policial.nome_completo].filter(Boolean).join(" ") || "Policial"}{item.policial.origem_efetivo === "externo" && <span className="ml-2 rounded bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-700">Externo</span>}</td><td className="p-3"><div className="flex flex-wrap gap-1">{item.horarios.length ? item.horarios.map((horario) => <span key={horario} className="rounded bg-blue-50 px-2 py-1 text-xs text-blue-800 drso-dark:bg-blue-950/50 drso-dark:text-blue-200">{horario}</span>) : "—"}</div><span className="mt-1 block text-xs text-slate-500">{item.voluntariedades} registro(s); horas não somadas por disponibilidade</span></td><td className="p-3 text-xs">{item.situacoes.length ? item.situacoes.join(" · ") : "Sem vínculo em escala"}</td><td className="p-3 text-right tabular-nums">{formatarHoras(item.horasOficiais)}</td><td className="p-3 text-right tabular-nums">{formatarHoras(item.horasPreSelecionadas)}</td><td className="p-3 text-right font-bold tabular-nums">{formatarHoras(item.totalPrevisto)}</td></tr>)}</tbody></table></div>}
  </section>;
}
