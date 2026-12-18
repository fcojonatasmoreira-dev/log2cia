import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, List, LocateFixed, Map, MapPinned, Minus, Plus, RefreshCw, Save, Search, Trash2, Upload } from "lucide-react";
import {
  atualizarAreaOperacao,
  criarAreaOperacao,
  excluirAreaOperacao,
  listarAreasOperacao,
} from "../services/areasOperacaoService";
import { SkeletonCard, SkeletonPage } from "../components/ui/Skeleton";
import MapaGeralAreasOperacao from "../components/areas-operacao/MapaGeralAreasOperacao";
import ImportadorKmlAreasOperacao from "../components/areas-operacao/ImportadorKmlAreasOperacao";
import { obterAnéisGeoJSON, obterCoordenadasGeoJSON } from "../utils/areasOperacaoMapa";
import {
  reconciliarMacroarea,
  reconciliarMicroarea,
  executarExclusaoConfirmada,
  removerMacroarea,
  removerMicroarea,
  resumirAreasOperacao,
} from "../utils/areasOperacaoEstado";

const PERFIS_GESTAO = ["master", "oficial", "p1_escalante_servico_ordinario"];
const LARGURA_MAPA = 800;
const ALTURA_MAPA = 420;
const TAMANHO_TILE = 256;

function projetarCoordenada(latitude, longitude, zoom) {
  const limiteLatitude = 85.05112878;
  const latitudeLimitada = Math.max(-limiteLatitude, Math.min(limiteLatitude, latitude));
  const seno = Math.sin((latitudeLimitada * Math.PI) / 180);
  const tamanhoMundo = TAMANHO_TILE * (2 ** zoom);
  return {
    x: ((longitude + 180) / 360) * tamanhoMundo,
    y: (0.5 - Math.log((1 + seno) / (1 - seno)) / (4 * Math.PI)) * tamanhoMundo,
  };
}

function calcularContornoConvexo(pontos) {
  const ordenados = [...pontos].sort((a, b) => a.x - b.x || a.y - b.y);
  const unicos = ordenados.filter((ponto, indice) => (
    indice === 0 || ponto.x !== ordenados[indice - 1].x || ponto.y !== ordenados[indice - 1].y
  ));
  if (unicos.length < 3) return [];

  const cruzamento = (origem, anterior, atual) => (
    (anterior.x - origem.x) * (atual.y - origem.y)
      - (anterior.y - origem.y) * (atual.x - origem.x)
  );
  const inferior = [];
  for (const ponto of unicos) {
    while (inferior.length >= 2 && cruzamento(inferior[inferior.length - 2], inferior[inferior.length - 1], ponto) <= 0) inferior.pop();
    inferior.push(ponto);
  }
  const superior = [];
  for (const ponto of [...unicos].reverse()) {
    while (superior.length >= 2 && cruzamento(superior[superior.length - 2], superior[superior.length - 1], ponto) <= 0) superior.pop();
    superior.push(ponto);
  }
  return [...inferior.slice(0, -1), ...superior.slice(0, -1)];
}

