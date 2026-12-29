import type { CamposCaptura, PreviaCaptura } from "@moductus/contrato";
import { describe, expect, it } from "vitest";
import {
  alternativasPara,
  aplicarEdicoes,
  camposDoTipo,
  ERRO_DIA,
  ERRO_HORA,
  ERRO_TITULO,
  ERRO_VALOR,
  AVISO_CONTA_COM_PRIVACIDADE,
  AVISO_CONTA_COM_TAB,
  AVISO_VALOR_COM_PRIVACIDADE,
  AVISO_VALOR_COM_TAB,
  avisoDoGastoNaJanela,
  exemploDoCampo,
  formatarCampo,
  formatarDia,
  formatarMinutos,
  formatarRepeticao,
  hojeNoFuso,
  lerAntecedencia,
  lerDia,
  lerDuracao,
  lerHora,
  lerValorDoGasto,
  mesPorExtenso,
  quemEntendeu,
  valorImplicito,
  type Contexto,
} from "./previa.ts";

// 18/10/2026 é um domingo.
const HOJE = "2026-10-18";
const CONTEXTO: Contexto = {
  hoje: HOJE,
  listas: [{ id: "01LISTA", nome: "Casa" }],
  contas: [{ id: "01NUBANK", nome: "Nubank", moeda: "BRL" }],
  categorias: [{ id: "mercado", nome: "Mercado" }],
};

const VAZIOS: CamposCaptura = {
  titulo: "ligar pro banco",
  dia: null,
  hora: null,
  duracaoMin: null,
  recorrencia: null,
  lembreteMinutosAntes: null,
  listaId: null,
  valorCentavos: null,
  contaId: null,
  categoriaId: null,
};

const previa = (p: Partial<PreviaCaptura>): PreviaCaptura => ({
  texto: "ligar pro banco",
  tipo: "tarefa",
  campos: VAZIOS,
  trechos: [],
  alternativas: ["lembrete", "evento", "nota"],
  aviso: null,
  entendidoPor: "codigo",
  gasto: null,
  ...p,
});

describe("o texto dos campos", () => {
  it("dia como no PainelTarefas: Hoje, Amanhã, dia da semana curto, ano só quando é outro", () => {
    expect(formatarDia(HOJE, HOJE)).toBe("Hoje");
    expect(formatarDia("2026-10-19", HOJE)).toBe("Amanhã");
    expect(formatarDia("2026-10-23", HOJE)).toBe("sex, 23 out");
    expect(formatarDia("2027-01-05", HOJE)).toBe("ter, 5 jan 2027");
  });

  it("minutos e antecedência", () => {
    expect(formatarMinutos(15)).toBe("15 min");
    expect(formatarMinutos(60)).toBe("1 h");
    expect(formatarMinutos(90)).toBe("1 h 30");
    expect(formatarMinutos(2880)).toBe("2 dias");
    const campos = { ...VAZIOS, lembreteMinutosAntes: 15 };
    expect(formatarCampo("lembreteMinutosAntes", campos, CONTEXTO)).toBe("15 min antes");
    expect(formatarCampo("lembreteMinutosAntes", { ...campos, lembreteMinutosAntes: 0 }, CONTEXTO)).toBe(
      "na hora",
    );
  });

  it("lista pelo nome, Entrada sem lista; valor do gasto em reais", () => {
    expect(formatarCampo("listaId", VAZIOS, CONTEXTO)).toBe("Entrada");
    expect(formatarCampo("listaId", { ...VAZIOS, listaId: "01LISTA" }, CONTEXTO)).toBe("Casa");
    expect(formatarCampo("valorCentavos", { ...VAZIOS, valorCentavos: 4500 }, CONTEXTO)).toMatch(
      /^R\$\s45,00$/,
    );
  });

  it("repetição em poucas palavras; o que foge vira 'repete'", () => {
    expect(formatarRepeticao("FREQ=DAILY")).toBe("todo dia");
    expect(formatarRepeticao("FREQ=WEEKLY;BYDAY=MO,WE")).toBe("toda seg, qua");
    expect(formatarRepeticao("FREQ=WEEKLY;INTERVAL=2")).toBe("a cada 2 semanas");
    expect(formatarRepeticao("FREQ=MONTHLY;BYMONTHDAY=5")).toBe("todo dia 5");
    expect(formatarRepeticao("FREQ=YEARLY")).toBe("todo ano");
    expect(formatarRepeticao("FREQ=HOURLY")).toBe("repete");
  });

  it("hoje no fuso da configuração, não no do Windows", () => {
    const quase = new Date("2026-10-19T01:30:00Z");
    expect(hojeNoFuso(quase, "America/Sao_Paulo")).toBe("2026-10-18");
    expect(hojeNoFuso(quase, "Asia/Tokyo")).toBe("2026-10-19");
  });
});

