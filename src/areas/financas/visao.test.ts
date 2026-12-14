import type { Conta, Fatura, Simulacao } from "@moductus/contrato";
import { describe, expect, it } from "vitest";
import {
  dicaDaQuitacao,
  faturaAberta,
  jurosAoMes,
  percentualDoMes,
  prazoDoPlano,
  quandoFoi,
  quandoVence,
  saldoNasContas,
  tituloDaVisao,
  tomDoGasto,
} from "./visao.ts";

const conta = (id: string, extra: Partial<Conta>): Conta =>
  ({ id, nome: id, tipo: "corrente", moeda: "BRL", ativa: true, saldoCentavos: 0, ...extra }) as Conta;
const fatura = (venceEm: string, totalCentavos: number): Fatura =>
  ({ id: venceEm, venceEm, totalCentavos, estado: "aberta" }) as Fatura;

describe("visão do mês · números", () => {
  it("o saldo soma as contas ativas em real, fora os cartões", () => {
    expect(
      saldoNasContas([
        conta("a", { saldoCentavos: 10_000 }),
        conta("b", { saldoCentavos: -2_500, tipo: "poupanca" }),
        conta("cartao", { saldoCentavos: -50_000, tipo: "cartao" }),
        conta("dolar", { saldoCentavos: 30_000, moeda: "USD" }),
        conta("arquivada", { saldoCentavos: 99_000, ativa: false }),
      ]),
    ).toEqual({ centavos: 7_500, contas: 2 });
  });

  it("a fatura aberta soma os cartões em real e diz a que vence primeiro", () => {
    const nubank = conta("nubank", { tipo: "cartao" });
    const inter = conta("inter", { tipo: "cartao" });
    const fora = conta("fora", { tipo: "cartao", moeda: "USD" });
    const r = faturaAberta(
      [nubank, inter, fora],
      [
        { cartao: nubank, fatura: fatura("2026-12-10", -131_240) },
        { cartao: inter, fatura: fatura("2026-11-28", -20_000) },
        { cartao: fora, fatura: fatura("2026-11-25", -9_900) },
      ],
    );
    expect(r.centavos).toBe(151_240);
    expect(r.cartoes).toBe(3);
    expect(r.abertas).toBe(2);
    expect(r.proxima?.cartao.id).toBe("inter");
  });

  it("o mês passado só existe no mês de hoje; o tom do gasto compara o orçamento com o mês", () => {
    expect(percentualDoMes("2026-10", "2026-10-08")).toBe(26);
    expect(percentualDoMes("2026-10", "2026-11-08")).toBeNull();
    expect(tomDoGasto(77, 26)).toBe("aviso");
    expect(tomDoGasto(20, 26)).toBeNull();
    expect(tomDoGasto(101, null)).toBe("perigo");
    expect(tomDoGasto(null, 26)).toBeNull();
  });
});

describe("visão do mês · textos", () => {
  it("diz o mês, os juros, o vencimento e quando o extrato chegou", () => {
    expect(tituloDaVisao("2026-10", "2026-11-21")).toBe("Outubro");
    expect(tituloDaVisao("2025-12", "2026-01-05")).toBe("Dezembro 2025");
    expect(jurosAoMes(210)).toBe("2,1%");
    expect(jurosAoMes(199)).toBe("1,99%");
    expect(quandoVence("2026-11-21", "2026-11-21")).toBe("hoje");
    expect(quandoVence("2026-11-22", "2026-11-21")).toBe("amanhã");
    expect(quandoVence("2026-11-28", "2026-11-23")).toBe("sábado");
    expect(quandoVence("2026-11-28", "2026-11-21")).toBe("28 nov");
    expect(prazoDoPlano("2026-12-31", "2026-11-21")).toBe("31 dez");
    expect(prazoDoPlano("2028-01-31", "2026-11-21")).toBe("jan 2028");
    expect(quandoFoi("2026-11-21T02:00:00.000Z", "America/Sao_Paulo", "2026-11-21")).toBe("ontem");
    expect(quandoFoi("2026-11-12T15:00:00.000Z", "America/Sao_Paulo", "2026-11-21")).toBe("em 12/11");
  });
});

describe("visão do mês · dica da Tula", () => {
  const resultado = (terminaEm: string, jurosPagosCentavos: number) => ({
    meses: 1,
    terminaEm,
    jurosPagosCentavos,
    quitacoes: [],
  });
  const simulacao = (maiorJuro: number, menorSaldo: number, termina = "2027-10"): Simulacao => ({
    extraMensalCentavos: 20_000,
    semExtra: resultado("2028-03", 121_801),
    maiorJuro: resultado(termina, maiorJuro),
    menorSaldo: resultado(termina, menorSaldo),
  });

  it("usa a estratégia de menos juros contra só as parcelas", () => {
    expect(dicaDaQuitacao(simulacao(78_583, 80_000))).toEqual({
      extraCentavos: 20_000,
      terminaEm: "2027-10",
      economiaCentavos: 43_218,
    });
    expect(dicaDaQuitacao(simulacao(90_000, 80_000))?.economiaCentavos).toBe(41_801);
  });

  it("sem ganho nenhum, ou sem simulação, não há dica", () => {
    expect(dicaDaQuitacao(simulacao(121_801, 121_801, "2028-03"))).toBeNull();
    expect(dicaDaQuitacao(null)).toBeNull();
  });
});
