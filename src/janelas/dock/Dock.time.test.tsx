// @vitest-environment happy-dom
import type { Agente, ContagensAreas, Notificacao, Provedor, SituacaoAgente } from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/*
 * O time do dock seguindo o runtime. A casca responde como na fase 1 e o canal é trocado por um
 * serviço de mentira: `agentes.listar` responde o que o teste mandar e `agentes.mudou` é
 * disparado à mão.
 */
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (comando: string) => {
    if (comando === "servico_estado") return { estado: "pronto", porta: 1, token: "t" };
    if (comando === "dock_configuracao") return { lado: "esquerda", modo: "fixo", forma: "colada" };
    return undefined;
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));

const ZERO: ContagensAreas = {
  tarefasPendentes: 0,
  lembretesAtrasados: 0,
  sessoesEsperando: 0,
  devPrecisando: 0,
  financasVencendo: 0,
};

const canal: {
  estado: EstadoConexao;
  lista: () => Promise<Agente[]>;
  naoVistas: () => Promise<Notificacao[]>;
  contagens: () => Promise<ContagensAreas>;
  provedores: () => Promise<Provedor[]>;
} = {
  estado: "conectado",
  lista: async () => [],
  naoVistas: async () => [],
  contagens: async () => ZERO,
  provedores: async () => [],
};
const ouvintes = new Map<string, Set<(dados: unknown) => void>>();

vi.mock("../../servico/conexao.ts", () => ({
  useCanal: () => canal.estado,
  servico: {
    ouvir: (nome: string, fn: (dados: unknown) => void) => {
      if (!ouvintes.has(nome)) ouvintes.set(nome, new Set());
      ouvintes.get(nome)!.add(fn);
      return () => ouvintes.get(nome)?.delete(fn);
    },
    pedir: vi.fn(async (metodo: string) => {
      if (metodo === "agentes.listar") return canal.lista();
      if (metodo === "notificacoes.naoVistas") return canal.naoVistas();
      if (metodo === "notificacoes.marcarVistas") return [];
      if (metodo === "areas.contagens") return canal.contagens();
      if (metodo === "provedores.listar") return canal.provedores();
      throw new Error(`método ${metodo} sem atendente`);
    }),
  },
}));

const { Dock, CONVITE_AGENTES } = await import("./Dock.tsx");
const { juntarSituacoes } = await import("../../servico/time.ts");
const { servico } = await import("../../servico/conexao.ts");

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
  provedorId: string | null = null,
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

let raiz: Root | null = null;
let recipiente: HTMLElement;

async function montar() {
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
  await act(async () => raiz!.render(<Dock />));
}

/** Expressão e rótulo de cada cabeça do dock, na ordem do time. */
const cabecas = () =>
  [...recipiente.querySelectorAll<HTMLButtonElement>(".dock-agente")].map((b) => ({
    expressao: b.querySelector<SVGElement>(".personagem")!.dataset.estado,
    rotulo: b.getAttribute("aria-label"),
  }));

beforeEach(() => {
  ouvintes.clear();
  canal.estado = "conectado";
  canal.lista = async () => [];
  canal.naoVistas = async () => [];
  canal.contagens = async () => ZERO;
  canal.provedores = async () => [];
  vi.mocked(servico.pedir).mockClear();
});

afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  recipiente?.remove();
});

