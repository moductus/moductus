import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { GastoCom, RelatorioMes, ResumoMes, Vencimentos, type MudancaFinancas } from "@moductus/contrato";
import { afterEach, describe, expect, test } from "vitest";
import { RepositorioMarcasDosVigias } from "../../agentes/vigias/marcas.ts";
import { abrirBanco } from "../../banco/conexao.ts";
import { RepositorioCategorias, ServicoCategorias } from "./categorias.ts";
import { RepositorioContas, ServicoContas } from "./contas.ts";
import { RepositorioDividas, ServicoDividas } from "./dividas.ts";
import { RepositorioLancamentos, ServicoLancamentos } from "./lancamentos.ts";
import { RepositorioOrcamento, ServicoOrcamento } from "./orcamento.ts";
import { RepositorioRecorrencias, ServicoRecorrencias } from "./recorrencias.ts";
import {
  ErroDosRelatorios,
  MENSAGEM_CATEGORIA_NAO_ENCONTRADA,
  MENSAGEM_CONTA_EM_OUTRA_MOEDA,
  MENSAGEM_CONTA_NAO_ENCONTRADA,
  ServicoRelatorios,
} from "./relatorios.ts";

const pastas: string[] = [];
const bancos: DatabaseSync[] = [];
afterEach(() => {
  for (const db of bancos.splice(0)) if (db.isOpen) db.close();
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true });
});

/** Os doze meses de lançamentos de teste: de novembro de 2025 a outubro de 2026. */
const MESES = Array.from({ length: 12 }, (_, i) => {
  const indice = 2025 * 12 + 10 + i;
  return `${Math.floor(indice / 12)}-${String((indice % 12) + 1).padStart(2, "0")}`;
});

/**
 * Banco migrado de verdade com as áreas do dinheiro como no `main.ts`, e um relógio que só anda
 * quando o teste manda. Hoje é sexta, 20/11/2026, meio-dia em São Paulo.
 */
function montar(agora = "2026-11-20T15:00:00.000Z") {
  const pasta = mkdtempSync(join(tmpdir(), "moductus-relatorios-"));
  pastas.push(pasta);
  const db = abrirBanco(pasta, { duravel: false });
  bancos.push(db);
  let ms = new Date(agora).getTime();
  const relogio = () => new Date(ms);
  const irPara = (instante: string) => {
    ms = new Date(instante).getTime();
  };
  const eventos: MudancaFinancas[] = [];
  const avisos = { mudou: (m: MudancaFinancas) => eventos.push(m) };
  const fuso = () => "America/Sao_Paulo";
  const contas = new ServicoContas(new RepositorioContas(db), { lerFuso: fuso }, avisos, { agora: relogio });
  const categorias = new ServicoCategorias(new RepositorioCategorias(db), avisos, { agora: relogio });
  const lancamentos = new ServicoLancamentos(
    new RepositorioLancamentos(db),
    { contas, categorias, lerFuso: fuso },
    avisos,
    { agora: relogio },
  );
  const dividas = new ServicoDividas(new RepositorioDividas(db), { lancamentos, lerFuso: fuso }, avisos, {
    agora: relogio,
  });
  const recorrencias = new ServicoRecorrencias(
    new RepositorioRecorrencias(db),
    { lerFuso: fuso, marcas: new RepositorioMarcasDosVigias(db, relogio) },
    avisos,
    { agora: relogio },
  );
  const orcamento = new ServicoOrcamento(
    new RepositorioOrcamento(db),
    { lancamentos, lerFuso: fuso },
    avisos,
    {
      agora: relogio,
    },
  );
  const relatorios = new ServicoRelatorios(
    { lancamentos, categorias, contas, dividas, recorrencias, orcamento, lerFuso: fuso },
    { agora: relogio },
  );
  return { db, relatorios, lancamentos, contas, categorias, dividas, recorrencias, orcamento, irPara };
}

/**
 * Um ano de vida financeira, mês a mês (`i` de 0 a 11): salário, mercado no débito e no cartão,
 * feira em Hortifruti (filha de Mercado), Uber nas corridas e no Uber Eats, cinema e a
 * transferência para a poupança. Por fora: uma viagem só em agosto, um gasto em dólar e um
 * lançamento apagado em outubro.
 */
function comUmAno() {
  const m = montar();
  const itau = m.contas.criarConta({ nome: "Itaú", tipo: "corrente" });
  const poupanca = m.contas.criarConta({ nome: "Poupança", tipo: "poupanca" });
  const nubank = m.contas.criarConta({
    nome: "Nubank",
    tipo: "cartao",
    diaFechamento: 15,
    diaVencimento: 22,
    contaPagamentoId: itau.id,
  });
  const wise = m.contas.criarConta({ nome: "Wise", tipo: "corrente", moeda: "USD" });
  const hortifruti = m.categorias.criarCategoria({
    nome: "Hortifruti",
    tipo: "gasto",
    categoriaPaiId: "mercado",
  });
  const lancar = (
    contaId: string,
    data: string,
    valorCentavos: number,
    categoriaId: string,
    descricao: string,
  ) => m.lancamentos.lancar({ contaId, data, descricao, valorCentavos, categoriaId });
  MESES.forEach((mes, i) => {
    lancar(itau.id, `${mes}-05`, 500_000, "salario", "Salário ACME");
    lancar(itau.id, `${mes}-05`, -(40_000 + i * 1_000), "mercado", "Supermercado Pão de Açúcar");
    lancar(itau.id, `${mes}-20`, -15_000, "mercado", "Atacadão");
    lancar(itau.id, `${mes}-12`, -(8_000 + i * 100), hortifruti.id, "Feira da rua");
    lancar(itau.id, `${mes}-08`, -12_000, "transporte", "Uber *Trip");
    lancar(itau.id, `${mes}-15`, -4_500, "restaurantes", "Uber Eats");
    lancar(itau.id, `${mes}-25`, -6_000, "lazer", "Cinema");
    lancar(nubank.id, `${mes}-18`, -20_000, "mercado", "Mercado no cartão");
    m.lancamentos.transferir({
      deContaId: itau.id,
      paraContaId: poupanca.id,
      data: `${mes}-06`,
      valorCentavos: 100_000,
    });
  });
  lancar(itau.id, "2026-08-10", -150_000, "viagens", "Passagem aérea");
  lancar(wise.id, "2026-10-10", -1_000, "mercado", "Whole Foods");
  const [apagado] = lancar(itau.id, "2026-10-11", -99_999, "mercado", "Lançado por engano");
  m.lancamentos.apagarLancamento({ id: apagado!.id });
  return { ...m, itau, poupanca, nubank, wise, hortifruti };
}

/** Mercado no mês `i`: o supermercado, o atacadão, a feira (filha) e o cartão. */
const mercadoNoMes = (i: number) => 40_000 + i * 1_000 + 15_000 + 8_000 + i * 100 + 20_000;

