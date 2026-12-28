import { useState } from "react";
import { acaoDrso } from "../../services/drsoService.js";

const TIPOS = [
  ["06_12_FEIRA", "06h às 12h (Feira)"],
  ["10_16", "10h às 16h"],
  ["17_23", "17h às 23h"],
  ["18_00", "18h às 00h"],
  ["QUALQUER", "Qualquer horário"],
  ["OUTRO", "Outros horários"],
];
const hojeFortaleza = () => {
  const partes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  return `${partes.find((item) => item.type === "year").value}-${partes.find((item) => item.type === "month").value}-${partes.find((item) => item.type === "day").value}`;
};
const dataBR = (valor) => String(valor || "").split("-").reverse().join("/");

export default function MinhasDisponibilidades({ disponibilidades = [], atualizar }) {
  const [data, setData] = useState(hojeFortaleza);
  const [tipo, setTipo] = useState("06_12_FEIRA");
  const [inicio, setInicio] = useState("06:00");
  const [fim, setFim] = useState("12:00");
  const [editando, setEditando] = useState("");
  const [erro, setErro] = useState("");
  const [sucesso, setSucesso] = useState("");
  const [enviando, setEnviando] = useState(false);

  const selecionarTipo = (valor) => {
    setTipo(valor);
    const horarios = { "06_12_FEIRA": ["06:00", "12:00"], "10_16": ["10:00", "16:00"], "17_23": ["17:00", "23:00"], "18_00": ["18:00", "00:00"] }[valor];
    if (horarios) { setInicio(horarios[0]); setFim(horarios[1]); }
  };

  const salvar = async (event) => {
    event.preventDefault();
    setErro(""); setSucesso(""); setEnviando(true);
    try {
      await acaoDrso({ acao: editando ? "disponibilidade_editar" : "disponibilidade_criar", disponibilidade_id: editando || undefined, data_servico: data, tipo_horario: tipo, horario_inicio: tipo === "OUTRO" ? inicio : undefined, horario_fim: tipo === "OUTRO" ? fim : undefined });
      setEditando(""); setSucesso("Disponibilidade salva.");
      await atualizar?.();
    } catch (error) { setErro(error.message || "Não foi possível salvar a disponibilidade."); }
    finally { setEnviando(false); }
  };

  const editar = (item) => {
    setData(item.data_servico); setTipo(item.tipo_horario);
    setInicio(item.horario_inicio?.slice(0, 5) || "06:00"); setFim(item.horario_fim?.slice(0, 5) || "12:00");
    setEditando(item.id); setErro(""); setSucesso("");
  };

  const cancelar = async (id) => {
    setErro(""); setSucesso(""); setEnviando(true);
    try { await acaoDrso({ acao: "disponibilidade_cancelar", disponibilidade_id: id }); setSucesso("Disponibilidade cancelada."); await atualizar?.(); }
    catch (error) { setErro(error.message || "Não foi possível cancelar a disponibilidade."); }
    finally { setEnviando(false); }
  };

  const lista = [...disponibilidades].sort((a, b) => a.data_servico.localeCompare(b.data_servico) || String(a.horario_inicio || "").localeCompare(String(b.horario_inicio || "")));
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
    <h2 className="font-bold text-slate-800">Minhas disponibilidades</h2>
    <p className="mt-1 text-xs text-slate-500">Informe quando pode trabalhar. A disponibilidade não cria nem confirma um serviço.</p>
    {erro && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-2 text-sm text-rose-700">{erro}</p>}
    {sucesso && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-2 text-sm text-emerald-700">{sucesso}</p>}
    <form onSubmit={salvar} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]">
      <label className="text-xs font-semibold text-slate-600">Data<input type="date" min={hojeFortaleza()} required value={data} onChange={(event) => setData(event.target.value)} className="mt-1 block w-full rounded-lg border p-2 text-sm" /></label>
      <label className="text-xs font-semibold text-slate-600">Horário<select value={tipo} onChange={(event) => selecionarTipo(event.target.value)} className="mt-1 block w-full rounded-lg border bg-white p-2 text-sm">{TIPOS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      {tipo === "OUTRO" && <div className="grid grid-cols-2 gap-2"><label className="text-xs font-semibold text-slate-600">Início<input type="time" required value={inicio} onChange={(event) => setInicio(event.target.value)} className="mt-1 block w-full rounded-lg border p-2 text-sm" /></label><label className="text-xs font-semibold text-slate-600">Fim<input type="time" required value={fim} onChange={(event) => setFim(event.target.value)} className="mt-1 block w-full rounded-lg border p-2 text-sm" /></label></div>}
      <button disabled={enviando} className="self-end rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{enviando ? "Salvando…" : editando ? "Salvar alteração" : "Registrar disponibilidade"}</button>
      {editando && <button type="button" onClick={() => setEditando("")} className="self-end rounded-lg border px-4 py-2 text-sm font-semibold">Cancelar edição</button>}
    </form>
    <ul className="mt-4 divide-y rounded-xl border">
      {lista.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"><div><strong>{dataBR(item.data_servico)}</strong><span className="ml-2 text-slate-600">{TIPOS.find(([value]) => value === item.tipo_horario)?.[1] || "Horário"}{item.tipo_horario === "OUTRO" ? ` · ${item.horario_inicio?.slice(0, 5)}–${item.horario_fim?.slice(0, 5)}` : ""}</span><span className="ml-2 text-xs text-slate-500">{item.situacao === "SELECIONADA" ? "Selecionada para uma escala" : "Disponível"}</span></div>{item.situacao === "DISPONIVEL" && <div className="flex gap-2"><button type="button" onClick={() => editar(item)} className="rounded-md border px-2 py-1 text-xs font-semibold">Alterar</button><button type="button" disabled={enviando} onClick={() => cancelar(item.id)} className="rounded-md border border-rose-200 px-2 py-1 text-xs font-semibold text-rose-700">Cancelar</button></div>}</li>)}
      {lista.length === 0 && <li className="p-3 text-sm text-slate-500">Nenhuma disponibilidade neste mês.</li>}
    </ul>
  </section>;
}
