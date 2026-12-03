import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitTwoColumnText } from "./pdf-columns";
import { cleanBlock, removePageFurniture } from "./exam-text";

describe("duas questões lado a lado, separadas pelo texto", () => {
  it("põe a coluna da esquerda antes da direita e deixa o rodapé inteiro", () => {
    const page = [
      "QUESTÃO 20                                QUESTÃO 21",
      "",
      "Suponha que um provedor de serviços       Contêineres e VMs são maneiras",
      "de nomes.                                 diferentes de usar recursos.",
      "A Verificar a porta 53.                   A I, apenas.",
      "28           TECNOLOGIA EM REDES DE COMPUTADORES",
    ].join("\n");
    const split = splitTwoColumnText(page)!;
    const [left, right] = split.split(/\n\n(?=QUESTÃO 21)/);
    assert.match(
      left,
      /^QUESTÃO 20\n\nSuponha que um provedor de serviços\nde nomes\.\nA Verificar a porta 53\.\n28 {11}TECNOLOGIA/,
    );
    assert.match(
      right,
      /^QUESTÃO 21\n\nContêineres e VMs são maneiras\ndiferentes de usar recursos\.\nA I, apenas\.$/,
    );
  });

  it("página de uma questão só fica como está", () => {
    assert.equal(splitTwoColumnText("QUESTÃO 24\nTexto."), null);
  });
});

describe("rodapé partido pelo recorte das colunas", () => {
  it("apaga o pedaço do nome do curso que sobrou sem o número da página", () => {
    const lines = [
      "26     TECNOLOGIA EM REDES DE COMPUTADORES",
      "TECNOLOGIA EM REDES DE COMPUTADORES     27",
      "28     TECNOLOGIA EM REDES DE COMPUTADORES",
      "E As asserções I e II são proposições falsas.",
      "TECNOLOGIA EM REDE",
      "Uma rede TCP/IP usa a porta 80.",
      "HTTP E HTTPS",
    ];
    assert.deepEqual(removePageFurniture(lines), [
      "",
      "",
      "",
      "E As asserções I e II são proposições falsas.",
      "",
      "Uma rede TCP/IP usa a porta 80.",
      "HTTP E HTTPS",
    ]);
  });
});

describe("texto impresso por baixo do rodapé", () => {
  it('tira "MATÉRIA" sozinho na linha', () => {
    assert.equal(
      cleanBlock(["Texto da questão.", "                MATÉRIA", "Fim."]),
      "Texto da questão.\nFim.",
    );
  });
});
