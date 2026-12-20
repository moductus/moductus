// @vitest-environment happy-dom
import type { Categoria, Lancamento, OrcamentoMes, RegraCategoria } from "@moductus/contrato";
import { RecusaDoServico } from "@moductus/contrato/cliente";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacidadeContexto } from "../../componentes/privacidade.ts";
import { auditar } from "../../teste/acessibilidade.ts";
import { Financas } from "./Financas.tsx";
import { DESFAZER_APAGAR_MS, opcoesDeCategoria } from "./lancamentos.ts";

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

const categoria = (id: string, nome: string, extra: Partial<Categoria> = {}): Categoria => ({
  id,
  nome,
  categoriaPaiId: null,
  tipo: "gasto",
  cor: null,
  arquivada: false,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: "2026-11-21T14:59:00.000Z",
  ...extra,
});

/** Na ordem do serviço: por tipo, cada mãe seguida das filhas. */
const CATEGORIAS = [
  categoria("academia", "Academia", { arquivada: true, cor: "vermelho" }),
  categoria("casa", "Casa", { cor: "areia" }),
  categoria("contas", "Contas", { categoriaPaiId: "casa" }),
  categoria("mercado", "Mercado", { categoriaPaiId: "casa" }),
  categoria("restaurantes", "Restaurantes", { cor: "terra" }),
  categoria("transporte", "Transporte", { cor: "azul" }),
  categoria("salario", "Salário", { tipo: "receita", cor: "musgo" }),
  categoria("transferencia", "Entre contas", { tipo: "transferencia", cor: "cinza" }),
];

const regra = (id: string, extra: Partial<RegraCategoria>): RegraCategoria => ({
  id,
  padrao: id.toUpperCase(),
  tipoPadrao: "contem",
  categoriaId: "mercado",
  vezesAplicada: 0,
  criadaPor: "usuario",
  ...ORIGEM,
  criadoEm: "2026-10-02T13:00:00.000Z",
  atualizadoEm: "2026-11-21T14:59:00.000Z",
  ...extra,
});

const DA_TULA = { criadaPor: "agente" as const, origem: "agente" as const, agenteId: "tula" };
const REGRAS = [
  regra("ifood", {
    categoriaId: "restaurantes",
    vezesAplicada: 23,
    ...DA_TULA,
    criadoEm: "2026-10-08T13:00:00.000Z",
  }),
  regra("mercado-bp", { padrao: "MERCADO BOM PRECO", vezesAplicada: 14 }),
  regra("aluguel", {
    padrao: "^PIX.*ALUGUEL",
    tipoPadrao: "regex",
    categoriaId: "contas",
    vezesAplicada: 1,
    criadoEm: "2026-10-05T13:00:00.000Z",
  }),
  regra("padaria", { ...DA_TULA, criadoEm: "2026-11-20T13:00:00.000Z" }),
];

