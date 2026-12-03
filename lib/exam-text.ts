import { lettersFor, type OptionLetter } from "@/lib/option-letters";

const NOISE_PATTERNS: RegExp[] = [
  /^Área livre$/i,
  /^RASCUNHO$/,
  /^\d{1,2}$/,
  /^\*[A-Za-z]?\d[\d*]*\*$/,
  /^(\*[A-Z]?\d+\*\s+)?(\d+\s+)?TECNOLOGIA EM ANÁLISE E(\s+DESENVOLVIMENTO DE SISTEMAS)?(\s+MATÉRIA)?(\s+DE?)?(\s+\d+)?$/,
  // "MATÉRIA" impresso por baixo do rodapé, sozinho na linha ou com o número da página
  /^(\d+\s+)?MATÉRIA$/,
  /^ENVOLVIMENTO DE SISTEMAS(\s+\d+)?$/i,
  /^DESENVOLVIMENTO DE SISTEMAS(\s+\d+)?$/,
  // título da seção sozinho ou como rodapé ("2  FORMAÇÃO GERAL", "FORMAÇÃO GERAL TECNOLÓGICA  5")
  /^(\d{1,3} )?(FORMAÇÃO GERAL|COMPONENTE ESPECÍFICO)( TECNOLÓGIC[AO])?( \d{1,3})?$/,
  /^EXAME NACIONAL DE DESEMPENHO DOS ESTUDANTES$/i,
  /^20\d{2}$/,
  // formato de 2025 em diante: linha de corte da gráfica ("R33012025 - 33_Logistica.indb 4  08/10/2025 17:29:09")
  /\.ind[bd]\b/,
];

const MICROTEXT_CANDIDATE = /[A-Z\d]{8,}/g;
const TRAILING_BARCODE = /\s*\*[A-Za-z]?\d[\d*]*\*\s*$/;

/**
 * Microtexto de segurança das provas de 2025 em diante: "ENADE2025" repetido, às vezes cortado
 * ("NADE2025ENADE2", "ENADE202") ou grudado no fim de uma linha de texto.
 */
function isMicrotext(token: string): boolean {
  // a fonte do microtexto às vezes sai como "EMADE2025" na extração
  const shape = token.replace(/\d/g, "#").replace(/M/g, "N");
  if (!shape.includes("#") || !/NADE|ENAD/.test(shape)) {
    return false;
  }
  return "ENADE####".repeat(Math.ceil(shape.length / 9) + 1).includes(shape);
}

function stripInlineNoise(line: string): string {
  return line
    .replace(MICROTEXT_CANDIDATE, (token) => (isMicrotext(token) ? "" : token))
    .replace(TRAILING_BARCODE, "")
    .replace(/\s+$/, "");
}

function isNoiseLine(line: string): boolean {
  const normalized = line.trim().replace(/\s+/g, " ");
  if (normalized.length === 0) {
    return false;
  }
  return NOISE_PATTERNS.some((pattern) => pattern.test(normalized));
}

// Rodapé: número da página e nome da área em maiúsculas, separados por espaços largos
// ("24     ANÁLISE E DESENVOLVIMENTO DE SISTEMAS", "LOGÍSTICA     29").
const FOOTER_CANDIDATE =
  /^(?:\d{1,3}\s{2,}([A-ZÀ-Ý][A-ZÀ-Ý ]{3,})|([A-ZÀ-Ý][A-ZÀ-Ý ]{3,})\s{2,}\d{1,3})$/;
const FOOTER_MIN_REPEATS = 3;

/**
 * Tira o que a gráfica repete em toda página (microtexto, código de barras, linha de corte, rodapé).
 * O rodapé só sai quando o mesmo nome aparece com número de página em pelo menos 3 linhas, para
 * não apagar uma linha de tabela do enunciado.
 */
