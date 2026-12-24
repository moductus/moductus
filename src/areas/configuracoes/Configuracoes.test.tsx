// @vitest-environment happy-dom
import { CONFIG_PADRAO, type EstadoConfig } from "@moductus/contrato";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { combinacaoDoTeclado } from "../../componentes/CampoAtalho.tsx";
import { auditar } from "../../teste/acessibilidade.ts";
import { SecaoAtalhos } from "./Atalhos.tsx";
import { SecaoGeral } from "./Geral.tsx";
import { SecaoOutroPc } from "./OutroPc.tsx";
import { SecaoPrivacidade } from "./Privacidade.tsx";
import { PrivacidadeContexto } from "../../componentes/privacidade.ts";
import { SecaoTemaDock } from "./TemaDock.tsx";

// O serviço é falso: cada pedido fica registrado e a resposta vem de `responder`.
const falso = vi.hoisted(() => ({
  pedidos: [] as { metodo: string; dados: unknown }[],
  responder: (_metodo: string, _dados: unknown): Promise<unknown> => Promise.resolve(undefined),
  ouvintes: new Map<string, (dados: unknown) => void>(),
}));
vi.mock("../../servico/conexao.ts", () => ({
  servico: {
    pedir: (metodo: string, dados?: unknown) => {
      falso.pedidos.push({ metodo, dados });
      return falso.responder(metodo, dados);
    },
    ouvir: (nome: string, fn: (dados: unknown) => void) => {
      falso.ouvintes.set(nome, fn);
      return () => falso.ouvintes.delete(nome);
    },
  },
  useCanal: () => "conectado",
}));
vi.mock("../../nativo/eventos.ts", () => ({
  useServico: () => ({ estado: "pronto", porta: 1, token: "t" }),
}));
const dialogo = vi.hoisted(() => ({ escolherArquivo: vi.fn(), escolherOndeSalvar: vi.fn() }));
vi.mock("../../nativo/arquivos.ts", () => dialogo);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const estadoBase = (mudar: Partial<EstadoConfig> = {}): EstadoConfig => ({
  config: CONFIG_PADRAO,
  portable: false,
  falhasAtalhos: {},
  ...mudar,
});

/** Serviço que aceita tudo: config.definir devolve o estado com a mudança aplicada. */
function servicoQueAceita(inicial = estadoBase()) {
  let atual = inicial;
  falso.responder = (metodo, dados) => {
    if (metodo === "config.obter") return Promise.resolve(atual);
    if (metodo === "config.definir") {
      atual = { ...atual, config: { ...atual.config, ...(dados as object) } };
      return Promise.resolve(atual);
    }
    return Promise.reject(new Error(`sem resposta para ${metodo}`));
  };
}

let raiz: Root | null = null;
let recipiente: HTMLElement;

async function montar(no: ReactNode) {
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
  await act(async () => raiz!.render(no));
}

beforeEach(() => {
  falso.pedidos.length = 0;
  falso.ouvintes.clear();
  dialogo.escolherArquivo.mockReset();
  dialogo.escolherOndeSalvar.mockReset();
});
afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  recipiente?.remove();
});

const por = (seletor: string) => recipiente.querySelector<HTMLElement>(seletor)!;
const todos = (seletor: string) => [...recipiente.querySelectorAll<HTMLElement>(seletor)];
const botao = (texto: string) => todos("button").find((b) => b.textContent === texto)!;
const opcao = (grupo: string, texto: string) =>
  [...por(`[role="radiogroup"][aria-label="${grupo}"]`).querySelectorAll<HTMLElement>('[role="radio"]')].find(
    (r) => r.textContent === texto,
  )!;
const definicoes = () => falso.pedidos.filter((p) => p.metodo === "config.definir").map((p) => p.dados);
const alerta = () => por('[role="alert"]')?.textContent ?? null;

async function clicar(el: HTMLElement) {
  await act(async () => el.click());
}

