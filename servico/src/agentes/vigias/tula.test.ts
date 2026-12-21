import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Vencimento } from "@moductus/contrato";
import { afterEach, describe, expect, test, vi } from "vitest";
import { RelogioDoDia } from "../../areas/dia/relogio.ts";
import { RepositorioCategorias, ServicoCategorias } from "../../areas/financas/categorias.ts";
import { RepositorioContas, ServicoContas } from "../../areas/financas/contas.ts";
import { RepositorioDividas, ServicoDividas } from "../../areas/financas/dividas.ts";
import { RepositorioLancamentos, ServicoLancamentos } from "../../areas/financas/lancamentos.ts";
import { RepositorioOrcamento, ServicoOrcamento } from "../../areas/financas/orcamento.ts";
import { RepositorioRecorrencias, ServicoRecorrencias } from "../../areas/financas/recorrencias.ts";
import { ServicoRelatorios } from "../../areas/financas/relatorios.ts";
import { abrirBanco } from "../../banco/conexao.ts";
import { textoParaOWindows, type NovoAviso } from "../../notificacoes/notificacoes.ts";
import { RepositorioMarcasDosVigias } from "./marcas.ts";
import { montarFechamento } from "../../areas/dia/fechamento.ts";
import { resumosDosAgentes } from "../../areas/dia/briefing.ts";
import {
  LANCAR_O_QUE_FALTOU,
  resumoDoDiaDaTula,
  resumoDoFechamentoDaTula,
  avisoDasRecorrencias,
  avisoDoAlerta,
  avisoDoLimite,
  lembreteDosVencimentos,
  textoDoFimDoMes,
  mostrarValor,
  VigiaTula,
} from "./tula.ts";

const pastas: string[] = [];
const bancos: DatabaseSync[] = [];
const relogios: RelogioDoDia[] = [];
afterEach(() => {
  for (const r of relogios.splice(0)) r.parar();
  vi.useRealTimers();
  for (const db of bancos.splice(0)) if (db.isOpen) db.close();
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true });
});

/** São Paulo não tem horário de verão desde 2019: a hora local é sempre UTC−3. */
const FUSO = "America/Sao_Paulo";
const UM_DIA_MS = 86_400_000;
const sp = (dia: string, hora: string) => new Date(`${dia}T${hora}:00.000-03:00`);

/**
 * Banco migrado de verdade, as áreas do dinheiro como no `main.ts` e o relógio do dia com o tempo
 * falso do vitest, ligado em `inicio` (hora de São Paulo). Os avisos ficam numa lista que faz as
 * vezes de `notificacoes`; as marcas ficam no banco. Cada área avisa o vigia quando o dinheiro muda,
 * como o `financasMudaram` do serviço. O vigia não recebe runtime: não tem como chamar o modelo.
 */
