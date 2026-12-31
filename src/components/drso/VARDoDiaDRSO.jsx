import { useEffect, useMemo, useState } from "react";
import { ArrowUp, Circle, Plus, RefreshCw, Search } from "lucide-react";
import { disponibilidadeCobreServico } from "../../utils/drsoAvailability.js";
import { resolverEscalaDestinoVar } from "../../utils/drsoVar.js";
import { ehPostoOficial, ordenarRegistrosPorAntiguidade, policialCorrespondeBusca } from "../../utils/hierarquiaPolicial.js";

const chavePessoa = (id, externo = false) => `${externo ? "e" : "i"}:${id}`;
const faixa = (item) => `${String(item.horario_inicio || "").slice(0, 5)}–${String(item.horario_fim || "").slice(0, 5)}`;
const formatarHoras = (valor) => `${Number(valor || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} h`;

export default function VARDoDiaDRSO({
  data, escalas = [], vinculos = [], disponibilidades = [], policiais = [], consultarVar = false,
  consultarPreVar = false, refreshToken = 0, escalanteAutorizado = false,
  executando = false, executar,
}) {
  const periodo = data?.slice(0, 7) || "";
  const [busca, setBusca] = useState("");
  const [abaHorario, setAbaHorario] = useState("todos");
  const [escalaDestinoId, setEscalaDestinoId] = useState("");
  const [consulta, setConsulta] = useState({ chave: "", linhas: [], erro: "", podeVerTotaisOficiais: false });
  // O VAR diário precisa das parcelas oficial e pré-selecionada na mesma resposta.
  // A API aplica o filtro hierárquico também às sessões em modo Policial.
  const acaoVar = "pre_var";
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
        if (ativa) setConsulta({ chave: chaveConsulta, linhas: json.resultado || [], erro: "", podeVerTotaisOficiais: json.pode_ver_totais_oficiais === true });
      })
      .catch((errorConsulta) => { if (ativa) setConsulta({ chave: chaveConsulta, linhas: [], erro: errorConsulta.message, podeVerTotaisOficiais: false }); });
    return () => { ativa = false; };
  }, [periodo, carregarTotais, acaoVar, chaveConsulta]);

  const escalasDoDia = useMemo(() => escalas
    .filter((item) => item.data_servico === data)
    .slice()
    .sort((a, b) => `${a.horario_inicio}|${a.horario_fim}|${a.id}`.localeCompare(`${b.horario_inicio}|${b.horario_fim}|${b.id}`)), [data, escalas]);
  const abas = useMemo(() => [...new Map(escalasDoDia.map((item) => [faixa(item), faixa(item)])).values()], [escalasDoDia]);
  const abaHorarioAtual = abaHorario === "todos" || abas.includes(abaHorario) ? abaHorario : "todos";
  const escalasDestino = abaHorarioAtual === "todos"
    ? escalasDoDia
    : escalasDoDia.filter((item) => faixa(item) === abaHorarioAtual);
  const escalaSelecionada = resolverEscalaDestinoVar(escalasDoDia, abaHorarioAtual, escalaDestinoId);

  const linhas = useMemo(() => {
    const porPessoa = new Map();
    const garantir = (id, externo = false) => {
      if (!id) return null;
      const chave = chavePessoa(id, externo);
      if (porPessoa.has(chave)) return porPessoa.get(chave);
      const policial = policiais.find((item) => item.id === id && Boolean(item.origem_efetivo === "externo") === externo) || {};
      const linha = { chave, policial, horarios: new Set(), situacoes: new Set(), disponibilidades: [], vinculos: [] };
      porPessoa.set(chave, linha);
      return linha;
    };

    for (const disponibilidade of disponibilidades) {
      if (disponibilidade.data_servico !== data || !["DISPONIVEL", "SELECIONADA"].includes(disponibilidade.situacao)) continue;
      const escalasCompativeis = escalasDoDia.filter((item) => disponibilidadeCobreServico(disponibilidade, item));
      if (!escalasCompativeis.length) continue;
      const externo = Boolean(disponibilidade.policial_externo_id);
      const linha = garantir(disponibilidade.policial_externo_id || disponibilidade.policial_id, externo);
      if (!linha) continue;
      if (disponibilidade.situacao === "DISPONIVEL") linha.disponibilidades.push(disponibilidade);
      for (const escala of escalasCompativeis) linha.horarios.add(faixa(escala));
      linha.situacoes.add(disponibilidade.situacao === "SELECIONADA" ? "Vinculado" : "Disponível");
    }

    for (const vinculo of vinculos) {
      if (!["voluntario", "selecionado", "desistencia_solicitada"].includes(vinculo.status)) continue;
      const escala = escalasDoDia.find((item) => item.id === vinculo.escala_id);
      if (!escala) continue;
      const externo = Boolean(vinculo.policial_externo_id);
      const linha = garantir(vinculo.policial_externo_id || vinculo.policial_id, externo);
      if (!linha) continue;
      linha.vinculos.push(vinculo);
      linha.horarios.add(faixa(escala));
      linha.situacoes.add(vinculo.status === "selecionado" ? "Pré-selecionado" : vinculo.status === "desistencia_solicitada" ? "Desistência pendente" : "Voluntário da escala");
    }

    const linhasMetricas = consulta.chave === chaveConsulta ? consulta.linhas : [];
    const metricas = new Map(linhasMetricas.map((item) => [chavePessoa(item.id, item.externo), item]));
    return ordenarRegistrosPorAntiguidade([...porPessoa.values()].map((linha) => {
      const horas = metricas.get(linha.chave) || {};
      return { ...linha, horarios: [...linha.horarios], situacoes: [...linha.situacoes], horasOficiais: Number(horas.horas_oficiais || 0), horasPreSelecionadas: Number(horas.horas_pre_selecionadas || 0), totalPrevisto: Number(horas.total_previsto || 0) };
    }), (item) => item.policial);
  }, [data, chaveConsulta, escalasDoDia, vinculos, disponibilidades, policiais, consulta.chave, consulta.linhas]);

  const filtradas = linhas.filter((item) => {
    const possuiSelecaoNoDia = item.vinculos.some((vinculo) => ["selecionado", "desistencia_solicitada"].includes(vinculo.status));
    const horarioCompativel = abaHorarioAtual === "todos" || item.horarios.includes(abaHorarioAtual);
    return (horarioCompativel || possuiSelecaoNoDia) && policialCorrespondeBusca(item.policial, busca);
  });
  const erro = carregarTotais && consulta.chave === chaveConsulta ? consulta.erro : "";
  const metricasDisponiveis = carregarTotais && consulta.chave === chaveConsulta && !consulta.erro;
  const podeVerTotaisOficiais = metricasDisponiveis && consulta.podeVerTotaisOficiais;
  const selecionar = (linha) => {
    if (!escalaSelecionada || !escalanteAutorizado || executando) return;
    const vinculoAtivo = linha.vinculos.find((item) => ["selecionado", "desistencia_solicitada"].includes(item.status));
    const escalaAtiva = escalasDoDia.find((item) => item.id === vinculoAtivo?.escala_id);
    if (vinculoAtivo) {
      if (vinculoAtivo.status === "selecionado" && vinculoAtivo.origem !== "direto" && escalaAtiva?.status === "aberta") {
        executar?.({ acao: "selecionar_voluntario", escala_id: escalaAtiva.id, policial_id: linha.policial.id, selecionar: false }, "Policial retirado da pré-escala.");
      }
      return;
    }
    if (escalaSelecionada.status !== "aberta") return;
    const vinculo = linha.vinculos.find((item) => item.escala_id === escalaSelecionada.id);
    if (vinculo?.status === "voluntario") {
      executar?.({ acao: "selecionar_voluntario", escala_id: escalaSelecionada.id, policial_id: linha.policial.id, selecionar: true }, "Policial selecionado para a pré-escala.");
    } else if (!vinculo) {
      const disponibilidade = linha.disponibilidades.find((item) => disponibilidadeCobreServico(item, escalaSelecionada));
      if (disponibilidade) executar?.({ acao: "selecionar_disponibilidade", disponibilidade_id: disponibilidade.id, escala_id: escalaSelecionada.id }, "Voluntário selecionado para a pré-escala.");
    }
  };

  return <section aria-label={`VAR do dia ${data}`} className="min-w-0 overflow-hidden rounded-2xl border border-blue-200 bg-white p-3 shadow-sm drso-dark:border-blue-900 drso-dark:bg-slate-900 sm:p-4">
    <header className="mb-3"><h2 className="text-lg font-bold text-slate-900 drso-dark:text-slate-100">VAR do dia · {String(data || "").split("-").reverse().join("/")}</h2><p className="text-xs text-slate-500">Voluntários compatíveis, ordenados por hierarquia e antiguidade. Totais acumulados no mês.</p></header>
    <div role="tablist" aria-label="Horários das escalas do dia" className="mb-3 flex max-w-full gap-2 overflow-x-auto pb-1">
      <button type="button" role="tab" aria-selected={abaHorarioAtual === "todos"} onClick={() => { setAbaHorario("todos"); setEscalaDestinoId(""); }} className={`min-h-10 shrink-0 rounded-lg border px-3 text-sm font-semibold ${abaHorarioAtual === "todos" ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 text-slate-700 drso-dark:border-slate-600 drso-dark:text-slate-100"}`}>Todos</button>
      {abas.map((horario) => <button key={horario} type="button" role="tab" aria-selected={abaHorarioAtual === horario} onClick={() => setAbaHorario(horario)} className={`min-h-10 shrink-0 rounded-lg border px-3 text-sm font-semibold ${abaHorarioAtual === horario ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 text-slate-700 drso-dark:border-slate-600 drso-dark:text-slate-100"}`}>{horario}</button>)}
    </div>
    {(abaHorarioAtual === "todos" || escalasDestino.length > 1) && <label className="mb-3 block text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Escala de destino<select aria-label="Escala de destino do VAR" value={escalaSelecionada?.id || ""} onChange={(evento) => setEscalaDestinoId(evento.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-800 drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100"><option value="">Selecione uma escala</option>{escalasDestino.map((escala) => <option key={escala.id} value={escala.id}>{escala.local || "DRSO"} · {faixa(escala)} · {escala.status === "fechada" ? "Fechada" : "Aberta"}</option>)}</select></label>}
    <label className="relative mb-3 block"><span className="sr-only">Pesquisar matrícula, numeral ou nome de guerra</span><Search aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-slate-400"/><input type="search" value={busca} onChange={(evento) => setBusca(evento.target.value)} placeholder="Matrícula, numeral ou nome de guerra" className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100" /></label>
    {escalaSelecionada && <p className="mb-3 truncate text-xs text-slate-500">Seleção na escala: <span className="font-semibold text-slate-700 drso-dark:text-slate-200">{escalaSelecionada.local || "DRSO"} · {faixa(escalaSelecionada)}</span></p>}
    {erro ? <p role="alert" className="mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{erro}</p> : carregando ? <p role="status" className="mb-3 flex items-center gap-2 text-sm text-slate-500"><RefreshCw className="h-4 w-4 animate-spin"/>Carregando totais do VAR…</p> : null}
    {!filtradas.length ? <p className="py-6 text-center text-sm text-slate-500">Nenhum voluntário compatível com a data, horário e busca.</p> : <div className="max-w-full overflow-x-auto rounded-lg border border-slate-200 drso-dark:border-slate-700"><table className="w-full min-w-[590px] text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500 drso-dark:bg-slate-800 drso-dark:text-slate-300"><tr><th className="p-2 text-left">Policial</th><th title="Horas consolidadas no mês" className="whitespace-nowrap p-2 text-right">Oficial</th><th title="Horas das pré-seleções em escalas abertas no mês" className="whitespace-nowrap p-2 text-right">Pré-VAR</th><th title="Oficial mais Pré-VAR" className="whitespace-nowrap p-2 text-right">Previsto</th><th className="p-2 text-center">Seleção</th></tr></thead><tbody className="divide-y divide-slate-100 drso-dark:divide-slate-800">{filtradas.map((item) => {
      const vinculoAtivo = item.vinculos.find((registro) => ["selecionado", "desistencia_solicitada"].includes(registro.status));
      const escalaAtiva = escalasDoDia.find((registro) => registro.id === vinculoAtivo?.escala_id);
      const vinculoAlvo = item.vinculos.find((registro) => registro.escala_id === escalaSelecionada?.id);
      const disponibilidade = item.disponibilidades.find((registro) => disponibilidadeCobreServico(registro, escalaSelecionada));
      const preSelecaoRetiravel = vinculoAtivo?.status === "selecionado" && vinculoAtivo.origem !== "direto" && escalaAtiva?.status === "aberta";
      const podeAcionar = Boolean(escalanteAutorizado && !executando && (preSelecaoRetiravel && escalaSelecionada?.id === escalaAtiva?.id || !vinculoAtivo && escalaSelecionada?.status === "aberta" && (vinculoAlvo?.status === "voluntario" || !vinculoAlvo && disponibilidade)));
      const nomeVisivel = [item.policial.posto_graduacao, item.policial.numeral, item.policial.nome_guerra || item.policial.nome_completo].filter(Boolean).join(" ") || "Policial";
      const podeMostrarHora = podeVerTotaisOficiais || !ehPostoOficial(item.policial.posto_graduacao);
      const horarioAtivo = faixa(escalaAtiva || {});
      return <tr key={item.chave}>
        <td className="max-w-[210px] p-2 font-semibold"><span className="block truncate">{nomeVisivel}</span>{item.policial.origem_efetivo === "externo" && <span className="text-[10px] font-bold text-violet-700">Externo</span>}</td>
        <td className="whitespace-nowrap p-2 text-right font-medium tabular-nums">{metricasDisponiveis && podeMostrarHora ? formatarHoras(item.horasOficiais) : "—"}</td>
        <td className="whitespace-nowrap p-2 text-right tabular-nums">{metricasDisponiveis && podeMostrarHora ? formatarHoras(item.horasPreSelecionadas) : "—"}</td>
        <td className="whitespace-nowrap p-2 text-right font-semibold tabular-nums">{metricasDisponiveis && podeMostrarHora ? formatarHoras(item.totalPrevisto) : "—"}</td>
        <td className="p-2 text-center">
          {vinculoAtivo ? (podeAcionar ? <button type="button" title={`Retirar ${nomeVisivel} da pré-seleção · ${horarioAtivo}`} aria-label={`Retirar ${nomeVisivel} da pré-seleção · ${horarioAtivo}`} disabled={executando} onClick={() => selecionar(item)} className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full px-2 text-blue-700 disabled:opacity-50"><Circle aria-hidden="true" className="h-4 w-4 fill-current"/><span className="whitespace-nowrap text-xs font-semibold tabular-nums">{horarioAtivo}</span></button> : <span aria-label={`${escalaAtiva?.status === "fechada" ? "Confirmado" : "Pré-selecionado"} às ${horarioAtivo}`} className={`inline-flex items-center justify-center gap-1.5 ${escalaAtiva?.status === "fechada" ? "text-emerald-700" : "text-blue-700"}`} title={`${escalaAtiva?.status === "fechada" ? "Confirmado" : "Pré-selecionado"} ${horarioAtivo}`}>
            {escalaAtiva?.status === "fechada" ? <ArrowUp aria-hidden="true" className="h-5 w-5"/> : <Circle aria-hidden="true" className="h-4 w-4 fill-current"/>}
            <span className="whitespace-nowrap text-xs font-semibold tabular-nums">{horarioAtivo}</span>
          </span>) : podeAcionar ? <button type="button" title={`Selecionar ${nomeVisivel} para ${escalaSelecionada.local || "esta escala"} · ${faixa(escalaSelecionada)}`} aria-label={`Selecionar ${nomeVisivel} para ${escalaSelecionada.local || "esta escala"} · ${faixa(escalaSelecionada)}`} disabled={executando} onClick={() => selecionar(item)} className="inline-grid min-h-9 min-w-9 place-items-center rounded-full text-slate-600 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-50 drso-dark:text-slate-300 drso-dark:hover:bg-blue-950"><Plus aria-hidden="true" className="h-5 w-5"/></button> : <span className="text-slate-400">—</span>}
        </td>
      </tr>;
    })}</tbody></table></div>}
    <div aria-label="Legenda da seleção" className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-600 drso-dark:text-slate-300"><span className="inline-flex items-center gap-1"><Plus className="h-4 w-4"/>Disponível</span><span className="inline-flex items-center gap-1 text-blue-700"><Circle className="h-3.5 w-3.5 fill-current"/>Pré-selecionado</span><span className="inline-flex items-center gap-1 text-emerald-700"><ArrowUp className="h-4 w-4"/>Escala fechada</span></div>
  </section>;
}
