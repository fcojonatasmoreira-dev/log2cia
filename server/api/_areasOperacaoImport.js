import { DOMParser, onErrorStopParsing } from "@xmldom/xmldom";
import { unzipSync } from "fflate";

export const LIMITE_ARQUIVO_AREAS_BYTES = 2 * 1024 * 1024;
export const LIMITE_KML_EXPANDIDO_BYTES = 8 * 1024 * 1024;
export const LIMITE_FEICOES_AREAS = 100;
export const LIMITE_VERTICES_GEOJSON = 30_000;

const TAMANHO_BASE64_MAXIMO = Math.ceil(LIMITE_ARQUIVO_AREAS_BYTES / 3) * 4;
export function normalizarNomeAreaOperacao(valor) {
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/\s+/g, " ")
    .trim();
}

function coordenadasDaGeometria(geometria) {
  if (!geometria || typeof geometria !== "object") return [];
  const coordenadas = [];
  const visitar = (valor) => {
    if (!Array.isArray(valor)) return;
    if (valor.length >= 2 && typeof valor[0] === "number" && typeof valor[1] === "number") {
      coordenadas.push(valor);
      return;
    }
    for (const item of valor) visitar(item);
  };
  visitar(geometria.coordinates);
  return coordenadas;
}

export function validarGeometriaAreaGeoJSON(geometria) {
  if (!geometria || typeof geometria !== "object" || Array.isArray(geometria)) return false;
  if (!(["Polygon", "MultiPolygon"].includes(geometria.type)) || !Array.isArray(geometria.coordinates)) return false;
  const vertices = coordenadasDaGeometria(geometria);
  if (!vertices.length || vertices.length > LIMITE_VERTICES_GEOJSON) return false;
  if (vertices.some((ponto) => (
    ponto.length !== 2
    || !Number.isFinite(ponto[0]) || ponto[0] < -180 || ponto[0] > 180
    || !Number.isFinite(ponto[1]) || ponto[1] < -90 || ponto[1] > 90
  ))) return false;

  const poligonos = geometria.type === "Polygon" ? [geometria.coordinates] : geometria.coordinates;
  if (!poligonos.length) return false;
  for (const poligono of poligonos) {
    if (!Array.isArray(poligono) || !poligono.length) return false;
    for (const anel of poligono) {
      if (!Array.isArray(anel) || anel.length < 4) return false;
      const primeiro = anel[0];
      const ultimo = anel[anel.length - 1];
      if (!Array.isArray(primeiro) || !Array.isArray(ultimo)
        || primeiro[0] !== ultimo[0] || primeiro[1] !== ultimo[1]) return false;
    }
  }
  return true;
}

function textoLocal(elemento) {
  return elemento?.textContent?.trim() || "";
}

function filhosPorNome(elemento, nome) {
  return Array.from(elemento?.childNodes || []).filter((filho) => (
    filho.nodeType === 1 && (filho.localName || filho.nodeName.split(":").pop()) === nome
  ));
}

function descendentesPorNome(elemento, nome) {
  return Array.from(elemento?.getElementsByTagName?.("*") || []).filter((filho) => (
    (filho.localName || filho.nodeName.split(":").pop()) === nome
  ));
}

function anelKml(elemento) {
  const coordenada = descendentesPorNome(elemento, "coordinates")[0];
  if (!coordenada) throw new Error("O polígono KML contém um anel sem coordenadas.");
  const anel = textoLocal(coordenada).split(/\s+/).filter(Boolean).map((tupla) => {
    const valores = tupla.split(",");
    const longitude = Number(valores[0]);
    const latitude = Number(valores[1]);
    if (valores.length < 2 || valores.length > 3 || !Number.isFinite(longitude) || !Number.isFinite(latitude)) {
      throw new Error("O arquivo contém coordenadas inválidas.");
    }
    return [longitude, latitude];
  });
  if (anel.length < 4) throw new Error("Cada anel precisa ter ao menos quatro coordenadas.");
  const primeiro = anel[0];
  const ultimo = anel[anel.length - 1];
  if (primeiro[0] !== ultimo[0] || primeiro[1] !== ultimo[1]) {
    throw new Error("Os anéis dos polígonos precisam estar fechados.");
  }
  return anel;
}

function poligonoKml(elemento) {
  const externo = descendentesPorNome(elemento, "outerBoundaryIs")[0];
  if (!externo) throw new Error("O polígono KML não possui limite externo.");
  const limitesInternos = descendentesPorNome(elemento, "innerBoundaryIs");
  const anéis = [anelKml(externo), ...limitesInternos.map(anelKml)];
  return anéis;
}

