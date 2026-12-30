import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import ModuleNavigation from "../../src/components/layout/ModuleNavigation.jsx";
import EscalasWorkspaceDRSO from "../../src/components/drso/EscalasWorkspaceDRSO.jsx";
import { agregarHorasDrso } from "../../src/utils/drsoVar.js";
import "../../src/index.css";

const data = "2099-12-01";
const policiais = [
  { id: "local-a", nome_guerra: "SINTÉTICO UM", numeral: "0101", matricula: "900001", posto_graduacao: "Capitão", role: "policial", origem_efetivo: "local" },
  { id: "local-b", nome_guerra: "SINTÉTICO DOIS", numeral: "0102", matricula: "900002", posto_graduacao: "Soldado", role: "policial", origem_efetivo: "local" },
];
const escalas = [
  { id: "scale-open", data_servico: data, horario_inicio: "06:00", horario_fim: "12:00", local: "Área sintética A", viatura: "VTR-SINT-01", vagas: 1, status: "aberta", observacoes: "Fixture sem dados reais." },
  { id: "scale-closed", data_servico: data, horario_inicio: "12:00", horario_fim: "18:00", local: "Área sintética B", viatura: "VTR-SINT-02", vagas: 2, status: "fechada", observacoes: "Fixture sem dados reais." },
  { id: "scale-next", data_servico: "2099-12-02", horario_inicio: "18:00", horario_fim: "00:00", local: "Área sintética C", viatura: "VTR-SINT-03", vagas: 2, status: "aberta" },
];
const vinculos = [
  { id: "link-a", escala_id: "scale-open", policial_id: "local-a", status: "selecionado", modalidade_servico: "VOLUNTARIA", realizacao_status: "LEGADO_NAO_CONFIRMADO", funcao: "Comandante" },
  { id: "link-b", escala_id: "scale-closed", policial_id: "local-b", status: "selecionado", modalidade_servico: "COMPULSORIA", realizacao_status: "PROGRAMADO", funcao: "Motorista" },
];
const disponibilidades = [
  { id: "avail-a", policial_id: "local-a", data_servico: data, tipo_horario: "06_12_FEIRA", horario_inicio: "06:00", horario_fim: "12:00", situacao: "SELECIONADA", escala_id: "scale-open" },
  { id: "avail-b", policial_id: "local-b", data_servico: data, tipo_horario: "OUTRO", horario_inicio: "19:00", horario_fim: "23:00", situacao: "DISPONIVEL" },
  { id: "avail-c", policial_id: "local-b", data_servico: data, tipo_horario: "10_16", horario_inicio: "10:00", horario_fim: "16:00", situacao: "CANCELADA" },
];