describe("time do dock ligado ao estado do serviço", () => {
  it("a lista do serviço desenha cada um no seu estado, com o status no rótulo", async () => {
    canal.lista = async () => [
      agente("alba"),
      agente("tula", { atividade: "trabalhando" }),
      agente("faina", { atividade: "esperando" }),
      agente("nuno", { estado: "dormindo", motivoSono: "teto" }),
    ];
    await montar();
    expect(cabecas()).toEqual([
      { expressao: "ocioso", rotulo: "Alba, ocioso" },
      { expressao: "trabalhando", rotulo: "Tula, trabalhando" },
      { expressao: "esperando", rotulo: "Faina, esperando você" },
      { expressao: "erro", rotulo: "Nuno, parado. Chegou ao teto de hoje" },
    ]);
    // O anel segue o tom do status: teto tem cara preocupada, mas anel de aviso, não o vermelho.
    const molduras = [...recipiente.querySelectorAll<HTMLElement>(".personagem-moldura")];
    expect(molduras.map((m) => m.dataset.tom)).toEqual(["nenhuma", "sucesso", "aviso", "aviso"]);
  });

  it("erro de provedor é o único anel vermelho", async () => {
    canal.lista = async () => [agente("tula", { atividade: "erro" })];
    await montar();
    const tula = recipiente.querySelector<HTMLElement>('[data-agente="tula"] .personagem-moldura')!;
    expect(tula.dataset.tom).toBe("perigo");
  });

  it("agentes.mudou troca só a cabeça de quem mudou", async () => {
    canal.lista = async () => ["alba", "tula", "faina", "nuno"].map((id) => agente(id));
    await montar();
    await act(async () => {
      ouvintes.get("agentes.mudou")?.forEach((fn) => fn(agente("nuno", { atividade: "trabalhando" })));
    });
    expect(cabecas().map((c) => c.expressao)).toEqual(["ocioso", "ocioso", "ocioso", "trabalhando"]);
    await act(async () => {
      ouvintes.get("agentes.mudou")?.forEach((fn) => fn(agente("nuno", { estado: "pausado" })));
    });
    expect(cabecas()[3]).toEqual({ expressao: "dormindo", rotulo: "Nuno, pausado" });
  });

  it("sem modelo, dormem com o convite de sempre", async () => {
    canal.lista = async () =>
      ["alba", "tula", "faina", "nuno"].map((id) =>
        agente(id, { estado: "dormindo", motivoSono: "sem_modelo" }),
      );
    await montar();
    for (const c of cabecas()) {
      expect(c.expressao).toBe("dormindo");
      expect(c.rotulo).toMatch(new RegExp(`, dormindo\\. ${CONVITE_AGENTES}$`));
    }
  });

  it("serviço sem atendente para agentes.listar: o time segue dormindo, como na fase 1", async () => {
    canal.lista = async () => {
      throw new Error("método agentes.listar sem atendente");
    };
    await montar();
    expect(cabecas()).toEqual(
      ["Alba", "Tula", "Faina", "Nuno"].map((nome) => ({
        expressao: "dormindo",
        rotulo: `${nome}, dormindo. ${CONVITE_AGENTES}`,
      })),
    );
  });

  it("canal caído: ninguém aparece trabalhando", async () => {
    canal.lista = async () => [agente("tula", { atividade: "trabalhando" })];
    await montar();
    expect(cabecas()[1]!.expressao).toBe("trabalhando");
    canal.estado = "desconectado";
    await act(async () => raiz!.render(<Dock />));
    expect(cabecas().every((c) => c.expressao === "dormindo")).toBe(true);
  });

  it("ao reconectar sem resposta da lista, não volta a situação da conexão anterior", async () => {
    canal.lista = async () => [agente("tula", { atividade: "trabalhando" })];
    await montar();
    expect(cabecas()[1]!.expressao).toBe("trabalhando");
    canal.estado = "desconectado";
    await act(async () => raiz!.render(<Dock />));
    canal.lista = async () => {
      throw new Error("conexão caiu");
    };
    canal.estado = "conectado";
    await act(async () => raiz!.render(<Dock />));
    expect(cabecas().every((c) => c.expressao === "dormindo")).toBe(true);
  });

  it("a lista falhando depois de uma mudança já recebida limpa o que se sabia", async () => {
    let falhar!: (e: Error) => void;
    canal.lista = () => new Promise<Agente[]>((_, rejeitar) => (falhar = rejeitar));
    await montar();
    await act(async () => {
      ouvintes.get("agentes.mudou")?.forEach((fn) => fn(agente("nuno", { atividade: "trabalhando" })));
    });
    expect(cabecas()[3]!.expressao).toBe("trabalhando");
    await act(async () => falhar(new Error("resposta fora do contrato em agentes.listar")));
    expect(cabecas()[3]!.expressao).toBe("dormindo");
  });
});

describe("juntarSituacoes", () => {
  it("guarda só os quatro de fábrica e substitui o que já se sabia de cada um", () => {
    const antes = juntarSituacoes({}, [agente("alba"), agente("agente-meu-01J")]);
    expect(Object.keys(antes)).toEqual(["alba"]);
    const depois = juntarSituacoes(antes, [agente("alba", { atividade: "erro" })]);
    expect(depois.alba?.atividade).toBe("erro");
    expect(antes.alba?.atividade).toBe("ocioso");
  });
});

