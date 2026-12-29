import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  CONFIG_PADRAO,
  LancamentoCaptura,
  PreviaCaptura,
  type CamposCaptura,
  type PedidoLancar,
} from "@moductus/contrato";
import { afterEach, describe, expect, test, vi } from "vitest";
import { RepositorioAgentes } from "../../agentes/agentes.ts";
import { RepositorioExecucoes } from "../../agentes/execucoes.ts";
import { abrirBanco } from "../../banco/conexao.ts";
import { RepositorioNotificacoes, ServicoNotificacoes } from "../../notificacoes/notificacoes.ts";
import { RepositorioAgenda, ServicoAgenda } from "../agenda/agenda.ts";
import { RepositorioTarefasDoDia } from "../agenda/tarefas-do-dia.ts";
import { RepositorioCategorias, ServicoCategorias } from "../financas/categorias.ts";
import { RepositorioContas, ServicoContas } from "../financas/contas.ts";
import { RepositorioLancamentos, ServicoLancamentos } from "../financas/lancamentos.ts";
import { RepositorioOrcamento, ServicoOrcamento } from "../financas/orcamento.ts";
import { RepositorioLembretes, ServicoLembretes } from "../lembretes/lembretes.ts";
import { RepositorioNotas, ServicoNotas } from "../notas/notas.ts";
import { RepositorioTarefas } from "../tarefas/repositorio.ts";
import { ServicoTarefas } from "../tarefas/tarefas.ts";
import {
  AVISO_ESCOLHA_A_CONTA,
  AVISO_GASTO_SEM_CONTAS,
  AVISO_LEMBRETE_VIRA_TAREFA,
  AVISO_MEMORIA,
  AVISO_OUTRA_MOEDA,
  ErroDaCaptura,
  MENSAGEM_DESFAZER_SUMIU,
  MENSAGEM_EVENTO_SEM_DIA,
  MENSAGEM_GASTO_SEM_CONTA,
  MENSAGEM_GASTO_SEM_VALOR,
  MENSAGEM_HORA_SEM_DIA,
  MENSAGEM_JA_DESFEITO,
  MENSAGEM_LEMBRETE_MUDA_O_DIA,
  MENSAGEM_LEMBRETE_SEM_HORA,
  MENSAGEM_PRAZO_DESFAZER,
  MENSAGEM_REPETICAO,
  PRAZO_DESFAZER_MS,
  ServicoCaptura,
} from "./captura.ts";
import { atendentesDaCaptura, MENSAGEM_ERRO_INTERNO } from "./canal.ts";
import {
  NAO_PERGUNTOU,
  type Interpretacao,
  type Interprete,
  type PedidoInterpretar,
  type RespostaDoModelo,
} from "./modelo.ts";

const pastas: string[] = [];
const bancos: DatabaseSync[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const db of bancos.splice(0)) if (db.isOpen) db.close();
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true });
});

const FUSO = "America/Sao_Paulo";
/** Domingo, 18/10/2026, 09:00 em São Paulo (UTC−3, sem horário de verão). */
const DOMINGO_9H = "2026-10-18T12:00:00.000Z";

/** O que o modelo diria, com tudo vazio menos o que o teste pede. */
const resposta = (r: Partial<Interpretacao>): Interpretacao => ({
  tipo: null,
  titulo: null,
  dia: null,
  hora: null,
  duracaoMin: null,
  recorrencia: null,
  lembreteMinutosAntes: null,
  valorCentavos: null,
  ...r,
});

/** O modelo perguntado, com o que ele disse. */
const veio = (interpretacao: Interpretacao | null): Promise<RespostaDoModelo> =>
  Promise.resolve({ perguntou: true, interpretacao });

/**
 * Banco migrado de verdade e as quatro áreas de verdade (Tarefas, Lembretes, Agenda e Notas), com
 * um relógio que só anda quando o teste manda. O modelo, quando há, é uma função do teste: nenhum
 * provedor, nenhuma rede.
 */
