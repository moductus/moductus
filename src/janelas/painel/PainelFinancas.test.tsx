// @vitest-environment happy-dom
import type { FimDoMes, OrcamentoMes, SugestaoRemanejar, Vencimentos } from "@moductus/contrato";
import { RecusaDoServico } from "@moductus/contrato/cliente";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DESFAZER_APAGAR_MS } from "../../areas/financas/lancamentos.ts";
import { PrivacidadeContexto } from "../../componentes/privacidade.ts";
import { auditar } from "../../teste/acessibilidade.ts";
import { categoria, lancamento, linhaOrcamento, orcamentoMes, vencimento } from "../../teste/financas.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/*
 * O painel Finanças do dock (PainelFinancas.dc.html). A casca abre o painel pelo evento
 * `painel:area`; o canal é um serviço de mentira que responde o orçamento com a semana, a sugestão
 * de remanejar, o que vence, os últimos lançamentos e as categorias, e deixa disparar o
 * `financas.mudou` como o serviço. O relógio fica em quinta, 8 de outubro de 2026, 14:32 em São
 * Paulo: a semana vai de segunda, 5, a domingo, 11, e faltam 4 dias contando hoje.
 */
const eventosCasca = new Map<string, (e: { payload: unknown }) => void>();
const chamadasCasca: { comando: string; args: unknown }[] = [];
const casca = { falharCaptura: false, falharEnvio: false };
const mandados: { janela: string; evento: string; dados: unknown }[] = [];
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => undefined }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(async () => "C:/Users/eu/extrato.ofx"),
  save: vi.fn(async () => null),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (comando: string, args?: unknown) => {
    chamadasCasca.push({ comando, args });
    if (comando === "painel_area_atual") return null;
    if (comando === "servico_estado") return { estado: "pronto", porta: 1, token: "t" };
    if (comando === "dock_configuracao") return { lado: "esquerda", modo: "fixo", forma: "colada" };
    if (comando === "captura_alternar" && casca.falharCaptura) throw new Error("sem janela");
    return undefined;
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (nome: string, fn: (e: { payload: unknown }) => void) => {
    eventosCasca.set(nome, fn);
    return () => eventosCasca.delete(nome);
  }),
  emitTo: vi.fn(async (janela: string, evento: string, dados: unknown) => {
    if (casca.falharEnvio) throw new Error("janela sistema não existe");
    mandados.push({ janela, evento, dados });
  }),
}));

const AGORA = new Date("2026-10-08T17:32:00.000Z");

const CATEGORIAS = [
  categoria("mercado", "Mercado"),
  categoria("lazer", "Lazer"),
  categoria("transporte", "Transporte"),
];

const OUTUBRO: OrcamentoMes = orcamentoMes("2026-10", {
  linhas: [
    linhaOrcamento("mercado", 60_000, 68_000, 113, "estourado"),
    linhaOrcamento("lazer", 30_000, 16_000, 53, "ok"),
  ],
  limiteCentavos: 90_000,
  gastoCentavos: 84_000,
  semana: {
    inicio: "2026-10-05",
    fim: "2026-10-11",
    previstoCentavos: 60_000,
    gastoCentavos: 42_000,
    percentual: 70,
    sobraCentavos: 18_000,
    situacao: "ok",
    diasRestantes: 4,
  },
});

/** A fala do quadro: Mercado passou R$ 80, Lazer tem R$ 140 sobrando. */
const SUGESTAO: NonNullable<SugestaoRemanejar> = {
  pedido: { deCategoriaId: "lazer", paraCategoriaId: "mercado", mes: "2026-10", valorCentavos: 8_000 },
  passouCentavos: 8_000,
  sobraCentavos: 14_000,
};

