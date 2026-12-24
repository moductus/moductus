import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  METODOS,
  type LeituraExtrato,
  type MudancaFinancas,
  type PreviaImportacao,
  type ProgressoImportacao,
} from "@moductus/contrato";
import { afterEach, describe, expect, test, vi } from "vitest";
import { AutorizacoesDeArquivo } from "../../../arquivos/autorizacoes.ts";
import { abrirBanco } from "../../../banco/conexao.ts";
import { RepositorioCategorias, ServicoCategorias } from "../categorias.ts";
import { MENSAGEM_CARTAO_SEM_DIAS, RepositorioContas, ServicoContas } from "../contas.ts";
import { RepositorioLancamentos, ServicoLancamentos } from "../lancamentos.ts";
import {
  ErroDaImportacao,
  fraseDaPrevia,
  MENSAGEM_EXTRATO_DE_CARTAO,
  MENSAGEM_JA_DESFEITA,
  MENSAGEM_PERFIL_DE_FABRICA,
  MENSAGEM_PREVIA_VENCIDA,
  MENSAGEM_SEM_PERFIL,
  parcelaDaDescricao,
  RepositorioImportacoes,
  ServicoImportacao,
} from "./importacao.ts";
import { PerfisCsv } from "./perfis-csv.ts";
import { sugeridorPeloRuntime, type Sugeridor } from "./sugestoes.ts";

const pastas: string[] = [];
const bancos: DatabaseSync[] = [];
afterEach(() => {
  for (const db of bancos.splice(0)) if (db.isOpen) db.close();
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true });
  vi.restoreAllMocks();
});

interface Transacao {
  /** `AAAAMMDD`. */
  data: string;
  valor: string;
  memo: string;
  fitid?: string;
}

/** OFX 1.02 em SGML, como os bancos daqui exportam; conta corrente ou cartão. */
function ofx(transacoes: readonly Transacao[], opcoes: { conta?: string; cartao?: boolean } = {}): string {
  const conta = opcoes.conta ?? "56789-0";
  const lista = [
    "<BANKTRANLIST>",
    ...transacoes.flatMap((t) => [
      "<STMTTRN>",
      `<TRNTYPE>${t.valor.startsWith("-") ? "DEBIT" : "CREDIT"}`,
      `<DTPOSTED>${t.data}120000[-3:BRT]`,
      `<TRNAMT>${t.valor}`,
      ...(t.fitid ? [`<FITID>${t.fitid}`] : []),
      `<MEMO>${t.memo}`,
      "</STMTTRN>",
    ]),
    "</BANKTRANLIST>",
  ];
  const corpo = opcoes.cartao
    ? [
        "<CREDITCARDMSGSRSV1><CCSTMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS><CCSTMTRS>",
        "<CURDEF>BRL<CCACCTFROM><ACCTID>" + conta + "</CCACCTFROM>",
        ...lista,
        "</CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1>",
      ]
    : [
        "<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS><STMTRS>",
        "<CURDEF>BRL<BANKACCTFROM><BANKID>0341<BRANCHID>1234<ACCTID>" +
          conta +
          "<ACCTTYPE>CHECKING</BANKACCTFROM>",
        ...lista,
        "</STMTRS></STMTTRNRS></BANKMSGSRSV1>",
      ];
  return [
    "OFXHEADER:100",
    "DATA:OFXSGML",
    "VERSION:102",
    "ENCODING:USASCII",
    "CHARSET:1252",
    "",
    "<OFX>",
    "<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20261101<LANGUAGE>POR</SONRS></SIGNONMSGSRSV1>",
    ...corpo,
    "</OFX>",
  ].join("\r\n");
}

/**
 * Banco migrado de verdade, com as áreas reais ao lado; a importação usa as mesmas tabelas por
 * instâncias caladas, como no `main.ts`. Os avisos da importação e os das áreas ficam separados.
 */
function montar(opcoes: { sugerir?: Sugeridor; concluiu?: () => void } = {}) {
  const pasta = mkdtempSync(join(tmpdir(), "moductus-importacao-"));
  pastas.push(pasta);
  const db = abrirBanco(pasta, { duravel: false });
  bancos.push(db);
  let ms = new Date("2026-11-10T15:00:00.000Z").getTime();
  const relogio = () => new Date(ms++);
  const fuso = () => "America/Sao_Paulo";
  const daArea: MudancaFinancas[] = [];
  const avisosDaArea = { mudou: (m: MudancaFinancas) => daArea.push(m) };
  const contas = new ServicoContas(new RepositorioContas(db), { lerFuso: fuso }, avisosDaArea, {
    agora: relogio,
  });
  const categorias = new ServicoCategorias(new RepositorioCategorias(db), avisosDaArea, { agora: relogio });
  const lancamentos = new ServicoLancamentos(
    new RepositorioLancamentos(db),
    { contas, categorias, lerFuso: fuso },
    avisosDaArea,
    { agora: relogio },
  );
  const calado = { mudou: () => {} };
  const eventos: MudancaFinancas[] = [];
  const progresso: ProgressoImportacao[] = [];
  const concluidas = { n: 0 };
  const autorizacoes = new AutorizacoesDeArquivo();
  const importacao = new ServicoImportacao(
    {
      repo: new RepositorioImportacoes(db),
      autorizacoes,
      perfis: new PerfisCsv(db),
      contas: new ServicoContas(new RepositorioContas(db), { lerFuso: fuso }, calado, { agora: relogio }),
      categorias: new ServicoCategorias(new RepositorioCategorias(db), calado, { agora: relogio }),
      lancamentos: new RepositorioLancamentos(db),
      ...(opcoes.sugerir ? { sugerir: opcoes.sugerir } : {}),
    },
    {
      mudou: (m) => eventos.push(m),
      progresso: (p) => progresso.push(p),
      concluiu: () => {
        concluidas.n += 1;
        opcoes.concluiu?.();
      },
    },
    { agora: relogio },
  );
  const corrente = contas.criarConta({ nome: "Itaú", tipo: "corrente" });
  const cartao = contas.criarConta({
    nome: "Cartão Itaú",
    tipo: "cartao",
    diaFechamento: 15,
    diaVencimento: 25,
    contaPagamentoId: corrente.id,
  });
  daArea.length = 0;
  let n = 0;
  /** O arquivo escolhido pelo usuário: gravado na pasta e autorizado como no diálogo. */
  const escolher = (conteudo: string | Uint8Array, nome = `extrato-${++n}.ofx`) => {
    const caminho = join(pasta, nome);
    writeFileSync(caminho, conteudo);
    return autorizacoes.autorizar({ caminho, finalidade: "extrato" }).id;
  };
  const vivos = (contaId: string) =>
    db
      .prepare(
        "SELECT id, data, valor_centavos, descricao FROM lancamentos WHERE conta_id = ? AND apagado_em IS NULL ORDER BY data, id",
      )
      .all(contaId) as { id: string; data: string; valor_centavos: number; descricao: string }[];
  return {
    db,
    importacao,
    contas,
    categorias,
    lancamentos,
    corrente,
    cartao,
    eventos,
    progresso,
    concluidas,
    daArea,
    escolher,
    vivos,
  };
}