describe("os campos de cada tipo", () => {
  it("o lembrete mostra dia e hora mesmo vazios, para o Tab preencher", () => {
    expect(camposDoTipo("lembrete", VAZIOS).map((c) => c.campo)).toEqual(["titulo", "dia", "hora"]);
  });

  it("a tarefa mostra lista sempre e o resto só quando a frase disse", () => {
    expect(camposDoTipo("tarefa", VAZIOS).map((c) => c.campo)).toEqual(["titulo", "dia", "hora", "listaId"]);
    const comMais = { ...VAZIOS, recorrencia: "FREQ=DAILY", lembreteMinutosAntes: 15 };
    expect(camposDoTipo("tarefa", comMais).map((c) => c.campo)).toEqual([
      "titulo",
      "dia",
      "hora",
      "listaId",
      "lembreteMinutosAntes",
      "recorrencia",
    ]);
  });

  it("repetição só aparece; memória não se edita", () => {
    const comRegra = camposDoTipo("tarefa", { ...VAZIOS, recorrencia: "FREQ=DAILY" });
    expect(comRegra.find((c) => c.campo === "recorrencia")?.editavel).toBe(false);
    expect(comRegra.find((c) => c.campo === "hora")?.editavel).toBe(true);
    expect(camposDoTipo("memoria", VAZIOS).every((c) => !c.editavel)).toBe(true);
    expect(camposDoTipo("nota", VAZIOS).map((c) => c.campo)).toEqual(["titulo"]);
  });

  it("o gasto mostra valor, categoria, conta e data, e a descrição embaixo, tudo editável", () => {
    const gasto = camposDoTipo("gasto", VAZIOS);
    expect(gasto.map((c) => [c.campo, c.rotulo])).toEqual([
      ["valorCentavos", "Valor"],
      ["categoriaId", "Categoria"],
      ["contaId", "Conta"],
      ["dia", "Data"],
      ["titulo", "Descrição"],
    ]);
    expect(gasto.every((c) => c.editavel)).toBe(true);
    const campos = { ...VAZIOS, valorCentavos: 4500, contaId: "01NUBANK", categoriaId: "mercado" };
    expect(formatarCampo("contaId", campos, CONTEXTO)).toBe("Nubank");
    expect(formatarCampo("categoriaId", campos, CONTEXTO)).toBe("Mercado");
    expect(formatarCampo("categoriaId", VAZIOS, CONTEXTO)).toBe("Sem categoria");
    expect(formatarCampo("contaId", VAZIOS, CONTEXTO)).toBe("");
    // A data do gasto que a frase não disse é hoje.
    expect(exemploDoCampo("dia", "gasto")).toBe("Hoje");
    expect(exemploDoCampo("dia", "tarefa")).toBe("sem dia");
    // E aparece como valor; a tarefa sem dia continua vazia, com o exemplo.
    expect(valorImplicito("dia", "gasto", CONTEXTO)).toBe("Hoje");
    expect(valorImplicito("dia", "tarefa", CONTEXTO)).toBe("");
    expect(valorImplicito("hora", "gasto", CONTEXTO)).toBe("");
    expect(mesPorExtenso("2026-10")).toBe("Outubro");
  });

  it("o aviso do gasto ganha o Tab aqui e segue os campos como estão", () => {
    const pedeConta = "Qual conta? Diga na frase (no débito, no Nubank).";
    const semConta = previa({
      tipo: "gasto",
      campos: { ...VAZIOS, valorCentavos: 4500 },
      aviso: pedeConta,
    });
    const aviso = (
      p: PreviaCaptura,
      campos: Partial<CamposCaptura>,
      mascarado = false,
      contexto = CONTEXTO,
    ) => avisoDoGastoNaJanela(p, { ...p.campos, ...campos }, contexto, mascarado);
    expect(aviso(semConta, {})).toBe(`${pedeConta} Ou escolha com Tab.`);
    // Escolhida a conta, o aviso sai; sem conta cadastrada, não há o que escolher.
    expect(aviso(semConta, { contaId: "01NUBANK" })).toBeNull();
    const cadastre = "Para lançar o gasto, cadastre uma conta em Finanças.";
    expect(aviso({ ...semConta, aviso: cadastre }, {}, false, { ...CONTEXTO, contas: [] })).toBe(cadastre);
    // A conta tirada no campo pede de novo; o valor que faltar diz como preencher.
    const pronta = previa({
      tipo: "gasto",
      campos: { ...VAZIOS, valorCentavos: 4500, contaId: "01NUBANK" },
    });
    expect(aviso(pronta, { contaId: null })).toBe(AVISO_CONTA_COM_TAB);
    expect(aviso(pronta, { valorCentavos: null })).toBe(AVISO_VALOR_COM_TAB);
    expect(aviso(pronta, { valorCentavos: null }, true)).toBe(AVISO_VALOR_COM_PRIVACIDADE);
    // Com o modo privacidade a conta não se escolhe com Tab: o aviso manda dizê-la na frase.
    expect(aviso(semConta, {}, true)).toBe(pedeConta);
    expect(aviso(pronta, { contaId: null }, true)).toBe(AVISO_CONTA_COM_PRIVACIDADE);
    // O da moeda vale enquanto a conta for a da prévia.
    const moeda = { ...pronta, aviso: "O valor está em reais, e Conta em dólar é em USD: confira a conta." };
    expect(aviso(moeda, {})).toBe(moeda.aviso);
    expect(aviso(moeda, { contaId: "01OUTRA" })).toBeNull();
  });
});

