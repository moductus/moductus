// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EstadoMidia } from "../../nativo/eventos.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A casca não existe no teste: invoke responde como ela e os eventos são disparados à mão.
const chamadas: { comando: string; args: unknown }[] = [];
const estado: { midia: EstadoMidia | null; mic: boolean | null } = { midia: null, mic: false };
const ouvintes = new Map<string, Set<(e: { payload: unknown }) => void>>();

// O arrastar e soltar do alvo das Finanças: nada é solto nestes testes.
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: () => Promise.resolve(() => undefined) }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (comando: string, args?: unknown) => {
    chamadas.push({ comando, args });
    switch (comando) {
      case "midia_estado":
        return estado.midia;
      case "mic_estado":
        return estado.mic;
      case "awake_estado":
        return false;
      case "servico_estado":
        return { estado: "iniciando" };
      case "dock_configuracao":
        return { lado: "esquerda", modo: "fixo", forma: "colada" };
      default:
        return undefined;
    }
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (evento: string, fn: (e: { payload: unknown }) => void) => {
    if (!ouvintes.has(evento)) ouvintes.set(evento, new Set());
    ouvintes.get(evento)!.add(fn);
    return () => ouvintes.get(evento)?.delete(fn);
  }),
  // O que uma janela emite chega a todas, como na casca.
  emit: vi.fn(async (evento: string, payload: unknown) => {
    emitidos.push([evento, payload]);
    ouvintes.get(evento)?.forEach((fn) => fn({ payload }));
  }),
}));
const emitidos: [string, unknown][] = [];
// O selo do modo privacidade desliga pela configuração: o pedido fica anotado.
const privacidade = vi.hoisted(() => ({ definir: [] as boolean[] }));
vi.mock("../../servico/privacidade.ts", () => ({
  definirPrivacidade: (ativo: boolean) => {
    privacidade.definir.push(ativo);
    return Promise.resolve();
  },
}));
// O atalho do Sistema chega já sem a combinação recusada (useAtalhoDoSistema, painel/dados.ts);
// sem canal, como aqui, fica null.
const atalhoSistema = vi.hoisted(() => ({ valor: null as string | null }));
vi.mock("../painel/dados.ts", async (original) => ({
  ...(await original<typeof import("../painel/dados.ts")>()),
  useAtalhoDoSistema: () => atalhoSistema.valor,
}));

const { Dock, CONVITE_AGENTES } = await import("./Dock.tsx");
const { AtalhoPrivacidadeContexto, PrivacidadeContexto } = await import("../../componentes/privacidade.ts");
const { Painel } = await import("../painel/Painel.tsx");
const { formatarHora } = await import("../../componentes/personagem/quando.ts");
const { proximoIndice } = await import("./navegacao.ts");
const { auditar, marcos } = await import("../../teste/acessibilidade.ts");

let raiz: Root | null = null;
let recipiente: HTMLElement;

/** Monta e deixa as promessas do invoke e do listen resolverem. */
async function montar(no: ReactNode) {
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
  await act(async () => raiz!.render(no));
  return recipiente;
}

async function emitir(evento: string, payload: unknown) {
  await act(async () => ouvintes.get(evento)?.forEach((fn) => fn({ payload })));
}

function teclar(tecla: string, shift = false) {
  const alvo = (document.activeElement as HTMLElement | null) ?? document.body;
  act(() => {
    alvo.dispatchEvent(new KeyboardEvent("keydown", { key: tecla, shiftKey: shift, bubbles: true }));
  });
}

const rotulos = (el: ParentNode) =>
  Array.from(el.querySelectorAll("button")).map((b) => b.getAttribute("aria-label"));
const focado = () => document.activeElement?.getAttribute("aria-label");

beforeEach(() => {
  chamadas.length = 0;
  emitidos.length = 0;
  ouvintes.clear();
  estado.midia = null;
  estado.mic = false;
  privacidade.definir.length = 0;
  atalhoSistema.valor = null;
});

afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  recipiente?.remove();
  vi.useRealTimers();
});