/** A resposta passa pelo schema de saída do contrato, como no canal. */
const confere = <M extends keyof typeof METODOS>(metodo: M, saida: unknown) => {
  const r = METODOS[metodo].saida.safeParse(saida);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
};

type Montado = ReturnType<typeof montar>;

/** Ler, montar a prévia na conta e lançar como a prévia veio. */
async function importar(m: Montado, conteudo: string, contaId: string = m.corrente.id) {
  const leitura = m.importacao.ler({ autorizacaoId: m.escolher(conteudo) });
  const previa = await m.importacao.previa({ leituraId: leitura.leituraId, contaId });
  const concluida = m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] });
  return { leitura, previa, concluida };
}

async function previaDe(
  m: Montado,
  conteudo: string,
  contaId: string = m.corrente.id,
): Promise<PreviaImportacao> {
  const leitura = m.importacao.ler({ autorizacaoId: m.escolher(conteudo) });
  return m.importacao.previa({ leituraId: leitura.leituraId, contaId });
}

const situacoes = (p: PreviaImportacao) => p.linhas.map((l) => l.situacao);

describe("ler", () => {
  test("OFX: os extratos com o final da conta, o período e o mesmo arquivo reconhecido pelo hash", async () => {
    const m = montar();
    const conteudo = ofx([{ data: "20261001", valor: "-45,90", memo: "PADARIA", fitid: "A1" }]);
    const leitura = m.importacao.ler({ autorizacaoId: m.escolher(conteudo) });
    confere("importacao.ler", leitura);
    expect(leitura).toMatchObject({
      leitor: "ofx",
      formato: "ofx",
      versao: "102",
      jaImportado: null,
      extratos: [
        { indice: 0, tipo: "conta", banco: "0341", contaFinal: "7890", transacoes: 1, contaId: null },
      ],
    });
    expect(JSON.stringify(leitura)).not.toContain("56789");
    expect(m.progresso.some((p) => p.etapa === "lendo")).toBe(true);

    const { concluida } = await importar(m, conteudo);
    const deNovo = m.importacao.ler({ autorizacaoId: m.escolher(conteudo) });
    expect(deNovo.jaImportado).toEqual({
      importacaoId: concluida.importacao.id,
      em: concluida.importacao.criadoEm,
    });
    // O mesmo número de conta aponta a conta que recebeu da última vez.
    expect(deNovo.leitor === "ofx" && deNovo.extratos[0]?.contaId).toBe(m.corrente.id);
  });

  test("o id de uso único não vale duas vezes, e arquivo que não é extrato fica como importação que falhou", () => {
    const m = montar();
    const id = m.escolher(ofx([]));
    m.importacao.ler({ autorizacaoId: id });
    expect(() => m.importacao.ler({ autorizacaoId: id })).toThrow(/não está mais autorizado/);

    expect(() => m.importacao.ler({ autorizacaoId: m.escolher("<html>oi</html>", "x.xml") })).toThrow(
      /não parece um extrato OFX/,
    );
    const [falhou] = m.importacao.listar();
    expect(falhou).toMatchObject({ estado: "falhou", contaId: null, arquivoNome: "x.xml" });
    confere("importacao.listar", m.importacao.listar());
  });

  test("CSV: a detecção e o perfil reconhecido pelo cabeçalho, um por tipo de conta", () => {
    const m = montar();
    const csv = "Data;Descrição;Valor\r\n01/10/2026;PADARIA;-45,90\r\n";
    const leitura = m.importacao.ler({ autorizacaoId: m.escolher(csv, "extrato.csv") }) as Extract<
      LeituraExtrato,
      { leitor: "csv" }
    >;
    confere("importacao.ler", leitura);
    expect(leitura.perfis).toEqual({ conta: null, cartao: null });
    expect(leitura.deteccao.cabecalho).toEqual(["Data", "Descrição", "Valor"]);
  });
});

