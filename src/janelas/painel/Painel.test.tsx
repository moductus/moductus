// @vitest-environment happy-dom
import type {
  Agente,
  Aprovacao,
  Conexao,
  ItemGithub,
  ListaSessoes,
  Provedor,
  SituacaoAgente,
  SituacaoGithub,
} from "@moductus/contrato";
import { RecusaDoServico } from "@moductus/contrato/cliente";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auditar } from "../../teste/acessibilidade.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/*
 * Os painéis Agentes e Dev do dock. A casca abre o painel pelo evento `painel:area`, disparado à
 * mão; o canal é um serviço de mentira que responde o time, os modelos, os pedidos, as sessões e
 * o GitHub, e deixa disparar os avisos como o serviço dispararia.
 */
const eventosCasca = new Map<string, (e: { payload: unknown }) => void>();
const chamadasCasca: { comando: string; args: unknown }[] = [];
/** A área que a casca já tinha aberto quando o painel montou (`painel_area_atual`). */
const casca = { areaAberta: null as string | null };
// O arrastar e soltar da janela: o painel não deve se inscrever (plano B do ADR-0044).
const soltura: { ouvinte: ((e: { payload: unknown }) => void) | null } = { ouvinte: null };
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (fn: (e: { payload: unknown }) => void) => {
      soltura.ouvinte = fn;
      return () => {
        if (soltura.ouvinte === fn) soltura.ouvinte = null;
      };
    },
  }),
}));
// O diálogo de abrir do Windows: o "Escolher arquivo" do painel Finanças devolve este caminho.
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(async () => "C:/Users/eu/extrato.ofx"),
  save: vi.fn(async () => null),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (comando: string, args?: unknown) => {
    chamadasCasca.push({ comando, args });
    if (comando === "painel_area_atual") return casca.areaAberta;
    if (comando === "servico_estado") return { estado: "pronto", porta: 1, token: "t" };
    if (comando === "dock_configuracao") return { lado: "esquerda", modo: "fixo", forma: "colada" };
    return undefined;
  }),
}));
// O que o painel manda a outra janela (o extrato escolhido vai ao Sistema).
const mandados: { janela: string; evento: string; dados: unknown }[] = [];
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (nome: string, fn: (e: { payload: unknown }) => void) => {
    eventosCasca.set(nome, fn);
    return () => eventosCasca.delete(nome);
  }),
  emitTo: vi.fn(async (janela: string, evento: string, dados: unknown) => {
    mandados.push({ janela, evento, dados });
  }),
}));

const INSTANTE = "2026-10-09T14:31:00.000Z";

const ATIVO: SituacaoAgente = {
  estado: "ativo",
  atividade: "ocioso",
  motivoSono: null,
  dormeAte: null,
  pausadoAte: null,
  fila: 0,
};

function agente(
  id: string,
  situacao: Partial<SituacaoAgente> = {},
  provedorId: string | null = "p-cli",
): Agente {
  return {
    id,
    nome: id,
    funcao: "função",
    instrucoes: "",
    personagem: { silhueta: "ovo", traco: "raios", tom: "ambar" },
    ferramentas: [],
    provedorId,
    provedorReservaId: null,
    gatilhos: [],
    escoposMemoria: [],
    tetoDiarioCentavos: null,
    tetoMoeda: "BRL",
    gastoDeHoje: {
      microdolares: 0,
      centavos: null,
      cotacaoDe: null,
      limiteCentavos: null,
      liberarCentavos: null,
      pedeCotacao: false,
    },
    deFabrica: true,
    camposPersonalizados: [],
    situacao: { ...ATIVO, ...situacao },
  };
}

const PROVEDOR: Provedor = {
  id: "p-cli",
  tipo: "claude-cli",
  nome: "Claude Code",
  modelo: null,
  baseUrl: null,
  temChave: false,
  testadoEm: null,
};

const conexao = (tipo: Conexao["tipo"], estado: Conexao["estado"] = "ligada"): Conexao => ({
  tipo,
  estado,
  conta: null,
  ultimoErro: null,
  conectadaEm: INSTANTE,
});

const servidor: {
  agentes: Agente[] | (() => Promise<Agente[]>);
  pendentes: Aprovacao[] | Promise<Aprovacao[]>;
  sessoes: ListaSessoes;
  github: SituacaoGithub;
  conexoes: Conexao[];
  provedores: Provedor[];
  acordar: () => Promise<unknown>;
  falhasAtalhos: Record<string, string>;
} = {
  agentes: [],
  pendentes: [],
  sessoes: { projetos: [], sessoes: [] },
  github: { itens: [], atualizadoEm: null },
  conexoes: [],
  provedores: [PROVEDOR],
  acordar: async () => [],
  falhasAtalhos: {},
};
const ouvintes = new Map<string, Set<(dados: unknown) => void>>();
const pedir = vi.fn(async (metodo: string, _dados?: unknown): Promise<unknown> => {
  switch (metodo) {
    case "agentes.listar":
      return typeof servidor.agentes === "function" ? servidor.agentes() : servidor.agentes;
    case "provedores.listar":
      return servidor.provedores;
    case "execucoes.listar":
      return { itens: [], proximo: null };
    case "aprovacoes.pendentes":
      return servidor.pendentes;
    case "sessoes.listar":
      return servidor.sessoes;
    case "sessoes.uso":
      return [];
    case "conexoes.listar":
      return servidor.conexoes;
    case "github.obter":
      return servidor.github;
    case "agentes.retomar":
      return [];
    case "agentes.acordar":
      return servidor.acordar();
    case "agentes.liberarTeto":
      return servidor.acordar();
    case "config.obter":
      return {
        config: { atalhos: { sistema: "Ctrl+Shift+M" } },
        portable: false,
        falhasAtalhos: servidor.falhasAtalhos,
      };
    case "aprovacoes.decidir":
      return new Promise(() => {});
    case "arquivos.autorizar":
      return {
        id: "5f0c9a52-7d1e-4c43-9b8e-2a6f0d1c3b47",
        finalidade: "extrato",
        nome: "extrato.ofx",
        bytes: 2048,
        valeAte: "2026-11-27T12:10:00.000Z",
      };
  }
  throw new Error(`método ${metodo} sem atendente`);
});

