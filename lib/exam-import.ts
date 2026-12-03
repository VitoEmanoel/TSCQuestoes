import {
  cleanBlock,
  DISCURSIVE_HEADER_BARE,
  extractOptions,
  extractValores,
  findOptionStartIndices,
  fixSmallCaps,
  fixSymbolFont,
  parseGabarito,
  sliceQuestionBlocks,
} from "@/lib/exam-text";
import {
  isValidOptionLetters,
  lettersFor,
  OPTION_LETTERS,
  optionRangeLabel,
} from "@/lib/option-letters";

export const IMPORT_LIMITS = {
  prova: 300_000,
  gabarito: 30_000,
  padrao: 200_000,
  questions: 80,
} as const;

export const MISSING_OPTION = "(alternativa não encontrada no texto — revisar)";

// Até 2023: discursivas 1 e 2 e objetivas 1 a 8. Desde 2025: objetivas 1 a 15 (a discursiva é específica).
const FORMACAO_GERAL = new Set(["D1", "D2", "1", "2", "3", "4", "5", "6", "7", "8"]);
const FORMACAO_GERAL_DESDE_2025 = new Set(Array.from({ length: 15 }, (_, i) => String(i + 1)));
const FORMACAO_GERAL_NA_CAPA = /Forma[çc][ãa]o\s+Geral\s+Objetivas\s+(\d{1,2})\s*a\s*(\d{1,2})/i;

/**
 * Quais questões são de Formação Geral: pela tabela da capa ("Formação Geral  Objetivas  01 a 15"),
 * senão pelo formato (discursiva sem número = formato novo), senão a regra antiga.
 */
export function formacaoGeralLabels(prova: string): Set<string> {
  const cover = prova.match(FORMACAO_GERAL_NA_CAPA);
  if (cover) {
    const [from, to] = [Number(cover[1]), Number(cover[2])];
    if (from >= 1 && to >= from && to <= 40) {
      return new Set(Array.from({ length: to - from + 1 }, (_, i) => String(from + i)));
    }
  }
  const newFormat = prova.split("\n").some((line) => DISCURSIVE_HEADER_BARE.test(line.trim()));
  return newFormat ? FORMACAO_GERAL_DESDE_2025 : FORMACAO_GERAL;
}

function missingOptionsWarning(count: number): string {
  return `Não encontrei as ${count} alternativas (${optionRangeLabel(count)}) — completar no editor.`;
}

const MISSING_OPTIONS_MARK = "alternativas (A a";

export type ImportedStandard = {
  subItem: string | null;
  maxScore: number | null;
  criteriaMd: string;
};

export type ImportedQuestion = {
  label: string;
  order: number;
  type: "OBJECTIVE" | "DISCURSIVE";
  area: "FORMACAO_GERAL" | "COMPONENTE_ESPECIFICO";
  status: "VALID" | "ANULADA";
  statementMd: string;
  valuePoints: number | null;
  options: { letter: string; textMd: string; isCorrect: boolean }[];
  standards: ImportedStandard[];
  warnings: string[];
};

export type ImportResult = { questions: ImportedQuestion[]; warnings: string[] };

export type ImportPreviewRow = {
  label: string;
  type: "OBJECTIVE" | "DISCURSIVE";
  anulada: boolean;
  correct: string | null;
  optionsOk: boolean;
  standards: number;
  excerpt: string;
  warnings: string[];
};

export type ImportPreview = {
  total: number;
  objectives: number;
  discursives: number;
  anuladas: number;
  withWarnings: number;
  warnings: string[];
  rows: ImportPreviewRow[];
  questions: ImportedQuestion[];
};

