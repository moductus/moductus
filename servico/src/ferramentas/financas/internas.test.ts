import type { ChamadaFerramenta, MudancaFinancas } from "@moductus/contrato";
import { afterEach, describe, expect, test } from "vitest";
import { DE_FABRICA } from "../../agentes/de-fabrica.ts";
import { Roteador } from "../../agentes/roteador.ts";
import { RepositorioOrcamento, ServicoOrcamento } from "../../areas/financas/orcamento.ts";
import { aporteSugerido } from "../../areas/financas/planos.ts";
import { RepositorioConversas, ServicoConversas } from "../../conversas/conversas.ts";
import { roteiros } from "../../provedores/falso.ts";
import { chamar, desmontar, erro, FUSO, HOJE, montarTula, ONTEM, valor } from "./apoio-teste.ts";

afterEach(desmontar);

const INTERNAS = [
  "dividas.registrar_pagamento",
  "financas.categorizar",
  "financas.criar_regra",
  "financas.lancar",
  "financas.remanejar",
  "planos.guardar",
];

/** O Itaú, o cartão Nubank que ele paga, o limite de Lazer e de Mercado em todo mês, uma dívida e um plano. */
function comContas() {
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
  m.orcamento.definirOrcamento({ categoriaId: "lazer", mes: null, limiteCentavos: 50_000 });
  m.orcamento.definirOrcamento({ categoriaId: "mercado", mes: null, limiteCentavos: 40_000 });
  const divida = m.dividas.criar({
    nome: "Empréstimo",
    tipo: "emprestimo",
    saldoCentavos: 1_000_000,
    saldoEm: "2026-11-01",
    jurosMensalBp: 199,
    parcelaCentavos: 50_000,
    diaVencimento: 21,
  });
  const plano = m.planos.criar({ nome: "Viagem", valorAlvoCentavos: 500_000, prazo: "2027-06-30" });
  return { ...m, itau, nubank, divida, plano };
}

type Montagem = ReturnType<typeof comContas>;

const vivos = (m: Montagem) =>
  (m.db.prepare("SELECT count(*) AS n FROM lancamentos WHERE apagado_em IS NULL").get() as { n: number }).n;

const naLixeira = (m: Montagem, id: string) =>
  (m.db.prepare("SELECT apagado_em FROM lancamentos WHERE id = ?").get(id) as { apagado_em: string | null })
    .apagado_em !== null;

const volta = <T>(chamada: ChamadaFerramenta | undefined) => valor<{ volta: T }>(chamada).volta;

describe("o que a Tula enxerga", () => {
  test("as seis internas estão no escopo dela, como `interno` e com desfazer; o Nuno e a Alba não as têm", () => {
    const m = comContas();
    const escopo = (id: string) =>
      m.catalogo.doAgente(m.agentes.agente(id)!.ferramentas).ferramentas.map((f) => f.nome);
    expect(escopo("tula")).toEqual(expect.arrayContaining(INTERNAS));
    expect(escopo("tula")).toHaveLength(14);
    expect(escopo("nuno")).toEqual([]);
    expect(escopo("alba")).toEqual([]);
    for (const f of m.catalogo.todas().filter((f) => INTERNAS.includes(f.nome))) {
      expect(f.efeito, f.nome).toBe("interno");
    }
  });

  test('"Restaurar padrão" devolve à Tula as ferramentas do dinheiro, as novas inclusive', () => {
    const m = comContas();
    m.db
      .prepare("UPDATE agentes SET ferramentas = ? WHERE id = 'tula'")
      .run(JSON.stringify(["financas.resumo"]));
    const escopo = () =>
      m.catalogo.doAgente(m.agentes.agente("tula")!.ferramentas).ferramentas.map((f) => f.nome);
    expect(escopo()).toEqual(["financas.resumo"]);
    expect(m.agentes.restaurarPadrao("tula", DE_FABRICA.tula, m.agora().toISOString())).toBe(true);
    expect(escopo()).toEqual(expect.arrayContaining([...INTERNAS, "financas.buscar", "planos.listar"]));
  });

  test("pedido de pagar ou transferir: as instruções mandam recusar numa frase e não há ferramenta para isso", async () => {
    const m = comContas();
    expect(DE_FABRICA.tula.instrucoes).toMatch(
      /Pedido de pagar, transferir ou mexer no banco você recusa numa frase/,
    );
    const nomes = m.catalogo.doAgente(m.agentes.agente("tula")!.ferramentas).ferramentas.map((f) => f.nome);
    expect(nomes.filter((n) => /pagar|transfer|pix|boleto/.test(n))).toEqual([]);

    await m.tula();
    expect(m.falsos.tula.pedidos[0]!.instrucoes).toContain("recusa numa frase");
    const executar = m.catalogo
      .doAgente(m.agentes.agente("tula")!.ferramentas)
      .executor({ agenteId: "tula", execucaoId: null, sinal: new AbortController().signal });
    expect(
      await executar({ id: "c1", nome: "financas__transferir", entrada: { valor: 100, para: "Nubank" } }),
    ).toEqual({ ok: false, erro: expect.stringContaining("não está disponível") });
  });
});

