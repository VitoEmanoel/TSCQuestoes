// Página com duas questões lado a lado ("QUESTÃO 20      QUESTÃO 21"), separada pelo texto do
// pdftotext -layout: a coluna da direita começa onde está o segundo cabeçalho. Serve quando o
// pdftotext não sabe recortar a página por coordenadas (o do xpdf, que vem com o Git no Windows).

const DUAL_HEADER =
  /^(\s*QUEST[ÃA]O\s+(?:DISCURSIVA\s+)?\d+\s{2,})QUEST[ÃA]O\s+(?:DISCURSIVA\s+)?\d+/iu;
const SEARCH = 10;
// rodapé da página atravessa as duas colunas ("28      TECNOLOGIA EM REDES DE COMPUTADORES"): fica
// inteiro, para a limpeza reconhecer o número da página junto do nome do curso
const FOOTER = /^\s*(?:\d{1,3}\s{2,}[A-ZÀ-Ý][A-ZÀ-Ý ]{3,}|[A-ZÀ-Ý][A-ZÀ-Ý ]{3,}\s{2,}\d{1,3})\s*$/u;

/** Onde cortar a linha: num espaço largo perto da coluna, para não partir uma palavra. */
function cutPoint(line: string, column: number): number {
  for (let distance = 0; distance <= SEARCH; distance += 1) {
    for (const cut of [column - distance, column + distance]) {
      if (cut <= 0 || cut > line.length) {
        continue;
      }
      const leftEndsInGap = line[cut - 1] === " " && (cut < 2 || line[cut - 2] === " ");
      if (leftEndsInGap && line[cut] !== " ") {
        return cut;
      }
      if (line.slice(0, cut).trim() === "") {
        return cut;
      }
    }
  }
  return column;
}

/** Texto da coluna da esquerda seguido do da direita; null se a página não tem duas questões lado a lado. */
export function splitTwoColumnText(pageText: string): string | null {
  const lines = pageText.split("\n");
  const header = lines.map((line) => line.match(DUAL_HEADER)).find(Boolean);
  if (!header) {
    return null;
  }
  const column = header[1].length;
  const left: string[] = [];
  const right: string[] = [];
  for (const line of lines) {
    if (line.length <= column || FOOTER.test(line)) {
      left.push(line.trimEnd());
      right.push("");
      continue;
    }
    const cut = cutPoint(line, column);
    left.push(line.slice(0, cut).trimEnd());
    right.push(line.slice(cut).trimEnd());
  }
  return `${left.join("\n").trim()}\n\n${right.join("\n").trim()}`;
}
