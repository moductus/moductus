// @vitest-environment happy-dom
import {
  formatarCentavos,
  type AutorizacaoArquivo,
  type CampoComprovante,
  type Categoria,
  type ComprovanteLido,
  type Conta,
  type Lancamento,
} from "@moductus/contrato";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacidadeContexto } from "../../componentes/privacidade.ts";
import { DESFAZER_MS } from "../../janelas/painel/Dia.tsx";
import { auditar } from "../../teste/acessibilidade.ts";
import { Financas } from "./Financas.tsx";
import { ESPERA_PREVIA_MS } from "./NovoLancamento.tsx";

type EventoSoltar =
  { type: "enter"; paths: string[] } | { type: "drop"; paths: string[] } | { type: "leave" };

// O serviço é falso: responde pelo `servidor` (valor, função do pedido ou promessa) e guarda os
// pedidos. A janela entrega o soltar pelo `soltar`; o diálogo do Windows é o `escolher`.
const falso = vi.hoisted(() => ({
  pedidos: [] as { metodo: string; dados: unknown }[],
  servidor: {} as Record<string, unknown>,
  soltar: null as ((evento: { payload: EventoSoltar }) => void) | null,
  escolher: vi.fn<(primeiro?: string) => Promise<string | null>>(),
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
    ouvir: () => () => undefined,
  },
}));
vi.mock("../../nativo/eventos.ts", () => ({
  useServico: () => ({ estado: "pronto", porta: 1, token: "t" }),
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (fn: (evento: { payload: EventoSoltar }) => void) => {
      falso.soltar = fn;
      return Promise.resolve(() => {
        falso.soltar = null;
      });
    },
  }),
}));
vi.mock("../../nativo/arquivos.ts", async (original) => ({
  ...(await original<typeof import("../../nativo/arquivos.ts")>()),
  escolherArquivoDoUsuario: falso.escolher,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AGORA = new Date("2026-11-21T15:00:00.000Z");
const INSTANTE = "2026-11-01T12:00:00.000Z";
const ORIGEM = { origem: "usuario" as const, agenteId: null, execucaoId: null };
const CAMINHO = "C:\\Users\\eu\\Pictures\\pix-mercado.png";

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

// O cartão vem primeiro: o Pix tem de ir à primeira conta que não é cartão.
const CONTAS = [
  conta("cartao", "Cartão Nubank", { tipo: "cartao", diaFechamento: 3, diaVencimento: 10 }),
  conta("nubank", "Nubank"),
];

const categoria = (id: string, nome: string, extra: Partial<Categoria> = {}): Categoria => ({
  id,
  nome,
  categoriaPaiId: null,
  tipo: "gasto",
  cor: null,
  arquivada: false,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const CATEGORIAS = [
  categoria("casa", "Casa"),
  categoria("mercado", "Mercado", { categoriaPaiId: "casa" }),
  categoria("compras", "Compras"),
  categoria("salario", "Salário", { tipo: "receita" }),
];

const lanc = (id: string, extra: Partial<Lancamento> = {}): Lancamento => ({
  id,
  contaId: "nubank",
  data: "2026-11-20",
  descricao: "Mercado Bom Preço",
  descricaoOriginal: null,
  valorCentavos: -8640,
  moeda: "BRL",
  categoriaId: null,
  faturaId: null,
  parcelaNumero: null,
  parcelaTotal: null,
  compraId: null,
  transferenciaId: null,
  recorrenciaId: null,
  dividaId: null,
  importacaoId: null,
  idExterno: null,
  conciliado: false,
  notas: null,
  ...ORIGEM,
  criadoEm: "2026-11-20T21:45:00.000Z",
  atualizadoEm: "2026-11-20T21:45:00.000Z",
  ...extra,
});

const AUTORIZACAO: AutorizacaoArquivo = {
  id: "5f0c9a52-7d1e-4c43-9b8e-2a6f0d1c3b47",
  finalidade: "comprovante",
  nome: "pix-mercado.png",
  bytes: 1_258_291,
  valeAte: "2026-11-21T15:10:00.000Z",
};

const TEXTO = [
  "Pix enviado",
  "20/11/2026 às 18:42",
  "Valor",
  "R$ 86,40",
  "Para",
  "MERCADO BOM PRECO LTDA",
  "CNPJ",
  "00.000.000/0001-00",
].join("\n");

/** O trecho do texto que deu o campo, pela posição do pedaço. */
function trecho(campo: CampoComprovante, pedaco: string) {
  const inicio = TEXTO.indexOf(pedaco);
  return { campo, inicio, fim: inicio + pedaco.length };
}

const LIDO: Extract<ComprovanteLido, { estado: "lido" }> = {
  estado: "lido",
  arquivoNome: "pix-mercado.png",
  texto: TEXTO,
  campos: {
    valorCentavos: -8640,
    data: "2026-11-20",
    hora: "18:42",
    nome: "Mercado Bom Preço",
    meio: "pix",
  },
  trechos: [
    trecho("meio", "Pix enviado"),
    trecho("data", "20/11/2026"),
    trecho("hora", "18:42"),
    trecho("valorCentavos", "R$ 86,40"),
    trecho("nome", "MERCADO BOM PRECO LTDA"),
  ],
  pelaTula: [],
  jaLancado: null,
};

const ir = vi.fn();
let raiz: Root | null = null;
let recipiente: HTMLElement;

function responder(lido: ComprovanteLido | ((dados: unknown) => unknown) = LIDO) {
  falso.servidor = {
    "financas.contas": CONTAS,
    "financas.categorias": CATEGORIAS,
    "config.obter": { config: { dia: { fuso: "America/Sao_Paulo" } } },
    "arquivos.autorizar": AUTORIZACAO,
    "financas.lerComprovante": lido,
    "financas.lancar": (dados: { contaId: string; categoriaId?: string }) => [
      lanc("novo", { ...(dados as Partial<Lancamento>), categoriaId: dados.categoriaId ?? "compras" }),
    ],
    "financas.apagarLancamento": { ids: ["novo"] },
    "financas.previaOrcamento": {
      categoriaId: "mercado",
      limiteCentavos: 68_000,
      gastoCentavos: 68_000,
      gastoComCentavos: 76_640,
      percentualCom: 113,
      situacaoCom: "estourado",
    },
  };
}

async function montar(privacidade = false) {
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
  await act(async () =>
    raiz!.render(
      <PrivacidadeContexto.Provider value={privacidade}>
        <Financas secao="comprovante" ir={ir} />
      </PrivacidadeContexto.Provider>,
    ),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(AGORA);
  falso.pedidos.length = 0;
  falso.soltar = null;
  falso.escolher.mockReset();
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
  todos("button", dentro).find((b) => visivel(b) === texto) as HTMLButtonElement | undefined;
const pedidosDe = (metodo: string) => falso.pedidos.filter((p) => p.metodo === metodo).map((p) => p.dados);
const detalhe = () => por("aside.tarefas-detalhe");

const visivel = (el: Element) => texto(el);

/** O texto que se vê (sem o que é só do leitor de tela), com espaço entre os elementos. */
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

/** O campo pelo rótulo visível. */
function campo<T extends HTMLElement>(rotulo: string, dentro: ParentNode = recipiente): T {
  const label = todos("label", dentro).find((l) => l.textContent === rotulo) as HTMLLabelElement;
  return document.getElementById(label.htmlFor) as T;
}

/** As promessas encadeadas (autorizar, depois ler) chegam ao fim. */
const assentar = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
const clicar = async (el: HTMLElement) => {
  await act(async () => el.click());
  await assentar();
};
const esperar = (ms: number) =>
  act(async () => {
    vi.advanceTimersByTime(ms);
  });
async function soltar(caminho = CAMINHO) {
  await act(async () => falso.soltar?.({ payload: { type: "drop", paths: [caminho] } }));
  await assentar();
}
async function escrever(el: HTMLInputElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function escolherOpcao(el: HTMLSelectElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, valor);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const tecla = (alvo: HTMLElement, key: string) =>
  act(async () => {
    alvo.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });

describe("Comprovante · soltar, escolher e ler", () => {
  it("parado, convida a soltar ou escolher a imagem, sem coluna ao lado", async () => {
    await montar();
    expect(por(".pagina-titulo")?.textContent).toBe("Comprovante");
    expect(por('.financas-lateral [aria-current="page"]')?.textContent).toBe("Comprovante");
    const alvo = por('[aria-label="Soltar ou escolher a imagem"]')!;
    expect(texto(alvo)).toBe(
      "Solte aqui o print ou a foto do comprovante PNG, JPEG, BMP, GIF ou TIFF, até 15 MB Escolher imagem",
    );
    expect(recipiente.textContent).toContain("A imagem não é copiada para o Moductus.");
    expect(detalhe()).toBeNull();

    await act(async () => falso.soltar?.({ payload: { type: "enter", paths: [CAMINHO] } }));
    expect(alvo.dataset.sobre).toBe("true");
    expect(texto(por(".comp-alvo-titulo"))).toBe("Solte para ler o comprovante");
    expect(auditar(recipiente)).toEqual([]);
  });

  it("a imagem solta vai ao arquivos.autorizar e só o id ao lerComprovante; o texto lido mostra os trechos numerados", async () => {
    await montar();
    await soltar();

    expect(
      falso.pedidos.filter(
        (p) =>
          p.metodo !== "financas.contas" && p.metodo !== "financas.categorias" && p.metodo !== "config.obter",
      ),
    ).toEqual([
      { metodo: "arquivos.autorizar", dados: { caminho: CAMINHO, finalidade: "comprovante" } },
      { metodo: "financas.lerComprovante", dados: { autorizacaoId: AUTORIZACAO.id } },
    ]);
    // O caminho não fica na tela, só o nome.
    expect(recipiente.textContent).not.toContain("Pictures");
    expect(texto(por(".comp-arquivo"))).toBe("pix-mercado.png · lido no seu PC · a imagem não sai do PC");
    expect(botao("Escolher outra imagem")).toBeDefined();

    const linhas = todos(".comp-linha").map((l) => ({
      numeros: todos(".comp-numero", l).map((n) => n.textContent),
      marcado: todos(".comp-trecho", l).map((m) => m.textContent),
    }));
    expect(linhas).toEqual([
      { numeros: ["4"], marcado: ["Pix enviado"] },
      { numeros: ["2"], marcado: ["20/11/2026", "18:42"] },
      { numeros: [], marcado: [] },
      { numeros: ["1"], marcado: ["R$ 86,40"] },
      { numeros: [], marcado: [] },
      { numeros: ["3"], marcado: ["MERCADO BOM PRECO LTDA"] },
      { numeros: [], marcado: [] },
      { numeros: [], marcado: [] },
    ]);
    expect(por(".comp-folha")?.getAttribute("aria-label")).toBe("Texto lido do comprovante");
    expect(texto(por(".comp-moldura-nota"))).toBe(
      "Solte outra imagem aqui para trocar. Os números ligam cada campo ao trecho lido.",
    );
  });

  it("os campos vêm preenchidos, cada um com o número e o trecho de origem; o Pix vai à conta que não é cartão", async () => {
    await montar();
    await soltar();
    const aside = detalhe()!;
    expect(aside.getAttribute("aria-label")).toBe("Campos lidos");
    expect(texto(por(".tarefas-detalhe-rotulo", aside))).toBe("Lido no seu PC · 4 campos achados");

    const campos = todos(".comp-campo", aside).map((c) => texto(c));
    expect(campos).toEqual([
      "1 Valor de R$ 86,40",
      "2 Data de 20/11/2026 às 18:42",
      "3 Quem recebeu de MERCADO BOM PRECO LTDA",
      "4 Meio Não sei Pix Débito Crédito Boleto Transferência de Pix enviado",
    ]);
    expect(campo<HTMLInputElement>("Valor").value).toBe(formatarCentavos(8640));
    expect(campo<HTMLInputElement>("Data").value).toBe("2026-11-20");
    expect(campo<HTMLInputElement>("Quem recebeu").value).toBe("Mercado Bom Preço");
    expect(campo<HTMLSelectElement>("Meio").value).toBe("pix");
    expect(campo<HTMLSelectElement>("Conta").value).toBe("nubank");
    expect(campo<HTMLSelectElement>("Categoria").value).toBe("");
    expect(botao("Lançar R$ 86,40")?.getAttribute("type")).toBe("submit");
    expect(aside.textContent).toContain("Dá para desfazer.");
    // O foco vai ao primeiro campo, para quem usa o teclado conferir de cima.
    expect(document.activeElement).toBe(campo("Valor"));
    expect(auditar(recipiente)).toEqual([]);
  });

  it("trocar o meio para crédito leva ao cartão, a menos que a conta já tenha sido escolhida", async () => {
    await montar();
    await soltar();
    await escolherOpcao(campo("Meio"), "credito");
    expect(campo<HTMLSelectElement>("Conta").value).toBe("cartao");
    await escolherOpcao(campo("Conta"), "nubank");
    await escolherOpcao(campo("Meio"), "debito");
    await escolherOpcao(campo("Meio"), "credito");
    expect(campo<HTMLSelectElement>("Conta").value).toBe("nubank");
  });

  it("enquanto lê, mostra o nome e o tamanho com o Cancelar; cancelar descarta a resposta que chegar", async () => {
    let entregar: (lido: ComprovanteLido) => void = () => undefined;
    responder(() => new Promise((r) => (entregar = r)));
    await montar();
    await soltar();

    const lendo = por('[aria-label="Lendo a imagem"]')!;
    expect(lendo.getAttribute("role")).toBe("status");
    expect(texto(lendo)).toBe(
      "Lendo no seu PC pix-mercado.png · 1,2 MB Cancelar Nada sai do PC nesta etapa.",
    );
    expect(por(".comp-trilho", lendo)?.getAttribute("aria-hidden")).toBe("true");

    await clicar(botao("Cancelar")!);
    expect(por('[aria-label="Soltar ou escolher a imagem"]')).not.toBeNull();
    expect(document.activeElement).toBe(botao("Escolher imagem"));
    await act(async () => entregar(LIDO));
    await assentar();
    expect(detalhe()).toBeNull();
    expect(por(".comp-folha")).toBeNull();
  });

  it("Escolher imagem abre o diálogo pedindo o comprovante primeiro", async () => {
    falso.escolher.mockResolvedValue(CAMINHO);
    await montar();
    await clicar(botao("Escolher imagem")!);
    expect(falso.escolher).toHaveBeenCalledWith("comprovante");
    expect(pedidosDe("arquivos.autorizar")).toEqual([{ caminho: CAMINHO, finalidade: "comprovante" }]);
    expect(detalhe()?.getAttribute("aria-label")).toBe("Campos lidos");
  });

  it("extrato ou outro arquivo é recusado na tela, sem ir ao serviço", async () => {
    await montar();
    await soltar("C:\\Users\\eu\\Downloads\\Extrato.ofx");
    expect(pedidosDe("arquivos.autorizar")).toEqual([]);
    const erro = por(".comp-alvo [role=alert]");
    expect(erro?.textContent).toBe(
      "Aqui entra a imagem do comprovante, em PNG, JPEG, BMP, GIF ou TIFF. O extrato vai em Importar extrato.",
    );
  });

  it("a recusa do serviço (autorização vencida) aparece no convite", async () => {
    responder(() => {
      throw new Error("A autorização do arquivo venceu. Escolha o arquivo de novo.");
    });
    await montar();
    await soltar();
    expect(por(".comp-alvo [role=alert]")?.textContent).toBe(
      "A autorização do arquivo venceu. Escolha o arquivo de novo.",
    );
    expect(detalhe()).toBeNull();
  });
});

describe("Comprovante · quando não dá para ler", () => {
  it("sem o português no Windows, a Tula explica, a tela ensina a instalar e o Tentar de novo lê de novo", async () => {
    responder({
      estado: "sem_idioma",
      mensagem: "O Windows deste PC não tem o reconhecimento de texto em português.",
    });
    await montar();
    await soltar();

    const aside = detalhe()!;
    expect(aside.getAttribute("aria-label")).toBe("Sem o reconhecimento em português");
    expect(texto(por(".tarefas-detalhe-rotulo", aside))).toBe("Comprovante · pix-mercado.png");
    expect(texto(por(".fala", aside))).toBe(
      "Tula Não li o comprovante: falta o reconhecimento de texto em português no Windows. Em outro idioma, acentos e valores saem trocados, então não tento.",
    );
    expect(todos(".comp-passo", aside).map((p) => texto(p))).toEqual([
      "1 Nas Configurações do Windows, abra Hora e idioma › Idioma e região.",
      "2 Em Português (Brasil), entre em Opções de idioma.",
      "3 Em Recursos de idioma, baixe Reconhecimento óptico de caracteres e volte aqui.",
    ]);
    expect(aside.textContent).toContain("Nada foi lançado nem guardado.");
    expect(document.activeElement).toBe(botao("Tentar de novo"));
    expect(auditar(recipiente)).toEqual([]);

    // O id é de uso único: tentar de novo pede outra autorização com o mesmo arquivo.
    responder();
    await clicar(botao("Tentar de novo")!);
    expect(pedidosDe("arquivos.autorizar")).toHaveLength(2);
    expect(pedidosDe("financas.lerComprovante")).toHaveLength(2);
    expect(detalhe()?.getAttribute("aria-label")).toBe("Campos lidos");
  });

  it("imagem ilegível: nada é lançado; oferece outra imagem pelo diálogo ou lançar à mão", async () => {
    responder({ estado: "ilegivel", mensagem: "Não achei texto nesta imagem." });
    await montar();
    await soltar();

    const aside = detalhe()!;
    expect(aside.getAttribute("aria-label")).toBe("Imagem ilegível");
    expect(por(".comp-ilegivel", aside)?.getAttribute("aria-hidden")).toBe("true");
    expect(texto(por(".fala", aside))).toBe("Tula Não achei texto legível nesta imagem. Nada foi lançado.");
    expect(texto(por(".comp-dicas", aside))).toBe(
      "Costuma funcionar O print da tela do app, sem cortar e sem zoom. Foto reta, com luz, com o papel inteiro no quadro.",
    );
    expect(document.activeElement).toBe(botao("Escolher outra imagem"));

    falso.escolher.mockResolvedValue(null);
    await clicar(botao("Escolher outra imagem")!);
    expect(falso.escolher).toHaveBeenCalledWith("comprovante");

    await clicar(botao("Lançar à mão")!);
    expect(detalhe()?.getAttribute("aria-label")).toBe("Lançar à mão");
    expect(texto(por(".tarefas-detalhe-rotulo"))).toBe("Lançar à mão · pix-mercado.png");
    expect(campo<HTMLInputElement>("Valor").value).toBe("");
    expect(todos(".comp-origem")).toHaveLength(0);
    expect(botao("Lançar")?.getAttribute("type")).toBe("submit");
  });

  it("Esc fecha a coluna e o foco volta ao Escolher imagem", async () => {
    responder({ estado: "ilegivel", mensagem: "Não achei texto nesta imagem." });
    await montar();
    await soltar();
    await tecla(document.activeElement as HTMLElement, "Escape");
    expect(detalhe()).toBeNull();
    expect(document.activeElement).toBe(botao("Escolher imagem"));
  });
});

describe("Comprovante · completado pela Tula e já lançado", () => {
  it("o valor que a Tula completou fica marcado até a pessoa mexer, com o aviso de que só o texto saiu", async () => {
    responder({
      ...LIDO,
      arquivoNome: "nota-loja.jpg",
      trechos: LIDO.trechos.filter((t) => t.campo !== "valorCentavos"),
      pelaTula: ["valorCentavos"],
    });
    await montar();
    await soltar();

    const aside = detalhe()!;
    expect(texto(por(".tarefas-detalhe-rotulo", aside))).toBe("Lido no seu PC · nota-loja.jpg");
    const valor = todos(".comp-campo", aside)[0]!;
    expect(valor.dataset.tula).toBe("true");
    expect(texto(valor)).toBe("1 Valor a Tula completou · confira");
    expect(todos("[data-tula]", aside)).toHaveLength(1);
    expect(texto(por(".comp-nota-tula", aside))).toBe(
      "O código não achou o valor no texto lido; a Tula completou só pelo texto, com CPF, CNPJ e números longos escondidos. A imagem ficou no PC.",
    );

    await escrever(campo("Valor"), "86,40");
    expect(todos("[data-tula]", aside)).toHaveLength(0);
    // O aviso do que saiu do PC fica: é sobre a leitura, não sobre o campo.
    expect(por(".comp-nota-tula", aside)).not.toBeNull();
  });

  it("a Tula ter completado só a hora não acende a data, que não mostra a hora", async () => {
    responder({ ...LIDO, pelaTula: ["hora"] });
    await montar();
    await soltar();
    expect(todos("[data-tula]", detalhe()!)).toHaveLength(0);
    expect(texto(por(".comp-nota-tula"))).toContain("O código não achou a hora no texto lido");
  });

  it("o que parece já lançado mostra qual é e pergunta antes; Lançar mesmo assim abre os campos", async () => {
    responder({ ...LIDO, jaLancado: lanc("antigo", { categoriaId: "mercado" }) });
    await montar();
    await soltar();

    const aside = detalhe()!;
    expect(aside.getAttribute("aria-label")).toBe("Comprovante já lançado");
    expect(texto(por(".comp-resumo", aside))).toBe("R$ 86,40 Mercado Bom Preço · Pix · sex 20 nov, 18:42");
    const secao = por('[aria-label="Parece já lançado"]', aside)!;
    expect(texto(por(".fala", secao))).toBe(
      "Tula Este parece já estar lançado: R$ 86,40 para Mercado Bom Preço em sex 20 nov, na conta Nubank.",
    );
    expect(texto(por(".comp-ja-linha", secao))).toBe(
      "20/11 Mercado Bom Preço Casa › Mercado · você · 18:45 R$ 86,40",
    );
    expect(secao.textContent).toContain("Descartar não apaga nada: o comprovante não fica guardado.");
    expect(document.activeElement).toBe(botao("Lançar mesmo assim"));
    expect(auditar(recipiente)).toEqual([]);

    await clicar(botao("Lançar mesmo assim")!);
    expect(detalhe()?.getAttribute("aria-label")).toBe("Campos lidos");
    expect(campo<HTMLInputElement>("Quem recebeu").value).toBe("Mercado Bom Preço");
  });

  it("o já lançado numa conta arquivada diz o nome dela: as contas vêm todas", async () => {
    falso.servidor["financas.contas"] = [...CONTAS, conta("antiga", "Conta antiga", { ativa: false })];
    falso.servidor["financas.lerComprovante"] = { ...LIDO, jaLancado: lanc("antigo", { contaId: "antiga" }) };
    await montar();
    await soltar();
    expect(pedidosDe("financas.contas")).toEqual([{ todas: true }]);
    expect(texto(por(".fala", detalhe()!))).toContain("na conta Conta antiga.");
    await clicar(botao("Lançar mesmo assim")!);
    // Arquivada não é opção de lançar.
    expect(todos("option", campo("Conta")).map((o) => o.textContent)).toEqual(["Cartão Nubank", "Nubank"]);
  });

  it("Descartar o comprovante volta ao convite sem pedir nada ao serviço", async () => {
    responder({ ...LIDO, jaLancado: lanc("antigo") });
    await montar();
    await soltar();
    const antes = falso.pedidos.length;
    await clicar(botao("Descartar o comprovante")!);
    expect(detalhe()).toBeNull();
    expect(por(".comp-folha")).toBeNull();
    expect(falso.pedidos.length).toBe(antes);
  });
});

describe("Comprovante · lançar com desfazer", () => {
  it("lança o que foi conferido, mostra o orçamento e o Desfazer manda para a Lixeira e devolve os campos", async () => {
    await montar();
    await soltar();
    await escrever(campo("Quem recebeu"), "Mercado do bairro");
    await escolherOpcao(campo("Categoria"), "mercado");
    await esperar(ESPERA_PREVIA_MS);
    await assentar();
    expect(pedidosDe("financas.previaOrcamento")).toEqual([
      { categoriaId: "mercado", mes: "2026-11", gastoCentavos: 8640 },
    ]);
    expect(texto(por(".comp-orcamento"))).toBe(
      "Com este, Casa › Mercado fica em R$ 766,40 de R$ 680,00 em novembro.",
    );

    await clicar(botao("Lançar R$ 86,40")!);
    expect(pedidosDe("financas.lancar")).toEqual([
      {
        contaId: "nubank",
        data: "2026-11-20",
        descricao: "Mercado do bairro",
        valorCentavos: -8640,
        categoriaId: "mercado",
      },
    ]);
    const aside = detalhe()!;
    expect(aside.getAttribute("aria-label")).toBe("Comprovante lançado");
    const status = por(".comp-lancado", aside)!;
    expect(status.getAttribute("role")).toBe("status");
    expect(texto(status)).toBe("Lançado: R$ 86,40 em Casa › Mercado, na conta Nubank. Desfazer");
    expect(document.activeElement).toBe(botao("Desfazer"));

    await clicar(botao("Desfazer")!);
    expect(pedidosDe("financas.apagarLancamento")).toEqual([{ id: "novo" }]);
    expect(detalhe()?.getAttribute("aria-label")).toBe("Campos lidos");
    expect(campo<HTMLInputElement>("Quem recebeu").value).toBe("Mercado do bairro");
    expect(campo<HTMLSelectElement>("Categoria").value).toBe("mercado");
  });

  it("sem categoria escolhida vale a regra do serviço; o Desfazer some em 10 s", async () => {
    await montar();
    await soltar();
    await act(async () => (por("form.comp-form") as HTMLFormElement).requestSubmit());
    await assentar();
    expect(pedidosDe("financas.lancar")).toEqual([
      { contaId: "nubank", data: "2026-11-20", descricao: "Mercado Bom Preço", valorCentavos: -8640 },
    ]);
    expect(texto(por(".comp-lancado"))).toBe("Lançado: R$ 86,40 em Compras, na conta Nubank. Desfazer");
    await esperar(DESFAZER_MS);
    expect(botao("Desfazer")).toBeUndefined();
    expect(texto(por(".comp-lancado"))).toBe("Lançado: R$ 86,40 em Compras, na conta Nubank.");
  });

  it("depois dos 10 s o foco fica na linha do lançado e o Esc segue fechando a coluna", async () => {
    await montar();
    await soltar();
    await clicar(botao("Lançar R$ 86,40")!);
    expect(document.activeElement).toBe(botao("Desfazer"));
    await esperar(DESFAZER_MS);
    const status = por(".comp-lancado")!;
    expect(document.activeElement).toBe(status);
    expect(status.getAttribute("tabindex")).toBe("-1");
    expect(auditar(recipiente)).toEqual([]);
    await tecla(status, "Escape");
    expect(detalhe()).toBeNull();
    expect(document.activeElement).toBe(botao("Escolher imagem"));
  });

  it("o Desfazer a caminho no fim do prazo: o botão espera a resposta e a falha aparece, com o foco na coluna", async () => {
    let recusar: (e: Error) => void = () => undefined;
    await montar();
    await soltar();
    await clicar(botao("Lançar R$ 86,40")!);
    falso.servidor["financas.apagarLancamento"] = () =>
      new Promise((_, r) => {
        recusar = r;
      });
    // A promessa do falso é resolvida com outra promessa: a recusa chega por ela.
    await clicar(botao("Desfazer")!);
    await esperar(DESFAZER_MS);
    expect(botao("Desfazer")?.disabled).toBe(true);
    await act(async () => recusar(new Error("falhou")));
    await assentar();
    expect(botao("Desfazer")).toBeUndefined();
    expect(por(".comp-lancado + [role=alert]")?.textContent).toBe("Não consegui desfazer agora.");
    expect(document.activeElement).toBe(por(".comp-lancado"));
    await tecla(por(".comp-lancado")!, "Escape");
    expect(detalhe()).toBeNull();
  });

  it("o que falta aparece antes de ir ao serviço", async () => {
    await montar();
    await soltar();
    await escrever(campo("Valor"), "");
    await clicar(botao("Lançar")!);
    expect(por(".comp-form [role=alert]")?.textContent).toBe("Escreva o valor, como 45,90.");
    await escrever(campo("Valor"), "86,40");
    await escrever(campo("Quem recebeu"), "  ");
    await clicar(botao("Lançar R$ 86,40")!);
    expect(por(".comp-form [role=alert]")?.textContent).toBe("Escreva quem recebeu.");
    expect(pedidosDe("financas.lancar")).toEqual([]);
  });

  it("o Pix recebido entra como receita: quem mandou, o + no valor e as categorias de receita", async () => {
    responder({ ...LIDO, campos: { ...LIDO.campos, valorCentavos: 15_000, nome: "Ana Souza" } });
    await montar();
    await soltar();
    expect(campo<HTMLInputElement>("Quem mandou").value).toBe("Ana Souza");
    expect(todos("option", campo("Categoria")).map((o) => o.textContent)).toEqual([
      "Pela regra, se houver",
      "Salário",
    ]);
    await clicar(botao("Lançar + R$ 150,00")!);
    expect(pedidosDe("financas.lancar")).toEqual([
      { contaId: "nubank", data: "2026-11-20", descricao: "Ana Souza", valorCentavos: 15_000 },
    ]);
  });
});

describe("Comprovante · recusas e falhas", () => {
  it("arquivo que não é imagem solto com a prévia aberta mostra a recusa sem trocar de fase", async () => {
    await montar();
    await soltar();
    await escrever(campo("Quem recebeu"), "Mercado do bairro");
    await soltar("C:\\Users\\eu\\Downloads\\Extrato.ofx");
    expect(pedidosDe("arquivos.autorizar")).toHaveLength(1);
    expect(por(".comp-corpo > [role=alert]")?.textContent).toBe(
      "Aqui entra a imagem do comprovante, em PNG, JPEG, BMP, GIF ou TIFF. O extrato vai em Importar extrato.",
    );
    expect(por(".comp-folha")).not.toBeNull();
    expect(campo<HTMLInputElement>("Quem recebeu").value).toBe("Mercado do bairro");
    // Uma imagem nova tira o aviso.
    await soltar();
    expect(por(".comp-corpo > [role=alert]")).toBeNull();
  });

  it("sem as contas, a coluna diz que não leu e o Tentar de novo pede de novo", async () => {
    delete falso.servidor["financas.contas"];
    await montar();
    await soltar();
    const aside = detalhe()!;
    expect(texto(aside)).toContain("Não consegui ler as suas contas agora.");
    falso.servidor["financas.contas"] = CONTAS;
    await clicar(botao("Tentar de novo", aside)!);
    expect(pedidosDe("financas.contas")).toHaveLength(2);
    expect(campo<HTMLSelectElement>("Conta").value).toBe("nubank");
  });
});

describe("Comprovante · modo privacidade", () => {
  it("o texto lido, os trechos, o valor, o nome e a conta ficam mascarados; data, meio e categoria seguem editáveis", async () => {
    await montar(true);
    await soltar();

    expect(todos(".comp-trecho")).toHaveLength(0);
    for (const linha of todos(".comp-linha-texto")) {
      expect(por("[data-mascarado]", linha)).not.toBeNull();
    }
    const aside = detalhe()!;
    for (const origem of todos(".comp-origem-trecho", aside)) {
      expect(por("[data-mascarado]", origem)).not.toBeNull();
    }
    expect(todos("label", aside).map((l) => l.textContent)).toEqual(["Data", "Meio", "Categoria"]);
    expect(por(".comp-campo .valor", aside)?.dataset.mascarado).toBe("true");
    expect(por("button[type=submit] .valor", aside)?.dataset.mascarado).toBe("true");
    expect(texto(por(".comp-arquivo"))).toContain("· lido no seu PC");
    expect(por(".comp-arquivo [data-mascarado]")).not.toBeNull();
    expect(auditar(recipiente)).toEqual([]);

    // Lançar continua valendo, com o que veio lido.
    await clicar(por("button[type=submit]", aside)!);
    expect(pedidosDe("financas.lancar")).toHaveLength(1);
    expect(por(".comp-lancado .valor")?.dataset.mascarado).toBe("true");
  });

  it("valor e nome que não vieram lidos seguem editáveis, e dá para lançar à mão", async () => {
    responder({ estado: "ilegivel", mensagem: "Não achei texto nesta imagem." });
    await montar(true);
    await soltar();
    await clicar(botao("Lançar à mão")!);
    expect(todos("label", detalhe()!).map((l) => l.textContent)).toEqual([
      "Valor",
      "Data",
      "Quem recebeu",
      "Meio",
      "Categoria",
    ]);
    await escrever(campo("Valor"), "45,90");
    // Digitar não tranca o campo no meio.
    expect(campo<HTMLInputElement>("Valor").value).toBe("45,90");
    await escrever(campo("Data"), "2026-11-21");
    await escrever(campo("Quem recebeu"), "Padaria");
    await clicar(por("button[type=submit]", detalhe()!)!);
    expect(pedidosDe("financas.lancar")).toEqual([
      { contaId: "nubank", data: "2026-11-21", descricao: "Padaria", valorCentavos: -4590 },
    ]);
  });
});