export function removePageFurniture(lines: string[]): string[] {
  const stripped = lines.map((line) => stripInlineNoise(line.replace(/\f/g, "")));
  const footerName = (line: string): string | null => {
    const match = line.trim().match(FOOTER_CANDIDATE);
    return match ? (match[1] ?? match[2]).replace(/\s+/g, " ").trim() : null;
  };
  const counts = new Map<string, number>();
  for (const line of stripped) {
    const name = footerName(line);
    if (name) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  const footers = [...counts].filter(([, count]) => count >= FOOTER_MIN_REPEATS).map(([n]) => n);
  return stripped.map((line) => {
    const name = footerName(line);
    if (name && footers.includes(name)) {
      return "";
    }
    // o recorte das duas colunas parte o rodapé: sobra "TECNOLOGIA EM REDE" sem o número da página
    const piece = line.trim().replace(/\s+/g, " ");
    const isFooterPiece =
      piece.length >= 10 &&
      piece === piece.toUpperCase() &&
      /\p{Lu}{4}/u.test(piece) &&
      footers.some((footer) => footer.includes(piece));
    return isFooterPiece ? "" : line;
  });
}

export function cleanBlock(lines: string[]): string {
  const kept = lines
    .map((line) => stripInlineNoise(line.replace(/\f/g, "")))
    .filter((line) => !isNoiseLine(line));
  return kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Provas antigas desenham os símbolos de lógica e de conjuntos com a fonte Symbol, sem dizer ao
// leitor de PDF qual caractere é cada desenho: o texto sai com a letra de mesmo código no Latin-1
// ("a ® Ø b" em vez de "a → ¬ b"). Ú, Ç, Í… também são letras do português, então o símbolo só
// é trocado quando não está grudado em duas letras (fica "ÚLTIMO", "AÇÃO", "ÍNDICE").
const SYMBOL_FONT: Record<string, string> = {
  "®": "→",
  Þ: "⇒",
  Û: "⇔",
  Ù: "∧",
  Ú: "∨",
  Ø: "¬",
  Î: "∈",
  Ç: "∩",
  È: "∪",
  Ì: "⊂",
  Í: "⊆",
  Æ: "∅",
};
const SYMBOL_FONT_GLYPH = /(?<!\p{L}{2})([®ÞÛÙÚØÎÇÈÌÍÆ])(?!\p{L}{2})/gu;

export function fixSymbolFont(text: string): string {
  return text.replace(SYMBOL_FONT_GLYPH, (glyph) => SYMBOL_FONT[glyph] ?? glyph);
}

/**
 * Versalete das provas até 2021: títulos como "TEXTO I" e "PORQUE" saem do pdftotext com as letras
 * misturadas ("tEXtO i", "pORQuE", "CArTÃo-reSPoSTA"). A palavra vira maiúscula quando tem duas
 * maiúsculas seguidas e termina em maiúscula ou tem uma ou duas minúsculas soltas entre maiúsculas.
 * Nomes de verdade ("WhatsApp", "SaaS", "McGraw", "buildHeap", "getHTTPResponse", "XMLHttpRequest")
 * não têm esse formato e ficam como estão.
 */
function isSmallCapsGarble(word: string): boolean {
  const runs = word.match(/\p{Lu}+|\p{Ll}+/gu) ?? [];
  if (runs.length < 3 || !runs.some((run) => run.length >= 2 && /\p{Lu}/u.test(run))) {
    return false;
  }
  const isUpper = (run: string) => /\p{Lu}/u.test(run);
  const endsUpper = isUpper(runs.at(-1)!);
  const shortInnerLower = runs
    .slice(1, -1)
    .some(
      (run, index) =>
        !isUpper(run) && run.length <= 2 && isUpper(runs[index]) && isUpper(runs[index + 2]),
    );
  return endsUpper || shortInnerLower;
}

const LETTER_WORD = /(?<![\p{L}\d_.])\p{L}+(?![\p{L}\d_(])/gu;
const ROMAN_AFTER_TITLE =
  /(?<!\p{L})(TEXTO|CAPÍTULO|Capítulo|FIGURA|TABELA|QUADRO|GRÁFICO)\s+(i{1,3}|iv|vi{0,3}|ix|x)(?!\p{L})/gu;

export function fixSmallCaps(text: string): string {
  return text
    .replace(LETTER_WORD, (word) => (isSmallCapsGarble(word) ? word.toUpperCase() : word))
    .replace(
      ROMAN_AFTER_TITLE,
      (_, title: string, roman: string) => `${title} ${roman.toUpperCase()}`,
    );
}

export type HeaderMatch = {
  label: string;
  type: "OBJECTIVE" | "DISCURSIVE";
  lineIndex: number;
};

const DUAL_OBJECTIVE = /^QUESTÃO (\d+)\s{2,}QUESTÃO (\d+)$/;
const DISCURSIVE_HEADER = /^QUESTÃO DISCURSIVA (\d+)/;
// desde 2025 a prova tem uma discursiva só, com o cabeçalho sem número
export const DISCURSIVE_HEADER_BARE = /^QUESTÃO DISCURSIVA\s*$/;
const DISCURSIVE_HEADER_INLINE = /^QUESTÃO (\d+)\s*[–-]\s*DISCURSIVA\b/;
const OBJECTIVE_HEADER = /^QUESTÃO (\d+)\b/;

// Provas até 2021 escrevem o cabeçalho em versalete e o pdftotext devolve as letras misturadas
// ("QuEStãO 01", "QuEStãO diSCuRSiVa 01", "QUeSTÃo 09"). Só o cabeçalho sozinho (fim da linha ou
// espaço largo de coluna) vira maiúsculo, para "Questão 3 do texto" no meio da prosa não contar.
const MIXED_CASE_HEADER =
  /(^|\s{2,})(quest[ãa]o(?:\s+discursiva)?(?:\s+\d{1,2})?)(?=\s{2,}|\s*$)/giu;

export function upcaseHeaders(line: string): string {
  return line.replace(
    MIXED_CASE_HEADER,
    (_, lead: string, header: string) => lead + header.toUpperCase(),
  );
}

export function findHeaders(lines: string[]): HeaderMatch[] {
  const headers: HeaderMatch[] = [];
  let bareDiscursives = 0;

  lines.forEach((rawLine, lineIndex) => {
    const line = upcaseHeaders(rawLine.trim());
    const dual = line.match(DUAL_OBJECTIVE);
    if (dual) {
      headers.push({ label: String(Number(dual[1])), type: "OBJECTIVE", lineIndex });
      headers.push({ label: String(Number(dual[2])), type: "OBJECTIVE", lineIndex });
      return;
    }

    const discursive = line.match(DISCURSIVE_HEADER);
    if (discursive) {
      headers.push({ label: `D${Number(discursive[1])}`, type: "DISCURSIVE", lineIndex });
      return;
    }

    if (DISCURSIVE_HEADER_BARE.test(line)) {
      bareDiscursives += 1;
      headers.push({ label: `D${bareDiscursives}`, type: "DISCURSIVE", lineIndex });
      return;
    }

    const discursiveInline = line.match(DISCURSIVE_HEADER_INLINE);
    if (discursiveInline) {
      headers.push({
        label: String(Number(discursiveInline[1])),
        type: "DISCURSIVE",
        lineIndex,
      });
      return;
    }

    const objective = line.match(OBJECTIVE_HEADER);
    if (objective) {
      headers.push({ label: String(Number(objective[1])), type: "OBJECTIVE", lineIndex });
    }
  });

  return headers;
}

function findPerceptionSurveyCutoff(headers: HeaderMatch[]): number | null {
  let maxSeen = 0;
  for (const header of headers) {
    if (header.type !== "OBJECTIVE") {
      continue;
    }
    const numeric = Number(header.label);
    if (Number.isNaN(numeric)) {
      continue;
    }
    if (maxSeen >= 15 && numeric <= 9 && numeric < maxSeen) {
      return header.lineIndex;
    }
    maxSeen = Math.max(maxSeen, numeric);
  }
  return null;
}

export function sliceQuestionBlocks(
  rawText: string,
): Map<string, { type: "OBJECTIVE" | "DISCURSIVE"; lines: string[] }> {
  const lines = removePageFurniture(rawText.split("\n"));
  const allHeaders = findHeaders(lines);
  const cutoff = findPerceptionSurveyCutoff(allHeaders);
  const headers =
    cutoff === null ? allHeaders : allHeaders.filter((header) => header.lineIndex < cutoff);
  const blocks = new Map<string, { type: "OBJECTIVE" | "DISCURSIVE"; lines: string[] }>();

  headers.forEach((header, index) => {
    const nextHeader = headers[index + 1];
    const start = header.lineIndex + 1;
    const end = nextHeader ? nextHeader.lineIndex : (cutoff ?? lines.length);
    blocks.set(header.label, { type: header.type, lines: dedent(lines.slice(start, end)) });
  });

  return blocks;
}

/**
 * Tira o recuo comum das linhas da questão. O pdftotext do servidor (poppler) põe a margem da
 * página como espaços no começo de toda linha, e a coluna da direita vem ainda mais recuada.
 * As linhas da gráfica (linha de corte, código de barras, microtexto) vêm sem recuo e não contam:
 * elas saem depois, na limpeza do bloco.
 */
export function dedent(lines: string[]): string[] {
  const expanded = lines.map((line) =>
    line.replace(/^[ \t]+/, (lead) => lead.replace(/\t/g, "    ")),
  );
  const indents = expanded
    .filter((line) => stripInlineNoise(line).trim().length > 0 && !isNoiseLine(line))
    .map((line) => line.length - line.trimStart().length);
  const common = indents.length > 0 ? Math.min(...indents) : 0;
  return common === 0
    ? lines
    : expanded.map((line) => line.slice(Math.min(common, line.length - line.trimStart().length)));
}

const VALOR_PATTERN = /\(valor:\s*([\d,]+)\s*pontos?\)/gi;

export function extractValores(text: string): number[] {
  return Array.from(text.matchAll(VALOR_PATTERN)).map((match) =>
    Number(match[1].replace(",", ".")),
  );
}

type OptionLines = { letter: OptionLetter; lines: string[] };
type OptionStarts = Partial<Record<OptionLetter, number>>;

// "A texto", "A<tab>texto"; até 3 espaços antes, como sai a coluna de uma página em duas colunas
function optionPrefix(letter: string): RegExp {
  return new RegExp(`^ {0,3}${letter}[ \\t]+`);
}

function candidateIndices(lines: string[], letter: string): number[] {
  const regex = optionPrefix(letter);
  const indices: number[] = [];
  lines.forEach((line, index) => {
    if (regex.test(line)) {
      indices.push(index);
    }
  });
  return indices;
}

/** Linha onde começa cada alternativa (A a D, ou A a E com count = 5); null se faltar alguma. */
export function findOptionStartIndices(lines: string[], count = 5): OptionStarts | null {
  const letters = lettersFor(count);
  const candidates = new Map(letters.map((letter) => [letter, candidateIndices(lines, letter)]));

  for (const bIndex of candidates.get("B") ?? []) {
    const starts: OptionStarts = { B: bIndex };
    let previous = bIndex;
    let complete = true;
    for (const letter of letters.slice(2)) {
      const index = candidates.get(letter)?.find((candidate) => candidate > previous);
      if (index === undefined) {
        complete = false;
        break;
      }
      starts[letter] = index;
      previous = index;
    }
    const aIndex = [...(candidates.get("A") ?? [])].reverse().find((index) => index < bIndex);
    if (complete && aIndex !== undefined) {
      return { A: aIndex, ...starts };
    }
  }

  return null;
}

export function extractOptions(lines: string[], count = 5): OptionLines[] {
  const starts = findOptionStartIndices(lines, count);
  if (!starts) {
    return [];
  }
  const letters = lettersFor(count);
  return letters.map((letter, position) => {
    const start = starts[letter]!;
    const end = position < letters.length - 1 ? starts[letters[position + 1]]! : lines.length;
    const firstLine = lines[start].replace(optionPrefix(letter), "");
    return { letter, lines: [firstLine, ...lines.slice(start + 1, end)] };
  });
}

export type GabaritoEntry = { isAnulada: boolean; correctLetter: string | null };

const GRID_NUMBERS = /^\d{1,3}(?:\s+\d{1,3})+$/;
const GRID_ANSWER = /^(?:[A-E]|ANULAD[AO]|\*{1,3})$/i;

/**
 * Gabarito de 2025 em diante: tabela com uma linha de números e, logo abaixo, uma de respostas.
 *   1 2 3 4 5
 *   C A D B ANULADO
 */
function readGabaritoGrid(lines: string[], map: Map<string, GabaritoEntry>): void {
  const filled = lines.map((line) => line.trim()).filter((line) => line.length > 0);
  for (let index = 0; index < filled.length - 1; index += 1) {
    if (!GRID_NUMBERS.test(filled[index])) {
      continue;
    }
    const numbers = filled[index].split(/\s+/);
    const answers = filled[index + 1].split(/\s+/);
    if (answers.length !== numbers.length || !answers.every((token) => GRID_ANSWER.test(token))) {
      continue;
    }
    numbers.forEach((raw, position) => {
      const answer = answers[position].toUpperCase();
      if (answer.startsWith("*")) {
        return;
      }
      map.set(
        String(Number(raw)),
        answer.startsWith("ANULAD")
          ? { isAnulada: true, correctLetter: null }
          : { isAnulada: false, correctLetter: answer },
      );
    });
    index += 1;
  }
}

export function parseGabarito(rawText: string): Map<string, GabaritoEntry> {
  const map = new Map<string, GabaritoEntry>();
  const lines = rawText.split("\n");
  readGabaritoGrid(lines, map);

  for (const rawLine of lines) {
    const line = rawLine.trim();

    const discursive = line.match(/^QUESTÃO DISCURSIVA (\d+)\s+(.+)$/i);
    if (discursive) {
      map.set(`D${discursive[1]}`, { isAnulada: false, correctLetter: null });
      continue;
    }

    const objective = line.match(/^QUESTÃO (\d+)\s+(.+)$/i);
    const bare = line.match(/^(\d+)\s*-?\s+([A-E]|ANULAD[AO])$/i);
    const objectiveMatch = objective ?? bare;
    if (objectiveMatch) {
      const label = String(Number(objectiveMatch[1]));
      const value = objectiveMatch[2].trim();
      if (/anulad[ao]/i.test(value)) {
        map.set(label, { isAnulada: true, correctLetter: null });
      } else {
        const letter = value.match(/^[A-E]$/);
        map.set(label, { isAnulada: false, correctLetter: letter ? letter[0] : null });
      }
    }
  }

  return map;
}