function aviso(id: string, agenteId: string | null): Notificacao {
  return {
    id,
    agenteId,
    tipo: "aprovacao",
    titulo: "Claude Code pede permissão",
    corpo: null,
    referencia: `aprovacao:${id}`,
    canal: "ambos",
    criadoEm: "2026-10-09T12:00:00.000Z",
    vistaEm: null,
  };
}

/** Os agentes com ponto de aviso, na ordem do time. */
const comPonto = () =>
  [...recipiente.querySelectorAll<HTMLElement>(".dock-agente")]
    .filter((b) => b.querySelector("[data-ponto]"))
    .map((b) => b.dataset.agente);

describe("ponto de aviso no dock", () => {
  it("quem tem aviso não visto ganha o ponto e o número no rótulo", async () => {
    canal.lista = async () => ["alba", "tula", "faina", "nuno"].map((id) => agente(id));
    canal.naoVistas = async () => [
      aviso("a", "nuno"),
      aviso("b", "nuno"),
      aviso("c", "alba"),
      aviso("d", null),
    ];
    await montar();
    expect(comPonto()).toEqual(["alba", "nuno"]);
    expect(cabecas()[3]!.rotulo).toBe("Nuno, ocioso. 2 avisos novos");
    expect(cabecas()[0]!.rotulo).toBe("Alba, ocioso. 1 aviso novo");
    expect(cabecas()[1]!.rotulo).toBe("Tula, ocioso");
  });

  it("a lista nova do serviço troca os pontos; abrir o agente marca os dele como vistos", async () => {
    await montar();
    expect(comPonto()).toEqual([]);
    await act(async () => {
      ouvintes.get("notificacoes.naoVistas")?.forEach((fn) => fn([aviso("a", "faina")]));
    });
    expect(comPonto()).toEqual(["faina"]);
    await act(async () => recipiente.querySelector<HTMLButtonElement>('[data-agente="faina"]')!.click());
    expect(servico.pedir).toHaveBeenCalledWith("notificacoes.marcarVistas", { agenteId: "faina" });
    await act(async () => {
      ouvintes.get("notificacoes.naoVistas")?.forEach((fn) => fn([]));
    });
    expect(comPonto()).toEqual([]);
  });

  it("canal caído: nenhum ponto", async () => {
    canal.naoVistas = async () => [aviso("a", "nuno")];
    await montar();
    expect(comPonto()).toEqual(["nuno"]);
    canal.estado = "desconectado";
    await act(async () => raiz!.render(<Dock />));
    expect(comPonto()).toEqual([]);
  });
});

