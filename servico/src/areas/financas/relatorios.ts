import {
  DIAS_VENCENDO,
  MOEDA_PADRAO,
  type Fatura,
  type FaturaDaVez,
  type GastoCom,
  type LinhaRelatorio,
  type PedidoGastoCom,
  type PedidoMes,
  type PedidoVencimentos,
  type RelatorioMes,
  type ResumoMes,
  type SobraPrevista,
  type Vencimento,
  type Vencimentos,
} from "@moductus/contrato";
import { diaNoFuso, somarDias } from "../dia/tempo.ts";
import type { ServicoCategorias } from "./categorias.ts";
import type { ServicoContas } from "./contas.ts";
import { proximaParcela, type ServicoDividas } from "./dividas.ts";
import { periodoDoMes, type ServicoLancamentos } from "./lancamentos.ts";
import { totalDoOrcamento, type ServicoOrcamento } from "./orcamento.ts";
import type { ServicoRecorrencias } from "./recorrencias.ts";

/**
 * Resumo e relatórios da Tula (AGENTS.md §2 "Relatórios", ADR-0046): o resumo do mês com o saldo das
 * contas, a fatura da vez, o total do orçamento e a sobra prevista; o mês por categoria contra os
 * três anteriores, "quanto gastei com X" (categoria com as filhas ou texto, num período) e o que
 * vence em até 3 dias (faturas, parcelas de dívida e recorrentes), que é também a contagem
 * `financasVencendo` da barra lateral e do dock. Só lê: os números saem das mesmas funções dos
 * lançamentos, do orçamento e das contas, para a tela, a ferramenta e o aviso dizerem o mesmo.
 */

export class ErroDosRelatorios extends Error {}

export const MENSAGEM_CATEGORIA_NAO_ENCONTRADA = "categoria não encontrada";
export const MENSAGEM_CONTA_NAO_ENCONTRADA = "conta não encontrada";
export const MENSAGEM_CONTA_EM_OUTRA_MOEDA = (moeda: string) =>
  `o quanto gastei é em real; essa conta é em ${moeda}`;

/** Quantos meses antes o relatório compara. */
export const MESES_ANTERIORES = 3;

const doisDigitos = (n: number) => String(n).padStart(2, "0");
const indiceDoMes = (mes: string) => Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1;
const mesDoIndice = (indice: number) => `${Math.floor(indice / 12)}-${doisDigitos((indice % 12) + 1)}`;

export interface DepsRelatorios {
  /** O resumo do mês e o gasto filtrado por mês (F4-09). */
  lancamentos: Pick<ServicoLancamentos, "resumo" | "gastoPorMes">;
  categorias: Pick<ServicoCategorias, "categorias">;
  /** Os cartões e as faturas deles (F4-08). */
  contas: Pick<ServicoContas, "contas" | "faturas">;
  /** As dívidas em aberto com a próxima parcela (F4-13). */
  dividas: Pick<ServicoDividas, "listar">;
  /** As datas das recorrentes de saída no período e as previstas no resto do mês (F4-12). */
  recorrencias: Pick<ServicoRecorrencias, "vencendo" | "previstas" | "vencidas">;
  /** O orçamento do mês, para o total e a situação dele (F4-11). */
  orcamento: Pick<ServicoOrcamento, "orcamento">;
  /** O fuso de `config`, lido a cada pergunta: "hoje" muda quando o fuso muda. */
  lerFuso: () => string;
}

export interface OpcoesRelatorios {
  agora?: () => Date;
}

export class ServicoRelatorios {
  private readonly agora: () => Date;

  constructor(
    private readonly deps: DepsRelatorios,
    opcoes: OpcoesRelatorios = {},
  ) {
    this.agora = opcoes.agora ?? (() => new Date());
  }

