import type { Categoria, Lancamento, RelatorioMes, Totais } from "@moductus/contrato";
import { describe, expect, it } from "vitest";
import {
  categoriaDaBusca,
  falaDoMes,
  fimDoMes,
  lerPeriodo,
  linhasDaTabela,
  listaDeMeses,
  mediaDosAnteriores,
  mesesDoGrafico,
  ondeFoi,
  opcoesDePeriodo,
  pedidoDoGastoCom,
  semMesesAnteriores,
  somados,
} from "./relatorios.ts";

const INSTANTE = "2026-11-01T12:00:00.000Z";
const ORIGEM = { origem: "usuario" as const, agenteId: null, execucaoId: null };

const categoria = (id: string, nome: string, extra: Partial<Categoria> = {}): Categoria => ({
  id,
  nome,
  tipo: "gasto",
  categoriaPaiId: null,
  cor: null,
  arquivada: false,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const CATEGORIAS = [
  categoria("casa", "Casa", { cor: "areia" }),
  categoria("mercado", "Mercado", { categoriaPaiId: "casa" }),
  categoria("aluguel", "Aluguel", { categoriaPaiId: "casa" }),
  categoria("supermercado", "Supermercado online"),
  categoria("transporte", "Transporte", { cor: "azul" }),
  categoria("salario", "Salário", { tipo: "receita" }),
];

const totais = (saidas: number, n = 1): Totais => ({
  moeda: "BRL",
  entradasCentavos: 500_000,
  saidasCentavos: saidas,
  sobraCentavos: 500_000 - saidas,
  lancamentosEntrada: n,
  lancamentosSaida: n,
});

const RELATORIO: RelatorioMes = {
  mes: "2026-11",
  anteriores: ["2026-10", "2026-09", "2026-08"],
  totais: totais(300_000),
  totaisAnteriores: [totais(290_000), totais(250_000), totais(260_001)],
  linhas: [
    { categoriaId: "casa", gastoCentavos: 200_000, anterioresCentavos: [190_000, 180_000, 180_001] },
    { categoriaId: "transporte", gastoCentavos: 50_000, anterioresCentavos: [60_000, 40_000, 50_000] },
    { categoriaId: "aluguel", gastoCentavos: 150_000, anterioresCentavos: [150_000, 150_000, 150_000] },
    { categoriaId: null, gastoCentavos: 40_000, anterioresCentavos: [0, 0, 0] },
    { categoriaId: "mercado", gastoCentavos: 50_000, anterioresCentavos: [40_000, 30_000, 30_001] },
  ],
};

describe("o período do quanto gastei", () => {
  it("o mês é inteiro, do dia 1 ao último, como o relatório conta", () => {
    expect(fimDoMes("2026-02")).toBe("2026-02-28");
    expect(fimDoMes("2028-02")).toBe("2028-02-29");
    expect(lerPeriodo("2026-10")).toEqual({
      chave: "2026-10",
      inicio: "2026-10-01",
      fim: "2026-10-31",
      rotulo: "Outubro 2026",
      mes: "2026-10",
    });
    expect(lerPeriodo("4:2026-11")).toEqual({
      chave: "4:2026-11",
      inicio: "2026-08-01",
      fim: "2026-11-30",
      rotulo: "Ago a nov 2026",
      mes: null,
    });
    const opcoes = opcoesDePeriodo("2026-11");
    expect(opcoes.slice(0, 3).map((o) => o.chave)).toEqual(["2026-11", "4:2026-11", "2026-10"]);
    expect(opcoes.at(-1)?.chave).toBe("2025-12");
  });

  it("a categoria escrita: o nome igual, depois o começo, depois o meio; só as de gasto", () => {
    expect(categoriaDaBusca("mercado", CATEGORIAS)?.id).toBe("mercado");
    expect(categoriaDaBusca("  MERC ", CATEGORIAS)?.id).toBe("mercado");
    expect(categoriaDaBusca("online", CATEGORIAS)?.id).toBe("supermercado");
    expect(categoriaDaBusca("salario", CATEGORIAS)).toBeNull();
    expect(categoriaDaBusca("", CATEGORIAS)).toBeNull();
  });

  it("o pedido é o mesmo da ferramenta: categoria ou texto e o período", () => {
    const outubro = lerPeriodo("2026-10");
    expect(pedidoDoGastoCom("categoria", "mercado", CATEGORIAS[1]!, outubro)).toEqual({
      categoriaId: "mercado",
      inicio: "2026-10-01",
      fim: "2026-10-31",
    });
    expect(pedidoDoGastoCom("texto", " pizzaria ", null, outubro)).toEqual({
      texto: "pizzaria",
      inicio: "2026-10-01",
      fim: "2026-10-31",
    });
    expect(pedidoDoGastoCom("categoria", "xyz", null, outubro)).toBeNull();
    expect(pedidoDoGastoCom("texto", "  ", null, outubro)).toBeNull();
  });
});

describe("a tabela do mês", () => {
  it("põe as filhas logo abaixo da mãe, sem somar nada: a mãe já soma no serviço", () => {
    const linhas = linhasDaTabela(RELATORIO, CATEGORIAS);
    expect(linhas.map((l) => [l.categoriaId, l.nivel, l.nome])).toEqual([
      ["casa", 0, "Casa"],
      ["aluguel", 1, "Aluguel"],
      ["mercado", 1, "Mercado"],
      ["transporte", 0, "Transporte"],
      [null, 0, null],
    ]);
    expect(linhas[0]).toMatchObject({
      gastoCentavos: 200_000,
      mediaCentavos: 183_334,
      diferencaCentavos: 16_666,
      percentual: 67,
      cor: "var(--categoria-areia)",
    });
    // A filha sem cor fica com a da mãe.
    expect(linhas[2]?.cor).toBe("var(--categoria-areia)");
    expect(linhas[4]).toMatchObject({ mediaCentavos: 0, diferencaCentavos: 40_000, percentual: 13 });
  });

  it("a média é no centavo, com a metade para cima", () => {
    expect(mediaDosAnteriores([1, 1, 2])).toBe(1);
    expect(mediaDosAnteriores([1, 2, 2])).toBe(2);
    expect(mediaDosAnteriores([10_001, 10_000, 10_000])).toBe(10_000);
    expect(listaDeMeses(RELATORIO.anteriores)).toBe("ago, set e out");
  });

  it("o gráfico vai do mês mais antigo ao do relatório, com as saídas e a sobra", () => {
    expect(mesesDoGrafico(RELATORIO)).toEqual([
      { mes: "2026-08", saidasCentavos: 260_001, sobraCentavos: 239_999 },
      { mes: "2026-09", saidasCentavos: 250_000, sobraCentavos: 250_000 },
      { mes: "2026-10", saidasCentavos: 290_000, sobraCentavos: 210_000 },
      { mes: "2026-11", saidasCentavos: 300_000, sobraCentavos: 200_000 },
    ]);
  });

  it("sem lançamento nos três anteriores, o relatório não compara", () => {
    expect(semMesesAnteriores(RELATORIO)).toBe(false);
    const primeiro = { ...RELATORIO, totaisAnteriores: [totais(0, 0), totais(0, 0), totais(0, 0)] };
    expect(semMesesAnteriores(primeiro)).toBe(true);
    expect(falaDoMes(primeiro, "2026-11-21")).toBeNull();
  });

  it("a fala da Tula: o mês de hoje só fala quando já passou da média; o que passou, dos dois lados", () => {
    // Média de 266.667: novembro com 300.000 já passou.
    expect(falaDoMes(RELATORIO, "2026-11-21")).toEqual({
      lado: "acima",
      diferencaCentavos: 33_333,
      emAndamento: true,
    });
    const abaixo = { ...RELATORIO, totais: totais(200_000) };
    expect(falaDoMes(abaixo, "2026-11-21")).toBeNull();
    expect(falaDoMes(abaixo, "2026-12-02")).toEqual({
      lado: "abaixo",
      diferencaCentavos: 66_667,
      emAndamento: false,
    });
  });
});

describe("os lançamentos da resposta", () => {
  const lancamento = (
    id: string,
    descricao: string,
    valorCentavos: number,
    extra: Partial<Lancamento> = {},
  ) =>
    ({
      id,
      descricao,
      valorCentavos,
      transferenciaId: null,
      categoriaId: null,
      moeda: "BRL",
      ...extra,
    }) as Lancamento;

  it("a lista e o onde levam só o que a soma leva: saída em real, fora transferência", () => {
    const categorias = [...CATEGORIAS, categoria("entre-contas", "Transferência", { tipo: "transferencia" })];
    const lista = [
      lancamento("a", "Mercado do bairro", -10_000, { categoriaId: "mercado" }),
      lancamento("b", "MERCADO DO BAIRRO", -5_000),
      lancamento("c", "Atacarejo", -20_000),
      lancamento("d", "Mercado do bairro", 3_000),
      lancamento("e", "Transferência", -50_000, { transferenciaId: "t" }),
      lancamento("f", "Whole Foods", -1_000, { moeda: "USD" }),
      // O Pix importado que a pessoa pôs numa categoria de transferência: o serviço não soma.
      lancamento("g", "Pix para a poupança", -30_000, { categoriaId: "entre-contas" }),
    ];
    expect(somados(lista, categorias).map((l) => l.id)).toEqual(["a", "b", "c"]);
    expect(ondeFoi(lista, categorias)).toEqual([
      { descricao: "Atacarejo", vezes: 1, gastoCentavos: 20_000 },
      { descricao: "Mercado do bairro", vezes: 2, gastoCentavos: 15_000 },
    ]);
  });
});