function montar(opcoes: { interpretar?: Interprete | null } = {}) {
  const pasta = mkdtempSync(join(tmpdir(), "moductus-captura-"));
  pastas.push(pasta);
  const db = abrirBanco(pasta, { duravel: false });
  bancos.push(db);
  const relogio = { agora: new Date(DOMINGO_9H) };
  const agora = () => relogio.agora;
  const andar = (ms: number) => {
    relogio.agora = new Date(relogio.agora.getTime() + ms);
  };
  const notas = new ServicoNotas(new RepositorioNotas(db), { mudou: () => {} }, { agora });
  const tarefas = new ServicoTarefas(
    new RepositorioTarefas(db),
    { lerFuso: () => FUSO, notas },
    { tarefas: () => {}, listas: () => {}, lembretes: () => {} },
    { agora },
  );
  const agentes = new RepositorioAgentes(db);
  const notificacoes = new ServicoNotificacoes(
    new RepositorioNotificacoes(db),
    {
      agentes: () => agentes.agentes().map((a) => ({ id: a.id, nome: a.nome })),
      silencio: () => CONFIG_PADRAO.silencio,
      windows: {
        mostrar: () => Promise.resolve(),
        retirar: () => Promise.resolve(),
        telaCheia: () => Promise.resolve(false),
      },
    },
    { estado: () => {}, nova: () => {}, naoVistas: () => {} },
  );
  const lembretes = new ServicoLembretes(
    new RepositorioLembretes(db),
    { lerFuso: () => FUSO, notificacoes },
    { mudou: () => {}, hoje: () => {} },
    { agora },
  );
  const agenda = new ServicoAgenda(
    {
      repo: new RepositorioAgenda(db),
      tarefas: new RepositorioTarefasDoDia(db),
      chamadas: new RepositorioExecucoes(db),
      lerDia: () => ({ fuso: FUSO, expediente: { inicio: "09:00", fim: "18:00" } }),
    },
    { mudou: () => {}, calendarios: () => {} },
    { agora },
  );
  const semAviso = { mudou: () => {} };
  const contas = new ServicoContas(new RepositorioContas(db), { lerFuso: () => FUSO }, semAviso, { agora });
  const categorias = new ServicoCategorias(new RepositorioCategorias(db), semAviso, { agora });
  const lancamentos = new ServicoLancamentos(
    new RepositorioLancamentos(db),
    { contas, categorias, lerFuso: () => FUSO },
    semAviso,
    { agora },
  );
  const orcamento = new ServicoOrcamento(
    new RepositorioOrcamento(db),
    { lancamentos, lerFuso: () => FUSO },
    semAviso,
    { agora },
  );
  const missoes = { lembrete: 0 };
  const captura = new ServicoCaptura(
    {
      lerFuso: () => FUSO,
      tarefas,
      lembretes,
      agenda,
      notas,
      financas: { contas, categorias, lancamentos, orcamento },
      interpretar: opcoes.interpretar ?? null,
      pediuLembrete: () => missoes.lembrete++,
    },
    { agora },
  );
  return {
    db,
    captura,
    tarefas,
    lembretes,
    agenda,
    notas,
    contas,
    categorias,
    lancamentos,
    orcamento,
    andar,
    missoes,
  };
}

type Montado = ReturnType<typeof montar>;

/** Entende e lança com o tipo da prévia (ou o do "Na verdade é"), como o Enter faz. */
async function capturar(m: Montado, texto: string, outro?: Partial<PedidoLancar>) {
  const previa = PreviaCaptura.parse(await m.captura.entender({ texto }));
  const pedido = { texto, tipo: previa.tipo, campos: previa.campos, ...outro } as PedidoLancar;
  const lancamento = LancamentoCaptura.parse(await m.captura.lancar(pedido));
  return { previa, lancamento };
}

const vazios = (titulo: string): CamposCaptura => ({
  titulo,
  dia: null,
  hora: null,
  duracaoMin: null,
  recorrencia: null,
  lembreteMinutosAntes: null,
  listaId: null,
  valorCentavos: null,
  contaId: null,
  categoriaId: null,
});

describe("entender", () => {
  test("a prévia diz o tipo, os campos, o trecho e as alternativas, sem criar nada", async () => {
    const m = montar();
    const previa = await m.captura.entender({ texto: "  ligar pro banco amanhã 15h  " });
    expect(PreviaCaptura.parse(previa)).toEqual({
      texto: "ligar pro banco amanhã 15h",
      tipo: "tarefa",
      campos: { ...vazios("ligar pro banco"), dia: "2026-10-19", hora: "15:00" },
      trechos: [
        { campo: "dia", inicio: 16, fim: 22 },
        { campo: "hora", inicio: 23, fim: 26 },
      ],
      alternativas: ["lembrete", "evento", "nota"],
      aviso: null,
      entendidoPor: "codigo",
      gasto: null,
    });
    expect(m.tarefas.listar({})).toEqual([]);
  });

  test("memória diz que ainda não chegou e oferece nota ou tarefa", async () => {
    const m = montar();
    const memoria = await m.captura.entender({ texto: "guarda isso: a senha do wifi é jabuticaba" });
    expect(memoria).toMatchObject({
      tipo: "memoria",
      aviso: AVISO_MEMORIA,
      alternativas: ["nota", "tarefa"],
    });
  });

  test("a lista citada na frase vem pelo id", async () => {
    const m = montar();
    const viagem = m.tarefas.criarLista({ nome: "Viagem" });
    const previa = await m.captura.entender({ texto: "comprar protetor #viagem" });
    expect(previa.campos.listaId).toBe(viagem.id);
    const { lancamento } = await capturar(m, "comprar protetor #viagem");
    expect(m.tarefas.obter({ id: lancamento.itemId }).listaId).toBe(viagem.id);
  });

  test("frase só de sinais de controle é recusada com explicação", async () => {
    const m = montar();
    await expect(m.captura.entender({ texto: "\u0001\u0002" })).rejects.toBeInstanceOf(ErroDaCaptura);
  });
});

/**
 * As contas e regras da tabela: uma conta de cada tipo (o débito e o pix caem na corrente) e as
 * regras que você teria ensinado. As categorias são as semeadas (029).
 */
function comFinancas(m: Montado = montar()) {
  const nubank = m.contas.criarConta({ nome: "Nubank", tipo: "corrente" });
  const inter = m.contas.criarConta({
    nome: "Cartão Inter",
    tipo: "cartao",
    diaFechamento: 5,
    diaVencimento: 12,
  });
  const carteira = m.contas.criarConta({ nome: "Carteira", tipo: "carteira" });
  const poupanca = m.contas.criarConta({ nome: "Poupança", tipo: "poupanca" });
  const regra = (padrao: string, categoriaId: string) =>
    m.categorias.criarRegra({ padrao, tipoPadrao: "contem", categoriaId });
  const uber = regra("UBER", "transporte");
  regra("IFOOD", "restaurantes");
  regra("NETFLIX", "assinaturas");
  regra("ALUGUEL", "casa");
  regra("FARMACIA", "saude");
  regra("PADARIA", "mercado");
  return { ...m, nubank, inter, carteira, poupanca, uber };
}