vi.mock("../../servico/conexao.ts", () => ({
  useCanal: () => "conectado",
  servico: {
    ouvir: (nome: string, fn: (dados: unknown) => void) => {
      if (!ouvintes.has(nome)) ouvintes.set(nome, new Set());
      ouvintes.get(nome)!.add(fn);
      return () => ouvintes.get(nome)?.delete(fn);
    },
    pedir,
  },
}));

const { Painel } = await import("./Painel.tsx");
const dialogo = await import("@tauri-apps/plugin-dialog");

const pedido = (id: string, command: string, extra: Partial<Aprovacao> = {}): Aprovacao => ({
  id,
  fonte: "claude-code",
  agenteId: null,
  execucaoId: null,
  sessaoId: "s1",
  descricao: "Quer rodar o comando abaixo.",
  acao: { ferramenta: "Bash", entrada: { command }, rotulo: null, rotuloRecusar: null, desfazivel: false },
  estado: "pendente",
  criadoEm: INSTANTE,
  decididaEm: null,
  regraCriadaId: null,
  admiteSempre: true,
  ...extra,
});

const SESSAO = {
  id: "s1",
  projetoId: "p1",
  ferramenta: "claude-code",
  ondeRoda: null,
  idExterno: "x",
  modelo: null,
  estado: "esperando",
  iniciadaEm: INSTANTE,
  ultimoEventoEm: INSTANTE,
  encerradaEm: null,
  contexto: null,
  ultimoEvento: null,
} as const satisfies ListaSessoes["sessoes"][number];

const SESSOES: ListaSessoes = {
  projetos: [
    { id: "p1", nome: "api-pedidos", caminho: "V:\\api-pedidos", repositorio: null, arquivado: false },
    { id: "p2", nome: "moductus", caminho: "V:\\moductus", repositorio: null, arquivado: false },
  ],
  sessoes: [
    SESSAO,
    {
      ...SESSAO,
      id: "s2",
      projetoId: "p2",
      ondeRoda: "terminal",
      estado: "trabalhando",
      contexto: { usadoTokens: 168_000, janelaTokens: 200_000 },
      ultimoEvento: {
        id: "e1",
        sessaoId: "s2",
        tipo: "PreToolUse",
        ferramentaUsada: "Edit",
        entradaResumo: "V:\\moductus\\src-tauri\\src\\appbar.rs",
        recebidoEm: INSTANTE,
      },
    },
  ],
};

const pr = (numero: number, extra: Partial<ItemGithub> = {}): ItemGithub => ({
  id: `g${numero}`,
  repositorio: "dono/api-pedidos",
  numero,
  tipo: "pr",
  titulo: `PR ${numero}`,
  autor: "ana",
  estado: "aberto",
  meuPapel: "revisor",
  precisaDeMim: true,
  ciEstado: null,
  atualizadoNoGithub: null,
  url: "https://github.com/dono/api-pedidos/pull/1",
  ...extra,
});

let raiz: Root | null = null;
let recipiente: HTMLElement;

beforeEach(() => {
  servidor.agentes = ["alba", "tula", "faina", "nuno"].map((id) => agente(id));
  servidor.pendentes = [pedido("a1", "npm test -- --watch=false")];
  servidor.sessoes = SESSOES;
  servidor.github = { itens: [], atualizadoEm: null };
  servidor.conexoes = [conexao("hooks-claude-code"), conexao("github")];
  servidor.provedores = [PROVEDOR];
  servidor.acordar = async () => [];
  servidor.falhasAtalhos = {};
  pedir.mockClear();
  chamadasCasca.length = 0;
  mandados.length = 0;
  casca.areaAberta = null;
});

afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  recipiente?.remove();
  ouvintes.clear();
});

async function montar() {
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
  await act(async () => raiz!.render(<Painel />));
}

async function abrir(area: string) {
  await act(async () => eventosCasca.get("painel:area")?.({ payload: area }));
}

function avisar(evento: string, dados: unknown) {
  act(() => ouvintes.get(evento)?.forEach((fn) => fn(dados)));
}

const cartoes = () => [...recipiente.querySelectorAll<HTMLElement>(".aprovacao")];
const botaoCom = (dentro: ParentNode, texto: string) =>
  [...dentro.querySelectorAll("button")].find((b) => b.textContent === texto)!;
