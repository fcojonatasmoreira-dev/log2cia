import { useEffect, useMemo, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { filtrarDisponibilidadesCompativeis } from "../../utils/drsoAvailability.js";
import { ordenarRegistrosPorAntiguidade, policialCorrespondeBusca } from "../../utils/hierarquiaPolicial.js";

const chavePessoa = (id, externo = false) => `${externo ? "e" : "i"}:${id}`;
const faixa = (item) => item.tipo_horario === "QUALQUER" ? "Qualquer horário" : `${String(item.horario_inicio || "").slice(0, 5)}–${String(item.horario_fim || "").slice(0, 5)}`;
const formatarHoras = (valor) => `${Number(valor || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} h`;

export default function VARDoDiaDRSO({ data, escalas = [], vinculos = [], disponibilidades = [], policiais = [], consultarVar = false, consultarPreVar = false, refreshToken = 0 }) {
  const periodo = data?.slice(0, 7) || "";
  const [busca, setBusca] = useState("");
  const [abaHorario, setAbaHorario] = useState("todos");
  const [consulta, setConsulta] = useState({ chave: "", linhas: [], erro: "" });
  const acaoVar = consultarPreVar ? "pre_var" : "var_geral";
  const carregarTotais = consultarVar || consultarPreVar;
  const chaveConsulta = `${periodo}:${acaoVar}:${refreshToken}`;
  const carregando = carregarTotais && Boolean(periodo) && consulta.chave !== chaveConsulta;

  useEffect(() => {
    if (!periodo || !carregarTotais) return undefined;
    let ativa = true;
    const params = new URLSearchParams({ acao: acaoVar, mes: periodo });
    fetch(`/api/drso?${params}`, { credentials: "include" })
      .then(async (response) => {
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || "Não foi possível consultar o VAR do mês.");
        if (ativa) setConsulta({ chave: chaveConsulta, linhas: json.resultado || [], erro: "" });
      })
      .catch((errorConsulta) => { if (ativa) setConsulta({ chave: chaveConsulta, linhas: [], erro: errorConsulta.message }); });
    return () => { ativa = false; };
  }, [periodo, carregarTotais, acaoVar, chaveConsulta]);

  const escalasDoDia = useMemo(() => escalas
    .filter((item) => item.data_servico === data)
    .slice()
    .sort((a, b) => `${a.horario_inicio}|${a.horario_fim}|${a.id}`.localeCompare(`${b.horario_inicio}|${b.horario_fim}|${b.id}`)), [data, escalas]);
  const abas = useMemo(() => [...new Map(escalasDoDia.map((item) => [faixa(item), faixa(item)])).values()], [escalasDoDia]);
  const abaHorarioAtual = abaHorario === "todos" || abas.includes(abaHorario) ? abaHorario : "todos";
  const escalaSelecionada = abaHorarioAtual === "todos" ? null : escalasDoDia.find((item) => faixa(item) === abaHorarioAtual);

  const linhas = useMemo(() => {
    const porPessoa = new Map();
    const garantir = (id, externo = false) => {
      if (!id) return null;
      const chave = chavePessoa(id, externo);
      if (porPessoa.has(chave)) return porPessoa.get(chave);
      const policial = policiais.find((item) => item.id === id && Boolean(item.origem_efetivo === "externo") === externo) || {};
      const linha = { chave, policial, horarios: new Set(), situacoes: new Set(), voluntariedades: new Set() };
      porPessoa.set(chave, linha);
      return linha;
    };
    const disponibilidadesDoDia = disponibilidades.filter((item) => item.data_servico === data);
    for (const disponibilidade of disponibilidadesDoDia) {
      const externo = Boolean(disponibilidade.policial_externo_id);
      const linha = garantir(disponibilidade.policial_externo_id || disponibilidade.policial_id, externo);
      if (!linha) continue;
      linha.horarios.add(faixa(disponibilidade));
      linha.voluntariedades.add(disponibilidade.id || `${faixa(disponibilidade)}:${disponibilidade.situacao}`);
      if (disponibilidade.situacao === "CANCELADA") linha.situacoes.add("Voluntariedade cancelada");
      else if (disponibilidade.situacao === "DISPONIVEL") linha.situacoes.add("Disponível");
      else if (!disponibilidade.escala_id) linha.situacoes.add("Pré-selecionado");
    }
    for (const vinculo of vinculos.filter((item) => ["voluntario", "selecionado", "desistencia_solicitada"].includes(item.status))) {
      const escala = escalasDoDia.find((item) => item.id === vinculo.escala_id);
      if (!escala) continue;
      const externo = Boolean(vinculo.policial_externo_id);
      const linha = garantir(vinculo.policial_externo_id || vinculo.policial_id, externo);
      if (!linha) continue;
      const estado = vinculo.status === "selecionado" ? "Pré-selecionado" : vinculo.status === "desistencia_solicitada" ? "Desistência pendente" : "Voluntário da escala";
      linha.situacoes.add(`${estado} · escala ${escala.status === "fechada" ? "fechada" : "aberta"}`);
      linha.horarios.add(faixa(escala));
      if (vinculo.status !== "selecionado") linha.voluntariedades.add(vinculo.id || `${escala.id}:${vinculo.status}`);
    }

    const linhasMetricas = consulta.chave === chaveConsulta ? consulta.linhas : [];
    const metricas = new Map(linhasMetricas.map((item) => [chavePessoa(item.id, item.externo), item]));
    return ordenarRegistrosPorAntiguidade([...porPessoa.values()].map((linha) => {
      const horas = metricas.get(linha.chave) || {};
      return { ...linha, horarios: [...linha.horarios], situacoes: [...linha.situacoes], voluntariedades: linha.voluntariedades.size, horasOficiais: Number(horas.horas_oficiais || 0), horasPreSelecionadas: Number(horas.horas_pre_selecionadas || 0), totalPrevisto: Number(horas.total_previsto || 0) };
    }), (item) => item.policial);
  }, [data, periodo, acaoVar, chaveConsulta, escalasDoDia, vinculos, disponibilidades, policiais, consulta.chave, consulta.linhas]);

  const candidatosHorario = useMemo(() => {
    if (!escalaSelecionada) return null;
    const compativeis = new Set(filtrarDisponibilidadesCompativeis(disponibilidades.filter((item) => item.data_servico === data && item.situacao !== "CANCELADA"), escalaSelecionada)
      .map((item) => chavePessoa(item.policial_externo_id || item.policial_id, Boolean(item.policial_externo_id))));
    for (const vinculo of vinculos) if (vinculo.escala_id === escalaSelecionada.id && ["voluntario", "selecionado", "desistencia_solicitada"].includes(vinculo.status)) {
      compativeis.add(chavePessoa(vinculo.policial_externo_id || vinculo.policial_id, Boolean(vinculo.policial_externo_id)));
    }
    return compativeis;
  }, [data, escalaSelecionada, disponibilidades, vinculos]);
  const filtradas = linhas.filter((item) => (!candidatosHorario || candidatosHorario.has(item.chave)) && (!busca.trim() || policialCorrespondeBusca(item.policial, busca)));
  const erro = carregarTotais && consulta.chave === chaveConsulta ? consulta.erro : "";
  const metricasDisponiveis = carregarTotais && consulta.chave === chaveConsulta && !consulta.erro;

  return <section aria-label={`VAR do dia ${data}`} className="rounded-2xl border border-blue-200 bg-white p-4 shadow-sm drso-dark:border-blue-900 drso-dark:bg-slate-900 sm:p-5">
    <header className="mb-4"><h2 className="text-lg font-bold text-slate-900 drso-dark:text-slate-100">VAR do dia · {String(data || "").split("-").reverse().join("/")}</h2><p className="text-xs text-slate-500">Disponibilidades não somam horas. As abas mostram voluntários compatíveis com cada horário cadastrado.</p></header>
    <div role="tablist" aria-label="Horários das escalas do dia" className="mb-3 flex flex-wrap gap-2">
      <button type="button" role="tab" aria-selected={abaHorarioAtual === "todos"} onClick={() => setAbaHorario("todos")} className={`min-h-10 rounded-lg border px-3 text-sm font-semibold ${abaHorarioAtual === "todos" ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 text-slate-700 drso-dark:border-slate-600 drso-dark:text-slate-100"}`}>Todos</button>
      {abas.map((horario) => <button key={horario} type="button" role="tab" aria-selected={abaHorarioAtual === horario} onClick={() => setAbaHorario(horario)} className={`min-h-10 rounded-lg border px-3 text-sm font-semibold ${abaHorarioAtual === horario ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 text-slate-700 drso-dark:border-slate-600 drso-dark:text-slate-100"}`}>{horario}</button>)}
    </div>
    <label className="relative mb-3 block"><span className="sr-only">Pesquisar matrícula, numeral ou nome de guerra</span><Search aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-slate-400"/><input value={busca} onChange={(evento) => setBusca(evento.target.value)} placeholder="Matrícula, numeral ou nome de guerra" className="min-h-11 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100" /></label>
    {erro ? <p role="alert" className="mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{erro}</p> : carregando ? <p role="status" className="mb-3 flex items-center gap-2 text-sm text-slate-500"><RefreshCw className="h-4 w-4 animate-spin"/>Carregando totais do VAR…</p> : null}
    {!filtradas.length ? <p className="py-6 text-center text-sm text-slate-500">Nenhum voluntário compatível com a data, horário e busca.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500 drso-dark:bg-slate-800 drso-dark:text-slate-300"><tr><th className="p-3 text-left">Policial</th><th className="p-3 text-left">Horários</th><th className="p-3 text-left">Situação</th>{consultarVar && <th className="p-3 text-right">VAR oficial do mês</th>}{consultarPreVar && <><th className="p-3 text-right">Pré-selecionado</th><th className="p-3 text-right">Total previsto</th></>}</tr></thead><tbody className="divide-y divide-slate-100 drso-dark:divide-slate-800">{filtradas.map((item) => <tr key={item.chave}><td className="p-3 font-semibold">{[item.policial.posto_graduacao, item.policial.numeral, item.policial.nome_guerra || item.policial.nome_completo].filter(Boolean).join(" ") || "Policial"}{item.policial.origem_efetivo === "externo" && <span className="ml-2 rounded bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-700">Externo</span>}</td><td className="p-3">{item.horarios.join(" · ") || "—"}<span className="mt-1 block text-xs text-slate-500">{item.voluntariedades} registro(s)</span></td><td className="p-3 text-xs">{item.situacoes.join(" · ") || "Sem vínculo em escala"}</td>{consultarVar && <td className="p-3 text-right tabular-nums">{metricasDisponiveis ? formatarHoras(item.horasOficiais) : "—"}</td>}{consultarPreVar && <><td className="p-3 text-right tabular-nums">{metricasDisponiveis ? formatarHoras(item.horasPreSelecionadas) : "—"}</td><td className="p-3 text-right font-bold tabular-nums">{metricasDisponiveis ? formatarHoras(item.totalPrevisto) : "—"}</td></>}</tr>)}</tbody></table></div>}
  </section>;
}