export function recalculateQuestionWarnings(question: ImportedQuestion): string[] {
  const warnings: string[] = [];
  if (question.statementMd.trim().length === 0) {
    warnings.push("Enunciado vazio.");
  }
  if (question.type === "OBJECTIVE") {
    const hasMissingOption =
      !isValidOptionLetters(question.options.map((opt) => opt.letter)) ||
      question.options.some(
        (opt) => opt.textMd.trim().length === 0 || opt.textMd.trim() === MISSING_OPTION,
      );
    if (hasMissingOption) {
      warnings.push(missingOptionsWarning(question.options.length === 4 ? 4 : 5));
    }
    const hasCorrect = question.options.some((opt) => opt.isCorrect);
    if (question.status === "VALID" && !hasCorrect) {
      warnings.push("Não está no gabarito colado — marcar a correta no editor.");
    }
  } else {
    const hasCriteria = question.standards.some((std) => std.criteriaMd.trim().length > 0);
    if (!hasCriteria) {
      warnings.push("Sem padrão de resposta no texto colado — preencher no editor.");
    }
  }
  return warnings;
}

export function buildImportPreview(result: ImportResult): ImportPreview {
  const questions = result.questions.map((question) => ({
    ...question,
    warnings: question.warnings,
  }));
  const rows: ImportPreviewRow[] = questions.map((question) => ({
    label: question.label,
    type: question.type,
    anulada: question.status === "ANULADA",
    correct:
      question.status === "ANULADA"
        ? null
        : (question.options.find((option) => option.isCorrect)?.letter ?? null),
    optionsOk:
      question.type === "OBJECTIVE"
        ? !question.warnings.some((w) => w.includes(MISSING_OPTIONS_MARK))
        : true,
    standards: question.standards.length,
    excerpt: question.statementMd.replace(/\s+/g, " ").slice(0, 140),
    warnings: question.warnings,
  }));
  return {
    total: rows.length,
    objectives: rows.filter((row) => row.type === "OBJECTIVE").length,
    discursives: rows.filter((row) => row.type === "DISCURSIVE").length,
    anuladas: rows.filter((row) => row.anulada).length,
    withWarnings: rows.filter((row) => row.warnings.length > 0).length,
    warnings: result.warnings,
    rows,
    questions,
  };
}