async function teclar(el: HTMLElement, init: KeyboardEventInit) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });
}

describe("Geral", () => {
  it("liga o início com o Windows mandando só o autostart", async () => {
    servicoQueAceita();
    await montar(<SecaoGeral />);
    const chave = por('[role="switch"]');
    expect(chave.getAttribute("aria-checked")).toBe("false");
    await clicar(chave);
    expect(definicoes()).toEqual([{ autostart: true }]);
    expect(chave.getAttribute("aria-checked")).toBe("true");
  });

  it("portable: mostra o modo só para ler e não deixa ligar o autostart", async () => {
    servicoQueAceita(estadoBase({ portable: true }));
    await montar(<SecaoGeral />);
    const chave = por('[role="switch"]');
    expect(chave.getAttribute("aria-disabled")).toBe("true");
    await clicar(chave);
    expect(definicoes()).toEqual([]);
    expect(recipiente.textContent).toContain("Indisponível no modo portable");
    // O modo em si é só leitura: um selo, nenhum controle.
    expect(por(".selo").textContent).toBe("Ligado");
    expect(todos("[role='switch']:not([aria-disabled])")).toEqual([]);
  });

  it("acompanha a mudança feita em outra janela", async () => {
    servicoQueAceita();
    await montar(<SecaoGeral />);
    await act(async () =>
      falso.ouvintes.get("config.mudou")!(estadoBase({ config: { ...CONFIG_PADRAO, autostart: true } })),
    );
    expect(por('[role="switch"]').getAttribute("aria-checked")).toBe("true");
  });
});

describe("Tema e dock", () => {
  it("tema e cada parte do dock vão ao serviço com o valor certo", async () => {
    servicoQueAceita();
    await montar(<SecaoTemaDock />);
    await clicar(opcao("Tema", "Papel"));
    await clicar(opcao("Lado do dock", "Direita"));
    await clicar(opcao("Comportamento do dock", "Inteligente"));
    await clicar(opcao("Forma do dock", "Flutuante"));
    expect(definicoes()).toEqual([
      { tema: "papel" },
      { dock: { lado: "direita", modo: "fixo", forma: "colada" } },
      { dock: { lado: "direita", modo: "inteligente", forma: "colada" } },
      { dock: { lado: "direita", modo: "inteligente", forma: "flutuante" } },
    ]);
    expect(opcao("Lado do dock", "Direita").getAttribute("aria-checked")).toBe("true");
  });

  it("a recusa da casca vira mensagem e a opção anterior continua marcada", async () => {
    servicoQueAceita();
    const aceitar = falso.responder;
    falso.responder = (metodo, dados) =>
      metodo === "config.definir"
        ? Promise.reject(new Error("O dock não pôde mudar de lado agora"))
        : aceitar(metodo, dados);
    await montar(<SecaoTemaDock />);
    await clicar(opcao("Lado do dock", "Direita"));
    expect(alerta()).toContain("O dock não pôde mudar de lado agora");
    expect(opcao("Lado do dock", "Esquerda").getAttribute("aria-checked")).toBe("true");
  });
});

