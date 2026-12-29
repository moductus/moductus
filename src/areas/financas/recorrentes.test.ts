import type { Conta, Recorrente, SugestaoRecorrente } from "@moductus/contrato";
import { describe, expect, it } from "vitest";
import {
  diaDaRecorrente,
  formaDaRegra,
  gruposDasRecorrentes,
  lerDiaDoMes,
  notaDaProxima,
  notaDoDia,
  numerosDasRecorrentes,
  proximasDatas,
  regraDoFormulario,
  repeticaoPorExtenso,
  vezesVistas,
} from "./recorrentes.ts";

const INSTANTE = "2026-11-01T12:00:00.000Z";
const HOJE = "2026-11-21";

const recorrente = (id: string, extra: Partial<Recorrente>): Recorrente => ({
  id,
  descricao: id,
  valorCentavos: -10_000,
  categoriaId: null,
  contaId: null,
  regra: "FREQ=MONTHLY;BYMONTHDAY=10",
  proximaEm: "2026-12-10",
  ativa: true,
  detectadaAutomaticamente: false,
  origem: "usuario",
  agenteId: null,
  execucaoId: null,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const conta = (id: string, moeda: string): Conta => ({
  id,
  nome: id,
  tipo: "corrente",
  banco: null,
  moeda,
  saldoInicialCentavos: 0,
  saldoInicialEm: null,
  diaFechamento: null,
  diaVencimento: null,
  limiteCentavos: null,
  contaPagamentoId: null,
  ativa: true,
  saldoCentavos: 0,
  origem: "usuario",
  agenteId: null,
  execucaoId: null,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
});

describe("a regra do formulário", () => {
  it("lê as três formas e deixa a de fora como está", () => {
    expect(formaDaRegra("FREQ=MONTHLY;BYMONTHDAY=15", null)).toEqual({ repete: "mes", dia: 15 });
    expect(formaDaRegra("RRULE:FREQ=MONTHLY;BYMONTHDAY=-1", null)).toEqual({ repete: "mes", dia: 31 });
    // Sem o dia na regra, o dia vem da próxima data.
    expect(formaDaRegra("FREQ=MONTHLY", "2026-12-20")).toEqual({ repete: "mes", dia: 20 });
    expect(formaDaRegra("FREQ=WEEKLY;BYDAY=TU", "2026-12-15")).toEqual({ repete: "semana", dia: 15 });
    expect(formaDaRegra("FREQ=YEARLY", "2027-03-02")).toEqual({ repete: "ano", dia: 2 });
    expect(formaDaRegra("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=5", null)).toEqual({
      repete: "outra",
      dia: null,
    });
    expect(repeticaoPorExtenso("FREQ=MONTHLY;INTERVAL=2", null)).toBe("A cada 2 meses");
  });

  it("grava o dia 31 como o último do mês e a semana no dia do começo", () => {
    expect(regraDoFormulario("mes", 20, "2026-12-20")).toBe("FREQ=MONTHLY;BYMONTHDAY=20");
    expect(regraDoFormulario("mes", 31, "2026-12-20")).toBe("FREQ=MONTHLY;BYMONTHDAY=-1");
    // 15/12/2026 é uma terça.
    expect(regraDoFormulario("semana", 15, "2026-12-15")).toBe("FREQ=WEEKLY;BYDAY=TU");
    expect(regraDoFormulario("ano", 1, "2026-12-15")).toBe("FREQ=YEARLY");
    expect(repeticaoPorExtenso("FREQ=MONTHLY;BYMONTHDAY=10", "2026-12-10")).toBe("Todo mês, no dia 10");
    expect(repeticaoPorExtenso("FREQ=WEEKLY;BYDAY=TU", "2026-12-15")).toBe("Toda semana, na terça");
  });

  it("a nota do dia diz o que acontece no mês sem ele", () => {
    expect(notaDoDia(20)).toBeNull();
    expect(notaDoDia(30)).toBe("Em mês sem o dia 30, não tem data.");
    expect(notaDoDia(31)).toBe("Em mês sem o dia 31, vale o último.");
    expect(lerDiaDoMes("15")).toBe(15);
    expect(lerDiaDoMes("0")).toBeNull();
    expect(lerDiaDoMes("32")).toBeNull();
    expect(lerDiaDoMes("1a")).toBeNull();
  });
});

describe("as próximas datas do formulário novo", () => {
  it("todo mês no dia, a partir do começo: o dia já passado vai para o mês seguinte", () => {
    expect(proximasDatas("mes", 20, "2026-12-20")).toEqual(["2026-12-20", "2027-01-20", "2027-02-20"]);
    expect(proximasDatas("mes", 10, "2026-12-20")).toEqual(["2027-01-10", "2027-02-10", "2027-03-10"]);
  });

  it("o dia 31 é o último do mês; o 30 pula fevereiro, como o relógio do dia", () => {
    expect(proximasDatas("mes", 31, "2027-01-15")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
    expect(proximasDatas("mes", 30, "2027-01-15")).toEqual(["2027-01-30", "2027-03-30", "2027-04-30"]);
  });

  it("toda semana a partir do começo e todo ano no mesmo dia (o 29/02 só no bissexto)", () => {
    expect(proximasDatas("semana", 1, "2026-12-29")).toEqual(["2026-12-29", "2027-01-05", "2027-01-12"]);
    expect(proximasDatas("ano", 1, "2028-02-29")).toEqual(["2028-02-29", "2032-02-29", "2036-02-29"]);
  });
});

describe("a lista e os números", () => {
  const contas = [conta("real", "BRL"), conta("wise", "USD")];
  const lista = [
    recorrente("celular", { valorCentavos: -5_990, proximaEm: "2026-11-22" }),
    // Seis dias depois de hoje ainda é "nos próximos 7 dias"; sete, não.
    recorrente("internet", { valorCentavos: -9_990, proximaEm: "2026-11-27" }),
    recorrente("aluguel", { valorCentavos: -150_000, proximaEm: "2026-11-28" }),
    recorrente("salario", { valorCentavos: 500_000, proximaEm: "2026-12-05" }),
    recorrente("dolar", { valorCentavos: -1_000, contaId: "wise", proximaEm: "2026-12-01" }),
    recorrente("academia", { valorCentavos: -11_990, ativa: false }),
    recorrente("semanal", { valorCentavos: -1_000, regra: "FREQ=WEEKLY;BYDAY=MO", proximaEm: "2026-11-23" }),
  ];

  it("separa pela próxima data e soma só as saídas em real", () => {
    const g = gruposDasRecorrentes(lista, contas, HOJE);
    expect(g.proximas.map((r) => r.id)).toEqual(["celular", "internet", "semanal"]);
    expect(g.depois.map((r) => r.id)).toEqual(["aluguel", "salario", "dolar"]);
    expect(g.pausadas.map((r) => r.id)).toEqual(["academia"]);
    expect(g.totalProximas).toBe(5_990 + 9_990 + 1_000);
    expect(g.totalDepois).toBe(150_000);
  });

  it("o estimado por mês conta a semanal 52 vezes em 12 e deixa fora a pausada, a entrada e o dólar", () => {
    const sugestoes: SugestaoRecorrente[] = [
      {
        chave: "saida:STREAMING",
        descricao: "PG *STREAMING",
        valorCentavos: -3_990,
        categoriaId: null,
        contaId: "real",
        regra: "FREQ=MONTHLY;BYMONTHDAY=12",
        proximaEm: "2026-12-12",
        ocorrencias: ["2026-09-12", "2026-10-12", "2026-11-12"],
      },
    ];
    const n = numerosDasRecorrentes(lista, sugestoes, contas, HOJE);
    expect(n.porMesCentavos).toBe(5_990 + 9_990 + 150_000 + Math.round((1_000 * 52) / 12));
    expect(n.ativas).toBe(6);
    expect(n.proximasCentavos).toBe(16_980);
    expect(n.primeira?.id).toBe("celular");
    expect(n.sugeridasCentavos).toBe(3_990);
    expect(n.sugestoes).toBe(1);
  });

  it("o estimado por mês deixa fora a ativa cuja regra não tem mais datas", () => {
    const comFim = [...lista, recorrente("acabou", { valorCentavos: -40_000, proximaEm: null })];
    expect(numerosDasRecorrentes(comFim, [], contas, HOJE).porMesCentavos).toBe(
      numerosDasRecorrentes(lista, [], contas, HOJE).porMesCentavos,
    );
  });

  it("escreve a data e a nota como o quadro", () => {
    expect(diaDaRecorrente("2026-11-22", HOJE)).toBe("dom 22 nov");
    expect(diaDaRecorrente("2027-01-05", HOJE)).toBe("ter 5 jan 2027");
    expect(notaDaProxima("2026-11-21", HOJE)).toBe("hoje");
    expect(notaDaProxima("2026-11-22", HOJE)).toBe("amanhã");
    expect(notaDaProxima("2026-11-24", HOJE)).toBe("em 3 dias");
    expect(notaDaProxima("2026-12-24", HOJE)).toBe("");
    expect(vezesVistas(["2026-09-12", "2026-10-12", "2026-11-12"])).toBe("12/09, 12/10 e 12/11");
  });
});