describe("repetidos", () => {
  test("o mesmo período em dois arquivos sobrepostos entra uma vez, mesmo com o FITID trocado", async () => {
    const m = montar();
    await importar(
      m,
      ofx([
        { data: "20261001", valor: "-45,90", memo: "PADARIA", fitid: "A1" },
        { data: "20261005", valor: "-120,00", memo: "MERCADO", fitid: "A2" },
        { data: "20261010", valor: "-30,00", memo: "FARMACIA", fitid: "A3" },
      ]),
    );
    // A segunda exportação pega de 05 a 15/10; o banco trocou os FITIDs.
    const previa = await previaDe(
      m,
      ofx([
        { data: "20261005", valor: "-120,00", memo: "MERCADO BOM", fitid: "B1" },
        { data: "20261010", valor: "-30,00", memo: "FARMACIA", fitid: "B2" },
        { data: "20261015", valor: "-80,00", memo: "POSTO", fitid: "B3" },
      ]),
    );
    expect(situacoes(previa)).toEqual(["repetida", "repetida", "nova"]);
    expect(previa).toMatchObject({ novas: 1, repetidas: 2, possiveisRepetidas: 0 });
    m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] });
    expect(m.vivos(m.corrente.id).map((l) => l.valor_centavos)).toEqual([-4590, -12000, -3000, -8000]);
  });

  test("duas compras iguais no mesmo dia entram as duas; o mesmo arquivo de novo não entra", async () => {
    const m = montar();
    const conteudo = ofx([
      { data: "20261003", valor: "-12,50", memo: "CAFE" },
      { data: "20261003", valor: "-12,50", memo: "CAFE" },
    ]);
    const { previa, concluida } = await importar(m, conteudo);
    expect(situacoes(previa)).toEqual(["nova", "nova"]);
    expect(concluida.importacao).toMatchObject({ lancamentosNovos: 2, lancamentosIgnorados: 0 });
    expect(m.vivos(m.corrente.id)).toHaveLength(2);

    const deNovo = await previaDe(m, conteudo);
    expect(situacoes(deNovo)).toEqual(["repetida", "repetida"]);
    // Uma terceira igual no mesmo dia, no arquivo seguinte, entra: o arquivo traz 3, a conta tem 2.
    const tres = await previaDe(
      m,
      ofx([
        { data: "20261003", valor: "-12,50", memo: "CAFE" },
        { data: "20261003", valor: "-12,50", memo: "CAFE" },
        { data: "20261003", valor: "-12,50", memo: "CAFE" },
      ]),
    );
    expect(situacoes(tres)).toEqual(["repetida", "repetida", "nova"]);
  });

  test("o importado apagado não volta: nem na lixeira, nem depois de esvaziada (lápide)", async () => {
    const m = montar();
    const conteudo = ofx([{ data: "20261002", valor: "-99,00", memo: "LOJA", fitid: "L1" }]);
    await importar(m, conteudo);
    const [importado] = m.vivos(m.corrente.id);
    m.lancamentos.apagarLancamento({ id: importado!.id });

    expect(situacoes(await previaDe(m, conteudo))).toEqual(["repetida"]);

    // Esvaziar a lixeira à mão: o lançamento sai de vez e deixa a lápide.
    m.db.prepare("DELETE FROM lancamentos WHERE id = ?").run(importado!.id);
    const previa = await previaDe(m, conteudo);
    expect(previa.linhas[0]).toMatchObject({ situacao: "repetida", incluir: false, casouCom: importado!.id });
    m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] });
    expect(m.vivos(m.corrente.id)).toEqual([]);
  });

  test("o mesmo FITID com outro valor é possível repetido, desmarcado; mesmo valor a ±1 dia também", async () => {
    const m = montar();
    await importar(m, ofx([{ data: "20261002", valor: "-99,00", memo: "LOJA", fitid: "L1" }]));
    m.lancamentos.lancar({
      contaId: m.corrente.id,
      data: "2026-10-20",
      valorCentavos: -5000,
      descricao: "Feira",
    });
    const previa = await previaDe(
      m,
      ofx([
        { data: "20261002", valor: "-99,90", memo: "LOJA", fitid: "L1" },
        { data: "20261021", valor: "-50,00", memo: "FEIRA DO BAIRRO" },
      ]),
    );
    expect(previa.linhas.map((l) => [l.situacao, l.incluir])).toEqual([
      ["possivel_repetida", false],
      ["possivel_repetida", false],
    ]);
    expect(previa.possiveisRepetidas).toBe(2);
    confere("importacao.previa", previa);
    // Marcada por você, entra.
    m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [{ indice: 1, incluir: true }] });
    expect(m.vivos(m.corrente.id)).toHaveLength(3);
  });

  test("gasto lançado pela captura é conciliado, não duplicado, e o desfazer o devolve como estava", async () => {
    const m = montar();
    const [manual] = m.lancamentos.lancar({
      contaId: m.corrente.id,
      data: "2026-10-07",
      valorCentavos: -4500,
      descricao: "mercado",
      categoriaId: "mercado",
    });
    const previa = await previaDe(
      m,
      ofx([
        { data: "20261007", valor: "-45,00", memo: "SUPERMERCADO BOM PRECO 123" },
        { data: "20261007", valor: "-45,00", memo: "SUPERMERCADO BOM PRECO 456" },
      ]),
    );
    expect(previa.linhas[0]).toMatchObject({
      situacao: "conciliada",
      incluir: true,
      casouCom: manual!.id,
      categoriaId: "mercado",
      categoriaPor: "usuario",
    });
    // A segunda compra igual no mesmo dia não foi lançada à mão: entra.
    expect(previa.linhas[1]?.situacao).toBe("nova");
    expect(previa.frase).toBe("Não reconheci o lançamento: ele ficou sem categoria.");
    const { importacao } = m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] });
    expect(importacao).toMatchObject({ lancamentosNovos: 1, lancamentosIgnorados: 1 });

    const conciliado = m.lancamentos.obterLancamento({ id: manual!.id }).lancamento;
    expect(conciliado).toMatchObject({
      conciliado: true,
      descricao: "mercado",
      descricaoOriginal: "SUPERMERCADO BOM PRECO 123",
      importacaoId: null,
    });

    m.importacao.desfazer({ id: importacao.id });
    expect(m.lancamentos.obterLancamento({ id: manual!.id }).lancamento).toMatchObject({
      conciliado: false,
      descricaoOriginal: null,
    });
    expect(m.vivos(m.corrente.id).map((l) => l.id)).toEqual([manual!.id]);
  });
});

