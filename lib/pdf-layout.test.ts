import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assignFigures,
  cleanFigureBoxes,
  findQuestionHeaders,
  IMAGE_MARKER,
  insertMarkers,
  questionRegions,
  type TextPiece,
} from "./pdf-layout";

const A4 = { width: 595, height: 842 };

function text(page: number, x: number, y: number, str: string): TextPiece {
  return { page, x, y, width: str.length * 5, height: 10, str };
}

describe("findQuestionHeaders", () => {
  it("acha as questões na ordem, com a discursiva sem número e corta no questionário", () => {
    const pieces = [
      text(1, 60, 120, "QUESTÃO 01"),
      text(1, 60, 500, "QUESTÃO 02"),
      text(2, 60, 120, "QUESTÃO DISCURSIVA"),
      text(3, 60, 120, "QUESTÃO 16"),
      text(4, 60, 120, "QUESTÃO 01"), // questionário de percepção
    ];
    const headers = findQuestionHeaders(pieces, [A4, A4, A4, A4]);
    assert.deepEqual(
      headers.map((header) => header.label),
      ["1", "2", "D1", "16"],
    );
  });

  it("junta “QUESTÃO” e o número quando vêm em pedaços separados", () => {
    const pieces = [text(1, 60, 120, "QUESTÃO"), text(1, 110, 120, "07")];
    assert.deepEqual(
      findQuestionHeaders(pieces, [A4]).map((header) => header.label),
      ["7"],
    );
  });
});

describe("figuras de cada questão", () => {
  const pieces = [
    text(1, 60, 120, "QUESTÃO 01"),
    text(1, 60, 140, "Observe a figura a seguir."),
    text(1, 60, 360, "Com base na figura, assinale a opção correta."),
    text(1, 60, 400, "A"),
    text(1, 60, 480, "B"),
    text(1, 60, 560, "C	Texto da alternativa C."),
    text(1, 60, 640, "D	Texto da alternativa D."),
    text(1, 60, 700, "QUESTÃO 02"),
  ];
  const pages = [A4];
  const regions = questionRegions(findQuestionHeaders(pieces, pages), pages);

  it("separa a figura do enunciado das figuras das alternativas", () => {
    const boxes = cleanFigureBoxes(
      [
        { page: 1, x0: 80, y0: 160, x1: 400, y1: 340 }, // no enunciado
        { page: 1, x0: 80, y0: 392, x1: 300, y1: 465 }, // alternativa A
        { page: 1, x0: 80, y0: 472, x1: 300, y1: 545 }, // alternativa B
        { page: 1, x0: 40, y0: 30, x1: 160, y1: 60 }, // logotipo no cabeçalho
      ],
      pages,
    );
    const figures = assignFigures(regions, boxes, pieces).get("1") ?? [];
    assert.deepEqual(
      figures.map((figure) => figure.option),
      [null, "A", "B"],
    );
    assert.match(figures[0].textBelow ?? "", /^Com base na figura/);
    assert.equal(assignFigures(regions, boxes, pieces).get("2")?.length, 0);
  });
});

describe("insertMarkers", () => {
  it("põe o marcador antes da linha que vinha logo abaixo da figura", () => {
    const statement = "Observe a figura a seguir.\nCom base na figura, assinale a opção correta.";
    assert.equal(
      insertMarkers(statement, ["Com base na figura, assinale a opção correta."]),
      `Observe a figura a seguir.\n${IMAGE_MARKER}\nCom base na figura, assinale a opção correta.`,
    );
  });

  it("mantém a ordem das figuras e manda para o fim a que não acha a linha", () => {
    const statement = "Texto 1 do enunciado aqui.\nTexto 2 do enunciado aqui.";
    const result = insertMarkers(statement, [
      "Texto 2 do enunciado aqui.",
      "linha que não existe no texto",
      null,
    ]).split("\n");
    assert.deepEqual(result, [
      "Texto 1 do enunciado aqui.",
      IMAGE_MARKER,
      "Texto 2 do enunciado aqui.",
      IMAGE_MARKER,
      IMAGE_MARKER,
    ]);
  });
});
