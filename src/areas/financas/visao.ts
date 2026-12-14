import {
  MOEDA_PADRAO,
  type Categoria,
  type Conta,
  type Divida,
  type Fatura,
  type Importacao,
  type OrcamentoMes,
  type Plano,
  type ResumoMes,
  type Simulacao,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useCallback, useEffect, useState } from "react";
import { servico } from "../../servico/conexao.ts";
import { diasEntre, partesDoDia, relogioNoFuso, somarDias } from "../dia.ts";
import type { Leitura } from "../leitura.ts";
import { quantiaDaFatura, separarFaturas } from "./contas.ts";
import { diaEMes, diaEMesCurto, nomeDoMes } from "./lancamentos.ts";

/**
 * A visão do mês como a tela a mostra (AreaFinancas.dc.html): os quatro números do alto, o texto de
 * cada linha e a leitura de tudo que ela junta. As contas (saldo, fatura, orçamento, simulação) são
 * do serviço; aqui só a soma do que já veio e o texto. Provisório: o saldo das contas, a fatura da
 * vez, a situação do total do orçamento e a estratégia recomendada passam a vir do serviço (F4-51),
 * e as funções daqui que os montam saem; até lá ficam isoladas neste arquivo, pelas mesmas regras.
 */

/** O "a mais por mês" da dica da Tula, o mesmo valor que a simulação das Dívidas abre (DividaPlano). */
export const EXTRA_SIMULADO_CENTAVOS = 20_000;

const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;

/** "Outubro"; outro ano leva o ano junto ("Dezembro 2025"). */
export function tituloDaVisao(mes: string, hoje: string): string {
  const nome = nomeDoMes(mes);
  const titulo = `${nome.charAt(0).toUpperCase()}${nome.slice(1)}`;
  return mes.slice(0, 4) === hoje.slice(0, 4) ? titulo : `${titulo} ${Number(mes.slice(0, 4))}`;
}

/** "mar 2028", o mês de término de uma dívida ou o prazo de um plano em outro ano. */
export const mesCurto = (mes: string): string =>
  `${MESES_CURTOS[Number(mes.slice(5, 7)) - 1] ?? mes} ${Number(mes.slice(0, 4))}`;

