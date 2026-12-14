import {
  MOEDA_PADRAO,
  nomeDaMoeda,
  simboloDaMoeda,
  type Categoria,
  type Conta,
  type DetalheLancamento,
  type Fatura,
  type Lancamento,
  type PerfilImportacao,
  type TipoConta,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useCallback, useEffect, useState } from "react";
import type { NomeIcone } from "../../componentes/Icone.tsx";
import { servico } from "../../servico/conexao.ts";
import { MESES, partesDoDia, somarDias } from "../dia.ts";
import type { Leitura } from "../leitura.ts";
import { LIMITE_LISTA } from "./lancamentos.ts";

/**
 * Contas e cartões como a tela os mostra (ContaCartao.dc.html, FaturaCartao.dc.html): os nomes dos
 * tipos e das moedas, as datas da fatura, qual fatura é a da vez e o limite usado pelo que o
 * serviço devolveu. A regra (saldo derivado, fatura pelo dia de fechamento, pagar e desfazer) é do
 * serviço (ADR-0046); aqui só o texto e a escolha do que mostrar.
 */

// ---------- Tipos e moedas ----------

export const NOME_DO_TIPO: Readonly<Record<TipoConta, string>> = {
  corrente: "Conta corrente",
  poupanca: "Poupança",
  carteira: "Carteira",
  investimento: "Investimento",
  cartao: "Cartão de crédito",
};

/** A ordem do seletor da nova conta, como no quadro. */
export const TIPOS_DE_CONTA = [
  { valor: "corrente", rotulo: "Corrente" },
  { valor: "poupanca", rotulo: "Poupança" },
  { valor: "carteira", rotulo: "Carteira" },
  { valor: "investimento", rotulo: "Investimento" },
  { valor: "cartao", rotulo: "Cartão" },
] as const satisfies readonly { valor: TipoConta; rotulo: string }[];

export function iconeDaConta(tipo: TipoConta): NomeIcone {
  if (tipo === "cartao") return "cartao";
  if (tipo === "carteira") return "financas";
  if (tipo === "corrente") return "banco";
  return "cofre";
}

/** As moedas que a nova conta oferece; a de uma conta que já existe aparece mesmo fora daqui. */
export const MOEDAS = ["BRL", "USD", "EUR"] as const;

const NOMES_CURTOS: Readonly<Record<string, readonly [string, string]>> = {
  BRL: ["real", "reais"],
  USD: ["dólar", "dólares"],
  EUR: ["euro", "euros"],
};

/** "real", "dólar": como se fala da moeda ("Em dólar", "Carteira, em reais"). */
export function nomeCurtoDaMoeda(moeda: string, plural = false): string {
  const curto = NOMES_CURTOS[moeda.toUpperCase()];
  if (curto === undefined) return nomeDaMoeda(moeda, plural);
  return plural ? curto[1] : curto[0];
}

