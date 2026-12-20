// @vitest-environment happy-dom
import type { GastoCom, Lancamento, PedidoGastoCom, RelatorioMes, Totais } from "@moductus/contrato";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacidadeContexto } from "../../componentes/privacidade.ts";
import { auditar } from "../../teste/acessibilidade.ts";
import { Financas } from "./Financas.tsx";
import { ESPERA_BUSCA_MS } from "./lancamentos.ts";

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

const CATEGORIAS = [
  { id: "casa", nome: "Casa", categoriaPaiId: null, cor: "areia" },
  { id: "mercado", nome: "Mercado", categoriaPaiId: "casa", cor: null },
  { id: "aluguel", nome: "Aluguel", categoriaPaiId: "casa", cor: null },
  { id: "transporte", nome: "Transporte", categoriaPaiId: null, cor: "azul" },
  { id: "restaurantes", nome: "Restaurantes", categoriaPaiId: null, cor: "terra" },
].map((c) => ({
  ...c,
  tipo: "gasto",
  arquivada: false,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
}));

const totais = (entradas: number, saidas: number, n = 10): Totais => ({
  moeda: "BRL",
  entradasCentavos: entradas,
  saidasCentavos: saidas,
  sobraCentavos: entradas - saidas,
  lancamentosEntrada: 1,
  lancamentosSaida: n,
});

/** Como o serviço devolve o relatório de novembro (as linhas pelo gasto do mês). */
const NOVEMBRO: RelatorioMes = {
  mes: "2026-11",
  anteriores: ["2026-10", "2026-09", "2026-08"],
  totais: totais(685_000, 431_862),
  totaisAnteriores: [totais(712_000, 490_230), totais(685_000, 503_485), totais(685_000, 461_120)],
  linhas: [
    { categoriaId: "casa", gastoCentavos: 282_000, anterioresCentavos: [284_730, 280_115, 262_655] },
    { categoriaId: "aluguel", gastoCentavos: 150_000, anterioresCentavos: [150_000, 150_000, 150_000] },
    { categoriaId: "mercado", gastoCentavos: 68_000, anterioresCentavos: [84_730, 80_115, 77_680] },
    { categoriaId: "transporte", gastoCentavos: 35_800, anterioresCentavos: [28_100, 28_100, 28_100] },
    { categoriaId: "restaurantes", gastoCentavos: 21_122, anterioresCentavos: [26_543, 26_543, 26_543] },
    { categoriaId: null, gastoCentavos: 17_750, anterioresCentavos: [0, 0, 0] },
  ],
};

const RESUMO = {
  mes: "2026-11",
  totais: NOVEMBRO.totais,
  outrasMoedas: [],
  porCategoria: [
    { categoriaId: "casa", gastoCentavos: 282_000, lancamentos: 12 },
    { categoriaId: null, gastoCentavos: 17_750, lancamentos: 4 },
  ],
};

/** O "quanto gastei com" do serviço: mercado em outubro e setembro, pizzaria por texto. */
function gastoCom(p: PedidoGastoCom): GastoCom {
  const porMes = (mes: string, gasto: number) => ({ mes, gastoCentavos: gasto });
  const base = { inicio: p.inicio, fim: p.fim, categoriaId: p.categoriaId ?? null, texto: p.texto ?? null };
  if (p.categoriaId === "mercado") {
    const mes = p.inicio.slice(0, 7);
    const gasto = { "2026-11": 68_000, "2026-10": 84_730, "2026-09": 80_115 }[mes] ?? 0;
    return { ...base, gastoCentavos: gasto, lancamentos: 11, porMes: [porMes(mes, gasto)] };
  }
  return { ...base, gastoCentavos: 7_330, lancamentos: 2, porMes: [porMes("2026-11", 7_330)] };
}

const lancamento = (id: string, data: string, descricao: string, valorCentavos: number): Lancamento =>
  ({
    id,
    contaId: "nubank",
    data,
    descricao,
    descricaoOriginal: null,
    valorCentavos,
    moeda: "BRL",
    categoriaId: "restaurantes",
    transferenciaId: null,
  }) as Lancamento;

