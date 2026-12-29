// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EVENTO_EXTRATO, mandarExtratoAoSistema, useExtratoDoPainel } from "./extratoDoPainel.ts";
import { tomarExtratoPendente } from "./importar.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A casca de mentira: o emitTo do painel chega ao listen do Sistema.
const falso = vi.hoisted(() => ({
  ouvintes: new Map<string, (e: { payload: unknown }) => void>(),
  registros: [] as string[],
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (nome: string, fn: (e: { payload: unknown }) => void) => {
    falso.ouvintes.set(nome, fn);
    return () => falso.ouvintes.delete(nome);
  }),
  emitTo: vi.fn(async (janela: string, nome: string, payload: unknown) => {
    if (janela === "sistema") falso.ouvintes.get(nome)?.({ payload });
  }),
}));
vi.mock("../../nativo/eventos.ts", () => ({ registrar: (linha: string) => falso.registros.push(linha) }));

const AUTORIZACAO = {
  id: "5f0c9a52-7d1e-4c43-9b8e-2a6f0d1c3b47",
  finalidade: "extrato" as const,
  nome: "extrato.ofx",
  bytes: 2048,
  valeAte: "2026-10-08T17:42:00.000Z",
};

function Sistema() {
  useExtratoDoPainel();
  return null;
}

const recipiente = document.createElement("div");
const raiz = createRoot(recipiente);

afterEach(() => {
  act(() => raiz.render(null));
  tomarExtratoPendente();
  falso.registros.length = 0;
});

describe("o extrato escolhido no painel vai à importação do Sistema", () => {
  it("a autorização chega e fica pendente para a importação", async () => {
    await act(async () => raiz.render(<Sistema />));
    await mandarExtratoAoSistema(AUTORIZACAO);
    expect(tomarExtratoPendente()).toEqual(AUTORIZACAO);
  });

  it("o que chega fora do formato não vira extrato e fica no log", async () => {
    await act(async () => raiz.render(<Sistema />));
    falso.ouvintes.get(EVENTO_EXTRATO)?.({ payload: { caminho: "C:/Users/eu/extrato.ofx" } });
    expect(tomarExtratoPendente()).toBeNull();
    expect(falso.registros).toEqual(["financas:extrato ignorado: fora do formato"]);
  });

  it("comprovante não vai à importação: só extrato passa, o resto fica no log", async () => {
    await act(async () => raiz.render(<Sistema />));
    await mandarExtratoAoSistema({ ...AUTORIZACAO, finalidade: "comprovante", nome: "recibo.png" });
    expect(tomarExtratoPendente()).toBeNull();
    expect(falso.registros).toEqual(["financas:extrato ignorado: finalidade comprovante"]);
  });

  it("o Sistema fechado não ouve mais", async () => {
    await act(async () => raiz.render(<Sistema />));
    await act(async () => raiz.render(null));
    expect(falso.ouvintes.has(EVENTO_EXTRATO)).toBe(false);
  });
});
