// Onde cada questão está nas páginas do PDF e de qual questão (ou alternativa) é cada figura.
// Coordenadas da página em pontos, com origem no canto de cima à esquerda (como a página aparece).

import { OPTION_LETTERS } from "@/lib/option-letters";

export type PageSize = { width: number; height: number };
export type TextPiece = {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  str: string;
};
export type Box = { page: number; x0: number; y0: number; x1: number; y1: number };

export type QuestionHeader = { label: string; page: number; x: number; y: number; column: number };
export type Segment = Box & { column: number };

export type FoundFigure = {
  box: Box;
  /** null = enunciado; letra = imagem da alternativa */
  option: string | null;
  /** começo da primeira linha de texto logo abaixo da figura, para pôr o marcador no lugar certo */
  textBelow: string | null;
};

// Cabeçalho, rodapé e a faixa de microtexto não têm figura de questão.
const TOP_BAND = 0.105;
const BOTTOM_BAND = 0.925;
const MIN_FIGURE_SIDE = 24;
const LINE_TOLERANCE = 3;
const HEADER = /^QUEST[ÃA]O\s*(DISCURSIVA)?\s*(\d{1,2})?\b/i;

function linesOf(pieces: TextPiece[]): TextPiece[][] {
  const sorted = [...pieces].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  const lines: TextPiece[][] = [];
  for (const piece of sorted) {
    const line = lines.at(-1);
    const last = line?.[0];
    if (line && last && last.page === piece.page && Math.abs(last.y - piece.y) <= LINE_TOLERANCE) {
      line.push(piece);
    } else {
      lines.push([piece]);
    }
  }
  return lines.map((line) => line.sort((a, b) => a.x - b.x));
}

function isTwoColumnPage(headers: { page: number; x: number }[], page: number, size: PageSize) {
  const onPage = headers.filter((header) => header.page === page);
  return (
    onPage.some((header) => header.x > size.width * 0.45) &&
    onPage.some((header) => header.x < size.width * 0.3)
  );
}