describe("categorias", () => {
  test("sem modelo, a prévia sai com sem categoria e a importação segue", async () => {
    const executar = vi.fn();
    // A Tula sem provedor: o sugeridor de verdade nem chama o modelo.
    const m = montar({
      sugerir: sugeridorPeloRuntime({ executar }, { agente: () => null }),
    });
    const previa = await previaDe(
      m,
      ofx([
        { data: "20261001", valor: "-45,90", memo: "LOJA QUALQUER" },
        { data: "20261002", valor: "-10,00", memo: "OUTRA LOJA" },
      ]),
    );
    expect(executar).not.toHaveBeenCalled();
    expect(previa).toMatchObject({
      sugestao: "sem_modelo",
      semCategoria: 2,
      frase: "Não reconheci os 2: ficaram sem categoria, marcados na lista.",
      propostasRegra: [],
    });
    expect(previa.linhas.every((l) => l.categoriaId === null && l.categoriaPor === null)).toBe(true);
    const { importacao } = m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] });
    expect(importacao.lancamentosNovos).toBe(2);
  });

  test("regra primeiro, a Tula no que sobrou em um lote, e a sugestão vira proposta de regra", async () => {
    const pedidos: Parameters<Sugeridor>[0][] = [];
    const sugerir: Sugeridor = async (pedido) => {
      pedidos.push(pedido);
      return {
        estado: "feita",
        categorias: pedido.linhas.map((l) => (l.descricao.includes("PADARIA") ? "mercado" : null)),
      };
    };
    const m = montar({ sugerir });
    m.categorias.criarRegra({ padrao: "POSTO", tipoPadrao: "contem", categoriaId: "transporte" });
    const previa = await previaDe(
      m,
      ofx([
        { data: "20261001", valor: "-200,00", memo: "POSTO IPIRANGA 01" },
        { data: "20261002", valor: "-8,50", memo: "PADARIA SAO JOAO 7788" },
        { data: "20261003", valor: "-9,00", memo: "PADARIA SAO JOAO 7799" },
        { data: "20261004", valor: "-60,00", memo: "LOJA X" },
      ]),
    );
    expect(previa.linhas.map((l) => [l.categoriaId, l.categoriaPor])).toEqual([
      ["transporte", "regra"],
      ["mercado", "tula"],
      ["mercado", "tula"],
      [null, null],
    ]);
    // Um lote só, uma pergunta por descrição: as duas padarias são uma linha; o posto não foi.
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]?.linhas.map((l) => l.descricao)).toEqual(["PADARIA SAO JOAO", "LOJA X"]);
    expect(previa).toMatchObject({
      sugestao: "feita",
      semCategoria: 1,
      frase: "Categorizei 3 sozinha. Falta 1 que eu não reconheci, marcada na lista.",
      propostasRegra: [{ padrao: "PADARIA SAO JOAO", tipoPadrao: "contem", categoriaId: "mercado" }],
    });

    const concluida = m.importacao.confirmar({
      importacaoId: previa.importacaoId,
      linhas: [{ indice: 3, categoriaId: "compras" }],
      regras: previa.propostasRegra,
    });
    expect(concluida.regras).toMatchObject([{ padrao: "PADARIA SAO JOAO", categoriaId: "mercado" }]);
    expect(m.categorias.regras().find((r) => r.padrao === "POSTO")?.vezesAplicada).toBe(1);
    const lancados = m.lancamentos.lancamentos({ contaId: m.corrente.id }).itens;
    expect(lancados.map((l) => [l.descricaoOriginal, l.categoriaId, l.origem])).toEqual([
      ["LOJA X", "compras", "importacao"],
      ["PADARIA SAO JOAO 7799", "mercado", "importacao"],
      ["PADARIA SAO JOAO 7788", "mercado", "importacao"],
      ["POSTO IPIRANGA 01", "transporte", "importacao"],
    ]);
  });

  test("Tula pausada ou fora do prazo: sem sugestão, a prévia segue", async () => {
    const pausada = montar({ sugerir: async () => ({ estado: "pausada" }) });
    const previa = await previaDe(pausada, ofx([{ data: "20261001", valor: "-1,00", memo: "LOJA" }]));
    expect(previa).toMatchObject({ sugestao: "pausada", semCategoria: 1 });
    const prazo = montar({ sugerir: async () => ({ estado: "prazo" }) });
    expect((await previaDe(prazo, ofx([{ data: "20261001", valor: "-1,00", memo: "LOJA" }]))).sugestao).toBe(
      "prazo",
    );
  });
});