/** Juros em pontos-base como a pessoa lê: 210 é "2,1%", 199 é "1,99%". */
export const jurosAoMes = (bp: number): string =>
  `${(bp / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;

/** Quando vence, perto de hoje: "hoje", "amanhã", "sábado" na semana; depois, "12 dez". */
export function quandoVence(dia: string, hoje: string): string {
  const dias = diasEntre(hoje, dia);
  if (dias === 0) return "hoje";
  if (dias === 1) return "amanhã";
  if (dias > 1 && dias < 7) {
    const p = partesDoDia(dia);
    return SEMANA[new Date(Date.UTC(p.ano, p.mes - 1, p.dia)).getUTCDay()] ?? diaEMesCurto(dia);
  }
  return diaEMesCurto(dia);
}

/** "hoje", "ontem" ou "em 12/11": quando o último extrato chegou, no fuso da configuração. */
export function quandoFoi(instante: string, fuso: string | null, hoje: string): string {
  const dia = relogioNoFuso(new Date(instante), fuso).dia;
  if (dia === hoje) return "hoje";
  if (dia === somarDias(hoje, -1)) return "ontem";
  return `em ${diaEMes(dia)}`;
}

/** Quanto do mês já passou, só no mês de hoje: o dia 8 de 31 é 26%. */
export function percentualDoMes(mes: string, hoje: string): number | null {
  if (hoje.slice(0, 7) !== mes) return null;
  const p = partesDoDia(hoje);
  const diasNoMes = new Date(Date.UTC(p.ano, p.mes, 0)).getUTCDate();
  return Math.round((p.dia / diasNoMes) * 100);
}

const ehCartao = (c: Pick<Conta, "tipo">) => c.tipo === "cartao";

/** O saldo das contas ativas em real, fora os cartões (a dívida da fatura não é saldo). */
export function saldoNasContas(contas: readonly Conta[]): { centavos: number; contas: number } {
  const somadas = contas.filter((c) => c.ativa && !ehCartao(c) && c.moeda === MOEDA_PADRAO);
  return { centavos: somadas.reduce((total, c) => total + c.saldoCentavos, 0), contas: somadas.length };
}

/**
 * A fatura da vez de um cartão ativo (a mais antiga a pagar ou, sem ela, a aberta que fecha primeiro,
 * como na lista das contas), só quando cobra alguma coisa.
 */
export interface FaturaDoCartao {
  cartao: Conta;
  fatura: Fatura;
}

/**
 * As faturas da vez dos cartões em real somadas, sem sinal, e a que vence primeiro. `cartoes` é
 * quantos cartões ativos existem, para a nota dizer "nenhum cartão" e não "nenhuma fatura".
 */
export function faturaAberta(
  contas: readonly Conta[],
  faturas: readonly FaturaDoCartao[],
): { centavos: number; cartoes: number; abertas: number; proxima: FaturaDoCartao | null } {
  const emReal = faturas.filter((f) => f.cartao.moeda === MOEDA_PADRAO);
  const proxima = [...emReal].sort((a, b) => a.fatura.venceEm.localeCompare(b.fatura.venceEm))[0] ?? null;
  return {
    centavos: emReal.reduce((total, f) => total + quantiaDaFatura(f.fatura), 0),
    cartoes: contas.filter((c) => c.ativa && ehCartao(c)).length,
    abertas: emReal.length,
    proxima,
  };
}

type TotalOrcamento = Pick<OrcamentoMes, "linhas" | "limiteCentavos" | "gastoCentavos">;

/**
 * A parte do orçamento do mês que já foi, em percentual inteiro, como o serviço calcula o de cada
 * linha: arredonda a metade para cima, e limite zero com gasto já é 100. Mês sem orçamento, nada.
 */
export function percentualDoOrcamento(o: TotalOrcamento): number | null {
  if (o.linhas.length === 0) return null;
  if (o.limiteCentavos === 0) return o.gastoCentavos > 0 ? 100 : 0;
  return Math.floor((2 * o.gastoCentavos * 100 + o.limiteCentavos) / (2 * o.limiteCentavos));
}

/**
 * O tom da nota do gasto, pela regra da situação do serviço: passou do limite pelo centavo é perigo
 * (sem arredondar o percentual); gastou mais do orçamento do que passou do mês, aviso. O texto ao
 * lado diz os dois números, a cor só reforça.
 */
export function tomDoGasto(o: TotalOrcamento, mes: number | null): "perigo" | "aviso" | null {
  const percentual = percentualDoOrcamento(o);
  if (percentual === null) return null;
  if (o.gastoCentavos > o.limiteCentavos) return "perigo";
  if (mes !== null && percentual > mes) return "aviso";
  return null;
}

/** O mês em que a dívida termina só com as parcelas, pela simulação do serviço. */
export const terminoDaDivida = (simulacao: Simulacao | null, id: string): string | null =>
  simulacao?.semExtra.quitacoes.find((q) => q.id === id)?.mes ?? null;

/**
 * A dica da Tula embaixo das dívidas: com o extra, a melhor das duas estratégias (a de menos juros)
 * contra só as parcelas. Sem ganho, sem dica: a Tula não sugere o que não muda nada.
 */
export function dicaDaQuitacao(simulacao: Simulacao | null): {
  extraCentavos: number;
  terminaEm: string;
  economiaCentavos: number;
  /** Quantas dívidas a simulação levou: a sem juros ou sem parcela fica fora dela. */
  dividas: string[];
} | null {
  if (!simulacao) return null;
  const { semExtra, maiorJuro, menorSaldo } = simulacao;
  const melhor = menorSaldo.jurosPagosCentavos < maiorJuro.jurosPagosCentavos ? menorSaldo : maiorJuro;
  const economia = semExtra.jurosPagosCentavos - melhor.jurosPagosCentavos;
  if (economia <= 0 && melhor.terminaEm >= semExtra.terminaEm) return null;
  return {
    extraCentavos: simulacao.extraMensalCentavos,
    terminaEm: melhor.terminaEm,
    economiaCentavos: Math.max(0, economia),
    dividas: semExtra.quitacoes.map((q) => q.id),
  };
}

/** Os planos que a visão mostra: os ativos e os pausados; o concluído sai da conta do mês. */
export const planosDoMes = (planos: readonly Plano[]): Plano[] =>
  planos.filter((p) => p.estado !== "concluido");

/** O prazo de um plano: "31 dez" neste ano, "jan 2028" em outro. */
export const prazoDoPlano = (prazo: string, hoje: string): string =>
  prazo.slice(0, 4) === hoje.slice(0, 4) ? diaEMesCurto(prazo) : mesCurto(prazo.slice(0, 7));

/** O último extrato que entrou (concluído), da lista do serviço, da mais nova para a mais antiga. */
export const ultimoExtrato = (importacoes: readonly Importacao[]): Importacao | null =>
  importacoes.find((i) => i.estado === "concluida") ?? null;

// ---------- Leitura ----------

export interface DadosVisao {
  /** Todas, com as arquivadas (o último extrato pode ser de uma); a tela mostra as ativas. */
  contas: Conta[];
  categorias: Categoria[];
  resumo: ResumoMes;
  orcamento: OrcamentoMes;
  faturas: FaturaDoCartao[];
  /** `null`: o serviço não respondeu essa parte, e a seção fica fora em vez de mentir vazio. */
  dividas: Divida[] | null;
  simulacao: Simulacao | null;
  planos: Plano[] | null;
  importacoes: Importacao[] | null;
}

/** Recarrega com tudo, menos com as regras e as recorrentes, que a visão não mostra. */
const PARTES_DA_VISAO = new Set([
  "contas",
  "faturas",
  "lancamentos",
  "categorias",
  "orcamento",
  "dividas",
  "planos",
  "importacoes",
]);

const talvez = <T>(pedido: Promise<T>): Promise<T | null> => pedido.catch(() => null);

/**
 * O mês da visão: as contas com as faturas abertas dos cartões, as categorias, o resumo e o orçamento
 * (sem eles a tela não se monta) e, à parte, as dívidas com a simulação, os planos e o último
 * extrato, que podem faltar sem derrubar o resto. Recarrega com `financas.mudou`; os dados de outro
 * mês não passam pelos deste.
 */
export function useVisaoDoMes(
  canal: EstadoConexao,
  mes: string,
): Leitura<DadosVisao> & { ultimos: DadosVisao | null } {
  const [lido, setLido] = useState<{ mes: string; dados: DadosVisao } | null>(null);
  const [falhou, setFalhou] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const tentarDeNovo = useCallback(() => {
    setFalhou(null);
    setVersao((v) => v + 1);
  }, []);

  useEffect(() => {
    let pendente: ReturnType<typeof setTimeout> | null = null;
    const parar = servico.ouvir("financas.mudou", (mudanca) => {
      if (!mudanca.partes.some((p) => PARTES_DA_VISAO.has(p))) return;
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
    const principal = servico.pedir("financas.contas", { todas: true }).then(async (contas) => {
      const cartoes = contas.filter((c) => c.ativa && ehCartao(c));
      const faturas = await Promise.all(
        cartoes.map(async (cartao) => {
          const { daVez } = separarFaturas(await servico.pedir("financas.faturas", { contaId: cartao.id }));
          // A da vez sem nada a cobrar (sem compra, só estorno) não entra na soma nem na nota.
          return daVez && quantiaDaFatura(daVez) > 0 ? { cartao, fatura: daVez } : null;
        }),
      );
      return { contas, faturas: faturas.filter((f): f is FaturaDoCartao => f !== null) };
    });
    const dividas = talvez(servico.pedir("dividas.listar", {}));
    Promise.all([
      principal,
      servico.pedir("financas.categorias"),
      servico.pedir("financas.resumo", { mes }),
      servico.pedir("financas.orcamento", { mes }),
      dividas,
      // Sem dívida em aberto não há o que simular; a que não acaba só com a parcela é recusada.
      dividas.then((d) =>
        d && d.length > 0
          ? talvez(servico.pedir("dividas.simular", { extraMensalCentavos: EXTRA_SIMULADO_CENTAVOS }))
          : null,
      ),
      talvez(servico.pedir("planos.listar")),
      talvez(servico.pedir("importacao.listar", { limite: 20 })),
    ])
      .then(([{ contas, faturas }, categorias, resumo, orcamento, d, simulacao, planos, importacoes]) => {
        if (!vivo) return;
        setFalhou(null);
        setLido({
          mes,
          dados: {
            contas,
            categorias,
            resumo,
            orcamento,
            faturas,
            dividas: d,
            simulacao,
            planos,
            importacoes,
          },
        });
      })
      .catch(() => {
        if (vivo) setFalhou(mes);
      });
    return () => {
      vivo = false;
    };
  }, [canal, versao, mes]);

  const ultimos = lido?.dados ?? null;
  if (lido && lido.mes === mes) return { estado: "pronta", dados: lido.dados, ultimos };
  if (falhou === mes) return { estado: "falhou", tentarDeNovo, ultimos };
  return { estado: "esperando", ultimos };
}