type ContaDaTabela = "nubank" | "inter" | "carteira" | "poupanca";

/** Valor, descrição, categoria, conta e data que a prévia tem de dar. */
type EsperadoGasto = [number, string, string | null, ContaDaTabela | null, string];

/**
 * Hoje é domingo, 18/10/2026: "ontem" é 17, "sexta" é 16, "quinta" é 15 e "dia 5" é 05/10 (no gasto,
 * a data conta para trás). Sem conta na frase, com as quatro contas, a conta fica vazia.
 */
const GASTOS: [string, EsperadoGasto][] = [
  ["45 de mercado no débito", [4500, "mercado", "mercado", "nubank", "2026-10-18"]],
  ["gastei 12,50 de café ontem", [1250, "café", null, null, "2026-10-17"]],
  ["uber 23 no crédito", [2300, "uber", "transporte", "inter", "2026-10-18"]],
  ["R$ 1.200 aluguel dia 5", [120000, "aluguel", "casa", null, "2026-10-05"]],
  ["ifood 58,90 no cartão", [5890, "ifood", "restaurantes", "inter", "2026-10-18"]],
  ["paguei 30 de padaria no pix", [3000, "padaria", "mercado", "nubank", "2026-10-18"]],
  ["R$ 32,90 farmácia na carteira", [3290, "farmácia", "saude", "carteira", "2026-10-18"]],
  ["almoço 28 reais em dinheiro", [2800, "almoço", null, "carteira", "2026-10-18"]],
  ["netflix 55,90 no cartão Inter", [5590, "netflix", "assinaturas", "inter", "2026-10-18"]],
  ["gastei 120 no posto ontem", [12000, "posto", null, null, "2026-10-17"]],
  ["café R$ 7,50 no Nubank", [750, "café", null, "nubank", "2026-10-18"]],
  ["45 de mercado no crédito ontem", [4500, "mercado", "mercado", "inter", "2026-10-17"]],
  ["R$ 89,90 ração dos pets no débito", [8990, "ração dos pets", "pets", "nubank", "2026-10-18"]],
  ["uber R$ 18,40 sexta", [1840, "uber", "transporte", null, "2026-10-16"]],
  ["paguei 200 de luz na conta Nubank", [20000, "luz", null, "nubank", "2026-10-18"]],
  ["gastei 15 de estacionamento pelo pix", [1500, "estacionamento", null, "nubank", "2026-10-18"]],
  ["aluguel 1.800 reais dia 10 no débito", [180000, "aluguel", "casa", "nubank", "2026-10-10"]],
  ["R$ 50 de presente com o cartão Inter", [5000, "presente", null, "inter", "2026-10-18"]],
  ["60 de lazer no débito", [6000, "lazer", "lazer", "nubank", "2026-10-18"]],
  ["gastei 300 de viagens no crédito", [30000, "viagens", "viagens", "inter", "2026-10-18"]],
  ["R$ 12 pão na padaria em dinheiro", [1200, "pão na padaria", "mercado", "carteira", "2026-10-18"]],
  ["uber 32,50 no débito do Nubank", [3250, "uber", "transporte", "nubank", "2026-10-18"]],
  ["45,90 de mercado no cartão de crédito", [4590, "mercado", "mercado", "inter", "2026-10-18"]],
  ["o corte custou 45 no pix", [4500, "o corte", null, "nubank", "2026-10-18"]],
  ["R$ 25,00 ifood ontem no crédito", [2500, "ifood", "restaurantes", "inter", "2026-10-17"]],
  ["gastei 9,90 de netflix", [990, "netflix", "assinaturas", null, "2026-10-18"]],
  ["R$ 150 farmácia dia 12 no Nubank", [15000, "farmácia", "saude", "nubank", "2026-10-12"]],
  ["70 de mercado na poupança", [7000, "mercado", "mercado", "poupanca", "2026-10-18"]],
  ["paguei 42 de uber na quinta pelo cartão Inter", [4200, "uber", "transporte", "inter", "2026-10-15"]],
  ["R$ 1.285,50 compras no débito", [128550, "compras", "compras", "nubank", "2026-10-18"]],
  ["35 de pets no pix", [3500, "pets", "pets", "nubank", "2026-10-18"]],
  ["R$ 64 de uber em dinheiro", [6400, "uber", "transporte", "carteira", "2026-10-18"]],
];