describe("confirmar e desfazer", () => {
  test("um aviso só pelo lote, com os lançamentos novos, e a prévia não serve duas vezes", async () => {
    const m = montar();
    const previa = await previaDe(
      m,
      ofx([
        { data: "20261001", valor: "-1,00", memo: "A" },
        { data: "20261002", valor: "-2,00", memo: "B" },
        { data: "20261003", valor: "3,00", memo: "C" },
      ]),
    );
    expect(previa).toMatchObject({ entradasCentavos: 300, saidasCentavos: 300, sobraCentavos: 0 });
    m.eventos.length = 0;
    const concluida = m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] });
    confere("importacao.confirmar", concluida);
    expect(m.eventos).toHaveLength(1);
    expect(m.eventos[0]?.partes).toEqual(expect.arrayContaining(["lancamentos", "contas", "importacoes"]));
    expect(m.eventos[0]?.lancamentos).toHaveLength(3);
    expect(m.daArea).toEqual([]);
    expect(m.progresso.filter((p) => p.etapa === "lancando").at(-1)).toMatchObject({ feitos: 3, total: 3 });
    expect(() => m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] })).toThrow(
      MENSAGEM_PREVIA_VENCIDA,
    );
  });

  test("a importação que termina lançada avisa o tutorial; ler e cancelar não; a falha do aviso não desfaz", async () => {
    const m = montar();
    const previa = await previaDe(m, ofx([{ data: "20261001", valor: "-1,00", memo: "A" }]));
    m.importacao.cancelar({ id: previa.importacaoId });
    expect(m.concluidas.n).toBe(0);
    await importar(m, ofx([{ data: "20261002", valor: "-2,00", memo: "B" }]));
    expect(m.concluidas.n).toBe(1);

    const quebrado = montar({
      concluiu: () => {
        throw new Error("banco travado");
      },
    });
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    const { concluida } = await importar(quebrado, ofx([{ data: "20261003", valor: "-3,00", memo: "C" }]));
    expect(concluida.importacao.estado).toBe("concluida");
    expect(quebrado.vivos(quebrado.corrente.id)).toHaveLength(1);
    expect(erro).toHaveBeenCalledWith(expect.stringContaining("missão do extrato"));
    erro.mockRestore();
  });

  test("desfazer remove só o que a importação trouxe; o extrato pode entrar de novo", async () => {
    const m = montar();
    const [manual] = m.lancamentos.lancar({
      contaId: m.corrente.id,
      data: "2026-10-01",
      valorCentavos: -777,
      descricao: "à mão",
    });
    const primeira = await importar(m, ofx([{ data: "20261002", valor: "-10,00", memo: "PRIMEIRA" }]));
    const segunda = await importar(m, ofx([{ data: "20261003", valor: "-20,00", memo: "SEGUNDA" }]));
    m.eventos.length = 0;

    const desfeita = m.importacao.desfazer({ id: segunda.concluida.importacao.id });
    confere("importacao.desfazer", desfeita);
    expect(desfeita.estado).toBe("desfeita");
    expect(m.vivos(m.corrente.id).map((l) => l.valor_centavos)).toEqual([-777, -1000]);
    expect(m.vivos(m.corrente.id)[0]?.id).toBe(manual!.id);
    expect(m.eventos).toHaveLength(1);
    expect(m.eventos[0]?.apagados).toHaveLength(1);
    expect(m.db.prepare("SELECT COUNT(*) AS n FROM importacao_lapides").get()).toEqual({ n: 0 });
    expect(() => m.importacao.desfazer({ id: segunda.concluida.importacao.id })).toThrow(
      MENSAGEM_JA_DESFEITA,
    );

    const deNovo = await previaDe(m, ofx([{ data: "20261003", valor: "-20,00", memo: "SEGUNDA" }]));
    expect(situacoes(deNovo)).toEqual(["nova"]);
    expect(primeira.concluida.importacao.estado).toBe("concluida");
  });

  test("conta nova criada ao lançar, na moeda do extrato, e reconhecida pelo número na próxima leitura", async () => {
    const m = montar();
    const conteudo = ofx([{ data: "20261001", valor: "-5,00", memo: "X" }], { conta: "11112222" });
    const leitura = m.importacao.ler({ autorizacaoId: m.escolher(conteudo) });
    const previa = await m.importacao.previa({
      leituraId: leitura.leituraId,
      novaConta: { nome: "Banco Novo", tipo: "corrente" },
    });
    expect(previa.contaId).toBeNull();
    expect(m.contas.contas()).toHaveLength(2);
    const { importacao } = m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] });
    const nova = m.contas.contas().find((c) => c.nome === "Banco Novo");
    expect(nova).toMatchObject({ moeda: "BRL", saldoCentavos: -500 });
    expect(importacao.contaId).toBe(nova?.id);
    const outra = m.importacao.ler({ autorizacaoId: m.escolher(conteudo) });
    expect(outra.leitor === "ofx" && outra.extratos[0]?.contaId).toBe(nova?.id);
  });

  test("cartão: cada compra na fatura em que cai; extrato de cartão não entra em conta corrente", async () => {
    const m = montar();
    const conteudo = ofx(
      [
        { data: "20261010", valor: "-100,00", memo: "LOJA A PARC 01/03" },
        { data: "20261020", valor: "-50,00", memo: "LOJA B" },
      ],
      { cartao: true, conta: "4111222233334444" },
    );
    await expect(previaDe(m, conteudo)).rejects.toThrow(MENSAGEM_EXTRATO_DE_CARTAO);
    const previa = await previaDe(m, conteudo, m.cartao.id);
    expect(previa.linhas[0]?.parcela).toEqual({ numero: 1, total: 3 });
    m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] });
    const faturas = m.contas.faturas({ contaId: m.cartao.id });
    expect(faturas.map((f) => [f.mesReferencia, f.totalCentavos])).toEqual(
      expect.arrayContaining([
        ["2026-10", -10000],
        ["2026-11", -5000],
      ]),
    );
  });

  test("CSV pelas colunas, salvo como perfil: a próxima leitura reconhece o banco", async () => {
    const m = montar();
    const csv = "Data;Histórico;Valor\r\n01/10/2026;PADARIA;-45,90\r\n02/10/2026;SALARIO;4.860,00\r\n";
    const leitura = m.importacao.ler({ autorizacaoId: m.escolher(csv, "extrato.csv") }) as Extract<
      LeituraExtrato,
      { leitor: "csv" }
    >;
    await expect(
      m.importacao.previa({ leituraId: leitura.leituraId, contaId: m.corrente.id }),
    ).rejects.toThrow(MENSAGEM_SEM_PERFIL);
    const d = leitura.deteccao;
    const previa = await m.importacao.previa({
      leituraId: leitura.leituraId,
      contaId: m.corrente.id,
      csv: {
        mapeamento: d.mapeamento!,
        separador: d.separador,
        formatoDecimal: d.formatoDecimal,
        formatoData: d.formatoData!,
        codificacao: d.codificacao,
      },
      salvarPerfil: { banco: "Cooperativa" },
    });
    expect(previa.linhas.map((l) => l.valorCentavos)).toEqual([-4590, 486000]);
    const { importacao } = m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] });
    const [perfil] = m.importacao.perfis();
    expect(perfil).toMatchObject({
      banco: "Cooperativa",
      tipoConta: "conta",
      formato: "csv",
      deFabrica: false,
    });
    expect(importacao.perfilId).toBe(perfil?.id);
    confere("importacao.perfis", m.importacao.perfis());

    const outra = m.importacao.ler({ autorizacaoId: m.escolher(csv, "outro.csv") }) as Extract<
      LeituraExtrato,
      { leitor: "csv" }
    >;
    expect(outra.perfis).toEqual({ conta: perfil?.id, cartao: null });
    // Pelo perfil reconhecido, sem mandar as colunas: tudo já estava aqui.
    const pelaVez = await m.importacao.previa({ leituraId: outra.leituraId, contaId: m.corrente.id });
    expect(situacoes(pelaVez)).toEqual(["repetida", "repetida"]);
    expect(pelaVez.frase).toBe("Nada novo: tudo deste extrato já estava aqui.");

    expect(m.importacao.apagarPerfil({ id: perfil!.id })).toEqual({ ids: [perfil!.id] });
    expect(m.importacao.perfis().filter((p) => !p.deFabrica)).toEqual([]);
  });

  test("o perfil de fábrica não se apaga", () => {
    const m = montar();
    expect(m.importacao.perfis().find((p) => p.id === "nubank-conta-ofx")).toMatchObject({
      banco: "Nubank",
      formato: "ofx",
      mapeamento: null,
      deFabrica: true,
    });
    expect(() => m.importacao.apagarPerfil({ id: "nubank-conta-ofx" })).toThrow(MENSAGEM_PERFIL_DE_FABRICA);
  });

  test("cancelar larga a prévia e a leitura", async () => {
    const m = montar();
    const leitura = m.importacao.ler({
      autorizacaoId: m.escolher(ofx([{ data: "20261001", valor: "-1,00", memo: "A" }])),
    });
    const previa = await m.importacao.previa({ leituraId: leitura.leituraId, contaId: m.corrente.id });
    expect(m.importacao.cancelar({ id: previa.importacaoId })).toEqual({ ids: [previa.importacaoId] });
    await expect(
      m.importacao.previa({ leituraId: leitura.leituraId, contaId: m.corrente.id }),
    ).rejects.toThrow(ErroDaImportacao);
    expect(m.importacao.listar()).toEqual([]);
  });
});

