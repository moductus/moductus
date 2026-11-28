import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { METODOS, Vencimento, type MudancaFinancas } from "@moductus/contrato";
import { afterEach, describe, expect, test, vi } from "vitest";
import { RepositorioMarcasDosVigias } from "../../agentes/vigias/marcas.ts";
import { abrirBanco } from "../../banco/conexao.ts";
import { MENSAGEM_ERRO_INTERNO } from "./canal.ts";
import { atendentesDasRecorrencias } from "./canal-recorrencias.ts";
import { RepositorioCategorias, ServicoCategorias } from "./categorias.ts";
import { RepositorioContas, ServicoContas } from "./contas.ts";
import { RepositorioLancamentos, ServicoLancamentos } from "./lancamentos.ts";
import {
  detectarRecorrencias,
  ErroDasRecorrencias,
  inicioDaJanela,
  MARCA_RESPONDIDAS,
  MENSAGEM_CATEGORIA_ARQUIVADA,
  MENSAGEM_CATEGORIA_NAO_ENCONTRADA,
  MENSAGEM_CONTA_NAO_ENCONTRADA,
  MENSAGEM_RECORRENTE_NAO_ENCONTRADA,
  MENSAGEM_REGRA_DE_FORA,
  MENSAGEM_REGRA_SEM_DATA,
  MENSAGEM_SUGESTAO_NAO_ENCONTRADA,
  primeiraOcorrencia,
  proximaAPartirDe,
  regraDaSerie,
  RepositorioRecorrencias,
  ServicoRecorrencias,
  type LancamentoParaDetectar,
} from "./recorrencias.ts";

