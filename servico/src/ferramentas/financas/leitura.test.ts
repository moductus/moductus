import { afterEach, describe, expect, test } from "vitest";
import { chamar, desmontar, erro, HOJE, montarTula, valor } from "./apoio-teste.ts";
import { emReais } from "./comum.ts";

afterEach(desmontar);

const LEITURA = [
  "dividas.listar",
  "dividas.simular",
  "financas.buscar",
  "financas.contas",
  "financas.orcamento",
  "financas.resumo",
  "financas.vencimentos",
  "planos.listar",
];

/**
 * Outubro e novembro de 2026: mercado no Itaú, a feira em Hortifruti (filha de Mercado), mercado no
 * cartão Nubank, Uber e Uber Eats, um gasto em dólar no Wise; uma dívida, um plano e o limite de
 * Mercado em todo mês.
 */
function comDados() {
  const m = montarTula();
  const itau = m.contas.criarConta({ nome: "Itaú", tipo: "corrente", saldoInicialCentavos: 500_000 });
  const nubank = m.contas.criarConta({
    nome: "Nubank",
    tipo: "cartao",
    diaFechamento: 15,
    diaVencimento: 22,
    limiteCentavos: 1_000_000,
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
  ) => m.lancamentos.lancar({ contaId, data, descricao, valorCentavos, categoriaId })[0]!;
  lancar(itau.id, "2026-10-05", -40_000, "mercado", "Supermercado Pão de Açúcar");
  lancar(itau.id, "2026-10-12", -8_000, hortifruti.id, "Feira da rua");
  lancar(nubank.id, "2026-10-18", -20_000, "mercado", "Mercado no cartão");
  lancar(itau.id, "2026-10-08", -1_200, "transporte", "Uber *Trip");
  lancar(itau.id, "2026-10-15", -4_500, "restaurantes", "Uber Eats");
  lancar(wise.id, "2026-10-10", -1_000, "mercado", "Whole Foods");
  lancar(itau.id, "2026-11-05", 600_000, "salario", "Salário ACME");
  lancar(itau.id, "2026-11-06", -10_000, "mercado", "Atacadão");
  lancar(nubank.id, "2026-11-10", -3_000, "lazer", "Cinema");
  m.orcamento.definirOrcamento({ categoriaId: "mercado", mes: null, limiteCentavos: 5_000 });
  m.orcamento.definirOrcamento({ categoriaId: "lazer", mes: null, limiteCentavos: 50_000 });
  m.dividas.criar({
    nome: "Empréstimo",
    tipo: "emprestimo",
    saldoCentavos: 1_000_000,
    saldoEm: "2026-11-01",
    jurosMensalBp: 199,
    parcelaCentavos: 50_000,
    diaVencimento: 21,
  });
  m.planos.criar({ nome: "Viagem", valorAlvoCentavos: 500_000, prazo: "2027-06-30" });
  return { ...m, itau, nubank, wise, hortifruti };
}

describe("o que a Tula enxerga", () => {
  test("as oito de leitura estão no escopo da Tula; Nuno e Alba não enxergam nenhuma", async () => {
    const m = comDados();
    const escopo = (id: string) =>
      m.catalogo.doAgente(m.agentes.agente(id)!.ferramentas).ferramentas.map((f) => f.nome);
    expect(escopo("tula")).toEqual(expect.arrayContaining(LEITURA));
    expect(escopo("nuno")).toEqual([]);
    expect(escopo("alba")).toEqual([]);
    for (const f of m.catalogo.todas().filter((f) => LEITURA.includes(f.nome))) {
      expect(f.efeito, f.nome).toBe("leitura");
    }

    // O Nuno não recebe nenhuma e, se chamar pelo nome, ouve o mesmo que para o que não existe.
    await m.rodar("nuno");
    expect(m.falsos.nuno.pedidos[0]!.ferramentas).toEqual([]);
    const doNuno = m.catalogo
      .doAgente(m.agentes.agente("nuno")!.ferramentas)
      .executor({ agenteId: "nuno", execucaoId: null, sinal: new AbortController().signal });
    expect(await doNuno({ id: "c1", nome: "financas__buscar", entrada: { categoria: "mercado" } })).toEqual({
      ok: false,
      erro: expect.stringContaining("não está disponível"),
    });
    await m.tula();
    expect(m.falsos.tula.pedidos[0]!.ferramentas.map((f) => f.nome)).toEqual(
      expect.arrayContaining(LEITURA.map((n) => n.replace(".", "__"))),
    );
  });
});

describe("financas.buscar", () => {
  test('"quanto gastei com mercado em outubro?" responde com o número do relatório', async () => {
    const m = comDados();
    m.falsos.tula.roteirizar([
      chamar("financas__buscar", { categoria: "mercado", mes: 10 }),
      { tipo: "texto", texto: "Em outubro, R$ 680,00 com mercado." },
      { tipo: "fim" },
    ]);
    const r = await m.runtime.executar({
      agenteId: "tula",
      gatilho: "mensagem",
      mensagens: [{ papel: "usuario", texto: "quanto gastei com mercado em outubro?" }],
    });
    const [buscar] = m.historico.obter({ id: r.execucao.id }).chamadas;
    const relatorio = m.relatorios.gastoCom({
      categoriaId: "mercado",
      inicio: "2026-10-01",
      fim: "2026-10-31",
    });
    // Mercado soma a filha (Hortifruti) e o cartão; o gasto em dólar não entra.
    expect(relatorio.gastoCentavos).toBe(68_000);
    expect(valor(buscar)).toEqual({
      hoje: HOJE,
      inicio: "2026-10-01",
      fim: "2026-10-31",
      categoria: "Mercado",
      texto: null,
      conta: null,
      gasto: emReais(relatorio.gastoCentavos),
      lancamentosNoGasto: 3,
    });
    expect(r.texto).toContain(valor(buscar).gasto as string);
  });

  test("outubro sem o ano é o mais recente; o texto e a conta também filtram", async () => {
    const m = comDados();
    const [porMes, porTexto, naConta, comAno] = await m.tula(
      chamar("financas__buscar", { categoria: "MERCADO", mes: "2026-10" }),
      chamar("financas__buscar", { texto: "uber", mes: 10 }),
      chamar("financas__buscar", {
        categoria: "mercado",
        conta: "nubank",
        inicio: "2026-10-01",
        fim: "2026-11-20",
      }),
      chamar("financas__buscar", { categoria: "mercado", mes: 12 }),
    );
    expect(valor(porMes).gasto).toBe("R$ 680,00");
    expect(valor(porTexto)).toMatchObject({ gasto: "R$ 57,00", lancamentosNoGasto: 2, texto: "uber" });
    expect(valor(naConta)).toMatchObject({
      conta: "Nubank",
      gasto: "R$ 200,00",
      porMes: [
        { mes: "2026-10", gasto: "R$ 200,00" },
        { mes: "2026-11", gasto: "R$ 0,00" },
      ],
    });
    // Dezembro ainda não chegou: é o de 2025, sem gasto.
    expect(valor(comAno)).toMatchObject({ inicio: "2025-12-01", fim: "2025-12-31", gasto: "R$ 0,00" });
  });

  test("com lancamentos: true, traz os lançamentos com o id e a categoria com a mãe, sem id de conta", async () => {
    const m = comDados();
    const [buscar] = await m.tula(
      chamar("financas__buscar", { categoria: "Mercado", mes: 10, lancamentos: true }),
    );
    const { lancamentos } = valor<{ lancamentos: Record<string, unknown>[] }>(buscar);
    expect(lancamentos.map((l) => [l.data, l.descricao, l.valor, l.categoria, l.conta])).toEqual([
      ["2026-10-18", "Mercado no cartão", "− R$ 200,00", "Mercado", "Nubank"],
      ["2026-10-12", "Feira da rua", "− R$ 80,00", "Mercado › Hortifruti", "Itaú"],
      ["2026-10-10", "Whole Foods", "− US$ 10,00", "Mercado", "Wise"],
      ["2026-10-05", "Supermercado Pão de Açúcar", "− R$ 400,00", "Mercado", "Itaú"],
    ]);
    expect(lancamentos.every((l) => typeof l.id === "string" && !("contaId" in l))).toBe(true);
  });

  test("categoria ou conta que não existe volta ao modelo com os nomes que existem", async () => {
    const m = comDados();
    const [categoria, conta] = await m.tula(
      chamar("financas__buscar", { categoria: "padaria" }),
      chamar("financas__buscar", { conta: "Bradesco" }),
    );
    expect(erro(categoria)).toContain(
      'categoria não encontrada: "padaria". As categorias: Assinaturas, Casa',
    );
    expect(erro(categoria)).toContain("Mercado › Hortifruti");
    expect(erro(conta)).toContain('conta não encontrada: "Bradesco". As contas: Itaú, Nubank, Wise');
  });
});

describe("as outras leituras", () => {
  test("resumo do mês com os números do relatório e sem ids", async () => {
    const m = comDados();
    const [resumo] = await m.tula(chamar("financas__resumo", {}));
    const r = m.relatorios.resumo();
    const v = valor(resumo);
    expect(v).toMatchObject({
      hoje: HOJE,
      mes: "2026-11",
      entradas: emReais(r.totais.entradasCentavos),
      saidas: emReais(r.totais.saidasCentavos),
      sobra: emReais(r.totais.sobraCentavos),
      sobraPrevista: emReais(r.sobraPrevista.sobraCentavos),
      saldoDasContas: emReais(r.saldoCentavos),
      orcamento: { limite: "R$ 550,00", gasto: "R$ 130,00", situacao: "ok" },
      maioresGastos: [
        { categoria: "Mercado", gasto: "R$ 100,00" },
        { categoria: "Lazer", gasto: "R$ 30,00" },
      ],
    });
    // A compra de 18/10 já é da fatura que fechou em 15/11.
    expect(v.faturas).toEqual([
      { cartao: "Nubank", total: "R$ 230,00", venceEm: "2026-11-22", estado: "fechada" },
    ]);
    expect(JSON.stringify(v)).not.toContain(m.itau.id);
  });

  test("orçamento com a situação e a sugestão de remanejar pelo nome", async () => {
    const m = comDados();
    const [orcamento] = await m.tula(chamar("financas__orcamento", {}));
    expect(valor(orcamento)).toMatchObject({
      mes: "2026-11",
      categorias: [
        { categoria: "Lazer", limite: "R$ 500,00", gasto: "R$ 30,00", situacao: "ok" },
        {
          categoria: "Mercado",
          limite: "R$ 50,00",
          gasto: "R$ 100,00",
          sobra: "− R$ 50,00",
          situacao: "estourado",
        },
      ],
      sugestaoRemanejar: { de: "Lazer", para: "Mercado", valor: "R$ 50,00" },
    });
  });

  test("vencimentos, contas, dívidas, simulação e planos", async () => {
    const m = comDados();
    const [vencimentos, contas, dividas, simular, planos] = await m.tula(
      chamar("financas__vencimentos", { dias: 3 }),
      chamar("financas__contas", {}),
      chamar("dividas__listar", {}),
      chamar("dividas__simular", { extraMensal: 200, dividas: ["emprestimo"] }),
      chamar("planos__listar", {}),
    );
    const v = m.relatorios.vencimentos({ dias: 3 });
    expect(valor(vencimentos)).toEqual({
      hoje: HOJE,
      total: emReais(v.totalCentavos),
      itens: [
        { tipo: "divida", descricao: "Empréstimo", venceEm: "2026-11-21", valor: "R$ 500,00" },
        { tipo: "fatura", descricao: "Fatura do Nubank", venceEm: "2026-11-22", valor: "R$ 230,00" },
      ],
    });
    const lista = valor<Record<string, unknown>[]>(contas);
    expect(lista.map((c) => c.nome)).toEqual(["Itaú", "Nubank", "Wise"]);
    expect(lista[1]).toEqual({
      nome: "Nubank",
      tipo: "cartao",
      moeda: "BRL",
      saldo: "− R$ 230,00",
      limite: "R$ 10.000,00",
      fatura: { total: "R$ 230,00", fechaEm: "2026-11-15", venceEm: "2026-11-22", estado: "fechada" },
    });
    for (const c of lista) expect(Object.keys(c)).not.toContain("id");

    expect(valor<Record<string, unknown>[]>(dividas)).toEqual([
      expect.objectContaining({
        nome: "Empréstimo",
        saldo: "R$ 10.000,00",
        jurosAoMes: "1,99%",
        parcela: "R$ 500,00",
        proximaParcelaEm: "2026-11-21",
      }),
    ]);
    const s = m.dividas.simular({ extraMensalCentavos: 20_000 });
    expect(valor(simular)).toMatchObject({
      extraMensal: "R$ 200,00",
      soParcelas: { meses: s.semExtra.meses, juros: emReais(s.semExtra.jurosPagosCentavos) },
      maiorJuroPrimeiro: {
        meses: s.maiorJuro.meses,
        quitacoes: [{ divida: "Empréstimo", mes: s.maiorJuro.terminaEm }],
      },
    });
    expect(valor(planos)).toEqual([
      {
        nome: "Viagem",
        alvo: "R$ 5.000,00",
        guardado: "R$ 0,00",
        falta: "R$ 5.000,00",
        prazo: "2027-06-30",
        porMes: emReais(m.planos.listar()[0]!.aporteMensalSugeridoCentavos!),
        prazoPassou: false,
        estado: "ativo",
      },
    ]);
  });
});