describe("estados e sessões no dock (Estados.dc.html, Dock.dc.html)", () => {
  const tomDoPonto = (id: string) =>
    recipiente.querySelector<HTMLElement>(`[data-agente="${id}"] [data-ponto]`)?.dataset.tom ?? null;

  it("erro de provedor ganha ponto vermelho; teto, amarelo; limite e pausa, nenhum", async () => {
    canal.lista = async () => [
      agente("alba", { estado: "dormindo", motivoSono: "limite" }),
      agente("tula", { estado: "dormindo", motivoSono: "fora_do_ar" }),
      agente("faina", { estado: "pausado" }),
      agente("nuno", { estado: "dormindo", motivoSono: "teto" }),
    ];
    await montar();
    expect(["alba", "tula", "faina", "nuno"].map(tomDoPonto)).toEqual([null, "perigo", null, "aviso"]);
    expect(cabecas()[0]!.rotulo).toBe("Alba, dormindo. Volta quando o limite renovar");
    expect(cabecas()[1]).toEqual({
      expressao: "erro",
      rotulo: "Tula, erro. Modelo fora do ar, tenta de novo em breve",
    });
  });

  it("no teto, a dica diz o gasto e o limite como estimativa, e acompanha agentes.mudou", async () => {
    const noTeto = (centavos: number): Agente => ({
      ...agente("nuno", { estado: "dormindo", motivoSono: "teto" }),
      tetoDiarioCentavos: 1000,
      gastoDeHoje: {
        microdolares: 2_000_000,
        centavos,
        cotacaoDe: "2026-10-16",
        limiteCentavos: 1000,
        liberarCentavos: 200,
        pedeCotacao: false,
      },
    });
    canal.lista = async () => [noTeto(1000)];
    await montar();
    const nuno = () => recipiente.querySelector<HTMLButtonElement>('[data-agente="nuno"]')!;
    expect(nuno().getAttribute("aria-label")).toBe(
      "Nuno, parado. Chegou ao teto de hoje: ≈ R$ 10,00 de R$ 10,00, estimativa pela cotação de 16/10",
    );
    expect(nuno().title).toBe(nuno().getAttribute("aria-label"));
    await act(async () => {
      ouvintes.get("agentes.mudou")?.forEach((fn) => fn(noTeto(1050)));
    });
    expect(nuno().getAttribute("aria-label")).toContain("≈ R$ 10,50 de R$ 10,00");
  });

  it("ocioso tem olhos abertos e nenhum z; só quem dorme ou está em pausa tem", async () => {
    canal.lista = async () => [
      agente("alba"),
      agente("tula", { estado: "pausado" }),
      agente("faina"),
      agente("nuno"),
    ];
    await montar();
    const comZ = [...recipiente.querySelectorAll<HTMLElement>(".dock-agente")]
      .filter((b) => b.querySelector("[data-zz]"))
      .map((b) => b.dataset.agente);
    expect(comZ).toEqual(["tula"]);
    expect(cabecas()[2]).toEqual({ expressao: "ocioso", rotulo: "Faina, ocioso" });
    expect(cabecas()[3]).toEqual({ expressao: "ocioso", rotulo: "Nuno, ocioso" });
  });

  it("credencial recusada num CLI é falta de login; numa API, a chave", async () => {
    const provedor = (id: string, nome: string, tipo: Provedor["tipo"]): Provedor => ({
      id,
      tipo,
      nome,
      modelo: null,
      baseUrl: null,
      temChave: tipo === "openai",
      testadoEm: null,
    });
    canal.lista = async () => [
      agente("alba", { estado: "dormindo", motivoSono: "credencial" }, "cli"),
      agente("tula", { estado: "dormindo", motivoSono: "credencial" }, "api"),
    ];
    canal.provedores = async () => [
      provedor("cli", "Claude Code", "claude-cli"),
      provedor("api", "OpenAI", "openai"),
    ];
    await montar();
    expect(cabecas()[0]!.rotulo).toBe("Alba, erro. Claude Code sem login, tenta de novo em breve");
    expect(cabecas()[1]!.rotulo).toBe("Tula, erro. Chave do modelo recusada, tenta de novo em breve");
  });

  it("a hora da nova tentativa chega com o agente ainda em erro: o rótulo não promete o passado", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      vi.setSystemTime(new Date(2026, 9, 10, 1, 12, 40));
      const dormeAte = new Date(2026, 9, 10, 1, 13, 20).toISOString();
      canal.lista = async () => [agente("alba", { estado: "dormindo", motivoSono: "fora_do_ar", dormeAte })];
      await montar();
      expect(cabecas()[0]!.rotulo).toBe("Alba, erro. Modelo fora do ar, tenta de novo às 01:13");
      // O relógio do dock vira para 01:13: "às 01:13" já soaria passado, mesmo 20 s antes da hora.
      await act(async () => vi.advanceTimersByTime(20_000));
      expect(cabecas()[0]!.rotulo).toBe("Alba, erro. Modelo fora do ar, tentando de novo");
      // Passou da hora e o serviço ainda não mandou notícia: continua "tentando", sem hora velha.
      await act(async () => vi.advanceTimersByTime(5 * 60_000));
      expect(cabecas()[0]!.rotulo).toBe("Alba, erro. Modelo fora do ar, tentando de novo");
      // O serviço tentou, falhou de novo e deu a próxima hora: o rótulo diz a nova.
      const proxima = new Date(2026, 9, 10, 1, 20).toISOString();
      await act(async () => {
        ouvintes
          .get("agentes.mudou")
          ?.forEach((fn) =>
            fn(agente("alba", { estado: "dormindo", motivoSono: "fora_do_ar", dormeAte: proxima })),
          );
      });
      expect(cabecas()[0]!.rotulo).toBe("Alba, erro. Modelo fora do ar, tenta de novo às 01:20");
    } finally {
      vi.useRealTimers();
    }
  });

  it("sessão do terminal esperando você: o Nuno ganha o ponto e diz no rótulo", async () => {
    canal.lista = async () => ["alba", "tula", "faina", "nuno"].map((id) => agente(id));
    canal.contagens = async () => ({ ...ZERO, sessoesEsperando: 1 });
    await montar();
    expect(comPonto()).toEqual(["nuno"]);
    expect(cabecas()[3]!.rotulo).toBe("Nuno, ocioso. 1 sessão esperando você");
    // Decidido o pedido, o serviço reconta e o ponto sai.
    await act(async () => {
      ouvintes.get("areas.contagens")?.forEach((fn) => fn(ZERO));
    });
    expect(comPonto()).toEqual([]);
  });
});

