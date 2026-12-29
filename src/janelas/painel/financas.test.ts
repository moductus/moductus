import { DIAS_VENCENDO } from "@moductus/contrato";
import { describe, expect, it } from "vitest";
import { linhaOrcamento, orcamentoMes, vencimento } from "../../teste/financas.ts";
import {
  ateOFim,
  categoriasDoInicio,
  nomeDoMesNoBloco,
  quandoNoPainel,
  semanaDoMes,
  temOutraMoeda,
  temReal,
  vencePerto,
} from "./financas.ts";

// Hoje é quinta, 8 de outubro de 2026: o mês começa numa quinta.
const HOJE = "2026-10-08";

describe("o que o painel Finanças escreve", () => {
  it("a coluna do que vence: hoje, amanhã, o dia da semana e, depois, o dia e o mês", () => {
    expect(quandoNoPainel("2026-10-08", HOJE)).toBe("hoje");
    expect(quandoNoPainel("2026-10-09", HOJE)).toBe("amanhã");
    expect(quandoNoPainel("2026-10-10", HOJE)).toBe("sáb");
    expect(quandoNoPainel("2026-10-15", HOJE)).toBe("15 out");
  });

  it("perto é até 3 dias, o mesmo corte do contrato que o número do dock usa", () => {
    expect(vencePerto(`2026-10-${String(8 + DIAS_VENCENDO).padStart(2, "0")}`, HOJE)).toBe(true);
    expect(vencePerto("2026-10-11", HOJE)).toBe(true);
    expect(vencePerto("2026-10-12", HOJE)).toBe(false);
  });

  it("a semana do mês começa na segunda: o dia 1 numa quinta é a semana 1 até domingo", () => {
    expect(semanaDoMes("2026-10-01")).toBe(1);
    expect(semanaDoMes("2026-10-04")).toBe(1);
    expect(semanaDoMes("2026-10-05")).toBe(2);
    expect(semanaDoMes(HOJE)).toBe(2);
    expect(semanaDoMes("2026-10-31")).toBe(5);
    // Mês que começa na segunda: o dia 7 ainda é a primeira semana.
    expect(semanaDoMes("2026-06-07")).toBe(1);
    expect(semanaDoMes("2026-06-08")).toBe(2);
  });

  it("o fim da semana: o dia da semana em que acaba, ou só hoje", () => {
    expect(ateOFim("2026-10-11", HOJE)).toBe("até domingo");
    expect(ateOFim("2026-09-30", "2026-09-28")).toBe("até quarta");
    expect(ateOFim(HOJE, HOJE)).toBe("só hoje");
  });

  it("o mês no alto do bloco, com maiúscula e sem o ano", () => {
    expect(nomeDoMesNoBloco("2026-10")).toBe("Outubro");
  });

  it("outra moeda é qualquer uma que não o real", () => {
    expect(temOutraMoeda([vencimento("a")])).toBe(false);
    expect(temOutraMoeda([vencimento("a"), vencimento("b", { moeda: "USD" })])).toBe(true);
    // Sem nada em real, o total em real não tem o que dizer.
    expect(temReal([vencimento("b", { moeda: "USD" })])).toBe(false);
    expect(temReal([vencimento("a"), vencimento("b", { moeda: "USD" })])).toBe(true);
  });

  it("o Início mostra as categorias que mais gastaram do limite; no empate, a que gastou mais", () => {
    const outubro = orcamentoMes("2026-10", {
      linhas: [
        linhaOrcamento("lazer", 30_000, 14_100, 47, "ok"),
        linhaOrcamento("mercado", 60_000, 51_200, 85, "alerta"),
        linhaOrcamento("saude", 20_000, 2_000, 10, "ok"),
        linhaOrcamento("transporte", 40_000, 18_800, 47, "ok"),
      ],
    });
    expect(categoriasDoInicio(outubro).map((l) => l.categoriaId)).toEqual(["mercado", "transporte", "lazer"]);
    expect(outubro.linhas.map((l) => l.categoriaId)).toEqual(["lazer", "mercado", "saude", "transporte"]);
  });
});
