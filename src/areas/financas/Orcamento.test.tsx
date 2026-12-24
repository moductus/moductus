// @vitest-environment happy-dom
import type { Categoria, LinhaOrcamento, OrcamentoMes, PedidoRemanejar } from "@moductus/contrato";
import { RecusaDoServico } from "@moductus/contrato/cliente";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacidadeContexto } from "../../componentes/privacidade.ts";
import { auditar } from "../../teste/acessibilidade.ts";
import { Financas } from "./Financas.tsx";
import { SugestaoRemanejar } from "./FalaRemanejar.tsx";
import { pedirRemanejar, type Sugestao } from "./orcamento.ts";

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

// Sábado, 21 de novembro de 2026, meio-dia em São Paulo: 70% do mês, faltam 9 dias.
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
  atualizadoEm: INSTANTE,
  ...extra,
});

const CATEGORIAS = [
  categoria("casa", "Casa", { cor: "areia" }),
  categoria("aluguel", "Aluguel", { categoriaPaiId: "casa" }),
  categoria("contas", "Contas", { categoriaPaiId: "casa" }),
  categoria("mercado", "Mercado", { categoriaPaiId: "casa" }),
  categoria("compras", "Compras", { cor: "cinza" }),
  categoria("educacao", "Educação"),
  categoria("lazer", "Lazer", { cor: "verde" }),
  categoria("transporte", "Transporte", { cor: "azul" }),
  categoria("salario", "Salário", { tipo: "receita" }),
];

const linha = (
  categoriaId: string,
  limite: number,
  gasto: number,
  percentual: number,
  situacao: LinhaOrcamento["situacao"],
  extra: Partial<LinhaOrcamento> = {},
): LinhaOrcamento => ({
  orcamentoId: `o-${categoriaId}`,
  categoriaId,
  doMes: false,
  limiteCentavos: limite,
  alertaPercentual: 80,
  gastoCentavos: gasto,
  percentual,
  sobraCentavos: limite - gasto,
  situacao,
  semana: null,
  ...extra,
});

/** O mês do quadro, na ordem do serviço: a mãe e as filhas, e as outras por nome. */
const NOVEMBRO: OrcamentoMes = {
  mes: "2026-11",
  linhas: [
    linha("aluguel", 150_000, 150_000, 100, "alerta", { alertaPercentual: 100 }),
    linha("contas", 70_000, 64_000, 91, "alerta", { alertaPercentual: 90 }),
    linha("mercado", 60_000, 68_000, 113, "estourado"),
    linha("compras", 35_000, 32_990, 94, "alerta", { doMes: true, orcamentoId: "o-compras-nov" }),
    linha("lazer", 30_000, 16_000, 53, "ok"),
    linha("transporte", 40_000, 35_000, 88, "alerta"),
  ],
  limiteCentavos: 385_000,
  gastoCentavos: 365_990,
  semana: null,
};

const DEZEMBRO: OrcamentoMes = {
  mes: "2026-12",
  linhas: [linha("transporte", 40_000, 0, 0, "ok"), linha("compras", 30_000, 0, 0, "ok")],
  limiteCentavos: 70_000,
  gastoCentavos: 0,
  semana: null,
};

/** O gasto de Transporte e de Educação em cada mês, como o resumo devolve. */
const GASTOS: Record<string, Record<string, number>> = {
  "2026-08": { transporte: 34_100 },
  "2026-09": { transporte: 43_800 },
  "2026-10": { transporte: 37_200 },
  "2026-11": { transporte: 35_000, educacao: 12_100 },
};

/** O total de cada mês e a situação, como o serviço calcula: novembro passou mais do que o mês. */
const TOTAIS: Record<string, unknown> = {
  "2026-11": {
    limiteCentavos: 385_000,
    gastoCentavos: 365_990,
    percentual: 95,
    percentualDoMes: 70,
    situacao: "alerta",
  },
  "2026-12": {
    limiteCentavos: 70_000,
    gastoCentavos: 0,
    percentual: 0,
    percentualDoMes: null,
    situacao: "ok",
  },
};