describe("resumo do mês", () => {
  test("o saldo de hoje de cada conta ativa; o total em real fica fora dos cartões e da outra moeda", () => {
    const m = montar();
    const itau = m.contas.criarConta({ nome: "Itaú", tipo: "corrente", saldoInicialCentavos: 100_000 });
    const poupanca = m.contas.criarConta({ nome: "Poupança", tipo: "poupanca" });
    const nubank = m.contas.criarConta({
      nome: "Nubank",
      tipo: "cartao",
      diaFechamento: 15,
      diaVencimento: 22,
      contaPagamentoId: itau.id,
    });
    const wise = m.contas.criarConta({
      nome: "Wise",
      tipo: "corrente",
      moeda: "USD",
      saldoInicialCentavos: 1_000,
    });
    const antiga = m.contas.criarConta({ nome: "Antiga", tipo: "corrente", saldoInicialCentavos: 50_000 });
    m.contas.definirConta({ id: antiga.id, ativa: false });
    m.lancamentos.transferir({
      deContaId: itau.id,
      paraContaId: poupanca.id,
      data: "2026-11-06",
      valorCentavos: 30_000,
    });
    m.lancamentos.lancar({
      contaId: nubank.id,
      data: "2026-11-10",
      descricao: "Farmácia",
      valorCentavos: -5_000,
    });
    const resumo = m.relatorios.resumo({});
    expect(ResumoMes.safeParse(resumo).success).toBe(true);
    expect(resumo.contas).toEqual(
      m.contas.contas().map((c) => ({ contaId: c.id, moeda: c.moeda, saldoCentavos: c.saldoCentavos })),
    );
    expect(resumo.contas.map((c) => c.contaId)).toEqual(
      expect.arrayContaining([itau.id, poupanca.id, nubank.id, wise.id]),
    );
    expect(resumo.contas.some((c) => c.contaId === antiga.id)).toBe(false);
    // A transferência só troca de conta: R$ 700 + R$ 300; o cartão deve e a Wise é em dólar.
    expect(resumo).toMatchObject({ saldoCentavos: 100_000, contasNoSaldo: 2, cartoes: 1 });
    // Pagar a fatura sai do Itaú para o cartão: o saldo cai pelo que foi pago.
    const fatura = m.contas.faturas({ contaId: nubank.id })[0]!;
    m.contas.pagarFatura({ id: fatura.id, data: "2026-11-20" });
    expect(m.relatorios.resumo({}).saldoCentavos).toBe(95_000);
    expect(m.relatorios.resumo({}).contas.find((c) => c.contaId === nubank.id)?.saldoCentavos).toBe(0);
  });

  test("a fatura da vez é a fechada que ainda cobra; paga, a aberta que fecha primeiro, com a parcela dela", () => {
    const m = montar();
    const itau = m.contas.criarConta({ nome: "Itaú", tipo: "corrente" });
    const nubank = m.contas.criarConta({
      nome: "Nubank",
      tipo: "cartao",
      diaFechamento: 15,
      diaVencimento: 22,
      contaPagamentoId: itau.id,
    });
    const semCompra = m.contas.criarConta({
      nome: "Inter",
      tipo: "cartao",
      diaFechamento: 5,
      diaVencimento: 12,
      contaPagamentoId: itau.id,
    });
    // 10/11 cai na fatura que fechou em 15/11 (vence 22/11); a parcelada de 18/11 em 3 vezes, uma por
    // fatura, com a sobra do centavo na primeira (dezembro, janeiro e fevereiro).
    m.lancamentos.lancar({
      contaId: nubank.id,
      data: "2026-11-10",
      descricao: "Farmácia",
      valorCentavos: -5_000,
    });
    m.lancamentos.lancar({
      contaId: nubank.id,
      data: "2026-11-18",
      descricao: "Geladeira",
      valorCentavos: -30_001,
      parcelas: 3,
    });
    const antes = m.relatorios.resumo({});
    expect(ResumoMes.safeParse(antes).success).toBe(true);
    expect(antes.cartoes).toBe(2);
    expect(antes.faturas).toEqual([
      {
        contaId: nubank.id,
        moeda: "BRL",
        fatura: expect.objectContaining({
          mesReferencia: "2026-11",
          estado: "fechada",
          venceEm: "2026-11-22",
        }),
        quantiaCentavos: 5_000,
      },
    ]);
    expect(antes.faturaCentavos).toBe(5_000);
    const novembro = antes.faturas[0]!.fatura;
    m.contas.pagarFatura({ id: novembro.id, data: "2026-11-20" });
    const depois = m.relatorios.resumo({});
    expect(depois.faturas).toEqual([
      {
        contaId: nubank.id,
        moeda: "BRL",
        fatura: expect.objectContaining({
          mesReferencia: "2026-12",
          estado: "aberta",
          venceEm: "2026-12-22",
        }),
        quantiaCentavos: 10_001,
      },
    ]);
    // O cartão sem compra não tem fatura da vez, mas conta como cartão.
    expect(depois.faturas.some((f) => f.contaId === semCompra.id)).toBe(false);
    expect(depois.faturaCentavos).toBe(10_001);
  });

  test("o total do orçamento com a situação: gastou mais do que passou do mês é alerta; sem orçamento, nada", () => {
    const m = montar();
    const itau = m.contas.criarConta({ nome: "Itaú", tipo: "corrente" });
    expect(m.relatorios.resumo({}).orcamento).toBeNull();
    m.orcamento.definirOrcamento({ categoriaId: "mercado", mes: null, limiteCentavos: 120_000 });
    m.lancamentos.lancar({
      contaId: itau.id,
      data: "2026-11-10",
      descricao: "Atacadão",
      valorCentavos: -100_000,
      categoriaId: "mercado",
    });
    // R$ 1.000 de R$ 1.200 (83%) com 20 dos 30 dias (67%).
    expect(m.relatorios.resumo({}).orcamento).toEqual({
      limiteCentavos: 120_000,
      gastoCentavos: 100_000,
      percentual: 83,
      percentualDoMes: 67,
      situacao: "alerta",
    });
    expect(m.relatorios.resumo({ mes: "2026-10" }).orcamento).toMatchObject({
      gastoCentavos: 0,
      percentualDoMes: null,
      situacao: "ok",
    });
  });

  /**
   * Hoje é 20/11. Novembro: salário de R$ 5.000, mercado de R$ 1.000 e a parcela de 25/11 de uma
   * compra de outubro em 3 vezes (R$ 100), que já é lançamento do mês.
   */
  function comOResto() {
    const m = montar();
    const itau = m.contas.criarConta({ nome: "Itaú", tipo: "corrente" });
    const wise = m.contas.criarConta({ nome: "Wise", tipo: "corrente", moeda: "USD" });
    m.lancamentos.lancar({
      contaId: itau.id,
      data: "2026-11-05",
      descricao: "Salário",
      valorCentavos: 500_000,
    });
    m.lancamentos.lancar({
      contaId: itau.id,
      data: "2026-11-10",
      descricao: "Mercado",
      valorCentavos: -100_000,
    });
    m.lancamentos.lancar({
      contaId: itau.id,
      data: "2026-10-25",
      descricao: "Sofá",
      valorCentavos: -30_000,
      parcelas: 3,
    });
    const recorrente = (descricao: string, valorCentavos: number, regra: string, contaId?: string) =>
      m.recorrencias.criar({ descricao, valorCentavos, regra, ...(contaId ? { contaId } : {}) });
    recorrente("Aluguel", -250_000, "FREQ=MONTHLY;BYMONTHDAY=25");
    recorrente("Internet", -12_000, "FREQ=MONTHLY;BYMONTHDAY=10");
    recorrente("Gasolina", -14_860, "FREQ=MONTHLY;BYMONTHDAY=20");
    recorrente("Feira", -5_000, "FREQ=WEEKLY;BYDAY=SA");
    recorrente("Freela", 80_000, "FREQ=MONTHLY;BYMONTHDAY=28");
    recorrente("Academia", -5_000, "FREQ=MONTHLY;BYMONTHDAY=26", wise.id);
    const spotify = recorrente("Spotify", -1_990, "FREQ=MONTHLY;BYMONTHDAY=27");
    m.recorrencias.definir({ id: spotify.id, ativa: false });
    // A parcela de 21/11 do empréstimo ainda vence; o acordo de R$ 100 acaba na de 23/11.
    m.dividas.criar({
      nome: "Empréstimo pessoal",
      tipo: "emprestimo",
      saldoCentavos: 640_000,
      saldoEm: "2026-10-20",
      jurosMensalBp: 210,
      parcelaCentavos: 45_210,
      diaVencimento: 21,
    });
    m.dividas.criar({
      nome: "Acordo da loja",
      tipo: "emprestimo",
      saldoCentavos: 10_000,
      saldoEm: "2026-11-01",
      parcelaCentavos: 45_210,
      diaVencimento: 23,
    });
    m.dividas.criar({ nome: "Sem dia", tipo: "pessoal", saldoCentavos: 50_000, saldoEm: "2026-11-01" });
    return m;
  }

  test("sobra prevista: as recorrentes de hoje ao fim do mês e as parcelas de dívida que ainda vencem", () => {
    const { relatorios } = comOResto();
    const resumo = relatorios.resumo({});
    expect(ResumoMes.safeParse(resumo).success).toBe(true);
    // A parcela do sofá já está na sobra: R$ 5.000 − R$ 1.000 − R$ 100.
    expect(resumo.totais.sobraCentavos).toBe(390_000);
    // Saem: gasolina (hoje), aluguel, duas feiras (21 e 28), a parcela do empréstimo e o acordo inteiro.
    // Fora: a internet (dia 10, já foi), o Spotify pausado, a academia em dólar e a dívida sem dia.
    const aVencer = 14_860 + 250_000 + 2 * 5_000 + 45_210 + 10_000;
    expect(resumo.sobraPrevista).toEqual({
      sobraCentavos: 390_000 + 80_000 - aVencer,
      entradasPrevistasCentavos: 80_000,
      aVencerCentavos: aVencer,
    });
  });

  test("mês que vem prevê o mês inteiro, com a dívida que já acabou fora; mês que passou é a sobra", () => {
    const { relatorios } = comOResto();
    const dezembro = relatorios.resumo({ mes: "2026-12" });
    // Dezembro: a parcela do sofá de 25/12 é o único lançamento; o acordo acabou em novembro.
    expect(dezembro.totais.sobraCentavos).toBe(-10_000);
    const aVencer = 250_000 + 12_000 + 14_860 + 4 * 5_000 + 45_210;
    expect(dezembro.sobraPrevista).toEqual({
      sobraCentavos: -10_000 + 80_000 - aVencer,
      entradasPrevistasCentavos: 80_000,
      aVencerCentavos: aVencer,
    });
    const outubro = relatorios.resumo({ mes: "2026-10" });
    expect(outubro.sobraPrevista).toEqual({
      sobraCentavos: outubro.totais.sobraCentavos,
      entradasPrevistasCentavos: 0,
      aVencerCentavos: 0,
    });
  });

  test("sem recorrente nem dívida, a sobra prevista é a sobra", () => {
    const m = montar();
    const itau = m.contas.criarConta({ nome: "Itaú", tipo: "corrente" });
    m.lancamentos.lancar({
      contaId: itau.id,
      data: "2026-11-05",
      descricao: "Salário",
      valorCentavos: 500_000,
    });
    m.lancamentos.lancar({
      contaId: itau.id,
      data: "2026-11-25",
      descricao: "Mercado",
      valorCentavos: -80_000,
    });
    expect(m.relatorios.resumo({}).sobraPrevista).toEqual({
      sobraCentavos: 420_000,
      entradasPrevistasCentavos: 0,
      aVencerCentavos: 0,
    });
  });
});

