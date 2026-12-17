import { useMemo, useState } from "react";
import { prepararImportacaoAreaOperacao, salvarImportacaoAreaOperacao } from "../../services/areasOperacaoService";

function caminhos(geometry) {
  const rings = geometry.type === "Polygon" ? geometry.coordinates : geometry.coordinates.flat();
  const points = rings.flat();
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const project = ([x, y]) => `${12 + ((x - minX) / (maxX - minX || 1)) * 376},${212 - ((y - minY) / (maxY - minY || 1)) * 188}`;
  return rings.map((ring) => ring.map(project).join(" "));
}

async function arquivoBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { nome_arquivo: file.name, conteudo_base64: btoa(binary) };
}

function chaveNome(value) { return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim(); }

export default function ImportadorKmlAreasOperacao({ macroareas, aoFechar, aoConcluir }) {
  const [file, setFile] = useState(null), [upload, setUpload] = useState(null), [features, setFeatures] = useState([]), [choices, setChoices] = useState({});
  const [step, setStep] = useState("arquivo"), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const microNames = useMemo(() => new Map(macroareas.map((macro) => [macro.id, new Set((macro.microareas_operacao || []).map((item) => chaveNome(item.nome)))])), [macroareas]);

  const prepare = async (event) => {
    event.preventDefault(); if (!file) return;
    setBusy(true); setError("");
    try {
      const content = await arquivoBase64(file), result = await prepararImportacaoAreaOperacao(content);
      setUpload(content); setFeatures(result.feicoes || []);
      const initial = {}; (result.feicoes || []).forEach((item) => { initial[item.indice] = { selected: true, destino: "macroarea", nome: item.nome }; });
      setChoices(initial); setStep("revisao");
    } catch (e) { setError(e.message || "Não foi possível preparar o arquivo."); }
    finally { setBusy(false); }
  };
  const save = async () => {
    const selected = Object.entries(choices).filter(([, item]) => item.selected).map(([indice, item]) => ({ indice: Number(indice), destino: item.destino, nome: item.nome, macroarea_id: item.macroarea_id }));
    if (!selected.length) { setError("Selecione ao menos uma feição."); return; }
    setBusy(true); setError("");
    try { await salvarImportacaoAreaOperacao(upload, selected); await aoConcluir(); }
    catch (e) { setError(e.message || "Não foi possível importar as áreas."); }
    finally { setBusy(false); }
  };
  const change = (feature, fields) => setChoices((current) => ({ ...current, [feature.indice]: { ...current[feature.indice], ...fields } }));

  return <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-3" onMouseDown={(e) => { if (e.target === e.currentTarget) aoFechar(); }}><section role="dialog" aria-modal="true" aria-labelledby="import-areas-title" className="max-h-[92vh] w-full max-w-5xl overflow-auto rounded-2xl bg-white p-5 shadow-2xl"><header className="mb-4 flex items-center justify-between gap-3"><div><h2 id="import-areas-title" className="text-lg font-bold text-slate-900">Importar limites de áreas</h2><p className="text-sm text-slate-600">KML ou KMZ · máximo 2 MiB · sem buscar recursos externos.</p></div><button type="button" onClick={aoFechar} className="rounded-lg border px-3 py-2 text-sm">Fechar</button></header>
    {error && <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {step === "arquivo" ? <form onSubmit={prepare} className="grid gap-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5"><label className="text-sm font-semibold text-slate-800">Arquivo KML/KMZ<input type="file" accept=".kml,.kmz,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,application/zip" required onChange={(e) => setFile(e.target.files?.[0] || null)} className="mt-2 block w-full rounded-lg border border-slate-300 bg-white p-2 text-sm" /></label><p className="text-xs text-slate-600">A prévia não grava dados. Revise individualmente o nome e o destino de cada feição.</p><button disabled={busy || !file} className="justify-self-start rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Validando…" : "Preparar prévia"}</button></form> : <div className="space-y-4"><p className="text-sm text-slate-600">{features.length} feições validadas. Cadastros existentes não serão substituídos.</p><div className="space-y-3">{features.map((feature) => { const choice = choices[feature.indice] || {}; const duplicateMacro = feature.possivel_duplicidade_macroarea && choice.destino === "macroarea"; const duplicateMicro = choice.destino === "microarea" && microNames.get(choice.macroarea_id)?.has(chaveNome(choice.nome)); return <article key={feature.indice} className="grid gap-3 rounded-xl border border-slate-200 p-3 lg:grid-cols-2"><div><svg viewBox="0 0 400 224" role="img" aria-label={`Prévia de ${feature.nome}`} className="w-full rounded-lg bg-slate-50"><rect x="1" y="1" width="398" height="222" fill="none" stroke="#cbd5e1" />{caminhos(feature.geometria_geojson).map((path, i) => <polygon key={i} points={path} fill="#2563eb" fillOpacity=".2" stroke="#1d4ed8" strokeWidth="2" />)}</svg><p className="mt-1 text-xs text-slate-500">Contorno importado · {feature.vertices} vértices</p></div><div className="space-y-2"><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={!!choice.selected} onChange={(e) => change(feature, { selected: e.target.checked })} /> Incluir feição</label><label className="block text-xs font-semibold">Nome<input value={choice.nome || ""} maxLength={120} onChange={(e) => change(feature, { nome: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /></label><label className="block text-xs font-semibold">Destino<select value={choice.destino || "macroarea"} onChange={(e) => change(feature, { destino: e.target.value, macroarea_id: e.target.value === "microarea" ? macroareas.find((m) => m.ativa)?.id || "" : "" })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="macroarea">Criar macroárea com este limite</option><option value="microarea">Vincular a microárea existente</option></select></label>{choice.destino === "microarea" && <label className="block text-xs font-semibold">Macroárea<select value={choice.macroarea_id || ""} onChange={(e) => change(feature, { macroarea_id: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">Selecione</option>{macroareas.filter((m) => m.ativa).map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</select></label>}{(duplicateMacro || duplicateMicro || feature.possivel_duplicidade_no_arquivo) && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">Possível duplicidade normalizada. Ajuste o nome ou desmarque a feição.</p>}</div></article>; })}</div><footer className="flex justify-end gap-2 border-t pt-3"><button type="button" onClick={aoFechar} className="rounded-lg border px-4 py-2 text-sm">Cancelar</button><button type="button" onClick={save} disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Salvando…" : "Importar selecionadas"}</button></footer></div>}</section></div>;
}
