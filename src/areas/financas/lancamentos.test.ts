import type { Categoria, Lancamento } from "@moductus/contrato";
import { describe, expect, it } from "vitest";
import {
  gruposPorDia,
  mesVizinho,
  nomeDaCategoria,
  nomeDoDia,
  opcoesDeCategoria,
  opcoesDoLancamento,
  origemDaLinha,
  pedidoDaLista,
  resumoDaCompra,
  tituloDoMes,
} from "./lancamentos.ts";

const lancamento = (extra: Partial<Lancamento>): Lancamento => ({
  id: "l1",
  contaId: "nubank",
  data: "2026-11-21",
  descricao: "Padaria Central",
  descricaoOriginal: null,
  valorCentavos: -1890,
  moeda: "BRL",
  categoriaId: "mercado",
  faturaId: null,
  parcelaNumero: null,
  parcelaTotal: null,
  compraId: null,
  transferenciaId: null,
  recorrenciaId: null,
  dividaId: null,
  importacaoId: null,
  idExterno: null,
  conciliado: false,
  notas: null,
  origem: "usuario",
  agenteId: null,
  execucaoId: null,
  criadoEm: "2026-11-21T11:12:00.000Z",
  atualizadoEm: "2026-11-21T11:12:00.000Z",
  ...extra,
});

const categoria = (id: string, nome: string, extra: Partial<Categoria> = {}): Categoria => ({
  id,
  nome,
  categoriaPaiId: null,
  tipo: "gasto",
  cor: null,
  arquivada: false,
  origem: "usuario",
  agenteId: null,
  execucaoId: null,
  criadoEm: "2026-11-01T00:00:00.000Z",
  atualizadoEm: "2026-11-01T00:00:00.000Z",
  ...extra,
});

const FUSO = "America/Sao_Paulo";
// Sábado, 21 de novembro de 2026, 12:00 em São Paulo.
const AGORA = new Date("2026-11-21T15:00:00.000Z");

describe("mês", () => {
  it("anda de mês com a virada do ano e escreve o título do quadro", () => {
    expect(mesVizinho("2026-11", 1)).toBe("2026-12");
    expect(mesVizinho("2026-12", 1)).toBe("2027-01");
    expect(mesVizinho("2026-01", -1)).toBe("2025-12");
    expect(tituloDoMes("2026-11")).toBe("Novembro 2026");
  });

  it("nomeia o dia como o quadro: hoje, ontem e o resto com o dia da semana", () => {
    expect(nomeDoDia("2026-11-21", "2026-11-21")).toBe("Hoje, sábado 21");
    expect(nomeDoDia("2026-11-20", "2026-11-21")).toBe("Ontem, sexta 20");
    expect(nomeDoDia("2026-11-12", "2026-11-21")).toBe("Quinta, 12");
  });
});

