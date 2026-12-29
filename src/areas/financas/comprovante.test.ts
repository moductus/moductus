import { formatarCentavos, type Conta, type TrechoComprovante } from "@moductus/contrato";
import { describe, expect, it } from "vitest";
import {
  camposNoTexto,
  centavosDoFormulario,
  contaDoMeio,
  diaComSemana,
  formularioDoLido,
  linhasLidas,
  nomeDoArquivo,
  pedidoDoFormulario,
  trechoDoCampo,
  type Formulario,
} from "./comprovante.ts";

const TEXTO = "Pix enviado\n20/11/2026 às 18:42\nValor\nR$ 86,40";
const em = (campo: TrechoComprovante["campo"], pedaco: string, de = 0): TrechoComprovante => {
  const inicio = TEXTO.indexOf(pedaco, de);
  return { campo, inicio, fim: inicio + pedaco.length };
};

const conta = (id: string, tipo: Conta["tipo"], ativa = true) => ({ id, tipo, ativa }) as Conta;

describe("linhasLidas", () => {
  it("corta cada linha nos trechos e põe o número onde o trecho começa", () => {
    const linhas = linhasLidas(TEXTO, [em("meio", "Pix"), em("data", "20/11/2026"), em("hora", "18:42")]);
    expect(linhas.map((l) => l.numeros)).toEqual([[4], [2], [], []]);
    expect(linhas[1]!.pedacos).toEqual([
      { texto: "20/11/2026", campos: ["data"] },
      { texto: " às ", campos: [] },
      { texto: "18:42", campos: ["hora"] },
    ]);
    expect(linhas[0]!.pedacos).toEqual([
      { texto: "Pix", campos: ["meio"] },
      { texto: " enviado", campos: [] },
    ]);
  });

  it("o trecho que atravessa a quebra de linha marca as duas e numera só a primeira", () => {
    const linhas = linhasLidas(TEXTO, [em("valorCentavos", "Valor\nR$ 86,40")]);
    expect(linhas.map((l) => l.numeros)).toEqual([[], [], [1], []]);
    expect(linhas[2]!.pedacos).toEqual([{ texto: "Valor", campos: ["valorCentavos"] }]);
    expect(linhas[3]!.pedacos).toEqual([{ texto: "R$ 86,40", campos: ["valorCentavos"] }]);
  });

  it("linha vazia continua uma linha", () => {
    expect(linhasLidas("a\n\nb", [])).toEqual([
      { texto: "a", pedacos: [{ texto: "a", campos: [] }], numeros: [] },
      { texto: "", pedacos: [{ texto: "", campos: [] }], numeros: [] },
      { texto: "b", pedacos: [{ texto: "b", campos: [] }], numeros: [] },
    ]);
  });
});

describe("trechoDoCampo", () => {
  it("a data leva a hora da mesma linha, com o que há entre elas", () => {
    expect(trechoDoCampo(TEXTO, [em("hora", "18:42"), em("data", "20/11/2026")], "data")).toBe(
      "20/11/2026 às 18:42",
    );
  });

  it("trechos em linhas diferentes viram um texto numa linha só", () => {
    expect(trechoDoCampo(TEXTO, [em("data", "20/11/2026"), em("hora", "Valor")], "data")).toBe(
      "20/11/2026 Valor",
    );
    expect(trechoDoCampo(TEXTO, [em("valorCentavos", "Valor\nR$ 86,40")], "valorCentavos")).toBe(
      "Valor R$ 86,40",
    );
  });

  it("campo sem trecho é nulo; a hora não entra em outro campo", () => {
    expect(trechoDoCampo(TEXTO, [em("hora", "18:42")], "nome")).toBeNull();
    expect(trechoDoCampo(TEXTO, [], "valorCentavos")).toBeNull();
  });
});

describe("formulário", () => {
  const CONTAS = [conta("velho", "corrente", false), conta("cartao", "cartao"), conta("nubank", "corrente")];

  it("crédito vai ao primeiro cartão ativo; o resto, à primeira conta ativa que não é cartão", () => {
    expect(contaDoMeio(CONTAS, "credito")).toBe("cartao");
    expect(contaDoMeio(CONTAS, "pix")).toBe("nubank");
    expect(contaDoMeio(CONTAS, "")).toBe("nubank");
    expect(contaDoMeio([conta("cartao", "cartao")], "pix")).toBe("cartao");
    expect(contaDoMeio([], "pix")).toBe("");
  });

  it("o lido vira o formulário, sem sinal no valor e vazio no que não veio", () => {
    expect(
      formularioDoLido(
        { valorCentavos: -8640, data: "2026-11-20", hora: null, nome: null, meio: "pix" },
        CONTAS,
      ),
    ).toEqual({
      valor: formatarCentavos(8640),
      data: "2026-11-20",
      nome: "",
      meio: "pix",
      contaId: "nubank",
      categoriaId: "",
    });
  });

  it("o valor digitado fica no sentido do comprovante", () => {
    expect(centavosDoFormulario("R$ 86,40", false)).toBe(-8640);
    expect(centavosDoFormulario("-86,40", true)).toBe(8640);
    expect(centavosDoFormulario("0", false)).toBeNull();
    expect(centavosDoFormulario("abc", false)).toBeNull();
  });

  it("o pedido de lançar leva a categoria só quando escolhida; o que falta vem na ordem do formulário", () => {
    const f: Formulario = {
      valor: "86,40",
      data: "2026-11-20",
      nome: "  Mercado  ",
      meio: "pix",
      contaId: "nubank",
      categoriaId: "",
    };
    expect(pedidoDoFormulario(f, false)).toEqual({
      pedido: { contaId: "nubank", data: "2026-11-20", descricao: "Mercado", valorCentavos: -8640 },
    });
    expect(pedidoDoFormulario({ ...f, categoriaId: "mercado" }, true)).toEqual({
      pedido: {
        contaId: "nubank",
        data: "2026-11-20",
        descricao: "Mercado",
        valorCentavos: 8640,
        categoriaId: "mercado",
      },
    });
    expect(pedidoDoFormulario({ ...f, valor: "" }, false)).toEqual({ aviso: "Escreva o valor, como 45,90." });
    expect(pedidoDoFormulario({ ...f, data: "" }, false)).toEqual({ aviso: "Escolha a data." });
    expect(pedidoDoFormulario({ ...f, nome: " " }, false)).toEqual({ aviso: "Escreva quem recebeu." });
    expect(pedidoDoFormulario({ ...f, nome: "" }, true)).toEqual({ aviso: "Escreva quem mandou." });
    expect(pedidoDoFormulario({ ...f, contaId: "" }, false)).toEqual({ aviso: "Escolha a conta." });
  });
});

describe("textos", () => {
  it("os campos que a Tula completou, como a frase cita", () => {
    expect(camposNoTexto(["valorCentavos"])).toBe("o valor");
    expect(camposNoTexto(["valorCentavos", "data"])).toBe("o valor e a data");
    expect(camposNoTexto(["valorCentavos", "data", "nome"])).toBe("o valor, a data e o nome");
  });

  it("o dia com a semana e o nome do arquivo sem o caminho", () => {
    expect(diaComSemana("2026-11-20")).toBe("sex 20 nov");
    expect(diaComSemana("2026-03-01")).toBe("dom 1 mar");
    expect(nomeDoArquivo("C:\\Users\\eu\\Pictures\\pix.png")).toBe("pix.png");
    expect(nomeDoArquivo("/tmp/a/b.jpg")).toBe("b.jpg");
  });
});