describe("ida e volta de cada ferramenta", () => {
  test("financas.lancar: o gasto de ontem com origem agente; desfeito, vai à lixeira", async () => {
    const m = comContas();
    const [lancar] = await m.tula(
      chamar("financas__lancar", { valor: 30, descricao: "Padaria", conta: "nubank", data: "ontem" }),
    );
    expect(valor(lancar)).toMatchObject({
      conta: "Nubank",
      data: ONTEM,
      descricao: "Padaria",
      valor: "− R$ 30,00",
    });
    const { id } = volta<{ id: string }[]>(lancar)[0]!;
    expect(
      m.db.prepare("SELECT valor_centavos, origem, agente_id FROM lancamentos WHERE id = ?").get(id),
    ).toEqual({
      valor_centavos: -3_000,
      origem: "agente",
      agente_id: "tula",
    });

    m.desfazer(lancar);
    expect(naLixeira(m, id)).toBe(true);
    expect(vivos(m)).toBe(0);
  });

  test("financas.lancar parcelado: as três parcelas vão juntas à lixeira; a receita entra positiva", async () => {
    const m = comContas();
    const [parcelado, salario] = await m.tula(
      chamar("financas__lancar", {
        valor: 300,
        descricao: "Fone",
        conta: "Nubank",
        parcelas: 3,
        categoria: "compras",
      }),
      chamar("financas__lancar", {
        valor: 6000,
        descricao: "Salário",
        conta: "Itaú",
        tipo: "receita",
        categoria: "Salário",
      }),
    );
    expect(valor<{ parcelas: unknown[]; categoria: string }>(parcelado)).toMatchObject({
      categoria: "Compras",
    });
    expect(valor<{ parcelas: unknown[] }>(parcelado).parcelas).toHaveLength(3);
    expect(valor(salario)).toMatchObject({ valor: "R$ 6.000,00", categoria: "Salário", data: HOJE });
    expect(vivos(m)).toBe(4);

    m.desfazer(parcelado);
    expect(vivos(m)).toBe(1);
    for (const { id } of volta<{ id: string }[]>(parcelado)) expect(naLixeira(m, id)).toBe(true);
  });

  test("financas.lancar: o lançamento que você editou depois não se desfaz", async () => {
    const m = comContas();
    const [lancar] = await m.tula(
      chamar("financas__lancar", { valor: 30, descricao: "Padaria", conta: "Itaú" }),
    );
    const { id } = volta<{ id: string }[]>(lancar)[0]!;
    m.lancamentos.definirLancamento({ id, descricao: "Padaria do bairro" });
    expect(() => m.desfazer(lancar)).toThrow("Não deu para desfazer: o lançamento foi mudado depois");
    expect(naLixeira(m, id)).toBe(false);
  });

  test("financas.categorizar: as parcelas com a mesma categoria vão juntas e voltam juntas", async () => {
    const m = comContas();
    const parcelas = m.lancamentos.lancar({
      contaId: m.nubank.id,
      data: "2026-11-10",
      descricao: "Ingresso show",
      valorCentavos: -30_000,
      categoriaId: "lazer",
      parcelas: 2,
    });
    const [categorizar] = await m.tula(
      chamar("financas__categorizar", { lancamento: parcelas[0]!.id, categoria: "Presentes e doações" }),
    );
    expect(valor(categorizar)).toMatchObject({
      descricao: "Ingresso show",
      categoria: "Presentes e doações",
      antes: "Lazer",
      lancamentosMudados: 2,
    });
    const categoriaDe = (id: string) => m.lancamentos.obterLancamento({ id }).lancamento.categoriaId;
    expect(parcelas.map((p) => categoriaDe(p.id))).toEqual(["presentes_e_doacoes", "presentes_e_doacoes"]);

    m.desfazer(categorizar);
    expect(parcelas.map((p) => categoriaDe(p.id))).toEqual(["lazer", "lazer"]);
  });

  test("financas.criar_regra: a regra nova vale para o próximo lançamento; desfeita, vai à lixeira", async () => {
    const m = comContas();
    const [regra] = await m.tula(
      chamar("financas__criar_regra", { padrao: "IFOOD", categoria: "restaurantes" }),
    );
    expect(valor(regra)).toMatchObject({ regra: "descrição contém IFOOD → Restaurantes", criada: true });
    const [ifood] = m.lancamentos.lancar({
      contaId: m.itau.id,
      data: HOJE,
      descricao: "IFOOD *Pizzaria",
      valorCentavos: -5_000,
    });
    expect(ifood!.categoriaId).toBe("restaurantes");
    const id = volta<{ id: string }>(regra).id;
    expect(m.categorias.regras().find((r) => r.id === id)).toMatchObject({ criadaPor: "agente" });

    // A mesma regra outra vez não muda nada, e não há o que desfazer nela.
    const [deNovo] = await m.tula(
      chamar("financas__criar_regra", { padrao: "IFOOD", categoria: "Restaurantes" }),
    );
    expect(valor(deNovo)).toMatchObject({ criada: false, volta: null });
    m.desfazer(deNovo);
    expect(m.categorias.regras().some((r) => r.id === id)).toBe(true);

    m.desfazer(regra);
    expect(m.categorias.regras().some((r) => r.id === id)).toBe(false);
  });

  test("financas.criar_regra: a regra dela que mudou de categoria volta à de antes", async () => {
    const m = comContas();
    const [primeira] = await m.tula(
      chamar("financas__criar_regra", { padrao: "UBER", categoria: "Transporte" }),
    );
    const [segunda] = await m.tula(
      chamar("financas__criar_regra", { padrao: "UBER", categoria: "Restaurantes" }),
    );
    const id = volta<{ id: string }>(primeira).id;
    expect(valor(segunda)).toMatchObject({ criada: false, volta: { id, categoriaAntes: "transporte" } });
    m.desfazer(segunda);
    expect(m.categorias.regras().find((r) => r.id === id)?.categoriaId).toBe("transporte");
  });

  test("financas.remanejar: o limite volta depois de reiniciar, pelo que o histórico guardou", async () => {
    const m = comContas();
    const [remanejar] = await m.tula(
      chamar("financas__remanejar", { de: "Lazer", para: "mercado", valor: 100, mes: 11 }),
    );
    expect(valor(remanejar)).toMatchObject({
      mes: "2026-11",
      valor: "R$ 100,00",
      de: { categoria: "Lazer", limite: "R$ 400,00" },
      para: { categoria: "Mercado", limite: "R$ 500,00" },
    });
    const limite = (categoriaId: string) =>
      m.orcamento.orcamento({ mes: "2026-11" }).linhas.find((l) => l.categoriaId === categoriaId)
        ?.limiteCentavos;
    expect([limite("lazer"), limite("mercado")]).toEqual([40_000, 50_000]);

    // O serviço novo não lembra do remanejamento: quem desfaz é a volta guardada no histórico.
    const reiniciado = new ServicoOrcamento(
      new RepositorioOrcamento(m.db),
      { lancamentos: m.lancamentos, lerFuso: () => FUSO },
      { mudou: (_: MudancaFinancas) => {} },
      { agora: m.agora },
    );
    reiniciado.desfazerRemanejamento(volta(remanejar));
    expect([limite("lazer"), limite("mercado")]).toEqual([50_000, 40_000]);
  });

  test("financas.remanejar: desfeito pelo histórico, o Desfazer da tela diz que já foi", async () => {
    const m = comContas();
    const [remanejar] = await m.tula(
      chamar("financas__remanejar", { de: "Lazer", para: "Mercado", valor: 100 }),
    );
    m.desfazer(remanejar);
    expect(() => m.orcamento.desfazerRemanejar({ id: volta<{ id: string }>(remanejar).id })).toThrow(
      "já foi desfeito",
    );
  });

  test("financas.remanejar: o limite que você mudou depois não se desfaz", async () => {
    const m = comContas();
    const [remanejar] = await m.tula(
      chamar("financas__remanejar", { de: "Lazer", para: "Mercado", valor: 100 }),
    );
    m.orcamento.definirOrcamento({ categoriaId: "mercado", mes: "2026-11", limiteCentavos: 70_000 });
    expect(() => m.desfazer(remanejar)).toThrow(
      "Não deu para desfazer: Os limites dessas categorias mudaram",
    );
  });

  test("dividas.registrar_pagamento com a conta: o saldo volta e a saída lançada vai à lixeira", async () => {
    const m = comContas();
    const antes = m.dividas.listar()[0]!;
    const [pagar] = await m.tula(
      chamar("dividas__registrar_pagamento", {
        divida: "emprestimo",
        valor: 500,
        conta: "Itaú",
        data: "2026-11-19",
      }),
    );
    expect(valor(pagar)).toMatchObject({ divida: "Empréstimo", pago: "R$ 500,00", quitada: false });
    const lancamentoId = volta<{ lancamento: { id: string } }>(pagar).lancamento.id;
    expect(m.lancamentos.obterLancamento({ id: lancamentoId }).lancamento).toMatchObject({
      valorCentavos: -50_000,
      dividaId: m.divida.id,
    });
    expect(m.dividas.listar()[0]!.saldoCentavos).not.toBe(antes.saldoCentavos);

    m.desfazer(pagar);
    expect(m.dividas.listar()[0]).toMatchObject({
      saldoCentavos: antes.saldoCentavos,
      saldoEm: antes.saldoEm,
      parcelasRestantes: antes.parcelasRestantes,
      quitadaEm: null,
    });
    expect(naLixeira(m, lancamentoId)).toBe(true);
  });

  test("dividas.registrar_pagamento com o lançamento do extrato: desfeito, ele fica, só sem pagar a dívida", async () => {
    const m = comContas();
    const [doExtrato] = m.lancamentos.lancar({
      contaId: m.itau.id,
      data: "2026-11-19",
      descricao: "PAGTO EMPRESTIMO",
      valorCentavos: -50_000,
    });
    const antes = m.dividas.listar()[0]!;
    const [pagar] = await m.tula(
      chamar("dividas__registrar_pagamento", { divida: "Empréstimo", valor: 500, lancamento: doExtrato!.id }),
    );
    expect(m.lancamentos.obterLancamento({ id: doExtrato!.id }).lancamento.dividaId).toBe(m.divida.id);

    m.desfazer(pagar);
    expect(m.lancamentos.obterLancamento({ id: doExtrato!.id }).lancamento.dividaId).toBeNull();
    expect(naLixeira(m, doExtrato!.id)).toBe(false);
    expect(m.dividas.listar()[0]!.saldoCentavos).toBe(antes.saldoCentavos);
  });

  test("planos.guardar: o que chega ao alvo conclui; desfeito, o plano volta a ativo e sem o valor", async () => {
    const m = comContas();
    const [guardar] = await m.tula(chamar("planos__guardar", { plano: "viagem", valor: 5000 }));
    expect(valor(guardar)).toMatchObject({
      plano: "Viagem",
      guardou: "R$ 5.000,00",
      guardado: "R$ 5.000,00",
      falta: "R$ 0,00",
      concluiu: true,
    });
    expect(m.planos.listar()[0]!.estado).toBe("concluido");

    m.desfazer(guardar);
    expect(m.planos.listar()[0]).toMatchObject({ estado: "ativo", guardadoCentavos: 0 });
  });
});

