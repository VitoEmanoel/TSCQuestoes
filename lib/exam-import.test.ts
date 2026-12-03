import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildImportPreview,
  MISSING_OPTION,
  parseEditedImportQuestions,
  parseExamText,
  recalculateQuestionWarnings,
} from "./exam-import";
import {
  extractOptions,
  findHeaders,
  fixSmallCaps,
  fixSymbolFont,
  parseGabarito,
  sliceQuestionBlocks,
} from "./exam-text";

const PROVA = [
  "EXAME NACIONAL DE DESEMPENHO DOS ESTUDANTES",
  "QUESTÃO DISCURSIVA 1",
  "Leia o texto e responda.",
  "a) Explique o conceito. (valor: 5,0 pontos)",
  "b) Dê um exemplo. (valor: 5,0 pontos)",
  "Área livre",
  "QUESTÃO 01",
  "Qual é a capital do Brasil?",
  "A Rio de Janeiro.",
  "B Brasília.",
  "C São Paulo.",
  "D Salvador.",
  "E Recife.",
  "12",
  "QUESTÃO 9",
  "Assinale a alternativa sobre pilhas.",
  "A LIFO.",
  "B FIFO.",
  "C Aleatória.",
  "D Por prioridade.",
  "E Circular.",
  "QUESTÃO 10",
  "Texto sem alternativas reconhecíveis.",
  "1) primeira",
  "2) segunda",
].join("\n");

const GABARITO = [
  "QUESTÃO 1 B",
  "QUESTÃO 9 ANULADA",
  "QUESTÃO 10 C",
  "QUESTÃO 30 A",
  "QUESTÃO DISCURSIVA 1 Ver padrão",
].join("\n");

const PADRAO = [
  "QUESTÃO DISCURSIVA 1",
  "PADRÃO DE RESPOSTA",
  "a) O conceito é X.",
  "continua a explicação.",
  "b) Exemplo: Y.",
].join("\n");

describe("findHeaders e sliceQuestionBlocks", () => {
  it("reconhece objetiva, discursiva, número com zero e cabeçalho duplo", () => {
    const headers = findHeaders([
      "QUESTÃO 01",
      "QUESTÃO DISCURSIVA 3",
      "QUESTÃO 7 – DISCURSIVA",
      "QUESTÃO 11    QUESTÃO 12",
      "texto qualquer QUESTÃO 5",
    ]);
    assert.deepEqual(
      headers.map((header) => [header.label, header.type]),
      [
        ["1", "OBJECTIVE"],
        ["D3", "DISCURSIVE"],
        ["7", "DISCURSIVE"],
        ["11", "OBJECTIVE"],
        ["12", "OBJECTIVE"],
      ],
    );
  });

  it("corta o questionário de percepção que recomeça a numeração", () => {
    const lines = [];
    for (let number = 1; number <= 20; number += 1) {
      lines.push(`QUESTÃO ${number}`, `texto ${number}`);
    }
    lines.push("QUESTÃO 1", "Qual o grau de dificuldade desta prova?");
    const blocks = sliceQuestionBlocks(lines.join("\n"));
    assert.equal(blocks.size, 20);
    assert.deepEqual(blocks.get("20")?.lines, ["texto 20"]);
  });
});

describe("extractOptions e parseGabarito", () => {
  it("acha A–E mesmo com linha começando por “A ” no enunciado", () => {
    const options = extractOptions([
      "A partir do texto, assinale a correta.",
      "A um",
      "B dois",
      "continuação do B",
      "C três",
      "D quatro",
      "E cinco",
    ]);
    assert.deepEqual(
      options.map((option) => [option.letter, option.lines.join(" ")]),
      [
        ["A", "um"],
        ["B", "dois continuação do B"],
        ["C", "três"],
        ["D", "quatro"],
        ["E", "cinco"],
      ],
    );
  });

  it("lê gabarito em formatos diferentes e anuladas", () => {
    const map = parseGabarito("QUESTÃO 1 B\n2 - C\n3 ANULADA\nQUESTÃO DISCURSIVA 2 texto");
    assert.deepEqual(map.get("1"), { isAnulada: false, correctLetter: "B" });
    assert.deepEqual(map.get("2"), { isAnulada: false, correctLetter: "C" });
    assert.deepEqual(map.get("3"), { isAnulada: true, correctLetter: null });
    assert.deepEqual(map.get("D2"), { isAnulada: false, correctLetter: null });
  });
});

