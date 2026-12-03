import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { placeStatementImage, readStatementLayout } from "./image-position";

const Q11 = [
  "Uma equipe de cientistas",
  "foi designada.",
  "",
  "A figura abaixo esboça uma arquitetura.",
  "",
  "É correto apenas o que se afirma em",
].join("\n");

describe("lugar das imagens do enunciado", () => {
  it("imagem recortada à mão (sem marcador) vai para depois do parágrafo escolhido", () => {
    const result = placeStatementImage(Q11, 1, 0, 1)!;
    assert.equal(
      result.statement,
      "Uma equipe de cientistas\nfoi designada.\n\nA figura abaixo esboça uma arquitetura.\n\n(ver imagem anexa)\n\nÉ correto apenas o que se afirma em",
    );
    assert.deepEqual(result.order, [0]);
    assert.deepEqual(readStatementLayout(result.statement, 1)!.anchors, [1]);
  });

  it("mover a 2ª imagem para antes da 1ª troca a ordem das imagens", () => {
    const text = "P0\n\n(ver imagem anexa)\n\nP1\n\n(ver imagem anexa)";
    const result = placeStatementImage(text, 2, 1, -1)!;
    assert.equal(result.statement, "(ver imagem anexa)\n\nP0\n\n(ver imagem anexa)\n\nP1");
    assert.deepEqual(result.order, [1, 0]);
  });

  it("marcador grudado no parágrafo de baixo, como sai da importação", () => {
    const layout = readStatementLayout("TEXTO I\n\n(ver imagem anexa)\n   Disponível em: x", 1)!;
    assert.deepEqual(layout.anchors, [0]);
    assert.equal(layout.paragraphs.length, 2);
  });

  it("guarda a descrição do marcador e tira o lugar com null", () => {
    const text = "P0\n(ver imagem anexa: gráfico)\nP1";
    const result = placeStatementImage(text, 1, 0, null)!;
    assert.equal(result.statement, "P0\n\nP1");
    const back = placeStatementImage("P0\n\n(ver imagem anexa: gráfico)\n\nP1", 1, 0, 1)!;
    assert.equal(back.statement, "P0\n\nP1\n\n(ver imagem anexa: gráfico)");
  });

  it("marcador no meio da frase não é mexido", () => {
    assert.equal(readStatementLayout("veja (ver imagem anexa) acima", 1), null);
    assert.equal(placeStatementImage("veja (ver imagem anexa) acima", 1, 0, -1), null);
  });
});