function montar(inicio: Date) {
  vi.useFakeTimers();
  vi.setSystemTime(inicio);
  const pasta = mkdtempSync(join(tmpdir(), "moductus-vigia-tula-"));
  pastas.push(pasta);
  const db = abrirBanco(pasta, { duravel: false });
  bancos.push(db);
  const lerFuso = () => FUSO;
  let vigia: VigiaTula | null = null;
  const avisos = { mudou: () => vigia?.financasMudaram() };
  const contas = new ServicoContas(new RepositorioContas(db), { lerFuso }, avisos);
  const categorias = new ServicoCategorias(new RepositorioCategorias(db), avisos);
  const lancamentos = new ServicoLancamentos(
    new RepositorioLancamentos(db),
    { contas, categorias, lerFuso },
    avisos,
  );
  const marcas = new RepositorioMarcasDosVigias(db);
  const dividas = new ServicoDividas(new RepositorioDividas(db), { lancamentos, lerFuso }, avisos);
  const recorrencias = new ServicoRecorrencias(new RepositorioRecorrencias(db), { lerFuso, marcas }, avisos);
  const orcamento = new ServicoOrcamento(new RepositorioOrcamento(db), { lancamentos, lerFuso }, avisos);
  const relatorios = new ServicoRelatorios({
    lancamentos,
    categorias,
    contas,
    dividas,
    recorrencias,
    orcamento,
    lerFuso,
  });
  const avisados: NovoAviso[] = [];
  /** Uma subida do serviço: vigia e relógio novos, com o mesmo banco. */
  const ligar = async () => {
    const relogio = new RelogioDoDia({ guardaMs: UM_DIA_MS });
    relogios.push(relogio);
    vigia = new VigiaTula({
      lerFuso,
      orcamento,
      categorias,
      contas,
      relatorios,
      recorrencias,
      marcas,
      avisar: async (aviso) => avisados.push(aviso),
      relogio,
    });
    relogio.registrar(vigia);
    await relogio.ligar();
    return { relogio, vigia };
  };
  /** O serviço para: o relógio não olha mais, e o tempo anda sem ele. */
  const parar = () => {
    for (const r of relogios) r.parar();
    vigia = null;
  };
  /** Avança o relógio até a hora de São Paulo, deixando os timers dispararem no caminho. */
  const ate = (instante: Date) => vi.advanceTimersByTimeAsync(instante.getTime() - Date.now());
  /** Deixa a conferência pedida pelo dinheiro que mudou acontecer. */
  const girar = () => vi.advanceTimersByTimeAsync(1);
  const itau = contas.criarConta({ nome: "Itaú", tipo: "corrente" });
  const gastar = (data: string, valorCentavos: number, categoriaId: string, descricao = "Compra") =>
    lancamentos.lancar({ contaId: itau.id, data, descricao, valorCentavos: -valorCentavos, categoriaId });
  return {
    db,
    contas,
    categorias,
    lancamentos,
    dividas,
    recorrencias,
    orcamento,
    marcas,
    avisados,
    itau,
    ligar,
    parar,
    ate,
    girar,
    gastar,
    vigia: () => vigia,
  };
}

const titulos = (avisos: readonly NovoAviso[]) => avisos.map((a) => a.titulo);

describe("orçamento no alerta e no limite", () => {
  test("cada categoria avisa uma vez por nível e mês, também depois de reiniciar", async () => {
    const m = montar(sp("2026-11-16", "09:00"));
    m.orcamento.definirOrcamento({
      categoriaId: "mercado",
      mes: null,
      limiteCentavos: 45_000,
      alertaPercentual: 80,
    });
    m.orcamento.definirOrcamento({
      categoriaId: "lazer",
      mes: null,
      limiteCentavos: 30_000,
      alertaPercentual: 80,
    });
    await m.ligar();
    expect(m.avisados).toEqual([]);

    m.gastar("2026-11-16", 37_000, "mercado");
    await m.girar();
    expect(m.avisados).toHaveLength(1);
    expect(m.avisados[0]).toMatchObject({
      agenteId: "tula",
      tipo: "aviso",
      titulo: "Mercado chegou a 82% do previsto",
      corpo: "R$ 370,00 de R$ 450,00 em novembro. Sobram R$ 80,00.",
    });

    // Mais um gasto no mesmo nível não repete, nem o serviço que reinicia.
    m.gastar("2026-11-16", 1_000, "mercado");
    await m.girar();
    m.parar();
    await m.ligar();
    await m.girar();
    expect(m.avisados).toHaveLength(1);

    // Passou do limite: o impacto e a saída, com a sobra do Lazer cobrindo.
    m.gastar("2026-11-17", 15_000, "mercado");
    await m.girar();
    expect(m.avisados).toHaveLength(2);
    expect(m.avisados[1]).toMatchObject({
      tipo: "aviso",
      titulo: "Mercado passou R$ 80,00 do previsto",
      corpo: "Dá para cobrir com o que sobrou de Lazer. Quer remanejar?",
    });
    m.parar();
    await m.ligar();
    m.gastar("2026-11-18", 500, "mercado");
    await m.girar();
    expect(m.avisados).toHaveLength(2);

    // Mês novo, conta nova: o mesmo limite de todo mês avisa de novo.
    await m.ate(sp("2026-12-01", "09:00"));
    m.gastar("2026-12-01", 40_000, "mercado");
    await m.girar();
    expect(titulos(m.avisados.slice(2))).toEqual(["Mercado chegou a 89% do previsto"]);
  });

  test("passou do limite de uma vez: só o limite avisa; sem sobra que cubra, os números", async () => {
    const m = montar(sp("2026-11-16", "09:00"));
    m.orcamento.definirOrcamento({ categoriaId: "mercado", mes: null, limiteCentavos: 45_000 });
    await m.ligar();
    m.gastar("2026-11-16", 50_000, "mercado");
    await m.girar();
    expect(m.avisados).toEqual([
      expect.objectContaining({
        titulo: "Mercado passou R$ 50,00 do previsto",
        corpo: "R$ 500,00 de R$ 450,00 em novembro.",
        semValor: { titulo: "Mercado passou do previsto", corpo: "Em novembro." },
      }),
    ]);
    // Voltar para baixo do limite (o lançamento apagado) e passar de novo não repete no mês.
    const [outro] = m.gastar("2026-11-16", 100, "mercado");
    m.lancamentos.apagarLancamento({ id: outro!.id });
    await m.girar();
    expect(m.avisados).toHaveLength(1);
  });

  test("várias categorias na mesma conferência saem num aviso só", async () => {
    const m = montar(sp("2026-11-16", "09:00"));
    m.orcamento.definirOrcamento({ categoriaId: "mercado", mes: null, limiteCentavos: 45_000 });
    m.orcamento.definirOrcamento({ categoriaId: "lazer", mes: null, limiteCentavos: 10_000 });
    m.gastar("2026-11-10", 40_000, "mercado");
    m.gastar("2026-11-10", 9_000, "lazer");
    await m.ligar();
    expect(m.avisados).toEqual([
      expect.objectContaining({
        titulo: "2 categorias chegaram perto do previsto",
        corpo: "Lazer (90%) e Mercado (89%), em novembro.",
      }),
    ]);
  });
});