describe("parseExamText", () => {
  const result = parseExamText({ prova: PROVA, gabarito: GABARITO, padrao: PADRAO });
  const byLabel = new Map(result.questions.map((question) => [question.label, question]));

  it("separa as questões na ordem da prova, com tipo e área padrão do ENADE", () => {
    assert.deepEqual(
      result.questions.map((question) => [
        question.label,
        question.order,
        question.type,
        question.area,
      ]),
      [
        ["D1", 1, "DISCURSIVE", "FORMACAO_GERAL"],
        ["1", 2, "OBJECTIVE", "FORMACAO_GERAL"],
        ["9", 3, "OBJECTIVE", "COMPONENTE_ESPECIFICO"],
        ["10", 4, "OBJECTIVE", "COMPONENTE_ESPECIFICO"],
      ],
    );
  });

  it("objetiva: enunciado sem as alternativas, sem ruído e com a correta do gabarito", () => {
    const question = byLabel.get("1")!;
    assert.equal(question.statementMd, "Qual é a capital do Brasil?");
    assert.deepEqual(
      question.options.map((option) => [option.letter, option.textMd, option.isCorrect]),
      [
        ["A", "Rio de Janeiro.", false],
        ["B", "Brasília.", true],
        ["C", "São Paulo.", false],
        ["D", "Salvador.", false],
        ["E", "Recife.", false],
      ],
    );
    assert.deepEqual(question.warnings, []);
  });

  it("anulada no gabarito vira ANULADA sem correta", () => {
    const question = byLabel.get("9")!;
    assert.equal(question.status, "ANULADA");
    assert.ok(question.options.every((option) => !option.isCorrect));
  });

  it("sem alternativas reconhecíveis: marca para revisar e mantém o texto todo", () => {
    const question = byLabel.get("10")!;
    assert.ok(question.options.every((option) => option.textMd === MISSING_OPTION));
    assert.ok(question.statementMd.includes("1) primeira"));
    assert.ok(question.warnings[0].includes("5 alternativas"));
  });

  it("discursiva: valor total e padrão dividido em subitens com a pontuação de cada um", () => {
    const question = byLabel.get("D1")!;
    assert.equal(question.valuePoints, 10);
    assert.deepEqual(question.standards, [
      { subItem: "a", maxScore: 5, criteriaMd: "O conceito é X.\ncontinua a explicação." },
      { subItem: "b", maxScore: 5, criteriaMd: "Exemplo: Y." },
    ]);
  });

  it("avisa questão do gabarito que não existe na prova", () => {
    assert.ok(result.warnings.some((warning) => warning.includes("30")));
  });

  it("discursiva sem padrão colado ganha aviso e item vazio", () => {
    const withoutStandard = parseExamText({ prova: PROVA, gabarito: GABARITO, padrao: "" });
    const question = withoutStandard.questions.find((item) => item.label === "D1")!;
    assert.equal(question.standards.length, 1);
    assert.equal(question.standards[0].criteriaMd, "");
    assert.ok(question.warnings.some((warning) => warning.includes("padrão de resposta")));
  });

  it("texto sem cabeçalhos: nenhuma questão e aviso explicando o formato", () => {
    const empty = parseExamText({ prova: "texto solto", gabarito: "", padrao: "" });
    assert.equal(empty.questions.length, 0);
    assert.ok(empty.warnings[0].includes("QUESTÃO 1"));
  });

  it("aceita quebras de linha do Windows", () => {
    const windows = parseExamText({
      prova: PROVA.replace(/\n/g, "\r\n"),
      gabarito: GABARITO.replace(/\n/g, "\r\n"),
      padrao: PADRAO,
    });
    assert.equal(windows.questions.length, 4);
    assert.equal(windows.questions[1].options[1].isCorrect, true);
  });

  it("permite editar questões e marcar a alternativa correta na prévia", () => {
    const withoutGabarito = parseExamText({ prova: PROVA, gabarito: "", padrao: PADRAO });
    const preview = buildImportPreview(withoutGabarito);
    const q1 = preview.questions.find((q) => q.label === "1")!;
    assert.ok(q1.warnings.some((w) => w.includes("Não está no gabarito")));

    const updatedQ1 = {
      ...q1,
      statementMd: "Qual é a capital federal do Brasil?",
      options: q1.options.map((opt) => ({
        ...opt,
        isCorrect: opt.letter === "B",
      })),
    };
    updatedQ1.warnings = recalculateQuestionWarnings(updatedQ1);
    assert.deepEqual(updatedQ1.warnings, []);

    const parsed = parseEditedImportQuestions(
      JSON.stringify(preview.questions.map((q) => (q.label === "1" ? updatedQ1 : q))),
    );
    assert.ok(Array.isArray(parsed));
    const savedQ1 = parsed.find((q) => q.label === "1")!;
    assert.equal(savedQ1.statementMd, "Qual é a capital federal do Brasil?");
    assert.equal(savedQ1.options.find((opt) => opt.isCorrect)?.letter, "B");
  });
});