globalThis.__drsoFixtureSnapshot = { escalas, vinculos };
globalThis.fetch = async (input) => {
  const url = new URL(String(input), location.href);
  if (url.pathname === "/api/drso" && url.searchParams.get("acao") === "pre_var") {
    const snapshot = globalThis.__drsoFixtureSnapshot;
    const resultado = agregarHorasDrso({ policiais, escalas: snapshot.escalas, vinculos: snapshot.vinculos, modo: "pre_var" })
      .map(({ id, externo, horas_oficiais, horas_pre_selecionadas, total_previsto }) => ({ id, externo, horas_oficiais, horas_pre_selecionadas, total_previsto }));
    return new Response(JSON.stringify({ resultado }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return new Response(JSON.stringify({ error: "Fixture sintético: chamada externa bloqueada." }), { status: 400, headers: { "content-type": "application/json" } });
};

export function Demo() {
  const [modo, setModo] = useState(() => new URLSearchParams(location.search).get("mode") === "policial" ? "policial" : "administrativo");
  const [dia, setDia] = useState(data);
  const [mes, setMes] = useState("2099-12");
  const [escalasDemo, setEscalasDemo] = useState(escalas);
  const [vinculosDemo, setVinculosDemo] = useState(vinculos);
  const [escalaEditando, setEscalaEditando] = useState(null);
  const sincronizarFixture = (novasEscalas, novosVinculos) => {
    globalThis.__drsoFixtureSnapshot = { escalas: novasEscalas, vinculos: novosVinculos };
    setEscalasDemo(novasEscalas);
    setVinculosDemo(novosVinculos);
  };
  const executarFixture = async (body) => {
    const escalaAtual = escalasDemo.find((item) => item.id === body.escala_id);
    let escalaAtualizada = escalaAtual;
    let vinculosAtualizados = vinculosDemo;
    if (body.acao === "fechar_escala") {
      escalaAtualizada = { ...escalaAtual, status: "fechada", fechada_em: new Date().toISOString(), fechada_por: "local-a" };
      vinculosAtualizados = vinculosDemo.map((item) => item.escala_id === body.escala_id && item.status === "selecionado" ? { ...item, realizacao_status: "PROGRAMADO", realizacao_por: "local-a" } : item);
    } else if (body.acao === "reabrir_escala") {
      escalaAtualizada = { ...escalaAtual, status: "aberta", fechada_em: null, fechada_por: null };
    } else if (body.acao === "atualizar_escala") {
      escalaAtualizada = { ...escalaAtual, horario_inicio: body.horario_inicio, horario_fim: body.horario_fim };
      setEscalaEditando(null);
    }
    const novasEscalas = escalasDemo.map((item) => item.id === body.escala_id ? escalaAtualizada : item);
    sincronizarFixture(novasEscalas, vinculosAtualizados);
    document.querySelector("#fixture").textContent = `Simulado: ${body.acao} · ${novasEscalas.find((item) => item.id === body.escala_id)?.status} · ${vinculosAtualizados.filter((item) => item.escala_id === body.escala_id && item.status === "selecionado").length}/${escalaAtualizada.vagas} vagas.`;
    return { escala: escalaAtualizada, ...(body.acao === "fechar_escala" ? { voluntarios: vinculosAtualizados.filter((item) => item.escala_id === body.escala_id) } : {}) };
  };
  return <MemoryRouter initialEntries={["/drso"]}><div className="space-y-4"><div className="flex flex-wrap justify-end gap-2"><button type="button" aria-pressed={modo === "policial"} onClick={() => setModo("policial")} className="min-h-10 rounded-lg border bg-white px-3 text-sm">Modo Policial</button><button type="button" aria-pressed={modo === "administrativo"} onClick={() => setModo("administrativo")} className="min-h-10 rounded-lg border bg-white px-3 text-sm">Modo Administrativo</button><button type="button" onClick={() => { document.documentElement.dataset.theme = "claro"; }} className="rounded-lg border bg-white px-3 py-2 text-sm">Tema claro</button><button type="button" onClick={() => { document.documentElement.dataset.theme = "escuro"; }} className="rounded-lg border bg-white px-3 py-2 text-sm">Tema escuro</button></div><ModuleNavigation usuario={{ role: "master", is_master: true }} /><EscalasWorkspaceDRSO escalas={escalasDemo} vinculos={vinculosDemo} disponibilidades={disponibilidades} policiais={policiais} usuarioId="local-a" gerenciar={modo === "administrativo"} pessoal={modo === "policial"} consultarVar={modo === "administrativo"} consultarPreVar={modo === "administrativo"} refreshToken={0} carregando={false} mes={mes} setMes={setMes} diaSelecionado={dia} setDiaSelecionado={setDia} executar={executarFixture} atualizarDados={async () => true} editarEscala={(escala) => setEscalaEditando(escala)} iniciarNovaEscala={() => { document.querySelector("#fixture").textContent = `Nova escala pré-preenchida para ${dia}`; }} policiaisEncontrados={() => []} policialDireto={{}} setPolicialDireto={() => {}} funcoesPorEscala={() => new Map()} policialDoVinculo={(vinculo) => policiais.find((policial) => policial.id === vinculo.policial_id)} />{escalaEditando && <section aria-label="Edição sintética" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm"><span>Simulação de edição da escala {escalaEditando.local}</span><button type="button" className="ml-3 min-h-9 rounded-lg bg-amber-700 px-3 font-semibold text-white" onClick={() => executarFixture({ acao: "atualizar_escala", escala_id: escalaEditando.id, horario_inicio: "07:00", horario_fim: "14:00" })}>Salvar edição sintética (07:00–14:00)</button></section>}</div></MemoryRouter>;
}

createRoot(document.querySelector("#app")).render(React.createElement(Demo));