describe("o que vence em até 3 dias", () => {
  /** Hoje é segunda, 16/11: a fatura do Nubank vence terça (17) e a parcela do empréstimo, quarta (18). */
  function comContas() {
    const m = montar(sp("2026-11-16", "09:00"));
    const nubank = m.contas.criarConta({
      nome: "Nubank",
      tipo: "cartao",
      diaFechamento: 10,
      diaVencimento: 17,
      contaPagamentoId: m.itau.id,
    });
    m.lancamentos.lancar({
      contaId: nubank.id,
      data: "2026-11-05",
      descricao: "Mercado no cartão",
      valorCentavos: -120_000,
      categoriaId: "mercado",
    });
    m.dividas.criar({
      nome: "Empréstimo",
      tipo: "emprestimo",
      saldoCentavos: 400_000,
      saldoEm: "2026-11-01",
      parcelaCentavos: 45_210,
      diaVencimento: 18,
    });
    const recorrente = (descricao: string, valorCentavos: number, dia: number) =>
      m.recorrencias.criar({ descricao, valorCentavos, regra: `FREQ=MONTHLY;BYMONTHDAY=${dia}` });
    recorrente("Academia", -9_900, 20);
    recorrente("Internet", -12_000, 21);
    recorrente("Celular", -5_990, 22);
    recorrente("Salário", 500_000, 18);
    return m;
  }

  test("cada item lembra uma vez, também depois de reiniciar, e a data seguinte lembra de novo", async () => {
    const m = comContas();
    await m.ligar();
    expect(m.avisados).toEqual([
      expect.objectContaining({
        agenteId: "tula",
        tipo: "lembrete",
        titulo: "2 contas vencem até quarta",
        corpo: "Fatura do Nubank amanhã (R$ 1.200,00) e Parcela de Empréstimo na quarta (R$ 452,10).",
        semValor: {
          titulo: "2 contas vencem até quarta",
          corpo: "Fatura do Nubank amanhã e Parcela de Empréstimo na quarta.",
        },
      }),
    ]);
    m.parar();
    await m.ligar();
    expect(m.avisados).toHaveLength(1);

    // A meia-noite de terça põe a Academia (sexta, 20) na janela: um lembrete, dela só.
    await m.ate(sp("2026-11-17", "00:00"));
    expect(m.avisados.slice(1)).toEqual([
      expect.objectContaining({
        tipo: "lembrete",
        titulo: "Academia vence na sexta",
        corpo: "R$ 99,00 em 20/11.",
        semValor: { titulo: "Academia vence na sexta", corpo: "Em 20/11." },
      }),
    ]);
    await m.ate(sp("2026-11-17", "23:00"));
    expect(m.avisados).toHaveLength(2);
  });

  test("o que entrou na janela com o PC parado sai num aviso só", async () => {
    const m = comContas();
    await m.ligar();
    expect(m.avisados).toHaveLength(1);
    m.parar();
    // O serviço fica parado de segunda a quinta: Academia, Internet e Celular entraram na janela.
    vi.setSystemTime(sp("2026-11-19", "08:00"));
    await m.ligar();
    expect(m.avisados.slice(1)).toEqual([
      expect.objectContaining({
        tipo: "lembrete",
        titulo: "3 contas vencem até domingo",
        corpo: "Academia amanhã (R$ 99,00), Internet no sábado (R$ 120,00) e Celular no domingo (R$ 59,90).",
      }),
    ]);
    // A entrada (o salário) não vence; a recorrente do mês seguinte é outra data e lembra de novo.
    expect(m.avisados.some((a) => `${a.titulo} ${a.corpo}`.includes("Salário"))).toBe(false);
    m.parar();
    vi.setSystemTime(sp("2026-12-21", "08:00"));
    await m.ligar();
    expect(m.avisados.slice(2)).toEqual([expect.objectContaining({ titulo: "2 contas vencem até amanhã" })]);
    expect(m.avisados[2]!.corpo).toBe("Internet hoje (R$ 120,00) e Celular amanhã (R$ 59,90).");
  });
});

