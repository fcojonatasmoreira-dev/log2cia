import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import ModuleNavigation from "../../src/components/layout/ModuleNavigation.jsx";
import EscalasWorkspaceDRSO from "../../src/components/drso/EscalasWorkspaceDRSO.jsx";
import { agregarHorasDrso } from "../../src/utils/drsoVar.js";
import "../../src/index.css";

const data = "2099-12-01";
const harnessParams = new URLSearchParams(location.search);
const latencyMs = Math.max(0, Number(harnessParams.get("latency")) || 0);
const baselineMode = harnessParams.get("baseline") === "1";
const aguardar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
globalThis.__drsoMode = harnessParams.get("mode") === "policial" ? "policial" : "administrativo";
globalThis.__drsoPerf = { requests: [], actions: [], baselineMode, latencyMs };
const policiais = [
  { id: "local-a", nome_guerra: "SINTÉTICO UM", numeral: "0101", matricula: "900001", posto_graduacao: "Capitão", role: "policial", origem_efetivo: "local" },
  { id: "local-b", nome_guerra: "SINTÉTICO DOIS", numeral: "0102", matricula: "900002", posto_graduacao: "Soldado", role: "policial", origem_efetivo: "local" },
  { id: "local-c", nome_guerra: "SINTÉTICO TRÊS", numeral: "0103", matricula: "900003", posto_graduacao: "Cabo", role: "policial", origem_efetivo: "local" },
  { id: "local-d", nome_guerra: "SINTÉTICO QUATRO", numeral: "0104", matricula: "900004", posto_graduacao: "Cabo", role: "policial", origem_efetivo: "local" },
];
const escalas = [
  { id: "scale-open", data_servico: data, horario_inicio: "06:00", horario_fim: "12:00", local: "Área sintética A", viatura: "VTR-SINT-01", vagas: 2, status: "aberta", observacoes: "Fixture sem dados reais." },
  { id: "scale-open-same-time", data_servico: data, horario_inicio: "06:00", horario_fim: "12:00", local: "Área sintética D", viatura: "VTR-SINT-04", vagas: 1, status: "aberta", observacoes: "Horário duplicado para testar a escala-alvo." },
  { id: "scale-closed", data_servico: data, horario_inicio: "12:00", horario_fim: "18:00", local: "Área sintética B", viatura: "VTR-SINT-02", vagas: 2, status: "fechada", observacoes: "Fixture sem dados reais." },
  { id: "scale-next", data_servico: "2099-12-02", horario_inicio: "18:00", horario_fim: "00:00", local: "Área sintética C", viatura: "VTR-SINT-03", vagas: 2, status: "aberta" },
];
const vinculos = [
  { id: "link-a", escala_id: "scale-open", policial_id: "local-a", disponibilidade_id: "avail-a", status: "selecionado", modalidade_servico: "VOLUNTARIA", realizacao_status: "LEGADO_NAO_CONFIRMADO", funcao: "Comandante" },
  { id: "link-b", escala_id: "scale-closed", policial_id: "local-b", status: "selecionado", modalidade_servico: "COMPULSORIA", realizacao_status: "PROGRAMADO", funcao: "Motorista" },
  { id: "link-closed-volunteer", escala_id: "scale-closed", policial_id: "local-c", status: "voluntario", modalidade_servico: "VOLUNTARIA", realizacao_status: "LEGADO_NAO_CONFIRMADO" },
];
const disponibilidades = [
  { id: "avail-a", policial_id: "local-a", data_servico: data, tipo_horario: "06_12_FEIRA", horario_inicio: "06:00", horario_fim: "12:00", situacao: "SELECIONADA", escala_id: "scale-open" },
  { id: "avail-b-first", policial_id: "local-b", data_servico: data, tipo_horario: "OUTRO", horario_inicio: "10:00", horario_fim: "16:00", situacao: "DISPONIVEL" },
  { id: "avail-b", policial_id: "local-b", data_servico: data, tipo_horario: "OUTRO", horario_inicio: "06:00", horario_fim: "12:00", situacao: "DISPONIVEL" },
  { id: "avail-c", policial_id: "local-c", data_servico: data, tipo_horario: "OUTRO", horario_inicio: "06:00", horario_fim: "12:00", situacao: "DISPONIVEL" },
  { id: "avail-d", policial_id: "local-d", data_servico: data, tipo_horario: "OUTRO", horario_inicio: "06:00", horario_fim: "12:00", situacao: "DISPONIVEL" },
  { id: "avail-old", policial_id: "local-b", data_servico: data, tipo_horario: "10_16", horario_inicio: "10:00", horario_fim: "16:00", situacao: "CANCELADA" },
];