describe("gasto", () => {
  test("a tabela tem pelo menos 30 frases", () => {
    expect(GASTOS.length).toBeGreaterThanOrEqual(30);
  });

  test.each(GASTOS)("%s", async (texto, [valor, descricao, categoria, conta, dia]) => {
    const m = comFinancas();
    const previa = PreviaCaptura.parse(await m.captura.entender({ texto }));
    const contaId = conta === null ? null : m[conta].id;
    expect(previa.tipo).toBe("gasto");
    // Sem data na frase, o campo fica vazio e o gasto é de hoje.
    expect({ ...previa.campos, dia: previa.campos.dia ?? "2026-10-18" }).toMatchObject({
      valorCentavos: valor,
      titulo: descricao,
      categoriaId: categoria,
      contaId,
      dia,
    });
    // Sem a conta na frase e com quatro contas, a prévia pede a conta.
    expect(previa.aviso).toBe(contaId === null ? AVISO_ESCOLHA_A_CONTA : null);
    expect(previa.alternativas).toEqual(["tarefa", "nota"]);
  });

  test("frase de tarefa com valor continua tarefa, com o valor e a conta no título", async () => {
    const m = comFinancas();
    const previa = await m.captura.entender({ texto: "pagar 300 do aluguel amanhã" });
    expect(previa).toMatchObject({
      tipo: "tarefa",
      campos: { titulo: "pagar 300 do aluguel", dia: "2026-10-19", valorCentavos: null, contaId: null },
      gasto: null,
    });
    const noNubank = await m.captura.entender({ texto: "pagar 300 do aluguel amanhã no Nubank" });
    expect(noNubank).toMatchObject({ tipo: "tarefa", campos: { titulo: "pagar 300 do aluguel no Nubank" } });
  });

  test("sem conta cadastrada, a prévia pede a conta e o lançar recusa", async () => {
    const m = montar();
    const previa = await m.captura.entender({ texto: "45 de mercado no débito" });
    expect(previa).toMatchObject({
      tipo: "gasto",
      campos: { titulo: "mercado", valorCentavos: 4500, contaId: null, categoriaId: "mercado" },
      aviso: AVISO_GASTO_SEM_CONTAS,
      gasto: { conta: null, categoria: "Mercado", orcamento: null },
    });
    await expect(
      m.captura.lancar({ texto: "45 de mercado no débito", tipo: "gasto", campos: previa.campos }),
    ).rejects.toThrow(new ErroDaCaptura(MENSAGEM_GASTO_SEM_CONTA));
    expect(m.lancamentos.lancamentos().itens).toEqual([]);
  });

  test("com uma conta só, ela vale; com duas do mesmo meio, a prévia pede qual", async () => {
    const m = montar();
    const nubank = m.contas.criarConta({ nome: "Nubank", tipo: "corrente" });
    expect((await m.captura.entender({ texto: "45 de mercado" })).campos.contaId).toBe(nubank.id);
    m.contas.criarConta({ nome: "Itaú", tipo: "corrente" });
    const duas = await m.captura.entender({ texto: "45 de mercado no débito" });
    expect(duas).toMatchObject({ campos: { contaId: null }, aviso: AVISO_ESCOLHA_A_CONTA });
    const itau = await m.captura.entender({ texto: "45 de mercado no débito do Itaú" });
    expect(itau.aviso).toBeNull();
    expect(itau.gasto?.conta).toBe("Itaú");
  });

  test("o meio que nenhuma conta tem não cai na conta única: a prévia pede a conta", async () => {
    const m = montar();
    m.contas.criarConta({ nome: "Nubank", tipo: "corrente" });
    const previa = await m.captura.entender({ texto: "45 no crédito" });
    expect(previa).toMatchObject({
      tipo: "gasto",
      campos: { titulo: "Gasto", contaId: null },
      aviso: AVISO_ESCOLHA_A_CONTA,
    });
  });

  test("valor dito em reais numa conta de outra moeda avisa; o número sozinho, não", async () => {
    const m = montar();
    m.contas.criarConta({ nome: "Conta em dólar", tipo: "corrente", moeda: "USD" });
    const emReais = await m.captura.entender({ texto: "R$ 45 de mercado" });
    expect(emReais.aviso).toBe(AVISO_OUTRA_MOEDA("Conta em dólar", "USD"));
    expect((await m.captura.entender({ texto: "45 reais de mercado" })).aviso).toBe(
      AVISO_OUTRA_MOEDA("Conta em dólar", "USD"),
    );
    expect((await m.captura.entender({ texto: "45 de mercado" })).aviso).toBeNull();
    // O aviso não impede: o gasto se lança na moeda da conta.
    await m.captura.lancar({ texto: "R$ 45 de mercado", tipo: "gasto", campos: emReais.campos });
    expect(m.lancamentos.lancamentos().itens[0]).toMatchObject({ valorCentavos: -4500, moeda: "USD" });
  });

  test("lança na conta e na categoria, saindo dela, e desfaz por 10 s", async () => {
    const m = comFinancas();
    const { previa, lancamento } = await capturar(m, "uber 23 no crédito");
    expect(lancamento.tipo).toBe("gasto");
    expect(previa.gasto).toEqual({ conta: "Cartão Inter", categoria: "Transporte", orcamento: null });
    const [feito] = m.lancamentos.lancamentos().itens;
    expect(feito).toMatchObject({
      id: lancamento.itemId,
      contaId: m.inter.id,
      data: "2026-10-18",
      descricao: "uber",
      valorCentavos: -2300,
      categoriaId: "transporte",
      origem: "usuario",
    });
    // No cartão, cai na fatura; a regra que deu a categoria conta o uso.
    expect(feito?.faturaId).not.toBeNull();
    expect(m.categorias.regras().find((r) => r.id === m.uber.id)?.vezesAplicada).toBe(1);

    await m.captura.desfazer({ id: lancamento.id });
    expect(m.lancamentos.lancamentos().itens).toEqual([]);

    const outro = await capturar(m, "45 de mercado no débito");
    m.andar(PRAZO_DESFAZER_MS + 1);
    await expect(m.captura.desfazer({ id: outro.lancamento.id })).rejects.toThrow(
      new ErroDaCaptura(MENSAGEM_PRAZO_DESFAZER("gasto")),
    );
    expect(m.lancamentos.lancamentos().itens).toHaveLength(1);
  });

  test("os campos corrigidos com Tab valem no lançamento", async () => {
    const m = comFinancas();
    const previa = await m.captura.entender({ texto: "45 de mercado" });
    const campos = {
      ...previa.campos,
      titulo: "Feira",
      valorCentavos: 5200,
      contaId: m.carteira.id,
      categoriaId: null,
      dia: "2026-10-16",
    };
    const lancamento = await m.captura.lancar({ texto: "45 de mercado", tipo: "gasto", campos });
    expect(m.lancamentos.lancamentos().itens[0]).toMatchObject({
      id: lancamento.itemId,
      contaId: m.carteira.id,
      data: "2026-10-16",
      descricao: "Feira",
      valorCentavos: -5200,
      categoriaId: null,
    });
    await expect(
      m.captura.lancar({ texto: "45 de mercado", tipo: "gasto", campos: { ...campos, valorCentavos: null } }),
    ).rejects.toThrow(new ErroDaCaptura(MENSAGEM_GASTO_SEM_VALOR));
  });

  test("a prévia traz a linha do orçamento do mês com o gasto somado", async () => {
    const m = comFinancas();
    // O quadro `Captura`: "Outubro fica em R$ 1.285 de R$ 1.980 · Mercado chega a 93% do orçamento".
    m.orcamento.definirOrcamento({ categoriaId: "mercado", mes: null, limiteCentavos: 60_000 });
    m.orcamento.definirOrcamento({ categoriaId: "transporte", mes: null, limiteCentavos: 38_000 });
    m.orcamento.definirOrcamento({ categoriaId: "lazer", mes: null, limiteCentavos: 100_000 });
    const gasto = (valor: number, categoriaId: string) =>
      m.lancamentos.lancar({
        contaId: m.nubank.id,
        data: "2026-10-02",
        descricao: "Antes",
        valorCentavos: -valor,
        categoriaId,
      });
    gasto(51_300, "mercado");
    gasto(30_000, "transporte");
    gasto(42_700, "lazer");
    const previa = await m.captura.entender({ texto: "45 de mercado no débito" });
    expect(previa.gasto?.orcamento).toEqual({
      mes: "2026-10",
      gastoCentavos: 128_500,
      limiteCentavos: 198_000,
      categoria: { categoriaId: "mercado", nome: "Mercado", percentual: 93 },
    });
    // Sem categoria com limite, o total do mês não muda e a categoria não aparece.
    const cafe = await m.captura.entender({ texto: "45 de café no débito" });
    expect(cafe.gasto?.orcamento).toMatchObject({ gastoCentavos: 124_000, categoria: null });
    // Trocou a categoria ou o valor com Tab: a linha vem de novo, pelo serviço.
    const pedido = { contaId: m.nubank.id, categoriaId: "lazer", valorCentavos: 10_000, dia: "2026-10-18" };
    expect(m.captura.orcamentoDoGasto(pedido)).toMatchObject({
      gastoCentavos: 134_000,
      categoria: { nome: "Lazer", percentual: 53 },
    });
    // O limite de todo mês vale em setembro; conta fora do real não tem linha.
    expect(m.captura.orcamentoDoGasto({ ...pedido, dia: "2026-09-30" })).toMatchObject({
      gastoCentavos: 10_000,
      categoria: { nome: "Lazer", percentual: 10 },
    });
    const dolar = m.contas.criarConta({ nome: "Conta em dólar", tipo: "corrente", moeda: "USD" });
    expect(m.captura.orcamentoDoGasto({ ...pedido, contaId: dolar.id })).toBeNull();
    expect(
      (await m.captura.entender({ texto: "45 de mercado na conta em dólar" })).gasto?.orcamento,
    ).toBeNull();
  });

  test("mês sem orçamento não tem linha, e o canal atende a linha de novo", async () => {
    const m = comFinancas();
    expect((await m.captura.entender({ texto: "45 de mercado no débito" })).gasto?.orcamento).toBeNull();
    const canal = atendentesDaCaptura(m.captura);
    await expect(
      canal["captura.orcamento"]({
        contaId: m.nubank.id,
        categoriaId: null,
        valorCentavos: 100,
        dia: "2026-10-18",
      }),
    ).resolves.toBeNull();
  });
});