describe("sobra prevista conciliada com os lançamentos", () => {
  const OUTUBRO = "2026-10-01T15:00:00.000Z";
  const HOJE = "2026-11-20T15:00:00.000Z";

  /** Hoje é 20/11; a recorrente criada em 1º/10 (`irPara(OUTUBRO)`) já tem as datas de outubro e novembro. */
  function comItau() {
    const m = montar();
    const itau = m.contas.criarConta({ nome: "Itaú", tipo: "corrente" });
    const apartamento = m.categorias.criarCategoria({ nome: "Apartamento", tipo: "gasto" });
    const corpo = m.categorias.criarCategoria({ nome: "Corpo", tipo: "gasto" });
    const recorrente = (descricao: string, valorCentavos: number, regra: string, categoriaId?: string) =>
      m.recorrencias.criar({
        descricao,
        valorCentavos,
        regra,
        contaId: itau.id,
        ...(categoriaId ? { categoriaId } : {}),
      });
    const lancar = (data: string, descricao: string, valorCentavos: number, categoriaId?: string) =>
      m.lancamentos.lancar({
        contaId: itau.id,
        data,
        descricao,
        valorCentavos,
        ...(categoriaId ? { categoriaId } : {}),
      });
    return { ...m, apartamento, corpo, recorrente, lancar };
  }

  test("a recorrente lançada hoje não conta de novo (o caso do aluguel do dia 20 pago no dia 20)", () => {
    const m = montar();
    const itau = m.contas.criarConta({ nome: "Itaú", tipo: "corrente" });
    m.lancamentos.lancar({
      contaId: itau.id,
      data: "2026-11-05",
      descricao: "Salário",
      valorCentavos: 500_000,
    });
    m.recorrencias.criar({
      descricao: "Aluguel",
      valorCentavos: -250_000,
      regra: "FREQ=MONTHLY;BYMONTHDAY=20",
      contaId: itau.id,
    });
    expect(m.relatorios.resumo({}).sobraPrevista).toEqual({
      sobraCentavos: 250_000,
      entradasPrevistasCentavos: 0,
      aVencerCentavos: 250_000,
    });
    m.lancamentos.lancar({
      contaId: itau.id,
      data: "2026-11-20",
      descricao: "Aluguel",
      valorCentavos: -250_000,
    });
    const resumo = m.relatorios.resumo({});
    expect(resumo.totais.sobraCentavos).toBe(250_000);
    expect(resumo.sobraPrevista).toEqual({
      sobraCentavos: 250_000,
      entradasPrevistasCentavos: 0,
      aVencerCentavos: 0,
    });
  });

  test("paga antes do dia, pela descrição ou pela categoria com o valor perto; a vencida sem lançamento continua", () => {
    const m = comItau();
    m.irPara(OUTUBRO);
    m.recorrente("Condomínio", -80_000, "FREQ=MONTHLY;BYMONTHDAY=25");
    m.recorrente("Aluguel", -250_000, "FREQ=MONTHLY;BYMONTHDAY=28", m.apartamento.id);
    m.recorrente("Internet", -12_000, "FREQ=MONTHLY;BYMONTHDAY=10");
    m.irPara(HOJE);
    // O condomínio do dia 25 foi pago no dia 18, com a descrição do extrato (sem o número, a mesma); o aluguel do dia 28, no
    // dia 19, por um PIX na categoria dele e R$ 50 abaixo (2%). A internet do dia 10 não veio.
    m.lancar("2026-11-18", "CONDOMINIO 4471", -80_000);
    m.lancar("2026-11-19", "PIX JOAO PROPRIETARIO", -245_000, m.apartamento.id);
    // Na mesma categoria, mas longe do valor: não paga nada.
    m.lancar("2026-11-19", "IPTU", -60_000, m.apartamento.id);
    const sobra = -80_000 - 245_000 - 60_000;
    expect(m.relatorios.resumo({}).sobraPrevista).toEqual({
      sobraCentavos: sobra - 12_000,
      entradasPrevistasCentavos: 0,
      aVencerCentavos: 12_000,
    });
  });

  test("a entrada adiantada (salário do dia 5 no dia 4) já é a do mês; cada lançamento paga uma data só", () => {
    const m = comItau();
    m.irPara(OUTUBRO);
    m.recorrente("Salário", 500_000, "FREQ=MONTHLY;BYMONTHDAY=5");
    m.recorrente("Academia", -10_000, "FREQ=MONTHLY;BYMONTHDAY=15", m.corpo.id);
    m.recorrente("Pilates", -10_000, "FREQ=MONTHLY;BYMONTHDAY=15", m.corpo.id);
    m.irPara(HOJE);
    m.lancar("2026-11-04", "Salário", 500_000);
    // Um pagamento na categoria e no valor das duas: paga uma, e a outra segue a vencer.
    m.lancar("2026-11-15", "DEBITO AUTOMATICO", -10_000, m.corpo.id);
    expect(m.relatorios.resumo({}).sobraPrevista).toEqual({
      sobraCentavos: 500_000 - 10_000 - 10_000,
      entradasPrevistasCentavos: 0,
      aVencerCentavos: 10_000,
    });
    // O salário de outubro, pago no dia 5 de outubro, não paga o de novembro.
    const outra = comItau();
    outra.irPara(OUTUBRO);
    outra.recorrente("Salário", 500_000, "FREQ=MONTHLY;BYMONTHDAY=5");
    outra.irPara(HOJE);
    outra.lancar("2026-10-05", "Salário", 500_000);
    expect(outra.relatorios.resumo({}).sobraPrevista).toEqual({
      sobraCentavos: 500_000,
      entradasPrevistasCentavos: 500_000,
      aVencerCentavos: 0,
    });
  });

  test("o atrasado até 5 dias paga a data que venceu; com 6 dias, não paga", () => {
    const m = comItau();
    m.irPara(OUTUBRO);
    m.recorrente("Aluguel", -250_000, "FREQ=MONTHLY;BYMONTHDAY=20");
    m.irPara("2026-11-22T15:00:00.000Z");
    // O de outubro, pago no dia 21/10, e o de novembro, no dia 21/11: um dia de atraso cada.
    m.lancar("2026-10-21", "Aluguel", -250_000);
    m.lancar("2026-11-21", "Aluguel", -250_000);
    expect(m.relatorios.resumo({}).sobraPrevista).toEqual({
      sobraCentavos: -250_000,
      entradasPrevistasCentavos: 0,
      aVencerCentavos: 0,
    });

    const tarde = comItau();
    tarde.irPara(OUTUBRO);
    tarde.recorrente("Aluguel", -250_000, "FREQ=MONTHLY;BYMONTHDAY=20");
    tarde.irPara("2026-11-27T15:00:00.000Z");
    tarde.lancar("2026-11-26", "Aluguel", -250_000);
    expect(tarde.relatorios.resumo({}).sobraPrevista).toEqual({
      sobraCentavos: -500_000,
      entradasPrevistasCentavos: 0,
      aVencerCentavos: 250_000,
    });
  });

  test("o pagamento na janela da data de antes do mês não paga a do mês, mesmo mais perto dela", () => {
    const m = comItau();
    m.irPara(OUTUBRO);
    m.recorrente("Feira", -5_000, "FREQ=WEEKLY;BYDAY=SA");
    m.irPara(HOJE);
    // 5/11 está na janela de 31/10 (até 5/11), não na de 7/11, que é mais perto: as quatro de
    // novembro (7, 14, 21 e 28) seguem previstas.
    m.lancar("2026-11-05", "Feira", -5_000);
    expect(m.relatorios.resumo({}).sobraPrevista).toEqual({
      sobraCentavos: -5_000 - 4 * 5_000,
      entradasPrevistasCentavos: 0,
      aVencerCentavos: 4 * 5_000,
    });
  });
});