/** A fala da Tula de novembro, como o serviço sugere: Mercado passou R$ 80, Lazer sobra R$ 140. */
const SUGESTAO: Sugestao = {
  pedido: { deCategoriaId: "lazer", paraCategoriaId: "mercado", mes: "2026-11", valorCentavos: 8_000 },
  passouCentavos: 8_000,
  sobraCentavos: 14_000,
};

/** A prévia do "Mudar um limite", pelas contas da linha do orçamento, com o gasto do mês. */
function previaLimite(d: {
  categoriaId: string;
  mes: string;
  limiteCentavos: number;
  alertaPercentual: number;
}) {
  const gasto = GASTOS[d.mes]?.[d.categoriaId] ?? 0;
  const percentual =
    d.limiteCentavos === 0 ? (gasto > 0 ? 100 : 0) : Math.round((gasto * 100) / d.limiteCentavos);
  const situacao =
    gasto > d.limiteCentavos ? "estourado" : gasto > 0 && percentual >= d.alertaPercentual ? "alerta" : "ok";
  return { gastoCentavos: gasto, percentual, situacao };
}

const resumo = ({ mes }: { mes: string }) => ({
  mes,
  orcamento: TOTAIS[mes] ?? null,
  totais: {
    moeda: "BRL",
    entradasCentavos: 0,
    saidasCentavos: mes === "2026-11" ? 400_000 : 0,
    sobraCentavos: 0,
    lancamentosEntrada: 0,
    lancamentosSaida: 0,
  },
  outrasMoedas: [],
  porCategoria: Object.entries(GASTOS[mes] ?? {}).map(([categoriaId, gastoCentavos]) => ({
    categoriaId,
    gastoCentavos,
    lancamentos: 1,
  })),
});