const MIDIA: EstadoMidia = {
  app: "Spotify",
  titulo: "Faixa",
  artista: "Artista",
  tocando: true,
  pode_anterior: true,
  pode_proxima: true,
  capa: null,
};

describe("Dock", () => {
  it("segue a ordem do canvas: marca, sete áreas, o time, controles e relógio", async () => {
    estado.midia = MIDIA;
    const el = await montar(<Dock />);
    const nav = el.querySelector("nav")!;
    expect(rotulos(nav)).toEqual([
      "Abrir o Sistema",
      "Hoje",
      "Tarefas",
      "Foco",
      "Finanças",
      "Dev",
      "Notas",
      "Arquivos",
      `Alba, dormindo. ${CONVITE_AGENTES}`,
      `Tula, dormindo. ${CONVITE_AGENTES}`,
      `Faina, dormindo. ${CONVITE_AGENTES}`,
      `Nuno, dormindo. ${CONVITE_AGENTES}`,
      "Pausar Faixa",
      "Microfone mudo",
      "Manter acordado",
    ]);
    // Divisores em volta do time; espaçador antes da mídia; relógio por último, antes do estado.
    const filhos = Array.from(nav.children).map((c) => c.className.split(" ").pop());
    expect(filhos.indexOf("dock-agentes")).toBe(filhos.indexOf("dock-divisor") + 1);
    expect(filhos.lastIndexOf("dock-divisor")).toBe(filhos.indexOf("dock-agentes") + 1);
    expect(filhos.indexOf("dock-espaco")).toBe(filhos.lastIndexOf("dock-divisor") + 1);
    expect(filhos.slice(-2)).toEqual(["dock-relogio", "dock-estado"]);
    // Todo botão tem nome acessível.
    expect(rotulos(nav).every((r) => r && r.length > 0)).toBe(true);
  });

  it("a dica da marca diz o atalho do Sistema que vale; sem ele (recusado pelo Windows), sem tecla", async () => {
    atalhoSistema.valor = "Ctrl+Alt+Space";
    let el = await montar(<Dock />);
    expect(el.querySelector(".dock-marca")!.getAttribute("title")).toBe("Abrir o Sistema (Ctrl+Alt+Espaço)");
    act(() => raiz?.unmount());
    recipiente.remove();

    atalhoSistema.valor = "";
    el = await montar(<Dock />);
    expect(el.querySelector(".dock-marca")!.getAttribute("title")).toBe("Abrir o Sistema");
  });

  /** O dock como o ComTema monta, com o modo ligado e o atalho da configuração. */
  const comPrivacidade = (atalho: string) => (
    <PrivacidadeContexto value>
      <AtalhoPrivacidadeContexto value={atalho}>
        <Dock />
      </AtalhoPrivacidadeContexto>
    </PrivacidadeContexto>
  );

  it("com o modo privacidade, o selo aparece acima do relógio e clicar nele desliga", async () => {
    const el = await montar(comPrivacidade("Ctrl+Alt+H"));
    const nav = el.querySelector("nav")!;
    expect(rotulos(nav).slice(-2)).toEqual([
      "Manter acordado",
      "Modo privacidade ligado. Ctrl Alt H desliga",
    ]);
    const selo = nav.querySelector<HTMLButtonElement>("[data-privacidade]")!;
    expect(selo.nextElementSibling?.className).toBe("dock-relogio");
    await act(async () => selo.click());
    expect(privacidade.definir).toEqual([false]);
  });

  it("o selo diz o atalho que está configurado e, sem atalho, só o estado", async () => {
    const el = await montar(comPrivacidade("Ctrl+Shift+H"));
    const selo = el.querySelector("[data-privacidade]")!;
    expect(selo.getAttribute("aria-label")).toBe("Modo privacidade ligado. Ctrl Shift H desliga");
    expect(selo.getAttribute("title")).toBe("Modo privacidade ligado · Ctrl Shift H");
    act(() => raiz?.unmount());
    recipiente.remove();
    const semAtalho = await montar(comPrivacidade(""));
    const vazio = semAtalho.querySelector("[data-privacidade]")!;
    expect(vazio.getAttribute("aria-label")).toBe("Modo privacidade ligado");
    expect(vazio.getAttribute("title")).toBe("Modo privacidade ligado");
  });

  it("desligar pelo selo no teclado leva o foco ao botão de antes, dentro do dock", async () => {
    const el = await montar(comPrivacidade("Ctrl+Alt+H"));
    const selo = el.querySelector<HTMLButtonElement>("[data-privacidade]")!;
    selo.focus();
    await act(async () => selo.click());
    expect(privacidade.definir).toEqual([false]);
    expect(focado()).toBe("Manter acordado");
  });

  it("sem o modo privacidade, o selo não aparece", async () => {
    const el = await montar(<Dock />);
    expect(el.querySelector("[data-privacidade]")).toBeNull();
  });

  it("as áreas abrem o painel e ficam marcadas enquanto ele está aberto", async () => {
    const el = await montar(<Dock />);
    const tarefas = el.querySelector<HTMLButtonElement>('[data-area="tarefas"]')!;
    act(() => tarefas.click());
    expect(chamadas).toContainEqual({ comando: "painel_abrir", args: { area: "tarefas" } });
    await emitir("painel:area", "tarefas");
    expect(tarefas.getAttribute("aria-expanded")).toBe("true");
    await emitir("painel:fechado", null);
    expect(tarefas.getAttribute("aria-expanded")).toBe("false");
    // Fase 1: sem badge.
    expect(el.querySelector(".contagem")).toBeNull();
  });

  it("mídia some sem sessão e aparece com a sessão", async () => {
    const el = await montar(<Dock />);
    expect(el.querySelector("[data-midia]")).toBeNull();
    await emitir("midia", { ...MIDIA, tocando: false });
    expect(el.querySelector("[data-midia]")?.getAttribute("aria-label")).toBe("Tocar Faixa");
    act(() => el.querySelector<HTMLButtonElement>("[data-midia]")!.click());
    expect(chamadas.map((c) => c.comando)).toContain("midia_alternar");
    await emitir("midia", null);
    expect(el.querySelector("[data-midia]")).toBeNull();
  });

  it("sem microfone o Mic fica desativado", async () => {
    estado.mic = null;
    const el = await montar(<Dock />);
    const mic = el.querySelector<HTMLButtonElement>('[aria-label="Microfone mudo"]')!;
    expect(mic.disabled).toBe(true);
  });

  it("o time convida a conectar um modelo e abre o painel do time", async () => {
    const el = await montar(<Dock />);
    const cabecas = el.querySelectorAll<HTMLButtonElement>(".dock-agente");
    expect(cabecas).toHaveLength(4);
    for (const c of cabecas) {
      expect(c.title).toContain(CONVITE_AGENTES);
      expect(c.querySelector('.personagem[data-estado="dormindo"][data-modo="cabeca"]')).not.toBeNull();
      expect(c.querySelector(".personagem-moldura")).not.toBeNull();
    }
    act(() => cabecas[2]!.click());
    expect(chamadas).toContainEqual({ comando: "painel_abrir", args: { area: "agentes" } });
  });

  it("forma flutuante e lado vêm da configuração do dock, ao vivo", async () => {
    const el = await montar(<Dock />);
    const nav = el.querySelector("nav")!;
    expect(nav.dataset.forma).toBe("colada");
    await emitir("dock:configuracao", { lado: "direita", modo: "fixo", forma: "flutuante" });
    expect(nav.dataset.forma).toBe("flutuante");
    expect(nav.dataset.lado).toBe("direita");
  });

  it("modo teclado: foco na primeira área, setas, Tab, Home, End e Esc", async () => {
    const el = await montar(<Dock />);
    await emitir("dock:teclado", true);
    expect(focado()).toBe("Hoje");

    teclar("ArrowDown");
    expect(focado()).toBe("Tarefas");
    teclar("ArrowUp");
    teclar("ArrowUp");
    expect(focado()).toBe("Abrir o Sistema");
    teclar("ArrowUp");
    expect(focado()).toBe("Manter acordado");
    teclar("Tab");
    expect(focado()).toBe("Abrir o Sistema");
    teclar("Tab", true);
    expect(focado()).toBe("Manter acordado");
    teclar("Home");
    expect(focado()).toBe("Abrir o Sistema");
    teclar("End");
    expect(focado()).toBe("Manter acordado");

    teclar("Escape");
    expect(el.contains(document.activeElement)).toBe(false);
    expect(chamadas).toContainEqual({ comando: "dock_soltar_foco", args: { devolver: true } });
  });

  it("o teclado pula o Mic desativado", async () => {
    estado.mic = null;
    await montar(<Dock />);
    await emitir("dock:teclado", true);
    teclar("End");
    expect(focado()).toBe("Manter acordado");
    teclar("ArrowUp");
    expect(focado()).toBe(`Nuno, dormindo. ${CONVITE_AGENTES}`);
  });

  it("relógio mostra HH:MM e vira no minuto", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 8, 9, 4, 58));
    const el = await montar(<Dock />);
    const relogio = el.querySelector("time")!;
    expect(relogio.textContent).toBe("09:04");
    await act(async () => vi.advanceTimersByTime(2_000));
    expect(relogio.textContent).toBe("09:05");
  });
});

