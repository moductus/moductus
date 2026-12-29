import type { Divida, Lancamento, Plano, Simulacao } from "@moductus/contrato";
import { describe, expect, it } from "vitest";
import {
  candidatosDoPagamento,
  contasEmReal,
  falaDaSimulacao,
  formatarJuros,
  haQueSimular,
  jurosAMenos,
  lerDiaDeVencimento,
  lerJuros,
  lerParcelas,
  linhaDoCredor,
  mesCurto,
  notaDasDividas,
  notaDosPlanos,
  percentualDoPlano,
  terminaEm,
  totaisDasDividas,
  totaisDosPlanos,
} from "./dividas.ts";

const INSTANTE = "2026-11-01T12:00:00.000Z";
const ORIGEM = { origem: "usuario" as const, agenteId: null, execucaoId: null };

const divida = (id: string, extra: Partial<Divida>): Divida => ({
  id,
  nome: id,
  credor: null,
  tipo: "emprestimo",
  saldoCentavos: 100_000,
  saldoEm: "2026-11-20",
  jurosMensalBp: 210,
  parcelaCentavos: 10_000,
  parcelasRestantes: 12,
  diaVencimento: 20,
  quitadaEm: null,
  custoTotalCentavos: 5_000,
  proximaParcelaEm: "2026-12-20",
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const plano = (id: string, extra: Partial<Plano>): Plano => ({
  id,
  nome: id,
  valorAlvoCentavos: 100_000,
  prazo: null,
  contaId: null,
  estado: "ativo",
  guardadoCentavos: 10_000,
  faltaCentavos: 90_000,
  aporteMensalSugeridoCentavos: null,
  prazoPassou: false,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

/** A simulação do teste da área (dividas.test.ts do serviço, "bate com o quadro DividaPlano"). */
const SIMULACAO: Simulacao = {
  extraMensalCentavos: 20_000,
  semExtra: {
    meses: 16,
    terminaEm: "2028-03",
    jurosPagosCentavos: 121_801,
    quitacoes: [
      { id: "crediario", mes: "2027-07" },
      { id: "emprestimo", mes: "2028-03" },
    ],
  },
  maiorJuro: {
    meses: 11,
    terminaEm: "2027-10",
    jurosPagosCentavos: 82_755,
    quitacoes: [
      { id: "crediario", mes: "2027-07" },
      { id: "emprestimo", mes: "2027-10" },
    ],
  },
  menorSaldo: {
    meses: 11,
    terminaEm: "2027-10",
    jurosPagosCentavos: 84_621,
    quitacoes: [
      { id: "crediario", mes: "2027-03" },
      { id: "emprestimo", mes: "2027-10" },
    ],
  },
  recomendacao: { estrategia: "maiorJuro", economiaCentavos: 1_866 },
};

describe("dívidas · texto", () => {
  it("a taxa em pontos-base vira o percentual com vírgula, e volta", () => {
    expect(formatarJuros(210)).toBe("2,1%");
    expect(formatarJuros(199)).toBe("1,99%");
    expect(formatarJuros(300)).toBe("3%");
    expect(formatarJuros(5)).toBe("0,05%");
    expect(lerJuros("3,99%")).toBe(399);
    expect(lerJuros("2,1")).toBe(210);
    expect(lerJuros("2")).toBe(200);
    expect(lerJuros("abc")).toBeNull();
    expect(lerJuros("-1")).toBeNull();
  });

  it("o dia e as parcelas do formulário: vazio é sem, o resto não vale", () => {
    expect(lerDiaDeVencimento("")).toBeNull();
    expect(lerDiaDeVencimento("10")).toBe(10);
    expect(lerDiaDeVencimento("32")).toBeUndefined();
    expect(lerParcelas("")).toBeNull();
    expect(lerParcelas("12")).toBe(12);
    expect(lerParcelas("1,5")).toBeUndefined();
  });

  it("a linha do credor, o mês curto e o término pela simulação do serviço", () => {
    expect(linhaDoCredor(divida("e", { credor: "Cooperativa" }))).toBe(
      "Cooperativa · empréstimo · vence dia 20",
    );
    expect(linhaDoCredor(divida("c", { tipo: "cheque_especial", diaVencimento: null }))).toBe(
      "cheque especial",
    );
    expect(linhaDoCredor(divida("q", { quitadaEm: "2026-09-14" }))).toBe("empréstimo");
    expect(mesCurto("2028-03")).toBe("mar 2028");
    expect(terminaEm(SIMULACAO, "emprestimo")).toBe("2028-03");
    expect(terminaEm(SIMULACAO, "outra")).toBeNull();
    expect(terminaEm(null, "emprestimo")).toBeNull();
  });

  it("os totais somam o saldo das em aberto e o guardado dos planos que não concluíram", () => {
    const dividas = [
      divida("e", { saldoCentavos: 608_230 }),
      divida("c", { saldoCentavos: 113_827 }),
      divida("q", { saldoCentavos: 0, quitadaEm: "2026-09-14" }),
    ];
    const t = totaisDasDividas(dividas);
    expect(t).toEqual({ saldoCentavos: 722_057, ativas: 2, quitadas: 1 });
    expect(notaDasDividas(t)).toBe("2 ativas · 1 quitada");

    const planos = totaisDosPlanos([
      plano("reserva", { guardadoCentavos: 320_000 }),
      plano("viagem", { estado: "concluido", guardadoCentavos: 250_000 }),
      plano("bike", { estado: "pausado", guardadoCentavos: 45_000 }),
    ]);
    expect(planos).toEqual({ guardadoCentavos: 365_000, ativos: 1, pausados: 1, concluidos: 1 });
    expect(notaDosPlanos(planos)).toBe("1 ativo e 1 pausado · fora o concluído");
  });

  it("o plano em porcentagem do alvo, arredondada; o retirado demais não fica negativo", () => {
    expect(percentualDoPlano({ guardadoCentavos: 320_000, valorAlvoCentavos: 900_000 })).toBe(36);
    expect(percentualDoPlano({ guardadoCentavos: 260_000, valorAlvoCentavos: 250_000 })).toBe(104);
    expect(percentualDoPlano({ guardadoCentavos: -1_000, valorAlvoCentavos: 250_000 })).toBe(0);
  });

  it("só simula quando alguma em aberto tem saldo, taxa e parcela", () => {
    expect(haQueSimular([divida("e", {})])).toBe(true);
    expect(haQueSimular([divida("s", { jurosMensalBp: 0 }), divida("p", { parcelaCentavos: null })])).toBe(
      false,
    );
    expect(haQueSimular([divida("q", { quitadaEm: "2026-09-14", saldoCentavos: 0 })])).toBe(false);
  });
});

describe("dívidas · simulação", () => {
  const DIVIDAS = [
    divida("emprestimo", { nome: "Empréstimo pessoal" }),
    divida("crediario", { nome: "Crediário da geladeira" }),
  ];

  it("os juros a menos de cada estratégia são contra pagar só as parcelas, os números do quadro", () => {
    expect(jurosAMenos(SIMULACAO, "maiorJuro")).toBe(39_046);
    expect(jurosAMenos(SIMULACAO, "menorSaldo")).toBe(37_180);
  });

  it("a Tula diz o fim, a economia da recomendada e quem quita a primeira antes", () => {
    expect(falaDaSimulacao(SIMULACAO, DIVIDAS)).toEqual({
      fim: "As duas quitam tudo em out 2027.",
      recomendada: "maiorJuro",
      economiaCentavos: 1_866,
      antes: { estrategia: "menorSaldo", nome: "Crediário da geladeira", mes: "2027-03" },
    });
  });

  it("términos diferentes vão cada um no seu mês; sem a outra quitar antes, nada a mais", () => {
    const fala = falaDaSimulacao(
      {
        ...SIMULACAO,
        menorSaldo: {
          ...SIMULACAO.menorSaldo,
          terminaEm: "2027-11",
          quitacoes: SIMULACAO.maiorJuro.quitacoes,
        },
      },
      DIVIDAS,
    );
    expect(fala.fim).toBe("Maior juro primeiro quita tudo em out 2027; menor saldo primeiro, em nov 2027.");
    expect(fala.antes).toBeNull();
  });
});

describe("dívidas · pagamento", () => {
  const lancamento = (id: string, extra: Partial<Lancamento>): Lancamento =>
    ({
      id,
      contaId: "nubank",
      data: "2026-11-20",
      descricao: id,
      valorCentavos: -45_210,
      moeda: "BRL",
      transferenciaId: null,
      dividaId: null,
      ...extra,
    }) as Lancamento;

  it("os candidatos são saídas em real do valor da parcela, soltas, as mais novas primeiro", () => {
    const candidatos = candidatosDoPagamento(
      [
        lancamento("antigo", { data: "2026-11-02" }),
        lancamento("pix", {}),
        lancamento("outro valor", { valorCentavos: -45_000 }),
        lancamento("entrada", { valorCentavos: 45_210 }),
        lancamento("dolar", { moeda: "USD" }),
        lancamento("transferencia", { transferenciaId: "t" }),
        lancamento("ligado", { dividaId: "outra" }),
      ],
      45_210,
    );
    expect(candidatos.map((l) => l.id)).toEqual(["pix", "antigo"]);
    expect(candidatosDoPagamento([lancamento("pix", {})], null)).toEqual([]);
  });

  it("a conta do pagamento e do plano é ativa e em real", () => {
    const conta = (id: string, moeda: string, ativa = true) => ({ id, moeda, ativa }) as never;
    expect(
      contasEmReal([conta("nubank", "BRL"), conta("viagem", "USD"), conta("velha", "BRL", false)]),
    ).toEqual([conta("nubank", "BRL")]);
  });
});