function responder() {
  falso.servidor = {
    "config.obter": { config: { dia: { fuso: "America/Sao_Paulo" } }, portable: false, falhasAtalhos: {} },
    "financas.categorias": CATEGORIAS,
    "financas.orcamento": ({ mes }: { mes: string }) =>
      mes === "2026-11" ? NOVEMBRO : mes === "2026-12" ? DEZEMBRO : { ...DEZEMBRO, mes, linhas: [] },
    "financas.resumo": resumo,
    "financas.sugestaoRemanejar": ({ mes }: { mes: string }) => (mes === "2026-11" ? SUGESTAO : null),
    "financas.previaLimite": previaLimite,
    "financas.definirOrcamento": (d: {
      categoriaId: string;
      mes: string | null;
      limiteCentavos: number;
    }) => ({
      id: `o-${d.categoriaId}`,
      categoriaId: d.categoriaId,
      mes: d.mes,
      limiteCentavos: d.limiteCentavos,
      alertaPercentual: 80,
      ...ORIGEM,
      criadoEm: INSTANTE,
      atualizadoEm: INSTANTE,
    }),
    "financas.removerOrcamento": ({ id }: { id: string }) => ({ ids: [id] }),
    "financas.remanejar": () => ({ id: "rem1", orcamento: NOVEMBRO }),
    "financas.desfazerRemanejar": () => NOVEMBRO,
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
        <Financas secao="orcamento" ir={vi.fn()} />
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
const botao = (inicio: string, dentro: ParentNode = recipiente) =>
  todos("button", dentro).find((b) => texto(b)?.startsWith(inicio));
const pedidosDe = (metodo: string) => falso.pedidos.filter((p) => p.metodo === metodo).map((p) => p.dados);
const detalhe = () => por("aside.tarefas-detalhe");
const linhaDe = (nome: string) =>
  todos(".orc-linha").find((l) => texto(por(".orc-nome", l)) === nome) as HTMLElement;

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

async function enviar(rotulo: string) {
  const b = botao(rotulo, detalhe()!)!;
  await clicar(b);
}

describe("Orçamento · o mês", () => {
  it("mostra os totais, a fala da Tula e a tabela com a mãe somando as filhas, como o quadro", async () => {
    await montar();
    expect(por(".pagina-titulo")?.textContent).toBe("Orçamento");
    expect(por(".lanc-mes")?.textContent).toBe("Novembro 2026");
    expect(todos(".lanc-total").map((t) => texto(t))).toEqual([
      "Limite de novembro R$ 3.850,00 6 categorias com limite",
      "Já foi R$ 3.659,90 95% do limite, com 70% do mês",
      "Fora do orçamento R$ 340,10 sem categoria e sem limite",
    ]);
    expect(por(".orc-total-valor[data-situacao='alerta']")).not.toBeNull();
    expect(texto(por(".orc-sugestao"))).toBe(
      "Tula Casa › Mercado passou R$ 80,00 do limite de novembro. Lazer tem R$ 140,00 sobrando: dá para remanejar R$ 80. Remanejar R$ 80 Deixar assim",
    );
    expect(todos(".orc-nome").map((n) => texto(n))).toEqual([
      "Casa",
      "Aluguel",
      "Contas",
      "Mercado",
      "Compras",
      "Lazer",
      "Transporte",
    ]);
    // A mãe sem limite soma as filhas e não se edita; as filhas e as outras mudam no lugar.
    expect(texto(linhaDe("Casa"))).toBe("Casa R$ 2.820,00 de R$ 2.800 passou R$ 20,00 soma R$ 2.800");
    expect(por("input", linhaDe("Casa"))).toBeNull();
    expect(texto(por(".orc-foi", linhaDe("Mercado")))).toBe("R$ 680,00 de R$ 600 passou R$ 80,00");
    expect(texto(por(".orc-estado", linhaDe("Aluguel")))).toBe("no limite");
    expect(texto(por(".orc-estado", linhaDe("Contas")))).toBe("91%, alerta em 90%");
    expect(texto(por(".orc-estado", linhaDe("Lazer")))).toBe("sobram R$ 140,00");
    expect(por<HTMLInputElement>("input", linhaDe("Transporte"))?.value).toBe("R$ 400,00");
    expect(por("input", linhaDe("Mercado"))?.getAttribute("aria-label")).toBe(
      "Limite de Casa › Mercado, todo mês",
    );
    expect(todos(".orc-vale").map((v) => v.textContent)).toEqual([
      "",
      "todo mês",
      "todo mês",
      "todo mês",
      "só novembro",
      "todo mês",
      "todo mês",
    ]);
    expect(texto(por(".orc-alerta", linhaDe("Contas")))).toBe("90%");
    expect(texto(por(".orc-rodape"))).toBe(
      "Sem limite: Educação, R$ 121,00 no mês A categoria pai soma as filhas.",
    );
    expect(auditar(recipiente)).toEqual([]);
  });

  it("“Deixar assim” tira a sugestão do mês; o mês sem limite explica e leva a pôr um", async () => {
    await montar();
    await clicar(botao("Deixar assim")!);
    expect(por(".orc-sugestao")).toBeNull();
    await clicar(por('[aria-label="Próximo mês"]')!);
    await clicar(por('[aria-label="Próximo mês"]')!);
    expect(por(".lanc-mes")?.textContent).toBe("Janeiro 2027");
    expect(por(".estado-vazio-titulo")?.textContent).toBe("Nenhum limite em janeiro");
    await clicar(botao("Pôr limite numa categoria", por(".estado-vazio")!)!);
    expect(detalhe()?.getAttribute("aria-label")).toBe("Mudar um limite");
  });

  it("o limite muda no lugar, para o que a linha já vale; o ilegível e o Esc voltam ao gravado", async () => {
    await montar();
    const transporte = por<HTMLInputElement>("input", linhaDe("Transporte"))!;
    await escrever(transporte, "450");
    await sair(transporte);
    const compras = por<HTMLInputElement>("input", linhaDe("Compras"))!;
    await escrever(compras, "300");
    await sair(compras);
    expect(pedidosDe("financas.definirOrcamento")).toEqual([
      { categoriaId: "transporte", mes: null, limiteCentavos: 45_000 },
      { categoriaId: "compras", mes: "2026-11", limiteCentavos: 30_000 },
    ]);
    expect(transporte.value).toBe("R$ 450,00");

    const lazer = por<HTMLInputElement>("input", linhaDe("Lazer"))!;
    await escrever(lazer, "trezentos");
    await sair(lazer);
    expect(lazer.value).toBe("R$ 300,00");
    await escrever(lazer, "999");
    await tecla(lazer, "Escape");
    expect(lazer.value).toBe("R$ 300,00");
    expect(pedidosDe("financas.definirOrcamento")).toHaveLength(2);
  });

  it("com o modo privacidade, valores e limites mascarados, e o limite não se edita no lugar", async () => {
    await montar(true);
    expect(por(".orc-linha input")).toBeNull();
    expect(todos(".valor").every((v) => v.hasAttribute("data-mascarado"))).toBe(true);
    expect(todos(".orc-sugestao .valor")).toHaveLength(4);
    expect(todos(".orc-sugestao .valor").every((v) => v.hasAttribute("data-mascarado"))).toBe(true);
    expect(auditar(recipiente)).toEqual([]);
  });
});

describe("Orçamento · mudar um limite", () => {
  it("abre a categoria com o mês, o histórico e a frase do alerta; todo mês grava a linha de todo mês", async () => {
    await montar();
    await clicar(por('[aria-label="Mudar o limite de Transporte"]')!);
    const painel = detalhe()!;
    expect(painel.getAttribute("aria-label")).toBe("Mudar um limite");
    expect(texto(por(".orc-cabeca", painel))).toBe(
      "Transporte R$ 350,00 de R$ 400,00 em novembro · faltam 9 dias",
    );
    expect(linhaDe("Transporte").hasAttribute("data-aberta")).toBe(true);
    expect(campo<HTMLInputElement>("Limite", painel).value).toBe("R$ 400,00");
    expect(campo<HTMLInputElement>("Alerta em", painel).value).toBe("80");
    expect(texto(por(".orc-historico", painel))).toBe(
      "Transporte nos últimos meses Agosto R$ 341,00 Setembro R$ 438,00 Outubro R$ 372,00 Média de R$ 383,67 nos 3 meses.",
    );
    const opcoes = todos('[role="radio"]', painel);
    expect(opcoes.map((o) => [texto(o), o.getAttribute("aria-checked")])).toEqual([
      ["Todo mês vale em qualquer mês sem limite próprio", "true"],
      ["Só novembro em dezembro volta para R$ 400,00", "false"],
    ]);

    await escrever(campo("Limite", painel), "450");
    expect(texto(por(".orc-frase", painel))).toBe(
      "Com R$ 450, o alerta vem em R$ 360,00, e Transporte sai do aviso.",
    );
    await escrever(campo("Alerta em", painel), "70");
    expect(texto(por(".orc-frase", painel))).toBe(
      "Com R$ 450, o alerta vem em R$ 315,00, e Transporte continua no aviso.",
    );
    await enviar("Salvar R$ 450 para todo mês");
    expect(pedidosDe("financas.definirOrcamento")).toEqual([
      { categoriaId: "transporte", limiteCentavos: 45_000, alertaPercentual: 70, mes: null },
    ]);
    expect(pedidosDe("financas.removerOrcamento")).toEqual([]);
    expect(detalhe()).toBeNull();
  });

  it("só este mês grava a linha do mês; todo mês numa linha do mês tira a do mês", async () => {
    await montar();
    await clicar(por('[aria-label="Mudar o limite de Transporte"]')!);
    const [daquiEmDiante] = todos('[role="radio"]', detalhe()!);
    await tecla(daquiEmDiante!, "ArrowDown");
    expect(todos('[role="radio"]', detalhe()!)[1]?.getAttribute("aria-checked")).toBe("true");
    await escrever(campo("Limite", detalhe()!), "380");
    await enviar("Salvar R$ 380 só em novembro");
    expect(pedidosDe("financas.definirOrcamento").at(-1)).toEqual({
      categoriaId: "transporte",
      limiteCentavos: 38_000,
      alertaPercentual: 80,
      mes: "2026-11",
    });

    // Compras vale só em novembro: a escolha começa aí, e todo mês tira a linha do mês.
    await clicar(por('[aria-label="Mudar o limite de Compras"]')!);
    const opcoes = todos('[role="radio"]', detalhe()!);
    expect(opcoes.map((o) => o.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    expect(texto(opcoes[1])).toBe("Só novembro em dezembro volta para R$ 300,00");
    await clicar(opcoes[0]!);
    await enviar("Salvar R$ 350 para todo mês");
    expect(pedidosDe("financas.definirOrcamento").at(-1)).toEqual({
      categoriaId: "compras",
      limiteCentavos: 35_000,
      alertaPercentual: 80,
      mes: null,
    });
    expect(pedidosDe("financas.removerOrcamento")).toEqual([{ id: "o-compras-nov" }]);
  });

  it("todo mês numa linha do mês: tira a do mês só se o de todo mês gravar, e avisa se só a segunda falhar", async () => {
    falso.servidor["financas.definirOrcamento"] = () => {
      throw new RecusaDoServico("o serviço recusou");
    };
    await montar();
    await clicar(por('[aria-label="Mudar o limite de Compras"]')!);
    await clicar(todos('[role="radio"]', detalhe()!)[0]!);
    await enviar("Salvar R$ 350 para todo mês");
    expect(pedidosDe("financas.removerOrcamento")).toEqual([]);
    expect(texto(por('[role="alert"]', detalhe()!))).toBe("O serviço recusou");

    responder();
    falso.servidor["financas.removerOrcamento"] = () => {
      throw new Error("caiu");
    };
    await enviar("Salvar R$ 350 para todo mês");
    expect(pedidosDe("financas.removerOrcamento")).toEqual([{ id: "o-compras-nov" }]);
    expect(texto(por('[role="alert"]', detalhe()!))).toBe(
      "O limite de todo mês foi salvo, mas o só de novembro continua valendo neste mês. Salve de novo para tirá-lo.",
    );
    expect(detalhe()).not.toBeNull();
  });

  it("pôr limite numa categoria: escolhe entre as que não têm, e diz o que falta", async () => {
    await montar();
    await clicar(botao("Pôr limite numa categoria")!);
    const painel = detalhe()!;
    const lista = campo<HTMLSelectElement>("Categoria", painel);
    expect([...lista.options].map((o) => o.text)).toEqual(["Escolha a categoria", "Casa", "Educação"]);
    await enviar("Salvar");
    expect(texto(por('[role="alert"]', painel))).toBe("Escolha a categoria.");
    await escolher(lista, "educacao");
    await escrever(campo("Limite", painel), "200");
    await escrever(campo("Alerta em", painel), "120");
    await enviar("Salvar R$ 200 para todo mês");
    expect(texto(por('[role="alert"]', painel))).toBe("O alerta vai de 1% a 100% do limite.");
    await escrever(campo("Alerta em", painel), "90");
    await enviar("Salvar R$ 200 para todo mês");
    expect(pedidosDe("financas.definirOrcamento")).toEqual([
      { categoriaId: "educacao", limiteCentavos: 20_000, alertaPercentual: 90, mes: null },
    ]);
  });

  it("o Esc fecha e devolve o foco a quem abriu", async () => {
    await montar();
    const abrir = por<HTMLButtonElement>('[aria-label="Mudar o limite de Lazer"]')!;
    abrir.focus();
    await clicar(abrir);
    expect(document.activeElement).toBe(campo("Limite", detalhe()!));
    await tecla(document.activeElement as HTMLElement, "Escape");
    await esperar(0);
    expect(detalhe()).toBeNull();
    expect(document.activeElement).toBe(por('[aria-label="Mudar o limite de Lazer"]'));
  });
});

describe("Orçamento · remanejar", () => {
  it("a fala da Tula abre o Remanejar com o mesmo pedido que o painel manda direto, e desfaz", async () => {
    await montar();
    await clicar(botao("Remanejar R$ 80", por(".orc-sugestao")!)!);
    const painel = detalhe()!;
    expect(painel.getAttribute("aria-label")).toBe("Remanejar entre categorias");
    expect(campo<HTMLInputElement>("Valor", painel).value).toBe("80,00");
    expect(campo<HTMLSelectElement>("Tira de", painel).value).toBe("lazer");
    expect(campo<HTMLSelectElement>("Põe em", painel).value).toBe("mercado");
    expect(todos(".orc-ponta-estado", painel).map((e) => texto(e))).toEqual([
      "sobram R$ 140,00",
      "passou R$ 80,00",
    ]);
    expect(texto(por(".orc-como-fica", painel))).toBe(
      "Como fica em novembro Lazer R$ 300 → R$ 220 Casa › Mercado R$ 600 → R$ 680 Só novembro muda. Em dezembro, os dois voltam ao que valia antes.",
    );
    await enviar("Remanejar R$ 80");
    const pelaArea = pedidosDe("financas.remanejar");
    expect(pelaArea).toEqual([
      { deCategoriaId: "lazer", paraCategoriaId: "mercado", mes: "2026-11", valorCentavos: 8_000 },
    ]);
    expect(detalhe()).toBeNull();
    expect(texto(por(".dia-desfazer"))).toBe("R$ 80 de Lazer para Casa › Mercado, só em novembro. Desfazer");
    await clicar(botao("Desfazer")!);
    expect(pedidosDe("financas.desfazerRemanejar")).toEqual([{ id: "rem1" }]);
    expect(por(".dia-desfazer")).toBeNull();

    // O painel: a mesma fala, do mesmo orçamento, mandando o pedido sem abrir nada.
    falso.pedidos.length = 0;
    const doPainel = document.createElement("div");
    document.body.appendChild(doPainel);
    const raizPainel = createRoot(doPainel);
    await act(async () =>
      raizPainel.render(
        <SugestaoRemanejar
          sugestao={SUGESTAO}
          categorias={CATEGORIAS}
          aoRemanejar={(pedido: PedidoRemanejar) => void pedirRemanejar(pedido)}
          aoDeixar={() => undefined}
        />,
      ),
    );
    await clicar(botao("Remanejar R$ 80", doPainel)!);
    expect(pedidosDe("financas.remanejar")).toEqual(pelaArea);
    act(() => raizPainel.unmount());
    doPainel.remove();
  });

  it("remanejar à mão: diz o que falta, e a recusa do serviço aparece no painel", async () => {
    falso.servidor["financas.remanejar"] = () => {
      throw new RecusaDoServico("o orçamento de novembro mudou: confira os limites");
    };
    await montar();
    await clicar(botao("Remanejar")!);
    const painel = detalhe()!;
    await enviar("Remanejar");
    expect(texto(por('[role="alert"]', painel))).toBe("Escreva quanto remanejar, como 80,00.");
    await escrever(campo("Valor", painel), "400");
    await escolher(campo("Tira de", painel), "lazer");
    await escolher(campo("Põe em", painel), "educacao");
    expect(texto(por(".orc-ponta-estado[data-tipo]", painel))).toBe("sobram R$ 140,00");
    // Mais do que o limite de onde sai: nada de limite negativo, só o quanto dá.
    expect(por(".orc-como-fica", painel)).toBeNull();
    expect(texto(por(".orc-tira-ate", painel))).toBe(
      "Lazer tem R$ 300 de limite em novembro: dá para tirar até isso.",
    );
    await escrever(campo("Valor", painel), "200");
    expect(texto(por(".orc-como-fica", painel))).toBe(
      "Como fica em novembro Lazer R$ 300 → R$ 100 Educação sem limite → R$ 200 Só novembro muda. Em dezembro, Lazer volta ao que valia e Educação fica sem limite de novo.",
    );
    await enviar("Remanejar R$ 200");
    expect(pedidosDe("financas.remanejar")).toEqual([
      { deCategoriaId: "lazer", paraCategoriaId: "educacao", mes: "2026-11", valorCentavos: 20_000 },
    ]);
    expect(texto(por('[role="alert"]', painel))).toBe("O orçamento de novembro mudou: confira os limites");
    expect(detalhe()).not.toBeNull();
    expect(auditar(recipiente)).toEqual([]);
  });

  it("com o modo privacidade, o valor da fala vem mascarado e trancado; o Remanejar vazio se escreve", async () => {
    await montar(true);
    await clicar(botao("Remanejar", por(".orc-sugestao")!)!);
    let painel = detalhe()!;
    expect(por("input", painel)).toBeNull();
    expect(por(".lanc-valor-grande", painel)?.hasAttribute("data-mascarado")).toBe(true);
    expect(todos(".valor", painel).every((v) => v.hasAttribute("data-mascarado"))).toBe(true);
    await enviar("Remanejar");
    expect(pedidosDe("financas.remanejar")).toEqual([
      { deCategoriaId: "lazer", paraCategoriaId: "mercado", mes: "2026-11", valorCentavos: 8_000 },
    ]);
    expect(auditar(recipiente)).toEqual([]);

    await clicar(botao("Remanejar")!);
    painel = detalhe()!;
    await escrever(campo("Valor", painel), "50");
    expect(campo<HTMLInputElement>("Valor", painel).value).toBe("50");
  });
});