describe("Atalhos", () => {
  // Os motivos como a casca escreve (src-tauri/src/atalhos.rs, `recusado`).
  const recusa = (combinacao: string) =>
    `O Windows não deixou registrar ${combinacao}: outro programa já usa essa combinação`;
  const RECUSA_ESPACO = recusa("Ctrl+Alt+Espaço");
  const RECUSA_J = recusa("Ctrl+Alt+J");
  const RECUSA_K = recusa("Ctrl+Alt+K");
  const RECUSA_H = recusa("Ctrl+Alt+H");
  const linhaDoAtalho = (nome: string) =>
    todos(".config-atalho").find((l) => l.querySelector(`button[aria-label^="${nome}:"]`))!;

  it("lê a combinação do teclado pela tecla física e espera a tecla comum", () => {
    const tecla = { ctrlKey: true, altKey: true, shiftKey: false, metaKey: false };
    expect(combinacaoDoTeclado({ ...tecla, key: "Alt", code: "AltLeft" })).toBeNull();
    expect(combinacaoDoTeclado({ ...tecla, key: "k", code: "KeyK" })).toBe("Ctrl+Alt+K");
    expect(combinacaoDoTeclado({ ...tecla, key: "!", code: "Digit1", shiftKey: true })).toBe(
      "Ctrl+Alt+Shift+1",
    );
    expect(combinacaoDoTeclado({ ...tecla, key: " ", code: "Space" })).toBe("Ctrl+Alt+Space");
  });

  it("grava a nova combinação e manda os três atalhos com só ela trocada", async () => {
    servicoQueAceita();
    await montar(<SecaoAtalhos />);
    const campo = por('button[aria-label^="Captura rápida"]');
    expect(campo.textContent).toBe("CtrlAltEspaço");
    await clicar(campo);
    expect(campo.textContent).toContain("Pressione a combinação");
    await teclar(campo, { key: "Control", code: "ControlLeft", ctrlKey: true });
    expect(definicoes()).toEqual([]);
    await teclar(campo, { key: "k", code: "KeyK", ctrlKey: true, altKey: true });
    expect(definicoes()).toEqual([{ atalhos: { ...CONFIG_PADRAO.atalhos, captura: "Ctrl+Alt+K" } }]);
    expect(campo.textContent).toBe("CtrlAltK");
  });

  it("Esc cancela a gravação sem mandar nada", async () => {
    servicoQueAceita();
    await montar(<SecaoAtalhos />);
    const campo = por('button[aria-label^="Abrir o Sistema"]');
    await clicar(campo);
    await teclar(campo, { key: "Escape", code: "Escape" });
    expect(definicoes()).toEqual([]);
    expect(campo.textContent).toBe("CtrlAltN");
  });

  it("conflito: mostra o motivo que veio do serviço na linha do atalho e o anterior continua", async () => {
    servicoQueAceita();
    const aceitar = falso.responder;
    falso.responder = (metodo, dados) =>
      metodo === "config.definir" ? Promise.reject(new Error(RECUSA_K)) : aceitar(metodo, dados);
    await montar(<SecaoAtalhos />);
    const campo = por('button[aria-label^="Captura rápida"]');
    await clicar(campo);
    await teclar(campo, { key: "k", code: "KeyK", ctrlKey: true, altKey: true });
    expect(todos('[role="alert"]')).toHaveLength(1);
    expect(linhaDoAtalho("Captura rápida").querySelector('[role="alert"]')!.textContent).toBe(
      `${RECUSA_K}. O atalho anterior continua valendo.`,
    );
    expect(campo.textContent).toBe("CtrlAltEspaço");
  });

  it("o atalho do foco tem a linha dele e troca como os outros", async () => {
    servicoQueAceita();
    await montar(<SecaoAtalhos />);
    const campo = por('button[aria-label^="Iniciar ou pausar o foco"]');
    expect(campo.textContent).toBe("CtrlAltP");
    await clicar(campo);
    await teclar(campo, { key: "f", code: "KeyF", ctrlKey: true, altKey: true });
    expect(definicoes()).toEqual([{ atalhos: { ...CONFIG_PADRAO.atalhos, foco: "Ctrl+Alt+F" } }]);
  });

  it("o modo privacidade tem a linha dele, e sem atalho mostra o motivo que veio do serviço", async () => {
    const motivo = "Ctrl+Alt+H já é o atalho para mostrar o dock, então o modo privacidade ficou sem atalho.";
    servicoQueAceita(
      estadoBase({
        config: { ...CONFIG_PADRAO, atalhos: { ...CONFIG_PADRAO.atalhos, privacidade: "" } },
        falhasAtalhos: { privacidade: motivo },
      }),
    );
    await montar(<SecaoAtalhos />);
    const linha = todos(".config-atalho")[4]!;
    const campo = linha.querySelector<HTMLElement>(".campo-atalho")!;
    expect(campo.getAttribute("aria-label")).toBe("Modo privacidade: sem atalho. Enter para trocar");
    expect(campo.textContent).toBe("sem atalho");
    expect(linha.querySelector('[role="alert"]')!.textContent).toBe(motivo);
  });

  it("mostra a recusa do Windows na linha do atalho, e o aviso some ao trocar por uma combinação livre", async () => {
    // A casca recusou Ctrl+Alt+Espaço ao subir; Ctrl+Alt+J também é de outro programa.
    let atual = estadoBase({ falhasAtalhos: { captura: RECUSA_ESPACO } });
    falso.responder = (metodo, dados) => {
      if (metodo === "config.obter") return Promise.resolve(atual);
      const atalhos = (dados as { atalhos: typeof CONFIG_PADRAO.atalhos }).atalhos;
      const recusada = atalhos.captura === "Ctrl+Alt+J";
      atual = {
        ...atual,
        config: { ...atual.config, atalhos },
        falhasAtalhos: recusada ? { captura: RECUSA_J } : {},
      };
      return Promise.resolve(atual);
    };
    await montar(<SecaoAtalhos />);
    const aviso = () => linhaDoAtalho("Captura rápida").querySelector('[role="alert"]');
    expect(aviso()!.querySelector("span")!.textContent).toBe(`${RECUSA_ESPACO}.`);
    expect(todos('[role="alert"]')).toHaveLength(1);
    expect(auditar(recipiente)).toEqual([]);

    // "Escolher outra" é botão de contorno, legível em todo tema, e leva ao campo da linha, já gravando.
    expect(botao("Escolher outra").classList).toContain("botao--secundario");
    const campo = por('button[aria-label^="Captura rápida"]');
    await clicar(botao("Escolher outra"));
    expect(document.activeElement).toBe(campo);
    expect(campo.textContent).toContain("Pressione a combinação");

    // Outra combinação tomada: fica pedida, e o aviso volta com ela.
    await teclar(campo, { key: "j", code: "KeyJ", ctrlKey: true, altKey: true });
    expect(campo.textContent).toBe("CtrlAltJ");
    expect(aviso()!.querySelector("span")!.textContent).toBe(`${RECUSA_J}.`);

    // Uma livre: o Windows registra e o aviso some.
    await clicar(campo);
    await teclar(campo, { key: "k", code: "KeyK", ctrlKey: true, altKey: true });
    expect(campo.textContent).toBe("CtrlAltK");
    expect(aviso()).toBeNull();
    expect(definicoes()).toEqual([
      { atalhos: { ...CONFIG_PADRAO.atalhos, captura: "Ctrl+Alt+J" } },
      { atalhos: { ...CONFIG_PADRAO.atalhos, captura: "Ctrl+Alt+K" } },
    ]);
  });

  it("a troca recusada numa linha já recusada pelo Windows não diz que o anterior continua valendo", async () => {
    servicoQueAceita(estadoBase({ falhasAtalhos: { captura: RECUSA_ESPACO } }));
    const aceitar = falso.responder;
    const conflito = "Ctrl+Alt+N já é o atalho para abrir o Sistema";
    falso.responder = (metodo, dados) =>
      metodo === "config.definir" ? Promise.reject(new Error(conflito)) : aceitar(metodo, dados);
    await montar(<SecaoAtalhos />);
    const campo = por('button[aria-label^="Captura rápida"]');
    await clicar(campo);
    await teclar(campo, { key: "n", code: "KeyN", ctrlKey: true, altKey: true });
    const alertas = [...linhaDoAtalho("Captura rápida").querySelectorAll('[role="alert"]')].map(
      (a) => a.textContent,
    );
    expect(alertas).toEqual([`${conflito}.`, `${RECUSA_ESPACO}.`]);
    // O aviso do Windows continua com o caminho para trocar, ao lado do alerta e não dentro dele.
    expect(botao("Escolher outra").closest('[role="alert"]')).toBeNull();
    expect(botao("Escolher outra").closest(".config-atalho")).toBe(linhaDoAtalho("Captura rápida"));
  });

  it("a mesma combinação recusada pode ser pedida de novo; a que vale, não", async () => {
    servicoQueAceita(estadoBase({ falhasAtalhos: { captura: RECUSA_ESPACO } }));
    await montar(<SecaoAtalhos />);
    const captura = por('button[aria-label^="Captura rápida"]');
    await clicar(captura);
    await teclar(captura, { key: " ", code: "Space", ctrlKey: true, altKey: true });
    expect(definicoes()).toEqual([{ atalhos: CONFIG_PADRAO.atalhos }]);
    const dock = por('button[aria-label^="Mostrar o dock"]');
    await clicar(dock);
    await teclar(dock, { key: "d", code: "KeyD", ctrlKey: true, altKey: true });
    expect(definicoes()).toHaveLength(1);
  });

  it("a recusa que chega de outra janela aparece na linha sem precisar reabrir", async () => {
    servicoQueAceita();
    await montar(<SecaoAtalhos />);
    expect(todos('[role="alert"]')).toHaveLength(0);
    await act(async () =>
      falso.ouvintes.get("config.mudou")!(estadoBase({ falhasAtalhos: { privacidade: RECUSA_H } })),
    );
    expect(linhaDoAtalho("Modo privacidade").querySelector('[role="alert"] span')!.textContent).toBe(
      `${RECUSA_H}.`,
    );
  });
});