describe("volta 1 da revisão", () => {
  test("financas.lancar grava na moeda da conta e diz a moeda; a Tula pergunta quando a conta é de outra", async () => {
    const m = comContas();
    m.contas.criarConta({ nome: "Wise", tipo: "corrente", moeda: "USD" });
    const [lancar] = await m.tula(
      chamar("financas__lancar", { valor: 30, descricao: "Livro", conta: "Wise" }),
    );
    const dito = valor<{ valor: string }>(lancar).valor;
    expect(dito).toContain("US$");
    expect(dito).toContain("30,00");
    expect(dito).not.toContain("R$");
    expect(DE_FABRICA.tula.instrucoes).toContain(
      "se o usuário falou em reais e a conta é de outra moeda, pergunte em vez de lançar",
    );
  });

  test("financas.categorizar: o lançamento que você editou depois não volta de categoria", async () => {
    const m = comContas();
    const [cinema] = m.lancamentos.lancar({
      contaId: m.itau.id,
      data: HOJE,
      descricao: "Cinema",
      valorCentavos: -3_000,
      categoriaId: "lazer",
    });
    const [categorizar] = await m.tula(
      chamar("financas__categorizar", { lancamento: cinema!.id, categoria: "Restaurantes" }),
    );
    m.lancamentos.definirLancamento({ id: cinema!.id, descricao: "Cinema e pipoca" });
    expect(() => m.desfazer(categorizar)).toThrow("Não deu para desfazer: o lançamento foi mudado depois");
    expect(m.lancamentos.obterLancamento({ id: cinema!.id }).lancamento.categoriaId).toBe("restaurantes");
  });

  test("financas.criar_regra: a regra que você editou depois fica", async () => {
    const m = comContas();
    const [regra] = await m.tula(
      chamar("financas__criar_regra", { padrao: "IFOOD", categoria: "Restaurantes" }),
    );
    const id = volta<{ id: string }>(regra).id;
    m.relogio.ms += 1000;
    m.categorias.definirRegra({ id, categoriaId: "mercado" });
    expect(() => m.desfazer(regra)).toThrow("Não deu para desfazer: a regra foi mudada depois");
    expect(m.categorias.regras().find((r) => r.id === id)?.categoriaId).toBe("mercado");
  });

  test("dividas.registrar_pagamento: depois de outro pagamento, o primeiro não se desfaz", async () => {
    const m = comContas();
    const [primeiro] = await m.tula(
      chamar("dividas__registrar_pagamento", { divida: "Empréstimo", valor: 500, data: "2026-11-19" }),
    );
    const [segundo] = await m.tula(
      chamar("dividas__registrar_pagamento", { divida: "Empréstimo", valor: 100, data: "2026-12-21" }),
    );
    valor(segundo);
    const depois = m.dividas.listar()[0]!.saldoCentavos;
    expect(() => m.desfazer(primeiro)).toThrow("Não deu para desfazer: a dívida mudou depois do pagamento");
    expect(m.dividas.listar()[0]!.saldoCentavos).toBe(depois);
  });

  test("planos.guardar: depois de outro movimento, o primeiro não se desfaz", async () => {
    const m = comContas();
    const [primeiro] = await m.tula(chamar("planos__guardar", { plano: "Viagem", valor: 100 }));
    await m.tula(chamar("planos__guardar", { plano: "Viagem", valor: 50 }));
    expect(() => m.desfazer(primeiro)).toThrow("Não deu para desfazer: o plano mudou depois");
    expect(m.planos.listar()[0]!.guardadoCentavos).toBe(15_000);
  });

  test("planos.guardar desfeito na virada do mês devolve o aporte gravado antes, sem recalcular", async () => {
    const m = comContas();
    const aporteGravado = () =>
      (
        m.db
          .prepare("SELECT aporte_mensal_sugerido_centavos AS a FROM planos WHERE id = ?")
          .get(m.plano.id) as {
          a: number | null;
        }
      ).a;
    const antes = aporteGravado();
    m.relogio.ms = Date.parse("2026-11-30T23:00:00.000-03:00");
    const [guardar] = await m.tula(chamar("planos__guardar", { plano: "Viagem", valor: 1000 }));
    expect(aporteGravado()).not.toBe(antes);

    m.relogio.ms = Date.parse("2026-12-01T00:30:00.000-03:00");
    m.desfazer(guardar);
    expect(aporteGravado()).toBe(antes);
    // Recalculado no dia do desfazer, daria outro valor.
    expect(aporteSugerido(500_000, "2027-06-30", "2026-12-01").aporteCentavos).not.toBe(antes);
    expect(m.planos.listar()[0]).toMatchObject({ estado: "ativo", guardadoCentavos: 0 });
  });

  test("financas.remanejar: só o número é o mês deste ano; o que já passou é recusado e pede o ano", async () => {
    const m = comContas();
    const [dezembro, outubro, novembro] = await m.tula(
      chamar("financas__remanejar", { de: "Lazer", para: "Mercado", valor: 10, mes: 12 }),
      chamar("financas__remanejar", { de: "Lazer", para: "Mercado", valor: 10, mes: 10 }),
      chamar("financas__remanejar", { de: "Lazer", para: "Mercado", valor: 10, mes: 11 }),
    );
    expect(valor(dezembro)).toMatchObject({ mes: "2026-12" });
    expect(erro(outubro)).toContain(
      "o mês 10 deste ano já passou: para remanejar um mês fechado, diga o ano (AAAA-MM)",
    );
    expect(valor(novembro)).toMatchObject({ mes: "2026-11" });
  });
});