describe("o que mudou entre a prévia e o confirmar", () => {
  const MERCADO = [
    { data: "20261005", valor: "-120,00", memo: "MERCADO", fitid: "M1" },
    { data: "20261006", valor: "-30,00", memo: "FARMACIA", fitid: "M2" },
  ];

  test("duas prévias do mesmo arquivo confirmadas: entra uma vez, e a segunda diz quantas já estavam", async () => {
    const m = montar();
    const conteudo = ofx(MERCADO);
    const primeira = await previaDe(m, conteudo);
    const segunda = await previaDe(m, conteudo);
    expect(situacoes(segunda)).toEqual(["nova", "nova"]);
    expect(m.importacao.confirmar({ importacaoId: primeira.importacaoId, linhas: [] }).jaEstavam).toBe(0);
    const concluida = m.importacao.confirmar({ importacaoId: segunda.importacaoId, linhas: [] });
    confere("importacao.confirmar", concluida);
    expect(concluida.jaEstavam).toBe(2);
    expect(concluida.importacao).toMatchObject({ lancamentosNovos: 0, lancamentosIgnorados: 2 });
    expect(m.vivos(m.corrente.id)).toHaveLength(2);
  });

  test("gasto lançado à mão entre a prévia e o confirmar é conciliado, não duplicado", async () => {
    const m = montar();
    const previa = await previaDe(m, ofx(MERCADO));
    const [manual] = m.lancamentos.lancar({
      contaId: m.corrente.id,
      data: "2026-10-05",
      valorCentavos: -12000,
      descricao: "feira do mês",
    });
    const concluida = m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] });
    expect(concluida.jaEstavam).toBe(1);
    expect(concluida.importacao).toMatchObject({ lancamentosNovos: 1, lancamentosIgnorados: 1 });
    expect(m.vivos(m.corrente.id).map((l) => l.valor_centavos)).toEqual([-12000, -3000]);
    expect(m.lancamentos.obterLancamento({ id: manual!.id }).lancamento).toMatchObject({
      conciliado: true,
      descricaoOriginal: "MERCADO",
    });
    m.importacao.desfazer({ id: concluida.importacao.id });
    expect(m.lancamentos.obterLancamento({ id: manual!.id }).lancamento.conciliado).toBe(false);
  });

  test("categoria que sumiu ou foi arquivada depois da prévia: a linha entra sem categoria", async () => {
    const m = montar();
    const lazer = m.categorias.criarCategoria({ nome: "Cinema", tipo: "gasto" });
    m.categorias.criarRegra({ padrao: "MERCADO", tipoPadrao: "contem", categoriaId: lazer.id });
    m.categorias.criarRegra({ padrao: "FARMACIA", tipoPadrao: "contem", categoriaId: "saude" });
    const previa = await previaDe(m, ofx(MERCADO));
    expect(previa.linhas.map((l) => l.categoriaId)).toEqual([lazer.id, "saude"]);
    m.categorias.definirCategoria({ id: lazer.id, arquivada: true });
    m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] });
    const lancados = m.lancamentos.lancamentos({ contaId: m.corrente.id }).itens;
    expect(lancados.map((l) => [l.descricaoOriginal, l.categoriaId])).toEqual([
      ["FARMACIA", "saude"],
      ["MERCADO", null],
    ]);
  });

  test("a prévia que termina depois de outra mais nova da mesma leitura, ou depois de cancelar, não vale", async () => {
    const respostas: ((r: Awaited<ReturnType<Sugeridor>>) => void)[] = [];
    const m = montar({ sugerir: () => new Promise((resolver) => respostas.push(resolver)) });
    const leitura = m.importacao.ler({ autorizacaoId: m.escolher(ofx(MERCADO)) });
    const velha = m.importacao.previa({ leituraId: leitura.leituraId, contaId: m.corrente.id });
    const nova = m.importacao.previa({ leituraId: leitura.leituraId, contaId: m.corrente.id });
    await vi.waitFor(() => expect(respostas).toHaveLength(2));
    respostas[1]!({ estado: "sem_modelo" });
    const valida = await nova;
    respostas[0]!({ estado: "sem_modelo" });
    await expect(velha).rejects.toThrow(MENSAGEM_PREVIA_VENCIDA);
    expect(m.importacao.confirmar({ importacaoId: valida.importacaoId, linhas: [] }).importacao.estado).toBe(
      "concluida",
    );

    const outra = m.importacao.ler({
      autorizacaoId: m.escolher(ofx([{ data: "20261020", valor: "-9,00", memo: "PADARIA" }])),
    });
    const primeira = m.importacao.previa({ leituraId: outra.leituraId, contaId: m.corrente.id });
    await vi.waitFor(() => expect(respostas).toHaveLength(3));
    respostas[2]!({ estado: "sem_modelo" });
    const pronta = await primeira;
    const segunda = m.importacao.previa({ leituraId: outra.leituraId, contaId: m.corrente.id });
    await vi.waitFor(() => expect(respostas).toHaveLength(4));
    m.importacao.cancelar({ id: pronta.importacaoId });
    respostas[3]!({ estado: "sem_modelo" });
    await expect(segunda).rejects.toThrow(MENSAGEM_PREVIA_VENCIDA);
  });

  test("a Tula que volta sem sugestão também fecha o progresso dela", async () => {
    const m = montar({ sugerir: async () => ({ estado: "pausada" }) });
    await previaDe(m, ofx(MERCADO));
    expect(m.progresso.filter((p) => p.etapa === "tula").map((p) => [p.feitos, p.total])).toEqual([
      [0, 2],
      [2, 2],
    ]);
  });

  test("cartão novo sem os dias é recusado já na prévia", async () => {
    const m = montar();
    const leitura = m.importacao.ler({ autorizacaoId: m.escolher(ofx(MERCADO, { cartao: true })) });
    await expect(
      m.importacao.previa({
        leituraId: leitura.leituraId,
        novaConta: { nome: "Cartão novo", tipo: "cartao" },
      }),
    ).rejects.toThrow(MENSAGEM_CARTAO_SEM_DIAS);
  });

  test("a conta externa guarda só banco e final; dois finais iguais no mesmo banco: você escolhe", async () => {
    const m = montar();
    const outra = m.contas.criarConta({ nome: "Itaú poupança", tipo: "corrente" });
    await importar(m, ofx([{ data: "20261001", valor: "-1,00", memo: "A" }], { conta: "1111-7890" }));
    expect(m.db.prepare("SELECT conta_externa FROM importacoes").get()).toEqual({
      conta_externa: "conta:0341:7890",
    });
    const umaSo = m.importacao.ler({
      autorizacaoId: m.escolher(
        ofx([{ data: "20261002", valor: "-2,00", memo: "B" }], { conta: "2222-7890" }),
      ),
    });
    // O mesmo banco e final é tudo o que se sabe: aponta a conta que recebeu.
    expect(umaSo.leitor === "ofx" && umaSo.extratos[0]?.contaId).toBe(m.corrente.id);
    await importar(
      m,
      ofx([{ data: "20261003", valor: "-3,00", memo: "C" }], { conta: "2222-7890" }),
      outra.id,
    );
    const ambigua = m.importacao.ler({
      autorizacaoId: m.escolher(
        ofx([{ data: "20261004", valor: "-4,00", memo: "D" }], { conta: "1111-7890" }),
      ),
    });
    expect(ambigua.leitor === "ofx" && ambigua.extratos[0]?.contaId).toBeNull();
  });

  test("OFX em UTF-16 com a marca do começo é lido como OFX", () => {
    const m = montar();
    const texto = ofx(MERCADO);
    const le = new Uint8Array([0xff, 0xfe, ...new Uint8Array(Buffer.from(texto, "utf16le"))]);
    const leitura = m.importacao.ler({ autorizacaoId: m.escolher(le) });
    expect(leitura).toMatchObject({ leitor: "ofx", extratos: [{ transacoes: 2 }] });
  });

  test("lote grande: o aviso traz todos os lançamentos, consultados em pedaços", async () => {
    const m = montar();
    const muitas = Array.from({ length: 1_100 }, (_, i) => ({
      data: "20261010",
      valor: `-${i + 1},00`,
      memo: `LOJA ${i}`,
    }));
    m.eventos.length = 0;
    await importar(m, ofx(muitas));
    expect(m.eventos).toHaveLength(1);
    expect(m.eventos[0]?.lancamentos).toHaveLength(1_100);
  });

  test("o conciliado que você mandou à lixeira fica como está no desfazer e fora do aviso", async () => {
    const m = montar();
    const [manual] = m.lancamentos.lancar({
      contaId: m.corrente.id,
      data: "2026-10-05",
      valorCentavos: -12000,
      descricao: "feira",
    });
    const { concluida } = await importar(m, ofx(MERCADO));
    m.lancamentos.apagarLancamento({ id: manual!.id });
    m.eventos.length = 0;
    m.importacao.desfazer({ id: concluida.importacao.id });
    expect(m.eventos[0]?.lancamentos).toEqual([]);
    expect(
      m.db.prepare("SELECT conciliado, descricao_original FROM lancamentos WHERE id = ?").get(manual!.id),
    ).toEqual({ conciliado: 1, descricao_original: "MERCADO" });
  });
});