export function parseEditedImportQuestions(rawJson: string): ImportedQuestion[] | string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return "Dados da prévia editável inválidos.";
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return "Nenhuma questão na prévia.";
  }
  if (parsed.length > IMPORT_LIMITS.questions) {
    return `Foram enviadas mais de ${IMPORT_LIMITS.questions} questões.`;
  }

  const seenLabels = new Set<string>();
  const questions: ImportedQuestion[] = [];

  for (let index = 0; index < parsed.length; index += 1) {
    const item = parsed[index];
    if (typeof item !== "object" || item === null) {
      return `Questão ${index + 1} inválida na prévia.`;
    }
    const record = item as Record<string, unknown>;
    const label = typeof record.label === "string" ? record.label.trim() : "";
    if (!label || label.length > 20 || !/^[A-Za-z0-9_-]+$/.test(label)) {
      return `Rótulo inválido na questão ${index + 1}.`;
    }
    if (seenLabels.has(label)) {
      return `Há duas questões com o número “${label}” na prévia.`;
    }
    seenLabels.add(label);

    const type = record.type === "OBJECTIVE" || record.type === "DISCURSIVE" ? record.type : null;
    if (!type) {
      return `Tipo inválido na questão ${label}.`;
    }
    const area =
      record.area === "FORMACAO_GERAL" || record.area === "COMPONENTE_ESPECIFICO"
        ? record.area
        : FORMACAO_GERAL.has(label)
          ? "FORMACAO_GERAL"
          : "COMPONENTE_ESPECIFICO";
    const status = record.status === "ANULADA" ? "ANULADA" : "VALID";
    const statementMd =
      typeof record.statementMd === "string"
        ? record.statementMd.replace(/\r\n?/g, "\n").trim()
        : "";
    if (statementMd.length > 25_000) {
      return `Enunciado da questão ${label} excede o limite de caracteres.`;
    }

    let valuePoints: number | null = null;
    if (type === "DISCURSIVE" && record.valuePoints !== null && record.valuePoints !== undefined) {
      const num = Number(record.valuePoints);
      if (!Number.isFinite(num) || num < 0 || num > 100) {
        return `Pontuação inválida na questão ${label}.`;
      }
      valuePoints = Math.round(num * 100) / 100;
    }

    if (type === "OBJECTIVE") {
      const rawOptions = Array.isArray(record.options) ? record.options : [];
      const optionByLetter = new Map<string, { textMd: string; isCorrect: boolean }>();
      for (const opt of rawOptions) {
        if (typeof opt === "object" && opt !== null) {
          const optRec = opt as Record<string, unknown>;
          const letter = typeof optRec.letter === "string" ? optRec.letter.trim() : "";
          if ((OPTION_LETTERS as readonly string[]).includes(letter)) {
            const textMd =
              typeof optRec.textMd === "string" ? optRec.textMd.replace(/\r\n?/g, "\n").trim() : "";
            if (textMd.length > 4_000) {
              return `Alternativa ${letter} da questão ${label} é longa demais.`;
            }
            optionByLetter.set(letter, {
              textMd: textMd || MISSING_OPTION,
              isCorrect: Boolean(optRec.isCorrect),
            });
          }
        }
      }
      let foundCorrect = false;
      // a questão mantém 4 alternativas (A a D) ou 5 (A a E), conforme veio da prova
      const count = optionByLetter.has("E") ? 5 : 4;
      const options = lettersFor(count).map((letter) => {
        const entry = optionByLetter.get(letter);
        const isCorrect = status !== "ANULADA" && !foundCorrect && Boolean(entry?.isCorrect);
        if (isCorrect) {
          foundCorrect = true;
        }
        return {
          letter,
          textMd: entry?.textMd || MISSING_OPTION,
          isCorrect,
        };
      });
      const built: ImportedQuestion = {
        label,
        order: index + 1,
        type: "OBJECTIVE",
        area,
        status,
        statementMd,
        valuePoints: null,
        options,
        standards: [],
        warnings: [],
      };
      built.warnings = recalculateQuestionWarnings(built);
      questions.push(built);
    } else {
      const rawStandards = Array.isArray(record.standards) ? record.standards : [];
      const standards: ImportedStandard[] = [];
      for (const std of rawStandards.slice(0, 10)) {
        if (typeof std === "object" && std !== null) {
          const stdRec = std as Record<string, unknown>;
          const subRaw =
            typeof stdRec.subItem === "string" ? stdRec.subItem.trim().toLowerCase() : "";
          const subItem = /^[a-z]$/.test(subRaw) ? subRaw : null;
          let maxScore: number | null = null;
          if (stdRec.maxScore !== null && stdRec.maxScore !== undefined && stdRec.maxScore !== "") {
            const scoreNum = Number(stdRec.maxScore);
            if (Number.isFinite(scoreNum) && scoreNum >= 0 && scoreNum <= 100) {
              maxScore = Math.round(scoreNum * 100) / 100;
            }
          }
          const criteriaMd =
            typeof stdRec.criteriaMd === "string"
              ? stdRec.criteriaMd.replace(/\r\n?/g, "\n").trim()
              : "";
          if (criteriaMd.length > 15_000) {
            return `Padrão de resposta da questão ${label} excede o limite de caracteres.`;
          }
          standards.push({ subItem, maxScore, criteriaMd });
        }
      }
      if (standards.length === 0) {
        standards.push({ subItem: null, maxScore: valuePoints, criteriaMd: "" });
      }
      const built: ImportedQuestion = {
        label,
        order: index + 1,
        type: "DISCURSIVE",
        area,
        status,
        statementMd,
        valuePoints,
        options: [],
        standards,
        warnings: [],
      };
      built.warnings = recalculateQuestionWarnings(built);
      questions.push(built);
    }
  }

  return questions;
}