describe("sem provedor", () => {
  test("a frase que o código não entende vira tarefa sem data na Entrada", async () => {
    const m = montar();
    const { previa, lancamento } = await capturar(m, "comprar pão");
    expect(previa).toMatchObject({ tipo: "tarefa", campos: vazios("comprar pão"), entendidoPor: "codigo" });
    const tarefa = m.tarefas.obter({ id: lancamento.itemId });
    expect(tarefa).toMatchObject({ titulo: "comprar pão", listaId: "entrada", venceEm: null, hora: null });
    expect(m.missoes.lembrete).toBe(0);
  });
});

describe("com o modelo da Alba", () => {
  test("só entra quando a janela pede e o código não reconhece nada além do título", async () => {
    const pedidos: PedidoInterpretar[] = [];
    const interpretar: Interprete = (pedido) => {
      pedidos.push(pedido);
      return veio(resposta({ tipo: "lembrete", titulo: "regar as plantas", hora: "18:00" }));
    };
    const m = montar({ interpretar });
    const frase = "não esquecer das plantas no fim da tarde";
    await m.captura.entender({ texto: "ligar pro banco amanhã 15h", comModelo: true });
    // Sem a flag, a frase que o código não entende fica com ele: tarefa sem data, nenhuma execução.
    expect(await m.captura.entender({ texto: frase })).toMatchObject({
      tipo: "tarefa",
      campos: vazios(frase),
      entendidoPor: "codigo",
    });
    expect(pedidos).toHaveLength(0);

    const previa = await m.captura.entender({ texto: frase, comModelo: true });
    expect(pedidos.map((p) => [p.texto, p.hoje, p.agora])).toEqual([[frase, "2026-10-18", "09:00"]]);
    // Hora sem dia é hoje (ainda não passou); o trecho não vem, porque o modelo não diz onde estava.
    expect(previa).toMatchObject({
      tipo: "lembrete",
      campos: { titulo: "regar as plantas", dia: "2026-10-18", hora: "18:00" },
      trechos: [],
      entendidoPor: "modelo",
    });
    // A mesma frase no mesmo dia não pergunta de novo.
    await m.captura.entender({ texto: frase, comModelo: true });
    expect(pedidos).toHaveLength(1);
  });

  test("o modelo que só repete o título, falha ou não responde deixa a prévia do código", async () => {
    const respostas: (() => Promise<RespostaDoModelo>)[] = [
      () => veio(resposta({ titulo: "outra coisa" })),
      () => Promise.reject(new Error("caiu")),
      () => veio(null),
    ];
    const m = montar({ interpretar: () => respostas.shift()!() });
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const texto of ["comprar pão", "comprar leite", "comprar café"]) {
      const previa = await m.captura.entender({ texto, comModelo: true });
      expect(previa).toMatchObject({ tipo: "tarefa", campos: vazios(texto), entendidoPor: "codigo" });
    }
    expect(erro).toHaveBeenCalledOnce();
  });

  test("a Alba que não podia ser chamada não deixa resposta guardada: acordada, pergunta", async () => {
    const respostas: RespostaDoModelo[] = [NAO_PERGUNTOU, { perguntou: true, interpretacao: null }];
    let chamadas = 0;
    const m = montar({
      interpretar: () => {
        chamadas++;
        return Promise.resolve(respostas.shift() ?? NAO_PERGUNTOU);
      },
    });
    await m.captura.entender({ texto: "comprar pão", comModelo: true });
    await m.captura.entender({ texto: "comprar pão", comModelo: true });
    expect(chamadas).toBe(2);
    // O "não sei" de quem perguntou fica guardado.
    await m.captura.entender({ texto: "comprar pão", comModelo: true });
    expect(chamadas).toBe(2);
  });

  test("evento sem dia e lembrete sem hora do modelo viram tarefa; antecedência só com hora", async () => {
    const respostas = [
      resposta({ tipo: "evento", titulo: "churrasco", duracaoMin: 180 }),
      resposta({ tipo: "lembrete", dia: "2026-10-20", lembreteMinutosAntes: 30 }),
    ];
    const m = montar({ interpretar: () => veio(respostas.shift()!) });
    expect(await m.captura.entender({ texto: "churras com a turma", comModelo: true })).toMatchObject({
      tipo: "tarefa",
      campos: { titulo: "churrasco", duracaoMin: 180, dia: null },
      entendidoPor: "modelo",
    });
    expect(await m.captura.entender({ texto: "vacina do gato", comModelo: true })).toMatchObject({
      tipo: "tarefa",
      campos: { titulo: "vacina do gato", dia: "2026-10-20", hora: null, lembreteMinutosAntes: null },
    });
  });

  test("qualquer frase nova cancela a pergunta da anterior, que fica com o código", async () => {
    const sinais: AbortSignal[] = [];
    const m = montar({
      interpretar: ({ sinal }) => {
        sinais.push(sinal);
        if (sinais.length !== 2) {
          return new Promise((resolve) =>
            sinal.addEventListener("abort", () => resolve({ perguntou: true, interpretacao: null })),
          );
        }
        return veio(resposta({ tipo: "nota", titulo: "ideia" }));
      },
    });
    const primeira = m.captura.entender({ texto: "comprar pã", comModelo: true });
    const segunda = await m.captura.entender({ texto: "comprar pão", comModelo: true });
    expect(segunda).toMatchObject({ tipo: "nota", entendidoPor: "modelo" });
    expect(sinais[0]!.aborted).toBe(true);
    expect(await primeira).toMatchObject({ tipo: "tarefa", entendidoPor: "codigo" });

    // A frase reconhecida, que não pergunta nada, também encerra a que esperava.
    const terceira = m.captura.entender({ texto: "comprar pã", comModelo: true });
    // A cancelada não ficou guardada como "não sei": a frase volta a perguntar.
    expect(sinais).toHaveLength(3);
    await m.captura.entender({ texto: "comprar pão amanhã" });
    expect(sinais[2]!.aborted).toBe(true);
    expect(await terceira).toMatchObject({ entendidoPor: "codigo" });
  });
});