describe("sobra prevista: janelas que não se cruzam", () => {
  /** O aluguel de R$ 2.500 no dia 20, na conta do Itaú. */
  const ALUGUEL = { descricao: "Aluguel", valorCentavos: -250_000, regra: "FREQ=MONTHLY;BYMONTHDAY=20" };

  function noDia(agora: string) {
    const m = montar(agora);
    const itau = m.contas.criarConta({ nome: "Itaú", tipo: "corrente" });
    const lancar = (data: string, descricao: string, valorCentavos: number, extra: object = {}) =>
      m.lancamentos.lancar({ contaId: itau.id, data, descricao, valorCentavos, ...extra });
    const aVencer = () => m.relatorios.resumo({}).sobraPrevista.aVencerCentavos;
    return { ...m, itau, lancar, aVencer };
  }

  test("criada depois do mês passado: o aluguel de 20/11 não paga o de 20/12", () => {
    const m = noDia("2026-12-05T15:00:00.000Z");
    m.lancar("2026-11-20", "Aluguel", -250_000);
    m.recorrencias.criar({ ...ALUGUEL, contaId: m.itau.id });
    expect(m.aVencer()).toBe(250_000);
  });

  test("a sugestão aceita da série de setembro a novembro prevê dezembro", () => {
    const m = noDia("2026-12-05T15:00:00.000Z");
    for (const d of ["2026-09-20", "2026-10-20", "2026-11-20"]) m.lancar(d, "Aluguel", -250_000);
    const [sugestao] = m.recorrencias.sugestoes();
    m.recorrencias.aceitar({ chave: sugestao!.chave });
    expect(m.aVencer()).toBe(250_000);
  });

  test("pago com um dia de atraso em outubro e novembro: dezembro continua previsto", () => {
    const m = noDia("2026-11-05T15:00:00.000Z");
    m.recorrencias.criar({ ...ALUGUEL, contaId: m.itau.id });
    m.lancar("2026-10-21", "Aluguel", -250_000);
    m.irPara("2026-12-05T15:00:00.000Z");
    m.lancar("2026-11-21", "Aluguel", -250_000);
    expect(m.aVencer()).toBe(250_000);
  });

  test("em março, o de 20/02 (fevereiro de 28 dias) não paga o de 20/03", () => {
    const m = noDia("2027-03-05T15:00:00.000Z");
    m.lancar("2027-02-20", "Aluguel", -250_000);
    m.recorrencias.criar({ ...ALUGUEL, contaId: m.itau.id });
    expect(m.aVencer()).toBe(250_000);
  });

  test("a data que caiu na pausa não vira vencida ao retomar; o COUNT desconta o que passou", () => {
    const m = noDia("2026-10-01T15:00:00.000Z");
    const academia = m.recorrencias.criar({
      descricao: "Academia",
      valorCentavos: -10_000,
      regra: "FREQ=MONTHLY;BYMONTHDAY=10;COUNT=6",
      contaId: m.itau.id,
    });
    m.irPara("2026-11-01T15:00:00.000Z");
    m.recorrencias.definir({ id: academia.id, ativa: false });
    m.irPara("2026-11-15T15:00:00.000Z");
    const retomada = m.recorrencias.definir({ id: academia.id, ativa: true });
    // Ficaram para trás 10/10 e 10/11: a próxima é 10/12, e das 6 vezes faltam 4.
    expect(retomada.proximaEm).toBe("2026-12-10");
    expect(retomada.regra).toBe("FREQ=MONTHLY;BYMONTHDAY=10;COUNT=4");
    m.irPara("2026-11-20T15:00:00.000Z");
    expect(m.aVencer()).toBe(0);
  });

  test("duas da mesma categoria e valor, uma presa à conta: cada lançamento paga a da descrição dele", () => {
    const m = noDia("2026-10-01T15:00:00.000Z");
    const nubank = m.contas.criarConta({ nome: "Nubank", tipo: "corrente" });
    const corpo = m.categorias.criarCategoria({ nome: "Corpo", tipo: "gasto" });
    const comum = { valorCentavos: -10_000, regra: "FREQ=MONTHLY;BYMONTHDAY=10", categoriaId: corpo.id };
    m.recorrencias.criar({ descricao: "Academia", ...comum });
    m.recorrencias.criar({ descricao: "Pilates", ...comum, contaId: nubank.id });
    m.irPara("2026-11-20T15:00:00.000Z");
    m.lancamentos.lancar({
      contaId: nubank.id,
      data: "2026-11-10",
      descricao: "Pilates",
      valorCentavos: -10_000,
      categoriaId: corpo.id,
    });
    m.lancar("2026-11-10", "Academia", -10_000, { categoriaId: corpo.id });
    expect(m.aVencer()).toBe(0);
  });

  test("anual: um gasto qualquer do ano na categoria não paga o seguro", () => {
    const m = noDia("2026-03-01T15:00:00.000Z");
    const carro = m.categorias.criarCategoria({ nome: "Carro", tipo: "gasto" });
    m.recorrencias.criar({
      descricao: "Seguro do carro",
      valorCentavos: -120_000,
      regra: "FREQ=YEARLY",
      comecaEm: "2026-03-10",
      categoriaId: carro.id,
      contaId: m.itau.id,
    });
    m.lancar("2026-03-10", "Seguro do carro", -120_000, { categoriaId: carro.id });
    m.irPara("2027-03-01T15:00:00.000Z");
    m.lancar("2026-09-14", "Oficina", -115_000, { categoriaId: carro.id });
    expect(m.aVencer()).toBe(120_000);
  });

  test("semanal pago dois dias depois, toda semana: só a última do mês fica prevista", () => {
    const m = noDia("2026-10-01T15:00:00.000Z");
    m.recorrencias.criar({
      descricao: "Diarista",
      valorCentavos: -15_000,
      regra: "FREQ=WEEKLY;BYDAY=WE",
      contaId: m.itau.id,
    });
    m.irPara("2026-11-20T15:00:00.000Z");
    const sextas = [
      "2026-10-09",
      "2026-10-16",
      "2026-10-23",
      "2026-10-30",
      "2026-11-06",
      "2026-11-13",
      "2026-11-20",
    ];
    for (const d of sextas) m.lancar(d, "Diarista", -15_000);
    // Quartas de novembro: 4, 11 e 18 pagas na sexta; falta a de 25.
    expect(m.aVencer()).toBe(15_000);
  });

  test("último dia do mês: novembro pago em 02/12 não paga o de dezembro", () => {
    const m = noDia("2026-09-01T15:00:00.000Z");
    m.recorrencias.criar({
      descricao: "Energia",
      valorCentavos: -30_000,
      regra: "FREQ=MONTHLY;BYMONTHDAY=-1",
      contaId: m.itau.id,
    });
    m.lancar("2026-09-30", "Energia", -30_000);
    m.lancar("2026-10-31", "Energia", -30_000);
    m.irPara("2026-12-10T15:00:00.000Z");
    m.lancar("2026-12-02", "Energia", -30_000);
    expect(m.aVencer()).toBe(30_000);
  });

  test("pago sempre dois dias depois, de julho a novembro: o atraso não anda até dezembro", () => {
    const m = noDia("2026-07-01T15:00:00.000Z");
    m.recorrencias.criar({ ...ALUGUEL, contaId: m.itau.id });
    for (const d of ["2026-07-22", "2026-08-22", "2026-09-22", "2026-10-22", "2026-11-22"]) {
      m.lancar(d, "Aluguel", -250_000);
    }
    m.irPara("2026-12-05T15:00:00.000Z");
    expect(m.aVencer()).toBe(250_000);

    const sem = noDia("2026-07-01T15:00:00.000Z");
    sem.recorrencias.criar({ ...ALUGUEL, contaId: sem.itau.id });
    for (const d of ["2026-10-22", "2026-11-22"]) sem.lancar(d, "Aluguel", -250_000);
    sem.irPara("2026-12-05T15:00:00.000Z");
    expect(sem.aVencer()).toBe(250_000);
  });
});

