// @vitest-environment happy-dom
import type { Categoria, Conta, DetalheLancamento, Fatura, Lancamento } from "@moductus/contrato";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacidadeContexto } from "../../componentes/privacidade.ts";
import { auditar } from "../../teste/acessibilidade.ts";
import { Financas } from "./Financas.tsx";
import { DESFAZER_APAGAR_MS, ESPERA_BUSCA_MS, LIMITE_LISTA } from "./lancamentos.ts";
import { ESPERA_PREVIA_MS } from "./NovoLancamento.tsx";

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

const CONTAS = [
  conta("nubank", "Nubank"),
  conta("cartao", "Cartão Nubank", { tipo: "cartao", diaFechamento: 3, diaVencimento: 10 }),
  conta("poupanca", "Poupança", { tipo: "poupanca" }),
];

const categoria = (id: string, nome: string, extra: Partial<Categoria> = {}): Categoria => ({
  id,
  nome,
  categoriaPaiId: null,
  tipo: "gasto",
  cor: null,
  arquivada: false,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const CATEGORIAS = [
  categoria("casa", "Casa"),
  categoria("mercado", "Mercado", { categoriaPaiId: "casa" }),
  categoria("compras", "Compras"),
  categoria("saude", "Saúde"),
  categoria("transferencia", "Transferência", { tipo: "transferencia" }),
  categoria("salario", "Salário", { tipo: "receita" }),
];

const lanc = (id: string, extra: Partial<Lancamento>): Lancamento => ({
  id,
  contaId: "nubank",
  data: "2026-11-21",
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

const PADARIA = lanc("padaria", {
  descricao: "Padaria Central",
  valorCentavos: -1890,
  categoriaId: "mercado",
});
const MERCADO = lanc("mercado-bp", {
  descricao: "Mercado Bom Preço",
  valorCentavos: -5400,
  categoriaId: "mercado",
  origem: "agente",
  agenteId: "tula",
  criadoEm: "2026-11-21T12:40:00.000Z",
});
const FARMACIA = lanc("farmacia", {
  data: "2026-11-20",
  contaId: "cartao",
  descricao: "Farmácia Centro",
  descricaoOriginal: "FARMACIA CENTRO 1234",
  valorCentavos: -4180,
  importacaoId: "imp1",
  origem: "importacao",
  faturaId: "fat-dez",
  criadoEm: "2026-11-21T13:00:00.000Z",
});
const SAI = lanc("t-sai", {
  data: "2026-11-20",
  descricao: "Reserva do mês",
  valorCentavos: -50_000,
  categoriaId: "transferencia",
  transferenciaId: "t1",
  criadoEm: "2026-11-20T13:05:00.000Z",
});
const ENTRA = { ...SAI, id: "t-entra", contaId: "poupanca", valorCentavos: 50_000 };
const NOTEBOOK = lanc("notebook-3", {
  data: "2026-11-12",
  contaId: "cartao",
  descricao: "Notebook",
  valorCentavos: -28_990,
  categoriaId: "compras",
  parcelaNumero: 3,
  parcelaTotal: 10,
  compraId: "compra-notebook",
  // Lançado à mão em 21/11 e achado depois no extrato.
  importacaoId: "imp1",
  conciliado: true,
  faturaId: "fat-dez",
});
const LANCAMENTOS = [PADARIA, MERCADO, FARMACIA, SAI, ENTRA, NOTEBOOK];

/** As outras parcelas do notebook: as duas primeiras em faturas já pagas. */
const PARCELAS_NOTEBOOK = [1, 2, 4, 5, 6, 7, 8, 9, 10].map((n) => ({
  ...NOTEBOOK,
  id: `notebook-${n}`,
  parcelaNumero: n,
  faturaId: n === 1 ? "fat-out" : n === 2 ? "fat-nov" : `fat-${n}`,
}));

const fatura = (id: string, mesReferencia: string, estado: Fatura["estado"]): Fatura => ({
  id,
  contaId: "cartao",
  mesReferencia,
  fechaEm: `${mesReferencia}-03`,
  venceEm: `${mesReferencia}-10`,
  totalCentavos: -33_170,
  estado,
  pagamentoLancamentoId: null,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
});
const FATURAS = [
  fatura("fat-dez", "2026-12", "aberta"),
  fatura("fat-nov", "2026-11", "paga"),
  fatura("fat-out", "2026-10", "paga"),
];

/** O que o "Novo lançamento" lançou, para o detalhe abrir com ele. */
const lancados = new Map<string, Lancamento>();

function detalheDe(id: string): DetalheLancamento {
  const lancamento = LANCAMENTOS.find((l) => l.id === id) ?? lancados.get(id);
  if (!lancamento) throw new Error(`lançamento não encontrado: ${id}`);
  return {
    lancamento,
    parcelas: id === NOTEBOOK.id ? PARCELAS_NOTEBOOK : [],
    outroLado: id === "t-sai" ? ENTRA : id === "t-entra" ? SAI : null,
    importacao:
      lancamento.importacaoId === null
        ? null
        : { id: "imp1", arquivoNome: "nubank-novembro.ofx", criadoEm: "2026-11-21T13:00:00.000Z" },
  };
}

function responder(itens: Lancamento[] = LANCAMENTOS) {
  falso.servidor = {
    "config.obter": { config: { dia: { fuso: "America/Sao_Paulo" } }, portable: false, falhasAtalhos: {} },
    "financas.contas": CONTAS,
    "financas.categorias": CATEGORIAS,
    "financas.resumo": {
      mes: "2026-11",
      totais: {
        moeda: "BRL",
        entradasCentavos: 685_000,
        saidasCentavos: 431_862,
        sobraCentavos: 253_138,
        lancamentosEntrada: 2,
        lancamentosSaida: 71,
      },
      outrasMoedas: [],
      porCategoria: [],
    },
    "financas.lancamentos": (pedido: { semCategoria?: boolean }) => ({
      itens: pedido.semCategoria ? itens.filter((l) => l.categoriaId === null) : itens,
      proximo: null,
    }),
    "financas.obterLancamento": ({ id }: { id: string }) => detalheDe(id),
    "financas.faturas": FATURAS,
    "financas.definirLancamento": (m: { id: string; categoriaId?: string | null }) => {
      const atual = LANCAMENTOS.find((l) => l.id === m.id)!;
      return {
        lancamentos: [{ ...atual, ...m }],
        propostaRegra:
          m.categoriaId && atual.importacaoId
            ? { padrao: "FARMACIA CENTRO", tipoPadrao: "contem", categoriaId: m.categoriaId }
            : null,
      };
    },
    "financas.criarRegra": (nova: { padrao: string; tipoPadrao: string; categoriaId: string }) => ({
      id: "regra1",
      ...nova,
      vezesAplicada: 0,
      criadaPor: "usuario",
      ...ORIGEM,
      criadoEm: INSTANTE,
      atualizadoEm: INSTANTE,
    }),
    "financas.apagarLancamento": ({ id }: { id: string }) => ({ ids: [id] }),
    "financas.restaurarLancamento": ({ id }: { id: string }) => [LANCAMENTOS.find((l) => l.id === id)],
    "financas.previaParcelas": () => [
      { numero: 1, data: "2026-11-21", valorCentavos: -33_334, faturaMes: "2026-12" },
      { numero: 2, data: "2026-12-21", valorCentavos: -33_333, faturaMes: "2027-01" },
      { numero: 3, data: "2027-01-21", valorCentavos: -33_333, faturaMes: "2027-02" },
    ],
    "financas.previaOrcamento": {
      categoriaId: "casa",
      limiteCentavos: 50_000,
      gastoCentavos: 12_000,
      gastoComCentavos: 45_334,
      percentualCom: 91,
      situacaoCom: "alerta",
    },
    "financas.lancar": (novo: { parcelas?: number; descricao: string }) =>
      Array.from({ length: novo.parcelas ?? 1 }, (_, i) => {
        const l = lanc(`novo-${i + 1}`, { contaId: "cartao", descricao: novo.descricao });
        lancados.set(l.id, l);
        return l;
      }),
  };
}

const ir = vi.fn();
let raiz: Root | null = null;
let recipiente: HTMLElement;

async function montar(secao = "lancamentos", privacidade = false) {
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
  await act(async () =>
    raiz!.render(
      <PrivacidadeContexto.Provider value={privacidade}>
        <Financas secao={secao} ir={ir} />
      </PrivacidadeContexto.Provider>,
    ),
  );
}

beforeEach(() => {
  lancados.clear();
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
/** Os pedidos da lista, sem a contagem dos sem categoria (que vai com o limite do canal). */
const pedidosDaLista = () =>
  pedidosDe("financas.lancamentos").filter((p) => (p as { limite?: number }).limite !== LIMITE_LISTA);
const linhas = () => todos(".lanc-abrir");
const linha = (texto: string) => linhas().find((l) => l.textContent?.includes(texto))!;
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

/** O campo pelo rótulo visível, dentro de um pedaço da tela. */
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

async function escolher(el: HTMLSelectElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, valor);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("Finanças · sub-navegação", () => {
  it("mostra as seções do quadro e leva à escolhida; a que ainda não chegou leva aos Lançamentos", async () => {
    await montar("importar");
    expect(todos(".financas-lateral .navegacao-item").map((b) => b.textContent)).toEqual([
      "Visão do mês",
      "Lançamentos",
      "Contas e cartões",
      "Orçamento",
      "Categorias e regras",
      "Dívidas e planos",
      "Recorrentes",
      "Relatórios",
      "Importar extrato",
      "Comprovante",
    ]);
    expect(por('.financas-lateral [aria-current="page"]')?.textContent).toBe("Importar extrato");
    expect(por(".estado-vazio-titulo")?.textContent).toBe("Importar extrato chega em seguida");
    await clicar(botao("Abrir Lançamentos")!);
    expect(ir).toHaveBeenCalledWith({ area: "financas", secao: "lancamentos" });
    await clicar(todos(".financas-lateral .navegacao-item").find((b) => b.textContent === "Recorrentes")!);
    expect(ir).toHaveBeenLastCalledWith({ area: "financas", secao: "recorrentes" });
    expect(auditar(recipiente)).toEqual([]);
  });
});

describe("Lançamentos · lista", () => {
  it("mostra o mês com os totais, os grupos por dia e a origem de cada linha, como o quadro", async () => {
    await montar();
    expect(por(".pagina-titulo")?.textContent).toBe("Lançamentos");
    expect(por(".lanc-mes")?.textContent).toBe("Novembro 2026");
    expect(todos(".lanc-total").map((t) => texto(t))).toEqual([
      "Entradas + R$ 6.850,00 2 lançamentos",
      "Saídas − R$ 4.318,62 71 lançamentos, sem transferências",
      "Sobra R$ 2.531,38 até hoje, dia 21",
    ]);
    expect(texto(por(".lanc-colunas"))).toBe("Descrição e origem Categoria Conta Valor");
    expect(todos(".lanc-grupo-cabeca").map((g) => texto(g))).toEqual([
      "Hoje, sábado 21 − R$ 72,90",
      "Ontem, sexta 20 − R$ 41,80",
      "Quinta, 12 − R$ 289,90",
    ]);
    expect(texto(linha("Padaria"))).toBe("Padaria Central você · 08:12 Casa › Mercado Nubank − R$ 18,90");
    expect(texto(linha("Mercado Bom"))).toContain("Tula · 09:40");
    expect(texto(linha("Farmácia"))).toContain("importado hoje sem categoria Cartão Nubank − R$ 41,80");
    // Os dois lados da transferência são uma linha só, sem sinal, com o ícone nomeado.
    expect(por('[aria-label="Transferência"]', linha("Poupança"))).not.toBeNull();
    expect(texto(linha("Poupança"))).toBe(
      "Nubank → Poupança você · 10:05 Transferência Nubank e Poupança R$ 500,00",
    );
    expect(texto(linha("Notebook"))).toBe(
      "Notebook 3/10 importado hoje conciliado Compras Cartão Nubank − R$ 289,90",
    );
    expect(texto(por(".lanc-sem-categoria-filtro"))).toBe("Sem categoria 1");
    expect(por(".lanc-sem-categoria-filtro")?.getAttribute("aria-label")).toBe("Sem categoria: 1 lançamento");
    expect(auditar(recipiente)).toEqual([]);
  });

  it("com o detalhe aberto, a linha perde a coluna da conta mas a categoria segue com a mãe", async () => {
    await montar();
    await clicar(linha("Farmácia"));
    expect(detalhe()).not.toBeNull();
    expect(texto(linha("Padaria"))).toBe("Padaria Central você · 08:12 Casa › Mercado − R$ 18,90");
    expect(todos(".lanc-total-valor").map((v) => texto(v))).toEqual([
      "+ R$ 6.850,00",
      "− R$ 4.318,62",
      "R$ 2.531,38",
    ]);
  });

  it("filtra por conta, categoria, texto e sem categoria, e troca de mês", async () => {
    await montar();
    const filtros = por(".lanc-filtros")!;
    await escolher(campo("Conta", filtros), "cartao");
    expect(pedidosDaLista().at(-1)).toEqual({ mes: "2026-11", limite: 100, contaId: "cartao" });
    await escolher(campo("Categoria", filtros), "mercado");
    expect(pedidosDaLista().at(-1)).toMatchObject({ categoriaId: "mercado" });
    await clicar(por(".lanc-sem-categoria-filtro")!);
    expect(por(".lanc-sem-categoria-filtro")?.getAttribute("aria-pressed")).toBe("true");
    expect(pedidosDaLista().at(-1)).toEqual({
      mes: "2026-11",
      limite: 100,
      contaId: "cartao",
      semCategoria: true,
    });
    await escrever(campo<HTMLInputElement>("Buscar na descrição", filtros), "farm");
    await esperar(ESPERA_BUSCA_MS);
    expect(pedidosDaLista().at(-1)).toMatchObject({ texto: "farm" });
    await clicar(botao("›")!);
    expect(por(".lanc-mes")?.textContent).toBe("Dezembro 2026");
    expect(pedidosDe("financas.resumo").at(-1)).toEqual({ mes: "2026-12" });
    expect(pedidosDaLista().at(-1)).toMatchObject({ mes: "2026-12" });
  });

  it("o mês que não leu não mostra os dados do anterior: diz que falhou e tenta de novo", async () => {
    await montar();
    let mesDoPedido = "";
    let resumoFalha = true;
    const resumoBom = falso.servidor["financas.resumo"];
    falso.servidor["financas.resumo"] = (pedido: { mes: string }) => {
      mesDoPedido = pedido.mes;
      if (resumoFalha) throw new Error("caiu");
      return { ...(resumoBom as object), mes: pedido.mes };
    };
    await clicar(botao("›")!);
    expect(mesDoPedido).toBe("2026-12");
    expect(por(".lanc-mes")?.textContent).toBe("Dezembro 2026");
    // Nada de novembro fica na tela com o título de dezembro: nem os totais nem a lista.
    expect(por(".lanc-total")).toBeNull();
    expect(linhas()).toEqual([]);
    expect(por(".estado-vazio-titulo")?.textContent).toBe("O serviço não respondeu");
    // Os filtros continuam, para não perder o que estava escrito.
    expect(por(".lanc-filtros")).not.toBeNull();
    resumoFalha = false;
    await clicar(botao("Tentar de novo")!);
    expect(por(".lanc-total")).not.toBeNull();
    expect(linhas().length).toBeGreaterThan(0);
  });

  it("o filtro sem nada explica e limpa; o mês vazio leva ao novo lançamento", async () => {
    responder([]);
    await montar();
    expect(por(".estado-vazio-titulo")?.textContent).toBe("Nenhum lançamento em novembro");
    await clicar(botao("›")!);
    await escolher(campo("Conta", por(".lanc-filtros")!), "nubank");
    expect(por(".estado-vazio-titulo")?.textContent).toBe("Nada com esse filtro");
    await clicar(botao("Limpar os filtros")!);
    expect(pedidosDaLista().at(-1)).toEqual({ mes: "2026-12", limite: 100 });
  });

  it("as setas andam entre as linhas, o detalhe abre com o foco no primeiro campo e o Esc devolve o foco", async () => {
    await montar();
    linhas()[0]!.focus();
    await tecla(linhas()[0]!, "ArrowDown");
    expect(document.activeElement).toBe(linha("Mercado Bom"));
    await clicar(linha("Mercado Bom"));
    expect(detalhe()?.getAttribute("aria-label")).toBe("Detalhe do lançamento");
    expect(document.activeElement).toBe(campo("Valor", detalhe()!));
    expect(linha("Mercado Bom").getAttribute("aria-expanded")).toBe("true");
    // Com o detalhe aberto, a lista fica sem a coluna da conta e sem os botões do alto.
    expect(por(".lanc-colunas")).toBeNull();
    expect(texto(linha("Padaria"))).not.toContain("Nubank −");
    expect(botao("Novo lançamento")).toBeUndefined();
    await tecla(document.activeElement as HTMLElement, "Escape");
    expect(detalhe()).toBeNull();
    expect(document.activeElement).toBe(linha("Mercado Bom"));
  });

  it("com o modo privacidade, a lista e o detalhe mascaram valores, descrições, contas e o arquivo", async () => {
    await montar("lancamentos", true);
    expect(texto(por(".lanc-total-valor"))).toContain("R$ •••");
    expect(por(".lanc-descricao")?.dataset.mascarado).toBe("true");
    await clicar(linha("Farmácia"));
    const painel = detalhe()!;
    // O valor, a descrição e a conta só se leem, mascarados; nada disso fica num campo.
    expect(por(".lanc-valor-entrada", painel)).toBeNull();
    expect(texto(por(".lanc-valor-grande", painel))).toContain("R$ •••");
    expect(todos("input", painel).map((i) => i.value)).not.toContain("Farmácia Centro");
    expect(semMascarado(painel)).not.toMatch(
      /Farmácia Centro|FARMACIA CENTRO 1234|Cartão Nubank|nubank-novembro/,
    );
    expect(por(".tarefas-detalhe-rotulo [data-mascarado]", painel)).not.toBeNull();
    expect(por(".lanc-no-extrato [data-mascarado]", painel)).not.toBeNull();
    expect(por(".lanc-detalhe-origem [data-mascarado]", painel)).not.toBeNull();
    // A regra proposta e o aviso de apagar também não mostram a descrição.
    await escolher(campo("Categoria", painel), "saude");
    expect(por(".lanc-proposta [data-mascarado]")).not.toBeNull();
    expect(semMascarado(por(".lanc-proposta"))).not.toContain("FARMACIA CENTRO");
    await clicar(botao("Apagar lançamento")!);
    expect(por(".dia-desfazer [data-mascarado]")).not.toBeNull();
    expect(semMascarado(por(".dia-desfazer"))).not.toContain("Farmácia");
    // A transferência mascara as duas contas.
    await clicar(linha("Poupança"));
    expect(todos(".lanc-lado-conta[data-mascarado]", detalhe()!)).toHaveLength(2);
    expect(semMascarado(detalhe())).not.toContain("Reserva do mês");
    expect(auditar(recipiente)).toEqual([]);
  });

  it("com o modo privacidade, a lista aberta do filtro de conta não mostra o nome de nenhuma conta", async () => {
    await montar();
    await escolher(campo("Conta", por(".lanc-filtros")!), "cartao");
    await act(async () =>
      raiz!.render(
        <PrivacidadeContexto.Provider value={true}>
          <Financas secao="lancamentos" ir={ir} />
        </PrivacidadeContexto.Provider>,
      ),
    );
    const conta = () => campo<HTMLSelectElement>("Conta", por(".lanc-filtros")!);
    // A conta já escolhida fica, mascarada, para dar para voltar a todas.
    expect(conta().value).toBe("cartao");
    expect(todos("option", conta()).map((o) => o.textContent)).toEqual(["Todas as contas", "•••••"]);
    await escolher(conta(), "");
    expect(todos("option", conta()).map((o) => o.textContent)).toEqual(["Todas as contas"]);
    expect(texto(por(".lanc-filtros"))).not.toMatch(/Nubank|Poupança/);
  });
});

describe("Lançamentos · detalhe", () => {
  it("mostra o importado com a descrição do extrato, a origem, a fatura e a categoria para escolher", async () => {
    await montar();
    await clicar(linha("Farmácia"));
    const painel = detalhe()!;
    expect(texto(por(".tarefas-detalhe-rotulo", painel))).toBe("Cartão Nubank · gasto");
    expect(campo<HTMLInputElement>("Valor", painel).value).toBe("−41,80");
    expect(texto(por(".lanc-valor-campo", painel))).toBe("R$");
    expect(texto(painel)).toContain("No extrato: FARMACIA CENTRO 1234");
    expect(texto(por(".lanc-detalhe-origem", painel))).toBe("Importado de nubank-novembro.ofx em 21/11.");
    expect(texto(painel)).toContain("Fatura fecha 3 dez, vence 10 dez");
    expect(campo<HTMLSelectElement>("Categoria", painel).value).toBe("");
    // A nota do apagar vem embaixo, em frase, como no quadro.
    expect(texto(por(".lanc-rodape-detalhe-nota", painel))).toBe(
      "Vai para a Lixeira e não volta no próximo extrato.",
    );
    expect(auditar(recipiente)).toEqual([]);
  });

  it("a categoria atual aparece mesmo de outro tipo, e o importado sem par oferece a de transferência", async () => {
    // Um estorno (entrada) importado, já numa categoria de gasto.
    const estorno = { ...FARMACIA, valorCentavos: 4180, categoriaId: "saude" };
    falso.servidor["financas.obterLancamento"] = () => ({ ...detalheDe("farmacia"), lancamento: estorno });
    await montar();
    await clicar(linha("Farmácia"));
    const categoria = campo<HTMLSelectElement>("Categoria", detalhe()!);
    expect(categoria.value).toBe("saude");
    const opcoes = todos("option", categoria).map((o) => o.textContent);
    expect(opcoes).toContain("Saúde");
    expect(opcoes).toContain("Salário");
    expect(opcoes).toContain("Transferência");
  });

  it("o lançado à mão não oferece a categoria de transferência", async () => {
    await montar();
    await clicar(linha("Padaria"));
    const opcoes = todos("option", campo("Categoria", detalhe()!)).map((o) => o.textContent);
    expect(opcoes).not.toContain("Transferência");
    expect(opcoes).toContain("Casa › Mercado");
  });

  it("a compra parcelada diz quantas parcelas estão em fatura paga e com que compra foi conciliada", async () => {
    await montar();
    await clicar(linha("Notebook"));
    const painel = detalhe()!;
    const parcelas = por(".lanc-parcelas", painel)!;
    expect(texto(parcelas)).toBe(
      "Parcela 3 de 10 compra de R$ 2.899,00 em 12/11 2 pagas · esta na fatura de dezembro faltam 7: R$ 2.029,30",
    );
    expect(todos(".lanc-parcelas-segmento", parcelas).map((s) => s.dataset.estado)).toEqual([
      "antes",
      "antes",
      "esta",
      ...Array<string>(7).fill("depois"),
    ]);
    expect(texto(por(".lanc-detalhe-origem", painel))).toBe(
      "Importado de nubank-novembro.ofx em 21/11 e conciliado com a compra que você lançou em 21/11.",
    );
    // A parcela fica na conta da compra.
    expect(campo<HTMLSelectElement>("Conta", painel).disabled).toBe(true);
  });

  it("trocar a categoria de um importado oferece a regra; criar a regra manda a proposta como veio", async () => {
    await montar();
    await clicar(linha("Farmácia"));
    await escolher(campo("Categoria", detalhe()!), "saude");
    expect(pedidosDe("financas.definirLancamento")).toEqual([{ id: "farmacia", categoriaId: "saude" }]);
    const proposta = por(".lanc-proposta")!;
    expect(texto(proposta)).toContain("Daqui em diante, FARMACIA CENTRO é sempre Saúde?");
    await clicar(botao("Criar a regra", proposta)!);
    expect(pedidosDe("financas.criarRegra")).toEqual([
      { padrao: "FARMACIA CENTRO", tipoPadrao: "contem", categoriaId: "saude" },
    ]);
    expect(por(".lanc-proposta")).toBeNull();
    expect(texto(detalhe())).toContain("Regra criada: o que tiver “ FARMACIA CENTRO ” vai para Saúde.");
  });

  it("“Agora não” guarda a categoria e deixa a regra para depois", async () => {
    await montar();
    await clicar(linha("Farmácia"));
    await escolher(campo("Categoria", detalhe()!), "saude");
    await clicar(botao("Agora não")!);
    expect(por(".lanc-proposta")).toBeNull();
    expect(pedidosDe("financas.criarRegra")).toEqual([]);
  });

  it("o valor grava ao sair, no sentido do lançamento; o ilegível e o recusado voltam ao que era", async () => {
    await montar();
    await clicar(linha("Padaria"));
    const valor = campo<HTMLInputElement>("Valor", detalhe()!);
    valor.focus();
    await escrever(valor, "20,50");
    await act(async () => valor.blur());
    expect(pedidosDe("financas.definirLancamento")).toEqual([{ id: "padaria", valorCentavos: -2050 }]);
    expect(valor.value).toBe("−20,50");
    valor.focus();
    await escrever(valor, "abc");
    await act(async () => valor.blur());
    expect(pedidosDe("financas.definirLancamento")).toHaveLength(1);
    expect(valor.value).toBe("−20,50");
    // O serviço recusa: o campo volta ao valor gravado e a recusa aparece.
    falso.servidor["financas.definirLancamento"] = () => {
      throw new Error("recusado");
    };
    valor.focus();
    await escrever(valor, "99");
    await act(async () => valor.blur());
    expect(valor.value).toBe("−20,50");
    expect(por('[role="alert"]', detalhe()!)).not.toBeNull();
  });

  it("a transferência mostra os dois lados; o outro lado abre com o foco nele, e o Esc ainda fecha", async () => {
    await montar();
    await clicar(linha("Poupança"));
    let painel = detalhe()!;
    expect(painel.getAttribute("aria-label")).toBe("Detalhe da transferência");
    expect(todos(".lanc-lado", painel).map((l) => texto(l))).toEqual([
      "Sai de Nubank − R$ 500,00",
      "Entra em Poupança + R$ 500,00 Abrir o outro lado",
    ]);
    expect(campo<HTMLInputElement>("Valor", painel).value).toBe("500,00");
    await clicar(botao("Abrir o outro lado")!);
    painel = detalhe()!;
    expect(pedidosDe("financas.obterLancamento").at(-1)).toEqual({ id: "t-entra" });
    // Agora o lado aberto é o da entrada: o botão vai para o lado da saída.
    expect(todos(".lanc-lado", painel).map((l) => texto(l))).toEqual([
      "Sai de Nubank − R$ 500,00 Abrir o outro lado",
      "Entra em Poupança + R$ 500,00",
    ]);
    expect(painel.contains(document.activeElement)).toBe(true);
    await tecla(document.activeElement as HTMLElement, "Escape");
    expect(detalhe()).toBeNull();
    expect(document.activeElement).toBe(linha("Poupança"));
  });

  it("apagar manda à Lixeira, fecha o detalhe e oferece desfazer por 10 s", async () => {
    await montar();
    await clicar(linha("Padaria"));
    await clicar(botao("Apagar lançamento")!);
    expect(pedidosDe("financas.apagarLancamento")).toEqual([{ id: "padaria" }]);
    expect(detalhe()).toBeNull();
    expect(texto(por(".dia-desfazer"))).toBe("Padaria Central foi para a Lixeira. Desfazer");
    await clicar(botao("Desfazer")!);
    expect(pedidosDe("financas.restaurarLancamento")).toEqual([{ id: "padaria" }]);
    expect(por(".dia-desfazer")).toBeNull();

    await clicar(linha("Mercado Bom"));
    await clicar(botao("Apagar lançamento")!);
    expect(por(".dia-desfazer")).not.toBeNull();
    await esperar(DESFAZER_APAGAR_MS);
    expect(por(".dia-desfazer")).toBeNull();
  });

  it("o lançamento apagado em outro lugar fecha o detalhe", async () => {
    await montar();
    await clicar(linha("Padaria"));
    await act(async () => {
      falso.ouvintes
        .get("financas.mudou")
        ?.forEach((fn) => fn({ partes: ["lancamentos"], lancamentos: [], apagados: ["padaria"] }));
    });
    expect(detalhe()).toBeNull();
  });
});

describe("Lançamentos · novo", () => {
  it("o gasto parcelado mostra cada parcela com a fatura e o orçamento, e lança as N parcelas", async () => {
    await montar();
    await clicar(botao("Novo lançamento")!);
    const painel = detalhe()!;
    expect(painel.getAttribute("aria-label")).toBe("Novo lançamento");
    await escrever(campo("Valor", painel), "1.000,00");
    await escrever(campo("Descrição", painel), "Cadeira de escritório");
    await escolher(campo("Conta", painel), "cartao");
    await escolher(campo("Categoria", painel), "casa");
    await clicar(por('[role="switch"]', painel)!);
    await escrever(campo("em", painel), "3");
    await esperar(ESPERA_PREVIA_MS);
    expect(pedidosDe("financas.previaParcelas").at(-1)).toEqual({
      contaId: "cartao",
      data: "2026-11-21",
      valorCentavos: -100_000,
      parcelas: 3,
    });
    expect(todos(".lanc-previa-linha", painel).map((l) => texto(l))).toEqual([
      "1ª parcela · fatura de dezembro R$ 333,34",
      "2ª parcela · fatura de janeiro R$ 333,33",
      "3ª parcela · fatura de fevereiro R$ 333,33",
    ]);
    await esperar(ESPERA_PREVIA_MS);
    expect(pedidosDe("financas.previaOrcamento").at(-1)).toEqual({
      categoriaId: "casa",
      mes: "2026-11",
      gastoCentavos: 33_334,
    });
    expect(texto(por(".lanc-orcamento", painel))).toBe(
      "Casa: R$ 120 de R$ 500 em novembro; com a 1ª parcela, R$ 453,34.",
    );
    expect(auditar(recipiente)).toEqual([]);
    await clicar(botao("Lançar 3 parcelas")!);
    expect(pedidosDe("financas.lancar")).toEqual([
      {
        contaId: "cartao",
        data: "2026-11-21",
        descricao: "Cadeira de escritório",
        valorCentavos: -100_000,
        categoriaId: "casa",
        parcelas: 3,
      },
    ]);
    // O lançado abre no detalhe, com o foco nele; o Esc fecha e devolve o foco ao "Novo lançamento".
    const aberto = detalhe()!;
    expect(aberto.getAttribute("aria-label")).toBe("Detalhe do lançamento");
    expect(campo<HTMLInputElement>("Descrição", aberto).value).toBe("Cadeira de escritório");
    expect(aberto.contains(document.activeElement)).toBe(true);
    await tecla(document.activeElement as HTMLElement, "Escape");
    expect(detalhe()).toBeNull();
    expect(document.activeElement).toBe(botao("Novo lançamento"));
  });

  it("numa conta em outra moeda, o valor vem no símbolo dela e o orçamento em real não entra", async () => {
    const contas = [...CONTAS, conta("wise", "Wise", { moeda: "USD" })];
    falso.servidor["financas.contas"] = contas;
    await montar();
    await clicar(botao("Novo lançamento")!);
    const painel = detalhe()!;
    await escolher(campo("Conta", painel), "wise");
    expect(texto(por(".lanc-valor-campo", painel))).toBe("US$");
    await escrever(campo("Valor", painel), "100");
    await escolher(campo("Categoria", painel), "casa");
    await esperar(ESPERA_PREVIA_MS);
    expect(pedidosDe("financas.previaOrcamento")).toEqual([]);
    expect(por(".lanc-orcamento", painel)).toBeNull();
  });

  it("com o modo privacidade, a conta, a de saída e a de entrada só se leem, mascaradas", async () => {
    await montar("lancamentos", true);
    await clicar(botao("Novo lançamento")!);
    const painel = detalhe()!;
    const contas = /Nubank|Poupança/;
    // Nenhuma lista com os nomes das contas, nem o nome da escolhida à vista.
    expect(
      todos("option", painel)
        .map((o) => o.textContent)
        .join(" "),
    ).not.toMatch(contas);
    expect(todos("label", painel).map((l) => l.textContent)).not.toContain("Conta");
    expect(semMascarado(painel)).not.toMatch(contas);
    expect(todos(".lanc-detalhe-fixo [data-mascarado]", painel)).toHaveLength(1);
    await clicar(todos('[role="radio"]', painel).find((r) => r.textContent === "Transferência")!);
    expect(
      todos("option", painel)
        .map((o) => o.textContent)
        .join(" "),
    ).not.toMatch(contas);
    expect(todos("label", painel).map((l) => l.textContent)).not.toContain("Sai de");
    expect(todos("label", painel).map((l) => l.textContent)).not.toContain("Entra em");
    expect(semMascarado(painel)).not.toMatch(contas);
    expect(todos(".lanc-detalhe-fixo [data-mascarado]", painel)).toHaveLength(2);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("a transferência sai e entra em contas comuns; sem valor ou sem data, a tela diz o que falta", async () => {
    falso.servidor["financas.transferir"] = () => [SAI, ENTRA];
    await montar();
    await clicar(botao("Novo lançamento")!);
    const painel = detalhe()!;
    await clicar(todos('[role="radio"]', painel).find((r) => r.textContent === "Transferência")!);
    expect(todos("option", campo("Sai de", painel)).map((o) => o.textContent)).toEqual([
      "Nubank",
      "Poupança",
    ]);
    expect(campo<HTMLSelectElement>("Entra em", painel).value).toBe("poupanca");
    await clicar(botao("Transferir")!);
    expect(texto(por('[role="alert"]', painel))).toBe("Escreva o valor, como 45,90.");
    await escrever(campo("Valor", painel), "500");
    await escrever(campo("Data", painel), "");
    await clicar(botao("Transferir")!);
    expect(texto(por('[role="alert"]', painel))).toBe("Escolha a data.");
    await escrever(campo("Data", painel), "2026-11-21");
    // Enter no campo lança, como no resto do Moductus.
    await act(async () => {
      por("form", painel)!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(pedidosDe("financas.transferir")).toEqual([
      { deContaId: "nubank", paraContaId: "poupanca", data: "2026-11-21", valorCentavos: 50_000 },
    ]);
  });

  it("a receita vai com sinal positivo e sem parcelas; Cancelar fecha sem lançar", async () => {
    await montar();
    await clicar(botao("Novo lançamento")!);
    let painel = detalhe()!;
    await clicar(botao("Cancelar", painel)!);
    expect(detalhe()).toBeNull();
    await clicar(botao("Novo lançamento")!);
    painel = detalhe()!;
    await clicar(todos('[role="radio"]', painel).find((r) => r.textContent === "Receita")!);
    expect(por('[role="switch"]', painel)).toBeNull();
    expect(todos("option", campo("Categoria", painel)).map((o) => o.textContent)).toEqual([
      "Pela regra, se houver",
      "Salário",
    ]);
    await escrever(campo("Valor", painel), "6.200");
    await escrever(campo("Descrição", painel), "Salário");
    await clicar(botao("Lançar", painel)!);
    expect(pedidosDe("financas.lancar")).toEqual([
      { contaId: "nubank", data: "2026-11-21", descricao: "Salário", valorCentavos: 620_000 },
    ]);
  });
});