/**
 * Exportações reais, anonimizadas (`fixtures/`): as sobrepostas, uma depois da outra, em OFX e em
 * CSV, não entram duas vezes (ADR-0042). O CSV entra pelo perfil de fábrica, sem mapear coluna.
 */
describe("extratos reais", () => {
  const fixture = (nome: string) =>
    new Uint8Array(readFileSync(new URL(`./fixtures/${nome}`, import.meta.url)));

  async function importarArquivo(m: Montado, nome: string, contaId: string) {
    const leitura = m.importacao.ler({ autorizacaoId: m.escolher(fixture(nome), nome) });
    const previa = await m.importacao.previa({ leituraId: leitura.leituraId, contaId });
    m.importacao.confirmar({ importacaoId: previa.importacaoId, linhas: [] });
    return { leitura, previa };
  }
  const contagem = (p: PreviaImportacao) => ({
    novas: p.novas,
    repetidas: p.repetidas,
    possiveis: p.possiveisRepetidas,
  });
  const perfilDoCsv = (l: LeituraExtrato) => (l.leitor === "csv" ? l.perfis : null);

  test("Inter: novembro e dezembro, em OFX e em CSV, entram uma vez", async () => {
    const m = montar();
    const conta = m.corrente.id;
    const novembro = "inter-conta-2026-11-25-Extrato-27-10-2026-a-25-11-2026";
    const dezembro = "inter-conta-2026-12-01-Extrato-01-11-2026-a-01-12-2026";

    const a = await importarArquivo(m, `${novembro}-OFX.ofx`, conta);
    expect(contagem(a.previa)).toEqual({ novas: 90, repetidas: 0, possiveis: 0 });
    const b = await importarArquivo(m, `${dezembro}-CSV.csv`, conta);
    expect(perfilDoCsv(b.leitura)).toEqual({ conta: "inter-conta-csv", cartao: null });
    expect(contagem(b.previa)).toEqual({ novas: 24, repetidas: 79, possiveis: 0 });
    for (const nome of [`${dezembro}-OFX.ofx`, `${novembro}-CSV.csv`]) {
      const { previa } = await importarArquivo(m, nome, conta);
      expect(contagem(previa), nome).toEqual({ novas: 0, repetidas: previa.linhas.length, possiveis: 0 });
    }
    expect(m.vivos(conta)).toHaveLength(114);
  });

  test("Nubank conta: o CSV e o OFX das duas exportações entram uma vez", async () => {
    const m = montar();
    const conta = m.corrente.id;
    const dia18 = "nubank-conta-2026-11-18-NU_842130796_01NOV2026_17NOV2026";
    const dia25 = "nubank-conta-2026-11-25-NU_842130796_01NOV2026_24NOV2026";

    expect(contagem((await importarArquivo(m, `${dia18}.ofx`, conta)).previa)).toMatchObject({ novas: 3 });
    const csv = await importarArquivo(m, `${dia25}.csv`, conta);
    expect(perfilDoCsv(csv.leitura)).toEqual({ conta: "nubank-conta-csv", cartao: null });
    expect(contagem(csv.previa)).toEqual({ novas: 3, repetidas: 3, possiveis: 0 });
    expect(contagem((await importarArquivo(m, `${dia25}.ofx`, conta)).previa)).toEqual({
      novas: 0,
      repetidas: 6,
      possiveis: 0,
    });
    expect(contagem((await importarArquivo(m, `${dia18}.csv`, conta)).previa)).toMatchObject({ novas: 0 });
    expect(m.vivos(conta)).toHaveLength(6);
  });

  test("Nubank cartão: FITID da compra repetido nas parcelas, data que muda e estorno com outro texto", async () => {
    const m = montar();
    const cartao = m.cartao.id;
    const passos: [string, ReturnType<typeof contagem>][] = [
      ["nubank-cartao-2026-11-18-Nubank_2026-12-19.ofx", { novas: 12, repetidas: 0, possiveis: 0 }],
      ["nubank-cartao-2026-11-25-Nubank_2026-12-19.ofx", { novas: 5, repetidas: 12, possiveis: 0 }],
      // A parcela do mês seguinte traz o FITID da compra, um mês depois: é nova.
      ["nubank-cartao-2026-11-25-Nubank_2027-01-19.ofx", { novas: 3, repetidas: 0, possiveis: 0 }],
      ["nubank-cartao-2026-11-25-Nubank_2027-02-19.csv", { novas: 3, repetidas: 0, possiveis: 0 }],
      ["nubank-cartao-2026-11-25-Nubank_2027-03-19.ofx", { novas: 2, repetidas: 0, possiveis: 0 }],
      // Google One e a conveniência mudaram de data; o estorno tem o FITID da parcela e é novo.
      ["nubank-cartao-2026-12-01-Nubank_2026-12-19.ofx", { novas: 3, repetidas: 17, possiveis: 0 }],
      // O Kindle passou de 1º para 2/12 e o estorno mudou de texto: nada de novo duas vezes.
      ["nubank-cartao-2026-12-14-Nubank_2026-12-19.ofx", { novas: 5, repetidas: 20, possiveis: 0 }],
    ];
    for (const [nome, esperado] of passos) {
      const { leitura, previa } = await importarArquivo(m, nome, cartao);
      expect(contagem(previa), nome).toEqual(esperado);
      if (leitura.leitor === "csv")
        expect(leitura.perfis).toEqual({ conta: null, cartao: "nubank-cartao-csv" });
    }
    const vivos = m.vivos(cartao);
    expect(vivos).toHaveLength(33);
    expect(vivos.filter((l) => l.descricao.includes("Tiktok Sh - Parcela")).map((l) => l.descricao)).toEqual([
      "Ebn*Tiktok Sh - Parcela 1/3",
      "Ebn*Tiktok Sh - Parcela 2/3",
      "Ebn*Tiktok Sh - Parcela 3/3",
    ]);
    expect(vivos.filter((l) => l.descricao.endsWith("(rotativo)"))).toHaveLength(3);
  });
});