function MapaContornoMacroarea({ macroarea, podeGerenciar, aoAtualizarMicroarea }) {
  const [falhaTiles, setFalhaTiles] = useState(false);
  const [pontoSelecionadoId, setPontoSelecionadoId] = useState(null);
  const [comentario, setComentario] = useState("");
  const [salvandoComentario, setSalvandoComentario] = useState(false);
  const [salvandoCoordenada, setSalvandoCoordenada] = useState(false);
  const [feedbackPin, setFeedbackPin] = useState("");
  const [pontoArrastando, setPontoArrastando] = useState(null);
  const [ajusteZoom, setAjusteZoom] = useState(0);
  const [visualizacaoSatelite, setVisualizacaoSatelite] = useState(false);
  const [feicaoGeoJSONSelecionadaId, setFeicaoGeoJSONSelecionadaId] = useState(null);
  const [mapaArrastando, setMapaArrastando] = useState(false);
  const [deslocamentoMapa, setDeslocamentoMapa] = useState({ x: 0, y: 0 });
  const arrastoRef = useRef(null);
  const arrastoMapaRef = useRef(null);
  const svgMapaRef = useRef(null);
  const rodaZoomAtivaRef = useRef(false);
  const ignorarProximoCliqueRef = useRef(false);

  useEffect(() => {
    const desativarRodaForaDoMapa = (event) => {
      if (!svgMapaRef.current?.contains(event.target)) {
        rodaZoomAtivaRef.current = false;
      }
    };
    document.addEventListener("pointerdown", desativarRodaForaDoMapa, true);
    return () => document.removeEventListener("pointerdown", desativarRodaForaDoMapa, true);
  }, []);
  const microareas = macroarea.microareas_operacao || [];
  const localizacoes = microareas.filter((microarea) => (
    microarea.latitude !== null
      && microarea.latitude !== undefined
      && microarea.latitude !== ""
      && microarea.longitude !== null
      && microarea.longitude !== undefined
      && microarea.longitude !== ""
      && Number.isFinite(Number(microarea.latitude))
      && Number.isFinite(Number(microarea.longitude))
  ));

  const feicoesGeoJSON = [
    ...(macroarea.geometria_geojson ? [{
      id: `macro-${macroarea.id}`,
      tipo: "macroarea",
      nome: macroarea.nome,
      geometria: macroarea.geometria_geojson,
      cor: "#1d4ed8",
    }] : []),
    ...microareas.filter((microarea) => microarea.geometria_geojson).map((microarea) => ({
      id: `micro-${microarea.id}`,
      tipo: "microarea",
      nome: microarea.nome,
      geometria: microarea.geometria_geojson,
      cor: "#0891b2",
    })),
  ];
  const coordenadasDoMapa = [
    ...localizacoes.map((microarea) => [Number(microarea.longitude), Number(microarea.latitude)]),
    ...feicoesGeoJSON.flatMap((feicao) => obterCoordenadasGeoJSON(feicao.geometria)),
  ];

  let zoomBase = 4;
  for (let candidato = 5; candidato <= 18 && coordenadasDoMapa.length; candidato += 1) {
    const pontosCandidatos = coordenadasDoMapa.map(([longitude, latitude]) => projetarCoordenada(latitude, longitude, candidato));
    const largura = Math.max(...pontosCandidatos.map((ponto) => ponto.x)) - Math.min(...pontosCandidatos.map((ponto) => ponto.x));
    const altura = Math.max(...pontosCandidatos.map((ponto) => ponto.y)) - Math.min(...pontosCandidatos.map((ponto) => ponto.y));
    if (largura > LARGURA_MAPA * 0.7 || altura > ALTURA_MAPA * 0.7) break;
    zoomBase = candidato;
  }

  useEffect(() => {
    const svg = svgMapaRef.current;
    if (!svg) return undefined;
    const controlarZoom = (event) => {
      if (!rodaZoomAtivaRef.current) return;
      event.preventDefault();
      if (event.deltaY === 0) return;
      const direcao = event.deltaY < 0 ? 1 : -1;
      setAjusteZoom((atual) => Math.max(2 - zoomBase, Math.min(19 - zoomBase, atual + direcao)));
    };
    svg.addEventListener("wheel", controlarZoom, { passive: false });
    return () => svg.removeEventListener("wheel", controlarZoom);
  }, [zoomBase]);

  if (coordenadasDoMapa.length === 0) {
    return <p className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-500">Não há limites importados nem coordenadas cadastradas para exibir neste mapa.</p>;
  }

  const zoom = Math.max(2, Math.min(19, zoomBase + ajusteZoom));

  const pontosProjetados = localizacoes.map((microarea) => ({
    ...microarea,
    ...projetarCoordenada(Number(microarea.latitude), Number(microarea.longitude), zoom),
  }));
  const pontosEnquadramento = coordenadasDoMapa.map(([longitude, latitude]) => projetarCoordenada(latitude, longitude, zoom));
  const menorX = Math.min(...pontosEnquadramento.map((ponto) => ponto.x));
  const maiorX = Math.max(...pontosEnquadramento.map((ponto) => ponto.x));
  const menorY = Math.min(...pontosEnquadramento.map((ponto) => ponto.y));
  const maiorY = Math.max(...pontosEnquadramento.map((ponto) => ponto.y));
  const centroX = (menorX + maiorX) / 2;
  const centroY = (menorY + maiorY) / 2;
  const esquerda = centroX - LARGURA_MAPA / 2 - deslocamentoMapa.x;
  const topo = centroY - ALTURA_MAPA / 2 - deslocamentoMapa.y;
  const pontos = pontosProjetados.map((ponto) => {
    const coordenadasArrastadas = pontoArrastando?.id === ponto.id
      ? { latitude: pontoArrastando.latitude, longitude: pontoArrastando.longitude }
      : { latitude: Number(ponto.latitude), longitude: Number(ponto.longitude) };
    const projetado = projetarCoordenada(coordenadasArrastadas.latitude, coordenadasArrastadas.longitude, zoom);
    return {
      ...ponto,
      ...coordenadasArrastadas,
      x: projetado.x - esquerda,
      y: projetado.y - topo,
    };
  });
  const primeiroTileX = Math.floor(esquerda / TAMANHO_TILE);
  const ultimoTileX = Math.floor((esquerda + LARGURA_MAPA) / TAMANHO_TILE);
  const primeiroTileY = Math.max(0, Math.floor(topo / TAMANHO_TILE));
  const ultimoTileY = Math.min((2 ** zoom) - 1, Math.floor((topo + ALTURA_MAPA) / TAMANHO_TILE));
  const tiles = [];
  for (let tileX = primeiroTileX; tileX <= ultimoTileX; tileX += 1) {
    for (let tileY = primeiroTileY; tileY <= ultimoTileY; tileY += 1) {
      const xUrl = ((tileX % (2 ** zoom)) + (2 ** zoom)) % (2 ** zoom);
      tiles.push({
        id: `${tileX}-${tileY}`,
        x: tileX * TAMANHO_TILE - esquerda,
        y: tileY * TAMANHO_TILE - topo,
        url: visualizacaoSatelite
          ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${tileY}/${xUrl}`
          : `https://tile.openstreetmap.org/${zoom}/${xUrl}/${tileY}.png`,
      });
    }
  }
  const temLimiteImportado = Boolean(macroarea.geometria_geojson)
    || microareas.some((microarea) => Boolean(microarea.geometria_geojson));
  const contorno = temLimiteImportado ? [] : calcularContornoConvexo(pontos);
  const pontoSelecionado = pontos.find((ponto) => ponto.id === pontoSelecionadoId);
  const geometriasProjetadas = feicoesGeoJSON.map((feicao) => {
    const aneis = obterAnéisGeoJSON(feicao.geometria).map((anel) => anel.map(([longitude, latitude]) => {
      const ponto = projetarCoordenada(latitude, longitude, zoom);
      return { x: ponto.x - esquerda, y: ponto.y - topo };
    }));
    const principal = aneis[0] || [];
    const centro = principal.length ? {
      x: (Math.min(...principal.map((ponto) => ponto.x)) + Math.max(...principal.map((ponto) => ponto.x))) / 2,
      y: (Math.min(...principal.map((ponto) => ponto.y)) + Math.max(...principal.map((ponto) => ponto.y))) / 2,
    } : null;
    return { ...feicao, aneis, centro };
  });
  const feicaoGeoJSONSelecionada = geometriasProjetadas.find((feicao) => feicao.id === feicaoGeoJSONSelecionadaId);

  const coordenadasDoEvento = (event) => {
    const limites = event.currentTarget.getBoundingClientRect();
    const xNaTela = ((event.clientX - limites.left) / limites.width) * LARGURA_MAPA;
    const yNaTela = ((event.clientY - limites.top) / limites.height) * ALTURA_MAPA;
    const tamanhoMundo = TAMANHO_TILE * (2 ** zoom);
    const xMundo = esquerda + xNaTela;
    const yMundo = topo + yNaTela;
    const longitude = (xMundo / tamanhoMundo) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * yMundo) / tamanhoMundo;
    const latitude = (180 / Math.PI) * Math.atan(Math.sinh(n));
    return {
      latitude: Number(latitude.toFixed(6)),
      longitude: Number(longitude.toFixed(6)),
    };
  };

  const iniciarArrasto = (event, ponto) => {
    rodaZoomAtivaRef.current = true;
    if (!podeGerenciar || salvandoCoordenada || event.button !== 0) return;
    event.stopPropagation();
    // Capturar no próprio pin mantém o click associado ao marcador após soltar o ponteiro.
    event.currentTarget.setPointerCapture(event.pointerId);
    ignorarProximoCliqueRef.current = false;
    const arrasto = {
      id: ponto.id,
      pointerId: event.pointerId,
      latitude: Number(ponto.latitude),
      longitude: Number(ponto.longitude),
      latitudeInicial: Number(ponto.latitude),
      longitudeInicial: Number(ponto.longitude),
    };
    arrastoRef.current = arrasto;
    setPontoArrastando(arrasto);
    setFeedbackPin("");
  };

  const moverArrasto = (event) => {
    if (arrastoMapaRef.current?.pointerId === event.pointerId) {
      const limites = event.currentTarget.getBoundingClientRect();
      const arrasto = arrastoMapaRef.current;
      setDeslocamentoMapa({
        x: arrasto.xInicial + ((event.clientX - arrasto.clientXInicial) / limites.width) * LARGURA_MAPA,
        y: arrasto.yInicial + ((event.clientY - arrasto.clientYInicial) / limites.height) * ALTURA_MAPA,
      });
      return;
    }
    if (!arrastoRef.current || arrastoRef.current.pointerId !== event.pointerId) return;
    const coordenadas = coordenadasDoEvento(event);
    if (coordenadas.latitude === arrastoRef.current.latitudeInicial
      && coordenadas.longitude === arrastoRef.current.longitudeInicial) return;
    ignorarProximoCliqueRef.current = true;
    const arrasto = { ...arrastoRef.current, ...coordenadas };
    arrastoRef.current = arrasto;
    setPontoArrastando(arrasto);
  };

  const concluirArrasto = async (event) => {
    if (arrastoMapaRef.current?.pointerId === event.pointerId) {
      arrastoMapaRef.current = null;
      setMapaArrastando(false);
      return;
    }
    const arrasto = arrastoRef.current;
    if (!arrasto || arrasto.pointerId !== event.pointerId) return;
    arrastoRef.current = null;
    if (arrasto.latitude === arrasto.latitudeInicial && arrasto.longitude === arrasto.longitudeInicial) {
      setPontoArrastando(null);
      return;
    }
    setSalvandoCoordenada(true);
    try {
      await aoAtualizarMicroarea(arrasto.id, { latitude: arrasto.latitude, longitude: arrasto.longitude });
      setFeedbackPin("Localização atualizada.");
    } catch (e) {
      setFeedbackPin(e.message || "Não foi possível atualizar a localização.");
    } finally {
      setPontoArrastando(null);
      setSalvandoCoordenada(false);
    }
  };

  const iniciarArrastoMapa = (event) => {
    rodaZoomAtivaRef.current = true;
    if (event.button !== 0 || event.target.closest?.('[data-pino-microarea="true"], [data-feicao-area="true"]')) return;
    arrastoMapaRef.current = {
      pointerId: event.pointerId,
      clientXInicial: event.clientX,
      clientYInicial: event.clientY,
      xInicial: deslocamentoMapa.x,
      yInicial: deslocamentoMapa.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setMapaArrastando(true);
  };

  const selecionarPonto = (ponto) => {
    setPontoSelecionadoId(ponto.id);
    setComentario(ponto.comentario || "");
    setFeedbackPin("");
  };

  const salvarComentario = async () => {
    if (!pontoSelecionado || !podeGerenciar) return;
    setSalvandoComentario(true);
    setFeedbackPin("");
    try {
      await aoAtualizarMicroarea(pontoSelecionado.id, { comentario });
      setFeedbackPin("Comentário salvo.");
    } catch (e) {
      setFeedbackPin(e.message || "Não foi possível salvar o comentário.");
    } finally {
      setSalvandoComentario(false);
    }
  };

  return (
    <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
      <svg
        ref={svgMapaRef}
        viewBox={`0 0 ${LARGURA_MAPA} ${ALTURA_MAPA}`}
        role="group"
        aria-label={`Mapa individual da macroárea ${macroarea.nome}, com limites GeoJSON e localizações cadastradas.`}
        className="block aspect-[40/21] w-full"
        style={{ touchAction: "none", cursor: mapaArrastando ? "grabbing" : "grab" }}
        onPointerDown={iniciarArrastoMapa}
        onPointerMove={moverArrasto}
        onPointerUp={concluirArrasto}
        onPointerCancel={() => {
          arrastoRef.current = null;
          arrastoMapaRef.current = null;
          setMapaArrastando(false);
          ignorarProximoCliqueRef.current = false;
          setPontoArrastando(null);
        }}
      >
        {tiles.map((tile) => <image key={tile.id} href={tile.url} x={tile.x} y={tile.y} width={TAMANHO_TILE} height={TAMANHO_TILE} onError={() => setFalhaTiles(true)} />)}
        {contorno.length >= 3 && <polygon points={contorno.map((ponto) => `${ponto.x},${ponto.y}`).join(" ")} fill="rgba(37, 99, 235, 0.28)" stroke="#1d4ed8" strokeWidth={3} vectorEffect="non-scaling-stroke" />}
        {geometriasProjetadas.map((feicao) => <g
          key={feicao.id}
          data-feicao-area="true"
          role="button"
          tabIndex={0}
          aria-label={`Selecionar limite da ${feicao.tipo === "macroarea" ? "macroárea" : "microárea"} ${feicao.nome}`}
          className="cursor-pointer"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => { event.stopPropagation(); setFeicaoGeoJSONSelecionadaId(feicao.id); }}
          onKeyDown={(event) => { if (["Enter", " "].includes(event.key)) setFeicaoGeoJSONSelecionadaId(feicao.id); }}
        >
          <path d={feicao.aneis.map((anel) => `${anel.map((ponto, indice) => `${indice === 0 ? "M" : "L"}${ponto.x},${ponto.y}`).join(" ")} Z`).join(" ")} fill={feicao.id === feicaoGeoJSONSelecionadaId ? "#f59e0b" : feicao.cor} fillOpacity={feicao.id === feicaoGeoJSONSelecionadaId ? 0.42 : 0.25} fillRule="evenodd" stroke={feicao.id === feicaoGeoJSONSelecionadaId ? "#b45309" : feicao.cor} strokeWidth={feicao.id === feicaoGeoJSONSelecionadaId ? 4 : 2.5} vectorEffect="non-scaling-stroke" />
          {feicao.centro && <text x={feicao.centro.x} y={feicao.centro.y} textAnchor="middle" dominantBaseline="middle" fontSize={13} fontWeight={700} fill="#0f172a" stroke="white" strokeWidth={4} paintOrder="stroke" pointerEvents="none">{feicao.nome}</text>}
          <title>{feicao.nome} · limite importado</title>
        </g>)}
        {pontos.map((ponto) => (
          <g
            key={ponto.id}
            data-pino-microarea="true"
            role="button"
            tabIndex={0}
            aria-label={`${ponto.nome}${podeGerenciar ? ", arraste para alterar a localização" : ""}`}
            className={podeGerenciar ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"}
            onPointerDown={(event) => iniciarArrasto(event, ponto)}
            onClick={() => {
              if (ignorarProximoCliqueRef.current) {
                ignorarProximoCliqueRef.current = false;
                return;
              }
              selecionarPonto(ponto);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                selecionarPonto(ponto);
              }
            }}
          >
            <path
              d="M 0 0 C -2 -4 -11 -13 -11 -20 A 11 11 0 1 1 11 -20 C 11 -13 2 -4 0 0 Z"
              transform={`translate(${ponto.x} ${ponto.y})`}
              fill="#1d4ed8"
              stroke="white"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
            <circle cx={ponto.x} cy={ponto.y - 20} r={4} fill="white" />
            <text
              x={ponto.x}
              y={ponto.y - 31}
              textAnchor="middle"
              fontSize={13}
              fontWeight={700}
              fill="#0f172a"
              stroke="white"
              strokeWidth={4}
              paintOrder="stroke"
              pointerEvents="none"
            >
              {ponto.nome}
            </text>
            <title>{ponto.nome}</title>
          </g>
        ))}
      </svg>
      {pontoSelecionado && <div className="border-t border-slate-200 bg-white p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div>
            <strong className="text-sm text-slate-800">{pontoSelecionado.nome}</strong>
            <p className="text-xs text-slate-500">{Number(pontoSelecionado.latitude).toFixed(6)}, {Number(pontoSelecionado.longitude).toFixed(6)}</p>
          </div>
          <button type="button" onClick={() => setPontoSelecionadoId(null)} className="text-xs text-slate-500">Fechar</button>
        </div>
        <textarea
          value={comentario}
          onChange={(event) => setComentario(event.target.value)}
          maxLength={1000}
          readOnly={!podeGerenciar}
          placeholder={podeGerenciar ? "Adicionar comentário a este pin" : "Nenhum comentário neste pin"}
          className="min-h-20 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm read-only:bg-slate-50"
        />
        {podeGerenciar && <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-xs text-slate-400">{comentario.length}/1000</span>
          <button type="button" disabled={salvandoComentario} onClick={salvarComentario} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{salvandoComentario ? "Salvando..." : "Salvar comentário"}</button>
        </div>}
      </div>}
      {feicaoGeoJSONSelecionada && <p role="status" className="border-t border-blue-100 bg-blue-50 px-3 py-2 text-sm text-blue-950">Limite selecionado: <strong>{feicaoGeoJSONSelecionada.nome}</strong> ({feicaoGeoJSONSelecionada.tipo === "macroarea" ? "macroárea" : "microárea"}).</p>}
      {feedbackPin && <p role="status" className="border-t border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">{feedbackPin}</p>}
      {falhaTiles && <p role="status" className="border-t border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">O fundo cartográfico não carregou. Confira a conexão; os pins e o contorno continuam sendo calculados pelas coordenadas.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
        <span>{temLimiteImportado ? "Limites importados em coordenadas GeoJSON; a mancha estimada foi omitida." : contorno.length >= 3 ? "Mancha estimada envolvendo os pontos cadastrados; não representa limite oficial." : "São necessárias ao menos três localizações distintas para calcular a mancha estimada."} Pins: {pontos.length}/{microareas.length} microáreas.</span>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1" aria-label="Controles de zoom">
            <button type="button" onClick={() => setAjusteZoom((valor) => Math.max(-8, valor - 1))} disabled={zoom <= 2} aria-label="Diminuir zoom" title="Diminuir zoom" className="rounded border border-slate-300 p-1 disabled:opacity-40"><Minus className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => setAjusteZoom((valor) => Math.min(8, valor + 1))} disabled={zoom >= 19} aria-label="Aumentar zoom" title="Aumentar zoom" className="rounded border border-slate-300 p-1 disabled:opacity-40"><Plus className="h-3.5 w-3.5" /></button>
          </div>
          <button type="button" onClick={() => { setAjusteZoom(0); setDeslocamentoMapa({ x: 0, y: 0 }); }} className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 font-medium" aria-label="Ajustar enquadramento"><LocateFixed className="h-3.5 w-3.5" /> Enquadrar</button>
          <div role="group" aria-label="Camada cartográfica" className="flex rounded border border-slate-300 bg-white p-0.5"><button type="button" onClick={() => { setVisualizacaoSatelite(false); setFalhaTiles(false); }} aria-pressed={!visualizacaoSatelite} className={`rounded px-2 py-1 font-medium ${!visualizacaoSatelite ? "bg-blue-700 text-white" : "text-slate-700"}`}>Mapa</button><button type="button" onClick={() => { setVisualizacaoSatelite(true); setFalhaTiles(false); }} aria-pressed={visualizacaoSatelite} className={`rounded px-2 py-1 font-medium ${visualizacaoSatelite ? "bg-blue-700 text-white" : "text-slate-700"}`}>Satélite</button></div>
          {visualizacaoSatelite
            ? <a href="https://support.esri.com/en-us/knowledge-base/what-is-the-correct-way-to-cite-an-arcgis-online-basema-000012040" target="_blank" rel="noreferrer" className="max-w-56 underline">Imagens © Esri e colaboradores</a>
            : <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="shrink-0 underline">© OpenStreetMap contributors</a>}
        </div>
      </div>
      {feicoesGeoJSON.length > 0 && <div className="flex flex-wrap gap-4 border-t border-slate-200 bg-white px-3 py-2 text-xs text-slate-700" aria-label="Legenda dos limites importados"><span><i className="mr-2 inline-block h-3 w-3 rounded-sm bg-blue-700 opacity-80" />Limite da macroárea</span><span><i className="mr-2 inline-block h-3 w-3 rounded-sm bg-cyan-600 opacity-80" />Limite de microárea</span><span><i className="mr-2 inline-block h-3 w-3 rounded-sm bg-amber-500 opacity-80" />Limite selecionado</span></div>}
    </div>
  );
}