describe("quanto gastei com X", () => {
  test("mercado em outubro soma a categoria e as filhas, no débito e no cartão; dólar e lixeira ficam fora", () => {
    const { relatorios, hortifruti } = comUmAno();
    const outubro = { inicio: "2026-10-01", fim: "2026-10-31" };

    const mercado = relatorios.gastoCom({ categoriaId: "mercado", ...outubro });
    expect(GastoCom.parse(mercado)).toEqual(mercado);
    expect(mercado).toEqual({
      ...outubro,
      categoriaId: "mercado",
      texto: null,
      gastoCentavos: 51_000 + 15_000 + 9_100 + 20_000,
      lancamentos: 4,
      porMes: [{ mes: "2026-10", gastoCentavos: 95_100 }],
    });
    expect(mercado.gastoCentavos).toBe(mercadoNoMes(11));
    // A filha sozinha é só ela.
    expect(relatorios.gastoCom({ categoriaId: hortifruti.id, ...outubro }).gastoCentavos).toBe(9_100);
  });

  test("no ano, o mês a mês traz cada mês do período, os sem gasto em zero", () => {
    const { relatorios } = comUmAno();
    const ano = relatorios.gastoCom({ categoriaId: "mercado", inicio: "2025-11-01", fim: "2026-10-31" });
    expect(ano.porMes.map((p) => p.mes)).toEqual(MESES);
    expect(ano.porMes.map((p) => p.gastoCentavos)).toEqual(MESES.map((_, i) => mercadoNoMes(i)));
    expect(ano.gastoCentavos).toBe(1_068_600);
    expect(ano.lancamentos).toBe(48);

    const comeco = relatorios.gastoCom({ categoriaId: "mercado", inicio: "2025-09-15", fim: "2025-12-31" });
    expect(comeco.porMes).toEqual([
      { mes: "2025-09", gastoCentavos: 0 },
      { mes: "2025-10", gastoCentavos: 0 },
      { mes: "2025-11", gastoCentavos: mercadoNoMes(0) },
      { mes: "2025-12", gastoCentavos: mercadoNoMes(1) },
    ]);
  });

  test("por texto sem acento nem caixa, por conta, e sem filtro é o gasto todo dos resumos", () => {
    const { relatorios, lancamentos, nubank } = comUmAno();
    const ano = { inicio: "2025-11-01", fim: "2026-10-31" };

    const uber = relatorios.gastoCom({ texto: "  úBER ", ...ano });
    expect(uber.gastoCentavos).toBe(12 * (12_000 + 4_500));
    expect(uber.lancamentos).toBe(24);
    expect(uber.categoriaId).toBeNull();
    // Texto e categoria juntos: só as corridas.
    expect(relatorios.gastoCom({ texto: "uber", categoriaId: "transporte", ...ano }).gastoCentavos).toBe(
      12 * 12_000,
    );

    const cartao = relatorios.gastoCom({ contaId: nubank.id, ...ano });
    expect(cartao.gastoCentavos).toBe(12 * 20_000);
    expect(new Set(cartao.porMes.map((p) => p.gastoCentavos))).toEqual(new Set([20_000]));

    // Sem filtro: as saídas em real dos resumos, sem transferência nem dólar.
    const tudo = relatorios.gastoCom(ano);
    const saidas = MESES.map((mes) => lancamentos.resumo({ mes }).totais.saidasCentavos);
    expect(tudo.porMes.map((p) => p.gastoCentavos)).toEqual(saidas);
    expect(tudo.gastoCentavos).toBe(saidas.reduce((a, b) => a + b, 0));
  });

  test("categoria ou conta que não existe é erro, não zero", () => {
    const { relatorios } = comUmAno();
    const periodo = { inicio: "2026-10-01", fim: "2026-10-31" };
    expect(() => relatorios.gastoCom({ categoriaId: "01KA00000000000000000000ZZ", ...periodo })).toThrow(
      new ErroDosRelatorios(MENSAGEM_CATEGORIA_NAO_ENCONTRADA),
    );
    expect(() => relatorios.gastoCom({ contaId: "01KA00000000000000000000ZZ", ...periodo })).toThrow(
      new ErroDosRelatorios(MENSAGEM_CONTA_NAO_ENCONTRADA),
    );
  });

  test("conta em outra moeda é erro legível, não um zero que parece resposta", () => {
    const { relatorios, wise } = comUmAno();
    expect(() => relatorios.gastoCom({ contaId: wise.id, inicio: "2026-10-01", fim: "2026-10-31" })).toThrow(
      new ErroDosRelatorios(MENSAGEM_CONTA_EM_OUTRA_MOEDA("USD")),
    );
  });

  test("categoria e conta arquivadas ainda respondem pelo que gastaram", () => {
    const { relatorios, categorias, contas, nubank, hortifruti } = comUmAno();
    const outubro = { inicio: "2026-10-01", fim: "2026-10-31" };
    categorias.definirCategoria({ id: hortifruti.id, arquivada: true });
    contas.definirConta({ id: nubank.id, ativa: false });
    expect(relatorios.gastoCom({ categoriaId: hortifruti.id, ...outubro }).gastoCentavos).toBe(9_100);
    expect(relatorios.gastoCom({ contaId: nubank.id, ...outubro }).gastoCentavos).toBe(20_000);
    // A mãe continua somando a filha arquivada.
    expect(relatorios.gastoCom({ categoriaId: "mercado", ...outubro }).gastoCentavos).toBe(mercadoNoMes(11));
  });
});