describe("recorrência detectada", () => {
  test("a sugestão nova avisa uma vez; a seguinte avisa só ela", async () => {
    const m = montar(sp("2026-11-16", "09:00"));
    for (const mes of ["08", "09", "10"]) m.gastar(`2026-${mes}-10`, 5_590, "lazer", "Netflix");
    await m.ligar();
    expect(m.avisados).toEqual([
      expect.objectContaining({
        agenteId: "tula",
        tipo: "aviso",
        titulo: "Netflix se repete todo mês",
        corpo: "R$ 55,90 nos últimos 3 meses. Quer criar a recorrente?",
      }),
    ]);
    m.parar();
    await m.ligar();
    expect(m.avisados).toHaveLength(1);

    for (const mes of ["09", "10", "11"]) m.gastar(`2026-${mes}-05`, 2_190, "lazer", "Spotify");
    await m.girar();
    expect(titulos(m.avisados)).toEqual(["Netflix se repete todo mês", "Spotify se repete todo mês"]);
  });
});

describe("fim do mês", () => {
  test("a virada guarda o mês que fechou para o painel, sem aviso; a primeira subida não fecha nada", async () => {
    const m = montar(sp("2026-11-30", "22:00"));
    m.orcamento.definirOrcamento({
      categoriaId: "mercado",
      mes: null,
      limiteCentavos: 45_000,
      alertaPercentual: 100,
    });
    m.gastar("2026-11-30", 32_140, "mercado");
    const { vigia } = await m.ligar();
    expect(vigia.fimDoMes()).toBeNull();

    await m.ate(sp("2026-12-01", "00:00"));
    expect(vigia.fimDoMes()).toEqual({
      mes: "2026-11",
      saidasCentavos: 32_140,
      limiteCentavos: 45_000,
      texto: "Novembro fechou com R$ 321,40 de R$ 450,00 previstos.",
      privado: "Novembro fechou com R$ ••• de R$ ••• previstos.",
    });
    expect(m.avisados).toEqual([]);

    // Reiniciar no meio de dezembro não perde o resumo; janeiro já é outro mês.
    m.parar();
    vi.setSystemTime(sp("2026-12-15", "10:00"));
    const outra = await m.ligar();
    expect(outra.vigia.fimDoMes()?.mes).toBe("2026-11");
    await m.ate(sp("2027-01-01", "00:00"));
    expect(outra.vigia.fimDoMes()?.mes).toBe("2026-12");
  });
});