/** Cabeçalhos "QUESTÃO 12" e "QUESTÃO DISCURSIVA" na ordem da prova, com os mesmos rótulos do leitor de texto. */
export function findQuestionHeaders(pieces: TextPiece[], pages: PageSize[]): QuestionHeader[] {
  const raw: { label: string; page: number; x: number; y: number; numeric: number | null }[] = [];
  let bareDiscursives = 0;
  for (const line of linesOf(pieces)) {
    line.forEach((piece, index) => {
      if (!/^\s*QUEST[ÃA]O/i.test(piece.str)) {
        return;
      }
      const joined = line
        .slice(index, index + 4)
        .filter((next) => next.x - piece.x < 160)
        .map((next) => next.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      const match = joined.match(HEADER);
      if (!match || (!match[1] && !match[2])) {
        return;
      }
      let label: string;
      if (match[1]) {
        bareDiscursives += match[2] ? 0 : 1;
        label = `D${match[2] ? Number(match[2]) : bareDiscursives}`;
      } else {
        label = String(Number(match[2]));
      }
      raw.push({
        label,
        page: piece.page,
        x: piece.x,
        y: piece.y - piece.height,
        numeric: match[1] ? null : Number(match[2]),
      });
    });
  }

  // o questionário de percepção recomeça a numeração (QUESTÃO 01 depois da 45): corta ali
  const kept: typeof raw = [];
  let maxSeen = 0;
  for (const header of raw) {
    if (header.numeric !== null) {
      if (maxSeen >= 15 && header.numeric <= 9 && header.numeric < maxSeen) {
        break;
      }
      maxSeen = Math.max(maxSeen, header.numeric);
    }
    kept.push(header);
  }

  const withColumns = kept.map((header) => {
    const size = pages[header.page - 1];
    const twoColumns = size ? isTwoColumnPage(kept, header.page, size) : false;
    return {
      label: header.label,
      page: header.page,
      x: header.x,
      y: header.y,
      column: twoColumns && size && header.x > size.width / 2 - 10 ? 1 : 0,
    };
  });
  const seen = new Set<string>();
  return withColumns
    .sort((a, b) => a.page - b.page || a.column - b.column || a.y - b.y)
    .filter((header) => (seen.has(header.label) ? false : (seen.add(header.label), true)));
}

/** Pedaços de página que pertencem a cada questão: do cabeçalho dela até o cabeçalho da próxima. */
export function questionRegions(
  headers: QuestionHeader[],
  pages: PageSize[],
): Map<string, Segment[]> {
  const twoColumn = new Set(
    pages
      .map((size, index) => index + 1)
      .filter((page) => isTwoColumnPage(headers, page, pages[page - 1])),
  );
  const columnRange = (page: number, column: number) => {
    const width = pages[page - 1].width;
    if (!twoColumn.has(page)) {
      return { x0: 0, x1: width };
    }
    return column === 0 ? { x0: 0, x1: width / 2 } : { x0: width / 2, x1: width };
  };
  const top = (page: number) => pages[page - 1].height * TOP_BAND;
  const bottom = (page: number) => pages[page - 1].height * BOTTOM_BAND;
  const nextCursor = (page: number, column: number) =>
    twoColumn.has(page) && column === 0 ? { page, column: 1 } : { page: page + 1, column: 0 };

  const regions = new Map<string, Segment[]>();
  headers.forEach((header, index) => {
    const next = headers[index + 1];
    const segments: Segment[] = [];
    const push = (page: number, column: number, y0: number, y1: number) => {
      if (page < 1 || page > pages.length || y1 - y0 < 4) {
        return;
      }
      segments.push({ page, column, ...columnRange(page, column), y0, y1 });
    };
    if (next && next.page === header.page && next.column === header.column) {
      push(header.page, header.column, header.y - 2, next.y - 2);
    } else {
      push(header.page, header.column, header.y - 2, bottom(header.page));
      let cursor = nextCursor(header.page, header.column);
      // a última questão vai até o fim da página dela: o que vem depois é rascunho ou questionário
      const stop = next ?? { page: header.page, column: header.column, y: 0 };
      let guard = 0;
      while (
        next &&
        (cursor.page < stop.page || (cursor.page === stop.page && cursor.column < stop.column)) &&
        guard < 40
      ) {
        push(cursor.page, cursor.column, top(cursor.page), bottom(cursor.page));
        cursor = nextCursor(cursor.page, cursor.column);
        guard += 1;
      }
      if (next) {
        push(next.page, next.column, top(next.page), next.y - 2);
      }
    }
    regions.set(header.label, segments);
  });
  return regions;
}

function center(box: Box) {
  return { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
}

function inside(segment: Segment, point: { x: number; y: number }, page: number) {
  return (
    segment.page === page &&
    point.x >= segment.x0 &&
    point.x <= segment.x1 &&
    point.y >= segment.y0 &&
    point.y <= segment.y1
  );
}

/** Junta pedaços de uma mesma figura (imagens fatiadas, ou encostadas) e tira as que não são de questão. */
export function cleanFigureBoxes(boxes: Box[], pages: PageSize[]): Box[] {
  const useful = boxes.filter((box) => {
    const size = pages[box.page - 1];
    if (!size) {
      return false;
    }
    const width = box.x1 - box.x0;
    const height = box.y1 - box.y0;
    const middle = center(box);
    return (
      width >= MIN_FIGURE_SIDE &&
      height >= MIN_FIGURE_SIDE &&
      width * height < size.width * size.height * 0.7 &&
      middle.y > size.height * TOP_BAND &&
      middle.y < size.height * BOTTOM_BAND
    );
  });
  const merged: Box[] = [];
  for (const box of useful.sort((a, b) => a.page - b.page || a.y0 - b.y0)) {
    const touching = merged.find(
      (other) =>
        other.page === box.page &&
        box.x0 <= other.x1 + 3 &&
        box.x1 >= other.x0 - 3 &&
        box.y0 <= other.y1 + 3 &&
        box.y1 >= other.y0 - 3,
    );
    if (touching) {
      touching.x0 = Math.min(touching.x0, box.x0);
      touching.y0 = Math.min(touching.y0, box.y0);
      touching.x1 = Math.max(touching.x1, box.x1);
      touching.y1 = Math.max(touching.y1, box.y1);
    } else {
      merged.push({ ...box });
    }
  }
  return merged;
}

type Position = { page: number; column: number; y: number };
const before = (a: Position, b: Position) => a.page - b.page || a.column - b.column || a.y - b.y;

/** Posição das letras A, B, C… que começam as alternativas dentro da questão. */
function optionMarkers(segments: Segment[], pieces: TextPiece[]): Map<string, Position> {
  const candidates: (Position & { letter: string })[] = [];
  for (const piece of pieces) {
    const letter = piece.str.match(/^\s*([A-E])(?:\s|\t|$)/)?.[1];
    if (!letter) {
      continue;
    }
    const segment = segments.find((item) =>
      inside(item, { x: piece.x + 1, y: piece.y - 1 }, piece.page),
    );
    if (!segment || piece.x - segment.x0 > 70) {
      continue;
    }
    candidates.push({
      letter,
      page: piece.page,
      column: segment.column,
      y: piece.y - piece.height,
    });
  }
  candidates.sort(before);
  // procura a sequência A, B, C, D (e E) mais adiante na questão
  for (let start = candidates.length - 1; start >= 0; start -= 1) {
    if (candidates[start].letter !== "A") {
      continue;
    }
    const found = new Map<string, Position>([["A", candidates[start]]]);
    let previous = candidates[start];
    for (const letter of OPTION_LETTERS.slice(1)) {
      const next = candidates.find(
        (candidate) => candidate.letter === letter && before(candidate, previous) > 0,
      );
      if (!next) {
        break;
      }
      found.set(letter, next);
      previous = next;
    }
    if (found.size >= 4) {
      return found;
    }
  }
  return new Map();
}

function lineBelow(box: Box, segment: Segment, pieces: TextPiece[]): string | null {
  const below = pieces
    .filter(
      (piece) =>
        piece.page === box.page &&
        piece.y - piece.height >= box.y1 - 2 &&
        piece.x >= segment.x0 &&
        piece.x <= segment.x1 &&
        piece.y <= segment.y1 &&
        piece.str.trim().length > 0,
    )
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const first = below[0];
  if (!first) {
    return null;
  }
  const text = below
    .filter((piece) => Math.abs(piece.y - first.y) <= LINE_TOLERANCE)
    .map((piece) => piece.str)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length >= 8 ? text : null;
}

/** Para cada questão, as figuras dela: do enunciado ou de uma alternativa, na ordem de leitura. */
export function assignFigures(
  regions: Map<string, Segment[]>,
  boxes: Box[],
  pieces: TextPiece[],
): Map<string, FoundFigure[]> {
  const result = new Map<string, FoundFigure[]>();
  for (const [label, segments] of regions) {
    const markers = optionMarkers(segments, pieces);
    const figures: (FoundFigure & { position: Position })[] = [];
    for (const box of boxes) {
      const middle = center(box);
      const segment = segments.find((item) => inside(item, middle, box.page));
      if (!segment) {
        continue;
      }
      const position = { page: box.page, column: segment.column, y: middle.y };
      let option: string | null = null;
      for (const [letter, marker] of markers) {
        // a figura da alternativa começa na altura da letra (tolerância de meia linha acima)
        if (before({ ...marker, y: marker.y - 8 }, position) <= 0) {
          option = letter;
        }
      }
      figures.push({
        box,
        option,
        textBelow: option ? null : lineBelow(box, segment, pieces),
        position,
      });
    }
    figures.sort((a, b) => before(a.position, b.position));
    result.set(
      label,
      figures.map(({ box, option, textBelow }) => ({ box, option, textBelow })),
    );
  }
  return result;
}

export const IMAGE_MARKER = "(ver imagem anexa)";

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Põe os marcadores das figuras no enunciado, cada um antes da linha que vinha logo abaixo da
 * figura no PDF. Os marcadores ficam na mesma ordem das figuras (o 1º marcador mostra a 1ª
 * imagem); a figura cuja linha não aparece no texto vai para o fim do enunciado.
 */
export function insertMarkers(statement: string, textsBelow: (string | null)[]): string {
  const lines = statement.split("\n");
  let after = -1;
  for (const textBelow of textsBelow) {
    const probe = textBelow ? squash(textBelow).slice(0, 30) : "";
    let index = -1;
    if (probe.length >= 8) {
      index = lines.findIndex((line, i) => i > after && squash(line).startsWith(probe));
      if (index === -1) {
        index = lines.findIndex(
          (line, i) => i > after && squash(line).includes(probe.slice(0, 16)),
        );
      }
    }
    if (index === -1) {
      lines.push(IMAGE_MARKER);
      after = lines.length - 1;
    } else {
      lines.splice(index, 0, IMAGE_MARKER);
      after = index;
    }
  }
  return lines.join("\n");
}
