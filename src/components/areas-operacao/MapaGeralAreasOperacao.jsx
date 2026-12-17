import { useMemo, useRef, useState } from "react";
import { LocateFixed, Minus, Plus, Satellite, Map as MapIcon } from "lucide-react";
import {
  construirFeicoesMapaAreas,
  criarUrlTileMapa,
  obterAnéisGeoJSON,
  obterCoordenadasFeicao,
  obterZoomEnquadrado,
  projetarCoordenadaMapa,
} from "../../utils/areasOperacaoMapa";

const LARGURA_MAPA = 1000;
const ALTURA_MAPA = 620;
const TAMANHO_TILE = 256;

function criarCaminhoGeometria(geometria, projetar) {
  return obterAnéisGeoJSON(geometria).map((anel) => anel.map((coordenada, indice) => {
    const ponto = projetar(coordenada);
    return `${indice === 0 ? "M" : "L"}${ponto.x},${ponto.y}`;
  }).join(" ") + " Z").join(" ");
}

function obterRotulo(feicao) {
  if (feicao.tipo === "macroarea") return feicao.nome;
  return `${feicao.nome} · ${feicao.macroareaNome}`;
}

export default function MapaGeralAreasOperacao({
  macroareas,
  macroareaFocadaId = null,
  aoSelecionarMacroarea,
  aoRetornarGeral,
}) {
  const [camada, setCamada] = useState("mapa");
  const [ajusteZoom, setAjusteZoom] = useState(0);
  const [deslocamento, setDeslocamento] = useState({ x: 0, y: 0 });
  const [selecionadaId, setSelecionadaId] = useState(null);
  const [falhaTiles, setFalhaTiles] = useState(false);
  const [arrastando, setArrastando] = useState(false);
  const arrastoRef = useRef(null);
  const ignorarCliqueRef = useRef(false);

  const feicoes = useMemo(() => construirFeicoesMapaAreas(macroareas), [macroareas]);
  const coordenadas = useMemo(() => feicoes.flatMap(obterCoordenadasFeicao), [feicoes]);

  if (!coordenadas.length) {
    return <div className="grid min-h-64 place-items-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
      <div><p className="font-semibold text-slate-800">Nenhuma geometria ou coordenada cadastrada para exibir.</p><p className="mt-1">O mapa mostra somente limites importados e pontos já registrados.</p>{macroareaFocadaId && <button type="button" onClick={aoRetornarGeral} className="mt-3 rounded-lg border border-blue-200 px-3 py-2 font-semibold text-blue-800">Voltar ao mapa geral</button>}</div>
    </div>;
  }

  const zoomBase = obterZoomEnquadrado(coordenadas, LARGURA_MAPA, ALTURA_MAPA);
  const zoom = Math.max(2, Math.min(19, zoomBase + ajusteZoom));
  const coordenadasProjetadas = coordenadas.map(([longitude, latitude]) => projetarCoordenadaMapa(longitude, latitude, zoom, TAMANHO_TILE));
  const centroX = (Math.min(...coordenadasProjetadas.map((ponto) => ponto.x)) + Math.max(...coordenadasProjetadas.map((ponto) => ponto.x))) / 2;
  const centroY = (Math.min(...coordenadasProjetadas.map((ponto) => ponto.y)) + Math.max(...coordenadasProjetadas.map((ponto) => ponto.y))) / 2;
  const esquerda = centroX - LARGURA_MAPA / 2 - deslocamento.x;
  const topo = centroY - ALTURA_MAPA / 2 - deslocamento.y;
  const projetar = ([longitude, latitude]) => {
    const ponto = projetarCoordenadaMapa(longitude, latitude, zoom, TAMANHO_TILE);
    return { x: ponto.x - esquerda, y: ponto.y - topo };
  };
  const quantidadeTiles = 2 ** zoom;
  const primeiroX = Math.floor(esquerda / TAMANHO_TILE);
  const ultimoX = Math.floor((esquerda + LARGURA_MAPA) / TAMANHO_TILE);
  const primeiroY = Math.max(0, Math.floor(topo / TAMANHO_TILE));
  const ultimoY = Math.min(quantidadeTiles - 1, Math.floor((topo + ALTURA_MAPA) / TAMANHO_TILE));
  const tiles = [];
  for (let x = primeiroX; x <= ultimoX; x += 1) {
    for (let y = primeiroY; y <= ultimoY; y += 1) {
      tiles.push({
        id: `${x}-${y}`,
        x: x * TAMANHO_TILE - esquerda,
        y: y * TAMANHO_TILE - topo,
        url: criarUrlTileMapa(camada, zoom, x, y),
      });
    }
  }
  const feicaoSelecionada = feicoes.find((feicao) => feicao.id === selecionadaId);

  const selecionarFeicao = (event, feicao) => {
    event.stopPropagation();
    if (ignorarCliqueRef.current) {
      ignorarCliqueRef.current = false;
      return;
    }
    setSelecionadaId(feicao.id);
    if (!macroareaFocadaId) aoSelecionarMacroarea?.(feicao.macroareaId);
  };

  const iniciarDeslocamento = (event) => {
    if (event.button !== 0 || event.target.closest?.("[data-feicao-area='true']")) return;
    ignorarCliqueRef.current = false;
    const retangulo = event.currentTarget.getBoundingClientRect();
    arrastoRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      largura: retangulo.width,
      altura: retangulo.height,
      xInicial: deslocamento.x,
      yInicial: deslocamento.y,
      moveu: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setArrastando(true);
  };

  const moverMapa = (event) => {
    const arrasto = arrastoRef.current;
    if (!arrasto || arrasto.pointerId !== event.pointerId) return;
    const deltaX = ((event.clientX - arrasto.clientX) / arrasto.largura) * LARGURA_MAPA;
    const deltaY = ((event.clientY - arrasto.clientY) / arrasto.altura) * ALTURA_MAPA;
    if (Math.abs(deltaX) + Math.abs(deltaY) > 2) arrasto.moveu = true;
    setDeslocamento({ x: arrasto.xInicial + deltaX, y: arrasto.yInicial + deltaY });
  };

  const finalizarDeslocamento = (event) => {
    if (arrastoRef.current?.pointerId !== event.pointerId) return;
    const mapaFoiDeslocado = arrastoRef.current.moveu;
    ignorarCliqueRef.current = mapaFoiDeslocado;
    arrastoRef.current = null;
    setArrastando(false);
    if (mapaFoiDeslocado) window.setTimeout(() => { ignorarCliqueRef.current = false; }, 0);
  };

  const ajustarEnquadramento = () => {
    setAjusteZoom(0);
    setDeslocamento({ x: 0, y: 0 });
    setSelecionadaId(null);
  };

  return <section className="space-y-3" aria-label="Mapa geográfico das áreas de operação">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="font-bold text-slate-900">{macroareaFocadaId ? `Mapa individual · ${macroareas[0]?.nome || "Macroárea"}` : "Mapa geral das áreas"}</h3><p className="text-xs text-slate-600">Limites importados são exibidos nas coordenadas GeoJSON originais.</p></div>
      <div className="flex flex-wrap gap-2">
        {macroareaFocadaId && <button type="button" onClick={aoRetornarGeral} className="rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs font-semibold text-blue-800">Voltar ao mapa geral</button>}
        <div role="group" aria-label="Camada cartográfica" className="flex rounded-lg border border-slate-300 bg-white p-1">
          <button type="button" aria-pressed={camada === "mapa"} onClick={() => { setCamada("mapa"); setFalhaTiles(false); }} className={`inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs font-semibold ${camada === "mapa" ? "bg-blue-700 text-white" : "text-slate-700"}`}><MapIcon className="h-3.5 w-3.5" /> Mapa</button>
          <button type="button" aria-pressed={camada === "satelite"} onClick={() => { setCamada("satelite"); setFalhaTiles(false); }} className={`inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs font-semibold ${camada === "satelite" ? "bg-blue-700 text-white" : "text-slate-700"}`}><Satellite className="h-3.5 w-3.5" /> Satélite</button>
        </div>
      </div>
    </div>
    <div className="overflow-hidden rounded-xl border border-slate-300 bg-slate-100">
      <svg
        viewBox={`0 0 ${LARGURA_MAPA} ${ALTURA_MAPA}`}
        role="group"
        aria-label="Mapa interativo. Arraste para deslocar e use os controles para aproximar, afastar ou reenquadrar."
        className="block max-h-[72vh] min-h-72 w-full select-none"
        style={{ touchAction: "none", cursor: arrastando ? "grabbing" : "grab" }}
        onPointerDown={iniciarDeslocamento}
        onPointerMove={moverMapa}
        onPointerUp={finalizarDeslocamento}
        onPointerCancel={() => { arrastoRef.current = null; setArrastando(false); }}
        onClick={(event) => {
          if (!event.target.closest?.("[data-feicao-area='true']")) ignorarCliqueRef.current = false;
        }}
        onWheel={(event) => {
          event.preventDefault();
          setAjusteZoom((atual) => Math.max(2 - zoomBase, Math.min(19 - zoomBase, atual + (event.deltaY < 0 ? 1 : -1))));
        }}
      >
        <rect width={LARGURA_MAPA} height={ALTURA_MAPA} fill="#e2e8f0" />
        {tiles.map((tile) => <image key={tile.id} href={tile.url} x={tile.x} y={tile.y} width={TAMANHO_TILE} height={TAMANHO_TILE} preserveAspectRatio="none" onError={() => setFalhaTiles(true)} />)}
        {feicoes.map((feicao) => {
          const selecionada = feicao.id === selecionadaId;
          if (feicao.tipo === "ponto") {
            const ponto = projetar(feicao.coordenada);
            return <g key={feicao.id} data-feicao-area="true" role="button" tabIndex={0} aria-label={`Selecionar microárea ${obterRotulo(feicao)}`} className="cursor-pointer" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => selecionarFeicao(event, feicao)} onKeyDown={(event) => { if (["Enter", " "].includes(event.key)) selecionarFeicao(event, feicao); }}><circle cx={ponto.x} cy={ponto.y} r={selecionada ? 10 : 7} fill={selecionada ? "#f59e0b" : feicao.cor} stroke="white" strokeWidth="3" vectorEffect="non-scaling-stroke" /><title>{obterRotulo(feicao)} · ponto cadastrado</title></g>;
          }
          const aneis = obterAnéisGeoJSON(feicao.geometria);
          const anelPrincipal = aneis[0] || [];
          const projetados = anelPrincipal.map(projetar);
          const centro = projetados.length ? {
            x: (Math.min(...projetados.map((ponto) => ponto.x)) + Math.max(...projetados.map((ponto) => ponto.x))) / 2,
            y: (Math.min(...projetados.map((ponto) => ponto.y)) + Math.max(...projetados.map((ponto) => ponto.y))) / 2,
          } : null;
          return <g key={feicao.id} data-feicao-area="true" role="button" tabIndex={0} aria-label={`Selecionar ${feicao.tipo === "macroarea" ? "macroárea" : "microárea"} ${obterRotulo(feicao)}`} className="cursor-pointer" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => selecionarFeicao(event, feicao)} onKeyDown={(event) => { if (["Enter", " "].includes(event.key)) selecionarFeicao(event, feicao); }}>
            <path d={criarCaminhoGeometria(feicao.geometria, projetar)} fill={selecionada ? "#f59e0b" : feicao.cor} fillOpacity={selecionada ? 0.42 : 0.28} fillRule="evenodd" stroke={selecionada ? "#b45309" : feicao.cor} strokeWidth={selecionada ? 4 : 2.5} vectorEffect="non-scaling-stroke" />
            {centro && <text x={centro.x} y={centro.y} textAnchor="middle" dominantBaseline="middle" fontSize="17" fontWeight="700" fill="#0f172a" stroke="white" strokeWidth="5" paintOrder="stroke" pointerEvents="none">{feicao.nome}</text>}
            <title>{obterRotulo(feicao)} · limite importado</title>
          </g>;
        })}
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-300 bg-white px-3 py-2">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Controles do mapa">
          <button type="button" onClick={() => setAjusteZoom((atual) => Math.max(2 - zoomBase, Math.min(19 - zoomBase, atual - 1)))} aria-label="Diminuir zoom" className="rounded border border-slate-300 p-2 text-slate-700 disabled:opacity-40" disabled={zoom <= 2}><Minus className="h-4 w-4" /></button>
          <button type="button" onClick={() => setAjusteZoom((atual) => Math.max(2 - zoomBase, Math.min(19 - zoomBase, atual + 1)))} aria-label="Aumentar zoom" className="rounded border border-slate-300 p-2 text-slate-700 disabled:opacity-40" disabled={zoom >= 19}><Plus className="h-4 w-4" /></button>
          <button type="button" onClick={ajustarEnquadramento} className="inline-flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"><LocateFixed className="h-4 w-4" /> Ajustar enquadramento</button>
        </div>
        {camada === "mapa" ? <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="text-[11px] text-slate-600 underline">© OpenStreetMap contributors</a> : <a href="https://support.esri.com/en-us/knowledge-base/what-is-the-correct-way-to-cite-an-arcgis-online-basema-000012040" target="_blank" rel="noreferrer" className="text-[11px] text-slate-600 underline">Imagens © Esri e colaboradores</a>}
      </div>
    </div>
    <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-700" aria-label="Legenda do mapa"><span><i className="mr-2 inline-block h-3 w-3 rounded-sm bg-blue-700 opacity-80" />Limite de macroárea</span><span><i className="mr-2 inline-block h-3 w-3 rounded-sm bg-cyan-600 opacity-80" />Limite de microárea</span><span><i className="mr-2 inline-block h-3 w-3 rounded-full bg-rose-700" />Localização cadastrada</span><span><i className="mr-2 inline-block h-3 w-3 rounded-sm bg-amber-500" />Área selecionada</span></div>
    {feicaoSelecionada && <p role="status" className="rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-sm text-blue-950"><strong>{feicaoSelecionada.tipo === "macroarea" ? "Macroárea" : "Microárea"} selecionada:</strong> {obterRotulo(feicaoSelecionada)}</p>}
    {falhaTiles && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Não foi possível carregar uma ou mais imagens da camada cartográfica. Os limites e pontos cadastrados continuam visíveis.</p>}
    <p className="text-[11px] text-slate-500">Os limites GeoJSON e nomes permanecem no sistema. A camada raster consulta o provedor selecionado para obter imagens dos blocos geográficos exibidos.</p>
  </section>;
}