// Formato do ENADE de 2025 em diante: 4 alternativas, discursiva sem número, Formação Geral de 1 a 15,
// gabarito em tabela e microtexto de segurança nas páginas.
const PROVA_2025 = [
  "Partes                      Tipo        Número das questões",
  "Formação Geral              Objetivas   01 a 15",
  "ENADE2025ENADE2025ENADE2025ENADE2025ENADE2025EN",
  "QUESTÃO 01",
  "A partir do texto, assinale a opção correta.",
  "A\t  Primeira opção.",
  "B\t  Segunda opção,",
  "   que continua.",
  "C\t  Terceira opção.",
  "D\t  Quarta opção. NADE2025ENADE2025ENADE2",
  "ENADE2025ENADE2025ENADE2025ENADE2025ENADE2025EN",
  "2                                   FORMAÇÃO GERAL",
  "R33012025 - 33_Logistica.indb 2  08/10/2025 17:29:08",
  "*R330120252*",
  "QUESTÃO DISCURSIVA",
  "Descreva a solução. (valor: 10,0 pontos)",
  "QUESTÃO 16",
  "E então, assinale a opção correta.",
  "A um",
  "B dois",
  "C três",
  "D quatro",
  "E o texto do D continuava nesta linha.",
  "16                                  LOGÍSTICA",
  "QUESTÃO 17",
  "Escolha.",
  "  A primeira",
  "  B segunda",
  "  C terceira",
  "  D quarta",
  "LOGÍSTICA                           17",
  "QUESTÃO 18",
  "Outra.",
  "A a",
  "B b",
  "C c",
  "D d",
  "18                                  LOGÍSTICA",
].join("\n");

const GABARITO_2025 = [
  "Gabarito Definitivo",
  "1 2 3 4 5",
  "C A D B C",
  "16 17 18 19 20",
  "B  B  ANULADO D A",
].join("\n");

describe("parseExamText com o recuo do pdftotext do servidor", () => {
  it("acha as mesmas questões e alternativas com a margem da página em espaços", () => {
    // as linhas da gráfica (linha de corte e código de barras) vêm sem recuo
    const indented = PROVA_2025.split("\n")
      .flatMap((line) =>
        line.startsWith("QUESTÃO")
          ? ["SIMULACAO_39071.indb 2", "*R3907120263*", `      ${line}`]
          : [line ? `      ${line}` : line],
      )
      .join("\n");
    const plain = parseExamText({ prova: PROVA_2025, gabarito: GABARITO_2025, padrao: "" });
    const result = parseExamText({ prova: indented, gabarito: GABARITO_2025, padrao: "" });
    assert.deepEqual(result.questions, plain.questions);
  });
});