const linhaDo = (id: string) => recipiente.querySelector<HTMLElement>(`.time-linha[data-agente="${id}"]`)!;

describe("painel: a área que a casca abriu antes de ele ouvir", () => {
  it("ao montar, pergunta a área já aberta, desenha e confirma com painel_pronto", async () => {
    casca.areaAberta = "agentes";
    await montar();
    await vi.waitFor(() => expect(cartoes()).toHaveLength(1));
    expect(recipiente.querySelector("main")?.getAttribute("aria-label")).toBe("Painel Agentes");
    await vi.waitFor(() =>
      expect(chamadasCasca).toContainEqual({ comando: "painel_pronto", args: { area: "agentes" } }),
    );
  });

  it("fechado, nada abre até o painel:area", async () => {
    await montar();
    expect(chamadasCasca.map((c) => c.comando)).toContain("painel_area_atual");
    expect(cartoes()).toHaveLength(0);
    expect(chamadasCasca.map((c) => c.comando)).not.toContain("painel_pronto");
    await abrir("agentes");
    expect(cartoes()).toHaveLength(1);
  });
});

describe("painel: encostado no dock e o clique fora", () => {
  const clicarFora = () => act(async () => eventosCasca.get("painel:clique-fora")?.({ payload: null }));
  const fechou = () => chamadasCasca.some((c) => c.comando === "painel_fechar");

  it("o cartão segue a forma e o lado do dock, ao vivo (a folga vai para o lado de fora)", async () => {
    await montar();
    const main = recipiente.querySelector("main")!;
    await vi.waitFor(() => expect(main.dataset.forma).toBe("colada"));
    expect(main.dataset.lado).toBe("esquerda");
    await act(async () =>
      eventosCasca.get("dock:configuracao")?.({
        payload: { lado: "direita", modo: "fixo", forma: "flutuante" },
      }),
    );
    expect(main.dataset.forma).toBe("flutuante");
    expect(main.dataset.lado).toBe("direita");
  });

  it("clique em outro app ou na área de trabalho fecha o painel", async () => {
    servidor.pendentes = [];
    await montar();
    await abrir("agentes");
    expect(fechou()).toBe(false);
    await clicarFora();
    expect(fechou()).toBe(true);
  });

  it("com um pedido esperando a resposta, o clique fora não fecha; respondido, fecha", async () => {
    await montar();
    await abrir("agentes");
    expect(cartoes()).toHaveLength(1);
    await clicarFora();
    expect(fechou()).toBe(false);
    // A resposta a caminho também segura: o pedido ainda não valeu.
    await act(async () => botaoCom(cartoes()[0]!, "Permitir").click());
    await clicarFora();
    expect(fechou()).toBe(false);
    avisar("aprovacoes.mudou", pedido("a1", "npm test -- --watch=false", { estado: "aprovada" }));
    await clicarFora();
    expect(fechou()).toBe(true);
  });

  it("nas Finanças, só o Importar extrato pelo diálogo, sem alvo nem convite a soltar, e o clique fora fecha", async () => {
    servidor.pendentes = [];
    await montar();
    await abrir("financas");
    expect(botaoCom(recipiente, "Importar extrato")).toBeDefined();
    expect(recipiente.querySelector(".alvo-arquivo")).toBeNull();
    expect(recipiente.textContent).not.toMatch(/solte|soltar|arraste/i);
    // A janela do painel não recebe o arquivo solto: nem se inscreve no arrastar.
    expect(soltura.ouvinte).toBeNull();
    await clicarFora();
    expect(fechou()).toBe(true);
  });

  it("nas Finanças, o extrato escolhido vai à importação do Sistema e não fica na abertura seguinte", async () => {
    await montar();
    await abrir("financas");
    await act(async () => botaoCom(recipiente, "Importar extrato").click());
    expect(pedir).toHaveBeenCalledWith("arquivos.autorizar", {
      caminho: "C:/Users/eu/extrato.ofx",
      finalidade: "extrato",
    });
    // Só a autorização viaja ao Sistema, que abre a importação; o painel fecha.
    expect(mandados).toEqual([
      {
        janela: "sistema",
        evento: "financas:extrato",
        dados: expect.objectContaining({ id: "5f0c9a52-7d1e-4c43-9b8e-2a6f0d1c3b47", nome: "extrato.ofx" }),
      },
    ]);
    expect(chamadasCasca).toContainEqual({ comando: "sistema_abrir", args: { area: "financas/importar" } });
    expect(chamadasCasca.map((c) => c.comando)).toContain("painel_fechar");
    expect(recipiente.querySelector(".alvo-arquivo-estado")?.textContent).toBe("extrato.ofx recebido, 2 KB.");
    await abrir("financas");
    expect(botaoCom(recipiente, "Importar extrato")).toBeDefined();
    expect(recipiente.querySelector(".alvo-arquivo-estado")).toBeNull();
  });

  it("nas Finanças, com o diálogo de arquivo aberto o clique fora não fecha, e o recebido aparece", async () => {
    servidor.pendentes = [];
    let escolher: (caminho: string | null) => void = () => {};
    vi.mocked(dialogo.open).mockImplementationOnce(
      () => new Promise<string | null>((resolver) => (escolher = resolver)),
    );
    await montar();
    await abrir("financas");
    await act(async () => botaoCom(recipiente, "Importar extrato").click());
    await clicarFora();
    expect(fechou()).toBe(false);
    await act(async () => escolher("C:/Users/eu/extrato.ofx"));
    expect(recipiente.querySelector(".alvo-arquivo-estado")?.textContent).toBe("extrato.ofx recebido, 2 KB.");
    // Arquivo conferido, o clique fora volta a fechar.
    await clicarFora();
    expect(fechou()).toBe(true);
  });

  it("nas Finanças, diálogo cancelado: o clique fora volta a fechar", async () => {
    servidor.pendentes = [];
    vi.mocked(dialogo.open).mockResolvedValueOnce(null);
    await montar();
    await abrir("financas");
    await act(async () => botaoCom(recipiente, "Importar extrato").click());
    await clicarFora();
    expect(fechou()).toBe(true);
  });

  it("com o tour passando pelo painel, o clique fora não fecha", async () => {
    servidor.pendentes = [];
    await montar();
    await abrir("agentes");
    await act(async () => eventosCasca.get("tour:parada")?.({ payload: 2 }));
    await clicarFora();
    expect(fechou()).toBe(false);
    await act(async () => eventosCasca.get("tour:parada")?.({ payload: null }));
    await clicarFora();
    expect(fechou()).toBe(true);
  });
});