describe("categorias", () => {
  const categorias = [
    categoria("casa", "Casa"),
    categoria("mercado", "Mercado", { categoriaPaiId: "casa" }),
    categoria("moveis", "Móveis", { categoriaPaiId: "casa" }),
    categoria("lazer", "Lazer"),
    categoria("velha", "Velha", { arquivada: true }),
    categoria("salario", "Salário", { tipo: "receita" }),
  ];

  it("nomeia a filha com a mãe", () => {
    expect(nomeDaCategoria(categorias, "mercado")).toBe("Casa › Mercado");
    expect(nomeDaCategoria(categorias, "lazer")).toBe("Lazer");
    expect(nomeDaCategoria(categorias, null)).toBeNull();
  });

  it("oferece mãe e filhas em ordem, só do tipo do lançamento, e a arquivada só se é a atual", () => {
    expect(opcoesDeCategoria(categorias, "gasto").map((o) => o.rotulo)).toEqual([
      "Casa",
      "Casa › Mercado",
      "Casa › Móveis",
      "Lazer",
    ]);
    expect(opcoesDeCategoria(categorias, "gasto", "velha").map((o) => o.valor)).toContain("velha");
    expect(opcoesDeCategoria(categorias, "receita").map((o) => o.valor)).toEqual(["salario"]);
  });

  it("a atual de outro tipo aparece pelo nome completo: o estorno numa categoria de gasto", () => {
    const estorno = lancamento({ valorCentavos: 4180, categoriaId: "mercado", importacaoId: "imp" });
    const opcoes = opcoesDoLancamento(categorias, estorno);
    expect(opcoes).toContainEqual({ valor: "mercado", rotulo: "Casa › Mercado" });
    expect(opcoes.map((o) => o.valor)).toContain("salario");
    expect(opcoes.map((o) => o.valor)).not.toContain("lazer");
  });

  it("a de transferência só aparece no importado sem o outro lado, ou quando já é a atual", () => {
    const comTransferencia = [
      ...categorias,
      categoria("transferencia", "Transferência", { tipo: "transferencia" }),
    ];
    const valores = (extra: Partial<Lancamento>) =>
      opcoesDoLancamento(comTransferencia, lancamento(extra)).map((o) => o.valor);
    expect(valores({ importacaoId: "imp" })).toContain("transferencia");
    expect(valores({})).not.toContain("transferencia");
    expect(valores({ categoriaId: "transferencia" })).toContain("transferencia");
  });
});

describe("grupos por dia", () => {
  it("agrupa do mais novo ao mais antigo e soma o dia sem as transferências", () => {
    const itens = [
      lancamento({ id: "a", data: "2026-11-21", valorCentavos: -1890 }),
      lancamento({ id: "b", data: "2026-11-21", valorCentavos: -5400 }),
      lancamento({ id: "t-sai", data: "2026-11-20", valorCentavos: -50_000, transferenciaId: "t" }),
      lancamento({
        id: "t-entra",
        data: "2026-11-20",
        valorCentavos: 50_000,
        transferenciaId: "t",
        contaId: "poup",
      }),
      lancamento({ id: "c", data: "2026-11-20", valorCentavos: -4180 }),
      lancamento({ id: "d", data: "2026-11-19", valorCentavos: 620_000 }),
    ];
    const grupos = gruposPorDia(itens, "2026-11-21");
    expect(grupos.map((g) => [g.nome, g.totalCentavos, g.linhas.map((l) => l.lancamento.id)])).toEqual([
      ["Hoje, sábado 21", -7290, ["a", "b"]],
      ["Ontem, sexta 20", -4180, ["t-sai", "c"]],
      ["Quinta, 19", 620_000, ["d"]],
    ]);
    // Os dois lados da transferência viram uma linha só, a da saída, com o outro lado junto.
    expect(grupos[1]?.linhas[0]?.outroLado?.id).toBe("t-entra");
  });

  it("com só um lado da transferência na página (filtro por conta), a linha é a dele", () => {
    const entra = lancamento({ id: "t-entra", valorCentavos: 50_000, transferenciaId: "t" });
    const [grupo] = gruposPorDia([entra], "2026-11-21");
    expect(grupo?.linhas).toEqual([{ lancamento: entra, outroLado: null }]);
    expect(grupo?.totalCentavos).toBeNull();
  });

  it("o que está numa categoria de transferência fica fora do total, como no resumo do serviço", () => {
    const categorias = [categoria("transferencia", "Transferência", { tipo: "transferencia" })];
    const itens = [
      lancamento({ id: "pix", valorCentavos: -30_000, categoriaId: "transferencia", importacaoId: "imp" }),
      lancamento({ id: "padaria", valorCentavos: -1890 }),
    ];
    expect(gruposPorDia(itens, "2026-11-21", categorias)[0]?.totalCentavos).toBe(-1890);
  });

  it("com a página cortada, o último dia pode estar pela metade e fica sem total", () => {
    const itens = [lancamento({ id: "a", data: "2026-11-21" }), lancamento({ id: "b", data: "2026-11-20" })];
    expect(gruposPorDia(itens, "2026-11-21", [], false).map((g) => g.totalCentavos)).toEqual([-1890, null]);
  });
});