const lanc = (id: string, categoriaId: string | null, extra: Partial<Lancamento> = {}): Lancamento => ({
  id,
  contaId: "nubank",
  data: "2026-11-12",
  descricao: id,
  descricaoOriginal: null,
  valorCentavos: -1000,
  moeda: "BRL",
  categoriaId,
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
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const DO_MES = [
  lanc("m1", "mercado"),
  lanc("m2", "mercado"),
  lanc("m3", "mercado"),
  lanc("c1", "contas"),
  lanc("r1", "restaurantes"),
  lanc("r2", "restaurantes"),
  lanc("s1", "salario", { valorCentavos: 500_000 }),
  lanc("t1", "transferencia", { transferenciaId: "t" }),
  lanc("t2", "transferencia", { transferenciaId: "t", valorCentavos: 1000 }),
  lanc("sem", null),
];

const DO_IFOOD = [
  lanc("i1", "restaurantes", {
    descricao: "iFood",
    descricaoOriginal: "IFOOD *RESTAURANTE SABOR",
    valorCentavos: -4290,
  }),
  lanc("i2", "restaurantes", {
    descricao: "iFood",
    descricaoOriginal: "IFOOD *PIZZARIA DO BAIRRO",
    valorCentavos: -5800,
  }),
];

const NOVEMBRO: OrcamentoMes = {
  mes: "2026-11",
  linhas: [
    {
      orcamentoId: "o-mercado",
      categoriaId: "mercado",
      doMes: false,
      limiteCentavos: 60_000,
      alertaPercentual: 80,
      gastoCentavos: 30_000,
      percentual: 50,
      sobraCentavos: 30_000,
      situacao: "ok",
      semana: null,
    },
  ],
  limiteCentavos: 60_000,
  gastoCentavos: 30_000,
  semana: null,
};

function responder() {
  falso.servidor = {
    "config.obter": { config: { dia: { fuso: "America/Sao_Paulo" } }, portable: false, falhasAtalhos: {} },
    "financas.categorias": CATEGORIAS,
    "financas.regras": REGRAS,
    "financas.orcamento": NOVEMBRO,
    "financas.lancamentos": (p: { texto?: string }) => ({
      itens: p.texto ? DO_IFOOD : DO_MES,
      proximo: null,
    }),
    "financas.criarCategoria": (nova: Partial<Categoria>) => categoria("nova", nova.nome ?? "", nova),
    "financas.definirCategoria": (m: { id: string } & Partial<Categoria>) => ({
      ...CATEGORIAS.find((c) => c.id === m.id)!,
      ...m,
    }),
    "financas.criarRegra": (nova: Partial<RegraCategoria>) => regra("nova", nova),
    "financas.definirRegra": (m: { id: string } & Partial<RegraCategoria>) => ({
      ...REGRAS.find((r) => r.id === m.id)!,
      ...m,
    }),
    "financas.apagarRegra": ({ id }: { id: string }) => ({ ids: [id] }),
    "financas.restaurarRegra": ({ id }: { id: string }) => REGRAS.find((r) => r.id === id),
    "financas.propostasRegra": [],
    "financas.recusarPropostaRegra": () => [],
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
        <Financas secao="categorias" ir={ir} />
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
const botao = (inicio: string, dentro: ParentNode = recipiente) =>
  todos("button", dentro).find((b) => texto(b)?.startsWith(inicio));
const pedidosDe = (metodo: string) => falso.pedidos.filter((p) => p.metodo === metodo).map((p) => p.dados);
const detalhe = () => por("aside.tarefas-detalhe");
const linhaDaCategoria = (nome: string) =>
  todos(".cat-linha").find((l) => por(".cat-linha-nome", l)?.textContent === nome) as HTMLElement;
const linhasDasRegras = () => todos(".cat-regra").map((r) => texto(r));

/** O texto que se vê (sem o que é só do leitor de tela), com espaço entre os elementos. */
function texto(el: Element | null | undefined): string | undefined {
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

function campo<T extends HTMLElement>(rotulo: string, dentro: ParentNode): T {
  const label = todos("label", dentro).find((l) => l.textContent === rotulo) as HTMLLabelElement;
  return document.getElementById(label.htmlFor) as T;
}

const clicar = (el: HTMLElement) => act(async () => el.click());
/** O serviço avisa que mudou: a área relê depois de um tique. */
const avisarMudanca = async (partes: string[]) => {
  await act(async () => {
    falso.ouvintes.get("financas.mudou")?.forEach((fn) => fn({ partes }));
  });
  await esperar(0);
};
const esperar = (ms: number) =>
  act(async () => {
    vi.advanceTimersByTime(ms);
  });

async function escrever(el: HTMLInputElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function sair(el: HTMLInputElement) {
  await act(async () => {
    el.focus();
    el.blur();
  });
}

async function escolher(el: HTMLSelectElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, valor);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("Categorias e regras · as listas", () => {
  it("mostra as categorias por tipo, com a cor e os lançamentos do mês, e as regras com quem criou e quantas vezes valeram", async () => {
    await montar();
    expect(por(".pagina-titulo")?.textContent).toBe("Categorias e regras");
    expect(todos(".cat-grupo-cabeca").map((g) => texto(g))).toEqual([
      "Gasto 5 categorias",
      "Receita 1 categoria",
      "Transferência fora de gasto e receita",
    ]);
    expect(todos(".cat-linha").map((l) => texto(l))).toEqual([
      "Casa 4",
      "Contas 1",
      "Mercado 3",
      "Restaurantes 2",
      "Transporte 0",
      "Salário 1",
      "Entre contas 2",
    ]);
    expect(linhaDaCategoria("Mercado").hasAttribute("data-filha")).toBe(true);
    expect(por(".cat-cor", linhaDaCategoria("Casa"))?.style.background).toBe("var(--categoria-areia)");
    expect(por(".cat-cor", linhaDaCategoria("Mercado"))?.hasAttribute("data-sem-cor")).toBe(true);

    // A arquivada fica à parte, até pedir para ver.
    expect(texto(por(".cat-arquivadas"))).toBe("1 arquivada: Academia Ver arquivadas");
    await clicar(botao("Ver arquivadas")!);
    expect(texto(linhaDaCategoria("Academia"))).toBe("Academia arquivada 0");
    await clicar(botao("Esconder arquivadas")!);
    expect(linhaDaCategoria("Academia")).toBeUndefined();

    expect(texto(por(".cat-coluna:last-child .cat-coluna-cabeca"))).toBe(
      "Regras aprendidas 4 regras · 38 lançamentos categorizados por elas",
    );
    expect(linhasDasRegras()).toEqual([
      "contém IFOOD → Restaurantes Tula criou em 8 out valeu 23 vezes",
      "contém MERCADO BOM PRECO → Casa › Mercado você criou em 2 out valeu 14 vezes",
      "regex ^PIX.*ALUGUEL → Casa › Contas você criou em 5 out valeu 1 vez",
      "contém PADARIA → Casa › Mercado Tula criou ontem ainda não valeu",
    ]);
    expect(todos(".cat-regra .botao").map((b) => b.getAttribute("aria-label"))).toContain(
      "Apagar a regra IFOOD",
    );
    expect(auditar(recipiente)).toEqual([]);
  });
});

describe("Categorias e regras · categoria", () => {
  it("cria com nome, tipo, mãe e cor, e abre a criada", async () => {
    await montar();
    await clicar(botao("Nova categoria")!);
    const painel = detalhe()!;
    expect(document.activeElement).toBe(campo("Nome da categoria", painel));
    await clicar(botao("Criar categoria", painel)!);
    expect(texto(por('[role="alert"]', painel))).toBe("Escreva o nome da categoria.");
    await escrever(campo("Nome da categoria", painel), " Padaria ");
    expect([...campo<HTMLSelectElement>("Dentro de", painel).options].map((o) => o.text)).toEqual([
      "Nenhuma: é principal",
      "Casa",
      "Restaurantes",
      "Transporte",
    ]);
    await escolher(campo("Dentro de", painel), "casa");
    await clicar(por('[aria-label="Azul"]', painel)!);
    expect(por('[aria-label="Azul"]', painel)?.getAttribute("aria-checked")).toBe("true");
    await clicar(botao("Criar categoria", painel)!);
    expect(pedidosDe("financas.criarCategoria")).toEqual([
      { nome: "Padaria", tipo: "gasto", categoriaPaiId: "casa", cor: "azul" },
    ]);
    // Antes de a criada chegar na lista, o "Nova" espera; quando chega, abre a criada.
    expect(detalhe()?.getAttribute("aria-label")).toBe("Nova categoria");
    expect((botao("Criar categoria", detalhe()!) as HTMLButtonElement).disabled).toBe(true);
    falso.servidor["financas.categorias"] = [
      ...CATEGORIAS,
      categoria("nova", "Padaria", { categoriaPaiId: "casa", cor: "azul" }),
    ];
    await avisarMudanca(["categorias"]);
    expect(detalhe()?.getAttribute("aria-label")).toBe("Editar a categoria");
    expect(campo<HTMLInputElement>("Nome da categoria", detalhe()!).value).toBe("Padaria");
  });

  it("edita o nome ao sair, a cor e a mãe; quem tem filhas não entra em outra; o tipo não muda", async () => {
    await montar();
    await clicar(linhaDaCategoria("Mercado"));
    const painel = detalhe()!;
    expect(painel.getAttribute("aria-label")).toBe("Editar a categoria");
    expect(texto(por(".tarefas-detalhe-rotulo", painel))).toBe("Categoria · gasto");
    expect(texto(por(".cat-detalhe-cabeca .lanc-rot", painel))).toBe(
      "Casa › Mercado · 3 lançamentos em novembro · limite de R$ 600 por mês",
    );
    expect(texto(por(".cat-regras-daqui", painel))).toBe(
      "2 regras mandam para cá MERCADO BOM PRECO e PADARIA Ver regras",
    );
    const nome = campo<HTMLInputElement>("Nome da categoria", painel);
    expect(document.activeElement).toBe(nome);
    await escrever(nome, "Supermercado");
    await sair(nome);
    await clicar(por('[aria-label="Verde"]', painel)!);
    await escolher(campo("Dentro de", painel), "");
    expect(pedidosDe("financas.definirCategoria")).toEqual([
      { id: "mercado", nome: "Supermercado" },
      { id: "mercado", cor: "verde" },
      { id: "mercado", categoriaPaiId: null },
    ]);
    // O tipo aparece, mas só o atual se escolhe.
    expect(
      todos('[role="radiogroup"][aria-label="Tipo"] [role="radio"]', painel).map((r) => [
        r.textContent,
        (r as HTMLButtonElement).disabled,
      ]),
    ).toEqual([
      ["Gasto", false],
      ["Receita", true],
      ["Transferência", true],
    ]);
    await clicar(botao("R$ 600 por mês", painel)!);
    expect(ir).toHaveBeenCalledWith({ area: "financas", secao: "orcamento" });

    await clicar(linhaDaCategoria("Casa"));
    expect(campo<HTMLSelectElement>("Dentro de", detalhe()!).disabled).toBe(true);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("arquivar sai das listas e a arquivada continua aparecendo no lançamento que a tem", async () => {
    await montar();
    await clicar(linhaDaCategoria("Transporte"));
    const painel = detalhe()!;
    expect(texto(por(".lanc-rodape-detalhe-nota", painel))).toBe(
      "Sai das listas de escolha, do orçamento e das sugestões da Tula. O histórico fica com ela.",
    );
    expect(texto(por(".tarefas-detalhe-salvo", painel))).toBe("salvo há 1 min");
    await clicar(botao("Arquivar categoria", painel)!);
    expect(pedidosDe("financas.definirCategoria")).toEqual([{ id: "transporte", arquivada: true }]);

    // A arquivada sai da escolha nova, mas o lançamento que já a tem continua com ela na lista.
    const arquivada = CATEGORIAS.map((c) => (c.id === "transporte" ? { ...c, arquivada: true } : c));
    expect(opcoesDeCategoria(arquivada, "gasto").some((o) => o.valor === "transporte")).toBe(false);
    expect(opcoesDeCategoria(arquivada, "gasto", "transporte").some((o) => o.valor === "transporte")).toBe(
      true,
    );
  });

  it("a transferência semeada não se arquiva nem entra em outra", async () => {
    await montar();
    await clicar(linhaDaCategoria("Entre contas"));
    const painel = detalhe()!;
    expect(botao("Arquivar categoria", painel)).toBeUndefined();
    expect(campo<HTMLSelectElement>("Dentro de", painel).disabled).toBe(true);
    expect(botao("Sem limite", painel)).toBeUndefined();
  });
});

describe("Categorias e regras · regras", () => {
  it("edita a regra pelo detalhe: como compara, o padrão e a categoria, com onde ela vale e quem criou", async () => {
    await montar();
    await clicar(por('[aria-label="Editar a regra IFOOD"]')!);
    const painel = detalhe()!;
    expect(texto(por(".tarefas-detalhe-rotulo", painel))).toBe("Regra · criada pela Tula");
    expect(texto(por(".cat-onde", painel))).toBe(
      "Valeu 23 vezes IFOOD *RESTAURANTE SABOR R$ 42,90 IFOOD *PIZZARIA DO BAIRRO R$ 58,00",
    );
    expect(pedidosDe("financas.lancamentos")).toContainEqual({
      texto: "IFOOD",
      categoriaId: "restaurantes",
      limite: 20,
    });
    expect(texto(por(".lanc-detalhe-origem", painel))).toBe("A Tula criou em qui 8 out.");
    await escolher(campo("Como compara", painel), "comeca_com");
    const padrao = campo<HTMLInputElement>("Padrão", painel);
    await escrever(padrao, "IFOOD *");
    await sair(padrao);
    await escolher(campo("o lançamento vai para", painel), "transporte");
    expect(pedidosDe("financas.definirRegra")).toEqual([
      { id: "ifood", tipoPadrao: "comeca_com" },
      { id: "ifood", padrao: "IFOOD *" },
      { id: "ifood", categoriaId: "transporte" },
    ]);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("a recusa do serviço (regex que não vale) aparece no detalhe", async () => {
    falso.servidor["financas.definirRegra"] = () => {
      throw new RecusaDoServico("a expressão não é válida");
    };
    await montar();
    await clicar(por('[aria-label="Editar a regra ^PIX.*ALUGUEL"]')!);
    const padrao = campo<HTMLInputElement>("Padrão", detalhe()!);
    await escrever(padrao, "^PIX (");
    await sair(padrao);
    expect(texto(por('[role="alert"]', detalhe()!))).toBe("A expressão não é válida");
    // A regex não tem busca no canal: sem exemplos, só as vezes.
    expect(texto(por(".cat-onde", detalhe()!))).toBe("Valeu 1 vez");
  });

  it("apagar vai à Lixeira na hora; o Desfazer restaura pelo canal e o foco volta à regra", async () => {
    await montar();
    await clicar(por('[aria-label="Apagar a regra IFOOD"]')!);
    expect(pedidosDe("financas.apagarRegra")).toEqual([{ id: "ifood" }]);
    expect(linhasDasRegras()).toHaveLength(3);
    expect(texto(por(".dia-desfazer"))).toBe(
      "A regra IFOOD saiu. Os lançamentos continuam onde estão. Desfazer",
    );
    await esperar(0);
    expect(document.activeElement).toBe(botao("Desfazer"));
    await clicar(botao("Desfazer")!);
    expect(pedidosDe("financas.restaurarRegra")).toEqual([{ id: "ifood" }]);
    expect(linhasDasRegras()).toHaveLength(4);
    expect(por(".dia-desfazer")).toBeNull();
    expect(document.activeElement).toBe(por('[aria-label="Editar a regra IFOOD"]'));

    // Pelo detalhe: fecha, a regra vai na hora e o Desfazer some no fim do prazo.
    await clicar(por('[aria-label="Editar a regra PADARIA"]')!);
    await clicar(botao("Apagar regra", detalhe()!)!);
    expect(detalhe()).toBeNull();
    expect(pedidosDe("financas.apagarRegra")).toEqual([{ id: "ifood" }, { id: "padaria" }]);
    expect(linhasDasRegras()).toHaveLength(3);
    await esperar(0);
    expect(document.activeElement).toBe(botao("Desfazer"));
    await esperar(DESFAZER_APAGAR_MS);
    expect(por(".dia-desfazer")).toBeNull();
    expect(pedidosDe("financas.restaurarRegra")).toHaveLength(1);
    expect(linhasDasRegras()).toHaveLength(3);
  });

  it("no fim do aviso, a regra apagada continua fora até a releitura, e depois volta se for restaurada", async () => {
    await montar();
    await clicar(por('[aria-label="Apagar a regra IFOOD"]')!);
    await esperar(DESFAZER_APAGAR_MS);
    expect(por(".dia-desfazer")).toBeNull();
    // A leitura ainda é a de antes: a regra não reaparece só porque o aviso acabou.
    expect(linhasDasRegras()).toHaveLength(3);
    falso.servidor["financas.regras"] = REGRAS.filter((r) => r.id !== "ifood");
    await avisarMudanca(["regras"]);
    expect(linhasDasRegras()).toHaveLength(3);
    falso.servidor["financas.regras"] = REGRAS;
    await avisarMudanca(["regras"]);
    expect(linhasDasRegras()).toHaveLength(4);
  });

  it("a regra apagada que volta por outro caminho (a Lixeira) aparece de novo na releitura", async () => {
    await montar();
    await clicar(por('[aria-label="Apagar a regra IFOOD"]')!);
    // A releitura ainda com a regra (antes de o serviço apagar) não a traz de volta.
    await avisarMudanca(["lancamentos"]);
    expect(linhasDasRegras()).toHaveLength(3);
    falso.servidor["financas.regras"] = REGRAS.filter((r) => r.id !== "ifood");
    await avisarMudanca(["regras"]);
    expect(linhasDasRegras()).toHaveLength(3);
    falso.servidor["financas.regras"] = REGRAS;
    await avisarMudanca(["regras"]);
    expect(linhasDasRegras()).toHaveLength(4);
    expect(por('[aria-label="Apagar a regra IFOOD"]')).not.toBeNull();
  });

  it("o Desfazer que o serviço recusa avisa e deixa tentar de novo", async () => {
    falso.servidor["financas.restaurarRegra"] = () => {
      throw new RecusaDoServico("a categoria da regra está na Lixeira");
    };
    await montar();
    await clicar(por('[aria-label="Apagar a regra IFOOD"]')!);
    await clicar(botao("Desfazer")!);
    expect(texto(por(".dia-desfazer"))).toBe("Não consegui desfazer agora. Desfazer");
    expect(linhasDasRegras()).toHaveLength(3);
    responder();
    await clicar(botao("Desfazer")!);
    expect(pedidosDe("financas.restaurarRegra")).toEqual([{ id: "ifood" }, { id: "ifood" }]);
    expect(linhasDasRegras()).toHaveLength(4);
  });

  it("apagar pela lista a regra aberta fecha o detalhe; a recusa do serviço aparece e a regra volta", async () => {
    falso.servidor["financas.apagarRegra"] = () => {
      throw new RecusaDoServico("a regra mudou enquanto isso");
    };
    await montar();
    await clicar(por('[aria-label="Editar a regra IFOOD"]')!);
    expect(detalhe()).not.toBeNull();
    await clicar(por('[aria-label="Apagar a regra IFOOD"]')!);
    expect(detalhe()).toBeNull();
    expect(por(".lanc-conteudo")?.hasAttribute("data-com-detalhe")).toBe(false);
    expect(botao("Nova regra")).toBeDefined();
    expect(pedidosDe("financas.apagarRegra")).toEqual([{ id: "ifood" }]);
    expect(por(".dia-desfazer")).toBeNull();
    expect(texto(por('.cat-coluna [role="alert"]'))).toBe(
      "A regra IFOOD não saiu: A regra mudou enquanto isso",
    );
    expect(linhasDasRegras()).toHaveLength(4);
  });

  it("a categoria não lista nem leva à regra que está para sair", async () => {
    await montar();
    await clicar(por('[aria-label="Apagar a regra MERCADO BOM PRECO"]')!);
    await clicar(linhaDaCategoria("Mercado"));
    expect(texto(por(".cat-regras-daqui", detalhe()!))).toBe("1 regra manda para cá PADARIA Ver regras");
    await clicar(botao("Ver regras", detalhe()!)!);
    await esperar(0);
    expect(document.activeElement).toBe(por('[aria-label="Editar a regra PADARIA"]'));
  });

  it("a nota de arquivar fala de um lançamento no singular", async () => {
    await montar();
    await clicar(linhaDaCategoria("Contas"));
    expect(texto(por(".lanc-rodape-detalhe-nota", detalhe()!))).toBe(
      "Sai das listas de escolha, do orçamento e das sugestões da Tula. O lançamento fica com ela no histórico.",
    );
  });

  it("as propostas das trocas de categoria esperam resposta: criar a regra ou agora não", async () => {
    falso.servidor["financas.propostasRegra"] = [
      {
        padrao: "FARMACIA CENTRO",
        tipoPadrao: "contem",
        categoriaId: "contas",
        vezes: 2,
        ultimaEm: "2026-11-20T13:00:00.000Z",
      },
      {
        padrao: "UBER TRIP",
        tipoPadrao: "comeca_com",
        categoriaId: "transporte",
        vezes: 1,
        ultimaEm: "2026-11-19T13:00:00.000Z",
      },
    ];
    await montar();
    expect(todos(".cat-proposta").map((p) => texto(p))).toEqual([
      "Você trocou FARMACIA CENTRO para Casa › Contas 2 vezes. Daqui em diante, ela é sempre Casa › Contas? Vale para os próximos lançamentos e extratos. Agora não Criar a regra",
      "Você trocou UBER TRIP para Transporte 1 vez. Daqui em diante, ela é sempre Transporte? Vale para os próximos lançamentos e extratos. Agora não Criar a regra",
    ]);
    expect(auditar(recipiente)).toEqual([]);

    await clicar(botao("Criar a regra", todos(".cat-proposta")[0])!);
    expect(pedidosDe("financas.criarRegra")).toEqual([
      { padrao: "FARMACIA CENTRO", tipoPadrao: "contem", categoriaId: "contas" },
    ]);
    expect(todos(".cat-proposta")).toHaveLength(1);
    await esperar(0);
    expect(document.activeElement).toBe(botao("Criar a regra", todos(".cat-proposta")[0]));

    // A recusa do serviço fica na proposta, que continua para tentar de novo.
    falso.servidor["financas.recusarPropostaRegra"] = () => {
      throw new RecusaDoServico("o serviço recusou");
    };
    await clicar(botao("Agora não", todos(".cat-proposta")[0])!);
    expect(texto(por('.cat-proposta [role="alert"]'))).toBe("O serviço recusou");
    falso.servidor["financas.recusarPropostaRegra"] = () => [];
    await clicar(botao("Agora não", todos(".cat-proposta")[0])!);
    expect(pedidosDe("financas.recusarPropostaRegra")).toEqual([
      { padrao: "UBER TRIP", categoriaId: "transporte" },
      { padrao: "UBER TRIP", categoriaId: "transporte" },
    ]);
    expect(todos(".cat-proposta")).toHaveLength(0);
    await esperar(0);
    expect(document.activeElement).toBe(botao("Nova regra"));
  });

  it("“Ver regras” na categoria leva à primeira regra dela", async () => {
    await montar();
    await clicar(linhaDaCategoria("Mercado"));
    await clicar(botao("Ver regras", detalhe()!)!);
    await esperar(0);
    expect(detalhe()).toBeNull();
    expect(document.activeElement).toBe(por('[aria-label="Editar a regra MERCADO BOM PRECO"]'));
  });

  it("nova regra: diz o que falta e cria com o que foi escolhido", async () => {
    await montar();
    await clicar(botao("Nova regra")!);
    const painel = detalhe()!;
    await clicar(botao("Criar regra", painel)!);
    expect(texto(por('[role="alert"]', painel))).toBe("Escreva o padrão, como IFOOD.");
    await escrever(campo("Padrão", painel), "UBER");
    await escolher(campo("Como compara", painel), "comeca_com");
    const destino = campo<HTMLSelectElement>("o lançamento vai para", painel);
    // Nunca a de transferência nem a arquivada.
    expect([...destino.options].map((o) => o.text)).toEqual([
      "Escolha a categoria",
      "Casa",
      "Casa › Contas",
      "Casa › Mercado",
      "Restaurantes",
      "Transporte",
      "Salário",
    ]);
    await escolher(destino, "transporte");
    await clicar(botao("Criar regra", painel)!);
    expect(pedidosDe("financas.criarRegra")).toEqual([
      { padrao: "UBER", tipoPadrao: "comeca_com", categoriaId: "transporte" },
    ]);
    falso.servidor["financas.regras"] = [
      ...REGRAS,
      regra("nova", { padrao: "UBER", tipoPadrao: "comeca_com", categoriaId: "transporte" }),
    ];
    await avisarMudanca(["regras"]);
    expect(detalhe()?.getAttribute("aria-label")).toBe("Editar a regra");
    expect(campo<HTMLInputElement>("Padrão", detalhe()!).value).toBe("UBER");
  });

  it("com o modo privacidade, a descrição e o valor dos exemplos ficam mascarados", async () => {
    await montar(true);
    await clicar(por('[aria-label="Editar a regra IFOOD"]')!);
    const exemplos = todos(".cat-onde .sensivel", detalhe()!);
    expect(exemplos).toHaveLength(4);
    expect(exemplos.every((e) => e.hasAttribute("data-mascarado"))).toBe(true);
  });
});