describe("a voz da Tula", () => {
  const PROIBIDO = /gastou demais|descontrole|culpa|!|\p{Extended_Pictographic}/iu;
  const linha = (categoriaId: string, gasto: number, limite: number) => ({
    orcamentoId: `o-${categoriaId}`,
    categoriaId,
    doMes: false,
    limiteCentavos: limite,
    alertaPercentual: 80,
    gastoCentavos: gasto,
    percentual: Math.round((gasto * 100) / Math.max(limite, 1)),
    sobraCentavos: limite - gasto,
    situacao: gasto > limite ? ("estourado" as const) : ("alerta" as const),
    semana: null,
  });
  const vencimento = (
    tipo: Vencimento["tipo"],
    descricao: string,
    venceEm: string,
    moeda = "BRL",
  ): Vencimento => ({
    tipo,
    itemId: `i-${descricao}`,
    descricao,
    venceEm,
    valorCentavos: 12_345,
    moeda,
    contaId: null,
  });

  test("nenhum texto julga, nem com o modo privacidade; o Windows não recebe valor com ele ligado", () => {
    const avisos: NovoAviso[] = [
      avisoDoAlerta([{ linha: linha("mercado", 40_000, 45_000), nome: "Mercado" }], "2026-11"),
      avisoDoAlerta(
        [
          { linha: linha("mercado", 40_000, 45_000), nome: "Mercado" },
          { linha: linha("lazer", 9_000, 10_000), nome: "Lazer" },
        ],
        "2026-11",
      ),
      avisoDoLimite([{ linha: linha("mercado", 53_000, 45_000), nome: "Mercado" }], "2026-11", {
        paraCategoriaId: "mercado",
        deNome: "Lazer",
      }),
      avisoDoLimite([{ linha: linha("mercado", 53_000, 45_000), nome: "Mercado" }], "2026-11", null),
      avisoDoLimite([{ linha: linha("presentes", 3_000, 0), nome: "Presentes" }], "2026-11", null),
      avisoDoLimite(
        [
          { linha: linha("mercado", 53_000, 45_000), nome: "Mercado" },
          { linha: linha("lazer", 12_000, 10_000), nome: "Lazer" },
        ],
        "2026-11",
        null,
      ),
      lembreteDosVencimentos([vencimento("fatura", "Fatura do Nubank", "2026-11-16")], "2026-11-16"),
      lembreteDosVencimentos([vencimento("recorrente", "Spotify", "2026-11-17", "USD")], "2026-11-16"),
      lembreteDosVencimentos(
        [
          vencimento("fatura", "Fatura do Nubank", "2026-11-16"),
          vencimento("divida", "Empréstimo", "2026-11-17"),
          vencimento("recorrente", "Celular", "2026-11-18"),
          vencimento("recorrente", "Internet", "2026-11-19"),
        ],
        "2026-11-16",
      ),
      avisoDasRecorrencias([
        { chave: "netflix", descricao: "Netflix", valorCentavos: -5_590, moeda: "BRL", meses: 3 },
      ]),
      avisoDasRecorrencias([
        { chave: "netflix", descricao: "Netflix", valorCentavos: -5_590, moeda: "BRL", meses: 3 },
        { chave: "salario", descricao: "Salário", valorCentavos: 500_000, moeda: "BRL", meses: 4 },
      ]),
    ];
    for (const aviso of avisos) {
      const textos = [
        aviso.titulo,
        aviso.corpo ?? "",
        aviso.semValor?.titulo ?? "",
        aviso.semValor?.corpo ?? "",
      ];
      for (const texto of textos) expect(texto).not.toMatch(PROIBIDO);
      const windows = textoParaOWindows({ ...aviso, corpo: aviso.corpo ?? null }, true);
      expect(`${windows.titulo} ${windows.corpo ?? ""}`).not.toMatch(/\d,\d\d/);
    }
    for (const texto of [
      textoDoFimDoMes("2026-11", 532_100, 450_000, mostrarValor),
      textoDoFimDoMes("2026-11", 532_100, null, mostrarValor),
    ])
      expect(texto).not.toMatch(PROIBIDO);
    // Conta em outra moeda: o valor sai na moeda dela.
    expect(avisos[7]!.corpo).toBe("US$ 123,45 em 17/11.");
    expect(avisos[8]!.titulo).toBe("4 contas vencem até quinta");
    expect(avisos[8]!.corpo).toBe(
      "Fatura do Nubank hoje (R$ 123,45), Parcela de Empréstimo amanhã (R$ 123,45), Celular na quarta (R$ 123,45) e mais 1.",
    );
  });
});

