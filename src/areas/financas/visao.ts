import type {
  Categoria,
  Conta,
  Divida,
  Importacao,
  OrcamentoMes,
  Plano,
  ResumoMes,
  Simulacao,
  SituacaoOrcamento,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useCallback, useEffect, useState } from "react";
import { servico } from "../../servico/conexao.ts";
import { diasEntre, partesDoDia, relogioNoFuso, somarDias } from "../dia.ts";
import type { Leitura } from "../leitura.ts";
import { diaEMes, diaEMesCurto, nomeDoMes } from "./lancamentos.ts";

/**
 * A visão do mês como a tela a mostra (AreaFinancas.dc.html): os quatro números do alto, o texto de
 * cada linha e a leitura de tudo que ela junta. As contas (saldo, fatura da vez, total do orçamento,
 * sobra prevista, simulação e a estratégia recomendada) são do serviço; aqui só o texto.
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

/** O tom da nota do gasto pela situação do total do orçamento, que o serviço dá. */
export const tomDoGasto = (situacao: SituacaoOrcamento | null): "perigo" | "aviso" | null =>
  situacao === "estourado" ? "perigo" : situacao === "alerta" ? "aviso" : null;

/** O mês em que a dívida termina só com as parcelas, pela simulação do serviço. */
export const terminoDaDivida = (simulacao: Simulacao | null, id: string): string | null =>
  simulacao?.semExtra.quitacoes.find((q) => q.id === id)?.mes ?? null;

/**
 * A dica da Tula embaixo das dívidas: com o extra, a estratégia que o serviço recomenda contra só as
 * parcelas. Sem ganho, sem dica: a Tula não sugere o que não muda nada.
 */
export function dicaDaQuitacao(simulacao: Simulacao | null): {
  extraCentavos: number;
  terminaEm: string;
  economiaCentavos: number;
  /** Quantas dívidas a simulação levou: a sem juros ou sem parcela fica fora dela. */
  dividas: string[];
} | null {
  if (!simulacao) return null;
  const { semExtra } = simulacao;
  const melhor = simulacao[simulacao.recomendacao.estrategia];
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
  /** `null`: o serviço não respondeu essa parte, e a seção fica fora em vez de mentir vazio. */
  dividas: Divida[] | null;
  simulacao: Simulacao | null;
  planos: Plano[] | null;
  importacoes: Importacao[] | null;
}

/** Recarrega com tudo, menos com as regras, que a visão não mostra; as recorrentes contam na sobra. */
const PARTES_DA_VISAO = new Set([
  "contas",
  "recorrentes",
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
 * O mês da visão: as contas, as categorias, o resumo (com o saldo, as faturas da vez e a sobra
 * prevista) e o orçamento (sem eles a tela não se monta) e, à parte, as dívidas com a simulação, os planos e o último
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
    const dividas = talvez(servico.pedir("dividas.listar", {}));
    Promise.all([
      servico.pedir("financas.contas", { todas: true }),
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
      .then(([contas, categorias, resumo, orcamento, d, simulacao, planos, importacoes]) => {
        if (!vivo) return;
        setFalhou(null);
        setLido({
          mes,
          dados: {
            contas,
            categorias,
            resumo,
            orcamento,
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
