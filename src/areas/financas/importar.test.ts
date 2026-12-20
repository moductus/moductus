import type { Conta, DeteccaoCsv, LeituraExtrato, LinhaPrevia, PreviaImportacao } from "@moductus/contrato";
import { describe, expect, it, vi } from "vitest";
import {
  autorizacaoVencida,
  colunasSugeridas,
  contaPadrao,
  destinoDaPrevia,
  ehRecusaDaEscolha,
  entregarExtrato,
  etapaNoTexto,
  falaDaConcluida,
  falaDoConteudo,
  formatoNoTexto,
  leituraDasColunas,
  moedaDaPrevia,
  notaDaLinha,
  NOVA_CONTA,
  opcoesSugeridas,
  ouvirExtratoPendente,
  pedidoDeConfirmar,
  periodoNoTexto,
  progressoDaEspera,
  recusadasNaTela,
  recusaDoArquivo,
  REVISAO_VAZIA,
  revisaoVazia,
  semanaEDia,
  tomarExtratoPendente,
  totaisDaRevisao,
  type Revisao,
} from "./importar.ts";

const INSTANTE = "2026-11-01T12:00:00.000Z";
const conta = (id: string, tipo: Conta["tipo"], extra: Partial<Conta> = {}): Conta => ({
  id,
  nome: id,
  tipo,
  banco: null,
  moeda: "BRL",
  saldoInicialCentavos: 0,
  saldoInicialEm: null,
  diaFechamento: tipo === "cartao" ? 3 : null,
  diaVencimento: tipo === "cartao" ? 10 : null,
  limiteCentavos: null,
  contaPagamentoId: null,
  ativa: true,
  saldoCentavos: 0,
  origem: "usuario",
  agenteId: null,
  execucaoId: null,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const DETECCAO: DeteccaoCsv = {
  codificacao: "windows-1252",
  separador: ";",
  formatoDecimal: ",",
  formatoData: "dd/mm/aaaa",
  mapeamento: {
    pularLinhas: 2,
    cabecalho: ["DT_MOV", "HISTORICO", "VLR", "SALDO"],
    data: 0,
    descricao: [1],
    valor: { modo: "sinal", coluna: 2, negativo: "saida" },
    identificador: null,
  },
  pularLinhas: 2,
  cabecalho: ["DT_MOV", "HISTORICO", "VLR", "SALDO"],
  colunas: 4,
  amostra: [["01/09/2026", "PIX RECEBIDO SALARIO", "4.860,00", "5.102,33"]],
  totalLinhas: 96,
  frase: "Detectei ponto e vírgula. Confira só a coluna de valor: negativo é saída?",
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

const previa = (linhas: LinhaPrevia[], extra: Partial<PreviaImportacao> = {}): PreviaImportacao => ({
  importacaoId: "prev",
  contaId: "nubank",
  arquivoNome: "extrato.ofx",
  formato: "ofx",
  periodo: { inicio: "2026-09-01", fim: "2026-09-30" },
  linhas,
  recusadas: [],
  novas: 0,
  repetidas: 0,
  possiveisRepetidas: 0,
  semCategoria: 0,
  entradasCentavos: 0,
  saidasCentavos: 0,
  sobraCentavos: 0,
  sugestao: "feita",
  frase: null,
  propostasRegra: [],
  ...extra,
});

describe("importar · o arquivo que não entra", () => {
  it("só OFX, CSV, XML e TXT passam; PDF, planilha e imagem dizem o que são", () => {
    expect(["a.ofx", "B.CSV", "c.xml", "d.txt"].map(recusaDoArquivo)).toEqual([null, null, null, null]);
    expect(recusaDoArquivo("extrato-outubro.pdf")).toBe("pdf");
    expect(recusaDoArquivo("gastos-outubro.xlsx")).toBe("planilha");
    expect(recusaDoArquivo("pix.png")).toBe("imagem");
    expect(recusaDoArquivo("sem-extensao")).toBe("outro");
    expect(recusaDoArquivo("extrato.ofx.zip")).toBe("outro");
  });

  it("a recusa da escolha (vencida, usada, mudada) não é a do conteúdo", () => {
    expect(
      ehRecusaDaEscolha("A escolha do arquivo venceu depois de 10 minutos. Escolha ou solte de novo."),
    ).toBe(true);
    expect(ehRecusaDaEscolha("Este arquivo não parece um extrato OFX.")).toBe(false);
    expect(falaDoConteudo("Este arquivo não parece um extrato OFX").fala).toBe(
      "Este arquivo não parece um extrato OFX. Nada foi alterado.",
    );
  });

  it("a autorização de uso único vence no valeAte", () => {
    const a = { valeAte: "2026-11-21T15:10:00.000Z" };
    expect(autorizacaoVencida(a, new Date("2026-11-21T15:09:59.000Z"))).toBe(false);
    expect(autorizacaoVencida(a, new Date("2026-11-21T15:10:00.000Z"))).toBe(true);
  });

  it("o extrato entregue fica até alguém tomar, e quem ouve sabe que chegou", () => {
    const ouvinte = vi.fn();
    const parar = ouvirExtratoPendente(ouvinte);
    const a = {
      id: "a1",
      finalidade: "extrato" as const,
      nome: "x.ofx",
      bytes: 10,
      valeAte: "2026-11-21T15:10:00.000Z",
    };
    entregarExtrato(a);
    expect(ouvinte).toHaveBeenCalledTimes(1);
    expect(tomarExtratoPendente()).toBe(a);
    expect(tomarExtratoPendente()).toBeNull();
    parar();
    entregarExtrato(a);
    expect(ouvinte).toHaveBeenCalledTimes(1);
    tomarExtratoPendente();
  });
});

describe("importar · textos", () => {
  it("o período no mês, entre meses e entre anos", () => {
    expect(periodoNoTexto({ inicio: "2026-09-01", fim: "2026-09-30" })).toBe("1 a 30 de setembro");
    expect(periodoNoTexto({ inicio: "2026-10-15", fim: "2026-11-15" })).toBe("15 out a 15 nov");
    expect(periodoNoTexto({ inicio: "2025-12-20", fim: "2026-01-19" })).toBe("20 dez 2025 a 19 jan 2026");
    expect(periodoNoTexto({ inicio: "2026-09-05", fim: "2026-09-05" })).toBe("5 de setembro");
    expect(periodoNoTexto({ inicio: null, fim: null })).toBeNull();
  });

  it("o formato com a versão do OFX, o dia dos repetidos e a etapa", () => {
    expect(formatoNoTexto("ofx", "102")).toBe("OFX 1.02");
    expect(formatoNoTexto("xml", "211")).toBe("OFX 2.11");
    expect(formatoNoTexto("csv")).toBe("CSV");
    expect(semanaEDia("2026-09-15")).toBe("ter 15/09");
    expect(etapaNoTexto({ etapa: "lancando", feitos: 200, total: 1100 })).toBe("Lançando · 200 de 1.100");
    expect(etapaNoTexto({ etapa: "tula", feitos: 0, total: null })).toBe("A Tula está sugerindo categorias");
  });
});

describe("importar · as colunas do CSV", () => {
  it("a sugestão da amostra vira o que é cada coluna; o resto é Ignorar", () => {
    expect(colunasSugeridas(DETECCAO)).toEqual(["data", "descricao", "valor", "ignorar"]);
    expect(colunasSugeridas({ ...DETECCAO, mapeamento: null })).toEqual([
      "ignorar",
      "ignorar",
      "ignorar",
      "ignorar",
    ]);
    expect(opcoesSugeridas({ ...DETECCAO, mapeamento: null }, "cartao").negativo).toBe("entrada");
  });

  it("com uma coluna de valor, a leitura leva o sinal; com débito e crédito, as duas", () => {
    const opcoes = {
      formatoData: "dd/mm/aaaa" as const,
      formatoDecimal: "," as const,
      negativo: "saida" as const,
    };
    expect(leituraDasColunas(DETECCAO, ["data", "descricao", "valor", "ignorar"], opcoes)).toEqual({
      csv: {
        mapeamento: {
          pularLinhas: 2,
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
    });
    const dc = leituraDasColunas(DETECCAO, ["data", "descricao", "debito", "credito"], opcoes);
    expect("csv" in dc && dc.csv.mapeamento.valor).toEqual({ modo: "debito_credito", debito: 2, credito: 3 });
  });

  it("o que falta escolher é dito antes de pedir a prévia", () => {
    const opcoes = opcoesSugeridas(DETECCAO, "conta");
    const aviso = (tipos: Parameters<typeof leituraDasColunas>[1]) =>
      (leituraDasColunas(DETECCAO, tipos, opcoes) as { aviso?: string }).aviso;
    expect(aviso(["ignorar", "descricao", "valor", "ignorar"])).toBe("Marque a coluna da data.");
    expect(aviso(["data", "data", "valor", "descricao"])).toBe("Só uma coluna pode ser a data.");
    expect(aviso(["data", "ignorar", "valor", "ignorar"])).toBe("Marque a coluna da descrição.");
    expect(aviso(["data", "descricao", "valor", "debito"])).toBe(
      "Marque uma coluna de valor, ou uma de débito e outra de crédito.",
    );
  });
});

describe("importar · a conta de destino", () => {
  const CONTAS = [
    conta("nubank", "corrente"),
    conta("cartao", "cartao"),
    conta("velha", "corrente", { ativa: false }),
  ];
  const ofx = (contaId: string | null, tipo: "conta" | "cartao" = "conta"): LeituraExtrato => ({
    leitor: "ofx",
    leituraId: "l1",
    arquivoNome: "x.ofx",
    formato: "ofx",
    jaImportado: null,
    versao: "102",
    extratos: [
      {
        indice: 0,
        tipo,
        banco: "0260",
        contaFinal: "7890",
        moeda: "BRL",
        periodo: { inicio: null, fim: null },
        transacoes: 3,
        contaId,
      },
    ],
  });
  const csv = (perfis: { conta: string | null; cartao: string | null }): LeituraExtrato => ({
    leitor: "csv",
    leituraId: "l2",
    arquivoNome: "x.csv",
    formato: "csv",
    jaImportado: null,
    perfis,
    deteccao: DETECCAO,
  });

  it("começa na que já recebeu o extrato, na primeira do tipo, ou numa nova", () => {
    expect(contaPadrao(ofx("nubank"), 0, CONTAS)).toBe("nubank");
    expect(contaPadrao(ofx(null, "cartao"), 0, CONTAS)).toBe("cartao");
    // A arquivada não recebe extrato.
    expect(contaPadrao(ofx("velha"), 0, CONTAS)).toBe("nubank");
    expect(contaPadrao(ofx(null), 0, [])).toBe(NOVA_CONTA);
    expect(contaPadrao(csv({ conta: null, cartao: "p1" }), 0, CONTAS)).toBe("cartao");
    expect(contaPadrao(csv({ conta: null, cartao: "p1" }), 0, [conta("nubank", "corrente")])).toBe("nubank");
  });

  it("a revisão fala na moeda da conta; na conta nova do OFX, na do extrato; no CSV, em real", () => {
    const wise = conta("wise", "corrente", { moeda: "USD" });
    const base = ofx(null);
    const euro =
      base.leitor === "ofx"
        ? { ...base, extratos: base.extratos.map((e) => ({ ...e, moeda: "EUR" })) }
        : base;
    expect(moedaDaPrevia({ contaId: "wise" }, [wise], ofx("wise"), 0)).toBe("USD");
    expect(moedaDaPrevia({ contaId: null }, [wise], euro, 0)).toBe("EUR");
    expect(moedaDaPrevia({ contaId: null }, [wise], csv({ conta: null, cartao: null }), 0)).toBe("BRL");
  });

  it("a conta nova pede o nome e, no cartão, os dias", () => {
    const nova = { nome: "", tipo: "corrente" as const, diaFechamento: "", diaVencimento: "" };
    expect(destinoDaPrevia("nubank", nova)).toEqual({ contaId: "nubank" });
    expect(destinoDaPrevia(NOVA_CONTA, nova)).toEqual({ aviso: "Dê um nome à conta nova." });
    expect(destinoDaPrevia(NOVA_CONTA, { ...nova, nome: " Cooperativa " })).toEqual({
      novaConta: { nome: "Cooperativa", tipo: "corrente" },
    });
    const cartao = { nome: "Cartão Coop", tipo: "cartao" as const, diaFechamento: "3", diaVencimento: "" };
    expect(destinoDaPrevia(NOVA_CONTA, cartao)).toEqual({
      aviso: "Diga os dias de fechamento e de vencimento do cartão, de 1 a 31.",
    });
    expect(destinoDaPrevia(NOVA_CONTA, { ...cartao, diaVencimento: "10" })).toEqual({
      novaConta: { nome: "Cartão Coop", tipo: "cartao", diaFechamento: 3, diaVencimento: 10 },
    });
  });
});

describe("importar · a revisão", () => {
  const LINHAS = [
    linha(0, { valorCentavos: 486000, categoriaId: "salario" }),
    linha(1),
    linha(2, { categoriaId: null, categoriaPor: null, descricao: "PAG*JOSEFA ARTES", valorCentavos: -6400 }),
    linha(3, { situacao: "repetida", incluir: false, casouCom: "l3" }),
    linha(4, { situacao: "possivel_repetida", incluir: false, casouCom: "l4", valorCentavos: -18000 }),
    linha(5, { situacao: "conciliada", casouCom: "l5", valorCentavos: -5000 }),
  ];
  const PREVIA = previa(LINHAS, {
    propostasRegra: [
      { padrao: "MERCADO BOM PRECO", tipoPadrao: "contem", categoriaId: "mercado" },
      { padrao: "JOSEFA", tipoPadrao: "contem", categoriaId: "lazer" },
    ],
  });

  it("os totais contam só o que vai entrar como novo, e mudam quando você marca", () => {
    expect(totaisDaRevisao(PREVIA, REVISAO_VAZIA)).toEqual({
      entram: 3,
      semCategoria: 1,
      entradasCentavos: 486000,
      saidasCentavos: 13218 + 6400,
      sobraCentavos: 486000 - 13218 - 6400,
    });
    const marcado: Revisao = { ...REVISAO_VAZIA, incluir: { 4: true }, categorias: { 2: "lazer" } };
    expect(totaisDaRevisao(PREVIA, marcado)).toMatchObject({ entram: 4, semCategoria: 0 });
  });

  it("o lançar manda só o que você mudou e as regras que ficaram marcadas", () => {
    expect(pedidoDeConfirmar(PREVIA, REVISAO_VAZIA)).toEqual({
      importacaoId: "prev",
      linhas: [],
      regras: PREVIA.propostasRegra,
    });
    const r: Revisao = {
      incluir: { 4: true, 1: true },
      categorias: { 2: "lazer", 0: "salario" },
      regras: { 1: false },
    };
    expect(pedidoDeConfirmar(PREVIA, r)).toEqual({
      importacaoId: "prev",
      linhas: [
        { indice: 2, categoriaId: "lazer" },
        { indice: 4, incluir: true },
      ],
      regras: [PREVIA.propostasRegra[0]],
    });
  });

  it("a nota marca a sugestão da Tula até você trocar, e o que ficou sem categoria", () => {
    const daTula = linha(7, { categoriaId: "lazer", categoriaPor: "tula" });
    expect(notaDaLinha(daTula, "lazer", "feita")).toEqual({ texto: "sugestão da Tula", tom: "tula" });
    expect(notaDaLinha(daTula, "mercado", "feita")).toEqual({
      texto: "COMPRA CARTAO MERCADO BOM PRECO",
      tom: "original",
    });
    expect(notaDaLinha(LINHAS[2] as LinhaPrevia, null, "feita")).toEqual({
      texto: "não reconheci",
      tom: "falta",
    });
    expect(notaDaLinha(LINHAS[2] as LinhaPrevia, null, "sem_modelo").texto).toBe("nenhuma regra");
    expect(notaDaLinha(linha(8, { parcela: { numero: 4, total: 10 } }), "mercado", "feita").texto).toBe(
      "parcela 4 de 10",
    );
    expect(notaDaLinha(LINHAS[5] as LinhaPrevia, "mercado", "feita").texto).toBe(
      "você já tinha lançado: fica um só",
    );
  });
});

describe("importar · a revisão sem nada a decidir e depois de lançar", () => {
  const recusada = (n: number) => ({ linha: n, motivo: "sem data" });

  it("só diz que já estavam quando há repetidas; sem linha lida, diz que não leu", () => {
    const repetida = linha(0, { situacao: "repetida", incluir: false });
    expect(revisaoVazia(previa([repetida]))).toBe("ja_estavam");
    expect(revisaoVazia(previa([], { recusadas: [recusada(2)] }))).toBe("nao_lidas");
    expect(revisaoVazia(previa([]))).toBe("sem_linhas");
    // O conciliado ainda é o que confirmar; o possível repetido, o que decidir.
    expect(revisaoVazia(previa([repetida, linha(1, { situacao: "conciliada" })]))).toBeNull();
    expect(revisaoVazia(previa([linha(1, { situacao: "possivel_repetida", incluir: false })]))).toBeNull();
  });

  it("as recusadas mostram as primeiras e contam o resto", () => {
    expect(recusadasNaTela([recusada(2), recusada(3)])).toEqual({
      primeiras: [recusada(2), recusada(3)],
      mais: 0,
    });
    expect(recusadasNaTela([2, 3, 4, 5, 6].map(recusada)).mais).toBe(2);
  });

  it("o que entrou entre a revisão e o lançar é parte dos de fora", () => {
    const i = (novos: number, ignorados: number) => ({
      lancamentosNovos: novos,
      lancamentosIgnorados: ignorados,
    });
    expect(falaDaConcluida(i(4, 1), 0, false)).toEqual({
      inicio: "Lancei 4 lançamentos",
      fim: " 1 já existia e ficou de fora.",
      nota: null,
    });
    expect(falaDaConcluida(i(3, 2), 1, false).nota).toBe(
      "Destes, 1 chegou à conta entre a revisão e o lançar.",
    );
    expect(falaDaConcluida(i(3, 1), 1, false).nota).toBe("Ele chegou à conta entre a revisão e o lançar.");
    expect(falaDaConcluida(i(0, 2), 2, false)).toEqual({
      inicio: "Nada novo entrou",
      fim: " 2 já existiam e ficaram de fora.",
      nota: "Os 2 chegaram à conta entre a revisão e o lançar.",
    });
    expect(falaDaConcluida(i(84, 0), 0, true).inicio).toBe("Entraram 84 lançamentos");
  });

  it("a espera só aceita o progresso da etapa dela e do id que adotou", () => {
    expect(progressoDaEspera({ id: "a", etapa: "lendo" }, "lendo", null)).toBe(true);
    expect(progressoDaEspera({ id: "a", etapa: "lancando" }, "lendo", null)).toBe(false);
    expect(progressoDaEspera({ id: "b", etapa: "tula" }, "montando", "a")).toBe(false);
    expect(progressoDaEspera({ id: "a", etapa: "tula" }, "montando", "a")).toBe(true);
    expect(progressoDaEspera({ id: "a", etapa: "lendo" }, null, null)).toBe(false);
  });
});