describe("painel Agentes: pedidos das sessões do terminal", () => {
  it("o pedido mostra projeto, ferramenta, esperando você e o comando inteiro em linha", async () => {
    await montar();
    await abrir("agentes");
    const [cartao] = cartoes();
    expect(cartao).toBeDefined();
    expect(cartao!.querySelector(".aprovacao-origem")?.textContent).toBe(
      "api-pedidosClaude Codeesperando você",
    );
    expect(cartao!.querySelector(".aprovacao-descricao")?.textContent).toBe("Quer rodar o comando abaixo.");
    expect(cartao!.querySelector(".aprovacao-detalhe code")?.textContent).toBe("npm test -- --watch=false");
    expect([...cartao!.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Negar",
      "Sempre neste projeto",
      "Permitir",
    ]);
    expect(auditar(recipiente)).toEqual([]);
  });

  it.each([
    ["Permitir", { decisao: "permitir" }],
    ["Negar", { decisao: "negar" }],
    ["Sempre neste projeto", { decisao: "permitir", sempre: "projeto" }],
  ])("%s manda a decisão ao serviço", async (texto, decisao) => {
    await montar();
    await abrir("agentes");
    await act(async () => botaoCom(cartoes()[0]!, texto).click());
    expect(pedir).toHaveBeenCalledWith("aprovacoes.decidir", { id: "a1", ...decisao });
  });

  it("o cartão diz o que valeu quando o aviso chega, e o alto deixa de contar o pedido", async () => {
    await montar();
    await abrir("agentes");
    expect(recipiente.querySelector(".painel-subtitulo")?.textContent).toBe("1 esperando você");
    await act(async () => botaoCom(cartoes()[0]!, "Sempre neste projeto").click());
    avisar(
      "aprovacoes.mudou",
      pedido("a1", "npm test -- --watch=false", { estado: "aprovada", regraCriadaId: "r1" }),
    );
    const [decidido] = cartoes();
    expect(decidido!.querySelector("[role=status]")?.textContent).toContain("permitido");
    expect(decidido!.querySelector(".aprovacao-origem")?.textContent).not.toContain("esperando você");
    expect(recipiente.querySelector(".painel-subtitulo")?.textContent).toBe("ninguém esperando você");
  });

  it("pedido novo entra pelo aviso; pedido de agente do Moductus não vira cartão do terminal", async () => {
    servidor.pendentes = [];
    await montar();
    await abrir("agentes");
    expect(cartoes()).toHaveLength(0);
    avisar("aprovacoes.mudou", pedido("a2", "pnpm build"));
    avisar(
      "aprovacoes.mudou",
      pedido("a3", "x", {
        fonte: "moductus",
        agenteId: "faina",
        sessaoId: null,
        descricao: "Prévia pronta: organizar 142 arquivos em Downloads",
        acao: {
          ferramenta: "arquivos.mover",
          entrada: {},
          rotulo: "Organizar 142 arquivos",
          rotuloRecusar: null,
          desfazivel: true,
        },
      }),
    );
    expect(cartoes()).toHaveLength(1);
    expect(cartoes()[0]!.querySelector("code")?.textContent).toBe("pnpm build");
  });

  it("abrir de novo relê os pendentes: o já respondido sai", async () => {
    await montar();
    await abrir("agentes");
    avisar("aprovacoes.mudou", pedido("a1", "npm test -- --watch=false", { estado: "expirada" }));
    expect(cartoes()).toHaveLength(1);
    servidor.pendentes = [];
    await abrir("agentes");
    expect(cartoes()).toHaveLength(0);
  });

  it("aviso que chega enquanto a lista está a caminho não se perde", async () => {
    let entregar!: (lista: Aprovacao[]) => void;
    servidor.pendentes = new Promise<Aprovacao[]>((pronto) => (entregar = pronto));
    await montar();
    await abrir("agentes");
    // A lista saiu antes destes avisos e volta sem eles.
    avisar("aprovacoes.mudou", pedido("a2", "pnpm build"));
    avisar("aprovacoes.mudou", pedido("a1", "npm test -- --watch=false", { estado: "aprovada" }));
    await act(async () => entregar([pedido("a1", "npm test -- --watch=false")]));
    expect(cartoes().map((c) => c.dataset.estado)).toEqual(["aprovada", "pendente"]);
    expect(cartoes()[1]!.querySelector("code")?.textContent).toBe("pnpm build");
  });

  it("sessão nova com o painel aberto: o nome do projeto chega pelo sessoes.mudou", async () => {
    servidor.pendentes = [];
    await montar();
    await abrir("agentes");
    avisar("aprovacoes.mudou", pedido("a5", "cargo test", { sessaoId: "s9" }));
    expect(cartoes()[0]!.querySelector(".sessao-projeto")?.textContent).toBe("Sem projeto");
    avisar("sessoes.mudou", {
      sessao: { ...SESSAO, id: "s9", projetoId: "p9" },
      projeto: { id: "p9", nome: "site", caminho: "V:\\site", repositorio: null, arquivado: false },
    });
    expect(cartoes()[0]!.querySelector(".sessao-projeto")?.textContent).toBe("site");
  });

  it.each([
    ["WebSearch", { query: "zod discriminatedUnion" }, "Quer usar WebSearch.", "zod discriminatedUnion"],
    [
      "mcp__docs__abrir",
      { url: "https://exemplo.dev/a" },
      "Quer usar mcp__docs__abrir.",
      "https://exemplo.dev/a",
    ],
    ["mcp__shell__rodar", { command: "make" }, "Quer usar mcp__shell__rodar.", "make"],
  ])(
    "%s: o alvo do pedido aparece inteiro, mesmo sem verbo conhecido",
    async (ferramenta, entrada, descricao, alvo) => {
      servidor.pendentes = [
        pedido("a7", "x", {
          descricao,
          acao: { ferramenta, entrada, rotulo: null, rotuloRecusar: null, desfazivel: false },
        }),
      ];
      await montar();
      await abrir("agentes");
      const [cartao] = cartoes();
      expect(cartao!.querySelector(".aprovacao-descricao")?.textContent).toBe(descricao);
      expect(cartao!.querySelector(".aprovacao-detalhe code")?.textContent).toBe(alvo);
    },
  );

  it("pedido sem regra possível mostra só Negar e Permitir", async () => {
    servidor.pendentes = [pedido("a6", "x", { admiteSempre: false })];
    await montar();
    await abrir("agentes");
    expect([...cartoes()[0]!.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Negar",
      "Permitir",
    ]);
  });

  it("a sessão sem pedido mostra o que faz agora e quantos projetos há na seção", async () => {
    await montar();
    await abrir("agentes");
    const sessao = recipiente.querySelector<HTMLElement>(".sessao-cartao")!;
    expect(sessao.querySelector(".sessao-projeto")?.textContent).toBe("moductus");
    // Ao lado do projeto só cabe o nome; onde roda vai no title e no nome acessível.
    const ferramenta = sessao.querySelector(".sessao-ferramenta");
    expect(ferramenta?.textContent).toBe("Claude Code");
    expect(ferramenta?.getAttribute("title")).toBe("Claude Code no terminal");
    expect(ferramenta?.getAttribute("aria-label")).toBe("Claude Code no terminal");
    expect(sessao.querySelector(".sessao-acao")?.textContent).toBe("Editando src-tauri/src/appbar.rs");
    expect(sessao.textContent).toContain("trabalhando");
    expect(recipiente.querySelector(".painel-secao-cabecalho span")?.textContent).toBe("2 projetos");
  });

  it("sem sessão e sem o Claude Code ligado, convida a ligar em Conexões", async () => {
    servidor.pendentes = [];
    servidor.sessoes = { projetos: [], sessoes: [] };
    servidor.conexoes = [];
    await montar();
    await abrir("agentes");
    expect(recipiente.textContent).toContain("Ligue o Claude Code em Conexões");
    await act(async () => botaoCom(recipiente, "Abrir Conexões").click());
    expect(chamadasCasca).toContainEqual({
      comando: "sistema_abrir",
      args: { area: "configuracoes/conexoes" },
    });
  });

  it("outras áreas não mostram os pedidos", async () => {
    await montar();
    await abrir("tarefas");
    expect(cartoes()).toHaveLength(0);
  });
});