/** O quadro: a fatura no sábado (até 3 dias, em aviso), a internet na segunda e a parcela no dia 15. */
const VENCE: Vencimentos = {
  itens: [
    vencimento("cartao", {
      tipo: "fatura",
      descricao: "Fatura do Nubank",
      venceEm: "2026-10-10",
      valorCentavos: 131_240,
    }),
    vencimento("internet", { venceEm: "2026-10-12" }),
    vencimento("notebook", {
      tipo: "divida",
      descricao: "Notebook",
      venceEm: "2026-10-15",
      valorCentavos: 38_000,
    }),
  ],
  totalCentavos: 179_230,
};

const ULTIMOS = [
  lancamento("l3", {
    descricao: "Mercado do bairro",
    categoriaId: "mercado",
    importacaoId: "imp1",
    origem: "importacao",
  }),
  lancamento("l2", { descricao: "Corrida de app", categoriaId: "transporte", valorCentavos: -2_390 }),
  lancamento("l1", { descricao: "Farmácia", data: "2026-10-07", valorCentavos: -4_100 }),
];

const servidor = {
  orcamento: OUTUBRO,
  sugestao: SUGESTAO as SugestaoRemanejar,
  vencimentos: VENCE,
  lancamentos: ULTIMOS,
  fimDoMes: null as FimDoMes | null | "sem atendente",
  falharLeitura: false,
  remanejar: async (): Promise<unknown> => ({ id: "r1", orcamento: OUTUBRO }),
};

const ouvintes = new Map<string, Set<(dados: unknown) => void>>();
const pedir = vi.fn(async (metodo: string, _dados?: unknown): Promise<unknown> => {
  if (metodo.startsWith("financas.") && servidor.falharLeitura && metodo !== "financas.remanejar") {
    throw new Error("caiu");
  }
  switch (metodo) {
    case "config.obter":
      return { config: { dia: { fuso: "America/Sao_Paulo" } }, portable: false, falhasAtalhos: {} };
    case "financas.orcamento":
      return servidor.orcamento;
    case "financas.sugestaoRemanejar":
      return servidor.sugestao;
    case "financas.vencimentos":
      return servidor.vencimentos;
    case "financas.lancamentos":
      return { itens: servidor.lancamentos, proximo: null };
    case "financas.fimDoMes":
      if (servidor.fimDoMes === "sem atendente") throw new Error("método financas.fimDoMes sem atendente");
      return servidor.fimDoMes;
    case "financas.categorias":
      return CATEGORIAS;
    case "financas.remanejar":
      return servidor.remanejar();
    case "financas.desfazerRemanejar":
      return OUTUBRO;
    case "arquivos.autorizar":
      return {
        id: "5f0c9a52-7d1e-4c43-9b8e-2a6f0d1c3b47",
        finalidade: "extrato",
        nome: "extrato.ofx",
        bytes: 2048,
        valeAte: "2026-10-08T17:42:00.000Z",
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
    pedir: (metodo: string, dados?: unknown) => pedir(metodo, dados),
  },
}));

const { Painel } = await import("./Painel.tsx");
const dialogo = await import("@tauri-apps/plugin-dialog");

let raiz: Root | null = null;
let recipiente: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  servidor.orcamento = OUTUBRO;
  servidor.sugestao = SUGESTAO;
  servidor.vencimentos = VENCE;
  servidor.lancamentos = ULTIMOS;
  servidor.fimDoMes = null;
  servidor.falharLeitura = false;
  servidor.remanejar = async () => ({ id: "r1", orcamento: OUTUBRO });
  casca.falharCaptura = false;
  casca.falharEnvio = false;
  pedir.mockClear();
  chamadasCasca.length = 0;
  mandados.length = 0;
});

afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  recipiente?.remove();
  ouvintes.clear();
  vi.useRealTimers();
});

async function montar(privacidade = false) {
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
  await act(async () =>
    raiz!.render(
      <PrivacidadeContexto value={privacidade}>
        <Painel />
      </PrivacidadeContexto>,
    ),
  );
  await abrir();
}

async function abrir() {
  await act(async () => eventosCasca.get("painel:area")?.({ payload: "financas" }));
  // O fuso chega e a leitura do dia se refaz; a resposta vem no quadro seguinte.
  await act(async () => undefined);
}