describe("Privacidade", () => {
  it("a chave liga o modo mandando só a privacidade, e o aviso de ligado aparece com o atalho", async () => {
    servicoQueAceita();
    await montar(<SecaoPrivacidade />);
    const chave = por('[role="switch"][aria-label="Modo privacidade"]');
    expect(chave.getAttribute("aria-checked")).toBe("false");
    expect(por('[role="status"]')).toBeNull();
    await clicar(chave);
    expect(definicoes()).toEqual([{ privacidade: { ativo: true } }]);
    expect(chave.getAttribute("aria-checked")).toBe("true");
    expect(por('[role="status"]').textContent).toBe(
      "Modo privacidade ligado. O dock mostra o selo enquanto durar.CtrlAltH",
    );
  });

  it("acompanha o atalho ou a bandeja de outra janela, e mostra o atalho que estiver configurado", async () => {
    servicoQueAceita();
    await montar(<SecaoPrivacidade />);
    const atalhos = { ...CONFIG_PADRAO.atalhos, privacidade: "Ctrl+Shift+H" };
    await act(async () =>
      falso.ouvintes.get("config.mudou")!(
        estadoBase({ config: { ...CONFIG_PADRAO, atalhos, privacidade: { ativo: true } } }),
      ),
    );
    expect(por('[role="switch"]').getAttribute("aria-checked")).toBe("true");
    expect(por(".config-privacidade-linha .atalho").textContent).toBe("CtrlShiftH");
  });

  it("o atalho que o Windows recusou não aparece como se valesse", async () => {
    servicoQueAceita(
      estadoBase({
        config: { ...CONFIG_PADRAO, privacidade: { ativo: true } },
        falhasAtalhos: {
          privacidade: "O Windows não deixou registrar Ctrl+Alt+H: outro programa já usa essa combinação",
        },
      }),
    );
    await montar(<SecaoPrivacidade />);
    expect(por(".config-privacidade-linha .atalho")).toBeNull();
    expect(por(".config-privacidade-linha dd").textContent).toBe("recusado pelo Windowsmudar em Atalhos");
    expect(por('[role="status"]').textContent).toBe(
      "Modo privacidade ligado. O dock mostra o selo enquanto durar.",
    );
  });

  it("o como fica mostra o antes inteiro e o depois mascarado, com o modo desligado ou ligado", async () => {
    for (const ligado of [false, true]) {
      servicoQueAceita();
      await montar(
        <PrivacidadeContexto value={ligado}>
          <SecaoPrivacidade />
        </PrivacidadeContexto>,
      );
      const exemplos = por(".config-privacidade-exemplos");
      expect([...exemplos.querySelectorAll("[data-mascarado]")]).toHaveLength(3);
      expect(exemplos.textContent).toContain("R$ 1.312,40");
      expect(exemplos.textContent).toContain("Mercado do bairro");
      expect(exemplos.textContent).toContain("Casa › Mercado→Casa › Mercado");
      act(() => raiz?.unmount());
      recipiente.remove();
    }
    raiz = null;
  });

  it("o estado vem antes da chave, e mudar em Atalhos leva à seção Atalhos", async () => {
    servicoQueAceita();
    const escolher = vi.fn();
    await montar(<SecaoPrivacidade aoEscolherSecao={escolher} />);
    const chave = por('[role="switch"][aria-label="Modo privacidade"]');
    expect(chave.previousElementSibling!.textContent).toBe("desligado");
    await clicar(botao("mudar em Atalhos"));
    expect(escolher).toHaveBeenCalledWith("atalhos");
  });
});