describe("parseExamText no formato de 2025 em diante", () => {
  const result = parseExamText({ prova: PROVA_2025, gabarito: GABARITO_2025, padrao: "" });
  const byLabel = new Map(result.questions.map((question) => [question.label, question]));

  it("acha a discursiva sem número e usa a capa para a Formação Geral (1 a 15)", () => {
    assert.deepEqual(
      result.questions.map((question) => [question.label, question.type, question.area]),
      [
        ["1", "OBJECTIVE", "FORMACAO_GERAL"],
        ["D1", "DISCURSIVE", "COMPONENTE_ESPECIFICO"],
        ["16", "OBJECTIVE", "COMPONENTE_ESPECIFICO"],
        ["17", "OBJECTIVE", "COMPONENTE_ESPECIFICO"],
        ["18", "OBJECTIVE", "COMPONENTE_ESPECIFICO"],
      ],
    );
    assert.equal(byLabel.get("D1")!.valuePoints, 10);
  });

  it("lê 4 alternativas (A a D), com tabulação, sem microtexto, rodapé nem código de barras", () => {
    const question = byLabel.get("1")!;
    assert.equal(question.statementMd, "A partir do texto, assinale a opção correta.");
    assert.deepEqual(
      question.options.map((option) => [option.letter, option.textMd, option.isCorrect]),
      [
        ["A", "Primeira opção.", false],
        ["B", "Segunda opção, que continua.", false],
        ["C", "Terceira opção.", true],
        ["D", "Quarta opção.", false],
      ],
    );
    assert.deepEqual(question.warnings, []);
  });

  it("numa prova de 4 alternativas, linha que começa com “E ” continua a D", () => {
    const question = byLabel.get("16")!;
    assert.equal(question.options.length, 4);
    assert.equal(question.options[3].textMd, "quatro E o texto do D continuava nesta linha.");
  });

  it("aceita alternativas recuadas (coluna de página em duas colunas)", () => {
    const question = byLabel.get("17")!;
    assert.deepEqual(
      question.options.map((option) => option.textMd),
      ["primeira", "segunda", "terceira", "quarta"],
    );
  });

  it("lê o gabarito em tabela, com ANULADO", () => {
    assert.equal(byLabel.get("16")!.options.find((option) => option.isCorrect)?.letter, "B");
    assert.equal(byLabel.get("17")!.options.find((option) => option.isCorrect)?.letter, "B");
    assert.equal(byLabel.get("18")!.status, "ANULADA");
    assert.ok(byLabel.get("18")!.options.every((option) => !option.isCorrect));
  });

  it("a prévia editada mantém as 4 alternativas", () => {
    const parsed = parseEditedImportQuestions(JSON.stringify(result.questions));
    assert.ok(Array.isArray(parsed));
    assert.deepEqual(
      parsed.find((question) => question.label === "1")!.options.map((option) => option.letter),
      ["A", "B", "C", "D"],
    );
  });

  it("padrão de resposta sem cabeçalho vai para a única discursiva", () => {
    const withStandard = parseExamText({
      prova: PROVA_2025,
      gabarito: GABARITO_2025,
      padrao: "PADRÃO DE RESPOSTA\nO estudante deve propor X.",
    });
    const question = withStandard.questions.find((item) => item.label === "D1")!;
    assert.equal(question.standards[0].criteriaMd, "O estudante deve propor X.");
  });
});

describe("parseGabarito em tabela", () => {
  it("lê números e letras em linhas alternadas", () => {
    const map = parseGabarito("Gabarito Definitivo\n\n1 2 3\n\nC ANULADA E\n");
    assert.deepEqual(map.get("1"), { isAnulada: false, correctLetter: "C" });
    assert.deepEqual(map.get("2"), { isAnulada: true, correctLetter: null });
    assert.deepEqual(map.get("3"), { isAnulada: false, correctLetter: "E" });
  });
});

describe("cabeçalho em versalete (provas até 2021)", () => {
  it("lê QuEStãO 01 e QuEStãO diSCuRSiVa 01 como o pdftotext devolve", () => {
    const headers = findHeaders([
      "QuEStãO diSCuRSiVa 01",
      "texto",
      "QuEStãO 01",
      "Uma questão sobre a Questão 3 do texto anterior.",
      "QUeSTÃo 06                                    QUeSTÃo 07",
      "QUESTÃO 09",
    ]);
    assert.deepEqual(
      headers.map((header) => header.label),
      ["D1", "1", "6", "7", "9"],
    );
  });
});

describe("símbolos da fonte Symbol", () => {
  it("troca os conectivos lógicos soltos e deixa as palavras em paz", () => {
    assert.equal(fixSymbolFont("1.a ® Ø b"), "1.a → ¬ b");
    assert.equal(fixSymbolFont("b Ù a Øb Úb a ®Ø b"), "b ∧ a ¬b ∨b a →¬ b");
    assert.equal(fixSymbolFont("ÚLTIMO, AÇÃO, ÍNDICE, Windows®"), "ÚLTIMO, AÇÃO, ÍNDICE, Windows®");
  });
});

describe("versalete com letras misturadas", () => {
  it("põe em maiúsculas os títulos e deixa nomes de verdade", () => {
    assert.equal(fixSmallCaps("tEXtO i\nfoo\ntEXtO ii"), "TEXTO I\nfoo\nTEXTO II");
    assert.equal(fixSmallCaps("pORQuE"), "PORQUE");
    assert.equal(fixSmallCaps("o CArTÃo-reSPoSTA"), "o CARTÃO-RESPOSTA");
    assert.equal(fixSmallCaps("Capítulo i"), "Capítulo I");
    const keep = "WhatsApp SaaS IaaS McGraw buildHeap getHTTPResponse XMLHttpRequest mRNA IPv4";
    assert.equal(fixSmallCaps(keep), keep);
  });
});
