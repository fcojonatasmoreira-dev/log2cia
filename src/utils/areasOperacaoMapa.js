export function obterAnéisGeoJSON(geometria) {
  if (geometria?.type === "Polygon") return Array.isArray(geometria.coordinates) ? geometria.coordinates : [];
  if (geometria?.type === "MultiPolygon") {
    return Array.isArray(geometria.coordinates) ? geometria.coordinates.flatMap((poligono) => poligono || []) : [];
  }
  return [];
}

export function obterCoordenadasGeoJSON(geometria) {
  return obterAnéisGeoJSON(geometria).flatMap((anel) => Array.isArray(anel) ? anel : []);
}

export function projetarCoordenadaMapa(longitude, latitude, zoom, tamanhoTile = 256) {
  const limiteLatitude = 85.05112878;
  const latitudeLimitada = Math.max(-limiteLatitude, Math.min(limiteLatitude, Number(latitude)));
  const longitudeNumerica = Number(longitude);
  const seno = Math.sin((latitudeLimitada * Math.PI) / 180);
  const tamanhoMundo = tamanhoTile * (2 ** zoom);
  return {
    x: ((longitudeNumerica + 180) / 360) * tamanhoMundo,
    y: (0.5 - Math.log((1 + seno) / (1 - seno)) / (4 * Math.PI)) * tamanhoMundo,
  };
}

export function construirFeicoesMapaAreas(macroareas = []) {
  return macroareas.flatMap((macroarea) => [
    ...(macroarea.geometria_geojson ? [{
      id: `macro-${macroarea.id}`,
      macroareaId: macroarea.id,
      tipo: "macroarea",
      nome: macroarea.nome,
      geometria: macroarea.geometria_geojson,
      cor: "#1d4ed8",
    }] : []),
    ...(macroarea.microareas_operacao || []).flatMap((microarea) => [
      ...(microarea.geometria_geojson ? [{
        id: `micro-${microarea.id}`,
        macroareaId: macroarea.id,
        tipo: "microarea",
        nome: microarea.nome,
        macroareaNome: macroarea.nome,
        geometria: microarea.geometria_geojson,
        cor: "#0891b2",
      }] : []),
      ...(microarea.latitude !== null && microarea.latitude !== undefined
        && microarea.longitude !== null && microarea.longitude !== undefined
        && microarea.latitude !== "" && microarea.longitude !== ""
        && Number.isFinite(Number(microarea.latitude)) && Number.isFinite(Number(microarea.longitude))
        ? [{
          id: `ponto-${microarea.id}`,
          macroareaId: macroarea.id,
          tipo: "ponto",
          nome: microarea.nome,
          macroareaNome: macroarea.nome,
          coordenada: [Number(microarea.longitude), Number(microarea.latitude)],
          cor: "#be123c",
        }]
        : []),
    ]),
  ]);
}

export function obterCoordenadasFeicao(feicao) {
  return feicao.tipo === "ponto"
    ? [feicao.coordenada]
    : obterCoordenadasGeoJSON(feicao.geometria);
}

export function obterZoomEnquadrado(coordenadas, largura, altura, zoomMinimo = 2, zoomMaximo = 19) {
  if (!coordenadas.length) return zoomMinimo;
  const margem = 0.78;
  let melhorZoom = zoomMinimo;
  for (let zoom = zoomMinimo; zoom <= zoomMaximo; zoom += 1) {
    const pontos = coordenadas.map(([longitude, latitude]) => projetarCoordenadaMapa(longitude, latitude, zoom));
    const larguraMundo = Math.max(...pontos.map((ponto) => ponto.x)) - Math.min(...pontos.map((ponto) => ponto.x));
    const alturaMundo = Math.max(...pontos.map((ponto) => ponto.y)) - Math.min(...pontos.map((ponto) => ponto.y));
    if (larguraMundo > largura * margem || alturaMundo > altura * margem) break;
    melhorZoom = zoom;
  }
  return melhorZoom;
}

export function criarUrlTileMapa(tipo, zoom, x, y) {
  const limite = 2 ** zoom;
  const xNormalizado = ((x % limite) + limite) % limite;
  if (tipo === "satelite") {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${y}/${xNormalizado}`;
  }
  return `https://tile.openstreetmap.org/${zoom}/${xNormalizado}/${y}.png`;
}