describe("badges das áreas (Dock.dc.html), contados no serviço", () => {
  const botao = (area: string) => recipiente.querySelector<HTMLElement>(`[data-area="${area}"]`)!;

  it("Tarefas e Dev mostram o número; o leitor de tela ouve o nome com a contagem", async () => {
    canal.contagens = async () => ({ ...ZERO, tarefasPendentes: 4, devPrecisando: 22 });
    await montar();
    expect(botao("tarefas").querySelector('.contagem [aria-hidden="true"]')?.textContent).toBe("4");
    expect(botao("tarefas").getAttribute("aria-label")).toBe("Tarefas, 4 tarefas pendentes");
    expect(botao("dev").querySelector(".contagem .so-leitor")?.textContent).toBe("22 avisos de dev");
    expect(botao("dev").getAttribute("aria-label")).toBe("Dev, 22 avisos de dev");
  });

  it("concluir uma tarefa: o aviso do serviço troca o número, e zero tira o badge", async () => {
    canal.contagens = async () => ({ ...ZERO, tarefasPendentes: 2 });
    await montar();
    await act(async () => {
      ouvintes.get("areas.contagens")?.forEach((fn) => fn({ ...ZERO, tarefasPendentes: 1 }));
    });
    expect(botao("tarefas").getAttribute("aria-label")).toBe("Tarefas, 1 tarefa pendente");
    await act(async () => {
      ouvintes.get("areas.contagens")?.forEach((fn) => fn(ZERO));
    });
    expect(botao("tarefas").querySelector(".contagem")).toBeNull();
    expect(botao("tarefas").getAttribute("aria-label")).toBe("Tarefas");
  });

  it("Finanças conta o que vence em até 3 dias; lançar ou pagar reconta no serviço e o número troca", async () => {
    canal.contagens = async () => ({ ...ZERO, financasVencendo: 2 });
    await montar();
    expect(botao("financas").querySelector('.contagem [aria-hidden="true"]')?.textContent).toBe("2");
    expect(botao("financas").getAttribute("aria-label")).toBe("Finanças, 2 contas vencendo");
    // A fatura paga sai da conta: o serviço manda o areas.contagens junto do financas.mudou.
    await act(async () => {
      ouvintes.get("areas.contagens")?.forEach((fn) => fn({ ...ZERO, financasVencendo: 1 }));
    });
    expect(botao("financas").getAttribute("aria-label")).toBe("Finanças, 1 conta vencendo");
    await act(async () => {
      ouvintes.get("areas.contagens")?.forEach((fn) => fn(ZERO));
    });
    expect(botao("financas").querySelector(".contagem")).toBeNull();
  });

  it("canal caído ou serviço sem a contagem: nenhum badge", async () => {
    canal.contagens = async () => ({ ...ZERO, tarefasPendentes: 3 });
    await montar();
    expect(botao("tarefas").querySelector(".contagem")).not.toBeNull();
    canal.estado = "desconectado";
    await act(async () => raiz!.render(<Dock />));
    expect(recipiente.querySelector(".contagem")).toBeNull();
    canal.contagens = async () => {
      throw new Error("método areas.contagens sem atendente");
    };
    canal.estado = "conectado";
    await act(async () => raiz!.render(<Dock />));
    expect(recipiente.querySelector(".contagem")).toBeNull();
  });
});