function normalize(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

function answerBlocks(padrao: string): Map<string, string[]> {
  const lines = normalize(padrao).split("\n");
  const starts: { label: string; index: number }[] = [];
  let bareDiscursives = 0;
  lines.forEach((raw, index) => {
    const line = raw.trim();
    const discursive = line.match(/^QUESTÃO DISCURSIVA (\d+)/i);
    const numbered = line.match(/^QUESTÃO (\d+)\b/i);
    if (discursive) {
      starts.push({ label: `D${Number(discursive[1])}`, index });
    } else if (/^QUESTÃO DISCURSIVA\s*$/i.test(line)) {
      bareDiscursives += 1;
      starts.push({ label: `D${bareDiscursives}`, index });
    } else if (numbered) {
      starts.push({ label: String(Number(numbered[1])), index });
    }
  });
  const blocks = new Map<string, string[]>();
  starts.forEach((start, position) => {
    const end = starts[position + 1]?.index ?? lines.length;
    blocks.set(start.label, lines.slice(start.index + 1, end));
  });
  return blocks;
}

function criteriaLines(block: string[]): string[] {
  const marker = block.findIndex((line) => /^PADRÃO DE RESPOSTA\b/i.test(line.trim()));
  return marker === -1 ? block : block.slice(marker + 1);
}

function splitSubItems(lines: string[]): Map<string, string[]> | null {
  const first = lines.find((line) => line.trim().length > 0);
  if (!first || !/^[a-z]\)\s*/.test(first.trim())) {
    return null;
  }
  const items = new Map<string, string[]>();
  let current: string | null = null;
  for (const line of lines) {
    const match = line.trim().match(/^([a-z])\)\s*(.*)$/);
    if (match && !items.has(match[1])) {
      current = match[1];
      items.set(current, [match[2]]);
    } else if (current) {
      items.get(current)!.push(line);
    }
  }
  return items;
}

function buildStandards(
  block: string[] | undefined,
  valores: number[],
  warnings: string[],
): ImportedStandard[] {
  if (!block) {
    warnings.push("Sem padrão de resposta no texto colado — preencher no editor.");
    return [{ subItem: null, maxScore: sum(valores), criteriaMd: "" }];
  }
  const lines = criteriaLines(block);
  const items = splitSubItems(lines);
  if (!items) {
    return [{ subItem: null, maxScore: sum(valores), criteriaMd: cleanBlock(lines) }];
  }
  const entries = [...items];
  if (entries.length !== valores.length) {
    warnings.push(
      `Padrão com ${entries.length} subitens, mas o enunciado tem ${valores.length} valores em pontos — conferir as pontuações.`,
    );
  }
  return entries.map(([subItem, itemLines], index) => ({
    subItem,
    maxScore: entries.length === valores.length ? valores[index] : null,
    criteriaMd: cleanBlock(itemLines),
  }));
}

function sum(values: number[]): number | null {
  return values.length > 0 ? Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100 : null;
}