function lerRole() {
  try {
    return String(JSON.parse(localStorage.getItem("log2cia_user") || "{}")?.role || "")
      .trim()
      .toLowerCase();
  } catch {
    return "";
  }
}

export default function AreasOperacao() {
  const [macroareas, setMacroareas] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [areasCarregadas, setAreasCarregadas] = useState(false);
  const [falhaCargaAreas, setFalhaCargaAreas] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [sucesso, setSucesso] = useState("");
  const [nomeMacroarea, setNomeMacroarea] = useState("");
  const [descricaoMacroarea, setDescricaoMacroarea] = useState("");
  const [macroareaEditando, setMacroareaEditando] = useState(null);
  const [novaMicroarea, setNovaMicroarea] = useState({});
  const [novoLinkMaps, setNovoLinkMaps] = useState({});
  const [novaLatitude, setNovaLatitude] = useState({});
  const [novaLongitude, setNovaLongitude] = useState({});
  const [microareaEditando, setMicroareaEditando] = useState(null);
  const [macroareasExpandidas, setMacroareasExpandidas] = useState({});
  const [mapasMacroareasAbertos, setMapasMacroareasAbertos] = useState({});
  const [buscaArea, setBuscaArea] = useState("");
  const [modoVisualizacao, setModoVisualizacao] = useState("lista");
  const [macroareaMapaId, setMacroareaMapaId] = useState(null);
  const [macroareaModalAberto, setMacroareaModalAberto] = useState(false);
  const [importadorAberto, setImportadorAberto] = useState(false);
  const podeGerenciar = PERFIS_GESTAO.includes(lerRole());

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro("");
    setFalhaCargaAreas(false);
    try {
      const resultado = await listarAreasOperacao();
      setMacroareas(resultado.macroareas || []);
      setAreasCarregadas(true);
      setFalhaCargaAreas(false);
    } catch (e) {
      setErro(e.message || "Não foi possível carregar as áreas de operação.");
      setFalhaCargaAreas(true);
    } finally {
      setCarregando(false);
    }
  }, []);

  const alternarMacroareaExpandida = (id) => {
    const vaiRecolher = macroareasExpandidas[id] === true;
    setMacroareasExpandidas((atuais) => ({ ...atuais, [id]: !atuais[id] }));
    if (vaiRecolher) setMapasMacroareasAbertos((atuais) => ({ ...atuais, [id]: false }));
  };

  useEffect(() => {
    carregar();
  }, [carregar]);

  const limparFormularioMacroarea = () => {
    setNomeMacroarea("");
    setDescricaoMacroarea("");
    setMacroareaEditando(null);
  };

  const salvarMacroarea = async (e) => {
    e.preventDefault();
    setSalvando(true);
    setErro("");
    setSucesso("");
    try {
      const dados = {
        tipo: "macroarea",
        nome: nomeMacroarea.trim(),
        descricao: descricaoMacroarea.trim(),
      };
      if (macroareaEditando) {
        const resultado = await atualizarAreaOperacao(macroareaEditando, dados);
        if (!resultado.area) throw new Error("A API não retornou a macroárea atualizada.");
        setMacroareas((atuais) => reconciliarMacroarea(atuais, resultado.area));
        setSucesso("Macroárea atualizada.");
      } else {
        const resultado = await criarAreaOperacao(dados);
        if (!resultado.area) throw new Error("A API não retornou a macroárea cadastrada.");
        setMacroareas((atuais) => reconciliarMacroarea(atuais, resultado.area));
        setSucesso("Macroárea cadastrada.");
      }
      limparFormularioMacroarea();
      return true;
    } catch (e2) {
      setErro(e2.message || "Não foi possível salvar a macroárea.");
      return false;
    } finally {
      setSalvando(false);
    }
  };

  const salvarMicroarea = async (macroareaId) => {
    const emEdicao = microareaEditando?.macroareaId === macroareaId ? microareaEditando : null;
    const nome = emEdicao?.nome ?? novaMicroarea[macroareaId] ?? "";
    if (!nome.trim()) {
      setErro("Informe o nome da microárea.");
      return;
    }
    setSalvando(true);
    setErro("");
    setSucesso("");
    try {
      const linkMaps = emEdicao?.google_maps_url ?? novoLinkMaps[macroareaId] ?? "";
      const latitude = emEdicao?.latitude ?? novaLatitude[macroareaId] ?? "";
      const longitude = emEdicao?.longitude ?? novaLongitude[macroareaId] ?? "";
      const dados = {
        tipo: "microarea",
        nome: nome.trim(),
        google_maps_url: linkMaps.trim(),
        latitude,
        longitude,
        comentario: emEdicao?.comentario ?? "",
      };
      if (emEdicao?.id) {
        const resultado = await atualizarAreaOperacao(emEdicao.id, dados);
        if (!resultado.area) throw new Error("A API não retornou a microárea atualizada.");
        setMacroareas((atuais) => reconciliarMicroarea(atuais, resultado.area));
        setMicroareaEditando(null);
        setSucesso("Microárea atualizada.");
      } else {
        const resultado = await criarAreaOperacao({ ...dados, macroarea_id: macroareaId });
        if (!resultado.area) throw new Error("A API não retornou a microárea cadastrada.");
        setMacroareas((atuais) => reconciliarMicroarea(atuais, resultado.area));
        setNovaMicroarea((atual) => ({ ...atual, [macroareaId]: "" }));
        setNovoLinkMaps((atual) => ({ ...atual, [macroareaId]: "" }));
        setNovaLatitude((atual) => ({ ...atual, [macroareaId]: "" }));
        setNovaLongitude((atual) => ({ ...atual, [macroareaId]: "" }));
        setMicroareaEditando(null);
        setSucesso("Microárea cadastrada.");
      }
    } catch (e) {
      setErro(e.message || "Não foi possível salvar a microárea.");
    } finally {
      setSalvando(false);
    }
  };

  const alternarAtiva = async (tipo, area) => {
    if (
      tipo === "macroarea" &&
      area.ativa &&
      !window.confirm(`Desativar a macroárea ${area.nome}? As viaturas vinculadas ficarão sem área definida.`)
    ) return;
    setSalvando(true);
    setErro("");
    setSucesso("");
    try {
      const resultado = await atualizarAreaOperacao(area.id, { tipo, ativa: !area.ativa });
      if (!resultado.area) throw new Error("A API não retornou a área atualizada.");
      setMacroareas((atuais) => (tipo === "macroarea"
        ? reconciliarMacroarea(atuais, resultado.area)
        : reconciliarMicroarea(atuais, resultado.area)));
      setSucesso(tipo === "macroarea" && area.ativa
        ? "Macroárea desativada; as viaturas vinculadas ficaram sem área definida."
        : `${tipo === "macroarea" ? "Macroárea" : "Microárea"} ${area.ativa ? "desativada" : "ativada"}.`);
    } catch (e) {
      setErro(e.message || "Não foi possível alterar a situação da área.");
    } finally {
      setSalvando(false);
    }
  };

  const excluirArea = async (tipo, area) => {
    const rotulo = tipo === "macroarea" ? "macroárea" : "microárea";
    if (!window.confirm(`Excluir definitivamente a ${rotulo} ${area.nome}? A exclusão será recusada se existir qualquer vínculo.`)) return;
    setSalvando(true);
    setErro("");
    setSucesso("");
    try {
      await executarExclusaoConfirmada(
        () => excluirAreaOperacao(tipo, area.id),
        () => {
          setMacroareas((atuais) => tipo === "macroarea"
            ? removerMacroarea(atuais, area.id)
            : removerMicroarea(atuais, area.id));
          if (tipo === "macroarea") {
            setMacroareasExpandidas((atuais) => { const restantes = { ...atuais }; delete restantes[area.id]; return restantes; });
            setMapasMacroareasAbertos((atuais) => { const restantes = { ...atuais }; delete restantes[area.id]; return restantes; });
            if (macroareaMapaId === area.id) setMacroareaMapaId(null);
          }
        },
      );
      setSucesso(`${tipo === "macroarea" ? "Macroárea" : "Microárea"} excluída.`);
    } catch (e) {
      setErro(e.message || `Não foi possível excluir a ${rotulo}.`);
    } finally {
      setSalvando(false);
    }
  };

  const atualizarMicroareaNoEstado = async (id, alteracoes) => {
    const resultado = await atualizarAreaOperacao(id, { tipo: "microarea", ...alteracoes });
    if (!resultado.area) throw new Error("A API não retornou a microárea atualizada.");
    setMacroareas((atuais) => reconciliarMicroarea(atuais, resultado.area));
  };

  const iniciarEdicaoMacroarea = (area) => {
    setMacroareaEditando(area.id);
    setNomeMacroarea(area.nome || "");
    setDescricaoMacroarea(area.descricao || "");
    setMacroareaModalAberto(true);
  };

  const normalizarBusca = (valor) => String(valor || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();
  const termoBusca = normalizarBusca(buscaArea);
  const macroareasFiltradas = macroareas.filter((macroarea) => !termoBusca
    || normalizarBusca(`${macroarea.nome} ${macroarea.descricao || ""}`).includes(termoBusca)
    || (macroarea.microareas_operacao || []).some((micro) => normalizarBusca(micro.nome).includes(termoBusca)));
  const resumoAreas = resumirAreasOperacao(macroareas);
  const totalMicroareas = resumoAreas.microareas;
  const totalAtivas = resumoAreas.ativas;

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
            <MapPinned className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-800">Áreas de Operação</h1>
            <p className="text-sm text-slate-500">Macroáreas e bairros correspondentes.</p>
          </div>
        </div>
      </section>

      {erro && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{erro}</div>}
      {sucesso && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{sucesso}</div>}

      {podeGerenciar && macroareaModalAberto && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-slate-950/40 p-3"><form role="dialog" aria-modal="true" aria-labelledby="macroarea-modal-titulo" onSubmit={async (event) => { if (await salvarMacroarea(event)) setMacroareaModalAberto(false); }} className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
          <h2 id="macroarea-modal-titulo" className="mb-3 text-sm font-bold text-slate-800">{macroareaEditando ? "Editar macroárea" : "Cadastrar macroárea"}</h2>
          <div className="grid gap-3">
            <input required value={nomeMacroarea} onChange={(e) => setNomeMacroarea(e.target.value)} placeholder="Nome da macroárea" className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-500" />
            <input value={descricaoMacroarea} onChange={(e) => setDescricaoMacroarea(e.target.value)} placeholder="Descrição (opcional)" className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-500" />
          </div>
          <div className="mt-4 flex justify-end gap-2"><button type="button" onClick={() => { limparFormularioMacroarea(); setMacroareaModalAberto(false); }} className="rounded-lg border px-4 py-2 text-sm">Cancelar</button><button disabled={salvando} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{macroareaEditando ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}{macroareaEditando ? "Salvar" : "Cadastrar"}</button></div>
        </form></div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div><h2 className="font-bold text-slate-800">Áreas de Operação</h2><p className="text-xs text-slate-500">Cadastro geográfico e consulta das áreas.</p></div>
          <div className="flex flex-wrap justify-end gap-2">{podeGerenciar && <><button type="button" onClick={() => { limparFormularioMacroarea(); setMacroareaModalAberto(true); }} className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white"><Plus className="h-4 w-4" /> Macroárea</button><button type="button" onClick={() => setImportadorAberto(true)} className="inline-flex items-center gap-2 rounded-lg border border-blue-200 px-3 py-2 text-xs font-semibold text-blue-800"><Upload className="h-4 w-4" /> Importar KML/KMZ</button></>}<button type="button" onClick={carregar} disabled={carregando} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${carregando ? "animate-spin" : ""}`} /> Atualizar</button></div>
        </div>
        <div className="grid gap-3 border-b border-slate-100 p-4 sm:grid-cols-3"><div className="rounded-xl bg-blue-50 p-3"><span className="text-xs text-slate-600">Macroáreas</span><strong className="mt-1 block text-xl text-slate-900">{resumoAreas.macroareas}</strong></div><div className="rounded-xl bg-cyan-50 p-3"><span className="text-xs text-slate-600">Microáreas</span><strong className="mt-1 block text-xl text-slate-900">{totalMicroareas}</strong></div><div className="rounded-xl bg-emerald-50 p-3"><span className="text-xs text-slate-600">Áreas ativas</span><strong className="mt-1 block text-xl text-slate-900">{totalAtivas}</strong></div></div>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row"><label className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input value={buscaArea} onChange={(event) => setBuscaArea(event.target.value)} placeholder="Buscar macroárea ou microárea" className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm" /></label><div className="flex rounded-lg border border-slate-200 p-1"><button type="button" aria-pressed={modoVisualizacao === "lista"} onClick={() => setModoVisualizacao("lista")} className={`inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs font-semibold ${modoVisualizacao === "lista" ? "bg-blue-700 text-white" : "text-slate-600"}`}><List className="h-4 w-4" /> Lista</button><button type="button" aria-pressed={modoVisualizacao === "mapa" && !macroareaMapaId} onClick={() => { setModoVisualizacao("mapa"); setMacroareaMapaId(null); }} className={`inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs font-semibold ${modoVisualizacao === "mapa" && !macroareaMapaId ? "bg-blue-700 text-white" : "text-slate-600"}`}><Map className="h-4 w-4" /> Mapa geral</button></div></div>
        {carregando && !areasCarregadas ? (
          <SkeletonPage className="space-y-3 p-4" label="Carregando áreas de operação">{Array.from({ length: 3 }, (_, indice) => <SkeletonCard key={indice} lines={2} />)}</SkeletonPage>
        ) : falhaCargaAreas && !areasCarregadas ? null : macroareas.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Nenhuma macroárea cadastrada.</div>
        ) : modoVisualizacao === "mapa" ? (
          <div className="p-4"><MapaGeralAreasOperacao
            key={macroareaMapaId || "geral"}
            macroareas={macroareaMapaId ? macroareas.filter((macroarea) => macroarea.id === macroareaMapaId) : macroareasFiltradas}
            macroareaFocadaId={macroareaMapaId}
            aoSelecionarMacroarea={(id) => setMacroareaMapaId(id)}
            aoRetornarGeral={() => setMacroareaMapaId(null)}
          /></div>
        ) : macroareasFiltradas.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Nenhuma área corresponde à busca.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {macroareasFiltradas.map((macroarea) => (
              <article key={macroarea.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => alternarMacroareaExpandida(macroarea.id)}
                        className="rounded p-1 text-slate-500 hover:bg-slate-100"
                        aria-expanded={macroareasExpandidas[macroarea.id] === true}
                        aria-label={`${macroareasExpandidas[macroarea.id] === true ? "Recolher" : "Expandir"} microáreas de ${macroarea.nome}`}
                        title={macroareasExpandidas[macroarea.id] === true ? "Recolher microáreas" : "Expandir microáreas"}
                      >
                        {macroareasExpandidas[macroarea.id] === true ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </button>
                      <h3 className="font-bold text-slate-800">{macroarea.nome}</h3>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${macroarea.ativa ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{macroarea.ativa ? "Ativa" : "Inativa"}</span>
                    </div>
                    {macroarea.descricao && <p className="mt-1 text-sm text-slate-500">{macroarea.descricao}</p>}
                  </div>
                  {podeGerenciar && <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => iniciarEdicaoMacroarea(macroarea)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">Editar</button>
                      <button type="button" disabled={salvando} onClick={() => alternarAtiva("macroarea", macroarea)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">{macroarea.ativa ? "Desativar" : "Ativar"}</button>
                  </div>}
                </div>

                {macroareasExpandidas[macroarea.id] === true && <div className="mt-4 rounded-xl bg-slate-50 p-4">
                  <div className="mb-3 flex flex-wrap justify-end gap-2"><button type="button" onClick={() => setMapasMacroareasAbertos((atuais) => ({ ...atuais, [macroarea.id]: !atuais[macroarea.id] }))} className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-800"><Map className="h-3.5 w-3.5" />{mapasMacroareasAbertos[macroarea.id] ? "Ocultar mapa" : "Visualizar mapa"}</button>{podeGerenciar && <button type="button" disabled={salvando} onClick={() => excluirArea("macroarea", macroarea)} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" />Excluir macroárea</button>}</div>
                  {mapasMacroareasAbertos[macroarea.id] && <div className="mb-4 rounded-xl border border-slate-200 bg-white p-3"><MapaContornoMacroarea macroarea={macroarea} podeGerenciar={podeGerenciar} aoAtualizarMicroarea={atualizarMicroareaNoEstado} /></div>}
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">Microáreas / bairros</h4>
                  {(macroarea.microareas_operacao || []).length === 0 ? (
                    <p className="mt-2 text-sm text-slate-400">Nenhuma microárea cadastrada.</p>
                  ) : (
                    <ul className="mt-2 divide-y divide-slate-200">
                      {[...(macroarea.microareas_operacao || [])].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map((microarea) => (
                        <li key={microarea.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                          <span className={microarea.ativa ? "text-slate-700" : "text-slate-400 line-through"}>{microarea.nome}{!microarea.ativa && <small className="ml-2 no-underline">Inativa</small>}{microarea.google_maps_url && <> <a href={microarea.google_maps_url} target="_blank" rel="noreferrer" className="ml-2 text-blue-700 underline" title="Abrir localização no Google Maps">Google Maps</a></>}</span>
                          {podeGerenciar && <div className="flex gap-2">
                            <button type="button" onClick={() => setMicroareaEditando({ id: microarea.id, macroareaId: macroarea.id, nome: microarea.nome, google_maps_url: microarea.google_maps_url || "", latitude: microarea.latitude ?? "", longitude: microarea.longitude ?? "", comentario: microarea.comentario || "" })} className="text-xs font-semibold text-slate-600">Editar</button>
                            <button type="button" disabled={salvando || !macroarea.ativa} onClick={() => alternarAtiva("microarea", microarea)} className="text-xs font-semibold text-slate-600 disabled:opacity-40">{microarea.ativa ? "Desativar" : "Ativar"}</button>
                            <button type="button" disabled={salvando} onClick={() => excluirArea("microarea", microarea)} className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" />Excluir</button>
                          </div>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {podeGerenciar && macroarea.ativa && <button type="button" onClick={() => setMicroareaEditando({ id: null, macroareaId: macroarea.id, nome: "", google_maps_url: "", latitude: "", longitude: "", comentario: "" })} className="mt-3 rounded-lg border border-blue-200 px-3 py-2 text-xs font-semibold text-blue-800">Adicionar microárea</button>}
                </div>}
              </article>
            ))}
          </div>
        )}
      </section>
      {podeGerenciar && microareaEditando && <div className="fixed inset-0 z-40 grid place-items-center bg-slate-950/40 p-3"><form onSubmit={(event) => { event.preventDefault(); salvarMicroarea(microareaEditando.macroareaId); }} className="w-full max-w-xl rounded-2xl bg-white p-5 shadow-xl"><h2 className="mb-4 text-lg font-bold text-slate-900">{microareaEditando.id ? "Editar microárea" : "Adicionar microárea"}</h2><div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold sm:col-span-2">Nome<input required value={microareaEditando.nome} onChange={(e) => setMicroareaEditando({ ...microareaEditando, nome: e.target.value })} className="mt-1 w-full rounded-lg border p-2 text-sm" /></label><label className="text-xs font-semibold sm:col-span-2">Link do Google Maps<input type="url" value={microareaEditando.google_maps_url || ""} onChange={(e) => setMicroareaEditando({ ...microareaEditando, google_maps_url: e.target.value })} className="mt-1 w-full rounded-lg border p-2 text-sm" /></label><label className="text-xs font-semibold">Latitude<input type="number" min="-90" max="90" step="any" value={microareaEditando.latitude ?? ""} onChange={(e) => setMicroareaEditando({ ...microareaEditando, latitude: e.target.value })} className="mt-1 w-full rounded-lg border p-2 text-sm" /></label><label className="text-xs font-semibold">Longitude<input type="number" min="-180" max="180" step="any" value={microareaEditando.longitude ?? ""} onChange={(e) => setMicroareaEditando({ ...microareaEditando, longitude: e.target.value })} className="mt-1 w-full rounded-lg border p-2 text-sm" /></label><label className="text-xs font-semibold sm:col-span-2">Comentário<input maxLength={1000} value={microareaEditando.comentario || ""} onChange={(e) => setMicroareaEditando({ ...microareaEditando, comentario: e.target.value })} className="mt-1 w-full rounded-lg border p-2 text-sm" /></label></div><footer className="mt-4 flex justify-end gap-2"><button type="button" onClick={() => setMicroareaEditando(null)} className="rounded-lg border px-4 py-2 text-sm">Cancelar</button><button disabled={salvando} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white">Salvar</button></footer></form></div>}
      {podeGerenciar && importadorAberto && <ImportadorKmlAreasOperacao macroareas={macroareas} aoFechar={() => setImportadorAberto(false)} aoConcluir={async () => { setImportadorAberto(false); setSucesso("Áreas importadas."); await carregar(); }} />}
    </div>
  );
}