describe("relógio e navegação (funções puras)", () => {
  it("formata com dois dígitos, 24 h", () => {
    expect(formatarHora(new Date(2026, 9, 8, 9, 5))).toBe("09:05");
    expect(formatarHora(new Date(2026, 9, 8, 23, 59))).toBe("23:59");
    expect(formatarHora(new Date(2026, 9, 8, 0, 0))).toBe("00:00");
  });

  it("anda em círculo e ignora teclas que não navegam", () => {
    expect(proximoIndice("ArrowDown", false, 4, 5)).toBe(0);
    expect(proximoIndice("ArrowUp", false, 0, 5)).toBe(4);
    expect(proximoIndice("ArrowDown", false, -1, 5)).toBe(0);
    expect(proximoIndice("ArrowUp", false, -1, 5)).toBe(4);
    expect(proximoIndice("End", false, 1, 5)).toBe(4);
    expect(proximoIndice("a", false, 1, 5)).toBeNull();
    expect(proximoIndice("Home", false, 1, 0)).toBeNull();
  });
});

describe("Painel", () => {
  it("mostra cabeçalho e o estado vazio da área aberta", async () => {
    const el = await montar(<Painel />);
    await emitir("painel:area", "arquivos");
    expect(el.querySelector("h1")?.textContent).toBe("Arquivos");
    expect(el.querySelector(".painel-vazio-titulo")?.textContent).toBe("Nenhuma pasta indexada");
    act(() => el.querySelector<HTMLButtonElement>('[aria-label="Fechar painel"]')!.click());
    expect(chamadas.map((c) => c.comando)).toContain("painel_fechar");
  });

  it("no time, com o serviço subindo, diz que não sabe em vez de pedir um modelo", async () => {
    const el = await montar(<Painel />);
    await emitir("painel:area", "agentes");
    expect(el.textContent).toContain("Sem notícia do time agora");
    expect(el.textContent).not.toContain("Conecte um modelo");
    expect(el.querySelector(".time-lista")).toBeNull();
  });

  it("Esc fecha o painel", async () => {
    await montar(<Painel />);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(chamadas.map((c) => c.comando)).toContain("painel_fechar");
  });
});