/** O timeout zero que leva o foco ao alvo estável. */
const esperarFoco = () => act(async () => new Promise((r) => setTimeout(r, 0)));

const por = (seletor: string, dentro: ParentNode = recipiente) => dentro.querySelector<HTMLElement>(seletor);
const todos = (seletor: string, dentro: ParentNode = recipiente) => [
  ...dentro.querySelectorAll<HTMLElement>(seletor),
];
const botao = (inicio: string, dentro: ParentNode = recipiente) =>
  todos("button", dentro).find((b) => texto(b)?.startsWith(inicio));
const secao = (titulo: string) =>
  todos("section").find((s) => texto(s.querySelector("h2")) === titulo) as HTMLElement;
const pedidosDe = (metodo: string) =>
  pedir.mock.calls.filter(([m]) => m === metodo).map(([, dados]) => dados as unknown);
const clicar = (b: HTMLElement | undefined) => act(async () => b!.click());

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

describe("painel Finanças (PainelFinancas.dc.html)", () => {
  it("a semana contra o previsto, a fala da Tula, o que vence, os últimos lançamentos e as duas ações", async () => {
    await montar();
    expect(texto(por(".painel-titulo"))).toBe("Finanças");
    expect(texto(por(".painel-subtitulo"))).toBe("Tula · outubro, semana 2");
    expect(texto(por(".pfin-semana"))).toBe(
      "Esta semana até domingo R$ 420 de R$ 600 Sobram R$ 180 para 4 dias.",
    );
    expect(por(".pfin-semana [role=progressbar]")?.getAttribute("aria-valuetext")).toBe("70% do previsto");
    expect(texto(por(".pfin-fala"))).toBe(
      "Tula Mercado passou R$ 80,00 do limite de outubro. Lazer tem R$ 140,00 sobrando: dá para remanejar R$ 80. Remanejar R$ 80 Deixar assim",
    );
    const vence = secao("Vence em breve");
    expect(texto(por(".pfin-rot", vence))).toBe("Vence em breve R$ 1.792,30");
    expect(todos(".pfin-vence-linha", vence).map((l) => texto(l))).toEqual([
      "sáb Fatura do Nubank R$ 1.312,40",
      "seg Internet R$ 99,90",
      "15 out Notebook R$ 380,00",
    ]);
    // Só o que vence em até 3 dias (o número do dock) fica no tom de aviso.
    expect(todos(".pfin-vence-linha", vence).map((l) => l.hasAttribute("data-perto"))).toEqual([
      true,
      false,
      false,
    ]);
    const ultimos = secao("Últimos lançamentos");
    expect(todos(".linha-lancamento-descricao", ultimos).map((d) => texto(d))).toEqual([
      "Mercado do bairro",
      "Corrida de app",
      "Farmácia",
    ]);
    expect(texto(por(".linha-lancamento-detalhe", ultimos))).toBe("Mercado · importado hoje");
    expect(todos(".pfin-acoes-botoes button").map((b) => texto(b))).toEqual([
      "Importar extrato",
      "Lançar gasto",
    ]);
    // O que vence olha a semana; os lançamentos vão até hoje, sem as parcelas de meses à frente.
    expect(pedidosDe("financas.vencimentos")).toContainEqual({ dias: 7 });
    expect(pedidosDe("financas.lancamentos")).toContainEqual({ fim: "2026-10-08", limite: 3 });
    expect(pedidosDe("financas.orcamento")).toContainEqual({ mes: "2026-10" });
    expect(auditar(recipiente)).toEqual([]);
  });

  it("ao abrir, o foco vai ao título", async () => {
    await montar();
    expect(document.activeElement).toBe(por(".painel-titulo"));
  });

  it("passou do previsto da semana: diz quanto, e a barra fica no tom de perigo", async () => {
    servidor.orcamento = {
      ...OUTUBRO,
      semana: {
        ...OUTUBRO.semana!,
        gastoCentavos: 66_000,
        percentual: 110,
        sobraCentavos: -6_000,
        situacao: "estourado",
        diasRestantes: 1,
        fim: "2026-10-08",
      },
    };
    await montar();
    expect(texto(por(".pfin-semana"))).toBe(
      "Esta semana só hoje R$ 660 de R$ 600 Passou R$ 60 do previsto da semana.",
    );
    expect(por(".pfin-semana .progresso")?.className).toContain("progresso--perigo");
  });

  it("sem limite no mês não há previsto: o cartão diz isso e leva ao Orçamento", async () => {
    servidor.orcamento = orcamentoMes("2026-10");
    servidor.sugestao = null;
    await montar();
    expect(texto(por(".pfin-semana"))).toBe(
      "Esta semana Sem limite em outubro: com um limite, a Tula mostra a semana contra o previsto. Pôr limite",
    );
    expect(por(".pfin-fala")).toBeNull();
    await clicar(botao("Pôr limite"));
    expect(chamadasCasca).toContainEqual({ comando: "sistema_abrir", args: { area: "financas/orcamento" } });
  });

  it("Remanejar manda o pedido da Tula direto; o Desfazer devolve, e o foco fica em lugar estável", async () => {
    await montar();
    await clicar(botao("Remanejar R$ 80"));
    expect(pedidosDe("financas.remanejar")).toEqual([SUGESTAO.pedido]);
    expect(por(".pfin-fala")).toBeNull();
    expect(texto(por(".pfin-remanejado"))).toBe("R$ 80 de Lazer para Mercado, só em outubro. Desfazer");
    await esperarFoco();
    expect(document.activeElement).toBe(botao("Desfazer"));
    await clicar(botao("Desfazer"));
    expect(pedidosDe("financas.desfazerRemanejar")).toEqual([{ id: "r1" }]);
    expect(por(".pfin-remanejado")).toBeNull();
    await esperarFoco();
    expect(document.activeElement).toBe(botao("Lançar gasto"));
  });

  it("o Desfazer some com o prazo; com o teclado nele, o foco segue no Lançar gasto", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(AGORA);
    await montar();
    await clicar(botao("Remanejar R$ 80"));
    // O timeout zero do foco conta como 1 ms no relógio falso.
    await act(async () => vi.advanceTimersByTime(1));
    expect(document.activeElement).toBe(botao("Desfazer"));
    await act(async () => vi.advanceTimersByTime(DESFAZER_APAGAR_MS));
    expect(por(".pfin-remanejado")).toBeNull();
    await act(async () => vi.advanceTimersByTime(1));
    expect(document.activeElement).toBe(botao("Lançar gasto"));
  });

  it("Remanejar recusado: a mensagem do serviço aparece e o botão segue para tentar de novo", async () => {
    servidor.remanejar = async () => {
      throw new RecusaDoServico("O limite de Lazer não cobre R$ 80,00.");
    };
    await montar();
    await clicar(botao("Remanejar R$ 80"));
    expect(texto(por(".pfin-fala [role=alert]"))).toBe("O limite de Lazer não cobre R$ 80,00.");
    expect((botao("Remanejar R$ 80") as HTMLButtonElement).disabled).toBe(false);
  });

  it("Deixar assim tira a fala, que não volta ao abrir de novo; o foco vai ao Lançar gasto", async () => {
    await montar();
    await clicar(botao("Deixar assim"));
    expect(por(".pfin-fala")).toBeNull();
    await esperarFoco();
    expect(document.activeElement).toBe(botao("Lançar gasto"));
    await abrir();
    expect(por(".pfin-fala")).toBeNull();
  });

  it("o gasto lançado pela captura aparece na hora, pelo financas.mudou", async () => {
    await montar();
    servidor.lancamentos = [lancamento("l4", { descricao: "Padaria", valorCentavos: -1_250 }), ...ULTIMOS];
    await act(async () => {
      ouvintes
        .get("financas.mudou")
        ?.forEach((fn) => fn({ partes: ["lancamentos"], lancamentos: [], apagados: [] }));
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => undefined);
    expect(texto(por(".linha-lancamento-descricao"))).toBe("Padaria");
  });

  it("leitura que falhou diz isso, com Tentar de novo; as ações seguem no pé", async () => {
    servidor.falharLeitura = true;
    await montar();
    expect(texto(por(".painel-secao-vazia"))).toBe("Não consegui ler as finanças agora. Tentar de novo");
    expect(botao("Lançar gasto")).toBeDefined();
    servidor.falharLeitura = false;
    await clicar(botao("Tentar de novo"));
    await act(async () => undefined);
    expect(por(".pfin-semana")).not.toBeNull();
  });

  it("modo privacidade: valores, nomes do que vence e descrições somem; o leitor de tela não ouve", async () => {
    await montar(true);
    const sensiveis = todos(
      ".pfin-semana .sensivel, .pfin-fala .valor, .pfin-vence .sensivel, .linha-lancamento .sensivel",
    );
    expect(sensiveis.length).toBeGreaterThan(10);
    expect(sensiveis.every((s) => s.hasAttribute("data-mascarado"))).toBe(true);
    expect(texto(por(".pfin-vence-nome"))).toContain("•••••");
    const lido = todos(".so-leitor", secao("Vence em breve")).map((s) => s.textContent);
    expect(lido.join(" ")).not.toMatch(/Nubank|1\.312|mil/);
  });

  it("perto do previsto: a barra fica no tom de aviso, com o percentual e a sobra do serviço", async () => {
    servidor.orcamento = {
      ...OUTUBRO,
      semana: {
        ...OUTUBRO.semana!,
        gastoCentavos: 51_000,
        percentual: 85,
        sobraCentavos: 9_000,
        situacao: "alerta",
      },
    };
    await montar();
    expect(texto(por(".pfin-semana"))).toBe(
      "Esta semana até domingo R$ 510 de R$ 600 Sobram R$ 90 para 4 dias.",
    );
    expect(por(".pfin-semana .progresso")?.className).toContain("progresso--aviso");
    expect(por(".pfin-semana [role=progressbar]")?.getAttribute("aria-valuetext")).toBe("85% do previsto");
  });

  it("sem o que remanejar, a Tula fala do mês que fechou; no modo privacidade, o texto sem valor", async () => {
    servidor.sugestao = null;
    servidor.fimDoMes = {
      mes: "2026-09",
      saidasCentavos: 321_400,
      limiteCentavos: 420_000,
      texto: "Setembro fechou com R$ 3.214,00 de R$ 4.200,00 previstos.",
      privado: "Setembro fechou com R$ ••• de R$ ••• previstos.",
    };
    await montar();
    expect(texto(por(".pfin-fim-do-mes"))).toBe(
      "Tula Setembro fechou com R$ 3.214,00 de R$ 4.200,00 previstos.",
    );
    expect(pedidosDe("financas.fimDoMes")).toHaveLength(1);
    act(() => raiz?.unmount());
    recipiente.remove();

    await montar(true);
    expect(texto(por(".pfin-fim-do-mes"))).toBe("Tula Setembro fechou com R$ ••• de R$ ••• previstos.");
    expect(recipiente.textContent).not.toContain("3.214");
  });

  it("com o que remanejar, a fala é a do remanejar; deixada, volta a do fim do mês", async () => {
    servidor.fimDoMes = {
      mes: "2026-09",
      saidasCentavos: 321_400,
      limiteCentavos: null,
      texto: "Setembro fechou com R$ 3.214,00 em gastos.",
      privado: "Setembro fechou com R$ ••• em gastos.",
    };
    await montar();
    expect(por(".pfin-fim-do-mes")).toBeNull();
    await clicar(botao("Deixar assim"));
    expect(texto(por(".pfin-fim-do-mes"))).toBe("Tula Setembro fechou com R$ 3.214,00 em gastos.");
  });

  it("serviço sem a fala do fim do mês: o painel segue sem ela", async () => {
    servidor.sugestao = null;
    servidor.fimDoMes = "sem atendente";
    await montar();
    expect(por(".pfin-semana")).not.toBeNull();
    expect(por(".pfin-fim-do-mes")).toBeNull();
  });

  it("nada vence em real: o total some em vez de mostrar R$ 0,00", async () => {
    servidor.vencimentos = {
      itens: [vencimento("aws", { descricao: "AWS", moeda: "USD", valorCentavos: 5_000 })],
      totalCentavos: 0,
    };
    await montar();
    const vence = secao("Vence em breve");
    expect(texto(por(".pfin-rot", vence))).toBe("Vence em breve");
    expect(texto(por(".pfin-vence-linha", vence))).toBe("seg AWS US$ 50,00");
  });

  it("conta em outra moeda: a linha leva a moeda dela e o total diz que é em real", async () => {
    servidor.vencimentos = {
      itens: [...VENCE.itens, vencimento("aws", { descricao: "AWS", moeda: "USD", valorCentavos: 5_000 })],
      totalCentavos: 179_230,
    };
    await montar();
    const vence = secao("Vence em breve");
    expect(texto(por(".pfin-rot", vence))).toBe("Vence em breve R$ 1.792,30 em real");
    expect(texto(todos(".pfin-vence-linha", vence).at(-1))).toBe("seg AWS US$ 50,00");
  });

  it("nada vencendo e nenhum lançamento: cada parte diz o que fazer", async () => {
    servidor.vencimentos = { itens: [], totalCentavos: 0 };
    servidor.lancamentos = [];
    await montar();
    expect(texto(secao("Vence em breve"))).toBe("Vence em breve Nada vence nos próximos 7 dias.");
    expect(texto(secao("Últimos lançamentos"))).toBe(
      "Últimos lançamentos Nenhum lançamento ainda. Lance um gasto ou importe um extrato.",
    );
  });

  it("Lançar gasto abre a captura; se ela não abre, diz isso", async () => {
    await montar();
    await clicar(botao("Lançar gasto"));
    expect(chamadasCasca.map((c) => c.comando)).toContain("captura_alternar");
    casca.falharCaptura = true;
    await clicar(botao("Lançar gasto"));
    expect(texto(por(".pfin-acoes [role=alert]"))).toBe("Não consegui abrir a captura agora. Tente de novo.");
  });

  it("Importar extrato: o escolhido vai à importação do Sistema; um comprovante não vai", async () => {
    await montar();
    await clicar(botao("Importar extrato"));
    expect(mandados).toEqual([
      {
        janela: "sistema",
        evento: "financas:extrato",
        dados: expect.objectContaining({ finalidade: "extrato", nome: "extrato.ofx" }),
      },
    ]);
    expect(chamadasCasca).toContainEqual({ comando: "sistema_abrir", args: { area: "financas/importar" } });

    mandados.length = 0;
    vi.mocked(dialogo.open).mockResolvedValueOnce("C:/Users/eu/recibo.png");
    pedir.mockImplementationOnce(async () => ({
      id: "7a1c9a52-7d1e-4c43-9b8e-2a6f0d1c3b47",
      finalidade: "comprovante",
      nome: "recibo.png",
      bytes: 4096,
      valeAte: "2026-10-08T17:42:00.000Z",
    }));
    await clicar(botao("Importar extrato"));
    expect(mandados).toEqual([]);
    expect(texto(por(".pfin-acoes [role=alert]"))).toBe(
      "recibo.png é um comprovante: leia em Finanças › Comprovante, no Sistema.",
    );
  });

  it("o extrato que não chega ao Sistema diz isso e não abre a importação", async () => {
    casca.falharEnvio = true;
    await montar();
    await clicar(botao("Importar extrato"));
    expect(mandados).toEqual([]);
    expect(texto(por(".pfin-acoes [role=alert]"))).toBe(
      "Não consegui levar o extrato ao Sistema. Tente de novo.",
    );
    expect(chamadasCasca.map((c) => c.comando)).not.toContain("sistema_abrir");
  });
});