/** "Real (R$)", como a lista da moeda no quadro. */
export function rotuloDaMoeda(moeda: string): string {
  const nome = nomeCurtoDaMoeda(moeda);
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} (${simboloDaMoeda(moeda)})`;
}

export function opcoesDeMoeda(atual: string | null = null): { valor: string; rotulo: string }[] {
  const codigos: string[] = [...MOEDAS];
  if (atual !== null && !codigos.includes(atual)) codigos.push(atual);
  return codigos.map((m) => ({ valor: m, rotulo: rotuloDaMoeda(m) }));
}

/** Os bancos com perfil de importação, sem repetir; `deFabrica` quando algum perfil dele é de fábrica. */
export function bancosDosPerfis(
  perfis: readonly PerfilImportacao[],
): { banco: string; deFabrica: boolean }[] {
  const bancos = new Map<string, boolean>();
  for (const p of perfis) bancos.set(p.banco, (bancos.get(p.banco) ?? false) || p.deFabrica);
  return [...bancos]
    .sort(([a], [b]) => a.localeCompare(b, "pt-BR"))
    .map(([banco, deFabrica]) => ({ banco, deFabrica }));
}

export function opcoesDeBanco(
  perfis: readonly PerfilImportacao[],
  atual: string | null,
): { valor: string; rotulo: string }[] {
  const bancos = bancosDosPerfis(perfis).map((b) => b.banco);
  if (atual !== null && !bancos.includes(atual)) bancos.push(atual);
  return [{ valor: "", rotulo: "Nenhum" }, ...bancos.map((b) => ({ valor: b, rotulo: b }))];
}

/** As contas que pagam a fatura de um cartão: ativas, comuns, na moeda dele (a regra do serviço). */
export const podePagar = (c: Conta, cartao: Pick<Conta, "id" | "moeda">): boolean =>
  c.ativa && c.tipo !== "cartao" && c.id !== cartao.id && c.moeda === cartao.moeda;

// ---------- Datas ----------

const SEMANA_CURTA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;
const SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;

function diaDaSemana(dia: string): number {
  const p = partesDoDia(dia);
  const d = new Date(0);
  d.setUTCFullYear(p.ano, p.mes - 1, p.dia);
  return d.getUTCDay();
}

/** "qui 3 dez": o fechamento e o vencimento da fatura. */
export function diaDaFatura(dia: string): string {
  const p = partesDoDia(dia);
  return `${SEMANA_CURTA[diaDaSemana(dia)]} ${p.dia} ${MESES[p.mes - 1]}`;
}

/** "seg 9/11": o dia em que a fatura foi paga. */
export function diaComBarra(dia: string): string {
  const p = partesDoDia(dia);
  return `${SEMANA_CURTA[diaDaSemana(dia)]} ${p.dia}/${p.mes}`;
}

/** "quarta, 25": o vencimento da fatura a pagar, na lista das contas. */
export function diaDoVencimento(dia: string): string {
  return `${SEMANA[diaDaSemana(dia)]}, ${partesDoDia(dia).dia}`;
}

/** "quarta": o dia da semana, na fala da Tula sobre a fatura a pagar. */
export const semanaDoDia = (dia: string): string => SEMANA[diaDaSemana(dia)] ?? "";

// ---------- Faturas ----------

/**
 * As faturas de um cartão como a tela as separa: a aberta da vez (a que fecha primeiro), as
 * fechadas com valor a pagar (a fechada sem compra, ou só com estorno, não cobra nada), a lista da coluna "Faturas" (a aberta e as que já fecharam, da mais nova para a
 * mais antiga) e as próximas, que já têm parcela marcada.
 */
export interface FaturasDoCartao {
  aberta: Fatura | null;
  aPagar: Fatura[];
  lista: Fatura[];
  proximas: Fatura[];
  /** A que a lista das contas mostra: a mais antiga a pagar ou, sem ela, a aberta. */
  daVez: Fatura | null;
}

export function separarFaturas(faturas: readonly Fatura[]): FaturasDoCartao {
  const abertas = faturas
    .filter((f) => f.estado === "aberta")
    .sort((a, b) => a.fechaEm.localeCompare(b.fechaEm));
  const aberta = abertas[0] ?? null;
  const aPagar = faturas.filter(cobra).sort((a, b) => a.fechaEm.localeCompare(b.fechaEm));
  const fechadas = faturas
    .filter((f) => f.estado !== "aberta")
    .sort((a, b) => b.fechaEm.localeCompare(a.fechaEm));
  return {
    aberta,
    aPagar,
    lista: aberta ? [aberta, ...fechadas] : fechadas,
    proximas: abertas.slice(1),
    daVez: aPagar[0] ?? aberta,
  };
}

/** O quanto a fatura cobra: o total dela é saída (negativo), e a tela mostra a quantia. */
export const quantiaDaFatura = (f: Pick<Fatura, "totalCentavos">): number => -f.totalCentavos;

/** A fechada que tem o que pagar: só ela tem "Pagar fatura" (o serviço recusa pagar o que não cobra). */
export const cobra = (f: Pick<Fatura, "estado" | "totalCentavos">): boolean =>
  f.estado === "fechada" && quantiaDaFatura(f) > 0;

/** O estado como a tela diz: a fechada sem valor fica "fechada", não "a pagar". */
export type EstadoNaTela = "aberta" | "aPagar" | "fechada" | "paga";

export const estadoNaTela = (f: Pick<Fatura, "estado" | "totalCentavos">): EstadoNaTela =>
  f.estado === "fechada" ? (cobra(f) ? "aPagar" : "fechada") : f.estado;

const somaDas = (faturas: readonly Fatura[]) => faturas.reduce((soma, f) => soma + quantiaDaFatura(f), 0);

/**
 * O limite do cartão: usado é o que está nas faturas ainda não pagas (a pagar, a aberta e as
 * próximas, com as parcelas futuras); disponível é o limite menos isso. `null` sem limite.
 */
export function limiteDoCartao(cartao: Pick<Conta, "limiteCentavos">, faturas: FaturasDoCartao) {
  if (cartao.limiteCentavos === null) return null;
  const aPagarCentavos = somaDas(faturas.aPagar);
  const abertaCentavos = faturas.aberta ? quantiaDaFatura(faturas.aberta) : 0;
  const proximasCentavos = somaDas(faturas.proximas);
  const usadoCentavos = aPagarCentavos + abertaCentavos + proximasCentavos;
  return {
    limiteCentavos: cartao.limiteCentavos,
    usadoCentavos,
    disponivelCentavos: cartao.limiteCentavos - usadoCentavos,
    aPagarCentavos,
    abertaCentavos,
    proximasCentavos,
  };
}

/** O pagamento de uma fatura paga: o lado que saiu da conta e o que entrou no cartão. */
export interface PagamentoDaFatura {
  saida: Lancamento | null;
  entrada: Lancamento;
}

/** O pagamento pelo detalhe do lado do cartão: o lançamento e o outro lado da transferência. */
export const pagamentoDoDetalhe = (d: DetalheLancamento): PagamentoDaFatura => ({
  saida: d.outroLado,
  entrada: d.lancamento,
});

// ---------- Leitura ----------

export interface DadosContas {
  /** Todas, as arquivadas também (`ativa: false`), como o serviço devolve. */
  contas: Conta[];
  /** As faturas de cada cartão ativo, da mais nova para a mais antiga. */
  faturas: ReadonlyMap<string, Fatura[]>;
  /** Os perfis de importação, para o "Banco do extrato"; vazio enquanto o serviço não os lista. */
  perfis: PerfilImportacao[];
  /** O instante do último extrato importado de cada conta; vazio enquanto o serviço não os lista. */
  extratos: ReadonlyMap<string, string>;
}

/**
 * As contas (com as arquivadas), as faturas de cada cartão, os perfis e o último extrato de cada
 * conta; recarrega com `financas.mudou`. Perfis e extratos são extras: se o serviço ainda não os
 * atende, a tela segue sem eles.
 */
export function useContas(canal: EstadoConexao): Leitura<DadosContas> {
  const [dados, setDados] = useState<DadosContas | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [versao, setVersao] = useState(0);
  const tentarDeNovo = useCallback(() => {
    setFalhou(false);
    setVersao((v) => v + 1);
  }, []);

  useEffect(() => ouvirFinancas(["contas", "faturas", "lancamentos"], () => setVersao((v) => v + 1)), []);

  useEffect(() => {
    if (canal !== "conectado") return;
    let vivo = true;
    (async () => {
      const contas = await servico.pedir("financas.contas", { todas: true });
      const cartoes = contas.filter((c) => c.tipo === "cartao" && c.ativa);
      const [faturas, perfis, importacoes] = await Promise.all([
        Promise.all(cartoes.map((c) => servico.pedir("financas.faturas", { contaId: c.id }))),
        servico.pedir("importacao.perfis").catch((): PerfilImportacao[] => []),
        servico.pedir("importacao.listar", { limite: 200 }).catch(() => []),
      ]);
      const extratos = new Map<string, string>();
      for (const i of importacoes) {
        if (i.contaId === null || i.estado !== "concluida") continue;
        const atual = extratos.get(i.contaId);
        if (atual === undefined || i.criadoEm > atual) extratos.set(i.contaId, i.criadoEm);
      }
      return {
        contas,
        faturas: new Map(cartoes.map((c, i) => [c.id, faturas[i] ?? []])),
        perfis,
        extratos,
      };
    })()
      .then((lidos) => {
        if (!vivo) return;
        setFalhou(false);
        setDados(lidos);
      })
      .catch(() => {
        if (vivo) setFalhou(true);
      });
    return () => {
      vivo = false;
    };
  }, [canal, versao]);

  if (dados) return { estado: "pronta", dados };
  if (falhou) return { estado: "falhou", tentarDeNovo };
  return { estado: "esperando" };
}

export interface DadosFatura {
  /** A fatura de que são os lançamentos. */
  faturaId: string;
  lancamentos: Lancamento[];
  categorias: Categoria[];
}

/** Quantos dias antes do fechamento a lista da fatura procura: o ciclo mais longo com folga. */
const DIAS_DO_CICLO = 92;

/**
 * Os lançamentos da fatura escolhida (os do cartão no ciclo dela, pela `faturaId` que o serviço
 * deu) e as categorias; recarrega com `financas.mudou`.
 */
export function useFatura(
  canal: EstadoConexao,
  fatura: Pick<Fatura, "id" | "contaId" | "fechaEm"> | null,
): Leitura<DadosFatura> {
  const [dados, setDados] = useState<DadosFatura | null>(null);
  const [falhou, setFalhou] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const tentarDeNovo = useCallback(() => {
    setFalhou(null);
    setVersao((v) => v + 1);
  }, []);
  useEffect(() => ouvirFinancas(["lancamentos", "faturas", "categorias"], () => setVersao((v) => v + 1)), []);

  const id = fatura?.id ?? null;
  const contaId = fatura?.contaId ?? null;
  const fechaEm = fatura?.fechaEm ?? null;
  useEffect(() => {
    if (canal !== "conectado" || id === null || contaId === null || fechaEm === null) return;
    let vivo = true;
    Promise.all([
      servico.pedir("financas.lancamentos", {
        contaId,
        inicio: somarDias(fechaEm, -DIAS_DO_CICLO),
        fim: fechaEm,
        limite: LIMITE_LISTA,
      }),
      servico.pedir("financas.categorias"),
    ])
      .then(([pagina, categorias]) => {
        if (!vivo) return;
        setFalhou(null);
        setDados({ faturaId: id, lancamentos: pagina.itens.filter((l) => l.faturaId === id), categorias });
      })
      .catch(() => {
        if (vivo) setFalhou(id);
      });
    return () => {
      vivo = false;
    };
  }, [canal, versao, id, contaId, fechaEm]);

  if (dados !== null && dados.faturaId === id) return { estado: "pronta", dados };
  if (falhou !== null && falhou === id) return { estado: "falhou", tentarDeNovo };
  return { estado: "esperando" };
}

/**
 * O pagamento de cada fatura paga da lista: o detalhe do lado do cartão (`pagamentoLancamentoId`)
 * com o outro lado da transferência, por fatura e não numa lista das transferências recentes, que
 * deixaria de fora o pagamento antigo. A que não chegou fica sem o "com a Cooperativa".
 */
export function usePagamentos(
  canal: EstadoConexao,
  faturas: readonly Fatura[],
): ReadonlyMap<string, PagamentoDaFatura> {
  const [pagamentos, setPagamentos] = useState<ReadonlyMap<string, PagamentoDaFatura>>(() => new Map());
  const [versao, setVersao] = useState(0);
  useEffect(() => ouvirFinancas(["lancamentos", "faturas"], () => setVersao((v) => v + 1)), []);

  const pedidos = faturas
    .filter((f) => f.estado === "paga" && f.pagamentoLancamentoId !== null)
    .map((f) => `${f.id}:${f.pagamentoLancamentoId}`)
    .join(",");
  useEffect(() => {
    if (canal !== "conectado" || pedidos === "") return;
    let vivo = true;
    const pares = pedidos.split(",").map((par) => par.split(":") as [string, string]);
    void Promise.all(
      pares.map(([faturaId, lancamentoId]) =>
        servico
          .pedir("financas.obterLancamento", { id: lancamentoId })
          .then((d): [string, PagamentoDaFatura] => [faturaId, pagamentoDoDetalhe(d)])
          .catch(() => null),
      ),
    ).then((lidos) => {
      if (vivo) setPagamentos(new Map(lidos.filter((l) => l !== null)));
    });
    return () => {
      vivo = false;
    };
  }, [canal, versao, pedidos]);

  return pagamentos;
}

/** Os avisos do mesmo instante (os dois lados do pagamento) viram uma recarga só. */
function ouvirFinancas(partes: readonly string[], recarregar: () => void): () => void {
  let pendente: ReturnType<typeof setTimeout> | null = null;
  const parar = servico.ouvir("financas.mudou", (mudanca) => {
    if (!mudanca.partes.some((p) => partes.includes(p))) return;
    if (pendente !== null) return;
    pendente = setTimeout(() => {
      pendente = null;
      recarregar();
    }, 0);
  });
  return () => {
    parar();
    if (pendente !== null) clearTimeout(pendente);
  };
}

/** Em real ou na moeda: o total das contas comuns ativas na moeda, sem os cartões. */
export function totalDasContas(contas: readonly Conta[], moeda: string = MOEDA_PADRAO) {
  const daMoeda = contas.filter((c) => c.ativa && c.tipo !== "cartao" && c.moeda === moeda);
  return { centavos: daMoeda.reduce((soma, c) => soma + c.saldoCentavos, 0), contas: daMoeda.length };
}