describe("tour: o dock e o painel nas paradas 1 e 2 (TutorialTour.dc.html)", () => {
  const paradas = () => emitidos.filter(([e]) => e === "tour:parada").map(([, p]) => p);

  it("o dock ganha o anel na parada 1, escurece nas outras e não recebe clique durante o tour", async () => {
    const el = await montar(<Dock />);
    const dock = el.querySelector<HTMLElement>("nav")!;
    expect(dock.dataset.tour).toBeUndefined();
    await emitir("tour:parada", 1);
    expect(dock.dataset.tour).toBe("parada");
    expect(dock.inert).toBe(true);
    await emitir("tour:parada", 3);
    expect(dock.dataset.tour).toBe("veu");
    await emitir("tour:parada", null);
    expect(dock.dataset.tour).toBeUndefined();
    expect(dock.inert).toBe(false);
  });

  it("parada 1: o painel mostra só a bolha ao lado do dock, sem cartão; Próximo vai ao Hoje", async () => {
    const el = await montar(<Painel />);
    await emitir("painel:area", "tour");
    await emitir("tour:parada", 1);
    expect(el.querySelector(".painel-cartao")).toBeNull();
    const bolha = el.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(bolha.getAttribute("aria-label")).toBe("Tour, 1 de 4");
    expect(bolha.querySelector("h2")!.textContent).toBe("O dock");
    expect(Array.from(bolha.querySelectorAll("button")).map((b) => b.textContent)).toEqual([
      "Pular tour",
      "Próximo",
    ]);
    await act(async () => bolha.querySelector<HTMLButtonElement>(".botao--primario")!.click());
    expect(paradas()).toEqual([2]);
    expect(chamadas).toContainEqual({ comando: "painel_abrir", args: { area: "hoje" } });
    expect(auditar(el)).toEqual([]);
  });

  it("parada 2: o Hoje fica sob o véu, fora do clique, e o Esc pula o tour (que fecha o painel)", async () => {
    const el = await montar(<Painel />);
    await emitir("painel:area", "hoje");
    await emitir("tour:parada", 2);
    expect(el.querySelector<HTMLElement>(".painel-cartao")!.inert).toBe(true);
    expect(el.querySelector('[role="dialog"]')!.getAttribute("aria-label")).toBe("Tour, 2 de 4");
    chamadas.length = 0;
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(paradas()).toEqual([null]);
    // Uma vez só: pelo tour, não pelo Esc do painel.
    expect(chamadas.filter((c) => c.comando === "painel_fechar")).toHaveLength(1);
  });
});

