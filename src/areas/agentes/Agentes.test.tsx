// @vitest-environment happy-dom
import type {
  Agente,
  Aprovacao,
  Conversa,
  ExecucaoDetalhada,
  Mensagem,
  SituacaoAgente,
} from "@moductus/contrato";
import { RecusaDoServico } from "@moductus/contrato/cliente";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIMITE_FALA } from "../../servico/conversas.ts";
import { auditar } from "../../teste/acessibilidade.ts";
import type { Destino } from "../areas.ts";
import { Agentes, escreverLugar, lerLugar } from "./Agentes.tsx";

/*
 * A área Agentes contra um serviço de mentira: cada pedido fica registrado e a resposta vem de
 * `responder`; os eventos (`conversas.parcial`, `conversas.mensagem`, `aprovacoes.mudou`) são
 * disparados à mão, como o serviço faria durante uma resposta em streaming.
 */
const falso = vi.hoisted(() => ({
  pedidos: [] as { metodo: string; dados: unknown }[],
  responder: (_metodo: string, _dados: unknown): Promise<unknown> =>
    Promise.reject(new Error("sem resposta")),
  ouvintes: new Map<string, Set<(dados: unknown) => void>>(),
}));
vi.mock("../../servico/conexao.ts", () => ({
  servico: {
    pedir: (metodo: string, dados?: unknown) => {
      falso.pedidos.push({ metodo, dados });
      return falso.responder(metodo, dados);
    },
    ouvir: (nome: string, fn: (dados: unknown) => void) => {
      if (!falso.ouvintes.has(nome)) falso.ouvintes.set(nome, new Set());
      falso.ouvintes.get(nome)!.add(fn);
      return () => falso.ouvintes.get(nome)?.delete(fn);
    },
  },
  useCanal: () => "conectado",
}));
vi.mock("../../nativo/eventos.ts", () => ({
  useServico: () => ({ estado: "pronto", porta: 1, token: "t" }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const INSTANTE = new Date().toISOString();

const ATIVO: SituacaoAgente = {
  estado: "ativo",
  atividade: "ocioso",
  motivoSono: null,
  dormeAte: null,
  pausadoAte: null,
  fila: 0,
};

function agente(id: string, situacao: Partial<SituacaoAgente> = {}): Agente {
  return {
    id,
    nome: id.charAt(0).toUpperCase() + id.slice(1),
    funcao: "Cuida do seu dinheiro",
    instrucoes: "Objetiva, acolhedora, precisa nos números.",
    personagem: { silhueta: "pera", traco: "coque", tom: "musgo" },
    ferramentas: ["tarefas.*"],
    provedorId: "p1",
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

const TIME: Conversa = {
  id: "01CT",
  tipo: "time",
  agenteId: null,
  titulo: null,
  arquivada: false,
  criadoEm: INSTANTE,
};
const DA_TULA: Conversa = { ...TIME, id: "01CU", tipo: "agente", agenteId: "tula" };

let sequencia = 0;
function mensagem(parte: Partial<Mensagem>): Mensagem {
  sequencia += 1;
  return {
    id: `01M${String(sequencia).padStart(4, "0")}`,
    conversaId: TIME.id,
    agenteId: null,
    conteudo: "",
    execucaoId: null,
    falhaDoProvedor: null,
    criadoEm: INSTANTE,
    ...parte,
  };
}

/** Serviço com as conversas vazias, que aceita o que se manda. */
function servicoDeConversas(rotear: string[] = ["tula", "alba"]) {
  falso.responder = (metodo, dados) => {
    switch (metodo) {
      case "conversas.listar":
        return Promise.resolve([TIME, DA_TULA]);
      case "aprovacoes.pendentes":
      case "agentes.listar":
        return Promise.resolve([]);
      case "conversas.mensagens":
        return Promise.resolve({ itens: [], proximo: null });
      case "conversas.abrir":
        return Promise.resolve((dados as { agenteId?: string }).agenteId ? DA_TULA : TIME);
      case "conversas.enviar": {
        const { conversaId, conteudo } = dados as { conversaId: string; conteudo: string };
        return Promise.resolve({ mensagem: mensagem({ conversaId, conteudo }), agentes: rotear });
      }
      case "conversas.apagar":
        return Promise.resolve([DA_TULA]);
      case "conversas.parar":
        return Promise.resolve(1);
      case "aprovacoes.decidir":
        return new Promise(() => undefined);
      default:
        return Promise.reject(new Error(`sem resposta para ${metodo}`));
    }
  };
}

let raiz: Root | null = null;
let recipiente: HTMLElement;
const idas: Destino[] = [];

async function montar(secao?: string) {
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
  await act(async () => raiz!.render(<Agentes secao={secao} ir={(d) => idas.push(d)} />));
}

async function emitir(nome: string, dados: unknown) {
  await act(async () => falso.ouvintes.get(nome)?.forEach((fn) => fn(dados)));
}

beforeEach(() => {
  falso.pedidos.length = 0;
  falso.ouvintes.clear();
  idas.length = 0;
});
afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  recipiente?.remove();
});

const por = <T extends HTMLElement = HTMLElement>(seletor: string) => recipiente.querySelector<T>(seletor);
const botao = (texto: string) =>
  [...recipiente.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent === texto || b.getAttribute("aria-label") === texto,
  )!;
const pedidosDe = (metodo: string) => falso.pedidos.filter((p) => p.metodo === metodo).map((p) => p.dados);
/** As falas na conversa: quem e o que disse, na ordem da tela. */
const falas = () =>
  [...recipiente.querySelectorAll(".conversa-mensagens .fala, .conversa-eu")].map((el) =>
    el.classList.contains("conversa-eu")
      ? `Você: ${el.textContent!.replace("Você: ", "")}`
      : `${el.querySelector(".fala-nome")!.textContent}: ${el.querySelector(".fala-texto")!.textContent}`,
  );

async function escrever(texto: string) {
  const campo = por<HTMLTextAreaElement>("textarea")!;
  const definir = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    definir.call(campo, texto);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function teclarEnter() {
  await act(async () => {
    por("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}

describe("onde a área está", () => {
  it("lê e escreve a seção: time, conversa com um e a página dele", () => {
    expect(lerLugar(undefined)).toEqual({ tipo: "conversa", com: null });
    expect(lerLugar("tula")).toEqual({ tipo: "conversa", com: "tula" });
    expect(lerLugar("tula/pagina")).toEqual({ tipo: "pagina", agente: "tula" });
    expect(lerLugar("ninguem/pagina")).toEqual({ tipo: "conversa", com: null });
    expect([lerLugar("tula"), lerLugar("nuno/pagina")].map(escreverLugar)).toEqual(["tula", "nuno/pagina"]);
    expect(escreverLugar({ tipo: "conversa", com: null })).toBeUndefined();
  });
});

/**
 * O primeiro grupo que monta a área no jsdom paga o aquecimento do React: com a máquina carregada,
 * os 5 s de padrão não bastam.
 */
const COM_AQUECIMENTO = { timeout: 30_000 };

describe("conversa com o time", COM_AQUECIMENTO, () => {
  it("pergunta com duas áreas: as duas respostas chegam em pedaços, assinadas, na mesma conversa", async () => {
    servicoDeConversas();
    await montar();
    expect(pedidosDe("conversas.abrir")).toEqual([{}]);

    await escrever("Quanto já foi de mercado? E tenho algo amanhã cedo?");
    await teclarEnter();
    expect(pedidosDe("conversas.enviar")).toEqual([
      { conversaId: TIME.id, conteudo: "Quanto já foi de mercado? E tenho algo amanhã cedo?" },
    ]);
    // O texto sai do campo quando o serviço aceitou; os dois escolhidos aparecem pensando.
    expect(por<HTMLTextAreaElement>("textarea")!.value).toBe("");
    expect(falas()).toEqual([
      "Você: Quanto já foi de mercado? E tenho algo amanhã cedo?",
      "Tula: pensando…",
      "Alba: pensando…",
    ]);

    const tula = { conversaId: TIME.id, agenteId: "tula", execucaoId: "01E1" };
    await emitir("conversas.parcial", { ...tula, texto: "R$ 512 de R$ 600" });
    await emitir("conversas.parcial", { ...tula, texto: "R$ 512 de R$ 600 em mercado em outubro." });
    expect(falas()).toEqual([
      "Você: Quanto já foi de mercado? E tenho algo amanhã cedo?",
      "Tula: R$ 512 de R$ 600 em mercado em outubro.",
      "Alba: pensando…",
    ]);
    expect(por('.conversa-mensagens [aria-busy="true"]')).not.toBeNull();

    // Pronta, a resposta da Tula vira mensagem gravada e a fala em andamento sai.
    await emitir(
      "conversas.mensagem",
      mensagem({ agenteId: "tula", execucaoId: "01E1", conteudo: "R$ 512 de R$ 600 em mercado em outubro." }),
    );
    await emitir("conversas.parcial", { ...tula, texto: "pedaço atrasado" });
    await emitir(
      "conversas.mensagem",
      mensagem({
        agenteId: "alba",
        execucaoId: "01E2",
        conteudo: "Amanhã a primeira coisa é a Daily, às 9h30.",
      }),
    );
    expect(falas()).toEqual([
      "Você: Quanto já foi de mercado? E tenho algo amanhã cedo?",
      "Tula: R$ 512 de R$ 600 em mercado em outubro.",
      "Alba: Amanhã a primeira coisa é a Daily, às 9h30.",
    ]);
    expect(por('.conversa-mensagens [aria-busy="true"]')).toBeNull();
    // A lista mostra a última fala do time, com quem disse.
    expect(por('[aria-current="page"] .conversas-item-ultima')!.textContent).toBe(
      "Alba: Amanhã a primeira coisa é a Daily, às 9h30.",
    );
    expect(auditar(recipiente)).toEqual([]);
  });

  it("pedido de aprovação aparece dentro da fala de quem pediu, com o verbo e o objeto", async () => {
    servicoDeConversas(["faina"]);
    await montar();
    await escrever("@faina tira os instaladores velhos de Downloads");
    await act(async () => botao("Enviar").click());
    await emitir("conversas.parcial", {
      conversaId: TIME.id,
      agenteId: "faina",
      execucaoId: "01E3",
      texto: "",
    });
    const aprovacao: Aprovacao = {
      id: "01AP",
      fonte: "moductus",
      agenteId: "faina",
      execucaoId: "01E3",
      sessaoId: null,
      descricao: "Achei 38 instaladores (1,4 GB) com mais de 60 dias. Vou mover para a Lixeira.",
      acao: {
        ferramenta: "arquivos.mover",
        entrada: {},
        rotulo: "Mover 38 arquivos",
        rotuloRecusar: "Não mover",
        desfazivel: true,
      },
      estado: "pendente",
      criadoEm: INSTANTE,
      decididaEm: null,
      regraCriadaId: null,
      admiteSempre: false,
    };
    await emitir("aprovacoes.mudou", aprovacao);
    expect(falas().at(-1)).toBe(`Faina: ${aprovacao.descricao}`);
    await act(async () => botao("Mover 38 arquivos").click());
    expect(pedidosDe("aprovacoes.decidir")).toEqual([{ id: "01AP", decisao: "permitir" }]);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("as menções entram com um clique, e a fala vazia não sai", async () => {
    servicoDeConversas();
    await montar();
    expect(botao("Enviar").disabled).toBe(true);
    await act(async () => botao("Mencionar Tula").click());
    expect(por<HTMLTextAreaElement>("textarea")!.value).toBe("@tula ");
    await escrever("   ");
    await teclarEnter();
    expect(pedidosDe("conversas.enviar")).toEqual([]);
  });

  it("recusa do serviço aparece embaixo, e o texto fica no campo para tentar de novo", async () => {
    servicoDeConversas();
    const aceita = falso.responder;
    falso.responder = (metodo, dados) => {
      if (metodo !== "conversas.enviar") return aceita(metodo, dados);
      return Promise.reject(new RecusaDoServico("o agente está desligado"));
    };
    await montar();
    await escrever("oi");
    await teclarEnter();
    expect(por('[role="alert"]')!.textContent).toBe("O agente está desligado");
    expect(por<HTMLTextAreaElement>("textarea")!.value).toBe("oi");
  });
});

describe("conversa com um agente", () => {
  it("a lista leva a cada um, e o cabeçalho leva à página dele", async () => {
    servicoDeConversas();
    await montar("tula");
    expect(pedidosDe("conversas.abrir")).toEqual([{ agenteId: "tula" }]);
    expect(por(".conversa-nome")!.textContent).toBe("Tula");
    await act(async () => botao("Página da Tula").click());
    expect(idas).toEqual([{ area: "agentes", secao: "tula/pagina" }]);

    const nuno = [...recipiente.querySelectorAll<HTMLButtonElement>(".conversas-item")].find((b) =>
      b.textContent!.startsWith("Nuno"),
    )!;
    await act(async () => nuno.click());
    expect(idas.at(-1)).toEqual({ area: "agentes", secao: "nuno" });
  });

  it("apagar pede confirmação, manda para a lixeira e abre uma conversa vazia", async () => {
    servicoDeConversas();
    await montar("tula");
    await act(async () => botao("Apagar").click());
    expect(pedidosDe("conversas.apagar")).toEqual([]);
    await act(async () => botao("Apagar conversa").click());
    expect(pedidosDe("conversas.apagar")).toEqual([{ id: DA_TULA.id }]);
    expect(pedidosDe("conversas.abrir")).toEqual([{ agenteId: "tula" }, { agenteId: "tula" }]);
    expect(botao("Apagar conversa")).toBeUndefined();
  });
});

describe("parar e resposta enxuta", () => {
  const daTula = { conversaId: DA_TULA.id, agenteId: "tula" };

  it("Parar aparece só enquanto responde; Esc no campo e o botão param, e o foco fica no campo", async () => {
    servicoDeConversas(["tula"]);
    await montar("tula");
    expect(botao("Parar")).toBeUndefined();

    await escrever("limpa o cache do PC");
    await teclarEnter();
    // Na vez da Tula, antes do primeiro pedaço, já dá para parar.
    expect(botao("Parar").getAttribute("aria-keyshortcuts")).toBe("Escape");
    await emitir("conversas.parcial", { ...daTula, execucaoId: "01E5", texto: "Primeiro abra o terminal" });

    await act(async () => {
      por("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(pedidosDe("conversas.parar")).toEqual([{ id: DA_TULA.id }]);
    expect(auditar(recipiente)).toEqual([]);

    // O serviço grava o que ela disse, com o aviso: a fala em andamento sai e o Parar some.
    await emitir(
      "conversas.mensagem",
      mensagem({
        ...daTula,
        execucaoId: "01E5",
        conteudo: "Primeiro abra o terminal\n\nVocê parou a resposta aqui.",
      }),
    );
    expect(botao("Parar")).toBeUndefined();
    expect(document.activeElement).toBe(por("textarea"));

    await escrever("e agora?");
    await teclarEnter();
    await act(async () => botao("Parar").click());
    expect(pedidosDe("conversas.parar")).toEqual([{ id: DA_TULA.id }, { id: DA_TULA.id }]);

    // Sem nada respondendo, Esc no campo não pede nada.
    await emitir(
      "conversas.mensagem",
      mensagem({ ...daTula, execucaoId: null, conteudo: "Você parou a resposta aqui." }),
    );
    await act(async () => {
      por("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(pedidosDe("conversas.parar")).toHaveLength(2);
  });

  it("Esc em qualquer ponto da área de escrever para, menos compondo um caractere", async () => {
    servicoDeConversas(["tula"]);
    await montar("tula");
    await escrever("limpa o cache do PC");
    await teclarEnter();
    const esc = (alvo: Element, isComposing = false) =>
      act(async () => {
        alvo.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing }));
      });

    // Compondo (acento, IME), o Esc é do teclado.
    await esc(por("textarea")!, true);
    expect(pedidosDe("conversas.parar")).toEqual([]);
    // No próprio botão, como o aria-keyshortcuts promete.
    await esc(botao("Parar"));
    expect(pedidosDe("conversas.parar")).toEqual([{ id: DA_TULA.id }]);
  });

  it("se o Parar some com o foco nele, o foco volta ao campo", async () => {
    servicoDeConversas(["tula"]);
    await montar("tula");
    await escrever("limpa o cache do PC");
    await teclarEnter();
    await emitir("conversas.parcial", { ...daTula, execucaoId: "01E9", texto: "Vendo" });
    await act(async () => botao("Parar").focus());
    expect(document.activeElement).toBe(botao("Parar"));

    // A resposta terminou sozinha, sem ninguém clicar: o botão sai com o foco nele.
    await emitir("conversas.mensagem", mensagem({ ...daTula, execucaoId: "01E9", conteudo: "Vendo." }));
    expect(botao("Parar")).toBeUndefined();
    expect(document.activeElement).toBe(por("textarea"));
  });

  it("bloco de código longo vem recolhido e resposta longa vem cortada, com Ver tudo", async () => {
    servicoDeConversas(["tula"]);
    await montar("tula");
    const script = Array.from({ length: 40 }, (_, i) => `Remove-Item C:\\temp\\${i}`).join("\n");
    await emitir(
      "conversas.mensagem",
      mensagem({
        ...daTula,
        execucaoId: "01E6",
        conteudo: `Rode isto:\n\`\`\`powershell\n${script}\n\`\`\``,
      }),
    );
    const codigo = por<HTMLElement>(".fala-codigo")!;
    expect(codigo.hidden).toBe(true);
    const mostrar = botao("Mostrar 40 linhas de código");
    expect(mostrar.getAttribute("aria-expanded")).toBe("false");
    expect(mostrar.getAttribute("aria-controls")).toBe(codigo.id);
    await act(async () => mostrar.click());
    expect(codigo.hidden).toBe(false);
    expect(codigo.textContent).toBe(script);
    expect(botao("Recolher o código").getAttribute("aria-expanded")).toBe("true");

    const longa = "Achei 12 pastas de cache. ".repeat(80).trim();
    await emitir("conversas.mensagem", mensagem({ ...daTula, execucaoId: "01E7", conteudo: longa }));
    const ultima = () => [...recipiente.querySelectorAll(".fala-texto")].at(-1)!;
    expect(ultima().textContent!.length).toBeLessThanOrEqual(LIMITE_FALA + "…Ver tudo".length);
    expect(ultima().textContent!.endsWith("…Ver tudo")).toBe(true);
    await act(async () => botao("Ver tudo").click());
    expect(ultima().textContent).toBe(`${longa}Ver menos`);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("a resposta que chega com um script longo já aparece recolhida", async () => {
    servicoDeConversas(["tula"]);
    await montar("tula");
    const linhas = Array.from({ length: 20 }, (_, i) => `del /q %TEMP%\\${i}`).join("\n");
    await emitir("conversas.parcial", {
      ...daTula,
      execucaoId: "01E8",
      texto: `Assim:\n\`\`\`bat\n${linhas}`,
    });
    expect(por<HTMLElement>(".fala-codigo")!.hidden).toBe(true);
    expect(botao("Mostrar 20 linhas de código")).toBeDefined();
  });
});

describe("confirmação de apagar", () => {
  it("o foco vai para Manter, Esc desiste e devolve o foco, e trocar de conversa fecha", async () => {
    servicoDeConversas();
    await montar("tula");
    await act(async () => botao("Apagar").click());
    expect(document.activeElement).toBe(botao("Manter"));

    await act(async () => {
      botao("Manter").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(botao("Apagar conversa")).toBeUndefined();
    expect(document.activeElement).toBe(botao("Apagar"));

    await act(async () => botao("Apagar").click());
    await act(async () => raiz!.render(<Agentes secao="nuno" ir={(d) => idas.push(d)} />));
    expect(por(".conversa-nome")!.textContent).toBe("Nuno");
    expect(botao("Apagar conversa")).toBeUndefined();
    expect(document.activeElement).not.toBe(botao("Apagar"));
    expect(pedidosDe("conversas.apagar")).toEqual([]);
  });
});

describe("página do agente", () => {
  const hoje = new Date();
  const as = (h: number, m = 0) =>
    new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate(), h, m).toISOString();
  const detalhe: ExecucaoDetalhada = {
    id: "01E9",
    agenteId: "tula",
    gatilho: "mensagem",
    provedorId: "p1",
    inicio: as(0, 1),
    fim: as(0, 2),
    estado: "ok",
    erro: null,
    falhaDoProvedor: null,
    tokensEntrada: null,
    tokensSaida: null,
    custoEstimadoMicrodolares: null,
    cobranca: "assinatura",
    resumo: "Criou lembrete da fatura para sexta",
    chamadas: [
      {
        id: "01CH",
        execucaoId: "01E9",
        ferramenta: "tarefas.criar",
        efeito: "interno",
        entrada: {},
        resultado: {},
        aprovacaoId: null,
        criadoEm: as(0, 1),
        desfeitaEm: null,
        desfazerAte: new Date(Date.now() + 3_600_000).toISOString(),
      },
    ],
  };

  function servicoDaTula(situacao: Partial<SituacaoAgente> = { atividade: "trabalhando" }) {
    let tula = agente("tula", situacao);
    falso.responder = (metodo) => {
      switch (metodo) {
        case "agentes.obter":
          return Promise.resolve(tula);
        case "agentes.capacidades":
          return Promise.resolve([
            { nome: "tarefas.criar", descricao: "Cria uma tarefa", efeito: "interno" },
            { nome: "github.comentar", descricao: "Comenta num PR", efeito: "externo" },
          ]);
        case "conexoes.listar":
          return Promise.resolve([]);
        case "execucoes.listar": {
          const { chamadas: _, ...execucao } = detalhe;
          return Promise.resolve({ itens: [execucao], proximo: null });
        }
        case "execucoes.obter":
          return Promise.resolve(detalhe);
        case "execucoes.desfazer":
          return Promise.resolve({ ...detalhe.chamadas[0], desfeitaEm: INSTANTE, desfazerAte: null });
        case "agentes.pausar":
          tula = agente("tula", { estado: "pausado" });
          return Promise.resolve([tula]);
        case "agentes.acordar":
          tula = agente("tula");
          return Promise.resolve(tula);
        default:
          return Promise.reject(new Error(`sem resposta para ${metodo}`));
      }
    };
  }

  it("mostra quem é, o que está fazendo, as permissões e o dia com desfazer", async () => {
    servicoDaTula();
    await montar("tula/pagina");
    expect(por("h1")!.textContent).toBe("Tula");
    expect(por(".pagina-agente-nome .selo")!.textContent).toBe("trabalhando");
    expect(recipiente.textContent).toContain("Agora: trabalhando");
    expect(por(".pagina-agente-permissao[data-tom='aviso']")!.textContent).toBe(
      "Pergunta antesgithub.comentar",
    );
    expect(recipiente.textContent).toContain("Hoje: 1 execução, pela assinatura.");
    expect(recipiente.textContent).toContain("Modelo escolhido · sua assinatura");
    expect(recipiente.textContent).toContain("Nenhum vigia ligado ainda.");

    await act(async () => botao("Desfazer: Criou lembrete da fatura para sexta").click());
    expect(pedidosDe("execucoes.desfazer")).toEqual([{ chamadaId: "01CH" }]);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("desfaz da última chamada para a primeira e para na primeira recusa", async () => {
    servicoDaTula();
    const base = falso.responder;
    const [primeira] = detalhe.chamadas;
    const segunda = { ...primeira!, id: "01CI", criadoEm: as(0, 2) };
    falso.responder = (metodo, dados) => {
      if (metodo === "execucoes.obter") return Promise.resolve({ ...detalhe, chamadas: [primeira, segunda] });
      if (metodo === "execucoes.desfazer") {
        return Promise.reject(new RecusaDoServico("o lembrete já foi apagado à mão"));
      }
      return base(metodo, dados);
    };
    await montar("tula/pagina");
    await act(async () => botao("Desfazer: Criou lembrete da fatura para sexta").click());
    // A segunda (a mais nova) vai primeiro; recusada, a primeira nem é pedida.
    expect(pedidosDe("execucoes.desfazer")).toEqual([{ chamadaId: "01CI" }]);
    expect(por('[role="alert"]')!.textContent).toBe("O lembrete já foi apagado à mão");
  });

  it("o dia diz a falha do provedor no passado e o erro de outra causa como veio", async () => {
    servicoDaTula();
    const base = falso.responder;
    const { chamadas: _, ...ok } = detalhe;
    const semLogin = {
      ...ok,
      id: "01EA",
      inicio: as(0, 3),
      estado: "erro",
      erro: "O Claude Code recusou o login: Not logged in · Please run /login",
      falhaDoProvedor: "credencial",
      resumo: null,
    };
    const outraCausa = {
      ...semLogin,
      id: "01EB",
      inicio: as(0, 4),
      erro: "O prazo de 5 min acabou",
      falhaDoProvedor: null,
    };
    const claude = {
      id: "p1",
      tipo: "claude-cli",
      nome: "Claude Code",
      modelo: null,
      baseUrl: null,
      temChave: false,
      testadoEm: null,
    };
    falso.responder = (metodo, dados) => {
      if (metodo === "execucoes.listar")
        return Promise.resolve({ itens: [outraCausa, semLogin, ok], proximo: null });
      if (metodo === "provedores.listar") return Promise.resolve([claude]);
      return base(metodo, dados);
    };
    await montar("tula/pagina");
    const linhas = [...recipiente.querySelectorAll(".pagina-agente-execucao-texto")].map(
      (l) => l.textContent,
    );
    expect(linhas).toEqual([
      "O prazo de 5 min acabou",
      "O Claude Code estava sem login.",
      "Criou lembrete da fatura para sexta",
    ]);
  });

  it("pausar vale na hora, e o botão vira retomar", async () => {
    servicoDaTula();
    await montar("tula/pagina");
    await act(async () => botao("Pausar a Tula").click());
    expect(pedidosDe("agentes.pausar")).toEqual([{ agenteId: "tula", ate: null }]);
    expect(botao("Retomar a Tula")).toBeDefined();
    expect(recipiente.textContent).toContain("Em pausa até você retomar");

    await act(async () => botao("Conversar").click());
    expect(idas).toEqual([{ area: "agentes", secao: "tula" }]);
  });

  it("dormindo por falha do provedor, Tentar agora acorda na hora e o botão sai", async () => {
    servicoDaTula({ estado: "dormindo", motivoSono: "fora_do_ar" });
    await montar("tula/pagina");
    // A ação urgente vem primeiro; restaurar o padrão fica depois de pausar.
    const acoes = [...recipiente.querySelectorAll(".pagina-agente-acoes button")].map((b) => b.textContent);
    expect(acoes.indexOf("Tentar agora")).toBe(0);
    expect(acoes.indexOf("Restaurar padrão")).toBe(acoes.length - 2);
    await act(async () => botao("Tentar agora").click());
    expect(pedidosDe("agentes.acordar")).toEqual([{ id: "tula" }]);
    expect(por(".pagina-agente-nome .selo")!.textContent).toBe("ocioso");
    expect(recipiente.textContent).not.toContain("Tentar agora");
  });

  it("no limite de uso, Tentar agora não aparece: ele espera sozinho", async () => {
    servicoDaTula({ estado: "dormindo", motivoSono: "limite" });
    await montar("tula/pagina");
    expect(por(".pagina-agente-nome .selo")!.textContent).toBe("dormindo");
    expect(recipiente.textContent).not.toContain("Tentar agora");
  });

  it("restaurar padrão pede confirmação no lugar: Manter desiste, Esc fecha, Restaurar volta ao de fábrica", async () => {
    servicoDaTula();
    const base = falso.responder;
    const restaurada = {
      ...agente("tula", { atividade: "trabalhando" }),
      nome: "Tula",
      instrucoes: "De fábrica.",
    };
    falso.responder = (metodo, dados) => {
      if (metodo === "agentes.restaurarPadrao") return Promise.resolve(restaurada);
      return base(metodo, dados);
    };
    await montar("tula/pagina");
    const restaurar = botao("Restaurar padrão");
    expect(restaurar.getAttribute("aria-expanded")).toBe("false");

    // Abre logo abaixo do cabeçalho, sem modal, com o foco em "Manter como está".
    await act(async () => restaurar.click());
    const confirmacao = por('[aria-label="Restaurar a Tula ao padrão de fábrica"]')!;
    expect(confirmacao.closest('[role="dialog"]')).toBeNull();
    expect(restaurar.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(botao("Manter como está"));
    expect(confirmacao.textContent).toContain("Não dá para desfazer.");
    expect(confirmacao.textContent).toContain("Modelo e reservaModelo escolhido · sua assinatura");
    expect(confirmacao.textContent).toContain("Ligada ou em pausacontinua ligada");
    expect(auditar(recipiente)).toEqual([]);

    await act(async () => botao("Manter como está").click());
    expect(por(".pagina-agente-confirmacao")).toBeNull();
    expect(document.activeElement).toBe(restaurar);

    await act(async () => restaurar.click());
    await act(async () => {
      botao("Manter como está").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(por(".pagina-agente-confirmacao")).toBeNull();
    expect(pedidosDe("agentes.restaurarPadrao")).toEqual([]);

    await act(async () => restaurar.click());
    const capacidadesAntes = pedidosDe("agentes.capacidades").length;
    await act(async () => botao("Restaurar a Tula").click());
    expect(pedidosDe("agentes.restaurarPadrao")).toEqual([{ id: "tula" }]);
    // As ferramentas voltaram: a página relê o que ela pode fazer.
    expect(pedidosDe("agentes.capacidades")).toHaveLength(capacidadesAntes + 1);
    expect(por(".pagina-agente-confirmacao")).toBeNull();
    expect(document.activeElement).toBe(botao("Restaurar padrão"));
    await act(async () => botao("Instruções").click());
    expect(por(".pagina-agente-instrucoes")!.textContent).toBe("De fábrica.");
  });

  // O selo fala da atividade ("erro", "parado"); o que fica é o estado guardado, no gênero dele.
  it.each([
    ["tula", "ativo", "erro", "Ligada ou em pausacontinua ligada"],
    ["tula", "pausado", "ocioso", "Ligada ou em pausacontinua em pausa"],
    ["tula", "dormindo", "ocioso", "Ligada ou em pausacontinua dormindo"],
    ["tula", "desligado", "ocioso", "Ligada ou em pausacontinua desligada"],
    ["nuno", "ativo", "erro", "Ligado ou em pausacontinua ligado"],
    ["nuno", "pausado", "ocioso", "Ligado ou em pausacontinua em pausa"],
    ["nuno", "dormindo", "ocioso", "Ligado ou em pausacontinua dormindo"],
    ["nuno", "desligado", "ocioso", "Ligado ou em pausacontinua desligado"],
  ] as const)("a confirmação diz que %s %s continua como está", async (id, estado, atividade, linha) => {
    servicoDaTula();
    const base = falso.responder;
    falso.responder = (metodo, dados) => {
      if (metodo === "agentes.obter") return Promise.resolve(agente(id, { estado, atividade }));
      return base(metodo, dados);
    };
    await montar(`${id}/pagina`);
    await act(async () => botao("Restaurar padrão").click());
    const linhas = [...recipiente.querySelectorAll(".pagina-agente-confirmacao-linha")].map(
      (l) => l.textContent,
    );
    expect(linhas).toContain(linha);
  });

  it("restaurar recusado deixa a confirmação aberta com o erro; agente criado por você não tem o botão", async () => {
    servicoDaTula();
    const base = falso.responder;
    falso.responder = (metodo, dados) => {
      if (metodo === "agentes.restaurarPadrao") {
        return Promise.reject(new RecusaDoServico("só os agentes de fábrica voltam ao padrão."));
      }
      return base(metodo, dados);
    };
    await montar("tula/pagina");
    await act(async () => botao("Restaurar padrão").click());
    await act(async () => botao("Restaurar a Tula").click());
    expect(por(".pagina-agente-confirmacao")).not.toBeNull();
    expect(por('[role="alert"]')!.textContent).toBe("Só os agentes de fábrica voltam ao padrão.");
    act(() => raiz?.unmount());
    recipiente.remove();

    falso.responder = (metodo, dados) => {
      if (metodo === "agentes.obter") return Promise.resolve({ ...agente("tula"), deFabrica: false });
      return base(metodo, dados);
    };
    await montar("tula/pagina");
    expect(por("h1")!.textContent).toBe("Tula");
    expect(botao("Restaurar padrão")).toBeUndefined();
  });

  it("as abas andam pelas setas e o histórico diz o custo com a fonte", async () => {
    servicoDaTula();
    await montar("tula/pagina");
    const abas = [...recipiente.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(abas.map((a) => a.textContent)).toEqual([
      "Visão geral",
      "Histórico",
      "Instruções",
      "Ferramentas",
      "Memória",
    ]);
    await act(async () => {
      abas[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(abas[1]!.getAttribute("aria-selected")).toBe("true");
    expect(por(".pagina-agente-custo")!.textContent).toBe("assinatura");
    await act(async () => abas[2]!.click());
    expect(por(".pagina-agente-instrucoes")!.textContent).toBe("Objetiva, acolhedora, precisa nos números.");
    expect(auditar(recipiente)).toEqual([]);
  });
});

describe("a fala que foi só o erro do provedor", () => {
  it("CLI sem login: a conversa diz como entrar, com o comando à parte, em vez do texto cru", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      vi.setSystemTime(new Date(2026, 9, 10, 2, 45, 10));
      const dormeAte = new Date(2026, 9, 10, 2, 46).toISOString();
      servicoDeConversas();
      const base = falso.responder;
      const ontem = mensagem({ conversaId: DA_TULA.id, conteudo: "Tula, ontem" });
      const antiga = mensagem({
        conversaId: DA_TULA.id,
        agenteId: "tula",
        execucaoId: "01E5",
        conteudo: "O Claude Code recusou o login: Not logged in",
        falhaDoProvedor: "credencial",
      });
      const deNovo = mensagem({ conversaId: DA_TULA.id, conteudo: "e agora?" });
      const outraCausa = mensagem({
        conversaId: DA_TULA.id,
        agenteId: "tula",
        execucaoId: "01E6",
        conteudo: "O prazo de 5 min acabou",
      });
      const pergunta = mensagem({ conversaId: DA_TULA.id, conteudo: "Tula, oi" });
      const cru = mensagem({
        conversaId: DA_TULA.id,
        agenteId: "tula",
        execucaoId: "01E7",
        conteudo: "O Claude Code recusou o login: Not logged in · Please run /login",
        falhaDoProvedor: "credencial",
      });
      falso.responder = (metodo, dados) => {
        if (metodo === "agentes.listar")
          return Promise.resolve([
            agente("tula", { estado: "dormindo", motivoSono: "credencial", dormeAte }),
          ]);
        if (metodo === "provedores.listar")
          return Promise.resolve([
            {
              id: "p1",
              tipo: "claude-cli",
              nome: "Claude Code",
              modelo: null,
              baseUrl: null,
              temChave: false,
              testadoEm: null,
            },
          ]);
        if (metodo === "conversas.mensagens")
          return Promise.resolve({
            itens: [cru, pergunta, outraCausa, deNovo, antiga, ontem],
            proximo: null,
          });
        return base(metodo, dados);
      };
      await montar("tula");

      const esperado = "O Claude Code está sem login. Entre no terminal com claude e tento de novo às 02:46.";
      // A antiga no passado, sem hora; o erro de outra causa como veio; a última com a hora de agora.
      expect(falas()).toEqual([
        "Você: Tula, ontem",
        "Tula: O Claude Code estava sem login.",
        "Você: e agora?",
        "Tula: O prazo de 5 min acabou",
        "Você: Tula, oi",
        `Tula: ${esperado}`,
      ]);
      expect(por(".conversa-mensagens .fala-texto code")!.textContent).toBe("claude");
      expect(recipiente.textContent).not.toContain("Not logged in");
      // A linha da lista diz o mesmo, numa linha só.
      expect(por('.conversas-item[aria-current="page"] .conversas-item-ultima')!.textContent).toBe(esperado);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("quem espera na conversa dormindo por falha do provedor", () => {
  it("a hora da nova tentativa chega: a fala não promete o passado", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      vi.setSystemTime(new Date(2026, 9, 10, 1, 12, 40));
      const dormeAte = new Date(2026, 9, 10, 1, 13, 20).toISOString();
      servicoDeConversas(["tula"]);
      const base = falso.responder;
      falso.responder = (metodo, dados) =>
        metodo === "agentes.listar"
          ? Promise.resolve([agente("tula", { estado: "dormindo", motivoSono: "fora_do_ar", dormeAte })])
          : base(metodo, dados);
      await montar();
      await escrever("Quanto já foi de mercado?");
      await teclarEnter();
      expect(falas()).toEqual([
        "Você: Quanto já foi de mercado?",
        "Tula: Modelo fora do ar, tenta de novo às 01:13",
      ]);
      // O relógio vira para 01:13: "às 01:13" já soaria passado.
      await act(async () => vi.advanceTimersByTime(20_000));
      expect(falas()[1]).toBe("Tula: Modelo fora do ar, tentando de novo");
    } finally {
      vi.useRealTimers();
    }
  });
});
