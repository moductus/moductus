// @vitest-environment happy-dom
import { CONFIG_PADRAO, type EstadoConfig } from "@moductus/contrato";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * A parada 3 do tour no Sistema: a bolha diz o atalho que abre o Sistema, o que vale. A
 * configuração vem de `falso`; o Início é de mentira, para nada mais pedir ao serviço.
 */
const falso = vi.hoisted(() => ({ estado: null as EstadoConfig | null }));
vi.mock("../../areas/configuracoes/useConfig.ts", () => ({
  useConfig: () => ({
    estado: falso.estado,
    conectado: true,
    erro: null,
    definir: () => Promise.resolve(true),
  }),
}));
vi.mock("../../areas/inicio/Inicio.tsx", () => ({ Inicio: () => <h1>Início</h1> }));
const ouvintes = new Map<string, (e: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((nome: string, fn: (e: { payload: unknown }) => void) => {
    ouvintes.set(nome, fn);
    return Promise.resolve(() => ouvintes.delete(nome));
  }),
  emit: vi.fn(() => Promise.resolve()),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    minimize: vi.fn(),
    toggleMaximize: vi.fn(),
    close: vi.fn(),
    isMaximized: vi.fn(() => Promise.resolve(false)),
    onResized: vi.fn(() => Promise.resolve(() => undefined)),
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((comando: string) =>
    Promise.resolve(comando === "servico_estado" ? { estado: "parado" } : undefined),
  ),
}));

const { Sistema } = await import("./Sistema.tsx");
const { EVENTO_PARADA } = await import("../tour/tour.ts");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root | null = null;
let recipiente: HTMLElement;

const estadoCom = (falhasAtalhos: Record<string, string>): EstadoConfig => ({
  config: { ...CONFIG_PADRAO, atalhos: { ...CONFIG_PADRAO.atalhos, sistema: "Ctrl+Shift+N" } },
  portable: false,
  falhasAtalhos,
});

async function naParada3() {
  localStorage.clear();
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
  await act(async () => raiz!.render(<Sistema />));
  await act(async () => ouvintes.get(EVENTO_PARADA)?.({ payload: 3 }));
  return recipiente.querySelector<HTMLElement>(".tour-bolha")!;
}

beforeEach(() => ouvintes.clear());
afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  recipiente?.remove();
});

describe("a parada 3 do tour no Sistema", () => {
  it("a bolha mostra o atalho do Sistema que vale", async () => {
    falso.estado = estadoCom({});
    const bolha = await naParada3();
    expect(bolha.getAttribute("aria-label")).toBe("Tour, 3 de 4");
    expect(bolha.querySelector(".atalho")?.textContent).toBe("CtrlShiftN");
  });

  it("com a combinação recusada pelo Windows, a bolha não mostra a tecla", async () => {
    falso.estado = estadoCom({ sistema: "O Windows não deixou registrar Ctrl+Shift+N" });
    const bolha = await naParada3();
    expect(bolha.querySelector(".atalho")).toBeNull();
    expect(bolha.querySelector(".tour-bolha-texto")?.textContent).toBe(
      "Aqui as áreas têm espaço: tarefas, foco, notas e configurações.",
    );
  });
});