describe("lançar pela área", () => {
  test("tarefa com dia e hora ganha o lembrete das Tarefas; antecedência dita conta como pedido de lembrete", async () => {
    const m = montar();
    const { lancamento } = await capturar(m, "ligar pro banco amanhã 15h");
    expect(lancamento).toMatchObject({ tipo: "tarefa", desfazerAte: "2026-10-18T12:00:10.000Z" });
    expect(m.tarefas.obter({ id: lancamento.itemId })).toMatchObject({
      titulo: "ligar pro banco",
      venceEm: "2026-10-19",
      hora: "15:00",
      lembreteMinutosAntes: 15,
    });
    expect(m.missoes.lembrete).toBe(0);

    const { lancamento: boleto } = await capturar(m, "pagar boleto amanhã 9h com lembrete 1 dia antes");
    expect(m.tarefas.obter({ id: boleto.itemId }).lembreteMinutosAntes).toBe(1440);
    expect(m.missoes.lembrete).toBe(1);
  });

  test("lembrete toca na hora dita e faz a missão da Alba", async () => {
    const m = montar();
    const { previa, lancamento } = await capturar(m, "me lembra de tomar remédio às 22h");
    expect(previa.tipo).toBe("lembrete");
    expect(lancamento.tipo).toBe("lembrete");
    const [lembrete] = m.lembretes.listar({});
    expect(lembrete).toMatchObject({
      id: lancamento.itemId,
      texto: "tomar remédio",
      quando: "2026-10-19T01:00:00.000Z",
      tarefaId: null,
    });
    expect(m.missoes.lembrete).toBe(1);
  });

  test("lembrete que repete com o aviso em outro dia vai como tarefa, que avisa antes de cada vez", async () => {
    const m = montar();
    const semanal = "me lembra de ligar pra mãe toda segunda 9h com lembrete 1 dia antes";
    const { previa, lancamento } = await capturar(m, semanal);
    expect(previa).toMatchObject({
      tipo: "tarefa",
      aviso: AVISO_LEMBRETE_VIRA_TAREFA,
      alternativas: ["evento", "nota"],
      campos: {
        dia: "2026-10-19",
        hora: "09:00",
        lembreteMinutosAntes: 1440,
        recorrencia: "FREQ=WEEKLY;BYDAY=MO",
      },
    });
    expect(m.tarefas.obter({ id: lancamento.itemId })).toMatchObject({
      titulo: "ligar pra mãe",
      recorrencia: "FREQ=WEEKLY;BYDAY=MO",
      lembreteMinutosAntes: 1440,
    });
    expect(m.lembretes.listar({})).toHaveLength(1);
    expect(m.lembretes.listar({})[0]).toMatchObject({ tarefaId: lancamento.itemId });

    const mensal = "me lembra de pagar o aluguel todo dia 10 às 9h com lembrete 1 dia antes";
    const doMes = await capturar(m, mensal);
    expect(doMes.previa).toMatchObject({
      tipo: "tarefa",
      aviso: AVISO_LEMBRETE_VIRA_TAREFA,
      campos: { recorrencia: "FREQ=MONTHLY;BYMONTHDAY=10", lembreteMinutosAntes: 1440 },
    });
    expect(m.tarefas.obter({ id: doMes.lancamento.itemId }).recorrencia).toBe("FREQ=MONTHLY;BYMONTHDAY=10");
    // Pedido direto como lembrete, a captura recusa e diz o que fazer.
    await expect(
      m.captura.lancar({ texto: semanal, tipo: "lembrete", campos: previa.campos }),
    ).rejects.toThrow(MENSAGEM_LEMBRETE_MUDA_O_DIA);

    // Aviso no mesmo dia, ou todo dia: o lembrete repete certo e continua lembrete.
    const mesmoDia = await m.captura.entender({
      texto: "me lembra de tomar remédio toda segunda 9h com lembrete 30 min antes",
    });
    expect(mesmoDia).toMatchObject({ tipo: "lembrete", aviso: null });
    const todoDia = await m.captura.entender({
      texto: "me lembra de regar as plantas todo dia 9h com lembrete 1 dia antes",
    });
    expect(todoDia.tipo).toBe("lembrete");
  });

  test("evento com hora dura uma hora; sem hora, é de dia inteiro", async () => {
    const m = montar();
    const { lancamento } = await capturar(m, "reunião com o contador quinta 10h");
    expect(m.agenda.obterEvento({ id: lancamento.itemId })).toMatchObject({
      titulo: "reunião com o contador",
      inicio: "2026-10-22T13:00:00.000Z",
      fim: "2026-10-22T14:00:00.000Z",
      diaInteiro: false,
      calendarioId: "local",
    });
    const { lancamento: diaTodo } = await capturar(m, "aniversário da Ana", {
      tipo: "evento",
      campos: { ...vazios("aniversário da Ana"), dia: "2026-10-25" },
    });
    expect(m.agenda.obterEvento({ id: diaTodo.itemId })).toMatchObject({
      inicio: "2026-10-25",
      fim: "2026-10-26",
      diaInteiro: true,
    });
  });

  test("o gasto lançado como tarefa ou nota leva a frase inteira, para o valor não se perder", async () => {
    const m = montar();
    const comoNota = await capturar(m, "45 de mercado no débito", { tipo: "nota" });
    expect(m.notas.obter({ id: comoNota.lancamento.itemId })).toMatchObject({
      titulo: "mercado",
      conteudo: "45 de mercado no débito",
    });
    // A data de hoje do gasto é só dele: como tarefa, a frase sem data continua sem data.
    const comoTarefa = await capturar(m, "45 de mercado no débito", { tipo: "tarefa" });
    expect(m.tarefas.obter({ id: comoTarefa.lancamento.itemId })).toMatchObject({
      notas: "45 de mercado no débito",
      venceEm: null,
    });
    const nota = await capturar(m, "nota: ideias para o presente", { tipo: "nota" });
    expect(m.notas.obter({ id: nota.lancamento.itemId }).conteudo).toBe("");
  });

  test("o que falta para o tipo é recusado com o que fazer, sem criar nada", async () => {
    const m = montar();
    const lancar = (tipo: PedidoLancar["tipo"], campos: Partial<CamposCaptura>) =>
      m.captura.lancar({ texto: "x", tipo, campos: { ...vazios("x"), ...campos } });
    await expect(lancar("lembrete", { dia: "2026-10-19" })).rejects.toThrow(MENSAGEM_LEMBRETE_SEM_HORA);
    await expect(lancar("evento", {})).rejects.toThrow(MENSAGEM_EVENTO_SEM_DIA);
    await expect(lancar("tarefa", { hora: "10:00" })).rejects.toThrow(MENSAGEM_HORA_SEM_DIA);
    await expect(lancar("tarefa", { dia: "2026-10-19", recorrencia: "FREQ=HOURLY" })).rejects.toThrow(
      MENSAGEM_REPETICAO("").slice(0, 30),
    );
    expect(m.tarefas.listar({})).toEqual([]);
    expect(m.lembretes.listar({})).toEqual([]);
  });
});