describe("painel Agentes: o time", () => {
  it("cada um com status em texto, o que faz e o resumo de quem trabalha e de quem espera", async () => {
    servidor.agentes = [
      agente("alba"),
      agente("tula", { atividade: "trabalhando" }),
      agente("faina", { atividade: "esperando" }),
      agente("nuno"),
    ];
    servidor.github = { itens: [pr(412), pr(388)], atualizadoEm: INSTANTE };
    await montar();
    await abrir("agentes");
    // A Faina e a sessão do terminal esperam você.
    expect(recipiente.querySelector(".painel-subtitulo")?.textContent).toBe(
      "1 trabalhando · 2 esperando você",
    );
    expect(linhaDo("alba").querySelector(".selo")?.textContent).toBe("ocioso");
    expect(linhaDo("alba").querySelector(".time-acao")?.textContent).toBe("Cuida do seu dia");
    expect(linhaDo("tula").querySelector(".selo")?.textContent).toBe("trabalhando");
    expect(linhaDo("tula").querySelector(".time-correndo")).not.toBeNull();
    expect(linhaDo("faina").querySelector(".selo")?.textContent).toBe("esperando você");
    // O Nuno diz o que tem para você, em até duas partes: a sessão esperando e o contexto cheio.
    expect(linhaDo("nuno").querySelector(".time-acao")?.textContent).toBe(
      "1 sessão esperando você · moductus usou 84% do contexto",
    );
    expect(recipiente.querySelector(".painel-rodape")?.textContent).toBe(
      "Modelo dos agentes: Claude Code, sua assinaturaTrocar",
    );
    expect(auditar(recipiente)).toEqual([]);
  });

  it("agentes.mudou troca a linha de quem mudou", async () => {
    await montar();
    await abrir("agentes");
    avisar("agentes.mudou", agente("alba", { estado: "pausado" }));
    expect(linhaDo("alba").querySelector(".selo")?.textContent).toBe("pausado");
    expect(linhaDo("alba").querySelector(".time-acao")?.textContent).toBe("Em pausa até você retomar");
  });

  it("sem modelo, o time dorme com o convite e as sessões continuam no painel", async () => {
    servidor.agentes = ["alba", "tula", "faina", "nuno"].map((id) =>
      agente(id, { estado: "dormindo", motivoSono: "sem_modelo" }, null),
    );
    await montar();
    await abrir("agentes");
    expect(recipiente.textContent).toContain("Conecte um modelo para acordar o time");
    expect(recipiente.querySelector(".time-lista")).toBeNull();
    expect(cartoes()).toHaveLength(1);
    await act(async () => botaoCom(recipiente, "Abrir Configurações").click());
    expect(chamadasCasca).toContainEqual({
      comando: "sistema_abrir",
      args: { area: "configuracoes/modelos" },
    });
  });

  it("sem resposta de agentes.listar, diz que não sabe do time e não pede modelo", async () => {
    servidor.agentes = () => Promise.reject(new Error("recusado"));
    await montar();
    await abrir("agentes");
    expect(recipiente.textContent).toContain("Sem notícia do time agora");
    expect(recipiente.textContent).not.toContain("Conecte um modelo");
    // As sessões do terminal continuam aprováveis.
    expect(cartoes()).toHaveLength(1);
  });

  it("o atalho ao lado de Abrir no sistema é o que você configurou", async () => {
    await montar();
    await abrir("agentes");
    expect(recipiente.querySelector(".painel-abrir")?.textContent).toBe("Abrir no sistemaCtrlShiftM");
  });

  it("o atalho do Sistema recusado pelo Windows não aparece ao lado de Abrir no sistema", async () => {
    servidor.falhasAtalhos = { sistema: "O Windows não deixou registrar Ctrl+Shift+M" };
    await montar();
    await abrir("agentes");
    expect(recipiente.querySelector(".painel-abrir")?.textContent).toBe("Abrir no sistema");
    expect(recipiente.querySelector(".painel-abrir kbd.atalho")).toBeNull();
  });

  it("Abrir no sistema leva à área Agentes e fecha o painel", async () => {
    await montar();
    await abrir("agentes");
    await act(async () => recipiente.querySelector<HTMLButtonElement>(".painel-abrir")!.click());
    expect(chamadasCasca).toContainEqual({ comando: "sistema_abrir", args: { area: "agentes" } });
    expect(chamadasCasca.map((c) => c.comando)).toContain("painel_fechar");
  });
});