describe("as linhas da Tula no briefing e no fechamento", () => {
  /** Segunda, 16/11/2026, 08:00: a semana do orçamento vai de 16 a 22. */
  function comFinancas() {
    const m = montar(sp("2026-11-16", "08:00"));
    const fontes = {
      lerFuso: () => FUSO,
      orcamento: m.orcamento,
      relatorios: new ServicoRelatorios({
        lancamentos: m.lancamentos,
        categorias: m.categorias,
        contas: m.contas,
        dividas: m.dividas,
        recorrencias: m.recorrencias,
        orcamento: m.orcamento,
        lerFuso: () => FUSO,
      }),
      lancamentos: m.lancamentos,
      contas: m.contas,
    };
    return { ...m, fontes };
  }

  test("briefing: a semana contra o previsto e o que vence; sem gasto na semana nem vencimento, nada", () => {
    const m = comFinancas();
    expect(resumoDoDiaDaTula(m.fontes)).toBeNull();
    // Gasto de antes da semana não é novidade da semana.
    m.gastar("2026-11-13", 9_000, "mercado");
    expect(resumoDoDiaDaTula(m.fontes)).toBeNull();

    m.gastar("2026-11-16", 23_000, "mercado", "Supermercado");
    expect(resumoDoDiaDaTula(m.fontes)).toEqual({
      texto: "Semana: R$ 230,00 em gastos.",
      paraModelo: "Semana: R$ 230,00 em gastos.",
      privado: "Semana: R$ ••• em gastos.",
    });

    // Com orçamento, contra o previsto da semana (R$ 450 no mês, 7 de 30 dias: R$ 105,00).
    m.orcamento.definirOrcamento({ categoriaId: "mercado", mes: null, limiteCentavos: 45_000 });
    const wise = m.contas.criarConta({ nome: "Wise", tipo: "corrente", moeda: "USD" });
    m.recorrencias.criar({
      descricao: "Celular",
      valorCentavos: -5_990,
      regra: "FREQ=MONTHLY;BYMONTHDAY=18",
    });
    m.recorrencias.criar({
      descricao: "Spotify Família Premium Anual",
      valorCentavos: -1_200,
      contaId: wise.id,
      regra: "FREQ=MONTHLY;BYMONTHDAY=16",
    });
    expect(resumoDoDiaDaTula(m.fontes)).toEqual({
      texto:
        "Semana: R$ 230,00 de R$ 105,00 previstos. Vencem Spotify Família Premium… hoje (US$ 12,00) e Celular na quarta (R$ 59,90).",
      paraModelo:
        "Semana: R$ 230,00 de R$ 105,00 previstos. Vencem 2 contas: hoje (US$ 12,00) e na quarta (R$ 59,90).",
      privado: "Semana: R$ ••• de R$ ••• previstos. Vencem 2 contas: hoje e na quarta.",
    });
  });

  test('briefing: a fatura e a parcela entram com o artigo; passando de dois, "e mais"', () => {
    const m = comFinancas();
    const nubank = m.contas.criarConta({
      nome: "Nubank",
      tipo: "cartao",
      diaFechamento: 10,
      diaVencimento: 17,
      contaPagamentoId: m.itau.id,
    });
    m.lancamentos.lancar({
      contaId: nubank.id,
      data: "2026-11-05",
      descricao: "Mercado no cartão",
      valorCentavos: -120_000,
      categoriaId: "mercado",
    });
    m.dividas.criar({
      nome: "Empréstimo",
      tipo: "emprestimo",
      saldoCentavos: 400_000,
      saldoEm: "2026-11-01",
      parcelaCentavos: 45_210,
      diaVencimento: 18,
    });
    expect(resumoDoDiaDaTula(m.fontes)?.texto).toBe(
      "Vencem a fatura do Nubank amanhã (R$ 1.200,00) e a parcela de Empréstimo na quarta (R$ 452,10).",
    );
    m.recorrencias.criar({
      descricao: "Celular",
      valorCentavos: -5_990,
      regra: "FREQ=MONTHLY;BYMONTHDAY=19",
    });
    expect(resumoDoDiaDaTula(m.fontes)).toMatchObject({
      texto:
        "Vencem a fatura do Nubank amanhã (R$ 1.200,00), a parcela de Empréstimo na quarta (R$ 452,10) e mais 1.",
      paraModelo: "Vencem 3 contas: amanhã (R$ 1.200,00), na quarta (R$ 452,10) e mais 1.",
    });
  });

  test("fechamento: o gasto do dia por moeda e a pergunta; sem lançamento, só a pergunta; sem conta, nada", () => {
    const m = comFinancas();
    m.contas.apagarConta({ id: m.itau.id });
    expect(resumoDoFechamentoDaTula(m.fontes)).toBeNull();

    const itau = m.contas.criarConta({ nome: "Itaú", tipo: "corrente" });
    expect(resumoDoFechamentoDaTula(m.fontes)).toEqual({
      texto: `Nada lançado hoje. ${LANCAR_O_QUE_FALTOU}`,
    });

    const lancar = (contaId: string, data: string, valorCentavos: number) =>
      m.lancamentos.lancar({ contaId, data, descricao: "Compra", valorCentavos, categoriaId: "mercado" });
    lancar(itau.id, "2026-11-16", -5_000);
    lancar(itau.id, "2026-11-16", -3_640);
    lancar(itau.id, "2026-11-15", -9_999);
    lancar(itau.id, "2026-11-16", 10_000);
    expect(resumoDoFechamentoDaTula(m.fontes)).toEqual({
      texto: "Hoje: R$ 86,40 em 2 lançamentos. Lançar algo que faltou?",
      privado: "Hoje: R$ ••• em 2 lançamentos. Lançar algo que faltou?",
    });
    const wise = m.contas.criarConta({ nome: "Wise", tipo: "corrente", moeda: "USD" });
    lancar(wise.id, "2026-11-16", -1_200);
    expect(resumoDoFechamentoDaTula(m.fontes)?.texto).toBe(
      "Hoje: R$ 86,40 e US$ 12,00 em 3 lançamentos. Lançar algo que faltou?",
    );
  });

  test("no fechamento, a linha da Tula vem antes da do Nuno e leva a versão do modo privacidade", () => {
    const m = comFinancas();
    m.gastar("2026-11-16", 8_640, "mercado");
    const resumos = resumosDosAgentes(
      [
        { agenteId: "nuno", nome: "Nuno", resumoDoDia: () => "1 sessão aberta." },
        { agenteId: "tula", nome: "Tula", resumoDoDia: () => resumoDoFechamentoDaTula(m.fontes) },
      ],
      () => "ativo",
    );
    const montagem = montarFechamento({
      fuso: FUSO,
      feitas: 0,
      focoMin: 0,
      abertas: [],
      ocorrenciasDeAmanha: [],
      tarefasDeAmanha: [],
      resumos,
    });
    expect(montagem.linhas.slice(1)).toEqual([
      {
        agenteId: "tula",
        rotulo: null,
        texto: "Hoje: R$ 86,40 em 1 lançamento. Lançar algo que faltou?",
        tarefaIds: [],
        privado: "Hoje: R$ ••• em 1 lançamento. Lançar algo que faltou?",
      },
      { agenteId: "nuno", rotulo: null, texto: "1 sessão aberta.", tarefaIds: [] },
    ]);
    expect(montagem.paraModelo).toContain("Tula: Hoje: R$ 86,40 em 1 lançamento. Lançar algo que faltou?");
  });
});
