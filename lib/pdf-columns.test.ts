import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitTwoColumnText } from "./pdf-columns";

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