describe("desfazer", () => {
  test("dentro de 10 s apaga pela área; de novo, diz que já foi", async () => {
    const m = montar();
    const tarefa = await capturar(m, "comprar pão");
    const lembrete = await capturar(m, "me lembra de tomar remédio às 22h");
    const evento = await capturar(m, "reunião às 15h");
    const nota = await capturar(m, "nota: ideias", { tipo: "nota" });
    m.andar(PRAZO_DESFAZER_MS);
    for (const { lancamento } of [tarefa, lembrete, evento, nota]) {
      expect(await m.captura.desfazer({ id: lancamento.id })).toEqual(lancamento);
    }
    expect(m.tarefas.listar({})).toEqual([]);
    expect(m.lembretes.listar({})).toEqual([]);
    expect(() => m.agenda.obterEvento({ id: evento.lancamento.itemId })).toThrow();
    expect(() => m.notas.obter({ id: nota.lancamento.itemId })).toThrow();
    await expect(m.captura.desfazer({ id: tarefa.lancamento.id })).rejects.toThrow(MENSAGEM_JA_DESFEITO);
  });

  test("depois de 10 s explica por quê e onde tirar; o item fica", async () => {
    const m = montar();
    const { lancamento } = await capturar(m, "comprar pão");
    m.andar(PRAZO_DESFAZER_MS + 1);
    const recusa = m.captura.desfazer({ id: lancamento.id });
    await expect(recusa).rejects.toBeInstanceOf(ErroDaCaptura);
    await expect(m.captura.desfazer({ id: lancamento.id })).rejects.toThrow(
      MENSAGEM_PRAZO_DESFAZER("tarefa"),
    );
    expect(MENSAGEM_PRAZO_DESFAZER("tarefa")).toContain("10 s");
    expect(m.tarefas.obter({ id: lancamento.itemId }).estado).toBe("aberta");
    // O que o serviço não conhece (reiniciou, ou passou muito tempo) também diz por quê.
    await expect(m.captura.desfazer({ id: "01K7A0000000000000000000ZZ" })).rejects.toThrow(
      MENSAGEM_DESFAZER_SUMIU,
    );
  });

  test("o item apagado por fora antes do desfazer volta o erro da área e pode ser tentado de novo", async () => {
    const m = montar();
    const { lancamento } = await capturar(m, "nota: rascunho", { tipo: "nota" });
    m.notas.apagar({ id: lancamento.itemId });
    await expect(m.captura.desfazer({ id: lancamento.id })).rejects.toBeInstanceOf(ErroDaCaptura);
    await expect(m.captura.desfazer({ id: lancamento.id })).rejects.not.toThrow(MENSAGEM_JA_DESFEITO);
  });
});

describe("canal", () => {
  test("erro da regra vai como veio; falha por dentro vira um texto só", async () => {
    const m = montar();
    const canal = atendentesDaCaptura(m.captura);
    await expect(
      canal["captura.lancar"]({ texto: "x", tipo: "evento", campos: vazios("x") }),
    ).rejects.toThrow(MENSAGEM_EVENTO_SEM_DIA);
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    m.db.close();
    await expect(
      canal["captura.lancar"]({ texto: "x", tipo: "tarefa", campos: vazios("x") }),
    ).rejects.toThrow(new Error(MENSAGEM_ERRO_INTERNO));
    expect(erro).toHaveBeenCalledOnce();
  });
});
