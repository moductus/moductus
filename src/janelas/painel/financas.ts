import type {
  Categoria,
  FimDoMes,
  Lancamento,
  OrcamentoMes,
  ParteFinancas,
  ResumoMes,
  SugestaoRemanejar,
  Vencimento,
  Vencimentos,
} from "@moductus/contrato";
import { DIAS_VENCENDO, MOEDA_PADRAO } from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useCallback, useEffect, useRef, useState } from "react";
import { diaCurto, diasEntre, partesDoDia, somarDias } from "../../areas/dia.ts";
import { nomeDoMes } from "../../areas/financas/lancamentos.ts";
import type { Leitura } from "../../areas/leitura.ts";
import { servico } from "../../servico/conexao.ts";

/**
 * As finanças do dock (PainelFinancas.dc.html) e o bloco do Hoje e do Início (Main.dc.html,
 * Sistema.dc.html) como a tela as mostra. As contas (semana contra o previsto, a sugestão de
 * remanejar, o que vence, o total do orçamento) são do serviço; aqui só a leitura e o texto.
 */

/** Quantos dias à frente o painel lista o que vence: a semana, como a fala da semana. */
export const DIAS_NO_PAINEL = 7;

/** Quantos lançamentos o painel mostra, dos mais recentes até hoje. */
export const LANCAMENTOS_NO_PAINEL = 3;

/** Quantas categorias o bloco do Início mostra contra o limite. */
export const CATEGORIAS_NO_INICIO = 3;

const SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;

/** O dia da semana de um `AAAA-MM-DD`, sem fuso: 0 é domingo. */
function diaDaSemana(dia: string): number {
  const { ano, mes, dia: numero } = partesDoDia(dia);
  return new Date(Date.UTC(ano, mes - 1, numero)).getUTCDay();
}

/** A coluna estreita do que vence: "hoje", "amanhã", "sáb" na semana, "15 out" depois. */
export function quandoNoPainel(dia: string, hoje: string): string {
  if (dia === hoje) return "hoje";
  if (dia === somarDias(hoje, 1)) return "amanhã";
  return diaCurto(dia, hoje);
}