describe("pela conversa", () => {
  test('"lança 30 de padaria ontem no Nubank" vai para a Tula e cria o lançamento com origem agente', async () => {
    const m = comContas();
    const conversas = new ServicoConversas(
      {
        repo: new RepositorioConversas(m.db),
        agentes: m.agentes,
        runtime: m.runtime,
        roteador: new Roteador(),
      },
      { conversa: () => {}, mensagem: () => {}, parcial: () => {} },
      { agora: m.agora },
    );
    m.falsos.tula.roteirizar([
      chamar("financas__lancar", { valor: 30, descricao: "Padaria", conta: "Nubank", data: "ontem" }),
      ...roteiros.resposta("Lancei R$ 30,00 de Padaria ontem no Nubank."),
    ]);
    const time = conversas.abrir({});
    const { agentes } = await conversas.enviar({
      conversaId: time.id,
      conteudo: "lança 30 de padaria ontem no Nubank",
    });
    await conversas.ocioso();

    expect(agentes).toEqual(["tula"]);
    expect(
      m.db
        .prepare(
          "SELECT conta_id, data, valor_centavos, origem, agente_id FROM lancamentos WHERE descricao = 'Padaria'",
        )
        .all(),
    ).toEqual([
      { conta_id: m.nubank.id, data: ONTEM, valor_centavos: -3_000, origem: "agente", agente_id: "tula" },
    ]);
  });
});