describe("relatório do mês", () => {
  test("outubro contra os três anteriores, com os totais do resumo e a ordem pelo gasto do mês", () => {
    const { relatorios, lancamentos, hortifruti } = comUmAno();
    const relatorio = relatorios.relatorio({ mes: "2026-10" });
    expect(RelatorioMes.parse(relatorio)).toEqual(relatorio);
    expect(relatorio.anteriores).toEqual(["2026-09", "2026-08", "2026-07"]);
    expect(relatorio.totais).toEqual({
      moeda: "BRL",
      entradasCentavos: 500_000,
      saidasCentavos: 51_000 + 15_000 + 9_100 + 12_000 + 4_500 + 6_000 + 20_000,
      sobraCentavos: 500_000 - 117_600,
      lancamentosEntrada: 1,
      lancamentosSaida: 7,
    });
    expect(relatorio.totaisAnteriores).toEqual(
      relatorio.anteriores.map((mes) => lancamentos.resumo({ mes }).totais),
    );
    // Agosto teve a viagem.
    expect(relatorio.totaisAnteriores[1]?.saidasCentavos).toBe(115_400 + 150_000);

    expect(relatorio.linhas.map((l) => l.categoriaId)).toEqual([
      "mercado",
      "transporte",
      hortifruti.id,
      "lazer",
      "restaurantes",
      // Só gastou antes: depois das do mês.
      "viagens",
    ]);
    expect(relatorio.linhas[0]).toEqual({
      categoriaId: "mercado",
      gastoCentavos: mercadoNoMes(11),
      anterioresCentavos: [mercadoNoMes(10), mercadoNoMes(9), mercadoNoMes(8)],
    });
    expect(relatorio.linhas.at(-1)).toEqual({
      categoriaId: "viagens",
      gastoCentavos: 0,
      anterioresCentavos: [0, 150_000, 0],
    });
  });

  test("cada número do relatório bate com o quanto gastei para a mesma categoria e mês", () => {
    const { relatorios } = comUmAno();
    const relatorio = relatorios.relatorio({ mes: "2026-10" });
    const meses = [relatorio.mes, ...relatorio.anteriores];
    for (const linha of relatorio.linhas) {
      const numeros = [linha.gastoCentavos, ...linha.anterioresCentavos];
      meses.forEach((mes, i) => {
        const fim = `${mes}-${mes === "2026-09" ? "30" : "31"}`;
        const pergunta = relatorios.gastoCom({ categoriaId: linha.categoriaId!, inicio: `${mes}-01`, fim });
        expect([linha.categoriaId, mes, pergunta.gastoCentavos]).toEqual([
          linha.categoriaId,
          mes,
          numeros[i],
        ]);
      });
    }
  });

  test("sem mês, o de hoje no fuso; os anteriores atravessam a virada do ano", () => {
    const { relatorios, irPara } = comUmAno();
    expect(relatorios.relatorio().anteriores).toEqual(["2026-10", "2026-09", "2026-08"]);
    // 01/12 às 01:00 UTC ainda é 30/11 em São Paulo.
    irPara("2026-12-01T01:00:00.000Z");
    expect(relatorios.relatorio().mes).toBe("2026-11");
    const fevereiro = relatorios.relatorio({ mes: "2026-02" });
    expect(fevereiro.anteriores).toEqual(["2026-01", "2025-12", "2025-11"]);
    expect(fevereiro.linhas[0]?.anterioresCentavos).toEqual([
      mercadoNoMes(2),
      mercadoNoMes(1),
      mercadoNoMes(0),
    ]);
    // Antes do primeiro lançamento, os meses vêm zerados.
    const comeco = relatorios.relatorio({ mes: "2025-11" });
    expect(comeco.totaisAnteriores.map((t) => t.saidasCentavos)).toEqual([0, 0, 0]);
    expect(comeco.linhas[0]?.anterioresCentavos).toEqual([0, 0, 0]);
  });
});

