// @vitest-environment happy-dom
import type {
  Conta,
  Divida,
  Fatura,
  Importacao,
  OrcamentoMes,
  Plano,
  ResumoMes,
  Simulacao,
} from "@moductus/contrato";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacidadeContexto } from "../../componentes/privacidade.ts";
import { auditar } from "../../teste/acessibilidade.ts";
import { Financas } from "./Financas.tsx";
import { tomarExtratoPendente } from "./importar.ts";
import { EXTRA_SIMULADO_CENTAVOS } from "./visao.ts";

// O serviço é falso: responde pelo `servidor` (valor ou função do pedido) e guarda os ouvintes.
const falso = vi.hoisted(() => ({
  pedidos: [] as { metodo: string; dados: unknown }[],
  ouvintes: new Map<string, Set<(dados: unknown) => void>>(),
  servidor: {} as Record<string, unknown>,
}));
vi.mock("../../servico/conexao.ts", () => ({
  useCanal: () => "conectado",
  servico: {
    pedir: (metodo: string, dados?: unknown) => {
      falso.pedidos.push({ metodo, dados });
      if (!(metodo in falso.servidor)) return Promise.reject(new Error(`sem resposta para ${metodo}`));
      const resposta = falso.servidor[metodo];
      try {
        return Promise.resolve(typeof resposta === "function" ? resposta(dados) : resposta);
      } catch (e) {
        return Promise.reject(e);
      }
    },
    ouvir: (nome: string, fn: (dados: unknown) => void) => {
      if (!falso.ouvintes.has(nome)) falso.ouvintes.set(nome, new Set());
      falso.ouvintes.get(nome)!.add(fn);
      return () => falso.ouvintes.get(nome)?.delete(fn);
    },
  },
}));
vi.mock("../../nativo/eventos.ts", () => ({
  useServico: () => ({ estado: "pronto", porta: 1, token: "t" }),
}));
// O alvo de soltar ouve a janela; aqui nada é solto.
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: () => Promise.resolve(() => undefined) }),
}));
// O diálogo é do Windows; a finalidade pela extensão é a de verdade.
const dialogo = vi.hoisted(() => ({ escolher: vi.fn<(primeiro?: string) => Promise<string | null>>() }));
vi.mock("../../nativo/arquivos.ts", async (original) => ({
  ...(await original<typeof import("../../nativo/arquivos.ts")>()),
  escolherArquivoDoUsuario: dialogo.escolher,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Sábado, 21 de novembro de 2026, meio-dia em São Paulo: o dia 21 de 30 é 70% do mês.
const AGORA = new Date("2026-11-21T15:00:00.000Z");
const INSTANTE = "2026-11-01T12:00:00.000Z";
const ORIGEM = { origem: "usuario" as const, agenteId: null, execucaoId: null };

const conta = (id: string, nome: string, saldoCentavos: number, extra: Partial<Conta> = {}): Conta => ({
  id,
  nome,
  tipo: "corrente",
  banco: null,
  moeda: "BRL",
  saldoInicialCentavos: 0,
  saldoInicialEm: null,
  diaFechamento: null,
  diaVencimento: null,
  limiteCentavos: null,
  contaPagamentoId: null,
  ativa: true,
  saldoCentavos,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const CONTAS = [
  conta("nubank", "Nubank", 311_230),
  conta("coop", "Cooperativa", 190_220),
  conta("poupanca", "Poupança", 320_000, { tipo: "poupanca" }),
  conta("cartao", "Cartão Nubank", -131_240, {
    tipo: "cartao",
    diaFechamento: 3,
    diaVencimento: 10,
    limiteCentavos: 500_000,
  }),
  // Arquivada: fora da lista e do saldo, mas o extrato antigo dela ainda tem nome.
  conta("antiga", "Conta antiga", 99_900, { ativa: false }),
];

const CATEGORIAS = [
  { id: "casa", nome: "Casa", categoriaPaiId: null },
  { id: "mercado", nome: "Mercado", categoriaPaiId: "casa" },
  { id: "compras", nome: "Compras", categoriaPaiId: null },
].map((c) => ({
  ...c,
  tipo: "gasto",
  cor: null,
  arquivada: false,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
}));

const linhaOrcamento = (
  categoriaId: string,
  gastoCentavos: number,
  limiteCentavos: number,
  situacao: "ok" | "alerta" | "estourado",
) => ({
  orcamentoId: `orc-${categoriaId}`,
  categoriaId,
  doMes: false,
  limiteCentavos,
  alertaPercentual: 85,
  gastoCentavos,
  percentual: Math.round((gastoCentavos / limiteCentavos) * 100),
  sobraCentavos: limiteCentavos - gastoCentavos,
  situacao,
  semana: null,
});

const ORCAMENTO: OrcamentoMes = {
  mes: "2026-11",
  linhas: [
    linhaOrcamento("mercado", 51_200, 60_000, "alerta"),
    linhaOrcamento("compras", 38_000, 35_000, "estourado"),
  ],
  limiteCentavos: 420_000,
  gastoCentavos: 321_400,
  semana: null,
};

const FATURA_ABERTA: Fatura = {
  id: "fat-dez",
  contaId: "cartao",
  mesReferencia: "2026-12",
  fechaEm: "2026-12-03",
  venceEm: "2026-12-10",
  totalCentavos: -131_240,
  estado: "aberta",
  pagamentoLancamentoId: null,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
};

// O saldo, a fatura da vez, o total do orçamento e a sobra prevista vêm do serviço, já calculados.
const RESUMO: ResumoMes = {
  mes: "2026-11",
  totais: {
    moeda: "BRL",
    entradasCentavos: 685_000,
    saidasCentavos: 321_477,
    sobraCentavos: 363_523,
    lancamentosEntrada: 2,
    lancamentosSaida: 71,
  },
  outrasMoedas: [],
  porCategoria: [],
  contas: CONTAS.filter((c) => c.ativa).map((c) => ({
    contaId: c.id,
    moeda: c.moeda,
    saldoCentavos: c.saldoCentavos,
  })),
  saldoCentavos: 821_450,
  contasNoSaldo: 3,
  cartoes: 1,
  faturas: [{ contaId: "cartao", moeda: "BRL", fatura: FATURA_ABERTA, quantiaCentavos: 131_240 }],
  faturaCentavos: 131_240,
  orcamento: {
    limiteCentavos: 420_000,
    gastoCentavos: 321_400,
    percentual: 77,
    percentualDoMes: 70,
    situacao: "alerta",
  },
  // O aluguel de R$ 2.500 ainda vence este mês.
  sobraPrevista: { sobraCentavos: 113_523, entradasPrevistasCentavos: 0, aVencerCentavos: 250_000 },
};

/** O resumo de outro mês: sem quanto do mês passou, e o gasto no ritmo fica "ok". */
const resumoDe = (mes: string): ResumoMes =>
  mes === RESUMO.mes
    ? RESUMO
    : { ...RESUMO, mes, orcamento: { ...RESUMO.orcamento!, percentualDoMes: null, situacao: "ok" } };

const DIVIDA: Divida = {
  id: "emprestimo",
  nome: "Empréstimo pessoal",
  credor: "Cooperativa",
  tipo: "emprestimo",
  saldoCentavos: 640_000,
  saldoEm: "2026-11-10",
  jurosMensalBp: 210,
  parcelaCentavos: 45_210,
  parcelasRestantes: 17,
  diaVencimento: 10,
  quitadaEm: null,
  custoTotalCentavos: 121_801,
  proximaParcelaEm: "2026-12-10",
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
};

const SIMULACAO: Simulacao = {
  extraMensalCentavos: EXTRA_SIMULADO_CENTAVOS,
  semExtra: {
    meses: 16,
    terminaEm: "2028-03",
    jurosPagosCentavos: 121_801,
    quitacoes: [{ id: "emprestimo", mes: "2028-03" }],
  },
  maiorJuro: {
    meses: 11,
    terminaEm: "2027-10",
    jurosPagosCentavos: 78_583,
    quitacoes: [{ id: "emprestimo", mes: "2027-10" }],
  },
  menorSaldo: {
    meses: 11,
    terminaEm: "2027-10",
    jurosPagosCentavos: 78_583,
    quitacoes: [{ id: "emprestimo", mes: "2027-10" }],
  },
  recomendacao: { estrategia: "maiorJuro", economiaCentavos: 0 },
};

const plano = (id: string, nome: string, extra: Partial<Plano>): Plano => ({
  id,
  nome,
  valorAlvoCentavos: 100_000,
  prazo: null,
  contaId: null,
  estado: "ativo",
  guardadoCentavos: 0,
  faltaCentavos: 100_000,
  aporteMensalSugeridoCentavos: null,
  prazoPassou: false,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const PLANOS = [
  plano("reserva", "Reserva de emergência", {
    valorAlvoCentavos: 900_000,
    guardadoCentavos: 300_000,
    faltaCentavos: 600_000,
    prazo: "2028-01-31",
    aporteMensalSugeridoCentavos: 40_000,
  }),
  plano("viagem", "Viagem de dezembro", {
    valorAlvoCentavos: 250_000,
    guardadoCentavos: 180_000,
    faltaCentavos: 70_000,
    prazo: "2026-12-31",
    aporteMensalSugeridoCentavos: 35_000,
  }),
  plano("tv", "Televisão", { estado: "concluido", guardadoCentavos: 100_000, faltaCentavos: 0 }),
];

const importacao = (id: string, extra: Partial<Importacao>): Importacao => ({
  id,
  contaId: "nubank",
  arquivoNome: `${id}.ofx`,
  formato: "ofx",
  perfilId: null,
  periodoInicio: null,
  periodoFim: null,
  lancamentosNovos: 10,
  lancamentosIgnorados: 0,
  estado: "concluida",
  erro: null,
  ...ORIGEM,
  criadoEm: "2026-11-20T15:00:00.000Z",
  atualizadoEm: "2026-11-20T15:00:00.000Z",
  ...extra,
});

// A mais nova foi desfeita: o último extrato que vale é o de ontem.
const IMPORTACOES = [
  importacao("desfeita", { estado: "desfeita", criadoEm: "2026-11-21T14:00:00.000Z" }),
  importacao("nubank-novembro", {}),
];

function responder() {
  falso.servidor = {
    "config.obter": { config: { dia: { fuso: "America/Sao_Paulo" } }, portable: false, falhasAtalhos: {} },
    "financas.contas": CONTAS,
    "financas.categorias": CATEGORIAS,
    "financas.resumo": ({ mes }: { mes: string }) => resumoDe(mes),
    "financas.orcamento": ({ mes }: { mes: string }) => ({ ...ORCAMENTO, mes }),
    "dividas.listar": [DIVIDA],
    "dividas.simular": SIMULACAO,
    "planos.listar": PLANOS,
    "importacao.listar": IMPORTACOES,
  };
}

const ir = vi.fn();
let raiz: Root | null = null;
let recipiente: HTMLElement;

async function montar(privacidade = false) {
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
  await act(async () =>
    raiz!.render(
      <PrivacidadeContexto.Provider value={privacidade}>
        <Financas secao="visao" ir={ir} />
      </PrivacidadeContexto.Provider>,
    ),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(AGORA);
  falso.pedidos.length = 0;
  falso.ouvintes.clear();
  ir.mockClear();
  responder();
});
afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  recipiente?.remove();
  vi.useRealTimers();
});

const por = (seletor: string, dentro: ParentNode = recipiente) => dentro.querySelector<HTMLElement>(seletor);
const todos = (seletor: string, dentro: ParentNode = recipiente) => [
  ...dentro.querySelectorAll<HTMLElement>(seletor),
];
const botao = (texto: string, dentro: ParentNode = recipiente) =>
  todos("button", dentro).find((b) => b.textContent === texto);
const pedidosDe = (metodo: string) => falso.pedidos.filter((p) => p.metodo === metodo).map((p) => p.dados);
const secao = (rotulo: string) => por(`section[aria-label="${rotulo}"]`);

/** O texto que se vê (sem o que é só do leitor de tela), com espaço entre os elementos. */
function texto(el: Element | null): string | undefined {
  if (!el) return undefined;
  const copia = el.cloneNode(true) as Element;
  copia.querySelectorAll(".so-leitor").forEach((s) => s.remove());
  copia.querySelectorAll("*").forEach((filho) => {
    filho.before(" ");
    filho.after(" ");
  });
  return copia.textContent
    ?.replace(/\s+/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
}

const clicar = (el: HTMLElement) => act(async () => el.click());
const avisar = (partes: string[]) =>
  act(async () => {
    for (const fn of falso.ouvintes.get("financas.mudou") ?? [])
      fn({ partes, lancamentos: [], apagados: [] });
    vi.advanceTimersByTime(0);
  });

describe("Finanças · visão do mês", () => {
  it("mostra o mês como o quadro: os quatro números, o orçamento, as dívidas, os planos e as contas", async () => {
    await montar();
    expect(por(".pagina-titulo")?.textContent).toBe("Novembro");
    expect(por(".pagina-data")?.textContent).toBe("Finanças");
    expect(todos(".visao-acoes button").map((b) => b.textContent)).toEqual([
      "‹ Outubro",
      "Importar extrato",
      "Novo lançamento",
    ]);

    expect(texto(secao("Saldo nas contas"))).toBe("Saldo nas contas R$ 8.214,50 3 contas");
    expect(texto(secao("Gasto no mês"))).toBe("Gasto no mês R$ 3.214,77 77% do orçamento, com 70% do mês");
    // Gastou mais do orçamento do que passou do mês: a nota fica no tom de aviso.
    expect(por(".visao-numero-nota", secao("Gasto no mês")!)?.dataset.tom).toBe("aviso");
    expect(texto(secao("Fatura aberta"))).toBe("Fatura aberta R$ 1.312,40 Cartão Nubank · vence 10 dez");
    // No mês de hoje, a sobra é a prevista: a do mês menos o que ainda vence até o fim dele.
    expect(texto(secao("Sobra prevista"))).toBe("Sobra prevista R$ 1.135,23 depois das contas fixas");
    expect(por(".visao-numero-nota", secao("Sobra prevista")!)?.dataset.tom).toBe("sucesso");

    const orcamento = secao("Orçamento por categoria")!;
    expect(texto(por(".visao-secao-cabeca", orcamento))).toBe("Orçamento por categoria R$ 3.214 de R$ 4.200");
    expect(todos(".barra-orcamento-nome", orcamento).map((n) => n.textContent)).toEqual([
      "Casa › Mercado",
      "Compras",
    ]);

    const dividas = secao("Dívidas")!;
    expect(texto(por(".visao-secao-cabeca", dividas))).toBe("Dívidas 1 ativa");
    expect(texto(por('[aria-label="Empréstimo pessoal"]', dividas))).toBe(
      "Empréstimo pessoal R$ 6.400,00 2,1% ao mês · 17 parcelas de R$ 452,10 · a próxima em 10 dez · termina em mar 2028",
    );
    expect(texto(por(".visao-dica-texto", dividas))).toBe(
      "Com R$ 200 a mais por mês, termina em out 2027 e você paga R$ 432,18 a menos de juros.",
    );
    expect(pedidosDe("dividas.simular")).toEqual([{ extraMensalCentavos: 20_000 }]);

    // O plano concluído sai; o prazo deste ano vem com o dia, o de outro ano com o mês.
    expect(todos("article", secao("Planos")!).map(texto)).toEqual([
      "Reserva de emergência R$ 3.000 de R$ 9.000 R$ 400 por mês até jan 2028",
      "Viagem de dezembro R$ 1.800 de R$ 2.500 R$ 350 por mês até 31 dez",
    ]);

    const contas = secao("Contas e cartões")!;
    expect(todos(".visao-conta", contas).map(texto)).toEqual([
      "Nubank Conta corrente R$ 3.112,30",
      "Cooperativa Conta corrente R$ 1.902,20",
      "Poupança Poupança R$ 3.200,00",
      "Cartão Nubank Limite R$ 5.000 · fecha dia 3 − R$ 1.312,40",
    ]);
    expect(texto(por(".visao-rodape .visao-rot", contas))).toBe("Último extrato: Nubank, ontem");
    expect(pedidosDe("financas.resumo")).toEqual([{ mes: "2026-11" }]);
    // A fatura da vez vem no resumo: a visão não pede as faturas de cada cartão.
    expect(pedidosDe("financas.faturas")).toEqual([]);
    // O progresso do plano é o percentual guardado, não os centavos.
    const barra = por('[role="progressbar"][aria-label="Plano Reserva de emergência"]')!;
    expect(barra.getAttribute("aria-valuenow")).toBe("33");
    expect(barra.getAttribute("aria-valuemax")).toBe("100");
    expect(auditar(recipiente)).toEqual([]);
  });

  it("a fatura é a da vez que o serviço dá: a fechada diz a pagar; sem nenhuma, a nota diz isso", async () => {
    const fechada: Fatura = {
      ...FATURA_ABERTA,
      id: "fat-nov-fechada",
      mesReferencia: "2026-11",
      fechaEm: "2026-11-03",
      venceEm: "2026-11-25",
      totalCentavos: -50_000,
      estado: "fechada",
    };
    const com = (faturas: ResumoMes["faturas"]) => () => ({
      ...RESUMO,
      faturas,
      faturaCentavos: faturas.reduce((t, f) => t + f.quantiaCentavos, 0),
    });
    falso.servidor["financas.resumo"] = com([
      { contaId: "cartao", moeda: "BRL", fatura: fechada, quantiaCentavos: 50_000 },
    ]);
    await montar();
    expect(texto(secao("Fatura a pagar"))).toBe("Fatura a pagar R$ 500,00 Cartão Nubank · vence quarta");
    act(() => raiz!.unmount());
    recipiente.remove();
    falso.servidor["financas.resumo"] = com([]);
    await montar();
    expect(texto(secao("Fatura aberta"))).toBe("Fatura aberta R$ 0,00 nenhuma fatura em aberto");
  });

  it("a dica diz só das dívidas que a simulação levou", async () => {
    const semJuros: Divida = {
      ...DIVIDA,
      id: "familia",
      nome: "Empréstimo da família",
      jurosMensalBp: 0,
      parcelaCentavos: null,
      parcelasRestantes: null,
      diaVencimento: null,
      proximaParcelaEm: null,
    };
    falso.servidor["dividas.listar"] = [DIVIDA, semJuros];
    await montar();
    expect(texto(por(".visao-secao-cabeca", secao("Dívidas")!))).toBe("Dívidas 2 ativas");
    expect(texto(por(".visao-dica-texto"))).toBe(
      "Com R$ 200 a mais por mês, Empréstimo pessoal termina em out 2027 e você paga R$ 432,18 a menos de juros.",
    );
    act(() => raiz!.unmount());
    recipiente.remove();
    const outra = { ...DIVIDA, id: "cartao-divida", nome: "Cartão antigo" };
    falso.servidor["dividas.listar"] = [DIVIDA, outra];
    falso.servidor["dividas.simular"] = {
      ...SIMULACAO,
      semExtra: {
        ...SIMULACAO.semExtra,
        quitacoes: [...SIMULACAO.semExtra.quitacoes, { id: "cartao-divida", mes: "2028-01" }],
      },
    };
    await montar();
    expect(texto(por(".visao-dica-texto"))).toBe(
      "Com R$ 200 a mais por mês, as dívidas terminam em out 2027 e você paga R$ 432,18 a menos de juros.",
    );
  });

  it("troca para o mês anterior e volta; o saldo e a fatura continuam os de hoje", async () => {
    await montar();
    await clicar(botao("‹ Outubro")!);
    expect(por(".pagina-titulo")?.textContent).toBe("Outubro");
    expect(pedidosDe("financas.resumo").at(-1)).toEqual({ mes: "2026-10" });
    expect(pedidosDe("financas.orcamento").at(-1)).toEqual({ mes: "2026-10" });
    expect(texto(secao("Saldo nas contas"))).toBe("Saldo nas contas R$ 8.214,50 3 contas, hoje");
    // Fora do mês de hoje não há quanto do mês passou, nem "até hoje".
    expect(texto(secao("Gasto no mês"))).toBe("Gasto no mês R$ 3.214,77 77% do orçamento");
    // Num mês que passou, a sobra é a que ficou.
    expect(texto(secao("Sobra"))).toBe("Sobra R$ 3.635,23 R$ 6.850,00 de entradas");
    expect(todos(".visao-acoes button").map((b) => b.textContent)).toEqual([
      "‹ Setembro",
      "Novembro ›",
      "Importar extrato",
      "Novo lançamento",
    ]);
    await clicar(botao("Novembro ›")!);
    expect(por(".pagina-titulo")?.textContent).toBe("Novembro");
    expect(botao("Dezembro ›")).toBeUndefined();
  });

  it("os botões levam ao extrato, às dívidas e às contas", async () => {
    await montar();
    await clicar(botao("Importar extrato")!);
    expect(ir).toHaveBeenLastCalledWith({ area: "financas", secao: "importar" });
    await clicar(botao("Simular outro valor")!);
    expect(ir).toHaveBeenLastCalledWith({ area: "financas", secao: "dividas" });
    await clicar(botao("Nova conta")!);
    expect(ir).toHaveBeenLastCalledWith({ area: "financas", secao: "contas" });
  });

  it("sem conta ativa, o vazio explica e leva a criar a conta ou importar o extrato", async () => {
    falso.servidor["financas.contas"] = [conta("antiga", "Conta antiga", 0, { ativa: false })];
    await montar();
    expect(por(".estado-vazio-titulo")?.textContent).toBe("Comece por uma conta");
    expect(secao("Saldo nas contas")).toBeNull();
    expect(por(".alvo-arquivo")).not.toBeNull();
    await clicar(botao("Nova conta")!);
    expect(ir).toHaveBeenLastCalledWith({ area: "financas", secao: "contas" });
    await clicar(botao("Importar extrato")!);
    expect(ir).toHaveBeenLastCalledWith({ area: "financas", secao: "importar" });
    expect(auditar(recipiente)).toEqual([]);
  });

  it("sem orçamento, dívida, plano, cartão nem extrato, cada parte diz isso e o caminho para começar", async () => {
    falso.servidor["financas.contas"] = [CONTAS[0]!];
    falso.servidor["financas.resumo"] = {
      ...RESUMO,
      contas: RESUMO.contas.slice(0, 1),
      saldoCentavos: 311_230,
      contasNoSaldo: 1,
      cartoes: 0,
      faturas: [],
      faturaCentavos: 0,
      orcamento: null,
    };
    falso.servidor["financas.orcamento"] = { ...ORCAMENTO, linhas: [], limiteCentavos: 0, gastoCentavos: 0 };
    falso.servidor["dividas.listar"] = [];
    falso.servidor["planos.listar"] = [];
    falso.servidor["importacao.listar"] = [];
    await montar();
    expect(texto(secao("Gasto no mês"))).toBe("Gasto no mês R$ 3.214,77 71 lançamentos, sem transferências");
    expect(por(".visao-numero-nota", secao("Gasto no mês")!)?.dataset.tom).toBeUndefined();
    expect(texto(secao("Fatura aberta"))).toBe("Fatura aberta R$ 0,00 nenhum cartão");
    expect(texto(secao("Orçamento por categoria"))).toBe(
      "Orçamento por categoria Nenhum limite em novembro. Definir orçamento",
    );
    expect(texto(secao("Dívidas"))).toBe("Dívidas Nenhuma dívida em aberto. Cadastrar dívida");
    expect(texto(secao("Planos"))).toBe("Planos Nenhum plano em andamento. Criar plano");
    expect(texto(por(".visao-rodape .visao-rot"))).toBe("Nenhum extrato importado ainda.");
    // Sem dívida, nada a simular.
    expect(pedidosDe("dividas.simular")).toEqual([]);
    await clicar(botao("Definir orçamento")!);
    expect(ir).toHaveBeenLastCalledWith({ area: "financas", secao: "orcamento" });
    await clicar(botao("Criar plano")!);
    expect(ir).toHaveBeenLastCalledWith({ area: "financas", secao: "dividas" });
  });

  it("o que o serviço não responde fica fora, sem derrubar o resto nem dizer que não existe", async () => {
    delete falso.servidor["planos.listar"];
    delete falso.servidor["importacao.listar"];
    falso.servidor["dividas.simular"] = () => {
      throw new Error("a parcela não cobre os juros");
    };
    await montar();
    expect(secao("Planos")).toBeNull();
    expect(texto(por(".visao-rodape .visao-rot", secao("Contas e cartões")!))).toBe("");
    // A dívida aparece sem o término e sem a dica, que dependem da simulação.
    expect(texto(por('[aria-label="Empréstimo pessoal"]'))).toBe(
      "Empréstimo pessoal R$ 6.400,00 2,1% ao mês · 17 parcelas de R$ 452,10 · a próxima em 10 dez",
    );
    expect(por(".visao-dica")).toBeNull();
    expect(texto(secao("Saldo nas contas"))).toBe("Saldo nas contas R$ 8.214,50 3 contas");
  });

  it("o mês que não leu diz que falhou e tenta de novo", async () => {
    delete falso.servidor["financas.resumo"];
    await montar();
    expect(por(".estado-vazio-titulo")?.textContent).toBe("O serviço não respondeu");
    responder();
    await clicar(botao("Tentar de novo")!);
    expect(texto(secao("Sobra prevista"))).toBe("Sobra prevista R$ 1.135,23 depois das contas fixas");
  });

  it("recarrega quando o dinheiro muda, menos com as regras; as recorrentes mudam a sobra prevista", async () => {
    await montar();
    expect(pedidosDe("financas.resumo")).toHaveLength(1);
    falso.servidor["financas.resumo"] = {
      ...RESUMO,
      totais: { ...RESUMO.totais, saidasCentavos: 331_477, sobraCentavos: 353_523 },
      sobraPrevista: { ...RESUMO.sobraPrevista, sobraCentavos: 103_523 },
    };
    await avisar(["regras"]);
    expect(pedidosDe("financas.resumo")).toHaveLength(1);
    await avisar(["lancamentos", "contas"]);
    expect(pedidosDe("financas.resumo")).toHaveLength(2);
    expect(texto(secao("Sobra prevista"))).toBe("Sobra prevista R$ 1.035,23 depois das contas fixas");
    await avisar(["recorrentes"]);
    expect(pedidosDe("financas.resumo")).toHaveLength(3);
    await avisar(["planos"]);
    expect(pedidosDe("planos.listar")).toHaveLength(4);
  });

  it("o novo lançamento abre ao lado; fechar devolve o foco ao botão", async () => {
    await montar();
    await clicar(botao("Novo lançamento")!);
    const painel = por("aside.tarefas-detalhe")!;
    expect(painel).not.toBeNull();
    expect(por(".visao")?.dataset.comDetalhe).toBe("true");
    expect(botao("Novo lançamento", por(".visao-acoes")!)).toBeUndefined();
    await clicar(botao("Cancelar", painel)!);
    expect(por("aside.tarefas-detalhe")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Novo lançamento");
  });

  it("com o novo lançamento aberto, a última conta que sai leva ao vazio e o painel não volta", async () => {
    await montar();
    await clicar(botao("Novo lançamento")!);
    expect(por("aside.tarefas-detalhe")).not.toBeNull();
    falso.servidor["financas.contas"] = [];
    await avisar(["contas"]);
    expect(por(".estado-vazio-titulo")?.textContent).toBe("Comece por uma conta");
    expect(por("aside.tarefas-detalhe")).toBeNull();
    falso.servidor["financas.contas"] = CONTAS;
    await avisar(["contas"]);
    expect(secao("Saldo nas contas")).not.toBeNull();
    expect(por("aside.tarefas-detalhe")).toBeNull();
    expect(botao("Novo lançamento")).not.toBeUndefined();
  });

  it("com o modo privacidade, valores e nomes de conta ficam escondidos", async () => {
    await montar(true);
    const visao = por(".visao")!;
    const visivel = (el: Element) => {
      const copia = el.cloneNode(true) as Element;
      copia.querySelectorAll("[data-mascarado]").forEach((s) => s.remove());
      return texto(copia) ?? "";
    };
    expect(visivel(visao)).not.toMatch(/\d+,\d{2}/);
    expect(visivel(secao("Contas e cartões")!)).not.toContain("Nubank");
    expect(visivel(secao("Fatura aberta")!)).toBe("Fatura aberta · vence 10 dez");
    // A cor da sobra diria se ela é positiva: com o modo, a nota fica sem tom.
    expect(por(".visao-numero-nota", secao("Sobra prevista")!)?.dataset.tom).toBeUndefined();
    expect(auditar(recipiente)).toEqual([]);
  });
});

describe("Finanças · visão do mês · extrato escolhido aqui", () => {
  it("o extrato autorizado segue para a importação, que o lê ao abrir; o comprovante fica", async () => {
    const extrato = {
      id: "5f0c9a52-7d1e-4c43-9b8e-2a6f0d1c3b47",
      finalidade: "extrato" as const,
      nome: "extrato.ofx",
      bytes: 23_552,
      valeAte: "2026-11-21T15:10:00.000Z",
    };
    falso.servidor["arquivos.autorizar"] = ({ finalidade }: { finalidade: string }) => ({
      ...extrato,
      finalidade,
    });
    await montar();
    const alvo = secao("Extrato ou comprovante")!;

    dialogo.escolher.mockResolvedValueOnce("C:\\Users\\eu\\pix.png");
    await clicar(botao("Escolher arquivo", alvo)!);
    await act(async () => undefined);
    expect(ir).not.toHaveBeenCalled();
    expect(tomarExtratoPendente()).toBeNull();

    dialogo.escolher.mockResolvedValueOnce("C:\\Users\\eu\\extrato.ofx");
    await clicar(botao("Escolher arquivo", alvo)!);
    await act(async () => undefined);
    expect(ir).toHaveBeenLastCalledWith({ area: "financas", secao: "importar" });
    expect(tomarExtratoPendente()).toEqual(extrato);
  });
});