describe("painel Agentes: estados que pedem decisão (Estados.dc.html)", () => {
  const estados = () => [...recipiente.querySelectorAll<HTMLElement>(".estado-cartao")];

  it("time pausado pela bandeja: um cartão só, e Retomar agora retoma o time", async () => {
    servidor.agentes = ["alba", "tula", "faina", "nuno"].map((id) => agente(id, { estado: "pausado" }));
    await montar();
    await abrir("agentes");
    const [cartao] = estados();
    expect(estados()).toHaveLength(1);
    expect(cartao!.querySelector("h3")?.textContent).toBe("Time pausado até você retomar");
    expect(cartao!.querySelector(".selo")?.textContent).toBe("pausado");
    await act(async () => botaoCom(cartao!, "Retomar agora").click());
    expect(pedir).toHaveBeenCalledWith("agentes.retomar", {});
  });

  it("dois de quatro em pausa: um cartão, e Retomar agora retoma os dois, cada um", async () => {
    servidor.agentes = [
      agente("alba", { estado: "pausado" }),
      agente("tula"),
      agente("faina", { estado: "pausado" }),
      agente("nuno"),
    ];
    await montar();
    await abrir("agentes");
    const [cartao] = estados();
    expect(estados()).toHaveLength(1);
    expect(cartao!.querySelector("h3")?.textContent).toBe("Alba e Faina em pausa até você retomar");
    expect(cartao!.textContent).not.toContain("bandeja");
    await act(async () => botaoCom(cartao!, "Retomar agora").click());
    const retomadas = pedir.mock.calls.filter(([m]) => m === "agentes.retomar").map(([, d]) => d);
    expect(retomadas).toEqual([{ agenteId: "alba" }, { agenteId: "faina" }]);
  });

  it("um agente em pausa: o cartão retoma só ele", async () => {
    servidor.agentes = [agente("alba", { estado: "pausado" }), agente("tula")];
    await montar();
    await abrir("agentes");
    const [cartao] = estados();
    expect(cartao!.querySelector("h3")?.textContent).toBe("Alba em pausa até você retomar");
    await act(async () => botaoCom(cartao!, "Retomar agora").click());
    expect(pedir).toHaveBeenCalledWith("agentes.retomar", { agenteId: "alba" });
  });

  it("limite do modelo: o cartão diz de qual, leva aos Modelos e Esperar dispensa", async () => {
    servidor.agentes = [agente("nuno", { estado: "dormindo", motivoSono: "limite" })];
    await montar();
    await abrir("agentes");
    const [cartao] = estados();
    expect(cartao!.querySelector("h3")?.textContent).toBe("O limite do Claude Code acabou");
    expect(cartao!.textContent).toContain("Volto quando ele renovar.");
    await act(async () => botaoCom(cartao!, "Usar outro modelo").click());
    expect(chamadasCasca).toContainEqual({
      comando: "sistema_abrir",
      args: { area: "configuracoes/modelos" },
    });
    await act(async () => botaoCom(estados()[0]!, "Esperar").click());
    expect(estados()).toHaveLength(0);
  });

  it("erro de provedor: selo de erro, nada alterado, Tentar agora acorda e Trocar modelo leva aos Modelos", async () => {
    servidor.agentes = [agente("tula", { estado: "dormindo", motivoSono: "fora_do_ar" })];
    await montar();
    await abrir("agentes");
    const [cartao] = estados();
    expect(cartao!.querySelector("h3")?.textContent).toBe("Não consegui falar com o modelo");
    expect(cartao!.querySelector(".selo")?.textContent).toBe("erro");
    expect(cartao!.textContent).toContain(
      "O Claude Code não respondeu. Nada foi alterado; tento de novo em breve.",
    );
    expect([...cartao!.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Trocar modelo",
      "Tentar agora",
    ]);
    expect(linhaDo("tula").querySelector(".selo")?.textContent).toBe("erro");
    await act(async () => botaoCom(cartao!, "Tentar agora").click());
    expect(pedir).toHaveBeenCalledWith("agentes.acordar", { id: "tula" });
    await act(async () => botaoCom(cartao!, "Trocar modelo").click());
    expect(chamadasCasca).toContainEqual({
      comando: "sistema_abrir",
      args: { area: "configuracoes/modelos" },
    });
  });

  it("Tentar agora acorda cada um do grupo, e a recusa do serviço aparece no cartão", async () => {
    servidor.agentes = [
      agente("alba", { estado: "dormindo", motivoSono: "fora_do_ar" }),
      agente("tula", { estado: "dormindo", motivoSono: "fora_do_ar" }),
    ];
    servidor.acordar = () => Promise.reject(new RecusaDoServico("Tula espera o limite de uso renovar."));
    await montar();
    await abrir("agentes");
    const [cartao] = estados();
    await act(async () => botaoCom(cartao!, "Tentar agora").click());
    const acordados = pedir.mock.calls.filter(([m]) => m === "agentes.acordar").map(([, d]) => d);
    expect(acordados).toEqual([{ id: "alba" }, { id: "tula" }]);
    expect(cartao!.querySelector('[role="alert"]')?.textContent).toBe("Tula espera o limite de uso renovar.");
  });

  it("CLI sem login: o cartão diz como entrar, com o comando como código, e a linha fala de login", async () => {
    servidor.agentes = [agente("alba", { estado: "dormindo", motivoSono: "credencial" })];
    await montar();
    await abrir("agentes");
    const [cartao] = estados();
    expect(cartao!.querySelector("p")?.textContent).toBe(
      "O Claude Code está sem login. Entre no terminal com claude e tento de novo em breve.",
    );
    expect(cartao!.querySelector("p code")?.textContent).toBe("claude");
    expect(cartao!.textContent).not.toContain("chave");
    expect(linhaDo("alba").textContent).toContain("Claude Code sem login, tenta de novo em breve");
  });

  it("crase no nome do provedor, que o usuário escolhe, não vira código nem corta a fala", async () => {
    servidor.provedores = [{ ...PROVEDOR, nome: "Claude `trabalho`" }];
    servidor.agentes = [agente("alba", { estado: "dormindo", motivoSono: "credencial" })];
    await montar();
    await abrir("agentes");
    const [cartao] = estados();
    expect(cartao!.querySelector("p")?.textContent).toBe(
      "O Claude `trabalho` está sem login. Entre no terminal com claude e tento de novo em breve.",
    );
    expect([...cartao!.querySelectorAll("p code")].map((c) => c.textContent)).toEqual(["claude"]);
  });

  it("teto com o gasto contado: o valor como estimativa, e Liberar pede ao serviço", async () => {
    servidor.agentes = [
      {
        ...agente("nuno", { estado: "dormindo", motivoSono: "teto" }),
        tetoDiarioCentavos: 1000,
        tetoMoeda: "USD",
        gastoDeHoje: {
          microdolares: 10_000_000,
          centavos: 1000,
          cotacaoDe: null,
          limiteCentavos: 1000,
          liberarCentavos: 200,
          pedeCotacao: false,
        },
      },
    ];
    await montar();
    await abrir("agentes");
    const [cartao] = estados();
    expect(cartao!.querySelector("p")?.textContent).toBe(
      "Usei cerca de US$ 10,00 de US$ 10,00 na API, estimativa. Paro até meia-noite, a menos que você libere mais.",
    );
    expect([...cartao!.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Parar até amanhã",
      "Liberar US$ 2,00",
    ]);
    await act(async () => botaoCom(cartao!, "Liberar US$ 2,00").click());
    expect(pedir).toHaveBeenCalledWith("agentes.liberarTeto", { id: "nuno" });
    expect(auditar(recipiente)).toEqual([]);
  });

  it("teto: sem valor inventado, leva aos Modelos para mudar o teto", async () => {
    servidor.agentes = [agente("nuno", { estado: "dormindo", motivoSono: "teto" })];
    await montar();
    await abrir("agentes");
    const [cartao] = estados();
    expect(cartao!.querySelector("h3")?.textContent).toBe("Cheguei ao teto de hoje");
    expect(cartao!.textContent).not.toMatch(/US\$|R\$/);
    expect([...cartao!.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Parar até amanhã",
      "Mudar o teto",
    ]);
    expect(auditar(recipiente)).toEqual([]);
  });
});

