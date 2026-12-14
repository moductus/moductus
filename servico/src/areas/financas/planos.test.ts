import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { METODOS, type MudancaFinancas } from "@moductus/contrato";
import { afterEach, describe, expect, test, vi } from "vitest";
import { abrirBanco } from "../../banco/conexao.ts";
import { MENSAGEM_ERRO_INTERNO } from "./canal.ts";
import { atendentesDosPlanos } from "./canal-planos.ts";
import { RepositorioCategorias, ServicoCategorias } from "./categorias.ts";
import { RepositorioContas, ServicoContas } from "./contas.ts";
import { RepositorioLancamentos, ServicoLancamentos } from "./lancamentos.ts";
import {
  aporteSugerido,
  ErroDosPlanos,
  MENSAGEM_CONTA_EM_REAL,
  MENSAGEM_CONTA_NAO_ENCONTRADA,
  MENSAGEM_LANCAMENTO_EM_REAL,
  MENSAGEM_LANCAMENTO_JA_LIGADO,
  MENSAGEM_LANCAMENTO_NAO_ENCONTRADO,
  MENSAGEM_PLANO_NAO_ENCONTRADO,
  MENSAGEM_RETIRADA_MAIOR,
  MENSAGEM_VALOR_DO_LANCAMENTO,
  mesesInteiros,
  RepositorioPlanos,
  ServicoPlanos,
} from "./planos.ts";