describe("origem da linha", () => {
  it("diz quem lançou e quando, no fuso do usuário", () => {
    expect(origemDaLinha(lancamento({}), FUSO, AGORA)).toEqual({ agente: null, texto: "você · 08:12" });
    expect(
      origemDaLinha(
        lancamento({ origem: "agente", agenteId: "tula", criadoEm: "2026-11-21T12:40:00.000Z" }),
        FUSO,
        AGORA,
      ),
    ).toEqual({ agente: "tula", texto: "Tula · 09:40" });
    expect(origemDaLinha(lancamento({ data: "2026-11-12" }), FUSO, AGORA).texto).toBe("você · em 21/11");
  });

  it("o importado diz quando chegou: hoje, ontem ou o dia", () => {
    const importado = (criadoEm: string) =>
      origemDaLinha(lancamento({ importacaoId: "imp", origem: "importacao", criadoEm }), FUSO, AGORA).texto;
    expect(importado("2026-11-21T13:00:00.000Z")).toBe("importado hoje");
    expect(importado("2026-11-20T13:00:00.000Z")).toBe("importado ontem");
    expect(importado("2026-11-12T13:00:00.000Z")).toBe("importado em 12/11");
  });
});

describe("pedido da lista", () => {
  it("leva só o que o filtro tem; sem categoria vence a categoria", () => {
    const base = { mes: "2026-11", contaId: null, categoriaId: null, texto: "", semCategoria: false };
    expect(pedidoDaLista(base, 100)).toEqual({ mes: "2026-11", limite: 100 });
    expect(
      pedidoDaLista({ ...base, contaId: "nubank", categoriaId: "mercado", texto: "  pada " }, 200),
    ).toEqual({ mes: "2026-11", limite: 200, contaId: "nubank", categoriaId: "mercado", texto: "pada" });
    expect(pedidoDaLista({ ...base, categoriaId: "mercado", semCategoria: true }, 100)).toEqual({
      mes: "2026-11",
      limite: 100,
      semCategoria: true,
    });
  });
});

describe("compra parcelada no detalhe", () => {
  it("parcela 3 de 10: a compra, as 2 antes e o que falta", () => {
    const parcela = (n: number) =>
      lancamento({
        id: `p${n}`,
        data: `${mesVizinho("2026-09", n - 1)}-12`,
        valorCentavos: -28_990,
        parcelaNumero: n,
        parcelaTotal: 10,
        compraId: "compra",
      });
    const todas = Array.from({ length: 10 }, (_, i) => parcela(i + 1));
    const atual = todas[2]!;
    const r = resumoDaCompra(
      atual,
      todas.filter((p) => p.id !== atual.id),
    );
    expect(r).toMatchObject({
      numero: 3,
      total: 10,
      compraCentavos: -289_900,
      antes: 2,
      faltam: 7,
      faltamCentavos: -202_930,
    });
    expect(r.compraEm).toBe("2026-09-12");
    // Fora do cartão não há fatura: quantas foram pagas não se sabe.
    expect(r.pagas).toBeNull();
  });

  it("no cartão, conta as parcelas cuja fatura está paga", () => {
    const parcela = (n: number) =>
      lancamento({
        id: `p${n}`,
        valorCentavos: -10_000,
        parcelaNumero: n,
        parcelaTotal: 4,
        compraId: "compra",
        faturaId: `f${n}`,
      });
    const [p1, p2, p3, p4] = [1, 2, 3, 4].map(parcela);
    const faturas = [
      { id: "f1", estado: "paga" as const },
      { id: "f2", estado: "paga" as const },
      { id: "f3", estado: "fechada" as const },
      { id: "f4", estado: "aberta" as const },
    ];
    expect(resumoDaCompra(p3!, [p1!, p2!, p4!], faturas)).toMatchObject({ pagas: 2, antes: 2, faltam: 1 });
  });
});
