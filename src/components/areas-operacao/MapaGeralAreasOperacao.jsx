function rings(geometry) {
  if (geometry?.type === "Polygon") return geometry.coordinates || [];
  if (geometry?.type === "MultiPolygon") return (geometry.coordinates || []).flatMap((polygon) => polygon || []);
  return [];
}

export default function MapaGeralAreasOperacao({ macroareas }) {
  const items = (macroareas || []).flatMap((macroarea) => [
    ...(macroarea.geometria_geojson ? [{ type: "polygon", id: `macro-${macroarea.id}`, name: macroarea.nome, geometry: macroarea.geometria_geojson, color: "#1d4ed8" }] : []),
    ...(macroarea.microareas_operacao || []).flatMap((micro) => [
      ...(micro.geometria_geojson ? [{ type: "polygon", id: `micro-${micro.id}`, name: `${macroarea.nome} · ${micro.nome}`, geometry: micro.geometria_geojson, color: "#0891b2" }] : []),
      ...(micro.latitude !== null && micro.longitude !== null && Number.isFinite(Number(micro.latitude)) && Number.isFinite(Number(micro.longitude))
        ? [{ type: "point", id: `point-${micro.id}`, name: `${macroarea.nome} · ${micro.nome}`, coords: [Number(micro.longitude), Number(micro.latitude)] }]
        : []),
    ]),
  ]);
  const coords = items.flatMap((item) => item.type === "point" ? [item.coords] : rings(item.geometry).flatMap((ring) => ring));
  if (!coords.length) return <div className="grid min-h-64 place-items-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-500">Ainda não há polígonos importados nem coordenadas para exibir.</div>;
  const xs = coords.map(([x]) => x), ys = coords.map(([, y]) => y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const padX = Math.max((maxX - minX) * 0.08, 0.01), padY = Math.max((maxY - minY) * 0.08, 0.01);
  const project = ([x, y]) => ({ x: 24 + ((x - minX + padX) / (maxX - minX + 2 * padX)) * 752, y: 24 + ((maxY - y + padY) / (maxY - minY + 2 * padY)) * 432 });
  return <div><div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50"><svg viewBox="0 0 800 480" role="img" aria-label="Mapa geral das áreas cadastradas" className="block max-h-[68vh] min-h-72 w-full"><defs><pattern id="grade-areas-operacao" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M 40 0 L 0 0 0 40" fill="none" stroke="#dbe4ef" /></pattern></defs><rect width="800" height="480" fill="url(#grade-areas-operacao)" />{items.filter((item) => item.type === "polygon").map((item) => <g key={item.id}><title>{item.name} — limite importado</title>{rings(item.geometry).map((ring, index) => <polygon key={`${item.id}-${index}`} points={ring.map((coord) => { const p = project(coord); return `${p.x},${p.y}`; }).join(" ")} fill={item.color} fillOpacity=".18" stroke={item.color} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />)}</g>)}{items.filter((item) => item.type === "point").map((item) => { const p = project(item.coords); return <g key={item.id}><title>{item.name} — ponto cadastrado</title><circle cx={p.x} cy={p.y} r="6" fill="#be123c" stroke="white" strokeWidth="2" /></g>; })}</svg></div><div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-600"><span><i className="mr-2 inline-block h-3 w-3 rounded-sm bg-blue-700" />Macroárea importada</span><span><i className="mr-2 inline-block h-3 w-3 rounded-sm bg-cyan-600" />Microárea importada</span><span><i className="mr-2 inline-block h-3 w-3 rounded-full bg-rose-700" />Ponto cadastrado</span></div><p className="mt-2 text-xs text-slate-500">Exibe somente polígonos importados e pontos cadastrados; não estima nem classifica limites oficiais.</p></div>;
}
