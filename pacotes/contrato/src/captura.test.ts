import { describe, expect, test } from "vitest";
import { ContagensAreas } from "./areas.ts";
import {
  CampoCaptura,
  LancamentoCaptura,
  PedidoEntender,
  PedidoLancar,
  PreviaCaptura,
  TipoCaptura,
  TipoLancavel,
} from "./captura.ts";
import { METODOS } from "./metodos.ts";

const campos = {
  titulo: "Ligar pro banco",
  dia: "2026-10-09",
  hora: "15:00",
  duracaoMin: null,
  recorrencia: null,
  lembreteMinutosAntes: 15,
  listaId: null,
  valorCentavos: null,
  contaId: null,
  categoriaId: null,
};

describe("captura", () => {
  test("gasto se lança desde a fase 4; memória é reconhecida, mas ainda não se lança", () => {
    expect(TipoCaptura.options).toEqual(["tarefa", "lembrete", "evento", "nota", "gasto", "memoria"]);
    expect(TipoLancavel.options).toEqual(["tarefa", "lembrete", "evento", "nota", "gasto"]);
    const gasto = {
      ...campos,
      titulo: "Mercado",
      hora: null,
      lembreteMinutosAntes: null,
      valorCentavos: 4500,
      contaId: "01K7A0000000000000000000N1",
      categoriaId: "mercado",
    };
    expect(PedidoLancar.safeParse({ texto: "45 de mercado", tipo: "gasto", campos: gasto }).success).toBe(
      true,
    );
    expect(PedidoLancar.safeParse({ texto: "lembrar disso", tipo: "memoria", campos }).success).toBe(false);
    expect(
      PedidoLancar.safeParse({ texto: "ligar pro banco amanhã 15h", tipo: "tarefa", campos }).success,
    ).toBe(true);
  });

  test("a prévia diz o tipo, os campos, o trecho reconhecido e as alternativas", () => {
    const previa = {
      texto: "ligar pro banco amanhã 15h",
      tipo: "tarefa",
      campos,
      trechos: [
        { campo: "dia", inicio: 16, fim: 22 },
        { campo: "hora", inicio: 23, fim: 26 },
      ],
      alternativas: ["lembrete", "evento", "nota"],
      aviso: null,
      entendidoPor: "codigo",
      gasto: null,
    };
    expect(PreviaCaptura.parse(previa)).toEqual(previa);
    expect(PreviaCaptura.safeParse({ ...previa, alternativas: ["memoria"] }).success).toBe(false);
    expect(
      PreviaCaptura.safeParse({ ...previa, trechos: [{ campo: "cor", inicio: 0, fim: 1 }] }).success,
    ).toBe(false);
    expect(
      PreviaCaptura.safeParse({ ...previa, trechos: [{ campo: "dia", inicio: 3, fim: 3 }] }).success,
    ).toBe(false);
    expect(CampoCaptura.options).toContain("lembreteMinutosAntes");
    const gasto = {
      ...previa,
      tipo: "gasto",
      campos: {
        ...campos,
        valorCentavos: 4500,
        contaId: "01K7A0000000000000000000N1",
        categoriaId: "mercado",
      },
      gasto: {
        conta: "Nubank",
        categoria: "Mercado",
        orcamento: {
          mes: "2026-10",
          gastoCentavos: 128_500,
          limiteCentavos: 198_000,
          categoria: { categoriaId: "mercado", nome: "Mercado", percentual: 93 },
        },
      },
    };
    expect(PreviaCaptura.parse(gasto)).toEqual(gasto);
    // A prévia sem conta entendida pede a conta: os nomes e a linha vêm vazios.
    const semConta = { ...gasto, gasto: { conta: null, categoria: null, orcamento: null } };
    expect(PreviaCaptura.safeParse(semConta).success).toBe(true);
    const orcamentoNegativo = { ...gasto.gasto.orcamento, gastoCentavos: -1 };
    expect(
      PreviaCaptura.safeParse({ ...gasto, gasto: { ...gasto.gasto, orcamento: orcamentoNegativo } }).success,
    ).toBe(false);
  });

  test("a linha do orçamento volta para os campos corrigidos, só com valor positivo e dia", () => {
    const entrada = METODOS["captura.orcamento"].entrada;
    const pedido = {
      contaId: "01K7A0000000000000000000N1",
      categoriaId: null,
      valorCentavos: 4500,
      dia: "2026-10-18",
    };
    expect(entrada.parse(pedido)).toEqual(pedido);
    expect(entrada.safeParse({ ...pedido, valorCentavos: 0 }).success).toBe(false);
    expect(entrada.safeParse({ ...pedido, dia: "18/10/2026" }).success).toBe(false);
    expect(METODOS["captura.orcamento"].saida.safeParse(null).success).toBe(true);
  });

  test("frase vazia não é entendida; lançar volta o prazo de desfazer", () => {
    expect(PedidoEntender.safeParse({ texto: "   " }).success).toBe(false);
    // O modelo só quando a janela pede; sem a flag, vale o pedido antigo.
    expect(PedidoEntender.parse({ texto: "comprar pão" })).toEqual({ texto: "comprar pão" });
    expect(PedidoEntender.parse({ texto: "comprar pão", comModelo: true }).comModelo).toBe(true);
    expect(PedidoEntender.safeParse({ texto: "comprar pão", comModelo: "sim" }).success).toBe(false);
    const lancamento = {
      id: "01K7A0000000000000000000C1",
      tipo: "tarefa",
      itemId: "01K7A0000000000000000000T1",
      desfazerAte: "2026-10-08T12:00:10.000Z",
    };
    expect(LancamentoCaptura.parse(lancamento)).toEqual(lancamento);
    expect(METODOS["captura.desfazer"].entrada.safeParse({ id: lancamento.id }).success).toBe(true);
  });
});

describe("contagens das áreas", () => {
  test("só números inteiros, sem negativo", () => {
    const contagens = {
      tarefasPendentes: 4,
      lembretesAtrasados: 0,
      sessoesEsperando: 1,
      devPrecisando: 2,
      financasVencendo: 3,
    };
    expect(ContagensAreas.parse(contagens)).toEqual(contagens);
    expect(ContagensAreas.safeParse({ ...contagens, tarefasPendentes: -1 }).success).toBe(false);
    expect(ContagensAreas.safeParse({ ...contagens, financasVencendo: 1.5 }).success).toBe(false);
    // A janela da fase 3 não conhece os vencimentos: a contagem sem eles não serve mais.
    const { financasVencendo: _vencendo, ...daFase3 } = contagens;
    expect(ContagensAreas.safeParse(daFase3).success).toBe(false);
    expect(METODOS["areas.contagens"].saida.safeParse(contagens).success).toBe(true);
  });
});