describe("Levar para outro PC", () => {
  const CAMINHO = "C:\\Users\\eu\\casa-2026-10-08.moductus";
  const previa = (mudancas: unknown[]) => ({
    pc_origem: "CASA",
    criado_em: "2026-10-07T21:14:00.000Z",
    versao_app: "0.5.0-alpha",
    mudancas,
  });

  it("exportar: escolhe onde salvar e pede ao serviço", async () => {
    servicoQueAceita();
    const aceitar = falso.responder;
    falso.responder = (metodo, dados) =>
      metodo === "config.exportar"
        ? Promise.resolve({ caminho: CAMINHO, bytes: 812, chaves: ["tema"] })
        : aceitar(metodo, dados);
    dialogo.escolherOndeSalvar.mockResolvedValue(CAMINHO);
    await montar(<SecaoOutroPc />);
    await clicar(botao("Gerar arquivo"));
    expect(falso.pedidos.find((p) => p.metodo === "config.exportar")?.dados).toEqual({ caminho: CAMINHO });
    expect(por('[role="status"]').textContent).toContain("812 bytes");
  });

  it("importar: mostra o que vai mudar e só grava depois de confirmar", async () => {
    servicoQueAceita();
    const aceitar = falso.responder;
    falso.responder = (metodo, dados) => {
      if (metodo === "config.previaImportar") {
        const { modo } = dados as { modo: string };
        return Promise.resolve(
          previa([
            { chave: "tema", atual: "automatico", novo: "vidro" },
            ...(modo === "substituir" ? [{ chave: "autostart", atual: true, novo: false }] : []),
          ]),
        );
      }
      if (metodo === "config.importar") return Promise.resolve(estadoBase());
      return aceitar(metodo, dados);
    };
    dialogo.escolherArquivo.mockResolvedValue(CAMINHO);
    await montar(<SecaoOutroPc />);
    await clicar(botao("Escolher arquivo"));

    expect(recipiente.textContent).toContain("casa-2026-10-08.moductus");
    const itens = () => todos(".config-mudanca").map((li) => li.textContent);
    expect(itens()).toEqual(["TemaAutomático→passa aVidro"]);
    expect(falso.pedidos.some((p) => p.metodo === "config.importar")).toBe(false);

    // Substituir: a prévia é refeita no outro modo e o botão diz o que vai acontecer.
    await clicar(opcao("O que fazer com este PC", "Substituir"));
    expect(falso.pedidos.filter((p) => p.metodo === "config.previaImportar").map((p) => p.dados)).toEqual([
      { caminho: CAMINHO, modo: "juntar" },
      { caminho: CAMINHO, modo: "substituir" },
    ]);
    expect(itens()).toEqual(["TemaAutomático→passa aVidro", "Iniciar com o WindowsLigado→passa aDesligado"]);
    expect(falso.pedidos.some((p) => p.metodo === "config.importar")).toBe(false);

    await clicar(botao("Substituir neste PC"));
    expect(falso.pedidos.filter((p) => p.metodo === "config.importar").map((p) => p.dados)).toEqual([
      { caminho: CAMINHO, modo: "substituir" },
    ]);
    expect(por('[role="status"]').textContent).toBe("Pronto: 2 configurações trocadas.");
  });

  it("cancelar a prévia não importa nada", async () => {
    servicoQueAceita();
    const aceitar = falso.responder;
    falso.responder = (metodo, dados) =>
      metodo === "config.previaImportar"
        ? Promise.resolve(previa([{ chave: "tema", atual: "automatico", novo: "papel" }]))
        : aceitar(metodo, dados);
    dialogo.escolherArquivo.mockResolvedValue(CAMINHO);
    await montar(<SecaoOutroPc />);
    await clicar(botao("Escolher arquivo"));
    await clicar(botao("Cancelar"));
    expect(todos(".config-mudanca")).toEqual([]);
    expect(falso.pedidos.some((p) => p.metodo === "config.importar")).toBe(false);
  });

  it("Esc fecha a prévia sem importar e devolve o foco a quem a abriu", async () => {
    servicoQueAceita();
    const aceitar = falso.responder;
    falso.responder = (metodo, dados) =>
      metodo === "config.previaImportar"
        ? Promise.resolve(previa([{ chave: "tema", atual: "automatico", novo: "papel" }]))
        : aceitar(metodo, dados);
    dialogo.escolherArquivo.mockResolvedValue(CAMINHO);
    await montar(<SecaoOutroPc />);
    await clicar(botao("Escolher arquivo"));
    expect(auditar(recipiente)).toEqual([]);
    await teclar(opcao("O que fazer com este PC", "Juntar"), { key: "Escape" });
    expect(todos(".config-mudanca")).toEqual([]);
    expect(por('[aria-label="Arquivo escolhido"]')).toBeNull();
    expect(document.activeElement).toBe(botao("Escolher arquivo"));
    expect(falso.pedidos.some((p) => p.metodo === "config.importar")).toBe(false);
  });

  it("arquivo recusado pelo serviço vira mensagem, sem prévia", async () => {
    servicoQueAceita();
    const aceitar = falso.responder;
    falso.responder = (metodo, dados) =>
      metodo === "config.previaImportar"
        ? Promise.reject(new Error("O arquivo está corrompido ou não é um arquivo do Moductus."))
        : aceitar(metodo, dados);
    dialogo.escolherArquivo.mockResolvedValue(CAMINHO);
    await montar(<SecaoOutroPc />);
    await clicar(botao("Escolher arquivo"));
    expect(alerta()).toContain("corrompido");
    expect(todos(".config-mudanca")).toEqual([]);
  });
});

describe("acessibilidade das seções conectadas", () => {
  it.each([
    ["Geral", SecaoGeral],
    ["Tema e dock", SecaoTemaDock],
    ["Atalhos", SecaoAtalhos],
    ["Privacidade", SecaoPrivacidade],
    ["Levar para outro PC", SecaoOutroPc],
  ] as const)("%s: todo controle com nome e estados ARIA válidos", async (_, Secao) => {
    servicoQueAceita();
    await montar(<Secao />);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("o atalho gravando avisa o leitor de tela e o Esc cancela", async () => {
    servicoQueAceita();
    await montar(<SecaoAtalhos />);
    const campo = por(".campo-atalho");
    await clicar(campo);
    expect(campo.getAttribute("aria-label")).toMatch(/pressione a nova combinação, Esc cancela$/);
    await teclar(campo, { key: "Escape", code: "Escape" });
    expect(campo.getAttribute("aria-label")).toMatch(/Enter para trocar$/);
    expect(definicoes()).toEqual([]);
  });
});
