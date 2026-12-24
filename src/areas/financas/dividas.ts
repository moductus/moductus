import {
  lerValor,
  MOEDA_PADRAO,
  type Conta,
  type Divida,
  type EstrategiaQuitacao,
  type Lancamento,
  type Plano,
  type ResultadoQuitacao,
  type Simulacao,
  type TipoDivida,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useCallback, useEffect, useState } from "react";
import { servico } from "../../servico/conexao.ts";
import { MESES, partesDoDia } from "../dia.ts";
import type { Leitura } from "../leitura.ts";
import { mensagemDaRecusa } from "../tarefas/tarefas.ts";

/**
 * Dívidas e planos como a tela os mostra (DividaPlano.dc.html): o texto de cada linha, os três
 * números do alto e a fala da Tula sobre a simulação. O custo total, a próxima parcela, a simulação,
 * a estratégia recomendada com a economia, o guardado e o aporte sugerido são do serviço (ADR-0046);
 * aqui só o texto, a soma do que já veio e a diferença entre dois números da mesma simulação.
 */

export const NOME_DO_TIPO: Readonly<Record<TipoDivida, string>> = {
  cartao: "cartão",
  emprestimo: "empréstimo",
  financiamento: "financiamento",
  cheque_especial: "cheque especial",
  pessoal: "pessoal",
  outro: "outro",
};

export const TIPOS_DE_DIVIDA: readonly { valor: TipoDivida; rotulo: string }[] = (
  Object.keys(NOME_DO_TIPO) as TipoDivida[]
).map((tipo) => ({
  valor: tipo,
  rotulo: `${NOME_DO_TIPO[tipo].charAt(0).toUpperCase()}${NOME_DO_TIPO[tipo].slice(1)}`,
}));

export const NOME_DA_ESTRATEGIA: Readonly<Record<EstrategiaQuitacao, string>> = {
  maiorJuro: "Maior juro primeiro",
  menorSaldo: "Menor saldo primeiro",
};

export const ESTRATEGIAS: readonly EstrategiaQuitacao[] = ["maiorJuro", "menorSaldo"];

/** O valor a mais por mês com que a simulação abre, o do quadro; o campo troca. */
export const EXTRA_INICIAL_CENTAVOS = 20_000;

/** Quantos lançamentos do extrato o pagamento oferece para ligar. */
export const CANDIDATOS_NO_PAGAMENTO = 3;