  /**
   * O resumo do mês (sem mês, o de hoje no fuso): os totais e o gasto por categoria dos lançamentos
   * e, para a visão do mês, o saldo de hoje de cada conta ativa (ADR-0046) com a soma das em real
   * fora os cartões, a fatura da vez de cada cartão ativo que cobra alguma coisa (da que vence
   * primeiro) com a soma das em real, o total do orçamento com a situação e a sobra prevista.
   */
  resumo(pedido: PedidoMes = {}): ResumoMes {
    const hoje = this.hoje();
    const mes = pedido.mes ?? hoje.slice(0, 7);
    const base = this.deps.lancamentos.resumo({ mes });
    const ativas = this.deps.contas.contas();
    const noSaldo = ativas.filter((c) => c.tipo !== "cartao" && c.moeda === MOEDA_PADRAO);
    const cartoes = ativas.filter((c) => c.tipo === "cartao");
    const faturas: FaturaDaVez[] = [];
    for (const cartao of cartoes) {
      const fatura = faturaDaVez(this.deps.contas.faturas({ contaId: cartao.id }));
      if (fatura === null || fatura.totalCentavos >= 0) continue;
      faturas.push({
        contaId: cartao.id,
        moeda: cartao.moeda,
        fatura,
        quantiaCentavos: -fatura.totalCentavos,
      });
    }
    faturas.sort(
      (a, b) => a.fatura.venceEm.localeCompare(b.fatura.venceEm) || a.contaId.localeCompare(b.contaId),
    );
    return {
      ...base,
      contas: ativas.map((c) => ({ contaId: c.id, moeda: c.moeda, saldoCentavos: c.saldoCentavos })),
      saldoCentavos: noSaldo.reduce((total, c) => total + c.saldoCentavos, 0),
      contasNoSaldo: noSaldo.length,
      cartoes: cartoes.length,
      faturas,
      faturaCentavos: faturas
        .filter((f) => f.moeda === MOEDA_PADRAO)
        .reduce((total, f) => total + f.quantiaCentavos, 0),
      orcamento: totalDoOrcamento(this.deps.orcamento.orcamento({ mes }), hoje),
      sobraPrevista: this.sobraPrevista(mes, hoje, base.totais.sobraCentavos),
    };
  }

  /**
   * O relatório do mês (sem mês, o de hoje no fuso): os totais e o gasto por categoria do resumo,
   * contra os três meses anteriores, do mais recente ao mais antigo. Uma linha por categoria com
   * gasto em algum dos quatro meses (a mãe somando as filhas, como no resumo), da maior no mês para
   * a menor; a que só gastou antes vem depois, pelo que gastou nos anteriores.
   */
  relatorio(pedido: PedidoMes = {}): RelatorioMes {
    const mes = pedido.mes ?? this.hoje().slice(0, 7);
    const anteriores = Array.from({ length: MESES_ANTERIORES }, (_, i) =>
      mesDoIndice(indiceDoMes(mes) - i - 1),
    );
    const atual = this.deps.lancamentos.resumo({ mes });
    const passados = anteriores.map((m) => this.deps.lancamentos.resumo({ mes: m }));
    const linhas = new Map<string | null, LinhaRelatorio>();
    const linha = (categoriaId: string | null) => {
      let l = linhas.get(categoriaId);
      if (!l) {
        l = { categoriaId, gastoCentavos: 0, anterioresCentavos: anteriores.map(() => 0) };
        linhas.set(categoriaId, l);
      }
      return l;
    };
    for (const g of atual.porCategoria) linha(g.categoriaId).gastoCentavos = g.gastoCentavos;
    passados.forEach((resumo, i) => {
      for (const g of resumo.porCategoria) linha(g.categoriaId).anterioresCentavos[i] = g.gastoCentavos;
    });
    const antes = (l: LinhaRelatorio) => l.anterioresCentavos.reduce((a, b) => a + b, 0);
    return {
      mes,
      anteriores,
      totais: atual.totais,
      totaisAnteriores: passados.map((r) => r.totais),
      linhas: [...linhas.values()].sort(
        (a, b) =>
          b.gastoCentavos - a.gastoCentavos ||
          antes(b) - antes(a) ||
          Number(a.categoriaId === null) - Number(b.categoriaId === null) ||
          (a.categoriaId ?? "").localeCompare(b.categoriaId ?? ""),
      ),
    };
  }

  /**
   * "Quanto gastei com X": as saídas em real do período, sem sinal e sem transferências, da
   * categoria com as filhas ("mercado em outubro" soma Hortifruti) e/ou do texto na descrição, sem
   * acento nem caixa; com a conta, só nela. Sem categoria nem texto, o gasto todo. O mês a mês vem
   * com todos os meses do período, os sem gasto em zero. É a mesma conta do relatório: a linha da
   * categoria no mês bate com esta resposta para o mês inteiro.
   */
  gastoCom(pedido: PedidoGastoCom): GastoCom {
    if (
      pedido.categoriaId !== undefined &&
      !this.deps.categorias.categorias().some((c) => c.id === pedido.categoriaId)
    ) {
      throw new ErroDosRelatorios(MENSAGEM_CATEGORIA_NAO_ENCONTRADA);
    }
    if (pedido.contaId !== undefined) {
      // Arquivada também vale: o gasto dela no período continua sendo gasto.
      const conta = this.deps.contas.contas({ todas: true }).find((c) => c.id === pedido.contaId);
      if (!conta) throw new ErroDosRelatorios(MENSAGEM_CONTA_NAO_ENCONTRADA);
      // O gasto é só em real: a conta em outra moeda daria zero, que parece resposta e não é.
      if (conta.moeda !== MOEDA_PADRAO)
        throw new ErroDosRelatorios(MENSAGEM_CONTA_EM_OUTRA_MOEDA(conta.moeda));
    }
    const filtro: Parameters<DepsRelatorios["lancamentos"]["gastoPorMes"]>[0] = {
      inicio: pedido.inicio,
      fim: pedido.fim,
    };
    if (pedido.contaId !== undefined) filtro.contaId = pedido.contaId;
    if (pedido.categoriaId !== undefined) filtro.categoriaId = pedido.categoriaId;
    if (pedido.texto !== undefined) filtro.texto = pedido.texto;
    const doMes = new Map(this.deps.lancamentos.gastoPorMes(filtro).map((m) => [m.mes, m]));
    const porMes: GastoCom["porMes"] = [];
    for (let i = indiceDoMes(pedido.inicio.slice(0, 7)); i <= indiceDoMes(pedido.fim.slice(0, 7)); i++) {
      const mes = mesDoIndice(i);
      porMes.push({ mes, gastoCentavos: doMes.get(mes)?.gastoCentavos ?? 0 });
    }
    let gasto = 0;
    let lancamentos = 0;
    for (const m of doMes.values()) {
      gasto += m.gastoCentavos;
      lancamentos += m.lancamentos;
    }
    return {
      inicio: pedido.inicio,
      fim: pedido.fim,
      categoriaId: pedido.categoriaId ?? null,
      texto: pedido.texto ?? null,
      gastoCentavos: gasto,
      lancamentos,
      porMes,
    };
  }