const pastas: string[] = [];
const bancos: DatabaseSync[] = [];
afterEach(() => {
  for (const db of bancos.splice(0)) if (db.isOpen) db.close();
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** Hoje, nos testes de detecção: sexta, 27/11/2026. */
const HOJE = "2026-11-27";
const MESES = ["06", "07", "08", "09", "10", "11"];

describe("datas da regra", () => {
  test("a primeira data é o primeiro dia da regra a partir do começo, ele incluído", () => {
    expect(primeiraOcorrencia("FREQ=MONTHLY;BYMONTHDAY=20", "2026-11-27")).toBe("2026-12-20");
    expect(primeiraOcorrencia("FREQ=MONTHLY;BYMONTHDAY=20", "2026-12-20")).toBe("2026-12-20");
    // Sem dia na regra, o padrão vem do começo: todo dia 20.
    expect(primeiraOcorrencia("FREQ=MONTHLY", "2026-12-20")).toBe("2026-12-20");
    expect(primeiraOcorrencia("FREQ=WEEKLY;BYDAY=MO", "2026-11-27")).toBe("2026-11-30");
    // O intervalo conta do mês do começo: dezembro, fevereiro, abril.
    expect(primeiraOcorrencia("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=20", "2026-12-01")).toBe("2026-12-20");
    // O COUNT conta a partir da primeira, não limita a busca; o UNTIL, sim.
    expect(primeiraOcorrencia("FREQ=MONTHLY;BYMONTHDAY=20;COUNT=1", "2026-11-27")).toBe("2026-12-20");
    expect(primeiraOcorrencia("FREQ=MONTHLY;BYMONTHDAY=10;UNTIL=20261201", "2026-12-05")).toBeNull();
    expect(primeiraOcorrencia("FREQ=MONTHLY;UNTIL=20261201", "2026-12-05")).toBeNull();
    expect(primeiraOcorrencia("FREQ=HOURLY", "2026-12-05")).toBeNull();
  });

  test("vencimento no dia 31 em mês curto segue o relógio do dia: o mês sem 31 fica sem data", () => {
    expect(primeiraOcorrencia("FREQ=MONTHLY;BYMONTHDAY=31", "2026-11-01")).toBe("2026-12-31");
    expect(proximaAPartirDe("FREQ=MONTHLY;BYMONTHDAY=31", "2026-10-31", "2026-11-01")).toBe("2026-12-31");
    expect(proximaAPartirDe("FREQ=MONTHLY", "2027-01-31", "2027-02-01")).toBe("2027-03-31");
    expect(proximaAPartirDe("FREQ=MONTHLY;BYMONTHDAY=31", "2027-01-31", "2027-02-27")).toBe("2027-03-31");
  });

  test("a próxima de hoje em diante conta da âncora: hoje vale, o COUNT acaba e a regra de fora some", () => {
    expect(proximaAPartirDe("FREQ=MONTHLY;BYMONTHDAY=10", "2026-12-10", HOJE)).toBe("2026-12-10");
    expect(proximaAPartirDe("FREQ=MONTHLY;BYMONTHDAY=27", "2026-08-27", HOJE)).toBe("2026-11-27");
    // 10/10 e 10/11 já foram.
    expect(proximaAPartirDe("FREQ=MONTHLY;BYMONTHDAY=10;COUNT=2", "2026-10-10", HOJE)).toBeNull();
    expect(proximaAPartirDe("FREQ=MONTHLY;BYMONTHDAY=10;COUNT=3", "2026-10-10", HOJE)).toBe("2026-12-10");
    expect(proximaAPartirDe("FREQ=HOURLY", "2026-12-10", HOJE)).toBeNull();
  });

  test("a detecção lê do primeiro dia de seis meses antes", () => {
    expect(inicioDaJanela("2026-11-27")).toBe("2026-05-01");
    expect(inicioDaJanela("2026-03-02")).toBe("2025-09-01");
  });
});

describe("detecção por código", () => {
  let seq = 0;
  const l = (
    descricao: string,
    data: string,
    valorCentavos: number,
    contaId = "corrente",
  ): LancamentoParaDetectar => ({
    id: `l${String(++seq).padStart(4, "0")}`,
    contaId,
    data,
    descricao,
    valorCentavos,
    categoriaId: null,
  });
  const mensal = (descricao: string, dia: string, valor: number, meses = MESES, contaId = "corrente") =>
    meses.map((m, i) => l(`${descricao} ${1001 + i}`, `2026-${m}-${dia}`, valor, contaId));
  /** O mercado de toda semana, com valores que variam: dias 3, 10, 17 e 24 de cada mês. */
  const mercado = () =>
    MESES.flatMap((m) =>
      ["03", "10", "17", "24"].map((d, i) =>
        l("MERCADO BOM PRECO 1234", `2026-${m}-${d}`, [-18_750, -42_310, -9_990, -31_540][i]!),
      ),
    );
  const chaves = (lista: LancamentoParaDetectar[]) => detectarRecorrencias(lista, HOJE).map((d) => d.chave);

  test("seis meses: o streaming é detectado, uma vez, com os 3 últimos meses; o mercado não", () => {
    const atacadao = [
      ["06-06", -61_020],
      ["07-04", -48_990],
      ["08-08", -72_300],
      ["09-05", -55_000],
      ["10-03", -80_120],
      ["11-07", -49_900],
    ].map(([d, v]) => l("ATACADAO 77", `2026-${d as string}`, v as number));
    const lista = [...mensal("NETFLIX.COM", "05", -3_990), ...mercado(), ...atacadao];
    expect(detectarRecorrencias(lista, HOJE)).toEqual([
      {
        chave: "saida:NETFLIX.COM",
        descricao: "NETFLIX.COM 1006",
        valorCentavos: -3_990,
        categoriaId: null,
        contaId: "corrente",
        ultima: "2026-11-05",
        regra: "FREQ=MONTHLY;BYMONTHDAY=5",
        ocorrencias: ["2026-09-05", "2026-10-05", "2026-11-05"],
      },
    ]);
  });

  test("um avulso com a mesma descrição depois da série não a apaga", () => {
    const lista = [...mensal("NETFLIX.COM", "05", -3_990), l("NETFLIX.COM 2000", "2026-11-20", -1_500)];
    expect(detectarRecorrencias(lista, HOJE)).toMatchObject([
      {
        chave: "saida:NETFLIX.COM",
        descricao: "NETFLIX.COM 1006",
        valorCentavos: -3_990,
        ultima: "2026-11-05",
        ocorrencias: ["2026-09-05", "2026-10-05", "2026-11-05"],
      },
    ]);
  });

  test("a última vez repetida (a cobrança que veio duas vezes) não apaga a série", () => {
    const lista = [...mensal("NETFLIX.COM", "05", -3_990), l("NETFLIX.COM 1006", "2026-11-05", -3_990)];
    expect(detectarRecorrencias(lista, HOJE)).toMatchObject([
      {
        chave: "saida:NETFLIX.COM",
        ultima: "2026-11-05",
        ocorrencias: ["2026-09-05", "2026-10-05", "2026-11-05"],
      },
    ]);
  });

  test("a regra sugerida: último dia do mês quando toda vez caiu nele; senão, o maior dia da série", () => {
    expect(regraDaSerie(["2026-12-31", "2027-01-31", "2027-02-28"])).toBe("FREQ=MONTHLY;BYMONTHDAY=-1");
    expect(regraDaSerie(["2026-08-31", "2026-09-30", "2026-10-31"])).toBe("FREQ=MONTHLY;BYMONTHDAY=-1");
    expect(regraDaSerie(["2026-08-29", "2026-09-28", "2026-10-29"])).toBe("FREQ=MONTHLY;BYMONTHDAY=29");
    // 30/06 é o último de junho, 30/05 não: fica o dia 30.
    expect(regraDaSerie(["2026-05-30", "2026-06-30", "2026-07-30"])).toBe("FREQ=MONTHLY;BYMONTHDAY=30");
    const fevereiro = [
      l("ALUGUEL", "2026-12-31", -250_000),
      l("ALUGUEL", "2027-01-31", -250_000),
      l("ALUGUEL", "2027-02-28", -250_000),
    ];
    expect(detectarRecorrencias(fevereiro, "2027-03-10").map((d) => d.regra)).toEqual([
      "FREQ=MONTHLY;BYMONTHDAY=-1",
    ]);
    const meioDoMes = [
      l("SEGURO", "2026-08-29", -9_000),
      l("SEGURO", "2026-09-28", -9_000),
      l("SEGURO", "2026-10-29", -9_000),
    ];
    expect(detectarRecorrencias(meioDoMes, HOJE).map((d) => d.regra)).toEqual(["FREQ=MONTHLY;BYMONTHDAY=29"]);
  });

  test("valor a até 10% do menor: 10% passa, um centavo acima corta a série", () => {
    const spotify = [
      ...mensal("SPOTIFY", "12", -1_990, ["06", "07", "08"]),
      ...mensal("SPOTIFY", "12", -2_190, ["09", "10", "11"]),
    ];
    // R$ 100,00 e R$ 110,00 alternando: exatamente 10%.
    const academia = MESES.map((m, i) => l("ACADEMIA FORMA", `2026-${m}-02`, i % 2 ? -11_000 : -10_000));
    const energia = [l("ENERGIA", "2026-09-15", -18_000), l("ENERGIA", "2026-10-15", -20_000)];
    energia.push(l("ENERGIA", "2026-11-15", -21_000));
    const achadas = detectarRecorrencias([...spotify, ...academia, ...energia], HOJE);
    expect(achadas.map((d) => [d.chave, d.valorCentavos, d.ocorrencias[0]])).toEqual([
      ["saida:ACADEMIA FORMA", -11_000, "2026-09-02"],
      // 1.990 → 2.190 passa de 10%: a série recomeça em setembro.
      ["saida:SPOTIFY", -2_190, "2026-09-12"],
    ]);
  });

  test("de 28 a 31 dias, no mês seguinte, sem outra vez no meio, e a série ainda correndo", () => {
    const lista = [
      // 30 e 31 dias: passa.
      l("ALUGUEL", "2026-08-31", -250_000),
      l("ALUGUEL", "2026-09-30", -250_000),
      l("ALUGUEL", "2026-10-31", -250_000),
      // 28 dias e depois 27: corta.
      l("SEGURO", "2026-09-10", -9_000),
      l("SEGURO", "2026-10-08", -9_000),
      l("SEGURO", "2026-11-04", -9_000),
      // 31 dias e depois 32: corta.
      l("INTERNET", "2026-08-01", -9_990),
      l("INTERNET", "2026-09-01", -9_990),
      l("INTERNET", "2026-10-03", -9_990),
      l("INTERNET", "2026-11-03", -9_990),
      // Duas vezes no mesmo mês, a 29 dias: corta.
      l("CONDOMINIO", "2026-09-01", -60_000),
      l("CONDOMINIO", "2026-10-01", -60_000),
      l("CONDOMINIO", "2026-10-30", -60_000),
      // Um mês sem: não são 3 seguidos.
      l("CLARO", "2026-08-15", -5_000),
      l("CLARO", "2026-09-15", -5_000),
      l("CLARO", "2026-11-15", -5_000),
      // A última vez há 62 dias ainda corre; há 63, parou.
      ...mensal("DEEZER", "26", -1_690, ["07", "08", "09"]),
      ...mensal("GLOBOPLAY", "25", -2_290, ["07", "08", "09"]),
    ];
    expect(chaves(lista)).toEqual(["saida:ALUGUEL", "saida:DEEZER"]);
  });

  test("uma por descrição: entrada e saída à parte, e a troca de conta continua a série", () => {
    const lista = [
      ...mensal("NETFLIX.COM", "05", -3_990),
      // A devolução não quebra a assinatura.
      l("NETFLIX.COM 9999", "2026-10-12", 3_990),
      ...mensal("Salário Empresa", "05", 500_000, ["09", "10", "11"]),
      ...mensal("YOUTUBE PREMIUM", "20", -2_690, ["06", "07", "08"]),
      ...mensal("YOUTUBE PREMIUM", "20", -2_690, ["09", "10", "11"], "cartao"),
      // Sem letra, não há descrição para comparar.
      ...mensal("", "07", -1_000),
    ];
    const achadas = detectarRecorrencias(lista, HOJE);
    expect(achadas.map((d) => [d.chave, d.contaId])).toEqual([
      ["saida:NETFLIX.COM", "corrente"],
      ["entrada:SALARIO EMPRESA", "corrente"],
      ["saida:YOUTUBE PREMIUM", "cartao"],
    ]);
  });
});

/**
 * Banco migrado de verdade, com contas, categorias e lançamentos reais ao lado, e um relógio que anda
 * 1 ms a cada leitura e pode saltar. Hoje é sexta, 27/11/2026, em São Paulo.
 */
function montar(agora = "2026-11-27T15:00:00.000Z") {
  const pasta = mkdtempSync(join(tmpdir(), "moductus-recorrencias-"));
  pastas.push(pasta);
  const db = abrirBanco(pasta, { duravel: false });
  bancos.push(db);
  let ms = new Date(agora).getTime();
  const relogio = () => new Date(ms++);
  const irPara = (instante: string) => {
    ms = new Date(instante).getTime();
  };
  const eventos: MudancaFinancas[] = [];
  const avisos = { mudou: (m: MudancaFinancas) => eventos.push(m) };
  const fuso = () => "America/Sao_Paulo";
  const contas = new ServicoContas(new RepositorioContas(db), { lerFuso: fuso }, avisos, { agora: relogio });
  const categorias = new ServicoCategorias(new RepositorioCategorias(db), avisos, { agora: relogio });
  const lancamentos = new ServicoLancamentos(
    new RepositorioLancamentos(db),
    { contas, categorias, lerFuso: fuso },
    avisos,
    { agora: relogio },
  );
  const novoServico = () =>
    new ServicoRecorrencias(
      new RepositorioRecorrencias(db),
      { lerFuso: fuso, marcas: new RepositorioMarcasDosVigias(db, relogio) },
      avisos,
      { agora: relogio },
    );
  const servico = novoServico();
  const corrente = contas.criarConta({ nome: "Nubank", tipo: "corrente" });
  const lancarMensal = (
    descricao: string,
    dia: string,
    valor: number,
    meses = MESES,
    contaId = corrente.id,
  ) =>
    meses.map(
      (m, i) =>
        lancamentos.lancar({
          contaId,
          data: `2026-${m}-${dia}`,
          descricao: `${descricao} ${1001 + i}`,
          valorCentavos: valor,
        })[0]!,
    );
  eventos.length = 0;
  return { db, servico, novoServico, contas, lancamentos, eventos, corrente, lancarMensal, irPara };
}

/** A resposta passa pelo schema de saída do contrato, como no canal. */
const confere = <M extends keyof typeof METODOS>(metodo: M, saida: unknown) => {
  const r = METODOS[metodo].saida.safeParse(saida);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
};

const STREAMING = { descricao: "Streaming", valorCentavos: -3_990, regra: "FREQ=MONTHLY;BYMONTHDAY=10" };

describe("recorrentes", () => {
  test("criar: a primeira data sai da regra a partir de hoje, ou do começo pedido", () => {
    const { db, servico, corrente, eventos } = montar();
    const { id: categoriaId } = db
      .prepare("SELECT id FROM categorias WHERE apagado_em IS NULL ORDER BY id LIMIT 1")
      .get() as { id: string };
    const criada = servico.criar({ ...STREAMING, categoriaId, contaId: corrente.id });
    confere("financas.criarRecorrente", criada);
    expect(criada).toMatchObject({
      ...STREAMING,
      categoriaId,
      contaId: corrente.id,
      proximaEm: "2026-12-10",
      ativa: true,
      detectadaAutomaticamente: false,
      origem: "usuario",
    });
    expect(eventos).toEqual([{ partes: ["recorrentes"], lancamentos: [], apagados: [] }]);

    const doDia20 = { descricao: "Gasolina", valorCentavos: -14_860, regra: "FREQ=MONTHLY;BYMONTHDAY=20" };
    expect(servico.criar({ ...doDia20, comecaEm: "2027-01-01" }).proximaEm).toBe("2027-01-20");
    expect(servico.criar({ ...doDia20, regra: "FREQ=MONTHLY", comecaEm: "2026-12-20" }).proximaEm).toBe(
      "2026-12-20",
    );
    // Começo no passado: a regra conta de 20/10, e a próxima é a primeira de hoje em diante.
    expect(servico.criar({ ...doDia20, comecaEm: "2026-10-01" }).proximaEm).toBe("2026-12-20");
  });

  test("criar recusa regra que o Moductus não repete, regra que já acabou e conta ou categoria que não existe", () => {
    const { servico } = montar();
    expect(() => servico.criar({ ...STREAMING, regra: "FREQ=HOURLY" })).toThrow(
      MENSAGEM_REGRA_DE_FORA("FREQ HOURLY"),
    );
    expect(() => servico.criar({ ...STREAMING, regra: "FREQ=MONTHLY;BYMONTHDAY=10;UNTIL=20261101" })).toThrow(
      MENSAGEM_REGRA_SEM_DATA,
    );
    expect(() => servico.criar({ ...STREAMING, contaId: "nao-existe" })).toThrow(
      MENSAGEM_CONTA_NAO_ENCONTRADA,
    );
    expect(() => servico.criar({ ...STREAMING, categoriaId: "nao-existe" })).toThrow(
      MENSAGEM_CATEGORIA_NAO_ENCONTRADA,
    );
    expect(servico.listar()).toEqual([]);
  });

  test("definir: pausar mantém a data, regra nova recomeça dela, e a lista vai pela próxima data", () => {
    const { servico } = montar();
    const streaming = servico.criar(STREAMING);
    const aluguel = servico.criar({
      descricao: "Aluguel",
      valorCentavos: -250_000,
      regra: "FREQ=MONTHLY;BYMONTHDAY=28",
    });
    const academia = servico.criar({
      descricao: "Academia",
      valorCentavos: -11_990,
      regra: "FREQ=MONTHLY;BYMONTHDAY=1",
    });
    const pausada = servico.definir({ id: academia.id, ativa: false });
    confere("financas.definirRecorrente", pausada);
    expect(pausada).toMatchObject({ ativa: false, proximaEm: "2026-12-01" });
    expect(servico.listar().map((r) => r.descricao)).toEqual(["Aluguel", "Streaming", "Academia"]);
    confere("financas.recorrentes", servico.listar());

    const mudada = servico.definir({
      id: streaming.id,
      regra: "FREQ=MONTHLY;BYMONTHDAY=27",
      valorCentavos: -4_490,
    });
    // A próxima era 10/12: o novo dia recomeça em dezembro, o mês dela.
    expect(mudada).toMatchObject({ proximaEm: "2026-12-27", valorCentavos: -4_490, descricao: "Streaming" });
    expect(servico.definir({ id: academia.id, ativa: true })).toMatchObject({
      ativa: true,
      proximaEm: "2026-12-01",
    });
    expect(servico.definir({ id: aluguel.id, contaId: null, descricao: "Aluguel do apê" }).descricao).toBe(
      "Aluguel do apê",
    );
    expect(() => servico.definir({ id: aluguel.id, regra: "FREQ=SECONDLY" })).toThrow(ErroDasRecorrencias);
    expect(() => servico.definir({ id: "nao-existe", ativa: false })).toThrow(
      MENSAGEM_RECORRENTE_NAO_ENCONTRADA,
    );
  });

  test("regra nova com o começo ainda por vir recomeça do mês dele, não de hoje", () => {
    const { servico } = montar();
    const futura = servico.criar({
      ...STREAMING,
      regra: "FREQ=MONTHLY;BYMONTHDAY=1",
      comecaEm: "2027-03-01",
    });
    expect(futura.proximaEm).toBe("2027-03-01");
    expect(servico.definir({ id: futura.id, regra: "FREQ=MONTHLY;BYMONTHDAY=10" }).proximaEm).toBe(
      "2027-03-10",
    );
    // Com a data atual já no mês de hoje, recomeça de hoje.
    const deste = servico.criar({ ...STREAMING, regra: "FREQ=MONTHLY;BYMONTHDAY=30" });
    expect(servico.definir({ id: deste.id, regra: "FREQ=MONTHLY;BYMONTHDAY=28" }).proximaEm).toBe(
      "2026-11-28",
    );
  });

  test("pausar num dia e retomar noutro: volta na primeira de hoje em diante, e o COUNT conta a pausa", () => {
    const { servico, irPara } = montar();
    const tres = servico.criar({ ...STREAMING, regra: "FREQ=MONTHLY;BYMONTHDAY=10;COUNT=3" });
    expect(tres.proximaEm).toBe("2026-12-10");
    servico.definir({ id: tres.id, ativa: false });
    irPara("2027-01-15T15:00:00.000Z");
    // 10/12 e 10/01 passaram na pausa e contam: falta a de 10/02.
    expect(servico.definir({ id: tres.id, ativa: true })).toMatchObject({
      ativa: true,
      proximaEm: "2027-02-10",
    });
    irPara("2027-02-15T15:00:00.000Z");
    expect(servico.listar()[0]!.proximaEm).toBeNull();
  });

  test("categoria arquivada: criar recusa, e a que já era dela fica", () => {
    const { db, servico } = montar();
    const { id: categoriaId } = db
      .prepare("SELECT id FROM categorias WHERE apagado_em IS NULL ORDER BY id LIMIT 1")
      .get() as { id: string };
    const criada = servico.criar({ ...STREAMING, categoriaId });
    db.prepare("UPDATE categorias SET arquivada = 1 WHERE id = ?").run(categoriaId);
    expect(() => servico.criar({ ...STREAMING, categoriaId })).toThrow(MENSAGEM_CATEGORIA_ARQUIVADA);
    expect(servico.definir({ id: criada.id, categoriaId, valorCentavos: -4_490 }).categoriaId).toBe(
      categoriaId,
    );
  });

  test("apagar manda à lixeira", () => {
    const { servico, eventos } = montar();
    const criada = servico.criar(STREAMING);
    eventos.length = 0;
    const apagados = servico.apagar({ id: criada.id });
    confere("financas.apagarRecorrente", apagados);
    expect(apagados).toEqual({ ids: [criada.id] });
    expect(eventos).toEqual([{ partes: ["recorrentes"], lancamentos: [], apagados: [] }]);
    expect(servico.listar()).toEqual([]);
    expect(() => servico.apagar({ id: criada.id })).toThrow(MENSAGEM_RECORRENTE_NAO_ENCONTRADA);
  });

  test("a próxima data anda com o relógio, e o vencimento no dia 31 pula o mês curto", () => {
    const { servico, irPara } = montar("2026-10-15T15:00:00.000Z");
    servico.criar({ ...STREAMING, descricao: "Dia 31", regra: "FREQ=MONTHLY;BYMONTHDAY=31" });
    servico.criar({ ...STREAMING, descricao: "Todo mês", regra: "FREQ=MONTHLY", comecaEm: "2026-10-31" });
    const proximas = () => servico.listar().map((r) => r.proximaEm);
    expect(proximas()).toEqual(["2026-10-31", "2026-10-31"]);
    irPara("2026-11-01T15:00:00.000Z");
    expect(proximas()).toEqual(["2026-12-31", "2026-12-31"]);
    irPara("2026-11-28T15:00:00.000Z");
    expect(servico.vencendo()).toEqual([]);
    irPara("2027-02-01T15:00:00.000Z");
    expect(proximas()).toEqual(["2027-03-31", "2027-03-31"]);
    irPara("2027-03-28T15:00:00.000Z");
    expect(servico.vencendo().map((v) => [v.descricao, v.venceEm])).toEqual([
      ["Dia 31", "2027-03-31"],
      ["Todo mês", "2027-03-31"],
    ]);
  });
});

describe("o que vence em até 3 dias", () => {
  test("cada data das ativas de saída de hoje a 3 dias, sem sinal e na moeda da conta", () => {
    const { servico, contas } = montar();
    const wise = contas.criarConta({ nome: "Wise", tipo: "corrente", moeda: "USD" });
    const criar = (descricao: string, valorCentavos: number, regra: string, contaId?: string) =>
      servico.criar({ descricao, valorCentavos, regra, ...(contaId ? { contaId } : {}) });
    const streaming = criar("Streaming", -3_990, "FREQ=MONTHLY;BYMONTHDAY=29");
    const icloud = criar("iCloud", -299, "FREQ=MONTHLY;BYMONTHDAY=30", wise.id);
    const diarista = criar("Diarista", -15_000, "FREQ=WEEKLY;BYDAY=SA");
    const aluguel = criar("Aluguel", -250_000, "FREQ=MONTHLY;BYMONTHDAY=5");
    criar("Salário", 500_000, "FREQ=MONTHLY;BYMONTHDAY=28");
    const academia = criar("Academia", -11_990, "FREQ=MONTHLY;BYMONTHDAY=28");
    servico.definir({ id: academia.id, ativa: false });

    const vencendo = servico.vencendo();
    for (const v of vencendo) expect(Vencimento.safeParse(v).success).toBe(true);
    expect(vencendo).toEqual([
      {
        tipo: "recorrente",
        itemId: diarista.id,
        descricao: "Diarista",
        venceEm: "2026-11-28",
        valorCentavos: 15_000,
        moeda: "BRL",
        contaId: null,
      },
      {
        tipo: "recorrente",
        itemId: streaming.id,
        descricao: "Streaming",
        venceEm: "2026-11-29",
        valorCentavos: 3_990,
        moeda: "BRL",
        contaId: null,
      },
      {
        tipo: "recorrente",
        itemId: icloud.id,
        descricao: "iCloud",
        venceEm: "2026-11-30",
        valorCentavos: 299,
        moeda: "USD",
        contaId: wise.id,
      },
    ]);
    expect(servico.vencendo(10).map((v) => [v.itemId, v.venceEm])).toEqual([
      [diarista.id, "2026-11-28"],
      [streaming.id, "2026-11-29"],
      [icloud.id, "2026-11-30"],
      [aluguel.id, "2026-12-05"],
      [diarista.id, "2026-12-05"],
    ]);
  });
});

describe("sugestões", () => {
  test("seis meses no banco: o streaming é sugerido, o mercado não; a recusada não volta, nem reiniciando", () => {
    const { servico, novoServico, lancarMensal, lancamentos, corrente, eventos } = montar();
    const netflix = lancarMensal("NETFLIX.COM", "05", -3_990);
    for (const m of MESES) {
      for (const [d, v] of [
        ["03", -18_750],
        ["10", -42_310],
        ["17", -9_990],
        ["24", -31_540],
      ] as const) {
        lancamentos.lancar({
          contaId: corrente.id,
          data: `2026-${m}-${d}`,
          descricao: "MERCADO BOM PRECO",
          valorCentavos: v,
        });
      }
    }
    const sugestoes = servico.sugestoes();
    confere("financas.sugestoesRecorrentes", sugestoes);
    expect(sugestoes).toEqual([
      {
        chave: "saida:NETFLIX.COM",
        descricao: "NETFLIX.COM 1006",
        valorCentavos: -3_990,
        categoriaId: netflix.at(-1)!.categoriaId,
        contaId: corrente.id,
        regra: "FREQ=MONTHLY;BYMONTHDAY=5",
        proximaEm: "2026-12-05",
        ocorrencias: ["2026-09-05", "2026-10-05", "2026-11-05"],
      },
    ]);

    eventos.length = 0;
    const sobraram = servico.recusar({ chave: "saida:NETFLIX.COM" });
    confere("financas.recusarRecorrente", sobraram);
    expect(sobraram).toEqual([]);
    expect(eventos).toEqual([{ partes: ["recorrentes"], lancamentos: [], apagados: [] }]);
    expect(servico.sugestoes()).toEqual([]);
    // O serviço que reinicia lê a marca do banco.
    expect(novoServico().sugestoes()).toEqual([]);
    expect(() => servico.recusar({ chave: "saida:NETFLIX.COM" })).toThrow(MENSAGEM_SUGESTAO_NAO_ENCONTRADA);
    expect(servico.listar()).toEqual([]);
  });

  test("aceitar cria a recorrente detectada, que não volta como sugestão; a criada à mão também cala a sugestão", () => {
    const { servico, db, lancarMensal } = montar();
    lancarMensal("NETFLIX.COM", "05", -3_990, ["09", "10", "11"]);
    lancarMensal("SPOTIFY", "12", -2_190, ["09", "10", "11"]);
    lancarMensal("DISNEY PLUS", "27", -3_390, ["08", "09", "10", "11"]);
    expect(servico.sugestoes().map((s) => [s.chave, s.proximaEm])).toEqual([
      // A de hoje já veio: a próxima é a do mês que vem.
      ["saida:DISNEY PLUS", "2026-12-27"],
      ["saida:NETFLIX.COM", "2026-12-05"],
      ["saida:SPOTIFY", "2026-12-12"],
    ]);

    const aceita = servico.aceitar({ chave: "saida:NETFLIX.COM" });
    confere("financas.aceitarRecorrente", aceita);
    expect(aceita).toMatchObject({
      descricao: "NETFLIX.COM 1003",
      valorCentavos: -3_990,
      regra: "FREQ=MONTHLY;BYMONTHDAY=5",
      proximaEm: "2026-12-05",
      ativa: true,
      detectadaAutomaticamente: true,
      origem: "usuario",
    });
    expect(
      JSON.parse(
        (
          db.prepare("SELECT valor FROM vigias_marcas WHERE nome = ?").get(MARCA_RESPONDIDAS) as {
            valor: string;
          }
        ).valor,
      ),
    ).toEqual(["saida:NETFLIX.COM"]);
    // Renomeada, a aceita continua fora: a resposta fica marcada.
    servico.definir({ id: aceita.id, descricao: "Netflix" });
    expect(() => servico.aceitar({ chave: "saida:NETFLIX.COM" })).toThrow(MENSAGEM_SUGESTAO_NAO_ENCONTRADA);

    servico.criar({ descricao: "Spotify", valorCentavos: -2_190, regra: "FREQ=MONTHLY;BYMONTHDAY=12" });
    expect(servico.sugestoes().map((s) => s.chave)).toEqual(["saida:DISNEY PLUS"]);
    expect(servico.listar().map((r) => [r.descricao, r.detectadaAutomaticamente])).toEqual([
      ["Netflix", true],
      ["Spotify", false],
    ]);
  });

  test("vencimento no último dia do mês: a sugestão vale também para novembro", () => {
    const { servico, lancamentos, corrente } = montar();
    for (const data of ["2026-08-31", "2026-09-30", "2026-10-31"]) {
      lancamentos.lancar({
        contaId: corrente.id,
        data,
        descricao: "CONDOMINIO EDIFICIO",
        valorCentavos: -60_000,
      });
    }
    expect(servico.sugestoes()).toMatchObject([
      { chave: "saida:CONDOMINIO EDIFICIO", regra: "FREQ=MONTHLY;BYMONTHDAY=-1", proximaEm: "2026-11-30" },
    ]);
  });

  test("aceitar com a categoria arquivada: a recorrente nasce sem categoria", () => {
    const { servico, db, lancamentos, corrente } = montar();
    const { id: categoriaId } = db
      .prepare("SELECT id FROM categorias WHERE apagado_em IS NULL AND tipo = 'gasto' ORDER BY id LIMIT 1")
      .get() as { id: string };
    for (const m of ["09", "10", "11"]) {
      lancamentos.lancar({
        contaId: corrente.id,
        data: `2026-${m}-05`,
        descricao: "NETFLIX.COM",
        valorCentavos: -3_990,
        categoriaId,
      });
    }
    expect(servico.sugestoes()[0]!.categoriaId).toBe(categoriaId);
    db.prepare("UPDATE categorias SET arquivada = 1 WHERE id = ?").run(categoriaId);
    expect(servico.aceitar({ chave: "saida:NETFLIX.COM" })).toMatchObject({
      categoriaId: null,
      detectadaAutomaticamente: true,
    });
  });

  test("fora da detecção: parcelas, transferências, conta arquivada, pagamento de dívida e lançamento já ligado", () => {
    const { servico, db, contas, lancamentos, corrente, lancarMensal } = montar();
    lancamentos.lancar({
      contaId: corrente.id,
      data: "2026-06-15",
      descricao: "Geladeira",
      valorCentavos: -600_000,
      parcelas: 6,
    });
    const poupanca = contas.criarConta({ nome: "Poupança", tipo: "poupanca" });
    for (const m of MESES) {
      lancamentos.transferir({
        deContaId: corrente.id,
        paraContaId: poupanca.id,
        data: `2026-${m}-01`,
        valorCentavos: 50_000,
        descricao: "Guardar",
      });
    }
    const antiga = contas.criarConta({ nome: "Antiga", tipo: "corrente" });
    lancarMensal("HBO MAX", "08", -3_490, ["09", "10", "11"], antiga.id);
    contas.definirConta({ id: antiga.id, ativa: false });
    const ligados = lancarMensal("AMAZON PRIME", "09", -1_990, ["09", "10", "11"]);
    db.prepare(`UPDATE lancamentos SET recorrencia_id = 'prime' WHERE id IN (?, ?, ?)`).run(
      ...ligados.map((x) => x.id),
    );
    const parcelas = lancarMensal("EMPRESTIMO BANCO", "15", -45_210, ["09", "10", "11"]);
    expect(servico.sugestoes().map((s) => s.chave)).toEqual(["saida:EMPRESTIMO BANCO"]);
    db.prepare(`UPDATE lancamentos SET divida_id = 'emprestimo' WHERE id IN (?, ?, ?)`).run(
      ...parcelas.map((x) => x.id),
    );
    expect(servico.sugestoes()).toEqual([]);
  });
});

describe("canal", () => {
  test("erro da regra passa como veio; erro de dentro vira o texto genérico", () => {
    const { servico } = montar();
    const atendentes = atendentesDasRecorrencias(servico);
    expect(() => atendentes["financas.definirRecorrente"]({ id: "nao-existe" })).toThrow(ErroDasRecorrencias);
    expect(() => atendentes["financas.aceitarRecorrente"]({ chave: "saida:NADA" })).toThrow(
      MENSAGEM_SUGESTAO_NAO_ENCONTRADA,
    );
    expect(atendentes["financas.criarRecorrente"](STREAMING)).toMatchObject({ proximaEm: "2026-12-10" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(servico, "listar").mockImplementation(() => {
      throw new Error("SQLITE_BUSY");
    });
    expect(() => atendentes["financas.recorrentes"](undefined)).toThrow(MENSAGEM_ERRO_INTERNO);
  });
});
