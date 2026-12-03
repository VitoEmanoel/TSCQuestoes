// Lugar de cada imagem do enunciado: a 1ª imagem aparece no 1º marcador "(ver imagem anexa)", a 2ª
// no 2º, e as que sobram vão para o fim. Aqui o lugar é contado em parágrafos, para o painel deixar
// escolher "depois do parágrafo tal" sem a pessoa ter de mexer no marcador dentro do texto.

import { IMAGE_MARKER } from "@/lib/pdf-layout";

/** -1 = antes do 1º parágrafo; n = depois do parágrafo n; null = sem marcador (vai para o fim). */
export type ImageAnchor = number | null;

export type StatementLayout = {
  paragraphs: string[];
  /** lugar de cada imagem do enunciado, na ordem das imagens */
  anchors: ImageAnchor[];
  /** texto de cada marcador (guarda a descrição, se houver), na ordem das imagens */
  markers: (string | null)[];
};

const MARKER_LINE = /^\s*\(ver imagem anexa\b/;
const ANY_MARKER = /\(ver (imagem anexa|imagens anexas)/;

/**
 * Lê os parágrafos e onde está cada marcador. Devolve null quando há marcador no meio de uma frase
 * ou "(ver imagens anexas)": nesses casos o lugar só se ajusta pelo próprio texto.
 */
export function readStatementLayout(statement: string, imageCount: number): StatementLayout | null {
  const paragraphs: string[] = [];
  const found: { anchor: number; text: string }[] = [];
  let buffer: string[] = [];
  const flush = () => {
    if (buffer.some((line) => line.trim().length > 0)) {
      paragraphs.push(buffer.join("\n"));
    }
    buffer = [];
  };
  for (const line of statement.split("\n")) {
    if (MARKER_LINE.test(line)) {
      if (line.replace(/\([^)]*\)/, "").trim().length > 0) {
        return null;
      }
      flush();
      found.push({ anchor: paragraphs.length - 1, text: line.trim() });
    } else if (ANY_MARKER.test(line)) {
      return null;
    } else if (line.trim().length === 0) {
      flush();
    } else {
      buffer.push(line);
    }
  }
  flush();
  const anchors: ImageAnchor[] = [];
  const markers: (string | null)[] = [];
  for (let index = 0; index < imageCount; index += 1) {
    anchors.push(found[index]?.anchor ?? null);
    markers.push(found[index]?.text ?? null);
  }
  // marcadores a mais que imagens continuam no texto, sem imagem
  const extra = found.slice(imageCount);
  for (const marker of extra) {
    anchors.push(marker.anchor);
    markers.push(marker.text);
  }
  return { paragraphs, anchors, markers };
}

/**
 * Põe a imagem `imageIndex` no lugar `anchor` e remonta o enunciado. Devolve o texto novo e a nova
 * ordem das imagens (índices antigos), porque a ordem dos marcadores decide qual imagem vai onde.
 */
export function placeStatementImage(
  statement: string,
  imageCount: number,
  imageIndex: number,
  anchor: ImageAnchor,
): { statement: string; order: number[] } | null {
  const layout = readStatementLayout(statement, imageCount);
  if (!layout || imageIndex < 0 || imageIndex >= imageCount) {
    return null;
  }
  const last = layout.paragraphs.length - 1;
  const target = anchor === null ? null : Math.max(-1, Math.min(anchor, last));
  const entries = layout.anchors.map((current, index) => ({
    index,
    anchor: index === imageIndex ? target : current,
    marker: layout.markers[index] ?? IMAGE_MARKER,
    moved: index === imageIndex,
  }));
  const placed = entries
    .filter((entry) => entry.anchor !== null)
    .sort(
      (a, b) =>
        (a.anchor as number) - (b.anchor as number) ||
        Number(a.moved) - Number(b.moved) ||
        a.index - b.index,
    );
  const pieces: string[] = [];
  for (let position = -1; position <= last; position += 1) {
    if (position >= 0) {
      pieces.push(layout.paragraphs[position]);
    }
    for (const entry of placed.filter((item) => item.anchor === position)) {
      pieces.push(entry.marker);
    }
  }
  const order = [
    ...placed.map((entry) => entry.index),
    ...entries.filter((entry) => entry.anchor === null).map((entry) => entry.index),
  ].filter((index) => index < imageCount);
  return { statement: pieces.join("\n\n"), order };
}

/** Começo do parágrafo, para a lista de lugares. */
export function paragraphLabel(paragraph: string, size = 60): string {
  const flat = paragraph.replace(/\s+/g, " ").trim();
  return flat.length > size ? `${flat.slice(0, size)}…` : flat;
}