  /**
   * O que vence de hoje (no fuso) até `dias` adiante, inclusive (3 sem o número, como os avisos da
   * Tula): a fatura sem pagamento com gasto, cada parcela das dívidas em aberto com dia de
   * vencimento e cada data das recorrentes de saída. O que já venceu e ficou para trás não entra.
   * Do mais próximo ao mais distante; o total soma só o que é em real.
   */
  vencimentos(pedido: PedidoVencimentos = {}): Vencimentos {
    const dias = pedido.dias ?? DIAS_VENCENDO;
    const hoje = this.hoje();
    const ate = somarDias(hoje, dias);
    const itens = [
      ...this.faturasVencendo(hoje, ate),
      ...this.parcelasVencendo(hoje, ate),
      ...this.deps.recorrencias.vencendo(dias),
    ].sort(
      (a, b) =>
        a.venceEm.localeCompare(b.venceEm) ||
        a.descricao.localeCompare(b.descricao, "pt-BR") ||
        a.itemId.localeCompare(b.itemId),
    );
    const totalCentavos = itens
      .filter((v) => v.moeda === MOEDA_PADRAO)
      .reduce((total, v) => total + v.valorCentavos, 0);
    return { itens, totalCentavos };
  }

  /**
   * O que venceu de `inicio` a `fim` (até ontem, no máximo) e segue em aberto: a fatura com gasto
   * sem pagamento, a parcela de dívida depois do último saldo registrado e a data de recorrente de
   * saída que nenhum lançamento pagou. Em ordem de vencimento.
   */
  vencidos(inicio: string, fim: string): Vencimento[] {
    const ontem = somarDias(this.hoje(), -1);
    const ate = fim < ontem ? fim : ontem;
    if (ate < inicio) return [];
    return [
      ...this.faturasVencendo(inicio, ate),
      ...this.parcelasVencidas(inicio, ate),
      ...this.deps.recorrencias.vencidas(inicio, ate),
    ].sort(
      (a, b) =>
        a.venceEm.localeCompare(b.venceEm) ||
        a.descricao.localeCompare(b.descricao, "pt-BR") ||
        a.itemId.localeCompare(b.itemId),
    );
  }

  /**
   * A contagem `financasVencendo`: quantas faturas, dívidas e recorrentes vencem nos próximos 3
   * dias. Conta o item, não a data: a recorrente diária é uma conta vencendo, não quatro.
   */
  contarVencendo(): number {
    return new Set(this.vencimentos().itens.map((v) => `${v.tipo}:${v.itemId}`)).size;
  }

  // ----- Apoio -----

  /**
   * A sobra do mês em real e o que ainda vem até o fim dele: as datas das recorrentes no mês que
   * nenhum lançamento pagou (as que já passaram sem lançamento também) somam, as de entrada, ou
   * descontam, as de saída; as parcelas das dívidas em aberto de hoje (ou do primeiro dia, num mês
   * que ainda não chegou) em diante descontam. As parcelas das compras já são lançamentos com data no
   * mês e estão na sobra. Mês que já acabou não tem previsão.
   */
  private sobraPrevista(mes: string, hoje: string, sobraCentavos: number): SobraPrevista {
    const { inicio, fim } = periodoDoMes(mes);
    const de = hoje > inicio ? hoje : inicio;
    let entradas = 0;
    let aVencer = 0;
    if (de <= fim) {
      for (const p of this.deps.recorrencias.previstas(inicio, fim)) {
        if (p.moeda !== MOEDA_PADRAO) continue;
        if (p.valorCentavos > 0) entradas += p.valorCentavos;
        else aVencer -= p.valorCentavos;
      }
      for (const p of this.parcelasVencendo(de, fim)) aVencer += p.valorCentavos;
    }
    return {
      sobraCentavos: sobraCentavos + entradas - aVencer,
      entradasPrevistasCentavos: entradas,
      aVencerCentavos: aVencer,
    };
  }