describe("o que vence em até 3 dias", () => {
  /**
   * Sobre o ano de lançamentos (as faturas passadas do Nubank sem pagamento já venceram), de hoje,
   * 20/11, a 23/11: a fatura do Nubank (a compra de 18/10), outra no C6 que vence 23/11, uma no XP
   * que vence 24/11 e uma do Inter só com estorno; três dívidas com parcela no período e duas fora;
   * recorrentes de saída, uma em dólar, uma de entrada e uma fora do período.
   */
  function comVencimentos() {
    const m = comUmAno();
    const cartao = (nome: string, diaFechamento: number, diaVencimento: number) =>
      m.contas.criarConta({
        nome,
        tipo: "cartao",
        diaFechamento,
        diaVencimento,
        contaPagamentoId: m.itau.id,
      });
    const c6 = cartao("C6", 13, 23);
    const xp = cartao("XP", 14, 24);
    const inter = cartao("Inter", 12, 21);
    m.lancamentos.lancar({ contaId: c6.id, data: "2026-11-02", descricao: "Loja", valorCentavos: -30_000 });
    m.lancamentos.lancar({
      contaId: xp.id,
      data: "2026-11-03",
      descricao: "Livraria",
      valorCentavos: -7_000,
    });
    m.lancamentos.lancar({
      contaId: inter.id,
      data: "2026-11-02",
      descricao: "Estorno",
      valorCentavos: 5_000,
      categoriaId: "reembolsos",
    });
    const divida = (
      nome: string,
      saldoCentavos: number,
      parcelaCentavos: number | null,
      dia: number | null,
    ) =>
      m.dividas.criar({
        nome,
        tipo: "emprestimo",
        saldoCentavos,
        saldoEm: "2026-11-01",
        parcelaCentavos,
        diaVencimento: dia,
      });
    // O saldo é de 20/10: a parcela de 21/10 passou sem registro, e a de 21/11 ainda vence.
    const emprestimo = m.dividas.criar({
      nome: "Empréstimo pessoal",
      tipo: "emprestimo",
      saldoCentavos: 640_000,
      saldoEm: "2026-10-20",
      jurosMensalBp: 210,
      parcelaCentavos: 45_210,
      diaVencimento: 21,
    });
    const acordo = divida("Acordo da loja", 10_000, 45_210, 23);
    const irmao = divida("Empréstimo do irmão", 30_000, null, 22);
    divida("Financiamento", 900_000, 80_000, 25);
    divida("Sem dia", 50_000, 5_000, null);
    const recorrente = (descricao: string, valorCentavos: number, dia: number, contaId?: string) =>
      m.recorrencias.criar({
        descricao,
        valorCentavos,
        regra: `FREQ=MONTHLY;BYMONTHDAY=${dia}`,
        ...(contaId ? { contaId } : {}),
      });
    const internet = recorrente("Internet", -12_000, 20);
    const spotify = recorrente("Spotify", -1_990, 23, m.wise.id);
    recorrente("Salário", 500_000, 21);
    const aluguel = recorrente("Aluguel", -250_000, 24);
    const faturaDe = (contaId: string) =>
      m.contas.faturas({ contaId }).find((f) => f.mesReferencia === "2026-11")!;
    return { ...m, c6, xp, emprestimo, acordo, irmao, internet, spotify, aluguel, faturaDe };
  }

  test("fatura sem pagamento, parcela e recorrente de saída, do mais próximo ao mais distante", () => {
    const { relatorios, contas, nubank, c6, wise, emprestimo, acordo, irmao, internet, spotify, faturaDe } =
      comVencimentos();
    const fatura = (cartao: { id: string; nome: string }, valorCentavos: number) => ({
      tipo: "fatura",
      itemId: faturaDe(cartao.id).id,
      descricao: `Fatura do ${cartao.nome}`,
      venceEm: faturaDe(cartao.id).venceEm,
      valorCentavos,
      moeda: "BRL",
      contaId: cartao.id,
    });
    const parcela = (d: { id: string; nome: string }, venceEm: string, valorCentavos: number) => ({
      tipo: "divida",
      itemId: d.id,
      descricao: d.nome,
      venceEm,
      valorCentavos,
      moeda: "BRL",
      contaId: null,
    });

    contas.pagarFatura({ id: faturaDe(c6.id).id });
    const vencimentos = relatorios.vencimentos();
    expect(Vencimentos.parse(vencimentos)).toEqual(vencimentos);
    const esperados = [
      {
        tipo: "recorrente",
        itemId: internet.id,
        descricao: "Internet",
        venceEm: "2026-11-20",
        valorCentavos: 12_000,
        moeda: "BRL",
        contaId: null,
      },
      parcela(emprestimo, "2026-11-21", 45_210),
      // Sem parcela, o saldo todo.
      parcela(irmao, "2026-11-22", 30_000),
      // Só a compra de 18/10: as faturas passadas sem pagamento não vencem mais.
      fatura(nubank, 20_000),
      // A última parcela é o que sobrou do saldo.
      parcela(acordo, "2026-11-23", 10_000),
      {
        tipo: "recorrente",
        itemId: spotify.id,
        descricao: "Spotify",
        venceEm: "2026-11-23",
        valorCentavos: 1_990,
        moeda: "USD",
        contaId: wise.id,
      },
    ];
    expect(vencimentos.itens).toEqual(esperados);
    // O total é só o em real: o Spotify em dólar fica fora.
    expect(vencimentos.totalCentavos).toBe(12_000 + 45_210 + 30_000 + 20_000 + 10_000);
    expect(relatorios.contarVencendo()).toBe(6);

    // Desfeito o pagamento, a fatura do C6 volta a vencer.
    contas.desfazerPagamento({ id: faturaDe(c6.id).id });
    const depois = relatorios.vencimentos();
    expect(depois.itens).toEqual([...esperados.slice(0, 5), fatura(c6, 30_000), esperados[5]]);
    expect(depois.totalCentavos).toBe(vencimentos.totalCentavos + 30_000);
    expect(relatorios.contarVencendo()).toBe(7);
  });

  test("com mais dias, entra o que vence depois; o dia que passou sai, pelo fuso", () => {
    const { relatorios, recorrencias, xp, aluguel, irPara } = comVencimentos();
    const quatro = relatorios.vencimentos({ dias: 4 }).itens.filter((v) => v.venceEm === "2026-11-24");
    expect(quatro.map((v) => [v.tipo, v.itemId])).toEqual([
      ["recorrente", aluguel.id],
      ["fatura", relatorios.vencimentos({ dias: 4 }).itens.find((v) => v.contaId === xp.id)!.itemId],
    ]);

    // Pausar a recorrente tira ela da contagem.
    const antes = relatorios.contarVencendo();
    recorrencias.definir({ id: relatorios.vencimentos().itens[0]!.itemId, ativa: false });
    expect(relatorios.contarVencendo()).toBe(antes - 1);

    // 22/11 às 02:00 UTC ainda é 21/11 em São Paulo: a parcela de 21/11 continua.
    irPara("2026-11-22T02:00:00.000Z");
    expect(relatorios.vencimentos().itens[0]).toMatchObject({ tipo: "divida", venceEm: "2026-11-21" });
    // Em 22/11, já passou.
    irPara("2026-11-22T15:00:00.000Z");
    expect(relatorios.vencimentos().itens.map((v) => v.venceEm)[0]).toBe("2026-11-22");
  });
  test("cada parcela abate o saldo: com dois vencimentos na janela, a dívida acaba quando o saldo acaba", () => {
    const { relatorios, dividas } = montar();
    const divida = (nome: string, saldoCentavos: number, parcelaCentavos: number | null) =>
      dividas.criar({
        nome,
        tipo: "emprestimo",
        saldoCentavos,
        saldoEm: "2026-11-01",
        parcelaCentavos,
        diaVencimento: 25,
      });
    const pequena = divida("Saldo menor que a parcela", 10_000, 45_210);
    const duas = divida("Duas parcelas", 15_000, 10_000);
    const semParcela = divida("Sem parcela", 30_000, null);
    const longa = divida("Longa", 640_000, 45_210);
    // De 20/11 a 30/12: os vencimentos de 25/11 e 25/12.
    const itens = relatorios.vencimentos({ dias: 40 }).itens;
    const de = (id: string) => itens.filter((v) => v.itemId === id).map((v) => [v.venceEm, v.valorCentavos]);
    expect(de(pequena.id)).toEqual([["2026-11-25", 10_000]]);
    expect(de(duas.id)).toEqual([
      ["2026-11-25", 10_000],
      ["2026-12-25", 5_000],
    ]);
    expect(de(semParcela.id)).toEqual([["2026-11-25", 30_000]]);
    expect(de(longa.id)).toEqual([
      ["2026-11-25", 45_210],
      ["2026-12-25", 45_210],
    ]);
  });

  test("a contagem conta o item, não a data: a recorrente diária é uma só", () => {
    const { relatorios, recorrencias } = montar();
    recorrencias.criar({ descricao: "Estacionamento", valorCentavos: -2_000, regra: "FREQ=DAILY" });
    expect(relatorios.vencimentos().itens.map((v) => v.venceEm)).toEqual([
      "2026-11-20",
      "2026-11-21",
      "2026-11-22",
      "2026-11-23",
    ]);
    expect(relatorios.contarVencendo()).toBe(1);
  });

  test("cartão arquivado ainda deve a fatura dele", () => {
    const { relatorios, contas, lancamentos } = montar();
    const antigo = contas.criarConta({
      nome: "Antigo",
      tipo: "cartao",
      diaFechamento: 15,
      diaVencimento: 22,
    });
    lancamentos.lancar({ contaId: antigo.id, data: "2026-11-05", descricao: "Loja", valorCentavos: -8_000 });
    contas.definirConta({ id: antigo.id, ativa: false });
    expect(contas.contas().some((c) => c.id === antigo.id)).toBe(false);
    expect(relatorios.vencimentos().itens).toEqual([
      expect.objectContaining({
        tipo: "fatura",
        descricao: "Fatura do Antigo",
        venceEm: "2026-11-22",
        valorCentavos: 8_000,
        contaId: antigo.id,
      }),
    ]);
    expect(relatorios.contarVencendo()).toBe(1);
  });
});