const pastas: string[] = [];
const bancos: DatabaseSync[] = [];
afterEach(() => {
  for (const db of bancos.splice(0)) if (db.isOpen) db.close();
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("aporte sugerido", () => {
  test("R$ 6.000,00 faltando em 7 meses sugere R$ 857,15, arredondado para cima", () => {
    // 600.000 ÷ 7 = 85.714,28… centavos: para cima, 85.715.
    expect(mesesInteiros("2026-12-14", "2027-07-14")).toBe(7);
    expect(aporteSugerido(600_000, "2027-07-14", "2026-12-14")).toEqual({
      aporteCentavos: 85_715,
      prazoPassou: false,
    });
  });

  test("só contam os meses inteiros; o mês curto usa o último dia", () => {
    expect(mesesInteiros("2026-12-14", "2027-07-31")).toBe(7);
    expect(mesesInteiros("2026-12-14", "2027-07-13")).toBe(6);
    expect(mesesInteiros("2027-01-31", "2027-02-28")).toBe(1);
    expect(mesesInteiros("2028-01-31", "2028-02-28")).toBe(0);
    expect(mesesInteiros("2028-01-31", "2028-02-29")).toBe(1);
    expect(mesesInteiros("2026-12-14", "2026-12-14")).toBe(0);
  });

  test("prazo a menos de um mês, ou hoje: o que falta inteiro, sem dividir por zero", () => {
    expect(aporteSugerido(600_000, "2026-12-31", "2026-12-14")).toEqual({
      aporteCentavos: 600_000,
      prazoPassou: false,
    });
    expect(aporteSugerido(600_000, "2026-12-14", "2026-12-14")).toEqual({
      aporteCentavos: 600_000,
      prazoPassou: false,
    });
  });

  test("prazo vencido diz que passou e não sugere; sem prazo, nada a sugerir", () => {
    expect(aporteSugerido(600_000, "2026-12-13", "2026-12-14")).toEqual({
      aporteCentavos: null,
      prazoPassou: true,
    });
    expect(aporteSugerido(600_000, null, "2026-12-14")).toEqual({ aporteCentavos: null, prazoPassou: false });
    // O que já atingiu o alvo não precisa de mais nada.
    expect(aporteSugerido(0, "2027-07-14", "2026-12-14")).toEqual({ aporteCentavos: 0, prazoPassou: false });
  });
});

/** 14/12/2026, meio-dia em Brasília. */
function montar(agora = "2026-12-14T15:00:00.000Z") {
  const pasta = mkdtempSync(join(tmpdir(), "moductus-planos-"));
  pastas.push(pasta);
  const db = abrirBanco(pasta, { duravel: false });
  bancos.push(db);
  let ms = new Date(agora).getTime();
  const relogio = () => new Date(ms++);
  /** Leva o relógio a outro instante: o aporte e o prazo passado são de quem lê, na hora. */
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
  const servico = new ServicoPlanos(new RepositorioPlanos(db), { lerFuso: fuso }, avisos, { agora: relogio });
  const corrente = contas.criarConta({ nome: "Nubank", tipo: "corrente" });
  const poupanca = contas.criarConta({ nome: "Poupança", tipo: "poupanca" });
  eventos.length = 0;
  return { db, servico, contas, lancamentos, eventos, corrente, poupanca, irPara };
}

/** A resposta passa pelo schema de saída do contrato, como no canal. */
const confere = <M extends keyof typeof METODOS>(metodo: M, saida: unknown) => {
  const r = METODOS[metodo].saida.safeParse(saida);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
};

const contarMovimentos = (db: DatabaseSync) =>
  (db.prepare("SELECT count(*) AS n FROM plano_movimentos").get() as { n: number }).n;

describe("cadastro", () => {
  test("criar: ativo, nada guardado, o aporte pelo prazo; o aporte da hora fica gravado", () => {
    const { db, servico, eventos, poupanca } = montar();
    const plano = servico.criar({
      nome: "Viagem",
      valorAlvoCentavos: 600_000,
      prazo: "2027-07-14",
      contaId: poupanca.id,
    });
    confere("planos.criar", plano);
    expect(plano).toMatchObject({
      nome: "Viagem",
      estado: "ativo",
      contaId: poupanca.id,
      guardadoCentavos: 0,
      faltaCentavos: 600_000,
      aporteMensalSugeridoCentavos: 85_715,
      prazoPassou: false,
      origem: "usuario",
    });
    expect(
      db.prepare("SELECT aporte_mensal_sugerido_centavos AS a FROM planos WHERE id = ?").get(plano.id),
    ).toEqual({ a: 85_715 });
    expect(eventos).toEqual([{ partes: ["planos"], lancamentos: [], apagados: [] }]);
  });

  test("prazo vencido não divide por zero: sem aporte e diz que passou", () => {
    const { servico } = montar();
    const plano = servico.criar({ nome: "Notebook", valorAlvoCentavos: 500_000, prazo: "2026-11-30" });
    confere("planos.obter", servico.obter({ id: plano.id }));
    expect(plano).toMatchObject({
      aporteMensalSugeridoCentavos: null,
      prazoPassou: true,
      faltaCentavos: 500_000,
    });
  });

  test("sem prazo, sem aporte; conta que não existe é recusada", () => {
    const { servico } = montar();
    expect(servico.criar({ nome: "Reserva", valorAlvoCentavos: 900_000 })).toMatchObject({
      prazo: null,
      contaId: null,
      aporteMensalSugeridoCentavos: null,
      prazoPassou: false,
    });
    expect(() => servico.criar({ nome: "X", valorAlvoCentavos: 100, contaId: "nao-existe" })).toThrow(
      MENSAGEM_CONTA_NAO_ENCONTRADA,
    );
  });

  test("a conta do plano é em real, ao criar e ao definir", () => {
    const { servico, contas } = montar();
    const dolar = contas.criarConta({ nome: "Wise", tipo: "corrente", moeda: "USD" });
    expect(() => servico.criar({ nome: "X", valorAlvoCentavos: 100, contaId: dolar.id })).toThrow(
      MENSAGEM_CONTA_EM_REAL,
    );
    const plano = servico.criar({ nome: "X", valorAlvoCentavos: 100 });
    expect(() => servico.definir({ id: plano.id, contaId: dolar.id })).toThrow(MENSAGEM_CONTA_EM_REAL);
    expect(servico.obter({ id: plano.id }).contaId).toBeNull();
  });

  test("listar: ativos, pausados e concluídos, o prazo mais perto primeiro", () => {
    const { servico } = montar();
    const longe = servico.criar({ nome: "Longe", valorAlvoCentavos: 100_000, prazo: "2028-01-01" });
    const perto = servico.criar({ nome: "Perto", valorAlvoCentavos: 100_000, prazo: "2027-01-01" });
    const semPrazo = servico.criar({ nome: "Sem prazo", valorAlvoCentavos: 100_000 });
    const pausado = servico.criar({ nome: "Pausado", valorAlvoCentavos: 100_000, prazo: "2026-12-20" });
    servico.definir({ id: pausado.id, estado: "pausado" });
    const pronto = servico.criar({ nome: "Pronto", valorAlvoCentavos: 100 });
    servico.movimentar({ id: pronto.id, valorCentavos: 100 });
    const lista = servico.listar();
    confere("planos.listar", lista);
    expect(lista.map((p) => p.id)).toEqual([perto.id, longe.id, semPrazo.id, pausado.id, pronto.id]);
  });

  test("definir muda só o que veio; pausar e retomar; baixar o alvo até o guardado conclui", () => {
    const { servico } = montar();
    const plano = servico.criar({ nome: "Viagem", valorAlvoCentavos: 600_000, prazo: "2027-07-14" });
    servico.movimentar({ id: plano.id, valorCentavos: 200_000 });
    expect(servico.definir({ id: plano.id, estado: "pausado" })).toMatchObject({
      nome: "Viagem",
      estado: "pausado",
      prazo: "2027-07-14",
    });
    const retomado = servico.definir({ id: plano.id, estado: "ativo", prazo: null });
    expect(retomado).toMatchObject({ estado: "ativo", prazo: null, aporteMensalSugeridoCentavos: null });
    const baixado = servico.definir({ id: plano.id, valorAlvoCentavos: 150_000 });
    confere("planos.definir", baixado);
    expect(baixado).toMatchObject({ estado: "concluido", guardadoCentavos: 200_000, faltaCentavos: 0 });
    // Subir o alvo não reabre sozinho: retomar é dizer.
    expect(servico.definir({ id: plano.id, valorAlvoCentavos: 300_000 })).toMatchObject({
      estado: "concluido",
      faltaCentavos: 100_000,
    });
    expect(() => servico.definir({ id: plano.id, contaId: "nao-existe" })).toThrow(
      MENSAGEM_CONTA_NAO_ENCONTRADA,
    );
  });

  test("apagar manda à lixeira: some da lista e de obter; os movimentos ficam até ela esvaziar", () => {
    const { db, servico, eventos } = montar();
    const plano = servico.criar({ nome: "Viagem", valorAlvoCentavos: 600_000 });
    servico.movimentar({ id: plano.id, valorCentavos: 10_000 });
    eventos.length = 0;
    expect(servico.apagar({ id: plano.id })).toEqual({ ids: [plano.id] });
    expect(eventos).toEqual([{ partes: ["planos"], lancamentos: [], apagados: [] }]);
    expect(servico.listar()).toEqual([]);
    expect(() => servico.obter({ id: plano.id })).toThrow(MENSAGEM_PLANO_NAO_ENCONTRADO);
    expect(() => servico.movimentar({ id: plano.id, valorCentavos: 100 })).toThrow(
      MENSAGEM_PLANO_NAO_ENCONTRADO,
    );
    expect(contarMovimentos(db)).toBe(1);
  });
});

describe("guardar e retirar", () => {
  test("guardar soma, retirar tira; o aporte sai do que falta; sem dia, hoje", () => {
    const { servico, eventos } = montar();
    const plano = servico.criar({ nome: "Viagem", valorAlvoCentavos: 600_000, prazo: "2027-07-14" });
    eventos.length = 0;
    const guardou = servico.movimentar({ id: plano.id, valorCentavos: 100_000 });
    confere("planos.movimentar", guardou);
    expect(guardou.concluiuAgora).toBe(false);
    expect(guardou.movimento).toMatchObject({
      planoId: plano.id,
      data: "2026-12-14",
      valorCentavos: 100_000,
    });
    // 500.000 ÷ 7 = 71.428,57…: para cima, 71.429.
    expect(guardou.plano).toMatchObject({
      guardadoCentavos: 100_000,
      faltaCentavos: 500_000,
      aporteMensalSugeridoCentavos: 71_429,
    });
    const retirou = servico.movimentar({ id: plano.id, valorCentavos: -30_000, data: "2026-12-10" });
    expect(retirou.plano).toMatchObject({ guardadoCentavos: 70_000, faltaCentavos: 530_000 });
    expect(eventos).toEqual([
      { partes: ["planos"], lancamentos: [], apagados: [] },
      { partes: ["planos"], lancamentos: [], apagados: [] },
    ]);
    const movimentos = servico.movimentos({ id: plano.id });
    confere("planos.movimentos", movimentos);
    expect(movimentos.map((m) => [m.data, m.valorCentavos])).toEqual([
      ["2026-12-14", 100_000],
      ["2026-12-10", -30_000],
    ]);
  });

  test("a retirada não passa do guardado, e nada é gravado", () => {
    const { db, servico } = montar();
    const plano = servico.criar({ nome: "Viagem", valorAlvoCentavos: 600_000 });
    servico.movimentar({ id: plano.id, valorCentavos: 10_000 });
    expect(() => servico.movimentar({ id: plano.id, valorCentavos: -10_001 })).toThrow(
      MENSAGEM_RETIRADA_MAIOR,
    );
    expect(contarMovimentos(db)).toBe(1);
    expect(servico.movimentar({ id: plano.id, valorCentavos: -10_000 }).plano.guardadoCentavos).toBe(0);
  });

  test("atingir o alvo conclui uma vez; guardar ou retirar depois não conclui de novo nem reabre", () => {
    const { servico } = montar();
    const plano = servico.criar({ nome: "Viagem", valorAlvoCentavos: 600_000, prazo: "2027-07-14" });
    expect(servico.movimentar({ id: plano.id, valorCentavos: 599_999 }).concluiuAgora).toBe(false);
    const atingiu = servico.movimentar({ id: plano.id, valorCentavos: 1 });
    expect(atingiu.concluiuAgora).toBe(true);
    expect(atingiu.plano).toMatchObject({
      estado: "concluido",
      faltaCentavos: 0,
      aporteMensalSugeridoCentavos: null,
      prazoPassou: false,
    });
    const deNovo = servico.movimentar({ id: plano.id, valorCentavos: 5_000 });
    expect(deNovo.concluiuAgora).toBe(false);
    expect(deNovo.plano).toMatchObject({ estado: "concluido", guardadoCentavos: 605_000, faltaCentavos: 0 });
    const usou = servico.movimentar({ id: plano.id, valorCentavos: -605_000 });
    expect(usou.concluiuAgora).toBe(false);
    expect(usou.plano).toMatchObject({ estado: "concluido", guardadoCentavos: 0 });
    expect(servico.movimentar({ id: plano.id, valorCentavos: 600_000 }).concluiuAgora).toBe(false);
  });

  test("o pausado que atinge o alvo também conclui; retomado à mão, conclui de novo no próximo", () => {
    const { servico } = montar();
    const plano = servico.criar({ nome: "Viagem", valorAlvoCentavos: 100_000 });
    servico.definir({ id: plano.id, estado: "pausado" });
    const atingiu = servico.movimentar({ id: plano.id, valorCentavos: 100_000 });
    expect(atingiu).toMatchObject({ concluiuAgora: true, plano: { estado: "concluido" } });
    // Retomado à mão com o alvo já atingido, editar outra coisa não o conclui de novo.
    servico.definir({ id: plano.id, estado: "ativo" });
    expect(servico.definir({ id: plano.id, nome: "Viagem longa" }).estado).toBe("ativo");
    servico.definir({ id: plano.id, valorAlvoCentavos: 200_000 });
    expect(servico.movimentar({ id: plano.id, valorCentavos: 100_000 }).concluiuAgora).toBe(true);
  });

  test("retomado com o alvo atingido, reenviar o mesmo alvo ou subir abaixo do guardado não conclui", () => {
    const { servico } = montar();
    const plano = servico.criar({ nome: "Viagem", valorAlvoCentavos: 100_000 });
    servico.movimentar({ id: plano.id, valorCentavos: 150_000 });
    servico.definir({ id: plano.id, estado: "ativo" });
    expect(servico.definir({ id: plano.id, valorAlvoCentavos: 100_000 }).estado).toBe("ativo");
    expect(servico.definir({ id: plano.id, valorAlvoCentavos: 120_000 }).estado).toBe("ativo");
    // Cruzar de novo (subir acima do guardado e baixar até ele) conclui.
    expect(servico.definir({ id: plano.id, valorAlvoCentavos: 200_000 }).estado).toBe("ativo");
    expect(servico.definir({ id: plano.id, valorAlvoCentavos: 150_000 }).estado).toBe("concluido");
  });
});

describe("movimento ligado a lançamento", () => {
  test("o dia é o do lançamento; vale a saída da corrente ou a entrada na poupança, pelo valor sem sinal", () => {
    const { db, servico, lancamentos, corrente, poupanca } = montar();
    const plano = servico.criar({ nome: "Viagem", valorAlvoCentavos: 600_000, contaId: poupanca.id });
    const [saida] = lancamentos.lancar({
      contaId: corrente.id,
      data: "2026-12-05",
      descricao: "PIX reserva",
      valorCentavos: -50_000,
    });
    const [entrada] = lancamentos.lancar({
      contaId: poupanca.id,
      data: "2026-12-06",
      descricao: "Depósito",
      valorCentavos: 20_000,
    });
    const antes = (db.prepare("SELECT count(*) AS n FROM lancamentos").get() as { n: number }).n;
    const pela = servico.movimentar({
      id: plano.id,
      valorCentavos: 50_000,
      data: "2026-12-14",
      lancamentoId: saida?.id,
    });
    expect(pela.movimento).toMatchObject({
      data: "2026-12-05",
      lancamentoId: saida?.id,
      valorCentavos: 50_000,
    });
    servico.movimentar({ id: plano.id, valorCentavos: 20_000, lancamentoId: entrada?.id });
    expect(servico.obter({ id: plano.id }).guardadoCentavos).toBe(70_000);
    // Ligar não cria nem muda lançamento.
    expect((db.prepare("SELECT count(*) AS n FROM lancamentos").get() as { n: number }).n).toBe(antes);
  });

  test("o lançamento ligado existe, é em real, tem o mesmo valor e não move outro plano", () => {
    const { servico, contas, lancamentos, corrente } = montar();
    const plano = servico.criar({ nome: "Viagem", valorAlvoCentavos: 600_000 });
    const outro = servico.criar({ nome: "Outro", valorAlvoCentavos: 600_000 });
    const dolar = contas.criarConta({ nome: "Wise", tipo: "corrente", moeda: "USD" });
    const [pix] = lancamentos.lancar({
      contaId: corrente.id,
      data: "2026-12-05",
      descricao: "PIX",
      valorCentavos: -50_000,
    });
    const [emDolar] = lancamentos.lancar({
      contaId: dolar.id,
      data: "2026-12-05",
      descricao: "Wire",
      valorCentavos: -50_000,
    });
    expect(() =>
      servico.movimentar({ id: plano.id, valorCentavos: 50_000, lancamentoId: "nao-existe" }),
    ).toThrow(MENSAGEM_LANCAMENTO_NAO_ENCONTRADO);
    expect(() =>
      servico.movimentar({ id: plano.id, valorCentavos: 50_000, lancamentoId: emDolar?.id }),
    ).toThrow(MENSAGEM_LANCAMENTO_EM_REAL);
    expect(() => servico.movimentar({ id: plano.id, valorCentavos: 40_000, lancamentoId: pix?.id })).toThrow(
      MENSAGEM_VALOR_DO_LANCAMENTO,
    );
    servico.movimentar({ id: plano.id, valorCentavos: 50_000, lancamentoId: pix?.id });
    for (const id of [plano.id, outro.id]) {
      expect(() => servico.movimentar({ id, valorCentavos: -50_000, lancamentoId: pix?.id })).toThrow(
        MENSAGEM_LANCAMENTO_JA_LIGADO,
      );
    }
  });

  test("o lançamento ligado a um plano que foi à lixeira não move outro", () => {
    const { servico, lancamentos, corrente } = montar();
    const primeiro = servico.criar({ nome: "Primeiro", valorAlvoCentavos: 600_000 });
    const outro = servico.criar({ nome: "Outro", valorAlvoCentavos: 600_000 });
    const [pix] = lancamentos.lancar({
      contaId: corrente.id,
      data: "2026-12-05",
      descricao: "PIX",
      valorCentavos: -50_000,
    });
    servico.movimentar({ id: primeiro.id, valorCentavos: 50_000, lancamentoId: pix?.id });
    servico.apagar({ id: primeiro.id });
    expect(() => servico.movimentar({ id: outro.id, valorCentavos: 50_000, lancamentoId: pix?.id })).toThrow(
      MENSAGEM_LANCAMENTO_JA_LIGADO,
    );
  });
});

describe("aporte na leitura", () => {
  test("o relógio anda: o aporte segue os meses que faltam e, depois do prazo, diz que passou", () => {
    const { servico, irPara } = montar();
    const plano = servico.criar({ nome: "Viagem", valorAlvoCentavos: 600_000, prazo: "2027-07-14" });
    expect(servico.obter({ id: plano.id }).aporteMensalSugeridoCentavos).toBe(85_715);
    // Em 14/02/2027 faltam 5 meses: 600.000 ÷ 5 = 120.000.
    irPara("2027-02-14T15:00:00.000Z");
    expect(servico.obter({ id: plano.id })).toMatchObject({
      aporteMensalSugeridoCentavos: 120_000,
      prazoPassou: false,
    });
    irPara("2027-07-15T15:00:00.000Z");
    expect(servico.obter({ id: plano.id })).toMatchObject({
      aporteMensalSugeridoCentavos: null,
      prazoPassou: true,
    });
    expect(servico.listar()[0]).toMatchObject({ aporteMensalSugeridoCentavos: null, prazoPassou: true });
  });

  test("concluído não cobra: sem aporte e sem prazo passado, mesmo depois de retirar e do prazo", () => {
    const { servico, irPara } = montar();
    const plano = servico.criar({ nome: "Viagem", valorAlvoCentavos: 100_000, prazo: "2027-01-14" });
    servico.movimentar({ id: plano.id, valorCentavos: 100_000 });
    servico.movimentar({ id: plano.id, valorCentavos: -40_000 });
    irPara("2027-03-01T15:00:00.000Z");
    const lido = servico.obter({ id: plano.id });
    confere("planos.obter", lido);
    expect(lido).toMatchObject({
      estado: "concluido",
      faltaCentavos: 40_000,
      aporteMensalSugeridoCentavos: null,
      prazoPassou: false,
    });
  });
});

describe("canal", () => {
  test("erro da regra passa como veio; erro de dentro vira o texto genérico", () => {
    const { servico } = montar();
    const atendentes = atendentesDosPlanos(servico);
    expect(() => atendentes["planos.obter"]({ id: "nao-existe" })).toThrow(ErroDosPlanos);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(servico, "listar").mockImplementation(() => {
      throw new Error("SQLITE_BUSY");
    });
    expect(() => atendentes["planos.listar"](undefined)).toThrow(MENSAGEM_ERRO_INTERNO);
  });
});