export function parseExamText(raw: {
  prova: string;
  gabarito: string;
  padrao: string;
}): ImportResult {
  const input = {
    ...raw,
    prova: fixSmallCaps(fixSymbolFont(raw.prova)),
    padrao: fixSmallCaps(fixSymbolFont(raw.padrao)),
  };
  const warnings: string[] = [];
  const blocks = [...sliceQuestionBlocks(normalize(input.prova))];
  const gabarito = parseGabarito(normalize(input.gabarito));
  const padrao = answerBlocks(input.padrao);
  if (blocks.length === 0) {
    warnings.push(
      "Nenhuma questão encontrada. O texto precisa ter cabeçalhos como “QUESTÃO 1” e “QUESTÃO DISCURSIVA 1”.",
    );
    return { questions: [], warnings };
  }
  if (blocks.length > IMPORT_LIMITS.questions) {
    warnings.push(`Foram encontradas mais de ${IMPORT_LIMITS.questions} questões.`);
    return { questions: [], warnings };
  }

  const formacaoGeral = formacaoGeralLabels(normalize(input.prova));
  const discursiveLabels = blocks.filter(([, block]) => block.type === "DISCURSIVE");
  if (padrao.size === 0 && input.padrao.trim() !== "" && discursiveLabels.length === 1) {
    // padrão sem cabeçalho "QUESTÃO DISCURSIVA": vale para a única discursiva da prova
    padrao.set(discursiveLabels[0][0], normalize(input.padrao).split("\n"));
  }

  // Quantas alternativas a prova tem: 5 (até 2023) ou 4 (desde 2025). Decide pela prova inteira,
  // para uma linha que começa com "E " no meio do texto não virar alternativa numa prova de 4.
  const objectiveLines = blocks
    .filter(([, block]) => block.type === "OBJECTIVE")
    .map(([, block]) => cleanBlock(block.lines).split("\n"));
  const withFive = objectiveLines.filter((lines) => findOptionStartIndices(lines, 5)).length;
  const withFour = objectiveLines.filter((lines) => findOptionStartIndices(lines, 4)).length;
  const optionCount = withFour > 0 && withFive < withFour / 2 ? 4 : 5;
  const letters = lettersFor(optionCount);

  const questions = blocks.map(([label, block], index): ImportedQuestion => {
    const itemWarnings: string[] = [];
    const cleaned = cleanBlock(block.lines);
    const area = formacaoGeral.has(label) ? "FORMACAO_GERAL" : "COMPONENTE_ESPECIFICO";
    if (block.type === "DISCURSIVE") {
      const valores = extractValores(cleaned);
      if (cleaned.length === 0) {
        itemWarnings.push("Enunciado vazio.");
      }
      return {
        label,
        order: index + 1,
        type: "DISCURSIVE",
        area,
        status: "VALID",
        statementMd: cleaned,
        valuePoints: sum(valores),
        options: [],
        standards: buildStandards(padrao.get(label), valores, itemWarnings),
        warnings: itemWarnings,
      };
    }
    const lines = cleaned.split("\n");
    const parsed = extractOptions(lines, optionCount);
    const starts = findOptionStartIndices(lines, optionCount);
    const entry = gabarito.get(label);
    if (!entry) {
      itemWarnings.push("Não está no gabarito colado — marcar a correta no editor.");
    }
    const isAnulada = entry?.isAnulada ?? false;
    const correct = entry?.correctLetter ?? null;
    const found = parsed.length === optionCount;
    if (!found) {
      itemWarnings.push(missingOptionsWarning(optionCount));
    }
    if (correct && !(letters as string[]).includes(correct)) {
      itemWarnings.push(
        `O gabarito marca a letra ${correct}, mas a prova só tem ${optionRangeLabel(optionCount)}.`,
      );
    }
    const statementMd = (found && starts ? lines.slice(0, starts.A) : lines).join("\n").trim();
    if (statementMd.length === 0) {
      itemWarnings.push("Enunciado vazio.");
    }
    return {
      label,
      order: index + 1,
      type: "OBJECTIVE",
      area,
      status: isAnulada ? "ANULADA" : "VALID",
      statementMd,
      valuePoints: null,
      options: letters.map((letter) => {
        const option = found ? parsed.find((item) => item.letter === letter) : undefined;
        const textMd = option ? option.lines.join(" ").replace(/\s+/g, " ").trim() : "";
        return {
          letter,
          textMd: textMd || MISSING_OPTION,
          isCorrect: !isAnulada && letter === correct,
        };
      }),
      standards: [],
      warnings: itemWarnings,
    };
  });

  const labels = new Set(questions.map((question) => question.label));
  const orphan = [...gabarito.keys()].filter((label) => !labels.has(label));
  if (orphan.length > 0) {
    warnings.push(
      `O gabarito cita questões que não achei na prova: ${orphan.slice(0, 10).join(", ")}${orphan.length > 10 ? "…" : ""}.`,
    );
  }
  return { questions, warnings };
}