describe("ler o que a pessoa digitou", () => {
  it("dia: hoje, amanhã, dd/mm, dd/mm/aaaa e o próprio texto da tela", () => {
    expect(lerDia("", HOJE)).toEqual({ ok: true, valor: null });
    expect(lerDia("hoje", HOJE)).toEqual({ ok: true, valor: HOJE });
    expect(lerDia("Amanhã", HOJE)).toEqual({ ok: true, valor: "2026-10-19" });
    expect(lerDia("23/10", HOJE)).toEqual({ ok: true, valor: "2026-10-23" });
    expect(lerDia("1/2/2027", HOJE)).toEqual({ ok: true, valor: "2027-02-01" });
    expect(lerDia("sex, 23 out", HOJE)).toEqual({ ok: true, valor: "2026-10-23" });
    expect(lerDia("5 jan 2027", HOJE)).toEqual({ ok: true, valor: "2027-01-05" });
  });

  it("dia sem ano que já passou é o do ano que vem", () => {
    expect(lerDia("05/01", HOJE)).toEqual({ ok: true, valor: "2027-01-05" });
    expect(lerDia("18/10", HOJE)).toEqual({ ok: true, valor: HOJE });
  });

  it("dia que não existe ou não se lê volta erro", () => {
    expect(lerDia("31/02", HOJE)).toEqual({ ok: false, erro: ERRO_DIA });
    expect(lerDia("29/02/2027", HOJE)).toEqual({ ok: false, erro: ERRO_DIA });
    expect(lerDia("semana que vem", HOJE)).toEqual({ ok: false, erro: ERRO_DIA });
    expect(lerDia("3 xyz", HOJE)).toEqual({ ok: false, erro: ERRO_DIA });
  });

  it("hora: 15, 15h, 15:00, 15h30, 9:05; fora do relógio é erro", () => {
    expect(lerHora("15")).toEqual({ ok: true, valor: "15:00" });
    expect(lerHora("15h")).toEqual({ ok: true, valor: "15:00" });
    expect(lerHora("15h30")).toEqual({ ok: true, valor: "15:30" });
    expect(lerHora("9:05")).toEqual({ ok: true, valor: "09:05" });
    expect(lerHora("")).toEqual({ ok: true, valor: null });
    expect(lerHora("24:00")).toEqual({ ok: false, erro: ERRO_HORA });
    expect(lerHora("15:60")).toEqual({ ok: false, erro: ERRO_HORA });
    expect(lerHora("tarde")).toEqual({ ok: false, erro: ERRO_HORA });
  });

  it("duração e antecedência em minutos, horas ou dias", () => {
    expect(lerDuracao("30")).toEqual({ ok: true, valor: 30 });
    expect(lerDuracao("1 h 30")).toEqual({ ok: true, valor: 90 });
    expect(lerDuracao("2h")).toEqual({ ok: true, valor: 120 });
    expect(lerDuracao("0").ok).toBe(false);
    expect(lerDuracao("2 dias").ok).toBe(false);
    expect(lerAntecedencia("15 min antes")).toEqual({ ok: true, valor: 15 });
    expect(lerAntecedencia("na hora")).toEqual({ ok: true, valor: 0 });
    expect(lerAntecedencia("1 dia")).toEqual({ ok: true, valor: 1440 });
    expect(lerAntecedencia("29 dias").ok).toBe(false);
  });

  it("a correção vai por cima da prévia; o campo com erro fica como veio e diz por quê", () => {
    const campos = { ...VAZIOS, dia: "2026-10-19", hora: "15:00" };
    const { campos: final, erros } = aplicarEdicoes(
      campos,
      { hora: "16h", dia: "31/02", titulo: "  ligar pro banco hoje  ", listaId: "01LISTA" },
      CONTEXTO,
    );
    expect(final).toEqual({ ...campos, hora: "16:00", titulo: "ligar pro banco hoje", listaId: "01LISTA" });
    expect(erros).toEqual({ dia: ERRO_DIA });
    expect(aplicarEdicoes(campos, { titulo: "   " }, CONTEXTO).erros).toEqual({ titulo: ERRO_TITULO });
    expect(aplicarEdicoes(campos, { listaId: "" }, CONTEXTO).campos.listaId).toBeNull();
  });

  it("no gasto: valor em reais, conta, categoria e a data sem ano para trás", () => {
    const campos = { ...VAZIOS, valorCentavos: 4500, contaId: "01NUBANK", categoriaId: "mercado" };
    const corrigido = aplicarEdicoes(
      campos,
      { valorCentavos: "R$ 52,90", contaId: "", categoriaId: "", dia: "20/12" },
      CONTEXTO,
      "gasto",
    );
    expect(corrigido).toEqual({
      campos: { ...campos, valorCentavos: 5290, contaId: null, categoriaId: null, dia: "2025-12-20" },
      erros: {},
    });
    expect(lerValorDoGasto("45")).toEqual({ ok: true, valor: 4500 });
    expect(lerValorDoGasto("0")).toEqual({ ok: false, erro: ERRO_VALOR });
    expect(lerValorDoGasto("muito")).toEqual({ ok: false, erro: ERRO_VALOR });
    expect(aplicarEdicoes(campos, { valorCentavos: "" }, CONTEXTO, "gasto").erros).toEqual({
      valorCentavos: ERRO_VALOR,
    });
    expect(lerDia("ontem", HOJE, true)).toEqual({ ok: true, valor: "2026-10-17" });
    expect(lerDia("05/10", HOJE, true)).toEqual({ ok: true, valor: "2026-10-05" });
  });
});