describe("acessibilidade do dock e do painel", () => {
  it("dock: todo controle com nome, estados ARIA válidos e uma navegação com nome", async () => {
    estado.midia = MIDIA;
    const el = await montar(<Dock />);
    expect(auditar(el)).toEqual([]);
    expect(marcos(el)).toEqual(["navigation: Dock"]);
    // Sem microfone, o Mic desativado continua com nome (o leitor de tela anuncia "indisponível").
    estado.mic = null;
    act(() => raiz?.unmount());
    recipiente.remove();
    expect(auditar(await montar(<Dock />))).toEqual([]);
  });

  it("dock: aria-expanded diz qual área está aberta no painel, também no time", async () => {
    const el = await montar(<Dock />);
    const expandidos = () =>
      Array.from(el.querySelectorAll('[aria-expanded="true"]')).map((b) => b.getAttribute("aria-label"));
    expect(expandidos()).toEqual([]);
    await emitir("painel:area", "agentes");
    expect(expandidos()).toEqual([
      `Alba, dormindo. ${CONVITE_AGENTES}`,
      `Tula, dormindo. ${CONVITE_AGENTES}`,
      `Faina, dormindo. ${CONVITE_AGENTES}`,
      `Nuno, dormindo. ${CONVITE_AGENTES}`,
    ]);
    await emitir("painel:area", "dev");
    expect(expandidos()).toEqual(["Dev"]);
    // Os interruptores do dock são botões de alternância: aria-pressed sempre presente.
    for (const nome of ["Microfone mudo", "Manter acordado"]) {
      expect(el.querySelector(`[aria-label="${nome}"]`)?.getAttribute("aria-pressed")).toMatch(
        /^(true|false)$/,
      );
    }
  });

  it("painel: cada área tem main com nome, título e controles com nome", async () => {
    const el = await montar(<Painel />);
    for (const area of ["hoje", "tarefas", "foco", "financas", "dev", "notas", "arquivos", "agentes"]) {
      await emitir("painel:area", area);
      expect(auditar(el), area).toEqual([]);
      const [main] = marcos(el);
      expect(main, area).toMatch(/^main: Painel \S/);
      expect(el.querySelector("h1")?.textContent, area).toBeTruthy();
    }
  });
});
