import type { Simulacao } from "@moductus/contrato";
import { describe, expect, it } from "vitest";
import {
  dicaDaQuitacao,
  jurosAoMes,
  prazoDoPlano,
  quandoFoi,
  quandoVence,
  tituloDaVisao,
  tomDoGasto,
} from "./visao.ts";

describe("visão do mês · números", () => {
  it("o tom da nota do gasto segue a situação do total que o serviço dá", () => {
    expect(tomDoGasto("estourado")).toBe("perigo");
    expect(tomDoGasto("alerta")).toBe("aviso");
    expect(tomDoGasto("ok")).toBeNull();
    expect(tomDoGasto(null)).toBeNull();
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
  const simulacao = (
    maiorJuro: number,
    menorSaldo: number,
    termina = "2027-10",
    estrategia: Simulacao["recomendacao"]["estrategia"] = "maiorJuro",
  ): Simulacao => ({
    extraMensalCentavos: 20_000,
    semExtra: resultado("2028-03", 121_801),
    maiorJuro: resultado(termina, maiorJuro),
    menorSaldo: resultado(termina, menorSaldo),
    recomendacao: { estrategia, economiaCentavos: Math.abs(maiorJuro - menorSaldo) },
  });

  it("usa a estratégia que o serviço recomenda contra só as parcelas", () => {
    expect(dicaDaQuitacao(simulacao(78_583, 80_000))).toEqual({
      extraCentavos: 20_000,
      terminaEm: "2027-10",
      economiaCentavos: 43_218,
      dividas: [],
    });
    expect(dicaDaQuitacao(simulacao(90_000, 80_000, "2027-10", "menorSaldo"))?.economiaCentavos).toBe(41_801);
  });

  it("sem ganho nenhum, ou sem simulação, não há dica", () => {
    expect(dicaDaQuitacao(simulacao(121_801, 121_801, "2028-03"))).toBeNull();
    expect(dicaDaQuitacao(null)).toBeNull();
  });
});