describe("texto", () => {
  test("parcela na descrição", () => {
    expect(parcelaDaDescricao("LOJA X - Parcela 2/10", false)).toEqual({ numero: 2, total: 10 });
    expect(parcelaDaDescricao("LOJA X PARC 02/03", false)).toEqual({ numero: 2, total: 3 });
    expect(parcelaDaDescricao("LOJA X 02/03", true)).toEqual({ numero: 2, total: 3 });
    expect(parcelaDaDescricao("LOJA X 02/03", false)).toBeNull();
    expect(parcelaDaDescricao("PIX 12/11", true)).toBeNull();
  });

  test("a frase da Tula", () => {
    expect(fraseDaPrevia(81, 2, 3)).toBe(
      "Categorizei 79 sozinha. Faltam 2 que eu não reconheci, marcadas na lista.",
    );
    expect(fraseDaPrevia(5, 0, 0)).toBe("Categorizei os 5 sozinha.");
    expect(fraseDaPrevia(1, 0, 0)).toBe("Categorizei o lançamento sozinha.");
    expect(fraseDaPrevia(0, 0, 4)).toBe("Nada novo: tudo deste extrato já estava aqui.");
    expect(fraseDaPrevia(0, 0, 0)).toBe("Este extrato não traz lançamentos para entrar.");
  });
});