/** "2,1%": os pontos-base da taxa ao mês, com a vírgula e sem zero à direita. */
export function formatarJuros(bp: number): string {
  const inteiro = Math.trunc(bp / 100);
  const fracao = String(bp % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return `${inteiro}${fracao ? `,${fracao}` : ""}%`;
}

/** A taxa digitada ("3,99", "3,99%", "2") em pontos-base; o que não é taxa, nada. */
export function lerJuros(texto: string): number | null {
  const bp = lerValor(texto.replace("%", ""));
  return bp === null || bp < 0 || bp > 100_000 ? null : bp;
}

/** "out 2027", o mês de um `AAAA-MM`. */
export function mesCurto(mes: string): string {
  return `${MESES[Number(mes.slice(5, 7)) - 1] ?? mes} ${Number(mes.slice(0, 4))}`;
}

/** "20/11", sem o zero do dia e do mês, como a nota do saldo no quadro. */
export function diaBarraMes(dia: string): string {
  const p = partesDoDia(dia);
  return `${p.dia}/${p.mes}`;
}

/** O dia do vencimento digitado, de 1 a 31; vazio é sem dia; o resto não vale. */
export function lerDiaDeVencimento(texto: string): number | null | undefined {
  if (texto.trim() === "") return null;
  if (!/^\d{1,2}$/.test(texto.trim())) return undefined;
  const dia = Number(texto);
  return dia >= 1 && dia <= 31 ? dia : undefined;
}

/** Quantas parcelas faltam digitado; vazio é sem o número; o resto não vale. */
export function lerParcelas(texto: string): number | null | undefined {
  if (texto.trim() === "") return null;
  if (!/^\d{1,4}$/.test(texto.trim())) return undefined;
  return Number(texto);
}

// ---------- A lista ----------

export const estaQuitada = (d: Pick<Divida, "quitadaEm">): boolean => d.quitadaEm !== null;

/** "Cooperativa · empréstimo · vence dia 20": o credor, o tipo e o dia, o que houver. */
export function linhaDoCredor(d: Pick<Divida, "credor" | "tipo" | "diaVencimento" | "quitadaEm">): string {
  const partes = [d.credor, NOME_DO_TIPO[d.tipo]];
  if (!estaQuitada(d) && d.diaVencimento !== null) partes.push(`vence dia ${d.diaVencimento}`);
  return partes.filter((p): p is string => p !== null && p !== "").join(" · ");
}

/** O mês em que a dívida termina só com as parcelas, pela simulação do serviço. */
export function terminaEm(simulacao: Simulacao | null, id: string): string | null {
  return simulacao?.semExtra.quitacoes.find((q) => q.id === id)?.mes ?? null;
}

export interface TotaisDividas {
  /** O saldo das que não estão quitadas, em real (a dívida é sempre em real). */
  saldoCentavos: number;
  ativas: number;
  quitadas: number;
}

export function totaisDasDividas(dividas: readonly Divida[]): TotaisDividas {
  const ativas = dividas.filter((d) => !estaQuitada(d));
  return {
    saldoCentavos: ativas.reduce((t, d) => t + d.saldoCentavos, 0),
    ativas: ativas.length,
    quitadas: dividas.length - ativas.length,
  };
}

/** "2 ativas · 1 quitada". */
export function notaDasDividas(t: TotaisDividas): string {
  const partes = [`${t.ativas} ${t.ativas === 1 ? "ativa" : "ativas"}`];
  if (t.quitadas > 0) partes.push(`${t.quitadas} ${t.quitadas === 1 ? "quitada" : "quitadas"}`);
  return partes.join(" · ");
}

/** Se há o que simular: uma em aberto com saldo, taxa e parcela, como o serviço escolhe. */
export function haQueSimular(dividas: readonly Divida[]): boolean {
  return dividas.some(
    (d) => !estaQuitada(d) && d.saldoCentavos > 0 && d.jurosMensalBp > 0 && d.parcelaCentavos !== null,
  );
}

// ---------- A simulação ----------

/** Os juros que a estratégia evita contra pagar só as parcelas: a diferença dos dois da simulação. */
export function jurosAMenos(simulacao: Simulacao, estrategia: EstrategiaQuitacao): number {
  return simulacao.semExtra.jurosPagosCentavos - simulacao[estrategia].jurosPagosCentavos;
}

/** O que a Tula diz da simulação, em partes: a tela põe os valores pelo `Valor`. */
export interface FalaDaSimulacao {
  /** "As duas quitam tudo em out 2027." ou cada uma no seu mês. */
  fim: string;
  recomendada: EstrategiaQuitacao;
  economiaCentavos: number;
  /** A outra quita a primeira dívida antes: o nome e o mês. */
  antes: { estrategia: EstrategiaQuitacao; nome: string; mes: string } | null;
}

const primeira = (r: ResultadoQuitacao) => r.quitacoes[0] ?? null;

export function falaDaSimulacao(simulacao: Simulacao, dividas: readonly Divida[]): FalaDaSimulacao {
  const { maiorJuro, menorSaldo, recomendacao } = simulacao;
  const fim =
    maiorJuro.terminaEm === menorSaldo.terminaEm
      ? `As duas quitam tudo em ${mesCurto(maiorJuro.terminaEm)}.`
      : `${NOME_DA_ESTRATEGIA.maiorJuro} quita tudo em ${mesCurto(maiorJuro.terminaEm)}; ` +
        `${NOME_DA_ESTRATEGIA.menorSaldo.toLowerCase()}, em ${mesCurto(menorSaldo.terminaEm)}.`;
  const outra: EstrategiaQuitacao = recomendacao.estrategia === "maiorJuro" ? "menorSaldo" : "maiorJuro";
  const daOutra = primeira(simulacao[outra]);
  const daRecomendada = primeira(simulacao[recomendacao.estrategia]);
  const nome = dividas.find((d) => d.id === daOutra?.id)?.nome;
  const antes =
    daOutra && daRecomendada && nome && daOutra.mes < daRecomendada.mes
      ? { estrategia: outra, nome, mes: daOutra.mes }
      : null;
  return {
    fim,
    recomendada: recomendacao.estrategia,
    economiaCentavos: recomendacao.economiaCentavos,
    antes,
  };
}

// ---------- O pagamento ----------

/**
 * Os lançamentos do extrato que podem ser o pagamento da parcela: saídas em real do valor dela, fora
 * de transferência e de outro pagamento, os mais novos primeiro. O serviço confere de novo ao ligar.
 */
export function candidatosDoPagamento(
  lancamentos: readonly Lancamento[],
  parcelaCentavos: number | null,
): Lancamento[] {
  if (parcelaCentavos === null) return [];
  return lancamentos
    .filter(
      (l) =>
        l.valorCentavos === -parcelaCentavos &&
        l.moeda === MOEDA_PADRAO &&
        l.transferenciaId === null &&
        l.dividaId === null,
    )
    .sort((a, b) => b.data.localeCompare(a.data))
    .slice(0, CANDIDATOS_NO_PAGAMENTO);
}

/** As contas de onde sai o pagamento ou onde fica o plano: as ativas em real (a dívida e o plano são em real). */
export function contasEmReal(contas: readonly Conta[]): Conta[] {
  return contas.filter((c) => c.ativa && c.moeda === MOEDA_PADRAO);
}

// ---------- Os planos ----------

export interface TotaisPlanos {
  /** O guardado dos ativos e dos pausados; o concluído fica fora. */
  guardadoCentavos: number;
  ativos: number;
  pausados: number;
  concluidos: number;
}

export function totaisDosPlanos(planos: readonly Plano[]): TotaisPlanos {
  const abertos = planos.filter((p) => p.estado !== "concluido");
  return {
    guardadoCentavos: abertos.reduce((t, p) => t + p.guardadoCentavos, 0),
    ativos: planos.filter((p) => p.estado === "ativo").length,
    pausados: planos.filter((p) => p.estado === "pausado").length,
    concluidos: planos.length - abertos.length,
  };
}

/** "1 ativo e 1 pausado · fora o concluído". */
export function notaDosPlanos(t: TotaisPlanos): string {
  const conta = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
  const abertos = [conta(t.ativos, "ativo", "ativos")];
  if (t.pausados > 0) abertos.push(conta(t.pausados, "pausado", "pausados"));
  const texto = abertos.join(" e ");
  if (t.concluidos === 0) return texto;
  return `${texto} · fora ${t.concluidos === 1 ? "o concluído" : `os ${t.concluidos} concluídos`}`;
}

/**
 * O guardado em porcentagem do alvo, arredondado: é o que a barra do plano lê em voz alta, sem
 * centavos (o valor fica no texto, que o modo privacidade mascara).
 */
export function percentualDoPlano(p: Pick<Plano, "guardadoCentavos" | "valorAlvoCentavos">): number {
  if (p.valorAlvoCentavos <= 0) return 0;
  return Math.round((Math.max(0, p.guardadoCentavos) / p.valorAlvoCentavos) * 100);
}

/** "31 jan 2028", o prazo do plano. */
export function diaMesAno(dia: string): string {
  const p = partesDoDia(dia);
  return `${p.dia} ${MESES[p.mes - 1]} ${p.ano}`;
}

// ---------- Leitura ----------

export interface DadosDividas {
  /** Todas as vivas: as em aberto e, por último, as quitadas. */
  dividas: Divida[];
  planos: Plano[];
  /** Com as arquivadas, para o nome. */
  contas: Conta[];
}

const PARTES = new Set(["dividas", "planos", "contas", "lancamentos"]);

/**
 * As dívidas (com as quitadas), os planos e as contas. Recarrega com `financas.mudou`: pagar,
 * guardar e lançar mudam o que a tela mostra. `versao` muda a cada leitura, para a simulação refazer.
 */
export function useDividas(
  canal: EstadoConexao,
): Leitura<DadosDividas> & { ultimos: DadosDividas | null; versao: number } {
  const [dados, setDados] = useState<DadosDividas | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [versao, setVersao] = useState(0);
  const tentarDeNovo = useCallback(() => {
    setFalhou(false);
    setVersao((v) => v + 1);
  }, []);

  useEffect(() => {
    let pendente: ReturnType<typeof setTimeout> | null = null;
    const parar = servico.ouvir("financas.mudou", (mudanca) => {
      if (!mudanca.partes.some((p) => PARTES.has(p))) return;
      if (pendente !== null) return;
      pendente = setTimeout(() => {
        pendente = null;
        setVersao((v) => v + 1);
      }, 0);
    });
    return () => {
      parar();
      if (pendente !== null) clearTimeout(pendente);
    };
  }, []);

  useEffect(() => {
    if (canal !== "conectado") return;
    let vivo = true;
    Promise.all([
      servico.pedir("dividas.listar", { todas: true }),
      servico.pedir("planos.listar"),
      servico.pedir("financas.contas", { todas: true }),
    ])
      .then(([dividas, planos, contas]) => {
        if (!vivo) return;
        setFalhou(false);
        setDados({ dividas, planos, contas });
      })
      .catch(() => {
        if (vivo) setFalhou(true);
      });
    return () => {
      vivo = false;
    };
  }, [canal, versao]);

  // Depois da primeira leitura, a tela fica com ela enquanto a nova chega.
  if (dados) return { estado: "pronta", dados, ultimos: dados, versao };
  if (falhou) return { estado: "falhou", tentarDeNovo, ultimos: dados, versao };
  return { estado: "esperando", ultimos: dados, versao };
}

export type EstadoSimulacao =
  | { estado: "fora" }
  | { estado: "esperando"; ultima: Simulacao | null }
  | { estado: "pronta"; simulacao: Simulacao }
  | { estado: "falhou"; erro: string; tentarDeNovo: () => void };

/**
 * A simulação do serviço com o valor a mais por mês, sobre as dívidas em aberto. Refaz quando o valor
 * muda ou as dívidas mudam (`versao`); sem o que simular, fica fora.
 */
export function useSimulacao(
  canal: EstadoConexao,
  extraCentavos: number,
  ativa: boolean,
  versao: number,
): EstadoSimulacao {
  const [resultado, setResultado] = useState<{ chave: string; simulacao: Simulacao } | null>(null);
  const [erro, setErro] = useState<{ chave: string; texto: string } | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const chave = `${extraCentavos}:${versao}:${tentativa}`;
  const tentarDeNovo = useCallback(() => setTentativa((t) => t + 1), []);

  useEffect(() => {
    if (canal !== "conectado" || !ativa) return;
    let vivo = true;
    servico
      .pedir("dividas.simular", { extraMensalCentavos: extraCentavos })
      .then((simulacao) => {
        if (!vivo) return;
        setErro(null);
        setResultado({ chave, simulacao });
      })
      .catch((e: unknown) => {
        if (vivo) setErro({ chave, texto: mensagemDaRecusa(e) });
      });
    return () => {
      vivo = false;
    };
  }, [canal, ativa, extraCentavos, chave]);

  if (!ativa) return { estado: "fora" };
  if (erro?.chave === chave) return { estado: "falhou", erro: erro.texto, tentarDeNovo };
  if (resultado?.chave === chave) return { estado: "pronta", simulacao: resultado.simulacao };
  return { estado: "esperando", ultima: resultado?.simulacao ?? null };
}