describe("quem entendeu e o Na verdade é", () => {
  it("a área que recebe, a Alba quando foi o modelo, e 'Vai como' depois da troca", () => {
    expect(quemEntendeu(previa({ tipo: "gasto" }), "gasto")).toBe("Finanças entendeu como");
    expect(quemEntendeu(previa({}), "tarefa")).toBe("Tarefas entendeu como");
    expect(quemEntendeu(previa({ tipo: "evento" }), "evento")).toBe("Agenda entendeu como");
    expect(quemEntendeu(previa({ entendidoPor: "modelo" }), "tarefa")).toBe("Alba entendeu como");
    expect(quemEntendeu(previa({}), "nota")).toBe("Vai como");
  });

  it("trocar devolve o tipo entendido ao lugar do escolhido, sem inventar o que o serviço tirou", () => {
    expect(alternativasPara(previa({}), "tarefa")).toEqual(["lembrete", "evento", "nota"]);
    expect(alternativasPara(previa({}), "evento")).toEqual(["tarefa", "lembrete", "nota"]);
    // Escolhida a tarefa no lugar do gasto, o gasto volta ao "Na verdade é".
    expect(alternativasPara(previa({ tipo: "gasto", alternativas: ["tarefa", "nota"] }), "tarefa")).toEqual([
      "gasto",
      "nota",
    ]);
    // A memória ainda não se lança: escolhida a nota, sobra a tarefa.
    expect(alternativasPara(previa({ tipo: "memoria", alternativas: ["nota", "tarefa"] }), "nota")).toEqual([
      "tarefa",
    ]);
    // O lembrete que viraria tarefa ficou fora das alternativas e continua fora.
    expect(alternativasPara(previa({ alternativas: ["evento", "nota"] }), "nota")).toEqual([
      "tarefa",
      "evento",
    ]);
  });
});
