// @vitest-environment happy-dom
import type { Conta, Recorrente, SugestaoRecorrente } from "@moductus/contrato";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacidadeContexto } from "../../componentes/privacidade.ts";
import { auditar } from "../../teste/acessibilidade.ts";
import { Financas } from "./Financas.tsx";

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

const conta = (id: string, nome: string, extra: Partial<Conta> = {}): Conta => ({
  id,
  nome,
  tipo: "corrente",
  banco: null,
  moeda: "BRL",
  saldoInicialCentavos: 0,
  saldoInicialEm: null,
  diaFechamento: null,
  diaVencimento: null,
  limiteCentavos: null,
  contaPagamentoId: null,
  ativa: true,
  saldoCentavos: 0,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const CONTAS = [conta("nubank", "Nubank"), conta("coop", "Cooperativa")];

const CATEGORIAS = [
  { id: "casa", nome: "Casa", categoriaPaiId: null, cor: "areia" },
  { id: "contas", nome: "Contas", categoriaPaiId: "casa", cor: null },
  { id: "lazer", nome: "Lazer", categoriaPaiId: null, cor: "verde" },
  { id: "saude", nome: "Saúde", categoriaPaiId: null, cor: "vermelho" },
].map((c) => ({
  ...c,
  tipo: "gasto",
  arquivada: false,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
}));

const recorrente = (id: string, descricao: string, extra: Partial<Recorrente>): Recorrente => ({
  id,
  descricao,
  valorCentavos: -10_000,
  categoriaId: "contas",
  contaId: "nubank",
  regra: "FREQ=MONTHLY;BYMONTHDAY=10",
  proximaEm: "2026-12-10",
  ativa: true,
  detectadaAutomaticamente: false,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

// Como o serviço devolve: as ativas pela próxima data, depois as pausadas.
const RECORRENTES = [
  recorrente("celular", "Celular", {
    valorCentavos: -5_990,
    contaId: "coop",
    regra: "FREQ=MONTHLY;BYMONTHDAY=22",
    proximaEm: "2026-11-22",
  }),
  recorrente("internet", "Internet", {
    valorCentavos: -9_990,
    contaId: "coop",
    regra: "FREQ=MONTHLY;BYMONTHDAY=3",
    proximaEm: "2026-12-03",
  }),
  recorrente("energia", "Energia", {
    valorCentavos: -18_640,
    regra: "FREQ=MONTHLY;BYMONTHDAY=15",
    proximaEm: "2026-12-15",
  }),
  recorrente("academia", "Academia", {
    valorCentavos: -11_990,
    categoriaId: "saude",
    contaId: "coop",
    proximaEm: "2026-12-10",
    ativa: false,
  }),
];

const SUGESTOES: SugestaoRecorrente[] = [
  {
    chave: "saida:PG STREAMING VIDEO",
    descricao: "PG *STREAMING VIDEO",
    valorCentavos: -3_990,
    categoriaId: "lazer",
    contaId: "coop",
    regra: "FREQ=MONTHLY;BYMONTHDAY=12",
    proximaEm: "2026-12-12",
    ocorrencias: ["2026-09-12", "2026-10-12", "2026-11-12"],
  },
  {
    chave: "saida:PG NUVEM ARQUIVOS",
    descricao: "PG *NUVEM ARQUIVOS",
    valorCentavos: -990,
    categoriaId: null,
    contaId: "coop",
    regra: "FREQ=MONTHLY;BYMONTHDAY=8",
    proximaEm: "2026-12-08",
    ocorrencias: ["2026-09-08", "2026-10-08", "2026-11-08"],
  },
];

function responder() {
  falso.servidor = {
    "config.obter": { config: { dia: { fuso: "America/Sao_Paulo" } }, portable: false, falhasAtalhos: {} },
    "financas.contas": CONTAS,
    "financas.categorias": CATEGORIAS,
    "financas.recorrentes": RECORRENTES,
    "financas.sugestoesRecorrentes": SUGESTOES,
    "financas.definirRecorrente": (m: { id: string }) => ({
      ...RECORRENTES.find((r) => r.id === m.id)!,
      ...m,
    }),
    "financas.criarRecorrente": (n: Partial<Recorrente>) =>
      recorrente("nova", n.descricao ?? "", { ...n, proximaEm: "2026-12-20" }),
    "financas.aceitarRecorrente": () => recorrente("aceita", "PG *STREAMING VIDEO", {}),
    "financas.recusarRecorrente": () => SUGESTOES.slice(0, 1),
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
        <Financas secao="recorrentes" ir={vi.fn()} />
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
const linha = (nome: string) =>
  todos(".rec-abrir").find((b) => por(".rec-descricao", b)?.textContent === nome) ?? null;

/** Escreve num campo controlado pelo React (o `value` nativo e o evento de entrada). */
async function escrever(campo: HTMLInputElement, valor: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const campoDe = (rotulo: string, dentro: ParentNode = recipiente) => {
  const label = todos("label", dentro).find((l) => l.textContent === rotulo);
  return label
    ? (dentro.querySelector<HTMLInputElement | HTMLSelectElement>(
        `#${CSS.escape(label.htmlFor)}`,
      ) as HTMLInputElement)
    : null;
};

describe("Finanças · recorrentes", () => {
  it("lista pela próxima data, com os três números e a fala da Tula, como o quadro", async () => {
    await montar();
    expect(por(".pagina-titulo")?.textContent).toBe("Recorrentes");
    expect(por(".pagina-data")?.textContent).toBe("Finanças · contas fixas e assinaturas");
    expect(texto(secao("Por mês, estimado"))).toBe("Por mês, estimado R$ 346,20 3 ativas");
    expect(texto(secao("Nos próximos 7 dias"))).toBe("Nos próximos 7 dias R$ 59,90 Celular, amanhã");
    expect(texto(secao("Sugeridas pela Tula"))).toBe("Sugeridas pela Tula R$ 49,80 2 para revisar");
    expect(texto(por(".rec-faixa"))).toBe(
      "Tula Achei 2 gastos que se repetem todo mês. Quer revisar? Revisar as 2 Agora não",
    );

    expect(todos(".rec-grupo-cabeca").map(texto)).toEqual([
      "Nos próximos 7 dias R$ 59,90",
      "Depois R$ 286,30",
      "Pausadas",
    ]);
    expect(todos(".rec-abrir").map(texto)).toEqual([
      "Celular Casa › Contas · Cooperativa · mensal dom 22 nov amanhã − R$ 59,90 fixo",
      "Internet Casa › Contas · Cooperativa · mensal qui 3 dez − R$ 99,90 fixo",
      "Energia Casa › Contas · Nubank · mensal ter 15 dez − R$ 186,40 fixo",
      "Academia Saúde · Cooperativa · mensal pausada − R$ 119,90 fixo",
    ]);
    // A cor é a da categoria, ou a da mãe na filha sem cor.
    expect(por(".rec-cor", linha("Celular")!)?.style.background).toBe("var(--categoria-areia)");
    expect(auditar(recipiente)).toEqual([]);

    // "Agora não" tira a fala sem dispensar nada no serviço.
    await clicar(botao("Agora não")!);
    expect(por(".rec-faixa")).toBeNull();
    expect(pedidosDe("financas.recusarRecorrente")).toEqual([]);
  });

  it("cria uma recorrente com as próximas datas na hora", async () => {
    await montar();
    await clicar(botao("Nova recorrente")!);
    const nova = painel("Nova recorrente")!;
    await escrever(campoDe("Descrição", nova)!, "Seguro do carro");
    await escrever(por(".lanc-valor-entrada", nova) as HTMLInputElement, "148,60");
    await escrever(campoDe("No dia", nova)!, "20");
    await escrever(campoDe("Começa em", nova)!, "2026-12-20");
    expect(todos(".rec-previa-linha", nova).map(texto)).toEqual([
      "dom 20 dez − R$ 148,60",
      "qua 20 jan 2027 − R$ 148,60",
      "sáb 20 fev 2027 − R$ 148,60",
    ]);
    // O dia 31 é o último do mês, e a nota diz isso.
    await escrever(campoDe("No dia", nova)!, "31");
    expect(texto(por(".rec-previa", nova))).toContain("Em mês sem o dia 31, vale o último.");
    expect(todos(".rec-previa-linha > span:first-child", nova).map((s) => s.textContent)).toEqual([
      "qui 31 dez",
      "dom 31 jan 2027",
      "dom 28 fev 2027",
    ]);
    await escrever(campoDe("No dia", nova)!, "20");

    await clicar(botao("Criar recorrente", nova)!);
    expect(pedidosDe("financas.criarRecorrente")).toEqual([
      {
        descricao: "Seguro do carro",
        valorCentavos: -14_860,
        categoriaId: null,
        contaId: "nubank",
        regra: "FREQ=MONTHLY;BYMONTHDAY=20",
        comecaEm: "2026-12-20",
      },
    ]);
    expect(painel("Nova recorrente")).toBeNull();
  });

  it("sem descrição ou valor, a nova recorrente diz o que falta e não grava", async () => {
    await montar();
    await clicar(botao("Nova recorrente")!);
    const nova = painel("Nova recorrente")!;
    await clicar(botao("Criar recorrente", nova)!);
    expect(por('[role="alert"]', nova)?.textContent).toBe("Escreva a descrição.");
    await escrever(campoDe("Descrição", nova)!, "Seguro");
    await clicar(botao("Criar recorrente", nova)!);
    expect(por('[role="alert"]', nova)?.textContent).toBe("Escreva o valor estimado, como 148,60.");
    expect(pedidosDe("financas.criarRecorrente")).toEqual([]);
  });

  it("pausa com desfazer, muda o dia e retoma a pausada", async () => {
    await montar();
    await clicar(linha("Energia")!);
    const detalhe = painel("Recorrente aberta")!;
    expect(texto(por(".tarefas-detalhe-rotulo", detalhe))).toBe("Recorrente · Casa › Contas");
    expect(texto(detalhe)).toContain(
      "Próxima em ter 15 dez. A Tula avisa 3 dias antes; a recorrente não lança nada sozinha.",
    );

    // Mudar o dia grava a regra nova; o serviço recalcula a próxima data.
    const dia = campoDe("No dia", detalhe)!;
    await act(async () => {
      dia.value = "18";
      dia.dispatchEvent(new FocusEvent("blur"));
      dia.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(pedidosDe("financas.definirRecorrente")).toEqual([
      { id: "energia", regra: "FREQ=MONTHLY;BYMONTHDAY=18" },
    ]);

    await clicar(botao("Pausar recorrente", detalhe)!);
    expect(pedidosDe("financas.definirRecorrente").at(-1)).toEqual({ id: "energia", ativa: false });
    expect(texto(por(".dia-desfazer"))).toBe("Energia pausada. Saiu dos avisos e da previsão. Desfazer");
    await clicar(botao("Desfazer")!);
    expect(pedidosDe("financas.definirRecorrente").at(-1)).toEqual({ id: "energia", ativa: true });

    await clicar(linha("Academia")!);
    const pausada = painel("Recorrente pausada")!;
    expect(texto(por(".rec-dados", pausada))).toBe(
      "Valor − R$ 119,90, fixo Conta Cooperativa Repete Todo mês, no dia 10",
    );
    expect(texto(por(".rec-retomar", pausada))).toBe("Retomar volta em qui 10 dez, − R$ 119,90");
    await clicar(botao("Retomar", pausada)!);
    expect(pedidosDe("financas.definirRecorrente").at(-1)).toEqual({ id: "academia", ativa: true });
    expect(auditar(recipiente)).toEqual([]);
  });

  it("a sugestão da Tula: criar vira recorrente, agora não dispensa", async () => {
    await montar();
    await clicar(botao("Revisar as 2")!);
    const sugestoes = painel("Sugestões de recorrente")!;
    expect(texto(por(".fala", sugestoes))).toBe(
      "Tula Achei 2 gastos que se repetem todo mês. Juntos, somam R$ 49,80.",
    );
    const streaming = por('section[aria-label="PG *STREAMING VIDEO"]', sugestoes)!;
    expect(texto(streaming)).toBe(
      "PG *STREAMING VIDEO − R$ 39,90 Cooperativa Visto em 12/09, 12/10 e 12/11. Vira: Lazer · todo mês, no dia 12 · próxima sáb 12 dez. Criar recorrente Agora não",
    );
    await clicar(botao("Criar recorrente", streaming)!);
    expect(pedidosDe("financas.aceitarRecorrente")).toEqual([{ chave: "saida:PG STREAMING VIDEO" }]);

    const nuvem = por('section[aria-label="PG *NUVEM ARQUIVOS"]', sugestoes)!;
    await clicar(botao("Agora não", nuvem)!);
    expect(pedidosDe("financas.recusarRecorrente")).toEqual([{ chave: "saida:PG NUVEM ARQUIVOS" }]);

    await clicar(botao("Criar as 2 recorrentes", sugestoes)!);
    expect(pedidosDe("financas.aceitarRecorrente")).toEqual([
      { chave: "saida:PG STREAMING VIDEO" },
      { chave: "saida:PG STREAMING VIDEO" },
      { chave: "saida:PG NUVEM ARQUIVOS" },
    ]);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("recarrega quando o dinheiro muda, e sem recorrente nenhuma explica o que é", async () => {
    falso.servidor["financas.recorrentes"] = [];
    falso.servidor["financas.sugestoesRecorrentes"] = [];
    await montar();
    expect(texto(por(".estado-vazio-titulo"))).toBe("Nenhuma recorrente ainda");
    falso.servidor["financas.recorrentes"] = RECORRENTES;
    await act(async () => {
      for (const fn of falso.ouvintes.get("financas.mudou") ?? [])
        fn({ partes: ["recorrentes"], lancamentos: [], apagados: [] });
      vi.advanceTimersByTime(0);
    });
    expect(todos(".rec-abrir")).toHaveLength(4);
  });

  it("com o modo privacidade, valores, descrições e contas ficam escondidos", async () => {
    await montar(true);
    const visivel = (el: Element) => {
      const copia = el.cloneNode(true) as Element;
      copia.querySelectorAll("[data-mascarado]").forEach((s) => s.remove());
      return texto(copia) ?? "";
    };
    expect(visivel(por(".rec-conteudo")!)).not.toMatch(/\d+,\d{2}/);
    expect(visivel(por(".rec-lista")!)).not.toMatch(/Celular|Cooperativa|Nubank/);
    expect(auditar(recipiente)).toEqual([]);

    // No detalhe, a descrição e a conta viram texto mascarado só para ler.
    await clicar(por('[data-recorrente="energia"] .rec-abrir')!);
    const detalhe = painel("Recorrente aberta")!;
    expect(todos("input", detalhe).map((i) => (i as HTMLInputElement).value)).not.toContain("Energia");
    expect(todos("select", detalhe).map((s) => texto(s))).not.toContainEqual(expect.stringMatching(/Nubank/));
    expect(visivel(detalhe)).not.toMatch(/Energia|Nubank|\d+,\d{2}/);
    await clicar(por('[aria-label="Fechar o detalhe"]', detalhe)!);

    // Nas sugestões, nem o nome da seção conta a descrição ao leitor de tela.
    await clicar(botao("Revisar as 2")!);
    const sugestoes = painel("Sugestões de recorrente")!;
    expect(todos("section", sugestoes).map((s) => s.getAttribute("aria-label"))).toEqual([
      "Sugestão 1 de 2",
      "Sugestão 2 de 2",
    ]);
    expect(visivel(sugestoes)).not.toMatch(/STREAMING|NUVEM|Cooperativa|\d+,\d{2}/);
    expect(auditar(recipiente)).toEqual([]);
  });

  it("o foco: abre no primeiro campo e volta a quem abriu ao fechar", async () => {
    await montar();
    const celular = linha("Celular")!;
    celular.focus();
    await clicar(celular);
    const detalhe = painel("Recorrente aberta")!;
    expect(document.activeElement).toBe(campoDe("Descrição", detalhe));
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(painel("Recorrente aberta")).toBeNull();
    expect(document.activeElement).toBe(linha("Celular"));

    const nova = botao("Nova recorrente")!;
    nova.focus();
    await clicar(nova);
    expect(document.activeElement).toBe(campoDe("Descrição", painel("Nova recorrente")!));
    await clicar(botao("Cancelar", painel("Nova recorrente")!)!);
    expect(document.activeElement).toBe(botao("Nova recorrente"));

    const revisar = botao("Revisar as 2")!;
    revisar.focus();
    await clicar(revisar);
    expect(document.activeElement?.textContent).toBe("Criar recorrente");
  });

  it("o foco segue o Pausar, o Retomar e o Desfazer, mesmo com a linha mudando de grupo", async () => {
    let energiaAtiva = true;
    falso.servidor["financas.recorrentes"] = () =>
      RECORRENTES.map((r) => (r.id === "energia" ? { ...r, ativa: energiaAtiva } : r));
    falso.servidor["financas.definirRecorrente"] = (m: { id: string; ativa?: boolean }) => {
      if (m.id === "energia" && m.ativa !== undefined) energiaAtiva = m.ativa;
      return { ...RECORRENTES.find((r) => r.id === m.id)!, ...m };
    };
    const mudou = () =>
      act(async () => {
        for (const fn of falso.ouvintes.get("financas.mudou") ?? [])
          fn({ partes: ["recorrentes"], lancamentos: [], apagados: [] });
        vi.advanceTimersByTime(0);
      });
    await montar();
    const energia = linha("Energia")!;
    energia.focus();
    await clicar(energia);

    // Pausar: o painel vira o da pausada e o foco vai ao Retomar, que fica no lugar.
    const pausar = botao("Pausar recorrente", painel("Recorrente aberta")!)!;
    pausar.focus();
    await clicar(pausar);
    await mudou();
    expect(painel("Recorrente pausada")).not.toBeNull();
    expect(document.activeElement?.textContent).toBe("Retomar");

    // Desfazer: o botão some, e o foco vai à linha da recorrente, que segue para as ativas.
    const desfazer = botao("Desfazer")!;
    desfazer.focus();
    await clicar(desfazer);
    expect(por(".dia-desfazer")).toBeNull();
    expect(document.activeElement).toBe(linha("Energia"));
    await mudou();
    expect(linha("Energia")!.closest("section")?.getAttribute("aria-label")).toBe("Depois");
    expect(document.activeElement).toBe(linha("Energia"));

    // Retomar no painel: o foco vai ao Pausar.
    await clicar(botao("Pausar recorrente", painel("Recorrente aberta")!)!);
    await mudou();
    await clicar(botao("Retomar", painel("Recorrente pausada")!)!);
    await mudou();
    expect(document.activeElement?.textContent).toBe("Pausar recorrente");

    // Fechar com a linha de quem abriu já fora da tela: o foco vai à linha da recorrente.
    await clicar(por('[aria-label="Fechar o detalhe"]')!);
    expect(document.activeElement).toBe(linha("Energia"));
  });

  it("sem resposta do serviço, diz o que houve e tenta de novo", async () => {
    delete falso.servidor["financas.recorrentes"];
    await montar();
    expect(texto(por(".estado-vazio-titulo"))).toBe("O serviço não respondeu");
    falso.servidor["financas.recorrentes"] = RECORRENTES;
    await clicar(botao("Tentar de novo")!);
    expect(todos(".rec-abrir")).toHaveLength(4);
  });

  it("a recorrente de uma conta em dólar fica com a moeda da conta e fora da soma em real", async () => {
    falso.servidor["financas.contas"] = [...CONTAS, conta("viagem", "Conta em dólar", { moeda: "USD" })];
    falso.servidor["financas.recorrentes"] = [
      ...RECORRENTES,
      recorrente("nuvem", "Nuvem", { valorCentavos: -1_000, contaId: "viagem", proximaEm: "2026-11-23" }),
    ];
    await montar();
    expect(texto(linha("Nuvem"))).toContain("US$ 10,00");
    expect(texto(secao("Por mês, estimado"))).toBe("Por mês, estimado R$ 346,20 4 ativas");
    expect(todos(".rec-grupo-cabeca").map(texto)[0]).toBe("Nos próximos 7 dias R$ 59,90");
  });
});
