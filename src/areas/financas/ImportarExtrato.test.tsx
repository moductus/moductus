// @vitest-environment happy-dom
import type {
  AutorizacaoArquivo,
  Categoria,
  Conta,
  DeteccaoCsv,
  Importacao,
  Lancamento,
  LeituraExtrato,
  LinhaPrevia,
  PreviaImportacao,
} from "@moductus/contrato";
import { RecusaDoServico } from "@moductus/contrato/cliente";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MASCARA_TEXTO, PrivacidadeContexto } from "../../componentes/privacidade.ts";
import { auditar } from "../../teste/acessibilidade.ts";
import { Financas } from "./Financas.tsx";
import { entregarExtrato } from "./importar.ts";

type EventoSoltar =
  { type: "enter"; paths: string[] } | { type: "drop"; paths: string[] } | { type: "leave" };

// O serviço é falso: responde pelo `servidor` (valor ou função do pedido, que pode lançar) e guarda
// os pedidos. A janela entrega o soltar pelo `soltar`; o diálogo do Windows é o `escolher`.
const falso = vi.hoisted(() => ({
  pedidos: [] as { metodo: string; dados: unknown }[],
  servidor: {} as Record<string, unknown>,
  ouvintes: new Map<string, Set<(dados: unknown) => void>>(),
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
const CAMINHO_OFX = "C:\\Users\\eu\\Downloads\\extrato-nubank-setembro.ofx";
const CAMINHO_CSV = "C:\\Users\\eu\\Downloads\\extrato-cooperativa-set.csv";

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

const CONTAS = [
  conta("nubank", "Nubank"),
  conta("cartao", "Cartão Nubank", { tipo: "cartao", diaFechamento: 3, diaVencimento: 10 }),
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
  categoria("mercado", "Mercado"),
  categoria("lazer", "Lazer"),
  categoria("transporte", "Transporte"),
  categoria("salario", "Salário", { tipo: "receita" }),
];

const autorizacao = (nome: string, extra: Partial<AutorizacaoArquivo> = {}): AutorizacaoArquivo => ({
  id: "5f0c9a52-7d1e-4c43-9b8e-2a6f0d1c3b47",
  finalidade: "extrato",
  nome,
  bytes: 48_000,
  valeAte: "2026-11-21T15:10:00.000Z",
  ...extra,
});

const LEITURA_OFX: LeituraExtrato = {
  leitor: "ofx",
  leituraId: "leitura-ofx",
  arquivoNome: "extrato-nubank-setembro.ofx",
  formato: "ofx",
  jaImportado: null,
  versao: "102",
  extratos: [
    {
      indice: 0,
      tipo: "conta",
      banco: "0260",
      contaFinal: "7890",
      moeda: "BRL",
      periodo: { inicio: "2026-09-01", fim: "2026-09-30" },
      transacoes: 7,
      contaId: "nubank",
    },
  ],
};

const DETECCAO: DeteccaoCsv = {
  codificacao: "windows-1252",
  separador: ";",
  formatoDecimal: ",",
  formatoData: "dd/mm/aaaa",
  mapeamento: {
    pularLinhas: 1,
    cabecalho: ["DT_MOV", "HISTORICO", "VLR", "SALDO"],
    data: 0,
    descricao: [1],
    valor: { modo: "sinal", coluna: 2, negativo: "saida" },
    identificador: null,
  },
  pularLinhas: 1,
  cabecalho: ["DT_MOV", "HISTORICO", "VLR", "SALDO"],
  colunas: 4,
  amostra: [
    ["01/09/2026", "PIX RECEBIDO SALARIO", "4.860,00", "5.102,33"],
    ["02/09/2026", "COMPRA MERCADO BOM PRECO", "-132,18", "4.970,15"],
  ],
  totalLinhas: 96,
  frase: "Detectei ponto e vírgula. Confira só a coluna de valor: negativo é saída?",
};

const LEITURA_CSV: LeituraExtrato = {
  leitor: "csv",
  leituraId: "leitura-csv",
  arquivoNome: "extrato-cooperativa-set.csv",
  formato: "csv",
  jaImportado: null,
  perfis: { conta: null, cartao: null },
  deteccao: DETECCAO,
};

const linha = (indice: number, extra: Partial<LinhaPrevia> = {}): LinhaPrevia => ({
  indice,
  data: "2026-09-02",
  descricao: "Mercado Bom Preço",
  descricaoOriginal: "COMPRA CARTAO MERCADO BOM PRECO",
  valorCentavos: -13218,
  idExterno: null,
  situacao: "nova",
  incluir: true,
  categoriaId: "mercado",
  categoriaPor: "regra",
  casouCom: null,
  parcela: null,
  ...extra,
});

// Três novas (uma da Tula, uma sem categoria), uma que já existia e um possível repetido.
const LINHAS: LinhaPrevia[] = [
  linha(0, {
    data: "2026-09-01",
    descricao: "Salário",
    descricaoOriginal: "PIX RECEBIDO SALARIO",
    valorCentavos: 486000,
    categoriaId: "salario",
  }),
  linha(1),
  linha(2, {
    data: "2026-09-05",
    descricao: "Cinema Shopping",
    descricaoOriginal: "CINEMARK SHOPPING",
    valorCentavos: -6400,
    categoriaId: "lazer",
    categoriaPor: "tula",
  }),
  linha(3, {
    data: "2026-09-08",
    descricao: "PAG*JOSEFA ARTES",
    descricaoOriginal: "PAG*JOSEFA ARTES",
    valorCentavos: -4500,
    categoriaId: null,
    categoriaPor: null,
  }),
  linha(4, { situacao: "repetida", incluir: false, casouCom: "ja-1" }),
  linha(5, {
    data: "2026-09-16",
    descricao: "Posto Avenida",
    descricaoOriginal: "POSTO AVENIDA",
    valorCentavos: -18000,
    situacao: "possivel_repetida",
    incluir: false,
    categoriaId: "transporte",
    casouCom: "posto",
  }),
];

const PREVIA: PreviaImportacao = {
  importacaoId: "imp-1",
  contaId: "nubank",
  arquivoNome: "extrato-nubank-setembro.ofx",
  formato: "ofx",
  periodo: { inicio: "2026-09-01", fim: "2026-09-30" },
  linhas: LINHAS,
  recusadas: [],
  novas: 4,
  repetidas: 1,
  possiveisRepetidas: 1,
  semCategoria: 1,
  entradasCentavos: 486000,
  saidasCentavos: 13218 + 6400 + 4500,
  sobraCentavos: 486000 - 13218 - 6400 - 4500,
  sugestao: "feita",
  frase: "Categorizei 3 sozinha. Falta 1 que eu não reconheci, marcada na lista.",
  propostasRegra: [{ padrao: "CINEMARK", tipoPadrao: "contem", categoriaId: "lazer" }],
};

const importacao = (extra: Partial<Importacao> = {}): Importacao => ({
  id: "imp-1",
  contaId: "nubank",
  arquivoNome: "extrato-nubank-setembro.ofx",
  formato: "ofx",
  perfilId: null,
  periodoInicio: "2026-09-01",
  periodoFim: "2026-09-30",
  lancamentosNovos: 4,
  lancamentosIgnorados: 1,
  estado: "concluida",
  erro: null,
  ...ORIGEM,
  criadoEm: "2026-11-21T14:59:00.000Z",
  atualizadoEm: "2026-11-21T14:59:00.000Z",
  ...extra,
});

const REGRA = {
  id: "regra-1",
  padrao: "CINEMARK",
  tipoPadrao: "contem" as const,
  categoriaId: "lazer",
  vezesAplicada: 1,
  criadaPor: "tula" as const,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
};

const POSTO: Lancamento = {
  id: "posto",
  contaId: "nubank",
  data: "2026-09-15",
  descricao: "Posto Avenida",
  descricaoOriginal: null,
  valorCentavos: -18000,
  moeda: "BRL",
  categoriaId: "transporte",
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
  criadoEm: "2026-09-15T21:45:00.000Z",
  atualizadoEm: "2026-09-15T21:45:00.000Z",
};

const ir = vi.fn();
let raiz: Root | null = null;
let recipiente: HTMLElement;

function responder(extra: Record<string, unknown> = {}) {
  falso.servidor = {
    "financas.contas": CONTAS,
    "financas.categorias": CATEGORIAS,
    "config.obter": { config: { dia: { fuso: "America/Sao_Paulo" } } },
    "arquivos.autorizar": (dados: { caminho: string }) =>
      autorizacao(dados.caminho.slice(dados.caminho.lastIndexOf("\\") + 1)),
    "importacao.ler": LEITURA_OFX,
    "importacao.previa": PREVIA,
    "importacao.cancelar": { ok: true },
    "importacao.confirmar": { importacao: importacao(), regras: [REGRA], jaEstavam: 0 },
    "importacao.desfazer": importacao({ estado: "desfeita" }),
    "importacao.listar": [importacao({ criadoEm: "2026-11-12T13:00:00.000Z", lancamentosNovos: 84 })],
    "financas.obterLancamento": { lancamento: POSTO },
    ...extra,
  };
}

async function montar(privacidade = false) {
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
  await act(async () =>
    raiz!.render(
      <PrivacidadeContexto.Provider value={privacidade}>
        <Financas secao="importar" ir={ir} />
      </PrivacidadeContexto.Provider>,
    ),
  );
  await assentar();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(AGORA);
  falso.pedidos.length = 0;
  falso.ouvintes.clear();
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

/** O que se vê com o modo privacidade: o texto mascarado sai, fica o desenho por cima. */
function naTela(el: Element | null): string | undefined {
  if (!el) return undefined;
  const copia = el.cloneNode(true) as Element;
  copia.querySelectorAll("[data-mascarado] > .sensivel-texto").forEach((s) => s.remove());
  return texto(copia);
}

/** O campo pelo rótulo visível. */
function campo<T extends HTMLElement>(rotulo: string, dentro: ParentNode = recipiente): T {
  const label = todos("label", dentro).find((l) => l.textContent === rotulo) as HTMLLabelElement;
  return document.getElementById(label.htmlFor) as T;
}

/** As promessas encadeadas (autorizar, ler, prévia) chegam ao fim. */
const assentar = () =>
  act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  });
const clicar = async (el: HTMLElement) => {
  await act(async () => el.click());
  await assentar();
};
async function soltar(caminho: string) {
  await act(async () => falso.soltar?.({ payload: { type: "drop", paths: [caminho] } }));
  await assentar();
}
async function escolherArquivo(caminho: string) {
  falso.escolher.mockResolvedValueOnce(caminho);
  await clicar(botao("Escolher arquivo")!);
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
const linhasDaRevisao = () => todos(".imp-linha");
const avisarProgresso = (p: { id: string; etapa: string; feitos: number; total: number | null }) =>
  act(async () => {
    for (const fn of falso.ouvintes.get("importacao.progresso") ?? []) fn(p);
  });
/** Uma resposta que só chega quando o teste mandar. */
function adiada<T>() {
  let soltarResposta!: (valor: T) => void;
  const promessa = new Promise<T>((r) => {
    soltarResposta = r;
  });
  return { promessa, soltarResposta };
}

describe("Importar extrato · escolher e ler", () => {
  it("parado, convida a soltar ou escolher o extrato, com as etapas no alto", async () => {
    await montar();
    expect(por(".pagina-titulo")?.textContent).toBe("Importar extrato");
    expect(por('.financas-lateral [aria-current="page"]')?.textContent).toBe("Importar extrato");
    expect(texto(por('[aria-label="Etapas da importação"]'))).toBe("1 Arquivo 2 Banco 3 Colunas 4 Revisar");
    const alvo = por('[aria-label="Soltar ou escolher o extrato"]')!;
    expect(texto(alvo)).toBe(
      "Solte aqui o extrato do banco OFX, CSV, XML ou TXT, até 10 MB Escolher arquivo",
    );
    expect(recipiente.textContent).toContain("O arquivo não é copiado para o Moductus.");

    await act(async () => falso.soltar?.({ payload: { type: "enter", paths: [CAMINHO_OFX] } }));
    expect(alvo.dataset.sobre).toBe("true");
    expect(texto(por(".imp-alvo-titulo"))).toBe("Solte para ler o extrato");
    expect(auditar(recipiente)).toEqual([]);
  });

  it("o arquivo escolhido vai ao arquivos.autorizar e só o id ao importacao.ler; o OFX de uma conta conhecida abre a revisão direto", async () => {
    await montar();
    await escolherArquivo(CAMINHO_OFX);
    expect(falso.escolher).toHaveBeenCalledWith("extrato");
    expect(pedidosDe("arquivos.autorizar")).toEqual([{ caminho: CAMINHO_OFX, finalidade: "extrato" }]);
    expect(pedidosDe("importacao.ler")).toEqual([{ autorizacaoId: "5f0c9a52-7d1e-4c43-9b8e-2a6f0d1c3b47" }]);
    expect(pedidosDe("importacao.previa")).toEqual([
      { leituraId: "leitura-ofx", contaId: "nubank", extrato: 0 },
    ]);
    expect(por(".pagina-titulo")?.textContent).toBe("Revisar antes de lançar");
    expect(texto(por('[aria-current="step"]'))).toBe("4 Revisar");
  });

  it("o extrato solto na Visão do mês chega já autorizado e é lido ao abrir", async () => {
    entregarExtrato(autorizacao("extrato-nubank-setembro.ofx"));
    await montar();
    await act(async () => vi.advanceTimersByTime(0));
    await assentar();
    expect(pedidosDe("arquivos.autorizar")).toEqual([]);
    expect(pedidosDe("importacao.ler")).toHaveLength(1);
    expect(por(".pagina-titulo")?.textContent).toBe("Revisar antes de lançar");
  });
});

describe("Importar extrato · revisar e lançar", () => {
  async function revisar(privacidade = false) {
    await montar(privacidade);
    await soltar(CAMINHO_OFX);
  }

  it("mostra o que entra, os que já existiam de fora, os possíveis repetidos desmarcados e a sugestão da Tula marcada", async () => {
    await revisar();
    expect(texto(por(".imp-chips"))).toBe(
      "Nubank · OFX 1.02 1 a 30 de setembro 6 lançamentos 1 já existia e fica de fora 1 possível repetido, desmarcado",
    );
    const linhas = linhasDaRevisao();
    expect(linhas.map((l) => texto(l.querySelector(".imp-descricao")))).toEqual([
      "Salário",
      "Mercado Bom Preço",
      "Cinema Shopping",
      "PAG*JOSEFA ARTES",
    ]);
    // A sugestão da Tula vem marcada; a que nenhuma regra reconheceu, também.
    expect(linhas[2]!.dataset.tula).toBe("true");
    expect(texto(linhas[2]!.querySelector(".imp-nota"))).toBe("sugestão da Tula");
    expect(linhas[3]!.dataset.falta).toBe("true");
    expect(texto(linhas[3]!.querySelector(".imp-nota"))).toBe("não reconheci");
    expect(texto(linhas[1]!.querySelector(".imp-nota"))).toBe("COMPRA CARTAO MERCADO BOM PRECO");

    const repetidos = por('[aria-label="Possíveis repetidos"]')!;
    expect(texto(repetidos)).toContain("1 possível repetido desmarcados: ficam de fora se você não marcar");
    expect(texto(repetidos)).toContain("parecido com Posto Avenida, ter 15/09");
    expect(por('[role="checkbox"]', repetidos)?.getAttribute("aria-checked")).toBe("false");

    expect(texto(por('[aria-label="Totais do que está marcado"]'))).toBe(
      "Entradas R$ 4.860,00 Saídas R$ 241,18 Sobra do mês R$ 4.618,82 Só com o que está marcado.",
    );
    const tula = por('[aria-label="A Tula"]')!;
    expect(texto(tula)).toContain("Categorizei 3 sozinha.");
    const regra = por('[role="checkbox"]', tula)!;
    expect(texto(regra)).toBe('Daqui em diante, "CINEMARK" é sempre Lazer.');
    expect(regra.getAttribute("aria-checked")).toBe("true");
    expect(botao("Lançar 4 lançamentos")).toBeDefined();
    // Ao abrir, o foco vai ao primeiro campo da revisão.
    expect(document.activeElement).toBe(por(".imp-linha select"));
    expect(auditar(recipiente)).toEqual([]);
  });

  it("marcar o repetido e trocar a categoria mudam os totais; lançar manda só o que mudou e a regra aprendida", async () => {
    await revisar();
    await clicar(por('[aria-label="Possíveis repetidos"] [role="checkbox"]')!);
    await escolherOpcao(linhasDaRevisao()[3]!.querySelector("select")!, "lazer");
    // Desmarcar a regra proposta: ela não vai.
    await clicar(por('[aria-label="A Tula"] [role="checkbox"]')!);
    expect(texto(por('[aria-label="Totais do que está marcado"]'))).toContain("Saídas R$ 421,18");
    await clicar(botao("Lançar 5 lançamentos")!);
    expect(pedidosDe("importacao.confirmar")).toEqual([
      {
        importacaoId: "imp-1",
        linhas: [
          { indice: 3, categoriaId: "lazer" },
          { indice: 5, incluir: true },
        ],
        regras: [],
      },
    ]);
  });

  it("lançado, diz quantos entraram e a regra nova; Desfazer a importação tira o que ela trouxe e o foco fica no aviso", async () => {
    await revisar();
    await clicar(botao("Lançar 4 lançamentos")!);
    expect(por(".pagina-titulo")?.textContent).toBe("Extrato importado");
    const status = por('.imp-concluida [role="status"]')!;
    expect(texto(status)).toContain("Lancei 4 lançamentos na conta Nubank. 1 já existia e ficou de fora.");
    expect(texto(status)).toContain("1 regra nova vale daqui em diante.");
    expect(document.activeElement).toBe(botao("Ver nos Lançamentos"));

    await clicar(botao("Desfazer a importação")!);
    expect(pedidosDe("importacao.desfazer")).toEqual([{ id: "imp-1" }]);
    expect(texto(status)).toContain(
      "Importação desfeita: os 4 saíram na conta Nubank. O extrato pode entrar de novo.",
    );
    expect(botao("Desfazer a importação")).toBeUndefined();
    expect(document.activeElement).toBe(status);

    await clicar(botao("Importar outro extrato")!);
    expect(document.activeElement).toBe(botao("Escolher arquivo"));
  });

  it("o lançar que falha no canal mostra o erro com Tentar de novo, que lança de novo", async () => {
    await revisar();
    falso.servidor["importacao.confirmar"] = () => {
      throw new Error("caiu");
    };
    await clicar(botao("Lançar 4 lançamentos")!);
    const erro = por('.imp-erro[role="alert"]')!;
    expect(texto(erro)).toBe("Não deu certo agora. Nada mudou; tente de novo. Tentar de novo");
    responder();
    await clicar(botao("Tentar de novo", erro)!);
    expect(pedidosDe("importacao.confirmar")).toHaveLength(2);
    expect(por(".pagina-titulo")?.textContent).toBe("Extrato importado");
  });

  it("a recusa do serviço ao lançar diz o porquê, sem Tentar de novo", async () => {
    await revisar();
    falso.servidor["importacao.confirmar"] = () => {
      throw new RecusaDoServico("a revisão venceu; leia o arquivo de novo");
    };
    await clicar(botao("Lançar 4 lançamentos")!);
    expect(texto(por('.imp-erro[role="alert"]'))).toBe("A revisão venceu; leia o arquivo de novo");
    expect(botao("Tentar de novo")).toBeUndefined();
  });

  it("o desfazer que falha no canal mostra Tentar de novo", async () => {
    await revisar();
    await clicar(botao("Lançar 4 lançamentos")!);
    falso.servidor["importacao.desfazer"] = () => {
      throw new Error("caiu");
    };
    await clicar(botao("Desfazer a importação")!);
    responder();
    await clicar(botao("Tentar de novo")!);
    expect(pedidosDe("importacao.desfazer")).toHaveLength(2);
    expect(texto(por(".imp-concluida"))).toContain("Importação desfeita");
  });

  it("o possível repetido abre lado a lado; Lançar também marca a caixa, e fechar devolve o foco à linha", async () => {
    await revisar();
    const linhaRepetido = por(".imp-repetido-abrir")!;
    linhaRepetido.focus();
    await clicar(linhaRepetido);
    const painel = detalhe()!;
    expect(painel.getAttribute("aria-label")).toBe("Possível repetido");
    expect(texto(painel)).toContain(
      "Mesmo valor, na mesma conta, com 1 dia de diferença. Pode ser o mesmo gasto ou dois iguais.",
    );
    expect(texto(por('[aria-label="Do extrato"]', painel))).toBe(
      "Do extrato POSTO AVENIDA qua 16/09 · Nubank − R$ 180,00",
    );
    expect(texto(por('[aria-label="Já na conta"]', painel))).toContain(
      "Posto Avenida ter 15/09 · Nubank − R$ 180,00",
    );
    expect(document.activeElement).toBe(todos('input[type="radio"]', painel)[0]);

    await clicar(todos('input[type="radio"]', painel)[1]!);
    expect(por('[aria-label="Possíveis repetidos"] [role="checkbox"]')?.getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(botao("Lançar 5 lançamentos")).toBeDefined();

    await tecla(document.activeElement as HTMLElement, "Escape");
    expect(detalhe()).toBeNull();
    expect(document.activeElement).toBe(por(".imp-repetido-abrir"));
  });

  it("nada novo: a Tula diz que tudo já estava aqui e o principal é escolher outro arquivo", async () => {
    responder({
      "importacao.previa": {
        ...PREVIA,
        linhas: [linha(0, { situacao: "repetida", incluir: false, casouCom: "ja-1" })],
        novas: 0,
        repetidas: 1,
        possiveisRepetidas: 0,
        frase: null,
        propostasRegra: [],
      },
    });
    await revisar();
    expect(texto(por('[aria-label="Nada novo"]'))).toBe(
      "Tula Nada novo: tudo deste extrato já estava aqui. Os lançamentos deste arquivo já estão na conta Nubank. Nada foi alterado.",
    );
    expect(todos("button").some((b) => visivel(b)?.startsWith("Lançar"))).toBe(false);
    expect(document.activeElement).toBe(botao("Escolher outro arquivo"));
  });

  it("sem modelo, a Tula dorme e os sem categoria entram assim; o resto segue", async () => {
    responder({ "importacao.previa": { ...PREVIA, sugestao: "sem_modelo", frase: null } });
    await revisar();
    const tula = por('[aria-label="A Tula sem modelo"]')!;
    expect(texto(tula)).toContain(
      "Estou sem modelo agora: a 1 que nenhuma regra reconheceu entra sem categoria. O resto entra igual.",
    );
    expect(texto(tula)).toContain("3 de 4 já têm categoria.");
    expect(texto(linhasDaRevisao()[3]!.querySelector(".imp-nota"))).toBe("nenhuma regra");
    await clicar(botao("Ver modelos", tula)!);
    expect(ir).toHaveBeenCalledWith({ area: "configuracoes", secao: "modelos" });
  });

  it("com o modo privacidade, nome da conta, descrições e valores ficam escondidos", async () => {
    await revisar(true);
    expect(naTela(por(".imp-chips"))).toContain(`${MASCARA_TEXTO} · OFX 1.02`);
    const corpo = naTela(por(".imp-corpo"))!;
    for (const escondido of ["Nubank", "Mercado Bom Preço", "COMPRA CARTAO", "4.860", "180,00", "POSTO"]) {
      expect(corpo).not.toContain(escondido);
    }
    expect(naTela(por('[aria-label="Totais do que está marcado"]'))).toContain("Entradas R$ •••");
    expect(por(".imp-linha select")?.getAttribute("aria-label")).toBe("Categoria do lançamento de 01/09");
    expect(naTela(por('[aria-label="A Tula"] [role="checkbox"]'))).toBe(
      `Daqui em diante, ${MASCARA_TEXTO} é sempre Lazer.`,
    );
    // O leitor de tela também não recebe o escondido.
    expect(por(".imp-linha [data-mascarado] > .sensivel-texto")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("numa conta em outra moeda, os valores saem na moeda dela", async () => {
    responder({ "financas.contas": [conta("nubank", "Wise", { moeda: "USD" })] });
    await revisar();
    const totais = texto(por('[aria-label="Totais do que está marcado"]'));
    expect(totais).toContain("US$ 4.860,00");
    expect(totais).not.toContain("R$ 4.860");
    expect(texto(linhasDaRevisao()[0]!.querySelector(".imp-valor"))).toBe("+ US$ 4.860,00");
  });
});

describe("Importar extrato · a conta e as colunas", () => {
  it("o CSV sem perfil vem para as colunas; salvar o perfil e revisar mandam o mapeamento", async () => {
    responder({ "importacao.ler": LEITURA_CSV });
    await montar();
    await escolherArquivo(CAMINHO_CSV);
    expect(por(".pagina-titulo")?.textContent).toBe("Diga o que é cada coluna");
    expect(texto(por(".imp-arquivo"))).toBe(
      "extrato-cooperativa-set.csv CSV · 96 linhas · banco sem perfil pronto Trocar arquivo",
    );
    const selects = todos(".imp-csv select") as HTMLSelectElement[];
    expect(selects.map((s) => s.value)).toEqual(["data", "descricao", "valor", "ignorar"]);
    expect(selects[0]!.getAttribute("aria-label")).toBe("O que é DT_MOV");
    expect(document.activeElement).toBe(selects[0]);
    expect(texto(por('[aria-label="O que a Tula detectou"]'))).toContain("Detectei ponto e vírgula.");

    await escrever(campo<HTMLInputElement>("Salvar como perfil"), "Cooperativa");
    await clicar(botao("Revisar 96 lançamentos")!);
    expect(pedidosDe("importacao.previa")).toEqual([
      {
        leituraId: "leitura-csv",
        contaId: "nubank",
        csv: {
          mapeamento: {
            pularLinhas: 1,
            cabecalho: ["DT_MOV", "HISTORICO", "VLR", "SALDO"],
            data: 0,
            descricao: [1],
            valor: { modo: "sinal", coluna: 2, negativo: "saida" },
            identificador: null,
          },
          separador: ";",
          formatoDecimal: ",",
          formatoData: "dd/mm/aaaa",
          codificacao: "windows-1252",
        },
        salvarPerfil: { banco: "Cooperativa" },
      },
    ]);
    expect(por(".pagina-titulo")?.textContent).toBe("Revisar antes de lançar");

    // Voltar traz as colunas como estavam.
    await clicar(botao("Voltar")!);
    expect(campo<HTMLInputElement>("Salvar como perfil").value).toBe("Cooperativa");
  });

  it("a coluna que falta é dita antes de pedir a revisão, sem Tentar de novo", async () => {
    responder({ "importacao.ler": LEITURA_CSV });
    await montar();
    await escolherArquivo(CAMINHO_CSV);
    await escolherOpcao(todos(".imp-csv select")[0] as HTMLSelectElement, "ignorar");
    await clicar(botao("Revisar 96 lançamentos")!);
    expect(texto(por('.imp-erro[role="alert"]'))).toBe("Marque a coluna da data.");
    expect(botao("Tentar de novo")).toBeUndefined();
    expect(pedidosDe("importacao.previa")).toEqual([]);
  });

  it("a revisão que falha no canal volta à etapa com Tentar de novo", async () => {
    responder({
      "importacao.ler": LEITURA_CSV,
      "importacao.previa": () => {
        throw new Error("caiu");
      },
    });
    await montar();
    await escolherArquivo(CAMINHO_CSV);
    await clicar(botao("Revisar 96 lançamentos")!);
    expect(por(".pagina-titulo")?.textContent).toBe("Diga o que é cada coluna");
    responder({ "importacao.ler": LEITURA_CSV });
    await clicar(botao("Tentar de novo")!);
    expect(pedidosDe("importacao.previa")).toHaveLength(2);
    expect(por(".pagina-titulo")?.textContent).toBe("Revisar antes de lançar");
  });

  it("o OFX de conta que não casou pede a conta; com o modo privacidade, as contas não aparecem na lista", async () => {
    responder({
      "importacao.ler": {
        ...LEITURA_OFX,
        extratos: [{ ...(LEITURA_OFX as { extratos: object[] }).extratos[0], contaId: null }],
      },
    });
    await montar(true);
    await soltar(CAMINHO_OFX);
    expect(por(".pagina-titulo")?.textContent).toBe("Escolha a conta do extrato");
    expect(texto(por(".imp-extrato"))).toBe(
      "Conta final 7890 banco 0260 · 1 a 30 de setembro · 7 lançamentos",
    );
    expect(document.activeElement).toBe(por('input[name="imp-extrato"]'));
    expect(naTela(recipiente)).not.toContain("Nubank");
    expect(todos(".imp-destino option").map((o) => o.textContent)).toEqual([]);
    expect(naTela(por(".imp-destino"))).toBe(`Conta de destino ${MASCARA_TEXTO}`);
  });

  it("a conta nova pede o nome antes de revisar e vai na prévia", async () => {
    responder({
      "financas.contas": [],
      "importacao.ler": {
        ...LEITURA_OFX,
        extratos: [{ ...(LEITURA_OFX as { extratos: object[] }).extratos[0], contaId: null }],
      },
    });
    await montar();
    await soltar(CAMINHO_OFX);
    await clicar(botao("Revisar 7 lançamentos")!);
    expect(texto(por('.imp-erro[role="alert"]'))).toBe("Dê um nome à conta nova.");
    await escrever(campo<HTMLInputElement>("Nome da conta nova"), "Cooperativa");
    await clicar(botao("Revisar 7 lançamentos")!);
    expect(pedidosDe("importacao.previa")).toEqual([
      { leituraId: "leitura-ofx", novaConta: { nome: "Cooperativa", tipo: "corrente" }, extrato: 0 },
    ]);
  });
});

describe("Importar extrato · o arquivo que não entra", () => {
  it("o PDF nem chega ao serviço: a Tula diz o impacto e o que fazer no banco; fechar devolve o foco", async () => {
    await montar();
    await soltar("C:\\Users\\eu\\Downloads\\extrato-outubro.pdf");
    expect(pedidosDe("arquivos.autorizar")).toEqual([]);
    const painel = detalhe()!;
    expect(painel.getAttribute("aria-label")).toBe("Formato não reconhecido");
    expect(texto(painel)).toContain("extrato-outubro.pdf PDF");
    expect(texto(painel)).toContain("Não consigo ler extrato em PDF. Nada foi alterado.");
    expect(texto(painel)).toContain('procure "Exportar extrato" e escolha OFX');
    expect(document.activeElement).toBe(botao("Escolher outro arquivo", painel));

    await tecla(document.activeElement as HTMLElement, "Escape");
    expect(detalhe()).toBeNull();
    expect(document.activeElement).toBe(botao("Escolher arquivo"));
  });

  it("a imagem leva ao Comprovante", async () => {
    await montar();
    await soltar("C:\\Users\\eu\\Pictures\\pix.png");
    await clicar(botao("Abrir Comprovante", detalhe()!)!);
    expect(ir).toHaveBeenCalledWith({ area: "financas", secao: "comprovante" });
  });

  it("o conteúdo que o serviço não reconhece vira formato não reconhecido com a frase dele", async () => {
    responder({
      "importacao.ler": () => {
        throw new RecusaDoServico("este arquivo não parece um extrato OFX");
      },
    });
    await montar();
    await soltar(CAMINHO_OFX);
    expect(texto(detalhe())).toContain("Este arquivo não parece um extrato OFX. Nada foi alterado.");
  });

  it("a autorização vencida nem vai ao serviço: o convite pede para escolher de novo", async () => {
    entregarExtrato(autorizacao("extrato.ofx", { valeAte: "2026-11-21T14:50:00.000Z" }));
    await montar();
    await act(async () => vi.advanceTimersByTime(0));
    await assentar();
    expect(pedidosDe("importacao.ler")).toEqual([]);
    expect(texto(por('.imp-alvo [role="alert"]'))).toBe(
      "A escolha de extrato.ofx venceu depois de 10 minutos. Escolha ou solte o arquivo de novo.",
    );
    expect(document.activeElement).toBe(botao("Escolher arquivo"));
  });

  it("a escolha recusada pelo serviço (já usada) volta ao convite", async () => {
    responder({
      "importacao.ler": () => {
        throw new RecusaDoServico("esta escolha já foi usada. Escolha ou solte o arquivo de novo.");
      },
    });
    await montar();
    await soltar(CAMINHO_OFX);
    expect(detalhe()).toBeNull();
    expect(texto(por('.imp-alvo [role="alert"]'))).toBe(
      "Esta escolha já foi usada. Escolha ou solte o arquivo de novo.",
    );
  });

  it("o arquivo já importado não muda nada e leva à importação anterior", async () => {
    responder({
      "importacao.ler": {
        ...LEITURA_OFX,
        jaImportado: { importacaoId: "imp-1", em: "2026-11-12T13:00:00.000Z" },
      },
    });
    await montar();
    await soltar(CAMINHO_OFX);
    const painel = detalhe()!;
    expect(painel.getAttribute("aria-label")).toBe("Arquivo já importado");
    expect(texto(painel)).toContain(
      "Este arquivo já entrou em qui 12 nov, com 84 lançamentos. Nada foi alterado.",
    );
    expect(texto(painel)).toContain("Ler de novo não traz nada: os 84 já estão na conta Nubank.");
    expect(pedidosDe("importacao.previa")).toEqual([]);
    await clicar(botao("Ver a importação de 12 nov", painel)!);
    expect(por(".pagina-titulo")?.textContent).toBe("Importação anterior");
    expect(texto(por(".imp-concluida [role='status']"))).toContain(
      "Entraram 84 lançamentos na conta Nubank.",
    );
  });

  it("sem as contas, a etapa diz que não leu e o Tentar de novo pede de novo", async () => {
    responder({
      "financas.contas": () => {
        throw new Error("caiu");
      },
    });
    await montar();
    await soltar(CAMINHO_OFX);
    expect(recipiente.textContent).toContain("Não consegui ler as suas contas agora.");
    responder();
    await clicar(botao("Tentar de novo")!);
    expect(pedidosDe("financas.contas").length).toBeGreaterThanOrEqual(2);
  });
});

describe("Importar extrato · volta da revisão", () => {
  const CSV_COM_PERFIL: LeituraExtrato = { ...LEITURA_CSV, perfis: { conta: "perfil-1", cartao: null } };
  const VAZIA: PreviaImportacao = {
    ...PREVIA,
    formato: "csv",
    linhas: [],
    recusadas: [
      { linha: 2, motivo: 'data ilegível: "PIX RECEBIDO SALARIO"' },
      { linha: 3, motivo: 'data ilegível: "COMPRA MERCADO BOM PRECO"' },
      { linha: 4, motivo: "sem data" },
      { linha: 5, motivo: "sem data" },
    ],
    novas: 0,
    repetidas: 0,
    possiveisRepetidas: 0,
    semCategoria: 0,
    entradasCentavos: 0,
    saidasCentavos: 0,
    sobraCentavos: 0,
    frase: "Este extrato não traz lançamentos para entrar.",
    propostasRegra: [],
  };

  it("nenhuma linha lida não diz que já estavam: mostra os motivos e volta às colunas", async () => {
    responder({ "importacao.ler": CSV_COM_PERFIL, "importacao.previa": VAZIA });
    await montar();
    await soltar(CAMINHO_CSV);
    await clicar(botao("Revisar 96 lançamentos")!);
    expect(por(".pagina-titulo")?.textContent).toBe("Revisar antes de lançar");
    const cartao = por('[aria-label="Nenhuma linha lida"]')!;
    expect(texto(cartao)).toContain("Não consegui ler nenhuma linha deste arquivo. Nada foi alterado.");
    expect(recipiente.textContent).not.toContain("já estão na conta");
    expect(recipiente.textContent).not.toContain("já estava aqui");
    expect(texto(por('[aria-label="Linhas que não deram para ler"]'))).toBe(
      'Não deram para ler e ficam de fora: Linha 2: data ilegível: "PIX RECEBIDO SALARIO" Linha 3: data ilegível: "COMPRA MERCADO BOM PRECO" Linha 4: sem data e mais 1 linha',
    );
    expect(botao("Escolher outro arquivo")).toBeDefined();

    await clicar(botao("Conferir as colunas", cartao)!);
    expect(por(".pagina-titulo")?.textContent).toBe("Diga o que é cada coluna");
    expect(pedidosDe("importacao.cancelar")).toEqual([{ id: "imp-1" }]);
  });

  it("o motivo da linha recusada some com o modo privacidade", async () => {
    responder({ "importacao.ler": CSV_COM_PERFIL, "importacao.previa": VAZIA });
    await montar(true);
    await soltar(CAMINHO_CSV);
    await clicar(botao("Revisar 96 lançamentos")!);
    expect(naTela(por('[aria-label="Linhas que não deram para ler"]'))).not.toContain("PIX RECEBIDO");
  });

  it("o OFX sem lançamentos diz que o arquivo não traz nada", async () => {
    responder({ "importacao.previa": { ...VAZIA, formato: "ofx", recusadas: [] } });
    await montar();
    await soltar(CAMINHO_OFX);
    expect(texto(por('[aria-label="Nada para lançar"]'))).toBe(
      "Tula Este arquivo não traz lançamentos. Nada foi alterado.",
    );
    expect(recipiente.textContent).not.toContain("já estão na conta");
    expect(por('[aria-label="Linhas que não deram para ler"]')).toBeNull();
  });

  it("só com o que você já tinha lançado, a revisão confere com o extrato e manda o confirmar", async () => {
    responder({
      "importacao.previa": {
        ...PREVIA,
        linhas: [
          linha(0, { situacao: "conciliada", casouCom: "posto", categoriaId: "transporte" }),
          linha(1, { situacao: "repetida", incluir: false, casouCom: "ja-1" }),
        ],
        novas: 0,
        repetidas: 1,
        possiveisRepetidas: 0,
        frase: "Nada novo: tudo deste extrato já estava aqui.",
        propostasRegra: [],
      },
      "importacao.confirmar": {
        importacao: importacao({ lancamentosNovos: 0, lancamentosIgnorados: 2 }),
        regras: [],
        jaEstavam: 0,
      },
    });
    await montar();
    await soltar(CAMINHO_OFX);
    expect(por('[aria-label="Nada novo"]')).toBeNull();
    expect(texto(linhasDaRevisao()[0]!.querySelector(".imp-nota"))).toBe("você já tinha lançado: fica um só");
    expect(texto(por('[aria-label="A Tula"]'))).toContain(
      "Nada novo para lançar. O que você já tinha lançado fica conferido com o extrato, sem repetir.",
    );
    await clicar(botao("Conferir 1 com o extrato")!);
    expect(pedidosDe("importacao.confirmar")).toEqual([{ importacaoId: "imp-1", linhas: [], regras: [] }]);
    expect(texto(por('.imp-concluida [role="status"]'))).toContain(
      "Nada novo entrou na conta Nubank. 2 já existiam e ficaram de fora.",
    );
  });

  it("o que entrou na conta entre a revisão e o lançar é parte dos que ficaram de fora, não outro número", async () => {
    responder({
      "importacao.confirmar": {
        importacao: importacao({ lancamentosNovos: 3, lancamentosIgnorados: 2 }),
        regras: [],
        jaEstavam: 1,
      },
    });
    await montar();
    await soltar(CAMINHO_OFX);
    await clicar(botao("Lançar 4 lançamentos")!);
    const status = texto(por('.imp-concluida [role="status"]'))!;
    expect(status).toContain("Lancei 3 lançamentos na conta Nubank. 2 já existiam e ficaram de fora.");
    expect(status).toContain("Destes, 1 chegou à conta entre a revisão e o lançar.");
  });

  it("lançando, Cancelar e Voltar esperam e o arquivo solto não troca a revisão", async () => {
    const resposta = adiada<unknown>();
    responder({ "importacao.confirmar": () => resposta.promessa });
    await montar();
    await soltar(CAMINHO_OFX);
    await clicar(botao("Lançar 4 lançamentos")!);
    expect(botao("Cancelar")?.disabled).toBe(true);
    expect(botao("Voltar")?.disabled).toBe(true);
    expect(botao("Lançar 4 lançamentos")?.disabled).toBe(true);
    await soltar("C:\\Users\\eu\\Downloads\\outro.ofx");
    expect(pedidosDe("arquivos.autorizar")).toHaveLength(1);
    expect(por(".pagina-titulo")?.textContent).toBe("Revisar antes de lançar");

    await act(async () => resposta.soltarResposta({ importacao: importacao(), regras: [], jaEstavam: 0 }));
    await assentar();
    expect(por(".pagina-titulo")?.textContent).toBe("Extrato importado");
  });

  it("a espera mostra só o progresso dela, e de um pedido só", async () => {
    const resposta = adiada<unknown>();
    responder({ "importacao.ler": LEITURA_CSV, "importacao.previa": () => resposta.promessa });
    await montar();
    await soltar(CAMINHO_CSV);
    await clicar(botao("Revisar 96 lançamentos")!);
    const espera = () => texto(por(".imp-lendo > .lanc-rot"));
    expect(espera()).toBe("Nada é lançado nesta etapa.");
    // O lançar de outra importação não é desta espera.
    await avisarProgresso({ id: "outra", etapa: "lancando", feitos: 200, total: 1100 });
    expect(espera()).toBe("Nada é lançado nesta etapa.");
    await avisarProgresso({ id: "p1", etapa: "repetidos", feitos: 10, total: 96 });
    expect(espera()).toBe("Conferindo o que já está na conta · 10 de 96");
    // Outro pedido montando ao mesmo tempo (o cancelado) fica de fora.
    await avisarProgresso({ id: "p0", etapa: "categorizando", feitos: 5, total: 96 });
    expect(espera()).toBe("Conferindo o que já está na conta · 10 de 96");
    await avisarProgresso({ id: "p1", etapa: "categorizando", feitos: 96, total: 96 });
    expect(espera()).toBe("Categorizando pelas regras · 96 de 96");
  });
});