function responder() {
  falso.servidor = {
    "config.obter": { config: { dia: { fuso: "America/Sao_Paulo" } }, portable: false, falhasAtalhos: {} },
    "financas.categorias": CATEGORIAS,
    "financas.relatorio": ({ mes }: { mes: string }) => ({ ...NOVEMBRO, mes }),
    "financas.resumo": RESUMO,
    "financas.gastoCom": gastoCom,
    "financas.orcamento": {
      mes: "2026-11",
      linhas: [{ categoriaId: "mercado", limiteCentavos: 60_000 }],
      limiteCentavos: 60_000,
      gastoCentavos: 68_000,
      semana: null,
    },
    "financas.lancamentos": {
      itens: [
        lancamento("a", "2026-11-14", "Pizzaria do Largo", -3_390),
        lancamento("b", "2026-11-02", "Pizzaria Forno a Lenha", -3_940),
        // A devolução aparece na busca, mas não entra na soma.
        lancamento("c", "2026-11-03", "Pizzaria Forno a Lenha", 1_000),
      ],
      proximo: null,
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
        <Financas secao="relatorios" ir={ir} />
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
const painel = (rotulo: string) => por(`aside[aria-label="${rotulo}"]`);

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

async function perguntar(valor: string) {
  const campo = por<HTMLInputElement>('input[type="search"]') as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTime(ESPERA_BUSCA_MS));
}

async function escolherPeriodo(valor: string) {
  const lista = por<HTMLSelectElement>(".rel-pergunta-periodo select") as HTMLSelectElement;
  await act(async () => {
    lista.value = valor;
    lista.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("Finanças · relatórios", () => {
  it("o mês por categoria contra a média dos três anteriores, com os números do serviço", async () => {
    await montar();
    expect(por(".pagina-titulo")?.textContent).toBe("Relatórios");
    expect(texto(por(".rel-acoes"))).toBe("‹ Novembro 2026 ›");
    expect(pedidosDe("financas.relatorio")).toEqual([{ mes: "2026-11" }]);

    const tabela = secao("Novembro por categoria")!;
    expect(texto(por(".rel-secao-cabeca", tabela))).toBe(
      "Novembro por categoria até o dia 21, contra a média dos meses inteiros de ago, set e out",
    );
    expect(todos("thead th", tabela).map((th) => th.textContent)).toEqual([
      "Categoria",
      "Do mês",
      "Até dia 21",
      "Média",
      "Diferença",
    ]);
    // A mãe com as filhas logo abaixo; o número é o do serviço, a média e a diferença a conta dele.
    expect(todos("tbody tr", tabela).map(texto)).toEqual([
      "Casa 65% R$ 2.820,00 R$ 2.758,33 + R$ 61,67",
      "Aluguel 35% R$ 1.500,00 R$ 1.500,00 igual",
      "Mercado 16% R$ 680,00 R$ 808,42 − R$ 128,42",
      "Transporte 8% R$ 358,00 R$ 281,00 + R$ 77,00",
      "Restaurantes 5% R$ 211,22 R$ 265,43 − R$ 54,21",
      "sem categoria 4% R$ 177,50 R$ 0,00 + R$ 177,50",
    ]);
    expect(texto(por("tfoot", tabela))).toBe("Total R$ 4.318,62 R$ 4.849,45 − R$ 530,83");

    const saidas = secao("Saídas por mês")!;
    expect(todos(".rel-coluna", saidas).map(texto)).toEqual([
      "R$ 4.611 ago",
      "R$ 5.035 set",
      "R$ 4.902 out",
      "R$ 4.319 nov, até 21",
    ]);
    expect(todos(".rel-sobra", saidas).map(texto)).toEqual([
      "Sobra em agosto R$ 2.238,80",
      "Sobra em setembro R$ 1.815,15",
      "Sobra em outubro R$ 2.217,70",
      "Sobra em novembro, até hoje R$ 2.531,38",
    ]);
    // Novembro ainda não passou da média: a Tula só fala dos que estão sem categoria.
    expect(texto(por(".fala", saidas))).toBe(
      "Tula R$ 177,50 do mês são 4 lançamentos ainda sem categoria. Revisar os 4",
    );
    await clicar(botao("Revisar os 4", saidas)!);
    expect(ir).toHaveBeenCalledWith({ area: "financas", secao: "lancamentos" });
    expect(auditar(recipiente)).toEqual([]);
  });

  it("quanto gastei com mercado: o mesmo pedido da ferramenta, o mês inteiro, e o anterior para comparar", async () => {
    await montar();
    await perguntar("mercado");
    expect(pedidosDe("financas.gastoCom")).toEqual([
      { categoriaId: "mercado", inicio: "2026-11-01", fim: "2026-11-30" },
      { categoriaId: "mercado", inicio: "2026-10-01", fim: "2026-10-31" },
    ]);
    const pergunta = secao("Quanto gastei com")!;
    expect(texto(por(".rel-resposta", pergunta))).toBe(
      "R$ 680,00 com Casa › Mercado em novembro, em 11 lançamentos. Em outubro, R$ 847,30. Ver os 11",
    );
    // A resposta bate com a linha de Mercado na tabela: os dois vêm do mesmo cálculo do serviço.
    const linhaMercado = todos("tbody tr").find((tr) => texto(tr)?.startsWith("Mercado"))!;
    expect(texto(linhaMercado)).toContain("R$ 680,00");

    await escolherPeriodo("2026-10");
    expect(pedidosDe("financas.gastoCom").slice(2)).toEqual([
      { categoriaId: "mercado", inicio: "2026-10-01", fim: "2026-10-31" },
      { categoriaId: "mercado", inicio: "2026-09-01", fim: "2026-09-30" },
    ]);
    expect(texto(por(".rel-resposta", pergunta))).toBe(
      "R$ 847,30 com Casa › Mercado em outubro, em 11 lançamentos. Em setembro, R$ 801,15. Ver os 11",
    );

    // Os quatro meses: um pedido só, sem comparação.
    await escolherPeriodo("4:2026-11");
    expect(pedidosDe("financas.gastoCom").at(-1)).toEqual({
      categoriaId: "mercado",
      inicio: "2026-08-01",
      fim: "2026-11-30",
    });

    await perguntar("xyz");
    expect(texto(por(".rel-pergunta > div[aria-live]"))).toBe(
      'Nenhuma categoria de gasto com "xyz". Procure no texto da descrição.',
    );
  });

  it("por texto: a resposta mês a mês e linha a linha, só com o que a soma leva", async () => {
    await montar();
    await clicar(todos('[role="radio"]').find((r) => r.textContent === "Texto")!);
    await perguntar("pizzaria");
    expect(pedidosDe("financas.gastoCom")[0]).toEqual({
      texto: "pizzaria",
      inicio: "2026-11-01",
      fim: "2026-11-30",
    });
    expect(texto(por(".rel-resposta"))).toBe(
      'R$ 73,30 com "pizzaria" na descrição em novembro, em 2 lançamentos. Em outubro, R$ 73,30. Ver os 2',
    );
    await clicar(botao("Ver os 2")!);
    const detalhe = painel("Quanto gastei com")!;
    expect(pedidosDe("financas.lancamentos")).toEqual([
      { inicio: "2026-11-01", fim: "2026-11-30", texto: "pizzaria", limite: 500 },
    ]);
    expect(todos(".rel-onde-linha", detalhe).map(texto)).toEqual([
      "14/11 Pizzaria do Largo R$ 33,90",
      "02/11 Pizzaria Forno a Lenha R$ 39,40",
    ]);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("uma categoria em quatro meses: o limite, a média e onde o dinheiro foi", async () => {
    falso.servidor["financas.lancamentos"] = {
      itens: [
        lancamento("a", "2026-11-14", "Mercado do bairro", -40_000),
        lancamento("b", "2026-11-09", "Atacarejo", -20_000),
        lancamento("c", "2026-11-02", "Mercado do bairro", -8_000),
      ],
      proximo: null,
    };
    await montar();
    await clicar(todos(".rel-abrir").find((b) => b.textContent?.includes("Mercado"))!);
    const detalhe = painel("Uma categoria")!;
    expect(texto(por(".tarefas-detalhe-rotulo", detalhe))).toBe("Relatórios · Casa › Mercado");
    expect(todos(".rel-barra-linha", detalhe).map(texto)).toEqual([
      "Agosto R$ 776,80",
      "Setembro R$ 801,15",
      "Outubro R$ 847,30",
      "Novembro R$ 680,00",
    ]);
    expect(texto(por(".rel-por-mes > .rel-rot", detalhe))).toBe(
      "Limite de R$ 600,00 por mês. Média de R$ 808,42 em ago, set e out.",
    );
    expect(pedidosDe("financas.lancamentos")).toEqual([
      { mes: "2026-11", categoriaId: "mercado", limite: 500 },
    ]);
    expect(todos(".rel-onde-linha", detalhe).map(texto)).toEqual([
      "Mercado do bairro 2 vezes R$ 480,00",
      "Atacarejo 1 vez R$ 200,00",
    ]);
    await clicar(botao("Mudar o limite", detalhe)!);
    expect(ir).toHaveBeenCalledWith({ area: "financas", secao: "orcamento" });
    expect(auditar(recipiente)).toEqual([]);
  });

  it("sem lançamentos nos três meses antes, mostra só o mês e diz o que falta para comparar", async () => {
    falso.servidor["financas.relatorio"] = {
      ...NOVEMBRO,
      totaisAnteriores: [totais(0, 0, 0), totais(0, 0, 0), totais(0, 0, 0)].map((t) => ({
        ...t,
        lancamentosEntrada: 0,
      })),
      linhas: NOVEMBRO.linhas.map((l) => ({ ...l, anterioresCentavos: [0, 0, 0] })),
    };
    await montar();
    expect(secao("Novembro por categoria")?.querySelector("table")).toBeNull();
    expect(todos(".rel-simples-linha").map(texto)).toEqual([
      "Casa R$ 2.820,00",
      "Transporte R$ 358,00",
      "Restaurantes R$ 211,22",
      "sem categoria R$ 177,50",
    ]);
    expect(texto(secao("Comparação com os meses anteriores"))).toBe(
      "Comparação com os meses anteriores Aparece quando houver lançamentos de ago, set e out. Com o extrato desses meses, a comparação aparece na hora. Importar extratos antigos",
    );
    await clicar(botao("Importar extratos antigos")!);
    expect(ir).toHaveBeenCalledWith({ area: "financas", secao: "importar" });
  });

  it("o mês que passou: as setas trocam o mês, e a Tula diz se ficou acima da média", async () => {
    falso.servidor["financas.relatorio"] = ({ mes }: { mes: string }) => ({
      ...NOVEMBRO,
      mes,
      anteriores: ["2026-09", "2026-08", "2026-07"],
      totais: totais(685_000, 550_000),
    });
    await montar();
    await clicar(por('button[aria-label="Mês anterior"]')!);
    expect(pedidosDe("financas.relatorio").at(-1)).toEqual({ mes: "2026-10" });
    expect(todos("thead th").map((th) => th.textContent)[2]).toBe("No mês");
    expect(texto(por(".fala", secao("Saídas por mês")!))).toBe(
      "Tula Outubro ficou R$ 650,55 acima da média dos 3 meses anteriores. R$ 177,50 do mês são 4 lançamentos ainda sem categoria. Revisar os 4",
    );
    // Recarrega quando um lançamento muda.
    const antes = pedidosDe("financas.relatorio").length;
    await act(async () => {
      for (const fn of falso.ouvintes.get("financas.mudou") ?? [])
        fn({ partes: ["lancamentos"], lancamentos: [], apagados: [] });
      vi.advanceTimersByTime(0);
    });
    expect(pedidosDe("financas.relatorio").length).toBe(antes + 1);
  });

  it("o foco: o painel abre no título e, ao fechar, volta a quem abriu", async () => {
    await montar();
    const mercado = todos(".rel-abrir").find((b) => b.textContent?.includes("Mercado"))!;
    mercado.focus();
    await clicar(mercado);
    const detalhe = painel("Uma categoria")!;
    expect(document.activeElement).toBe(por(".rel-detalhe-titulo", detalhe));
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(painel("Uma categoria")).toBeNull();
    expect(document.activeElement).toBe(mercado);

    await clicar(todos('[role="radio"]').find((r) => r.textContent === "Texto")!);
    await perguntar("pizzaria");
    const ver = botao("Ver os 2")!;
    ver.focus();
    await clicar(ver);
    expect(document.activeElement).toBe(por(".rel-resposta", painel("Quanto gastei com")!));
    await clicar(por('[aria-label="Fechar o detalhe"]')!);
    expect(document.activeElement).toBe(botao("Ver os 2"));
  });

  it("com o painel da resposta aberto, mudar a pergunta não tira o foco do campo", async () => {
    await montar();
    await clicar(todos('[role="radio"]').find((r) => r.textContent === "Texto")!);
    await perguntar("pizzaria");
    await clicar(botao("Ver os 2")!);
    expect(painel("Quanto gastei com")).not.toBeNull();

    // A resposta nova ainda não veio: o painel fica, com "Somando…", e o foco no campo.
    const campo = por('input[type="search"]') as HTMLInputElement;
    campo.focus();
    const pendentes: (() => void)[] = [];
    const gastoCom = falso.servidor["financas.gastoCom"] as (p: PedidoGastoCom) => GastoCom;
    falso.servidor["financas.gastoCom"] = (p: PedidoGastoCom) =>
      new Promise<GastoCom>((ok) => pendentes.push(() => ok(gastoCom(p))));
    await perguntar("pizzaria do largo");
    const detalhe = painel("Quanto gastei com")!;
    expect(texto(por(".rel-resposta", detalhe))).toBe("Somando…");
    expect(document.activeElement).toBe(campo);
    await act(async () => pendentes.forEach((ok) => ok()));
    expect(texto(por(".rel-resposta", detalhe))).toContain('com "pizzaria do largo" na descrição');
    expect(painel("Quanto gastei com")).toBe(detalhe);
    expect(document.activeElement).toBe(campo);

    // Apagar a pergunta fecha o painel, e o foco segue no campo.
    await perguntar("");
    expect(painel("Quanto gastei com")).toBeNull();
    expect(document.activeElement).toBe(campo);
  });

  it("sem resposta do serviço, cada parte diz o que houve e tenta de novo", async () => {
    const relatorio = falso.servidor["financas.relatorio"];
    delete falso.servidor["financas.relatorio"];
    await montar();
    expect(texto(por(".estado-vazio-titulo"))).toBe("O serviço não respondeu");
    falso.servidor["financas.relatorio"] = relatorio;
    await clicar(botao("Tentar de novo")!);
    expect(secao("Novembro por categoria")).not.toBeNull();

    // A pergunta.
    const gastoCom = falso.servidor["financas.gastoCom"];
    delete falso.servidor["financas.gastoCom"];
    await perguntar("mercado");
    const pergunta = secao("Quanto gastei com")!;
    expect(texto(por(".rel-falha", pergunta))).toBe("Não consegui responder agora. Tentar de novo");
    falso.servidor["financas.gastoCom"] = gastoCom;
    await clicar(botao("Tentar de novo", pergunta)!);
    expect(texto(por(".rel-resposta", pergunta))).toContain("R$ 680,00 com Casa › Mercado em novembro");

    // Os lançamentos do painel.
    const lancamentos = falso.servidor["financas.lancamentos"];
    delete falso.servidor["financas.lancamentos"];
    await clicar(todos(".rel-abrir").find((b) => b.textContent?.includes("Mercado"))!);
    const detalhe = painel("Uma categoria")!;
    expect(texto(por(".rel-falha", detalhe))).toBe("Não consegui ler os lançamentos agora. Tentar de novo");
    falso.servidor["financas.lancamentos"] = lancamentos;
    await clicar(botao("Tentar de novo", detalhe)!);
    expect(por(".rel-falha", detalhe)).toBeNull();
    expect(todos(".rel-onde-linha", detalhe).length).toBeGreaterThan(0);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("sem o orçamento, o painel da categoria não diz que não há limite", async () => {
    delete falso.servidor["financas.orcamento"];
    await montar();
    await clicar(todos(".rel-abrir").find((b) => b.textContent?.includes("Mercado"))!);
    expect(texto(por(".rel-por-mes > .rel-rot", painel("Uma categoria")!))).toBe(
      "Média de R$ 808,42 em ago, set e out.",
    );
  });

  it("com o modo privacidade, os valores e as descrições ficam escondidos", async () => {
    await montar(true);
    const visivel = (el: Element) => {
      const copia = el.cloneNode(true) as Element;
      copia.querySelectorAll("[data-mascarado]").forEach((s) => s.remove());
      return texto(copia) ?? "";
    };
    expect(visivel(por(".rel-conteudo")!)).not.toMatch(/\d+,\d{2}/);
    // O sinal da diferença contaria se gastou mais ou menos.
    expect(visivel(por("tbody")!)).not.toMatch(/[+−]/);
    expect(auditar(recipiente)).toEqual([]);
  });
});