describe("a tela de relatórios e a ferramenta da Tula", () => {
  test("os quatro meses da pergunta na tela devolvem, mês a mês, os números da linha do relatório", () => {
    const { relatorios } = comUmAno();
    const relatorio = relatorios.relatorio({ mes: "2026-10" });
    const mercado = relatorio.linhas.find((l) => l.categoriaId === "mercado")!;
    // O período "Jul a out 2026" da tela: do dia 1 do mais antigo ao último dia do mês do relatório.
    const pergunta = relatorios.gastoCom({ categoriaId: "mercado", inicio: "2026-07-01", fim: "2026-10-31" });
    const porMes = [...relatorio.anteriores].reverse().map((mes, i) => ({
      mes,
      gastoCentavos: [...mercado.anterioresCentavos].reverse()[i],
    }));
    porMes.push({ mes: relatorio.mes, gastoCentavos: mercado.gastoCentavos });
    expect(pergunta.porMes).toEqual(porMes);
    expect(pergunta.gastoCentavos).toBe(
      mercado.gastoCentavos + mercado.anterioresCentavos.reduce((a, b) => a + b, 0),
    );
  });

  test("o total do mês na tela é o das saídas do resumo, sem transferência e sem outra moeda", () => {
    const { relatorios, lancamentos } = comUmAno();
    const relatorio = relatorios.relatorio({ mes: "2026-10" });
    const semFiltro = relatorios.gastoCom({ texto: "", inicio: "2026-10-01", fim: "2026-10-31" });
    expect(relatorio.totais).toEqual(lancamentos.resumo({ mes: "2026-10" }).totais);
    expect(semFiltro.gastoCentavos).toBe(relatorio.totais.saidasCentavos);
  });
});
