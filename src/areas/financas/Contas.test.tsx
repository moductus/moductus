// @vitest-environment happy-dom
import type { Conta, Fatura, Lancamento } from "@moductus/contrato";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacidadeContexto } from "../../componentes/privacidade.ts";
import { auditar } from "../../teste/acessibilidade.ts";
import { Financas } from "./Financas.tsx";
import { DESFAZER_APAGAR_MS } from "./lancamentos.ts";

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

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Sábado, 21 de novembro de 2026, meio-dia em São Paulo.
const AGORA = new Date("2026-11-21T15:00:00.000Z");
const INSTANTE = "2026-11-01T12:00:00.000Z";
const ORIGEM = { origem: "usuario" as const, agenteId: null, execucaoId: null };

const conta = (id: string, nome: string, extra: Partial<Conta> = {}): Conta => ({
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
  saldoCentavos: 0,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const fatura = (id: string, contaId: string, extra: Partial<Fatura>): Fatura => ({
  id,
  contaId,
  mesReferencia: "2026-12",
  fechaEm: "2026-12-03",
  venceEm: "2026-12-10",
  totalCentavos: 0,
  estado: "aberta",
  pagamentoLancamentoId: null,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const lanc = (id: string, extra: Partial<Lancamento>): Lancamento => ({
  id,
  contaId: "cartao-nu",
  data: "2026-11-20",
  descricao: id,
  descricaoOriginal: null,
  valorCentavos: -1000,
  moeda: "BRL",
  categoriaId: null,
  faturaId: null,
  parcelaNumero: null,
  parcelaTotal: null,
  compraId: null,
  transferenciaId: null,
  recorrenciaId: null,
  dividaId: null,
  importacaoId: null,
  idExterno: null,
  conciliado: false,
  notas: null,
  ...ORIGEM,
  criadoEm: "2026-11-21T11:12:00.000Z",
  atualizadoEm: "2026-11-21T11:12:00.000Z",
  ...extra,
});

/** O estado do serviço falso: muda com criar, definir, pagar e desfazer, como o de verdade. */
let contas: Conta[];
let faturas: Fatura[];
let lancamentos: Lancamento[];

function inicial() {
  contas = [
    conta("nubank", "Nubank", { saldoCentavos: 311_230, banco: "Nubank" }),
    conta("coop", "Cooperativa", { saldoCentavos: 190_220 }),
    conta("poupanca", "Poupança", { tipo: "poupanca", saldoCentavos: 320_000, banco: "Nubank" }),
    conta("carteira", "Carteira", { tipo: "carteira" }),
    conta("dolar", "Conta em dólar", { moeda: "USD", saldoCentavos: 42_000 }),
    conta("cartao-nu", "Cartão Nubank", {
      tipo: "cartao",
      banco: "Nubank",
      diaFechamento: 3,
      diaVencimento: 10,
      limiteCentavos: 500_000,
      contaPagamentoId: "nubank",
      saldoCentavos: -67_195,
    }),
    conta("cartao-coop", "Cartão Cooperativa", {
      tipo: "cartao",
      diaFechamento: 15,
      diaVencimento: 25,
      contaPagamentoId: "coop",
      saldoCentavos: -64_230,
    }),
    conta("antiga", "Conta salário antiga", { ativa: false, atualizadoEm: "2026-09-02T12:00:00.000Z" }),
  ];
  faturas = [
    fatura("nu-jan", "cartao-nu", {
      mesReferencia: "2027-01",
      fechaEm: "2027-01-03",
      venceEm: "2027-01-10",
      totalCentavos: -28_990,
    }),
    fatura("nu-dez", "cartao-nu", { totalCentavos: -67_195 }),
    fatura("nu-nov", "cartao-nu", {
      mesReferencia: "2026-11",
      fechaEm: "2026-11-03",
      venceEm: "2026-11-10",
      totalCentavos: -131_240,
      estado: "paga",
      pagamentoLancamentoId: "pg-nov-entra",
    }),
    fatura("coop-dez", "cartao-coop", {
      fechaEm: "2026-12-15",
      venceEm: "2026-12-25",
      totalCentavos: -10_000,
    }),
    fatura("coop-nov", "cartao-coop", {
      mesReferencia: "2026-11",
      fechaEm: "2026-11-15",
      venceEm: "2026-11-25",
      totalCentavos: -64_230,
      estado: "fechada",
    }),
  ];
  lancamentos = [
    lanc("farmacia", { descricao: "Farmácia Centro", valorCentavos: -4_180, faturaId: "nu-dez" }),
    lanc("notebook", {
      data: "2026-11-12",
      descricao: "Notebook",
      valorCentavos: -28_990,
      categoriaId: "compras",
      parcelaNumero: 3,
      parcelaTotal: 10,
      compraId: "c1",
      faturaId: "nu-dez",
    }),
    // Parcela já marcada na fatura de janeiro: está no período da de dezembro, mas não é dela.
    lanc("notebook-4", {
      data: "2026-11-12",
      descricao: "Notebook",
      valorCentavos: -28_990,
      categoriaId: "compras",
      parcelaNumero: 4,
      parcelaTotal: 10,
      compraId: "c1",
      faturaId: "nu-jan",
    }),
    lanc("mercado", {
      contaId: "cartao-coop",
      data: "2026-11-14",
      descricao: "Mercado Bom Preço",
      valorCentavos: -21_240,
      faturaId: "coop-nov",
    }),
    lanc("pg-nov-sai", {
      contaId: "nubank",
      data: "2026-11-09",
      descricao: "Pagamento da fatura Cartão Nubank 11/2026",
      valorCentavos: -131_240,
      categoriaId: "transferencia",
      transferenciaId: "pg-nov",
    }),
    lanc("pg-nov-entra", {
      contaId: "cartao-nu",
      data: "2026-11-09",
      descricao: "Pagamento da fatura Cartão Nubank 11/2026",
      valorCentavos: 131_240,
      categoriaId: "transferencia",
      transferenciaId: "pg-nov",
    }),
  ];
}

/** O serviço avisa que o dinheiro mudou, como depois de cada pedido que grava. */
const avisar = (partes: string[]) =>
  act(async () => {
    falso.ouvintes.get("financas.mudou")?.forEach((fn) => fn({ partes, lancamentos: [], apagados: [] }));
    vi.advanceTimersByTime(1);
  });

function responder() {
  falso.servidor = {
    "config.obter": { config: { dia: { fuso: "America/Sao_Paulo" } }, portable: false, falhasAtalhos: {} },
    "financas.contas": () => contas.map((c) => ({ ...c })),
    "financas.faturas": ({ contaId }: { contaId: string }) => faturas.filter((f) => f.contaId === contaId),
    "financas.categorias": [
      {
        id: "compras",
        nome: "Compras",
        categoriaPaiId: null,
        tipo: "gasto",
        cor: null,
        arquivada: false,
        ...ORIGEM,
        criadoEm: INSTANTE,
        atualizadoEm: INSTANTE,
      },
    ],
    // Como o serviço: conta, categoria, a janela de datas (inclusive) e o limite.
    "financas.lancamentos": (p: {
      contaId?: string;
      categoriaId?: string;
      inicio?: string;
      fim?: string;
      limite?: number;
    }) => ({
      itens: lancamentos
        .filter(
          (l) =>
            (p.contaId === undefined || l.contaId === p.contaId) &&
            (p.categoriaId === undefined || l.categoriaId === p.categoriaId) &&
            (p.inicio === undefined || l.data >= p.inicio) &&
            (p.fim === undefined || l.data <= p.fim),
        )
        .sort((a, b) => b.data.localeCompare(a.data))
        .slice(0, p.limite ?? 100),
      proximo: null,
    }),
    "financas.obterLancamento": ({ id }: { id: string }) => {
      const l = lancamentos.find((x) => x.id === id);
      if (!l) throw new Error("lançamento não encontrado");
      const outroLado =
        lancamentos.find(
          (x) => x.id !== id && x.transferenciaId !== null && x.transferenciaId === l.transferenciaId,
        ) ?? null;
      return { lancamento: l, parcelas: [], outroLado, importacao: null };
    },
    "importacao.perfis": [
      {
        id: "p1",
        banco: "Nubank",
        tipoConta: "conta",
        formato: "ofx",
        mapeamento: null,
        separador: null,
        formatoData: null,
        formatoDecimal: null,
        codificacao: null,
        deFabrica: true,
        ...ORIGEM,
        criadoEm: INSTANTE,
        atualizadoEm: INSTANTE,
      },
    ],
    "financas.criarConta": (nova: Partial<Conta> & { nome: string }) => {
      const criada = conta("nova", nova.nome, { ...nova, saldoCentavos: nova.saldoInicialCentavos ?? 0 });
      contas = [...contas, criada];
      return criada;
    },
    "financas.definirConta": (m: Partial<Conta> & { id: string }) => {
      contas = contas.map((c) => (c.id === m.id ? { ...c, ...m, atualizadoEm: AGORA.toISOString() } : c));
      return contas.find((c) => c.id === m.id);
    },
    "financas.pagarFatura": (p: { id: string; contaPagamentoId: string; data: string }) => {
      const f = faturas.find((x) => x.id === p.id)!;
      const valor = -f.totalCentavos;
      const lado = { data: p.data, categoriaId: "transferencia", transferenciaId: "pg-coop" };
      lancamentos = [
        ...lancamentos,
        lanc("pg-coop-sai", { ...lado, contaId: p.contaPagamentoId, valorCentavos: -valor }),
        lanc("pg-coop-entra", { ...lado, contaId: f.contaId, valorCentavos: valor }),
      ];
      contas = contas.map((c) =>
        c.id === p.contaPagamentoId
          ? { ...c, saldoCentavos: c.saldoCentavos - valor }
          : c.id === f.contaId
            ? { ...c, saldoCentavos: c.saldoCentavos + valor }
            : c,
      );
      faturas = faturas.map((x) =>
        x.id === p.id ? { ...x, estado: "paga", pagamentoLancamentoId: "pg-coop-entra" } : x,
      );
      return faturas.find((x) => x.id === p.id);
    },
    "financas.desfazerPagamento": ({ id }: { id: string }) => {
      const valor = 64_230;
      lancamentos = lancamentos.filter((l) => l.transferenciaId !== "pg-coop");
      contas = contas.map((c) =>
        c.id === "coop"
          ? { ...c, saldoCentavos: c.saldoCentavos + valor }
          : c.id === "cartao-coop"
            ? { ...c, saldoCentavos: c.saldoCentavos - valor }
            : c,
      );
      faturas = faturas.map((x) =>
        x.id === id ? { ...x, estado: "fechada", pagamentoLancamentoId: null } : x,
      );
      return faturas.find((x) => x.id === id);
    },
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
        <Financas secao="contas" ir={ir} />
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
  inicial();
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
const linha = (nome: string) =>
  todos(".contas-abrir").find((l) => por(".contas-nome .sensivel-texto", l)?.textContent === nome)!;
const detalhe = () => por("aside.tarefas-detalhe");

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

/** O texto que aparece com o modo privacidade: o que está mascarado (escondido por baixo) não conta. */
function semMascarado(el: Element | null): string | undefined {
  if (!el) return undefined;
  const copia = el.cloneNode(true) as Element;
  copia.querySelectorAll("[data-mascarado]").forEach((s) => s.remove());
  return texto(copia);
}

function campo<T extends HTMLElement>(rotulo: string, dentro: ParentNode): T {
  const label = todos("label", dentro).find((l) => l.textContent === rotulo) as HTMLLabelElement;
  return document.getElementById(label.htmlFor) as T;
}

const clicar = (el: HTMLElement) => act(async () => el.click());
const esperar = (ms: number) =>
  act(async () => {
    vi.advanceTimersByTime(ms);
  });
const tecla = (alvo: HTMLElement, key: string) =>
  act(async () => {
    alvo.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });

async function escrever(el: HTMLInputElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Digita no campo que grava ao sair e sai dele. */
async function gravar(el: HTMLInputElement, valor: string) {
  await act(async () => {
    el.focus();
    el.value = valor;
    el.blur();
  });
}

async function escolher(el: HTMLSelectElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, valor);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function abrirFaturas(cartao: string) {
  await clicar(linha(cartao));
  await clicar(botao("Ver faturas", detalhe()!)!);
}

describe("Contas e cartões · lista", () => {
  it("mostra os totais, as contas com o saldo e os cartões com a fatura da vez, como o quadro", async () => {
    await montar();
    expect(por(".pagina-titulo")?.textContent).toBe("Contas e cartões");
    expect(todos(".lanc-total").map((t) => texto(t))).toEqual([
      "Em reais R$ 8.214,50 4 contas",
      "Em dólar US$ 420,00 1 conta, fora do total",
      "Em faturas R$ 1.314,25 2 cartões",
    ]);
    expect(todos(".contas-grupo-cabeca").map((g) => texto(g))).toEqual([
      "Contas R$ 8.214,50",
      "Cartões R$ 1.314,25 em fatura",
    ]);
    expect(todos(".contas-abrir").map((l) => texto(l))).toEqual([
      "Nubank Conta corrente · paga o Cartão Nubank R$ 3.112,30",
      "Cooperativa Conta corrente · paga o Cartão Cooperativa R$ 1.902,20",
      "Poupança Poupança · Nubank R$ 3.200,00",
      "Carteira Carteira R$ 0,00",
      "Conta em dólar Conta corrente · fora do total, sem conversão US$ 420,00",
      "Cartão Nubank fecha dia 3, vence dia 10 R$ 671,95 fatura aberta",
      "Cartão Cooperativa a pagar, vence quarta, 25 R$ 642,30 fatura fechada",
    ]);
    expect(texto(por(".contas-rodape"))).toBe("1 arquivada: Conta salário antiga Ver arquivadas");
    expect(auditar(recipiente)).toEqual([]);
  });

  it("sem conta, o vazio leva a criar a conta ou a importar o extrato", async () => {
    contas = [];
    await montar();
    expect(por(".estado-vazio-titulo")?.textContent).toBe("Nenhuma conta ainda");
    await clicar(botao("Importar extrato", por(".estado-vazio")!)!);
    expect(ir).toHaveBeenCalledWith({ area: "financas", secao: "importar" });
    await clicar(botao("Nova conta", por(".estado-vazio")!)!);
    expect(detalhe()?.getAttribute("aria-label")).toBe("Nova conta");
  });

  it("com o modo privacidade, nomes e valores mascaram na lista e no detalhe", async () => {
    await montar(true);
    expect(semMascarado(linha("Cartão Nubank"))).toBe("fecha dia 3, vence dia 10 fatura aberta");
    expect(por(".lanc-total")?.textContent).toContain("valor escondido");
    await clicar(linha("Cartão Nubank"));
    expect(por("aside .tarefas-detalhe-titulo input")).toBeNull();
    expect(semMascarado(por(".contas-limite"))).toBe(
      "Limite usado de fatura aberta e 1 fatura seguinte Disponível",
    );
  });

  it("com o modo privacidade, a nova conta não lista os nomes das contas que pagam", async () => {
    await montar(true);
    await clicar(botao("Nova conta")!);
    const nova = detalhe()!;
    await clicar(todos('[role="radio"]', nova).find((r) => r.textContent === "Cartão")!);
    expect(todos("label", nova).some((l) => l.textContent === "Paga a fatura com")).toBe(false);
    expect(texto(nova)).toContain("Paga a fatura com Escolher ao pagar");
    expect(todos("option", nova).map((o) => o.textContent)).not.toContain("Cooperativa");
    await escrever(campo("Nome", nova), "Cartão Inter");
    await escrever(campo("Fecha no dia", nova), "3");
    await escrever(campo("Vence no dia", nova), "10");
    await clicar(botao("Criar conta", nova)!);
    expect(pedidosDe("financas.criarConta")).toEqual([
      { nome: "Cartão Inter", tipo: "cartao", moeda: "BRL", diaFechamento: 3, diaVencimento: 10 },
    ]);
  });

  it("sem os perfis de importação no serviço, a lista abre e o banco do extrato fica só com o atual", async () => {
    delete falso.servidor["importacao.perfis"];
    await montar();
    expect(todos(".contas-abrir")).toHaveLength(7);
    await clicar(linha("Poupança"));
    expect(todos("option", campo("Banco do extrato", detalhe()!)).map((o) => o.textContent)).toEqual([
      "Nenhum",
      "Nubank",
    ]);
  });
});

describe("Contas e cartões · cadastro e edição", () => {
  it("cria a conta com saldo inicial e data, e o cartão com os dias, o limite e a conta que paga", async () => {
    await montar();
    await clicar(botao("Nova conta")!);
    const nova = detalhe()!;
    expect(texto(por('[role="radiogroup"]', nova))).toBe("Corrente Poupança Carteira Investimento Cartão");
    await escrever(campo("Nome", nova), "Conta conjunta");
    await escolher(campo("Banco", nova), "Nubank");
    await escrever(campo("Saldo inicial", nova), "1.250,00");
    await escrever(campo("em", nova), "2026-11-02");
    expect(texto(por(".contas-dica", nova))).toBe(
      "O saldo de hoje é esse valor mais os lançamentos a partir de 2 nov. O que for anterior fica no histórico e não mexe no saldo.",
    );
    expect(nova.textContent).toContain("Nubank já tem o perfil de fábrica.");
    await clicar(botao("Criar conta", nova)!);
    expect(pedidosDe("financas.criarConta")).toEqual([
      {
        nome: "Conta conjunta",
        tipo: "corrente",
        moeda: "BRL",
        banco: "Nubank",
        saldoInicialCentavos: 125_000,
        saldoInicialEm: "2026-11-02",
      },
    ]);
    await avisar(["contas"]);
    expect(detalhe()?.getAttribute("aria-label")).toBe("Detalhe da conta");

    await clicar(botao("Nova conta")!);
    const cartao = detalhe()!;
    await clicar(todos('[role="radio"]', cartao).find((r) => r.textContent === "Cartão")!);
    await escrever(campo("Nome", cartao), "Cartão Inter");
    await clicar(botao("Criar conta", cartao)!);
    expect(por('[role="alert"]', cartao)?.textContent).toBe(
      "O fechamento e o vencimento são dias de 1 a 31.",
    );
    await escrever(campo("Fecha no dia", cartao), "3");
    await escrever(campo("Vence no dia", cartao), "10");
    await escrever(campo("Limite", cartao), "5.000");
    await escolher(campo("Paga a fatura com", cartao), "coop");
    await clicar(botao("Criar conta", cartao)!);
    expect(pedidosDe("financas.criarConta").at(-1)).toEqual({
      nome: "Cartão Inter",
      tipo: "cartao",
      moeda: "BRL",
      diaFechamento: 3,
      diaVencimento: 10,
      limiteCentavos: 500_000,
      contaPagamentoId: "coop",
    });
  });

  it("o cartão aberto mostra o limite e a fatura; cada campo grava ao sair e o dia inválido volta", async () => {
    await montar();
    await clicar(linha("Cartão Nubank"));
    const aberto = detalhe()!;
    expect(document.activeElement).toBe(por(".tarefas-detalhe-titulo input", aberto));
    expect(texto(por(".tarefas-detalhe-rotulo", aberto))).toBe("Cartão de crédito · Nubank");
    expect(texto(por(".contas-limite", aberto))).toBe(
      "Limite usado R$ 961,85 de R$ 5.000,00 fatura aberta R$ 671,95 e 1 fatura seguinte R$ 289,90 Disponível R$ 4.038,15",
    );
    expect(texto(por(".contas-fatura", aberto))).toBe(
      "Fatura de dezembro, aberta fecha qui 3 dez, vence qui 10 dez R$ 671,95 Ver faturas",
    );
    expect(campo<HTMLInputElement>("Limite", aberto).value).toBe("5.000,00");

    await gravar(campo("Fecha no dia", aberto), "40");
    expect(pedidosDe("financas.definirConta")).toEqual([]);
    expect(por('[role="alert"]', aberto)?.textContent).toBe("O fechamento é um dia de 1 a 31.");
    expect(campo<HTMLInputElement>("Fecha no dia", aberto).value).toBe("3");

    await gravar(campo("Fecha no dia", aberto), "5");
    await gravar(campo("Limite", aberto), "6.000,00");
    await escolher(campo("Paga a fatura com", aberto), "coop");
    expect(pedidosDe("financas.definirConta")).toEqual([
      { id: "cartao-nu", diaFechamento: 5 },
      { id: "cartao-nu", limiteCentavos: 600_000 },
      { id: "cartao-nu", contaPagamentoId: "coop" },
    ]);
    expect(por('[role="alert"]', aberto)).toBeNull();

    await tecla(campo("Vence no dia", aberto), "Escape");
    expect(detalhe()).toBeNull();
    expect(document.activeElement).toBe(linha("Cartão Nubank"));
  });

  it("a conta comum grava o saldo inicial, o dia e o banco ao sair; o saldo ilegível volta", async () => {
    contas = contas.map((c) => (c.id === "carteira" ? { ...c, moeda: "CHF" } : c));
    await montar();
    await clicar(linha("Carteira"));
    const aberta = detalhe()!;
    expect(aberta.getAttribute("aria-label")).toBe("Detalhe da conta");
    // Só o número no campo, com o símbolo ao lado: na conta em franco suíço também se lê.
    const saldo = campo<HTMLInputElement>("Saldo inicial", aberta);
    expect(saldo.value).toBe("0,00");
    expect(saldo.previousElementSibling?.textContent).toBe("CHF");
    await gravar(saldo, "uns trocados");
    expect(por('[role="alert"]', aberta)?.textContent).toBe("Escreva o saldo como 1.250,00.");
    expect(campo<HTMLInputElement>("Saldo inicial", aberta).value).toBe("0,00");
    await gravar(campo("Saldo inicial", aberta), "1.250,50");
    await gravar(campo("em", aberta), "2026-11-02");
    await escolher(campo("Banco do extrato", aberta), "Nubank");
    expect(pedidosDe("financas.definirConta")).toEqual([
      { id: "carteira", saldoInicialCentavos: 125_050 },
      { id: "carteira", saldoInicialEm: "2026-11-02" },
      { id: "carteira", banco: "Nubank" },
    ]);
  });

  it("arquivar tira dos totais e da lista, mostra a arquivada com Desfazer; desarquivar volta", async () => {
    await montar();
    await clicar(linha("Carteira"));
    await clicar(botao("Arquivar conta", detalhe()!)!);
    expect(pedidosDe("financas.definirConta")).toEqual([{ id: "carteira", ativa: false }]);
    await avisar(["contas"]);
    const arquivada = detalhe()!;
    expect(arquivada.getAttribute("aria-label")).toBe("Detalhe da conta arquivada");
    expect(texto(por(".contas-arquivada-quando", arquivada))).toBe("arquivada hoje, 21 nov");
    expect(texto(por(".dia-desfazer", arquivada))).toBe("Carteira arquivada. Desfazer");
    expect(texto(por(".contas-rodape"))).toBe("2 arquivadas: Carteira, Conta salário antiga Ver arquivadas");
    expect(texto(por(".lanc-total"))).toBe("Em reais R$ 8.214,50 3 contas");

    await clicar(botao("Desfazer", arquivada)!);
    expect(pedidosDe("financas.definirConta").at(-1)).toEqual({ id: "carteira", ativa: true });
    await avisar(["contas"]);
    expect(detalhe()?.getAttribute("aria-label")).toBe("Detalhe da conta");
    expect(texto(por(".lanc-total"))).toBe("Em reais R$ 8.214,50 4 contas");

    // A arquivada de antes abre por "Ver arquivadas" e volta pelo "Desarquivar".
    await clicar(botao("Ver arquivadas")!);
    await clicar(linha("Conta salário antiga"));
    expect(texto(por(".contas-arquivada-dados", detalhe()!))).toBe(
      "Saldo R$ 0,00 Último lançamento nenhum Tipo Conta corrente, em reais Lançamentos 0",
    );
    expect(por(".dia-desfazer", detalhe()!)).toBeNull();
    await clicar(botao("Desarquivar", detalhe()!)!);
    expect(pedidosDe("financas.definirConta").at(-1)).toEqual({ id: "antiga", ativa: true });
  });

  it("o Desfazer do arquivar some no prazo", async () => {
    await montar();
    await clicar(linha("Carteira"));
    await clicar(botao("Arquivar conta", detalhe()!)!);
    await avisar(["contas"]);
    expect(por(".dia-desfazer")).not.toBeNull();
    await esperar(DESFAZER_APAGAR_MS);
    expect(por(".dia-desfazer")).toBeNull();
  });
});

describe("Contas e cartões · fatura", () => {
  it("abre na aberta, troca para a paga e volta à lista com Esc", async () => {
    await montar();
    await abrirFaturas("Cartão Nubank");
    expect(texto(por(".pagina-titulo"))).toBe("Cartão Nubank");
    expect(todos(".lanc-total").map((t) => texto(t))).toEqual([
      "Fatura aberta R$ 671,95 dezembro · fecha qui 3 dez",
      "Limite disponível R$ 4.038,15 de R$ 5.000,00, com as parcelas futuras",
      "Paga com Nubank conta corrente · R$ 3.112,30",
    ]);
    expect(todos(".fatura-item").map((f) => texto(f))).toEqual([
      "Dezembro R$ 671,95 aberta fecha qui 3 dez",
      "Novembro R$ 1.312,40 paga em seg 9/11, com a Nubank",
    ]);
    expect(texto(por(".fatura-proximas"))).toBe(
      "Já marcado nas próximas 1 fatura, janeiro: R$ 289,90 em parcelas e compras já lançadas.",
    );
    expect(document.activeElement).toBe(todos(".fatura-item")[0]);
    expect(texto(por(".fatura-cabeca"))).toBe("Fatura de dezembro aberta fecha qui 3 dez · vence qui 10 dez");
    expect(todos(".fatura-linha").map((l) => texto(l))).toEqual([
      "20/11 Farmácia Centro sem categoria R$ 41,80",
      "12/11 Notebook 3/10 Compras R$ 289,90",
    ]);
    expect(texto(por(".fatura-rodape"))).toBe("2 lançamentos até agora · fecha em 12 dias Total R$ 671,95");
    // O ciclo da fatura: do fechamento menos 92 dias até o fechamento, só os da faturaId dela.
    expect(pedidosDe("financas.lancamentos")).toContainEqual({
      contaId: "cartao-nu",
      inicio: "2026-09-02",
      fim: "2026-12-03",
      limite: 500,
    });
    // O pagamento da paga vem pelo lado do cartão, com o outro lado: vale para a fatura antiga.
    expect(pedidosDe("financas.obterLancamento")).toEqual([{ id: "pg-nov-entra" }]);
    expect(recipiente.textContent).toContain("Compra a partir de qui 3 dez já cai na fatura de janeiro.");

    await tecla(todos(".fatura-item")[0]!, "ArrowDown");
    expect(document.activeElement).toBe(todos(".fatura-item")[1]);
    await clicar(todos(".fatura-item")[1]!);
    expect(todos(".fatura-item")[1]?.getAttribute("aria-pressed")).toBe("true");
    expect(texto(por(".fatura-cabeca"))).toBe(
      "Fatura de novembro paga paga em seg 9/11, com a Nubank · fechou ter 3 nov",
    );
    expect(texto(por(".lanc-lados"))).toBe(
      "Saiu de Nubank − R$ 1.312,40 Entrou em Cartão Nubank + R$ 1.312,40",
    );
    expect(auditar(recipiente)).toEqual([]);

    await tecla(todos(".fatura-item")[1]!, "Escape");
    expect(por(".pagina-titulo")?.textContent).toBe("Contas e cartões");
    expect(document.activeElement).toBe(linha("Cartão Nubank"));
  });

  it("pagar a fatura vira transferência nas duas contas e some ao desfazer", async () => {
    await montar();
    await abrirFaturas("Cartão Cooperativa");
    expect(texto(por(".fatura-cabeca"))).toBe(
      "Fatura de novembro a pagar fechou dom 15 nov · vence qua 25 nov",
    );
    expect(texto(por(".fala-texto"))).toBe(
      "A fatura de R$ 642,30 vence quarta. A Cooperativa cobre e fica com R$ 1.259,90.",
    );
    await clicar(botao("Pagar fatura")!);
    const form = por('form[aria-label="Pagar fatura"]')!;
    expect(texto(por(".fatura-pagar-titulo", form))).toBe("Pagar R$ 642,30 da fatura de novembro");
    expect(campo<HTMLSelectElement>("Sai de", form).value).toBe("coop");
    expect(todos("option", campo("Sai de", form)).map((o) => o.textContent)).toEqual([
      "Nubank · saldo R$ 3.112,30",
      "Cooperativa · saldo R$ 1.902,20",
      "Poupança · saldo R$ 3.200,00",
      "Carteira · saldo R$ 0,00",
    ]);
    expect(campo<HTMLInputElement>("Data", form).value).toBe("2026-11-21");
    await clicar(por('button[type="submit"]', form)!);
    expect(pedidosDe("financas.pagarFatura")).toEqual([
      { id: "coop-nov", contaPagamentoId: "coop", data: "2026-11-21" },
    ]);
    await avisar(["contas", "faturas", "lancamentos"]);

    expect(texto(por(".fatura-cabeca"))).toBe(
      "Fatura de novembro paga paga hoje, com a Cooperativa · fechou dom 15 nov",
    );
    const pagamento = por(".fatura-pagamento")!;
    expect(texto(por(".lanc-lados", pagamento))).toBe(
      "Saiu de Cooperativa − R$ 642,30 Entrou em Cartão Cooperativa + R$ 642,30",
    );
    expect(texto(por(".fatura-pagamento-saldo", pagamento))).toBe("Saldo da Cooperativa agora R$ 1.259,90");
    expect(texto(por(".dia-desfazer", pagamento))).toBe("Fatura de novembro paga. Desfazer");
    await clicar(botao("Ver em Lançamentos", pagamento)!);
    expect(ir).toHaveBeenCalledWith({ area: "financas", secao: "lancamentos" });

    await clicar(botao("Desfazer", pagamento)!);
    expect(pedidosDe("financas.desfazerPagamento")).toEqual([{ id: "coop-nov" }]);
    await avisar(["contas", "faturas", "lancamentos"]);
    expect(por(".fatura-pagamento")).toBeNull();
    expect(texto(por(".fatura-cabeca"))).toBe(
      "Fatura de novembro a pagar fechou dom 15 nov · vence qua 25 nov",
    );
    expect(botao("Pagar fatura")).toBeDefined();

    await clicar(por(".contas-voltar")!);
    expect(texto(linha("Cooperativa"))).toBe(
      "Cooperativa Conta corrente · paga o Cartão Cooperativa R$ 1.902,20",
    );
  });

  it("“Agora não” e o Esc fecham o pagamento sem pedir nada", async () => {
    await montar();
    await abrirFaturas("Cartão Cooperativa");
    await clicar(botao("Pagar fatura")!);
    await clicar(botao("Agora não")!);
    expect(por('form[aria-label="Pagar fatura"]')).toBeNull();
    await clicar(botao("Pagar fatura")!);
    await tecla(campo("Data", por('form[aria-label="Pagar fatura"]')!), "Escape");
    expect(por('form[aria-label="Pagar fatura"]')).toBeNull();
    // O Esc do pagamento fica nele: a fatura continua na tela.
    expect(texto(por(".pagina-titulo"))).toBe("Cartão Cooperativa");
    expect(pedidosDe("financas.pagarFatura")).toEqual([]);
  });

  it("a fechada sem valor fica “fechada”, não é a da vez e não tem “Pagar fatura”", async () => {
    faturas = [
      fatura("coop-dez", "cartao-coop", {
        fechaEm: "2026-12-15",
        venceEm: "2026-12-25",
        totalCentavos: -10_000,
      }),
      fatura("coop-nov", "cartao-coop", {
        mesReferencia: "2026-11",
        fechaEm: "2026-11-15",
        venceEm: "2026-11-25",
        totalCentavos: 0,
        estado: "fechada",
      }),
    ];
    await montar();
    expect(texto(linha("Cartão Cooperativa"))).toBe(
      "Cartão Cooperativa fecha dia 15, vence dia 25 R$ 100,00 fatura aberta",
    );
    await abrirFaturas("Cartão Cooperativa");
    expect(todos(".fatura-item").map((f) => texto(f))).toEqual([
      "Dezembro R$ 100,00 aberta fecha ter 15 dez",
      "Novembro R$ 0,00 fechada fechou dom 15 nov",
    ]);
    expect(todos(".fatura-item")[0]?.getAttribute("aria-pressed")).toBe("true");
    await clicar(todos(".fatura-item")[1]!);
    expect(texto(por(".fatura-cabeca"))).toBe("Fatura de novembro fechada fechou dom 15 nov · nada a pagar");
    expect(botao("Pagar fatura")).toBeUndefined();
  });

  it("se os lançamentos da fatura não chegam, diz e tenta de novo", async () => {
    const lancar = falso.servidor["financas.lancamentos"];
    falso.servidor["financas.lancamentos"] = () => {
      throw new Error("serviço ocupado");
    };
    await montar();
    await abrirFaturas("Cartão Nubank");
    expect(texto(por(".fatura-falhou"))).toBe(
      "Não consegui abrir os lançamentos da fatura. Nada foi perdido. Tentar de novo",
    );
    falso.servidor["financas.lancamentos"] = lancar;
    await clicar(botao("Tentar de novo")!);
    expect(por(".fatura-falhou")).toBeNull();
    expect(todos(".fatura-linha")).toHaveLength(2);
  });

  it("com o modo privacidade, a fatura e o pagamento não mostram nomes nem valores", async () => {
    await montar(true);
    await abrirFaturas("Cartão Cooperativa");
    await clicar(botao("Pagar fatura")!);
    const visto = semMascarado(recipiente) ?? "";
    expect(visto).not.toMatch(/R\$|Cooperativa|Mercado/);
    expect(
      todos("option", campo("Sai de", por('form[aria-label="Pagar fatura"]')!)).map((o) => o.textContent),
    ).toEqual(["Conta corrente", "Conta corrente", "Poupança", "Carteira"]);
  });

  it("“Editar cartão” volta à lista com o cartão aberto", async () => {
    await montar();
    await abrirFaturas("Cartão Nubank");
    await clicar(botao("Editar cartão")!);
    expect(detalhe()?.getAttribute("aria-label")).toBe("Detalhe do cartão");
    expect(por(".contas-linha[data-aberta]")?.dataset.conta).toBe("cartao-nu");
  });
});