describe("painel Dev", () => {
  it("sessões com o contexto, aviso a partir de 80%, e os PRs com o selo do que precisa de você", async () => {
    servidor.github = {
      itens: [
        pr(412),
        pr(57, { meuPapel: "autor", precisaDeMim: false, ciEstado: "falhou", repositorio: "dono/site" }),
        pr(12, { meuPapel: "autor", precisaDeMim: false, ciEstado: "passou", repositorio: "dono/moductus" }),
        pr(9, { tipo: "issue", meuPapel: "atribuido" }),
      ],
      atualizadoEm: INSTANTE,
    };
    await montar();
    await abrir("dev");
    expect(recipiente.querySelector("h1")?.textContent).toBe("Dev");
    expect(recipiente.querySelector(".painel-subtitulo")?.textContent).toBe(
      "Nuno · 2 sessões, 1 PR esperando você",
    );
    const sessoes = [...recipiente.querySelectorAll<HTMLElement>(".sessao-cartao")];
    expect(sessoes.map((s) => s.querySelector(".sessao-projeto")?.textContent)).toEqual([
      "api-pedidos",
      "moductus",
    ]);
    expect(sessoes[0]!.querySelector(".sessao-numero")?.textContent).toBe("não sei do contexto");
    expect(sessoes[1]!.dataset.alto).toBe("true");
    expect(sessoes[1]!.querySelector(".sessao-numero")?.textContent).toBe("84% do contexto");
    expect(sessoes[1]!.querySelector(".sessao-acao")?.textContent).toBe(
      "Contexto quase cheio. Vale compactar no terminal.",
    );
    const prs = [...recipiente.querySelectorAll<HTMLElement>(".pr-linha")];
    expect(
      prs.map((p) => [p.querySelector(".selo")?.textContent, p.querySelector(".pr-meta")?.textContent]),
    ).toEqual([
      ["review", "api-pedidos #412"],
      ["CI falhou", "site #57 · seu"],
      ["CI passou", "moductus #12 · seu"],
    ]);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("GitHub em erro: diz o que o serviço disse e mostra o que está no cache", async () => {
    servidor.conexoes = [
      conexao("hooks-claude-code"),
      { ...conexao("github", "erro"), ultimoErro: "Rode gh auth login de novo." },
    ];
    servidor.github = { itens: [pr(412)], atualizadoEm: INSTANTE };
    await montar();
    await abrir("dev");
    expect(recipiente.querySelector("[role=alert]")?.textContent).toBe("Rode gh auth login de novo.");
    expect(recipiente.textContent).not.toContain("Conecte o GitHub");
    expect(recipiente.querySelectorAll(".pr-linha")).toHaveLength(1);
  });

  it("enquanto o GitHub e as sessões não respondem, diz que está lendo, sem convidar a conectar", async () => {
    servidor.github = new Promise(() => {}) as unknown as SituacaoGithub;
    servidor.sessoes = new Promise(() => {}) as unknown as ListaSessoes;
    await montar();
    await abrir("dev");
    expect(recipiente.textContent).toContain("Lendo o GitHub.");
    expect(recipiente.textContent).toContain("Lendo as sessões.");
    expect(recipiente.textContent).not.toContain("Conecte o GitHub");
    expect(recipiente.textContent).not.toContain("Ligue o Claude Code");
  });

  it("sem o GitHub ligado, a seção de PRs convida a conectar", async () => {
    servidor.conexoes = [conexao("hooks-claude-code"), conexao("github", "desligada")];
    await montar();
    await abrir("dev");
    expect(recipiente.textContent).toContain("Conecte o GitHub para ver PRs, CI e issues aqui.");
    expect(recipiente.querySelector(".pr-linha")).toBeNull();
  });
});