  /** Cartão arquivado ainda deve a fatura dele; a paga (com o pagamento vivo) já saiu. */
  private faturasVencendo(hoje: string, ate: string): Vencimento[] {
    const vencimentos: Vencimento[] = [];
    for (const cartao of this.deps.contas.contas({ todas: true })) {
      if (cartao.tipo !== "cartao") continue;
      for (const fatura of this.deps.contas.faturas({ contaId: cartao.id })) {
        if (fatura.estado === "paga" || fatura.totalCentavos >= 0) continue;
        if (fatura.venceEm < hoje || fatura.venceEm > ate) continue;
        vencimentos.push({
          tipo: "fatura",
          itemId: fatura.id,
          descricao: `Fatura do ${cartao.nome}`,
          venceEm: fatura.venceEm,
          valorCentavos: -fatura.totalCentavos,
          moeda: cartao.moeda,
          contaId: cartao.id,
        });
      }
    }
    return vencimentos;
  }

  /**
   * Cada parcela das dívidas em aberto de `de` até `ate`, a partir da próxima depois do saldo e de
   * hoje: o pagamento ainda não registrado de um mês passado não esconde a parcela deste. Cada
   * parcela abate o que resta do saldo, também as de antes de `de`: o valor é a parcela (a última, o
   * que sobrou) e, sem parcela, o saldo todo de uma vez; acabou o saldo, acabam as parcelas. A
   * dívida não tem conta: em real.
   */
  private parcelasVencendo(de: string, ate: string): Vencimento[] {
    const hoje = this.hoje();
    const vencimentos: Vencimento[] = [];
    for (const divida of this.deps.dividas.listar()) {
      if (divida.proximaParcelaEm === null || divida.diaVencimento === null) continue;
      let restante = divida.saldoCentavos;
      let venceEm = divida.proximaParcelaEm;
      while (venceEm < hoje) venceEm = proximaParcela(venceEm, divida.diaVencimento);
      for (; venceEm <= ate && restante > 0; venceEm = proximaParcela(venceEm, divida.diaVencimento)) {
        const valor = Math.min(divida.parcelaCentavos ?? restante, restante);
        restante -= valor;
        if (venceEm < de) continue;
        vencimentos.push({
          tipo: "divida",
          itemId: divida.id,
          descricao: divida.nome,
          venceEm,
          valorCentavos: valor,
          moeda: MOEDA_PADRAO,
          contaId: null,
        });
      }
    }
    return vencimentos;
  }

  /**
   * As parcelas das dívidas em aberto de `de` até `ate` que nenhum pagamento cobriu: da próxima
   * depois do saldo registrado em diante, cada uma abatendo o que resta, como em
   * {@link parcelasVencendo}.
   */
  private parcelasVencidas(de: string, ate: string): Vencimento[] {
    const vencimentos: Vencimento[] = [];
    for (const divida of this.deps.dividas.listar()) {
      if (divida.proximaParcelaEm === null || divida.diaVencimento === null) continue;
      let restante = divida.saldoCentavos;
      for (
        let venceEm = divida.proximaParcelaEm;
        venceEm <= ate && restante > 0;
        venceEm = proximaParcela(venceEm, divida.diaVencimento)
      ) {
        const valor = Math.min(divida.parcelaCentavos ?? restante, restante);
        restante -= valor;
        if (venceEm < de) continue;
        vencimentos.push({
          tipo: "divida",
          itemId: divida.id,
          descricao: divida.nome,
          venceEm,
          valorCentavos: valor,
          moeda: MOEDA_PADRAO,
          contaId: null,
        });
      }
    }
    return vencimentos;
  }

  private hoje(): string {
    return diaNoFuso(this.agora(), this.deps.lerFuso());
  }
}

/**
 * A fatura da vez de um cartão, como na lista das contas: a fechada mais antiga que ainda cobra ou,
 * sem ela, a aberta que fecha primeiro.
 */
export function faturaDaVez(faturas: readonly Fatura[]): Fatura | null {
  const porFechamento = [...faturas].sort((a, b) => a.fechaEm.localeCompare(b.fechaEm));
  return (
    porFechamento.find((f) => f.estado === "fechada" && f.totalCentavos < 0) ??
    porFechamento.find((f) => f.estado === "aberta") ??
    null
  );
}