function decodificarKml(bytes) {
  let texto;
  try {
    texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
  } catch {
    throw new Error("O KML precisa estar codificado em UTF-8.");
  }
  if (texto.length > LIMITE_KML_EXPANDIDO_BYTES) throw new Error("O KML excede o limite descompactado.");
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(texto)) throw new Error("KML com DTD ou entidades externas não é aceito.");
  const documento = new DOMParser({ onError: onErrorStopParsing }).parseFromString(texto, "application/xml");
  const raiz = documento.documentElement;
  if (!raiz || (raiz.localName || raiz.nodeName.split(":").pop()) !== "kml") {
    throw new Error("O arquivo não contém um documento KML válido.");
  }
  if (descendentesPorNome(raiz, "NetworkLink").length) {
    throw new Error("KML com NetworkLink externo não é aceito.");
  }

  const marcadores = descendentesPorNome(raiz, "Placemark");
  if (marcadores.length > LIMITE_FEICOES_AREAS) throw new Error("O arquivo excede o limite de 100 feições.");
  const feicoes = [];
  for (const [indiceOriginal, marcador] of marcadores.entries()) {
    const nome = filhosPorNome(marcador, "name").map(textoLocal).find(Boolean) || "";
    const poligonos = descendentesPorNome(marcador, "Polygon").map(poligonoKml);
    if (!poligonos.length) continue;
    const geometria = poligonos.length === 1
      ? { type: "Polygon", coordinates: poligonos[0] }
      : { type: "MultiPolygon", coordinates: poligonos };
    if (!validarGeometriaAreaGeoJSON(geometria)) throw new Error("O arquivo contém geometria ou coordenadas fora dos limites aceitos.");
    feicoes.push({
      indice: indiceOriginal,
      nome: nome.slice(0, 120),
      geometria_geojson: geometria,
      vertices: coordenadasDaGeometria(geometria).length,
    });
  }
  if (!feicoes.length) throw new Error("Nenhum polígono KML válido foi encontrado.");
  if (feicoes.reduce((total, feicao) => total + feicao.vertices, 0) > LIMITE_VERTICES_GEOJSON) {
    throw new Error("O arquivo excede o limite de 30 mil vértices.");
  }
  return feicoes;
}

function extrairKmlKmz(bytes) {
  let entradas = 0;
  let totalExpandido = 0;
  const kmlPaths = [];
  const arquivos = unzipSync(bytes, {
    filter: (info) => {
      entradas += 1;
      if (entradas > 64) throw new Error("O KMZ excede o limite de 64 arquivos.");
      const caminho = String(info.name || "").replaceAll("\\", "/");
      const partes = caminho.split("/");
      if (caminho.startsWith("/") || partes.includes("..") || caminho.includes(":") || caminho.includes("\u0000")) {
        throw new Error("O KMZ contém um caminho interno inválido.");
      }
      if (!Number.isSafeInteger(info.originalSize) || info.originalSize < 0
        || info.originalSize > LIMITE_KML_EXPANDIDO_BYTES) {
        throw new Error("Uma entrada do KMZ excede o limite descompactado.");
      }
      totalExpandido += info.originalSize;
      if (totalExpandido > LIMITE_KML_EXPANDIDO_BYTES) throw new Error("O KMZ excede o limite total descompactado.");
      if (![0, 8].includes(info.compression)) throw new Error("O KMZ usa um método de compactação não aceito.");
      if (info.originalSize > 1024 && info.size > 0 && info.originalSize / info.size > 500) {
        throw new Error("O KMZ excede a taxa de expansão permitida.");
      }
      if (caminho.toLowerCase().endsWith(".kml")) kmlPaths.push(caminho);
      return caminho.toLowerCase().endsWith(".kml");
    },
  });
  if (kmlPaths.length !== 1) throw new Error("O KMZ deve conter exatamente um arquivo KML principal.");
  const kml = arquivos[kmlPaths[0]];
  if (!kml) throw new Error("Não foi possível ler o KML interno do KMZ.");
  return kml;
}

export function analisarArquivoKmlKmz({ nomeArquivo, conteudoBase64 }) {
  const nome = typeof nomeArquivo === "string" ? nomeArquivo : "";
  const extensao = nome.toLowerCase().split(".").pop();
  if (!(["kml", "kmz"].includes(extensao))) throw new Error("Selecione um arquivo KML ou KMZ.");
  if (typeof conteudoBase64 !== "string" || conteudoBase64.length > TAMANHO_BASE64_MAXIMO
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(conteudoBase64)) {
    throw new Error("O conteúdo do arquivo está inválido.");
  }
  const bytes = Buffer.from(conteudoBase64, "base64");
  if (!bytes.length || bytes.length > LIMITE_ARQUIVO_AREAS_BYTES || bytes.toString("base64") !== conteudoBase64) {
    throw new Error("O arquivo excede o limite de 2 MiB ou está vazio.");
  }
  let kml;
  if (extensao === "kml") {
    kml = bytes;
  } else {
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || ![0x03, 0x05, 0x07].includes(bytes[2]) || ![0x04, 0x06, 0x08].includes(bytes[3])) {
      throw new Error("O conteúdo KMZ não possui assinatura ZIP válida.");
    }
    kml = extrairKmlKmz(bytes);
  }
  return feicoesComNomes(analisarKmlBytes(kml));
}

function analisarKmlBytes(bytes) {
  return decodificarKml(bytes);
}

function feicoesComNomes(feicoes) {
  return feicoes.map((feicao, indice) => ({
    ...feicao,
    nome: feicao.nome || `Feição sem nome ${indice + 1}`,
  }));
}