globalThis.__drsoFixtureSnapshot = { escalas, vinculos };
globalThis.fetch = async (input) => {
  const url = new URL(String(input), location.href);
  if (url.pathname === "/api/drso" && ["pre_var", "var_geral"].includes(url.searchParams.get("acao"))) {
    globalThis.__drsoPerf.requests.push({ method: "GET", action: url.searchParams.get("acao"), at: performance.now() });
    await aguardar(latencyMs);
    const snapshot = globalThis.__drsoFixtureSnapshot;
    const acao = url.searchParams.get("acao");
    let resultado = agregarHorasDrso({ policiais, escalas: snapshot.escalas, vinculos: snapshot.vinculos, modo: acao === "pre_var" ? "pre_var" : "oficial" })
      .map(({ id, externo, horas_oficiais, horas_pre_selecionadas, total_previsto }) => ({ id, externo, horas_oficiais, horas_pre_selecionadas, total_previsto }));
    if (globalThis.__drsoMode === "policial") resultado = resultado.filter((linha) => !policiais.some((policial) => policial.id === linha.id && policial.posto_graduacao === "Capitão"));
    return new Response(JSON.stringify({ resultado, pode_ver_totais_oficiais: globalThis.__drsoMode !== "policial" }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return new Response(JSON.stringify({ error: "Fixture sintético: chamada externa bloqueada." }), { status: 400, headers: { "content-type": "application/json" } });
};

export function Demo() {
  const [modo, setModo] = useState(globalThis.__drsoMode);
  const [dia, setDia] = useState(data);
  const [escalasDemo, setEscalasDemo] = useState(escalas);
  const [vinculosDemo, setVinculosDemo] = useState(vinculos);
  const [disponibilidadesDemo, setDisponibilidadesDemo] = useState(disponibilidades);
  const [escalaEditando, setEscalaEditando] = useState(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const sincronizarFixture = (novasEscalas, novosVinculos) => {
    globalThis.__drsoFixtureSnapshot = { escalas: novasEscalas, vinculos: novosVinculos };
    setEscalasDemo(novasEscalas);
    setVinculosDemo(novosVinculos);
  };
  const executarFixture = async (body) => {
    const iniciou = performance.now();
    globalThis.__drsoPerf.requests.push({ method: "POST", action: body.acao, at: iniciou });
    if (baselineMode) setEnviando(true);
    const pessoaOperada = body.policial_id || disponibilidadesDemo.find((item) => item.id === body.disponibilidade_id)?.policial_id;
    const delayPessoa = harnessParams.get("ordem") === "invertida" && pessoaOperada === "local-c" ? Math.floor(latencyMs / 5) : latencyMs;
    await aguardar(delayPessoa);
    if (harnessParams.get("falha") === pessoaOperada) {
      if (baselineMode) setEnviando(false);
      globalThis.__drsoPerf.actions.push({ action: body.acao, duration_ms: Math.round(performance.now() - iniciou), falhou: true });
      throw new Error("Falha sintética da seleção.");
    }
    const snapshotAtual = globalThis.__drsoFixtureSnapshot;
    const escalaAtual = snapshotAtual.escalas.find((item) => item.id === body.escala_id);
    let escalaAtualizada = escalaAtual;
    let vinculosAtualizados = snapshotAtual.vinculos;
    if (body.acao === "fechar_escala") {
      escalaAtualizada = { ...escalaAtual, status: "fechada", fechada_em: new Date().toISOString(), fechada_por: "local-a" };
      vinculosAtualizados = vinculosDemo.map((item) => item.escala_id === body.escala_id && item.status === "selecionado" ? { ...item, realizacao_status: "PROGRAMADO", realizacao_por: "local-a" } : item);
    } else if (body.acao === "reabrir_escala") {
      escalaAtualizada = { ...escalaAtual, status: "aberta", fechada_em: null, fechada_por: null };
    } else if (body.acao === "atualizar_escala") {
      escalaAtualizada = { ...escalaAtual, horario_inicio: body.horario_inicio, horario_fim: body.horario_fim };
      setEscalaEditando(null);
    } else if (body.acao === "selecionar_disponibilidade") {
      const disponibilidade = disponibilidadesDemo.find((item) => item.id === body.disponibilidade_id);
      if (disponibilidade) {
        setDisponibilidadesDemo((atuais) => atuais.map((item) => item.id === disponibilidade.id ? { ...item, situacao: "SELECIONADA", escala_id: body.escala_id } : item));
        vinculosAtualizados = [...snapshotAtual.vinculos, { id: `link-${pessoaOperada}-${body.escala_id}`, escala_id: body.escala_id, policial_id: disponibilidade.policial_id, disponibilidade_id: disponibilidade.id, status: "selecionado", modalidade_servico: "VOLUNTARIA", realizacao_status: "LEGADO_NAO_CONFIRMADO" }];
      }
    } else if (body.acao === "selecionar_voluntario") {
      vinculosAtualizados = snapshotAtual.vinculos.map((item) => item.escala_id === body.escala_id && item.policial_id === body.policial_id ? { ...item, status: body.selecionar ? "selecionado" : "voluntario" } : item);
      if (!body.selecionar) {
        const vinculo = snapshotAtual.vinculos.find((item) => item.escala_id === body.escala_id && item.policial_id === body.policial_id);
        if (vinculo?.disponibilidade_id) {
          setDisponibilidadesDemo((atuais) => atuais.map((item) => item.id === vinculo.disponibilidade_id ? { ...item, situacao: "DISPONIVEL", escala_id: null } : item));
          vinculosAtualizados = vinculosAtualizados.map((item) => item.id === vinculo.id ? { ...item, disponibilidade_id: null } : item);
        }
      }
    }
    const novasEscalas = escalasDemo.map((item) => item.id === body.escala_id ? escalaAtualizada : item);
    sincronizarFixture(novasEscalas, vinculosAtualizados);
    if (baselineMode) {
      globalThis.__drsoPerf.requests.push({ method: "GET", action: "modulo", at: performance.now() });
      await aguardar(latencyMs);
      setRefreshVersion((atual) => atual + 1);
    }
    globalThis.__drsoPerf.actions.push({ action: body.acao, duration_ms: Math.round(performance.now() - iniciou), escala_id: body.escala_id, policial_id: body.policial_id || disponibilidadesDemo.find((item) => item.id === body.disponibilidade_id)?.policial_id });
    document.querySelector("#fixture").textContent = `Sintético: ${body.acao} · ${Math.round(performance.now() - iniciou)} ms · ${body.escala_id} · ${vinculosAtualizados.filter((item) => item.escala_id === body.escala_id && item.status === "selecionado").length}/${escalaAtualizada.vagas} vagas.`;
    if (baselineMode) setEnviando(false);
    return { escala: escalaAtualizada, ...(body.acao === "fechar_escala" ? { voluntarios: vinculosAtualizados.filter((item) => item.escala_id === body.escala_id) } : {}) };
  };
  return <MemoryRouter initialEntries={["/drso"]}>
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" aria-pressed={modo === "policial"} onClick={() => { globalThis.__drsoMode = "policial"; setModo("policial"); }} className="min-h-10 rounded-lg border bg-white px-3 text-sm">Modo Policial</button>
        <button type="button" aria-pressed={modo === "administrativo"} onClick={() => { globalThis.__drsoMode = "administrativo"; setModo("administrativo"); }} className="min-h-10 rounded-lg border bg-white px-3 text-sm">Modo Administrativo</button>
        <button type="button" onClick={() => { document.documentElement.dataset.theme = "claro"; }} className="rounded-lg border bg-white px-3 py-2 text-sm">Tema claro</button>
        <button type="button" onClick={() => { document.documentElement.dataset.theme = "escuro"; }} className="rounded-lg border bg-white px-3 py-2 text-sm">Tema escuro</button>
      </div>
      <ModuleNavigation usuario={{ role: "master", is_master: true }} />
      <EscalasWorkspaceDRSO
        escalas={escalasDemo}
        vinculos={vinculosDemo}
        disponibilidades={disponibilidadesDemo}
        policiais={policiais}
        usuarioId={harnessParams.get("self") === "1" ? "local-b" : "local-a"}
        gerenciar={modo === "administrativo"}
        pessoal={modo === "policial"}
        consultarVar
        consultarPreVar={modo === "administrativo"}
        refreshToken={refreshVersion + escalasDemo.filter((item) => item.status === "fechada").length + (modo === "policial" ? 1000 : 0)}
        carregando={false}
        diaSelecionado={dia}
        setDiaSelecionado={setDia}
        executando={enviando}
        executar={executarFixture}
        editarEscala={(escala) => setEscalaEditando(escala)}
        iniciarNovaEscala={() => { document.querySelector("#fixture").textContent = `Nova escala pré-preenchida para ${dia}`; }}
        policiaisEncontrados={() => []}
        policialDireto={{}}
        setPolicialDireto={() => {}}
        funcoesPorEscala={() => new Map()}
        policialDoVinculo={(vinculo) => policiais.find((policial) => policial.id === vinculo.policial_id)}
      />
      {escalaEditando && <section aria-label="Edição sintética" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm"><span>Simulação de edição da escala {escalaEditando.local}</span><button type="button" className="ml-3 min-h-9 rounded-lg bg-amber-700 px-3 font-semibold text-white" onClick={() => executarFixture({ acao: "atualizar_escala", escala_id: escalaEditando.id, horario_inicio: "07:00", horario_fim: "14:00" })}>Salvar edição sintética (07:00–14:00)</button></section>}
    </div>
  </MemoryRouter>;
}

createRoot(document.querySelector("#app")).render(React.createElement(Demo));
