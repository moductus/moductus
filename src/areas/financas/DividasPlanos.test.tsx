// @vitest-environment happy-dom
import type { Conta, Divida, Lancamento, MovimentoPlano, Plano, Simulacao } from "@moductus/contrato";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacidadeContexto } from "../../componentes/privacidade.ts";
import { auditar } from "../../teste/acessibilidade.ts";
import { Financas } from "./Financas.tsx";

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
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: () => Promise.resolve(() => undefined) }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Sábado, 21 de novembro de 2026, meio-dia em São Paulo.
const AGORA = new Date("2026-11-21T15:00:00.000Z");
const INSTANTE = "2026-09-03T12:00:00.000Z";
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

const CONTAS = [
  conta("nubank", "Nubank"),
  conta("poupanca", "Poupança"),
  conta("viagem", "Conta em dólar", { moeda: "USD" }),
];

const divida = (id: string, nome: string, extra: Partial<Divida>): Divida => ({
  id,
  nome,
  credor: "Cooperativa",
  tipo: "emprestimo",
  saldoCentavos: 0,
  saldoEm: "2026-11-20",
  jurosMensalBp: 0,
  parcelaCentavos: null,
  parcelasRestantes: null,
  diaVencimento: null,
  quitadaEm: null,
  custoTotalCentavos: null,
  proximaParcelaEm: null,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

// As dívidas do teste da área (dividas.test.ts do serviço): os números do quadro DividaPlano.
const EMPRESTIMO = divida("emprestimo", "Empréstimo pessoal", {
  saldoCentavos: 608_230,
  saldoEm: "2026-11-20",
  jurosMensalBp: 210,
  parcelaCentavos: 45_210,
  parcelasRestantes: 16,
  diaVencimento: 20,
  custoTotalCentavos: 114_037,
  proximaParcelaEm: "2026-12-20",
});
const CREDIARIO = divida("crediario", "Crediário da geladeira", {
  credor: "Loja Lar Novo",
  tipo: "financiamento",
  saldoCentavos: 113_827,
  saldoEm: "2026-11-05",
  jurosMensalBp: 149,
  parcelaCentavos: 15_200,
  parcelasRestantes: 8,
  diaVencimento: 5,
  custoTotalCentavos: 7_764,
  proximaParcelaEm: "2026-12-05",
});
const CHEQUE = divida("cheque", "Cheque especial", {
  tipo: "cheque_especial",
  saldoEm: "2026-09-14",
  jurosMensalBp: 800,
  quitadaEm: "2026-09-14",
});

/** O que `dividas.simular` devolve com R$ 200,00 a mais (o mesmo teste do serviço). */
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

/** Com R$ 500,00 a mais: menor saldo primeiro sai na frente, e cada uma termina num mês. */
const COM_500: Simulacao = {
  ...SIMULACAO,
  extraMensalCentavos: 50_000,
  maiorJuro: { ...SIMULACAO.maiorJuro, meses: 8, terminaEm: "2027-07", jurosPagosCentavos: 60_000 },
  menorSaldo: { ...SIMULACAO.menorSaldo, meses: 7, terminaEm: "2027-06", jurosPagosCentavos: 59_000 },
  recomendacao: { estrategia: "menorSaldo", economiaCentavos: 1_000 },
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

const RESERVA = plano("reserva", "Reserva de emergência", {
  valorAlvoCentavos: 900_000,
  guardadoCentavos: 320_000,
  faltaCentavos: 580_000,
  prazo: "2028-01-31",
  contaId: "poupanca",
  aporteMensalSugeridoCentavos: 41_429,
});
const VIAGEM = plano("viagem", "Viagem de dezembro", {
  valorAlvoCentavos: 250_000,
  guardadoCentavos: 250_000,
  faltaCentavos: 0,
  estado: "concluido",
});
const BICICLETA = plano("bicicleta", "Bicicleta", {
  valorAlvoCentavos: 220_000,
  guardadoCentavos: 45_000,
  faltaCentavos: 175_000,
  estado: "pausado",
});

const movimento = (id: string, data: string, valor: number): MovimentoPlano => ({
  id,
  planoId: "reserva",
  data,
  valorCentavos: valor,
  lancamentoId: null,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
});

const lancamento = (id: string, descricao: string, valor: number, data = "2026-11-20"): Lancamento =>
  ({
    id,
    contaId: "nubank",
    data,
    descricao,
    descricaoOriginal: null,
    valorCentavos: valor,
    moeda: "BRL",
    categoriaId: null,
    transferenciaId: null,
    dividaId: null,
  }) as Lancamento;

/** O estado do serviço falso, que as escritas mudam, como o de verdade. */
let dividas: Divida[];
let planos: Plano[];
let extrato: Lancamento[];

function responder() {
  dividas = [EMPRESTIMO, CREDIARIO, CHEQUE];
  planos = [RESERVA, BICICLETA, VIAGEM];
  extrato = [lancamento("pix", "PIX EMPRESTIMO", -45_210), lancamento("mercado", "MERCADO", -8_000)];
  const trocarDivida = (id: string, mudanca: Partial<Divida>) => {
    dividas = dividas.map((d) => (d.id === id ? { ...d, ...mudanca } : d));
    return dividas.find((d) => d.id === id)!;
  };
  const trocarPlano = (id: string, mudanca: Partial<Plano>) => {
    planos = planos.map((p) => (p.id === id ? { ...p, ...mudanca } : p));
    return planos.find((p) => p.id === id)!;
  };
  falso.servidor = {
    "config.obter": { config: { dia: { fuso: "America/Sao_Paulo" } }, portable: false, falhasAtalhos: {} },
    "financas.contas": CONTAS,
    "dividas.listar": () => dividas,
    "planos.listar": () => planos,
    "dividas.simular": (p: { extraMensalCentavos: number }) =>
      p.extraMensalCentavos === 50_000
        ? COM_500
        : { ...SIMULACAO, extraMensalCentavos: p.extraMensalCentavos },
    "dividas.criar": (n: Partial<Divida>) => divida("nova", n.nome ?? "", n),
    "dividas.definir": (m: { id: string } & Partial<Divida>) => {
      const { id, ...resto } = m;
      return trocarDivida(id, { ...resto, quitadaEm: (resto.saldoCentavos ?? 0) > 0 ? null : undefined });
    },
    "dividas.quitar": (p: { id: string }) =>
      trocarDivida(p.id, { saldoCentavos: 0, saldoEm: "2026-11-21", quitadaEm: "2026-11-21" }),
    // Como o serviço: o lançamento devolvido é o ligado ou o criado, já com a dívida.
    "dividas.registrarPagamento": (p: { id: string; contaId?: string; lancamentoId?: string }) => {
      const divida = trocarDivida(p.id, { saldoCentavos: 576_490, parcelasRestantes: 15 });
      if (p.lancamentoId) {
        extrato = extrato.map((l) => (l.id === p.lancamentoId ? { ...l, dividaId: p.id } : l));
        return { divida, lancamento: extrato.find((l) => l.id === p.lancamentoId)! };
      }
      if (!p.contaId) return { divida, lancamento: null };
      const pago = {
        ...lancamento("pago", "Pagamento de Empréstimo pessoal", -45_210, "2026-11-21"),
        contaId: p.contaId,
        dividaId: p.id,
      };
      extrato = [pago, ...extrato];
      return { divida, lancamento: pago };
    },
    "financas.lancamentos": () => ({ itens: extrato, proximo: null }),
    "financas.apagarLancamento": (p: { id: string }) => ({ ids: [p.id] }),
    "planos.criar": (n: Partial<Plano>) => plano("novo", n.nome ?? "", n),
    "planos.definir": (m: { id: string } & Partial<Plano>) => {
      const { id, ...resto } = m;
      return trocarPlano(id, resto);
    },
    "planos.movimentar": (p: { id: string; valorCentavos: number }) => ({
      plano: trocarPlano(p.id, {
        guardadoCentavos: (planos.find((x) => x.id === p.id)?.guardadoCentavos ?? 0) + p.valorCentavos,
      }),
      movimento: movimento("m-novo", "2026-11-21", p.valorCentavos),
      concluiuAgora: false,
    }),
    "planos.movimentos": [movimento("m1", "2026-10-20", 40_000), movimento("m2", "2026-11-20", 20_000)],
  };
}

let raiz: Root | null = null;
let recipiente: HTMLElement;

async function montar(privacidade = false) {
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
  await act(async () =>
    raiz!.render(
      <PrivacidadeContexto.Provider value={privacidade}>
        <Financas secao="dividas" ir={vi.fn()} />
      </PrivacidadeContexto.Provider>,
    ),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(AGORA);
  falso.pedidos.length = 0;
  falso.ouvintes.clear();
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
  todos("button", dentro).find((b) => texto === textoDe(b));
const pedidosDe = (metodo: string) => falso.pedidos.filter((p) => p.metodo === metodo).map((p) => p.dados);
const secao = (rotulo: string, dentro: ParentNode = recipiente) =>
  por(`section[aria-label="${rotulo}"]`, dentro);
const painel = (rotulo: string) => por(`aside[aria-label="${rotulo}"]`);

function textoDe(el: Element | null): string | undefined {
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
const linha = (id: string) => por(`[data-divida="${id}"] .dvp-abrir`);

/** Escreve num campo controlado pelo React (o `value` nativo e o evento de entrada). */
async function escrever(campo: HTMLInputElement, valor: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function escolher(campo: HTMLSelectElement, valor: string) {
  await act(async () => {
    campo.value = valor;
    campo.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const campoDe = <T extends HTMLElement = HTMLInputElement>(
  rotulo: string,
  dentro: ParentNode = recipiente,
) => {
  const label = todos("label", dentro).find((l) => l.textContent === rotulo) as HTMLLabelElement | undefined;
  return label ? (dentro.querySelector(`#${CSS.escape(label.htmlFor)}`) as T | null) : null;
};
const radio = (nome: string, dentro: ParentNode) =>
  todos(".dvp-origem", dentro)
    .find((l) => por(".dvp-origem-nome", l)?.textContent === nome)
    ?.querySelector("input") ?? null;
const opcoes = (select: HTMLSelectElement) => [...select.options].map((o) => o.textContent);

const mudou = (...partes: string[]) =>
  act(async () => {
    for (const fn of falso.ouvintes.get("financas.mudou") ?? [])
      fn({ partes, lancamentos: [], apagados: [] });
    vi.advanceTimersByTime(0);
  });

/** O método do serviço falso recusa a próxima chamada e volta a responder depois. */
function falharUmaVez(metodo: string) {
  const resposta = falso.servidor[metodo];
  falso.servidor[metodo] = () => {
    falso.servidor[metodo] = resposta;
    throw new Error("sem resposta");
  };
}

describe("Finanças · dívidas e planos", () => {
  it("mostra as dívidas, a simulação e os planos com os números do serviço, como o quadro", async () => {
    await montar();
    expect(por(".pagina-titulo")?.textContent).toBe("Dívidas e planos");
    expect(por(".pagina-data")?.textContent).toBe("Finanças · o que você deve e o que está juntando");
    expect(textoDe(secao("Em dívidas"))).toBe("Em dívidas R$ 7.220,57 2 ativas · 1 quitada");
    expect(textoDe(secao("Juros até quitar"))).toBe(
      "Juros até quitar R$ 1.218,01 só com as parcelas · até mar 2028",
    );
    expect(textoDe(secao("Guardado nos planos"))).toBe(
      "Guardado nos planos R$ 3.650,00 1 ativo e 1 pausado · fora o concluído",
    );

    expect(todos(".dvp-abrir").map(textoDe)).toEqual([
      "Empréstimo pessoal Cooperativa · empréstimo · vence dia 20 2,1% ao mês · faltam 16 de R$ 452,10 · termina mar 2028 R$ 6.082,30 em 20/11 R$ 1.140,37 que faltam",
      "Crediário da geladeira Loja Lar Novo · financiamento · vence dia 5 1,49% ao mês · faltam 8 de R$ 152,00 · termina jul 2027 R$ 1.138,27 em 5/11 R$ 77,64 que faltam",
      "Cheque especial quitada Cooperativa · cheque especial quitada em seg 14 set R$ 0,00 desde 14/9",
    ]);

    // A simulação: os números do teste da área, a diferença contra só as parcelas e a recomendada.
    expect(pedidosDe("dividas.simular")).toEqual([{ extraMensalCentavos: 20_000 }]);
    expect(textoDe(secao("Maior juro primeiro"))).toBe(
      "Maior juro primeiro out 2027 R$ 827,55 de juros · R$ 390,46 a menos 1 Crediário da geladeira jul 2027 2 Empréstimo pessoal out 2027",
    );
    expect(textoDe(secao("Menor saldo primeiro"))).toBe(
      "Menor saldo primeiro out 2027 R$ 846,21 de juros · R$ 371,80 a menos 1 Crediário da geladeira mar 2027 2 Empréstimo pessoal out 2027",
    );
    const simular = secao("Simular a quitação")!;
    expect(textoDe(simular)).toContain(
      "O extra vai para a primeira da fila; quando uma quita, a parcela dela passa para a próxima. Só com as parcelas: mar 2028 e R$ 1.218,01 de juros.",
    );
    expect(textoDe(por(".fala", simular))).toBe(
      "Tula As duas quitam tudo em out 2027. Maior juro primeiro paga R$ 18,66 a menos de juros; menor saldo primeiro quita Crediário da geladeira antes, em mar 2027.",
    );

    expect(todos(".dvp-plano").map(textoDe)).toEqual([
      "Reserva de emergência Guardar ativo R$ 3.200 de R$ 9.000 R$ 414,29 por mês até jan 2028 · na Poupança",
      "Bicicleta Retomar pausado R$ 450 de R$ 2.200 Fora do briefing e dos avisos até você retomar.",
      "Viagem de dezembro concluído R$ 2.500 de R$ 2.500 Chegou ao alvo.",
    ]);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("simula outro valor e diz o que não dá para ler", async () => {
    await montar();
    const simular = secao("Simular a quitação")!;
    const extra = campoDe("A mais por mês", simular)!;
    expect(extra.value).toBe("200,00");
    await escrever(extra, "abc");
    await clicar(botao("Simular outro valor", simular)!);
    expect(por('[role="alert"]', simular)?.textContent).toBe("Escreva o valor a mais por mês, como 200,00.");
    expect(pedidosDe("dividas.simular")).toHaveLength(1);

    await escrever(extra, "500");
    await clicar(botao("Simular outro valor", simular)!);
    expect(pedidosDe("dividas.simular").at(-1)).toEqual({ extraMensalCentavos: 50_000 });
    expect(extra.value).toBe("500,00");
    expect(textoDe(secao("Menor saldo primeiro"))).toContain(
      "jun 2027 R$ 590,00 de juros · R$ 628,01 a menos",
    );
    expect(textoDe(por(".fala", simular))).toBe(
      "Tula Maior juro primeiro quita tudo em jul 2027; menor saldo primeiro, em jun 2027. Menor saldo primeiro paga R$ 10,00 a menos de juros.",
    );
  });

  it("cadastra uma dívida e diz o que falta", async () => {
    await montar();
    await clicar(botao("Nova dívida")!);
    const nova = painel("Nova dívida")!;
    await clicar(botao("Cadastrar dívida", nova)!);
    expect(por('[role="alert"]', nova)?.textContent).toBe("Escreva o nome da dívida.");
    await escrever(campoDe("Nome", nova)!, "Parcelamento da fatura");
    await escrever(campoDe("Credor", nova)!, "Nubank");
    await escolher(campoDe<HTMLSelectElement>("Tipo", nova)!, "cartao");
    await escrever(campoDe("Saldo devedor", nova)!, "1.800,00");
    await escrever(campoDe("Juros ao mês", nova)!, "3,99%");
    await escrever(campoDe("Parcela", nova)!, "191,70");
    await escrever(campoDe("Parcelas que faltam", nova)!, "12");
    await escrever(campoDe("Vence no dia", nova)!, "40");
    await clicar(botao("Cadastrar dívida", nova)!);
    expect(por('[role="alert"]', nova)?.textContent).toBe("Escolha o dia do vencimento, de 1 a 31.");
    await escrever(campoDe("Vence no dia", nova)!, "10");
    await clicar(botao("Cadastrar dívida", nova)!);
    expect(pedidosDe("dividas.criar")).toEqual([
      {
        nome: "Parcelamento da fatura",
        credor: "Nubank",
        tipo: "cartao",
        saldoCentavos: 180_000,
        saldoEm: "2026-11-21",
        jurosMensalBp: 399,
        parcelaCentavos: 19_170,
        parcelasRestantes: 12,
        diaVencimento: 10,
      },
    ]);
    expect(painel("Nova dívida")).toBeNull();
  });

  it("não cadastra dívida com saldo zero", async () => {
    await montar();
    await clicar(botao("Nova dívida")!);
    const nova = painel("Nova dívida")!;
    await escrever(campoDe("Nome", nova)!, "Parcelamento da fatura");
    await escrever(campoDe("Saldo devedor", nova)!, "0,00");
    await clicar(botao("Cadastrar dívida", nova)!);
    expect(por('[role="alert"]', nova)?.textContent).toBe("Escreva o saldo devedor, como 1.800,00.");
    expect(pedidosDe("dividas.criar")).toEqual([]);
  });

  it("registra a parcela ligada ao lançamento do extrato, sem lançar outra", async () => {
    await montar();
    await clicar(linha("emprestimo")!);
    const aberta = painel("Registrar a parcela")!;
    expect(pedidosDe("financas.lancamentos")).toEqual([
      { inicio: "2026-11-20", fim: "2026-11-21", limite: 500 },
    ]);
    expect(todos(".dvp-origem", aberta).map(textoDe)).toEqual([
      "Ligar ao lançamento do extrato PIX EMPRESTIMO · sex 20 nov · R$ 452,10",
      "Lançar um pagamento novo sai da conta que você escolher",
      "Só na dívida o pagamento já está nas contas de outro jeito",
    ]);
    expect(radio("Ligar ao lançamento do extrato", aberta)?.checked).toBe(true);
    // O valor e o dia são os do lançamento: o serviço exige o mesmo valor.
    expect(campoDe("Valor", aberta)).toBeNull();
    await clicar(botao("Registrar a parcela", aberta)!);
    expect(pedidosDe("dividas.registrarPagamento")).toEqual([
      { id: "emprestimo", valorCentavos: 45_210, data: "2026-11-20", lancamentoId: "pix" },
    ]);
    // Sem desfazer: o lançamento ligado não se solta daqui.
    expect(textoDe(por('.dvp-detalhe > [role="status"]', aberta))).toBe(
      "Parcela de dezembro registrada. Faltam 15. Ligado ao lançamento do extrato.",
    );
    expect(botao("Desfazer", aberta)).toBeUndefined();
    // O lançamento ligado sai da lista na hora: não dá para ligá-lo de novo.
    expect(radio("Ligar ao lançamento do extrato", aberta)).toBeNull();
    expect(auditar(recipiente)).toEqual([]);

    // Quando o dinheiro muda, o extrato é lido de novo: o PIX que chegou depois aparece.
    extrato = [lancamento("pix2", "PIX EMPRESTIMO DEZ", -45_210, "2026-11-21"), ...extrato];
    await mudou("dividas", "lancamentos");
    expect(pedidosDe("financas.lancamentos")).toHaveLength(2);
    expect(todos(".dvp-origem", aberta).map(textoDe)[0]).toBe(
      "Ligar ao lançamento do extrato PIX EMPRESTIMO DEZ · sáb 21 nov · R$ 452,10",
    );
  });

  it("lança o pagamento numa conta em real e desfaz, com o foco no registrar", async () => {
    await montar();
    await clicar(linha("emprestimo")!);
    const aberta = painel("Registrar a parcela")!;
    await act(async () => radio("Lançar um pagamento novo", aberta)!.click());
    // A dívida é em real: a conta em dólar não entra.
    expect(opcoes(campoDe<HTMLSelectElement>("Conta", aberta)!)).toEqual(["Nubank", "Poupança"]);
    expect(campoDe("Valor", aberta)!.value).toBe("452,10");
    await clicar(botao("Registrar a parcela", aberta)!);
    expect(pedidosDe("dividas.registrarPagamento")).toEqual([
      { id: "emprestimo", valorCentavos: 45_210, data: "2026-11-21", contaId: "nubank" },
    ]);
    expect(textoDe(por(".dia-desfazer", aberta))).toBe("Parcela de dezembro registrada. Faltam 15. Desfazer");

    const desfazer = botao("Desfazer", aberta)!;
    desfazer.focus();
    await clicar(desfazer);
    // A dívida volta primeiro; depois o lançamento criado vai à Lixeira.
    expect(
      falso.pedidos.filter((p) => p.metodo === "dividas.definir" || p.metodo === "financas.apagarLancamento"),
    ).toEqual([
      {
        metodo: "dividas.definir",
        dados: { id: "emprestimo", saldoCentavos: 608_230, saldoEm: "2026-11-20", parcelasRestantes: 16 },
      },
      { metodo: "financas.apagarLancamento", dados: { id: "pago" } },
    ]);
    expect(por(".dia-desfazer", aberta)).toBeNull();
    expect(document.activeElement).toBe(botao("Registrar a parcela", aberta));
  });

  it("o desfazer do pagamento que falha no meio, tentado de novo, não repete o que já fez", async () => {
    await montar();
    await clicar(linha("emprestimo")!);
    const aberta = painel("Registrar a parcela")!;
    await act(async () => radio("Lançar um pagamento novo", aberta)!.click());
    await clicar(botao("Registrar a parcela", aberta)!);

    // A dívida não volta: nada foi desfeito, e o lançamento fica.
    falharUmaVez("dividas.definir");
    await clicar(botao("Desfazer", aberta)!);
    expect(textoDe(por(".dia-desfazer", aberta))).toBe("Não consegui desfazer agora. Desfazer");
    expect(pedidosDe("financas.apagarLancamento")).toEqual([]);

    // A dívida volta, mas o lançamento não sai.
    falharUmaVez("financas.apagarLancamento");
    await clicar(botao("Desfazer", aberta)!);
    expect(pedidosDe("dividas.definir")).toHaveLength(2);
    expect(pedidosDe("financas.apagarLancamento")).toHaveLength(1);
    expect(por(".dia-desfazer", aberta)).not.toBeNull();

    // De novo: só o que faltava, o lançamento.
    await clicar(botao("Desfazer", aberta)!);
    expect(pedidosDe("dividas.definir")).toHaveLength(2);
    expect(pedidosDe("financas.apagarLancamento")).toEqual([{ id: "pago" }, { id: "pago" }]);
    expect(por(".dia-desfazer", aberta)).toBeNull();
    expect(dividas.find((d) => d.id === "emprestimo")?.saldoCentavos).toBe(608_230);
  });

  it("quita com desfazer; o foco vai ao desfazer e volta ao registrar", async () => {
    await montar();
    await clicar(linha("emprestimo")!);
    await clicar(botao("Marcar como quitada", painel("Registrar a parcela")!)!);
    expect(pedidosDe("dividas.quitar")).toEqual([{ id: "emprestimo" }]);
    await mudou("dividas");
    const quitada = painel("Dívida quitada")!;
    expect(textoDe(por(".dvp-resumo", quitada))).toBe("R$ 0,00 quitada em sáb 21 nov");
    expect(textoDe(por(".dia-desfazer", quitada))).toBe(
      "Empréstimo pessoal quitada. Saiu da simulação. Desfazer",
    );
    expect(document.activeElement).toBe(botao("Desfazer", quitada));
    expect(linha("emprestimo")?.closest("li")?.hasAttribute("data-quitada")).toBe(true);

    await clicar(botao("Desfazer", quitada)!);
    expect(pedidosDe("dividas.definir")).toEqual([
      { id: "emprestimo", saldoCentavos: 608_230, saldoEm: "2026-11-20", parcelasRestantes: 16 },
    ]);
    await mudou("dividas");
    const aberta = painel("Registrar a parcela")!;
    expect(document.activeElement).toBe(botao("Registrar a parcela", aberta));
  });

  it("cria um plano com o já guardado, numa conta em real", async () => {
    await montar();
    await clicar(botao("Novo plano")!);
    const novo = painel("Novo plano")!;
    expect(document.activeElement).toBe(campoDe("Nome do plano", novo));
    await escrever(campoDe("Nome do plano", novo)!, "Troca do celular");
    await escrever(campoDe("Alvo", novo)!, "2.400,00");
    await escrever(campoDe("Prazo", novo)!, "2027-06-30");
    const onde = campoDe<HTMLSelectElement>("Onde fica o dinheiro", novo)!;
    expect(opcoes(onde)).toEqual(["Sem conta", "Nubank", "Poupança"]);
    await escolher(onde, "poupanca");
    await escrever(campoDe("Já guardado", novo)!, "100");
    await clicar(botao("Criar plano", novo)!);
    expect(pedidosDe("planos.criar")).toEqual([
      { nome: "Troca do celular", valorAlvoCentavos: 240_000, prazo: "2027-06-30", contaId: "poupanca" },
    ]);
    expect(pedidosDe("planos.movimentar")).toEqual([{ id: "novo", valorCentavos: 10_000 }]);
    expect(painel("Novo plano")).toBeNull();
  });

  it("o já guardado que falha não cria o plano de novo ao tentar outra vez", async () => {
    await montar();
    await clicar(botao("Novo plano")!);
    const novo = painel("Novo plano")!;
    await escrever(campoDe("Nome do plano", novo)!, "Troca do celular");
    await escrever(campoDe("Alvo", novo)!, "2.400,00");
    await escrever(campoDe("Já guardado", novo)!, "100");
    falharUmaVez("planos.movimentar");
    await clicar(botao("Criar plano", novo)!);
    expect(painel("Novo plano")).not.toBeNull();
    expect(por('[role="alert"]', novo)).not.toBeNull();

    await clicar(botao("Criar plano", novo)!);
    expect(pedidosDe("planos.criar")).toHaveLength(1);
    expect(pedidosDe("planos.movimentar")).toEqual([
      { id: "novo", valorCentavos: 10_000 },
      { id: "novo", valorCentavos: 10_000 },
    ]);
    expect(painel("Novo plano")).toBeNull();
  });

  it("guarda num plano com o aporte sugerido; pausa com desfazer; retoma o pausado da lista", async () => {
    await montar();
    const guardar = botao("Guardar", por('[data-plano="reserva"]')!)!;
    guardar.focus();
    await clicar(guardar);
    const aberto = painel("Guardar num plano")!;
    expect(textoDe(por(".dvp-resumo", aberto))).toBe(
      "R$ 3.200,00 de R$ 9.000,00 prazo 31 jan 2028 · na Poupança · ativo",
    );
    expect(textoDe(por(".fala", aberto))).toBe(
      "Tula Para chegar em jan 2028, o aporte sugerido é R$ 414,29 por mês.",
    );
    expect(document.activeElement).toBe(campoDe("Valor", aberto));
    expect(todos(".dvp-movimento", aberto).map(textoDe)).toEqual([
      "sex 20 nov · você + R$ 200,00",
      "ter 20 out · você + R$ 400,00",
    ]);
    await clicar(botao("Guardar R$ 414,29", aberto)!);
    expect(pedidosDe("planos.movimentar")).toEqual([
      { id: "reserva", valorCentavos: 41_429, data: "2026-11-21" },
    ]);

    const pausar = botao("Pausar plano", aberto)!;
    pausar.focus();
    await clicar(pausar);
    expect(pedidosDe("planos.definir")).toEqual([{ id: "reserva", estado: "pausado" }]);
    await mudou("planos");
    expect(textoDe(por(".dia-desfazer", aberto))).toBe(
      "Reserva de emergência pausado. Saiu do briefing e dos avisos. Desfazer",
    );
    expect(document.activeElement).toBe(botao("Retomar plano", aberto));

    await clicar(botao("Desfazer", aberto)!);
    expect(pedidosDe("planos.definir").at(-1)).toEqual({ id: "reserva", estado: "ativo" });
    await mudou("planos");
    expect(document.activeElement).toBe(botao("Pausar plano", aberto));

    // Fechar devolve o foco ao Guardar que abriu.
    await clicar(por('[aria-label="Fechar o detalhe"]', aberto)!);
    expect(document.activeElement).toBe(botao("Guardar", por('[data-plano="reserva"]')!));

    const retomar = botao("Retomar", por('[data-plano="bicicleta"]')!)!;
    retomar.focus();
    await clicar(retomar);
    expect(pedidosDe("planos.definir").at(-1)).toEqual({ id: "bicicleta", estado: "ativo" });
    // O Retomar dá lugar ao Guardar: o foco vai para ele.
    await mudou("planos");
    expect(document.activeElement).toBe(botao("Guardar", por('[data-plano="bicicleta"]')!));
    expect(auditar(recipiente)).toEqual([]);
  });

  it("o plano que chega ao alvo fica concluído e a Tula diz", async () => {
    falso.servidor["planos.movimentar"] = (p: { id: string; valorCentavos: number }) => ({
      plano: { ...RESERVA, guardadoCentavos: 900_000, estado: "concluido" },
      movimento: movimento("m-fim", "2026-11-21", p.valorCentavos),
      concluiuAgora: true,
    });
    await montar();
    await clicar(botao("Guardar", por('[data-plano="reserva"]')!)!);
    const aberto = painel("Guardar num plano")!;
    await escrever(campoDe("Valor", aberto)!, "5.800,00");
    await clicar(botao("Guardar R$ 5.800,00", aberto)!);
    expect(textoDe(por(".fala", aberto))).toBe(
      "Tula Reserva de emergência chegou ao alvo. Retirar depois não reabre o plano.",
    );
  });

  it("o foco: abre na origem do pagamento e no primeiro campo, e volta a quem abriu", async () => {
    await montar();
    const emprestimo = linha("emprestimo")!;
    emprestimo.focus();
    await clicar(emprestimo);
    const aberta = painel("Registrar a parcela")!;
    expect(document.activeElement).toBe(radio("Ligar ao lançamento do extrato", aberta));
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(painel("Registrar a parcela")).toBeNull();
    expect(document.activeElement).toBe(linha("emprestimo"));

    const nova = botao("Nova dívida")!;
    nova.focus();
    await clicar(nova);
    expect(document.activeElement).toBe(campoDe("Nome", painel("Nova dívida")!));
    await clicar(botao("Cancelar", painel("Nova dívida")!)!);
    expect(document.activeElement).toBe(botao("Nova dívida"));
  });

  it("com o modo privacidade, valores, contas e descrições do extrato ficam escondidos", async () => {
    await montar(true);
    const visivel = (el: Element) => {
      const copia = el.cloneNode(true) as Element;
      copia.querySelectorAll("[data-mascarado]").forEach((s) => s.remove());
      return textoDe(copia) ?? "";
    };
    // A taxa ao mês ("1,49%") não é dinheiro e fica.
    expect(visivel(por(".dvp-conteudo")!)).not.toMatch(/\d+,\d{2}(?!\d*%)|R\$ \d|Poupança/);
    // O valor a mais por mês não fica num campo aberto.
    expect(campoDe("A mais por mês")).toBeNull();
    expect(auditar(recipiente)).toEqual([]);

    await clicar(linha("emprestimo")!);
    const aberta = painel("Registrar a parcela")!;
    expect(visivel(aberta)).not.toMatch(/\d+,\d{2}|PIX EMPRESTIMO/);
    await act(async () => radio("Lançar um pagamento novo", aberta)!.click());
    // A conta fica a escolhida, mascarada; o valor da parcela, mascarado e só para ler.
    expect(todos("select", aberta)).toEqual([]);
    expect(todos("input:not([type])", aberta).concat(todos('input[type="text"]', aberta))).toEqual([]);
    expect(visivel(aberta)).not.toMatch(/Nubank|\d+,\d{2}/);
    await clicar(botao("Registrar a parcela", aberta)!);
    expect(pedidosDe("dividas.registrarPagamento")).toEqual([
      { id: "emprestimo", valorCentavos: 45_210, data: "2026-11-21", contaId: "nubank" },
    ]);
    await clicar(por('[aria-label="Fechar o detalhe"]', aberta)!);

    await clicar(botao("Guardar", por('[data-plano="reserva"]')!)!);
    const plano = painel("Guardar num plano")!;
    expect(visivel(plano)).not.toMatch(/\d+,\d{2}|Poupança/);
    // A barra do plano lê a porcentagem, nunca o guardado em centavos.
    const barras = todos('[role="progressbar"]').filter((b) =>
      b.getAttribute("aria-label")?.startsWith("Guardado"),
    );
    expect(barras.length).toBeGreaterThan(3);
    for (const b of barras) expect(b.getAttribute("aria-valuemax")).toBe("100");
    const reserva = barras.filter(
      (b) => b.getAttribute("aria-label") === "Guardado em Reserva de emergência",
    );
    expect(reserva.map((b) => [b.getAttribute("aria-valuenow"), b.getAttribute("aria-valuetext")])).toEqual([
      ["36", "36%"],
      ["36", "36%"],
    ]);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("sem resposta do serviço, diz o que houve e tenta de novo", async () => {
    delete falso.servidor["dividas.listar"];
    await montar();
    expect(textoDe(por(".estado-vazio-titulo"))).toBe("O serviço não respondeu");
    falso.servidor["dividas.listar"] = () => dividas;
    await clicar(botao("Tentar de novo")!);
    expect(todos(".dvp-abrir")).toHaveLength(3);
  });

  it("a simulação recusada mostra o motivo e tenta de novo", async () => {
    falso.servidor["dividas.simular"] = () => {
      throw new Error("falhou");
    };
    await montar();
    const simular = secao("Simular a quitação")!;
    expect(textoDe(por('[role="alert"]', simular))).toBe(
      "Não deu certo agora. Nada mudou; tente de novo. Tentar de novo",
    );
    expect(secao("Juros até quitar")).toBeNull();
    falso.servidor["dividas.simular"] = SIMULACAO;
    await clicar(botao("Tentar de novo", simular)!);
    expect(secao("Maior juro primeiro")).not.toBeNull();
    expect(pedidosDe("dividas.simular")).toHaveLength(2);
  });

  it("sem dívida nem plano, explica o que é; sem taxa e parcela, não simula", async () => {
    falso.servidor["dividas.listar"] = [];
    falso.servidor["planos.listar"] = [];
    await montar();
    expect(textoDe(por(".estado-vazio-titulo"))).toBe("Nenhuma dívida nem plano ainda");
    falso.servidor["dividas.listar"] = [divida("ana", "Ana", { tipo: "pessoal", saldoCentavos: 50_000 })];
    await mudou("dividas");
    expect(textoDe(linha("ana"))).toBe("Ana Cooperativa · pessoal sem taxa R$ 500,00 em 20/11 sem taxa");
    expect(textoDe(secao("Simular a quitação"))).toContain(
      "Cadastre a taxa ao mês e a parcela de uma dívida para simular a quitação.",
    );
    expect(pedidosDe("dividas.simular")).toEqual([]);
  });
});