/** "Outubro": o mês no alto do bloco, sem o ano, que é o de hoje. */
export function nomeDoMesNoBloco(mes: string): string {
  const nome = nomeDoMes(mes);
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)}`;
}

/** Vence em até 3 dias (o corte do contrato): conta no número do dock e fica no tom de aviso. */
export const vencePerto = (dia: string, hoje: string): boolean => diasEntre(hoje, dia) <= DIAS_VENCENDO;

/**
 * A semana do mês ("semana 2"), de segunda a domingo como a do orçamento: a primeira vai do dia 1
 * ao primeiro domingo.
 */
export function semanaDoMes(dia: string): number {
  const numero = partesDoDia(dia).dia;
  const primeiro = diaDaSemana(`${dia.slice(0, 8)}01`);
  const desdeSegunda = (primeiro + 6) % 7;
  return Math.floor((numero - 1 + desdeSegunda) / 7) + 1;
}

/** O fim da semana do orçamento: "até domingo", ou o dia em que o mês acaba antes ("até quarta"). */
export function ateOFim(fim: string, hoje: string): string {
  if (fim === hoje) return "só hoje";
  return `até ${SEMANA[diaDaSemana(fim)]}`;
}

/** Algo vence em outra moeda: o total, que o serviço soma só em real, diz que é em real. */
export const temOutraMoeda = (itens: readonly Pick<Vencimento, "moeda">[]): boolean =>
  itens.some((v) => v.moeda !== MOEDA_PADRAO);

/** Algo vence em real: sem nenhum, o total (só em real) seria um zero que não diz nada. */
export const temReal = (itens: readonly Pick<Vencimento, "moeda">[]): boolean =>
  itens.some((v) => v.moeda === MOEDA_PADRAO);

/** As linhas do orçamento que o Início mostra: as que mais gastaram do limite primeiro. */
export function categoriasDoInicio(
  orcamento: OrcamentoMes,
  maximo = CATEGORIAS_NO_INICIO,
): OrcamentoMes["linhas"] {
  return [...orcamento.linhas]
    .sort((a, b) => b.percentual - a.percentual || b.gastoCentavos - a.gastoCentavos)
    .slice(0, maximo);
}

// ---------- Leitura ----------

/** Tudo do dinheiro que muda o painel e os blocos; as regras, os planos e o histórico não. */
const PARTES_DO_PAINEL: ReadonlySet<ParteFinancas> = new Set([
  "contas",
  "faturas",
  "lancamentos",
  "categorias",
  "orcamento",
  "recorrentes",
  "dividas",
]);

/**
 * Uma leitura das finanças que se refaz com o `financas.mudou` (o lançamento pela captura, a
 * importação, o remanejar) e a cada `recarregar` (o painel abrindo de novo), sem apagar o que já
 * está na tela enquanto a resposta não vem. Os dados de outra `chave` (outro mês) não passam pelos
 * desta. `pedir` lê da chave de agora.
 */
export function useLidaDasFinancas<T>(
  canal: EstadoConexao,
  chave: string,
  pedir: () => Promise<T>,
  recarregar?: unknown,
): Leitura<T> {
  const [lido, setLido] = useState<{ chave: string; dados: T } | null>(null);
  const [falhou, setFalhou] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const pedido = useRef(pedir);
  pedido.current = pedir;
  const tentarDeNovo = useCallback(() => {
    setFalhou(null);
    setVersao((v) => v + 1);
  }, []);

  useEffect(() => {
    let pendente: ReturnType<typeof setTimeout> | null = null;
    const parar = servico.ouvir("financas.mudou", (mudanca) => {
      if (!mudanca.partes.some((p) => PARTES_DO_PAINEL.has(p))) return;
      if (pendente !== null) return;
      // Várias partes de uma mesma mudança chegam juntas: uma releitura só.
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
    pedido
      .current()
      .then((dados) => {
        if (!vivo) return;
        setFalhou(null);
        setLido({ chave, dados });
      })
      .catch(() => {
        if (vivo) setFalhou(chave);
      });
    return () => {
      vivo = false;
    };
  }, [canal, chave, versao, recarregar]);

  if (lido && lido.chave === chave) return { estado: "pronta", dados: lido.dados };
  if (falhou === chave) return { estado: "falhou", tentarDeNovo };
  return { estado: "esperando" };
}

export interface DadosPainelFinancas {
  /** A semana contra o previsto vem daqui (vazia sem orçamento no mês). */
  orcamento: OrcamentoMes;
  /** `null` sem o que sugerir, ou quando o serviço não respondeu: a fala só some. */
  sugestao: SugestaoRemanejar;
  /** O mês que fechou, para a fala da Tula quando não há o que remanejar; `null` fora da janela. */
  fimDoMes: FimDoMes | null;
  vencimentos: Vencimentos;
  lancamentos: Lancamento[];
  categorias: Categoria[];
}

/** O painel Finanças: a semana, a sugestão de remanejar, o que vence e os últimos lançamentos. */
export function usePainelFinancas(
  canal: EstadoConexao,
  hoje: string,
  recarregar?: unknown,
): Leitura<DadosPainelFinancas> {
  const mes = hoje.slice(0, 7);
  return useLidaDasFinancas(
    canal,
    hoje,
    () =>
      Promise.all([
        servico.pedir("financas.orcamento", { mes }),
        servico.pedir("financas.sugestaoRemanejar", { mes }).catch(() => null),
        servico.pedir("financas.vencimentos", { dias: DIAS_NO_PAINEL }),
        // Até hoje: as parcelas de meses à frente não são "últimos lançamentos".
        servico.pedir("financas.lancamentos", { fim: hoje, limite: LANCAMENTOS_NO_PAINEL }),
        servico.pedir("financas.categorias"),
        servico.pedir("financas.fimDoMes").catch(() => null),
      ]).then(([orcamento, sugestao, vencimentos, pagina, categorias, fimDoMes]) => ({
        orcamento,
        sugestao,
        fimDoMes,
        vencimentos,
        lancamentos: pagina.itens,
        categorias,
      })),
    recarregar,
  );
}

export interface DadosFinancasDoMes {
  /** O total do orçamento (percentual e situação do serviço) e as saídas do mês. */
  resumo: ResumoMes;
  /** As linhas do orçamento e as categorias, só no Início. */
  linhas: { orcamento: OrcamentoMes; categorias: Categoria[] } | null;
}

/** O bloco de finanças do Hoje (só o total) e do Início (com as categorias contra o limite). */
export function useFinancasDoMes(
  canal: EstadoConexao,
  mes: string,
  { comLinhas = false, recarregar }: { comLinhas?: boolean; recarregar?: unknown } = {},
): Leitura<DadosFinancasDoMes> {
  return useLidaDasFinancas(
    canal,
    `${mes}|${String(comLinhas)}`,
    () =>
      Promise.all([
        servico.pedir("financas.resumo", { mes }),
        comLinhas
          ? Promise.all([servico.pedir("financas.orcamento", { mes }), servico.pedir("financas.categorias")])
          : null,
      ]).then(([resumo, linhas]) => ({
        resumo,
        linhas: linhas ? { orcamento: linhas[0], categorias: linhas[1] } : null,
      })),
    recarregar,
  );
}
