import {
  CATEGORIA_TRANSFERENCIA,
  MOEDA_PADRAO,
  type Categoria,
  type Conta,
  type DetalheLancamento,
  type Fatura,
  type Lancamento,
  type PaginaLancamentos,
  type PedidoLancamentos,
  type ResumoMes,
  type TipoCategoria,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useCallback, useEffect, useState } from "react";
import { DADOS_AGENTES, eAgente, type Agente } from "../../componentes/personagem/agentes.ts";
import { servico } from "../../servico/conexao.ts";
import { hojeNoFuso, partesDoDia, relogioNoFuso, somarDias } from "../dia.ts";
import type { Leitura } from "../leitura.ts";

/**
 * Os lançamentos como a tela os mostra (AreaLancamentos.dc.html, DetalheLancamento.dc.html): o
 * mês, os grupos por dia, a origem de cada linha e os nomes de conta e categoria. A regra (parcelas,
 * fatura, resumo, orçamento) é do serviço; aqui só o texto e o agrupamento do que já veio.
 */

/** Quanto tempo o "Desfazer" fica depois de apagar, como o da captura. */
export const DESFAZER_APAGAR_MS = 10_000;
/** Lançamentos por página; "Carregar mais" pede mais uma, até o limite do canal. */
export const POR_PAGINA = 100;
export const LIMITE_LISTA = 500;
/** A busca vai ao serviço quando a pessoa para de digitar. */
export const ESPERA_BUSCA_MS = 300;

// ---------- Mês ----------

const NOMES_MES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
] as const;
const SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;
const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export const mesDoDia = (dia: string): string => dia.slice(0, 7);

/** "1 lançamento", "71 lançamentos". */
export const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;

/** O mês `delta` meses depois (ou antes) de `mes`, `AAAA-MM`. */
export function mesVizinho(mes: string, delta: number): string {
  const total = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1 + delta;
  const ano = Math.floor(total / 12);
  return `${String(ano).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** "novembro", para "em novembro" e "fatura de dezembro". */
export const nomeDoMes = (mes: string): string => NOMES_MES[Number(mes.slice(5, 7)) - 1] ?? mes;

/** "Novembro 2026", entre as setas do mês. */
export function tituloDoMes(mes: string): string {
  const nome = nomeDoMes(mes);
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} ${Number(mes.slice(0, 4))}`;
}

/** "12/11", o dia curto da origem e do detalhe. */
export function diaEMes(dia: string): string {
  const p = partesDoDia(dia);
  return `${String(p.dia).padStart(2, "0")}/${String(p.mes).padStart(2, "0")}`;
}

/** "12 nov", o dia da fatura. */
export function diaEMesCurto(dia: string): string {
  const p = partesDoDia(dia);
  return `${p.dia} ${MESES_CURTOS[p.mes - 1]}`;
}

/** O dia da semana de um `AAAA-MM-DD`, sem fuso. */
function semanaDoDia(dia: string): string {
  const p = partesDoDia(dia);
  const d = new Date(0);
  d.setUTCFullYear(p.ano, p.mes - 1, p.dia);
  return SEMANA[d.getUTCDay()] ?? "";
}

/** O nome do grupo: "Hoje, sábado 21", "Ontem, sexta 20", "Quinta, 12". */
export function nomeDoDia(dia: string, hoje: string): string {
  const semana = semanaDoDia(dia);
  const numero = partesDoDia(dia).dia;
  if (dia === hoje) return `Hoje, ${semana} ${numero}`;
  if (dia === somarDias(hoje, -1)) return `Ontem, ${semana} ${numero}`;
  return `${semana.charAt(0).toUpperCase()}${semana.slice(1)}, ${numero}`;
}

// ---------- Contas e categorias ----------

/** "Casa › Mercado": a categoria com a mãe, como no quadro. */
export function nomeDaCategoria(categorias: readonly Categoria[], id: string | null): string | null {
  if (id === null) return null;
  const categoria = categorias.find((c) => c.id === id);
  if (!categoria) return null;
  const mae = categoria.categoriaPaiId ? categorias.find((c) => c.id === categoria.categoriaPaiId) : null;
  return mae ? `${mae.nome} › ${categoria.nome}` : categoria.nome;
}

export interface Opcao {
  valor: string;
  rotulo: string;
}

/**
 * As categorias que um lançamento pode ter, mãe e logo abaixo as filhas, em ordem de nome: as de
 * gasto para saída, as de receita para entrada. A atual aparece sempre, mesmo arquivada ou de outro
 * tipo (o serviço aceita, como o estorno numa categoria de gasto), para a lista não mentir "sem
 * categoria"; `extras` entram também (a de transferência, no importado sem o outro lado).
 */
export function opcoesDeCategoria(
  categorias: readonly Categoria[],
  tipo: Exclude<TipoCategoria, "transferencia">,
  atual: string | null = null,
  extras: readonly string[] = [],
): Opcao[] {
  const vale = (c: Categoria) => c.id === atual || extras.includes(c.id) || (c.tipo === tipo && !c.arquivada);
  const porNome = (a: Categoria, b: Categoria) => a.nome.localeCompare(b.nome, "pt-BR");
  const maes = categorias.filter((c) => vale(c) && c.categoriaPaiId === null).sort(porNome);
  const opcoes: Opcao[] = [];
  for (const mae of maes) {
    opcoes.push({ valor: mae.id, rotulo: mae.nome });
    for (const filha of categorias.filter((c) => vale(c) && c.categoriaPaiId === mae.id).sort(porNome)) {
      opcoes.push({ valor: filha.id, rotulo: `${mae.nome} › ${filha.nome}` });
    }
  }
  // A filha cuja mãe não vale aqui (arquivada) ainda aparece, pelo nome completo.
  for (const solta of categorias.filter(
    (c) => vale(c) && c.categoriaPaiId !== null && !maes.some((m) => m.id === c.categoriaPaiId),
  )) {
    opcoes.push({ valor: solta.id, rotulo: nomeDaCategoria(categorias, solta.id) ?? solta.nome });
  }
  return opcoes;
}

/** As contas em que se lança: as ativas e, se for o caso, a atual arquivada. */
export function opcoesDeConta(contas: readonly Conta[], atual: string | null = null): Opcao[] {
  return contas.filter((c) => c.ativa || c.id === atual).map((c) => ({ valor: c.id, rotulo: c.nome }));
}

export const ehTransferencia = (l: Pick<Lancamento, "transferenciaId">): boolean =>
  l.transferenciaId !== null;

/**
 * As categorias do detalhe de um lançamento: as do sentido dele, a atual e, no importado sem o outro
 * lado ("Pix para minha poupança"), a de transferência, que o serviço só aceita nesse caso.
 */
export function opcoesDoLancamento(
  categorias: readonly Categoria[],
  l: Pick<Lancamento, "valorCentavos" | "categoriaId" | "importacaoId" | "transferenciaId">,
): Opcao[] {
  const importadoSemPar = l.importacaoId !== null && l.transferenciaId === null;
  const deTransferencia = importadoSemPar
    ? categorias.filter((c) => ehCategoriaDeTransferencia(c.id) && !c.arquivada).map((c) => c.id)
    : [];
  return opcoesDeCategoria(
    categorias,
    l.valorCentavos < 0 ? "gasto" : "receita",
    l.categoriaId,
    deTransferencia,
  );
}

// ---------- Linhas e grupos ----------

/** Uma linha da lista: a transferência com os dois lados na página vira uma linha só, a da saída. */
export interface LinhaDaLista {
  lancamento: Lancamento;
  outroLado: Lancamento | null;
}

export interface GrupoDoDia {
  dia: string;
  nome: string;
  /** Entradas menos saídas do dia em real, sem transferências; `null` sem nada para somar. */
  totalCentavos: number | null;
  linhas: LinhaDaLista[];
}

/**
 * A página em grupos por dia, do mais novo ao mais antigo (a ordem do serviço). O total do dia soma
 * o que está na tela, em real, fora do gasto e da receita o que o serviço também tira (ADR-0046): o
 * lado de uma transferência e o que está numa categoria do tipo transferência. Com a página cortada
 * (`completa` falso), o último dia pode estar pela metade e fica sem total.
 */
export function gruposPorDia(
  itens: readonly Lancamento[],
  hoje: string,
  categorias: readonly Categoria[] = [],
  completa = true,
): GrupoDoDia[] {
  const deTransferencia = new Set(categorias.filter((c) => c.tipo === "transferencia").map((c) => c.id));
  const porTransferencia = new Map<string, Lancamento[]>();
  for (const l of itens) {
    if (l.transferenciaId === null) continue;
    porTransferencia.set(l.transferenciaId, [...(porTransferencia.get(l.transferenciaId) ?? []), l]);
  }
  const grupos: GrupoDoDia[] = [];
  for (const l of itens) {
    let outroLado: Lancamento | null = null;
    if (l.transferenciaId !== null) {
      const lados = porTransferencia.get(l.transferenciaId) ?? [];
      outroLado = lados.find((x) => x.id !== l.id) ?? null;
      // Com os dois lados na página, a linha é a da saída.
      if (outroLado && l.valorCentavos > 0) continue;
    }
    let grupo = grupos.at(-1);
    if (grupo?.dia !== l.data) {
      grupo = { dia: l.data, nome: nomeDoDia(l.data, hoje), totalCentavos: null, linhas: [] };
      grupos.push(grupo);
    }
    grupo.linhas.push({ lancamento: l, outroLado });
    const foraDoTotal =
      l.transferenciaId !== null || (l.categoriaId !== null && deTransferencia.has(l.categoriaId));
    if (!foraDoTotal && l.moeda === MOEDA_PADRAO) {
      grupo.totalCentavos = (grupo.totalCentavos ?? 0) + l.valorCentavos;
    }
  }
  const ultimo = grupos.at(-1);
  if (!completa && ultimo) ultimo.totalCentavos = null;
  return grupos;
}

/** Quem lançou e de onde, embaixo da descrição: "importado hoje", "Tula · 09:40", "você · 10:05". */
export function origemDaLinha(
  l: Pick<Lancamento, "data" | "origem" | "agenteId" | "importacaoId" | "criadoEm">,
  fuso: string | null,
  agora: Date,
): { agente: Agente | null; texto: string } {
  const criado = relogioNoFuso(new Date(l.criadoEm), fuso);
  const hoje = hojeNoFuso(agora, fuso);
  if (l.importacaoId !== null || l.origem === "importacao") {
    const quando =
      criado.dia === hoje
        ? "hoje"
        : criado.dia === somarDias(hoje, -1)
          ? "ontem"
          : `em ${diaEMes(criado.dia)}`;
    return { agente: null, texto: `importado ${quando}` };
  }
  const quando = criado.dia === l.data ? criado.hora : `em ${diaEMes(criado.dia)}`;
  if (l.origem === "agente") {
    const agente = eAgente(l.agenteId) ? l.agenteId : null;
    return { agente, texto: `${agente ? DADOS_AGENTES[agente].nome : "um agente"} · ${quando}` };
  }
  if (l.origem === "conexao") return { agente: null, texto: `uma conexão · ${quando}` };
  return { agente: null, texto: `você · ${quando}` };
}

// ---------- Detalhe ----------

/**
 * O resumo da compra parcelada no detalhe: "Parcela 3 de 10", o total e o dia da compra (a primeira
 * parcela), quantas vieram antes, quantas estão numa fatura paga (no cartão; `null` fora dele) e o
 * que falta depois desta, somando as parcelas que o serviço devolveu.
 */
export function resumoDaCompra(
  atual: Lancamento,
  outras: readonly Lancamento[],
  faturas: readonly Pick<Fatura, "id" | "estado">[] = [],
) {
  const todas = [atual, ...outras].sort((a, b) => (a.parcelaNumero ?? 0) - (b.parcelaNumero ?? 0));
  const numero = atual.parcelaNumero ?? 1;
  const depois = todas.filter((p) => (p.parcelaNumero ?? 0) > numero);
  return {
    numero,
    total: atual.parcelaTotal ?? todas.length,
    compraCentavos: todas.reduce((soma, p) => soma + p.valorCentavos, 0),
    compraEm: todas[0]?.data ?? atual.data,
    antes: todas.filter((p) => (p.parcelaNumero ?? 0) < numero).length,
    pagas:
      atual.faturaId === null
        ? null
        : todas.filter((p) => faturas.some((f) => f.id === p.faturaId && f.estado === "paga")).length,
    faltam: depois.length,
    faltamCentavos: depois.reduce((soma, p) => soma + p.valorCentavos, 0),
  };
}

/** "fecha 3 dez, vence 10 dez". */
export const textoDaFatura = (f: Pick<Fatura, "fechaEm" | "venceEm">): string =>
  `fecha ${diaEMesCurto(f.fechaEm)}, vence ${diaEMesCurto(f.venceEm)}`;

/** O tipo no alto do detalhe: gasto, receita ou transferência. */
export function tipoDoLancamento(l: Pick<Lancamento, "valorCentavos" | "transferenciaId">): string {
  if (l.transferenciaId !== null) return "transferência";
  return l.valorCentavos < 0 ? "gasto" : "receita";
}

// ---------- Leitura ----------

export interface Filtro {
  mes: string;
  contaId: string | null;
  categoriaId: string | null;
  texto: string;
  semCategoria: boolean;
}

export const FILTRO_VAZIO: Omit<Filtro, "mes"> = {
  contaId: null,
  categoriaId: null,
  texto: "",
  semCategoria: false,
};

export const temFiltro = (f: Filtro): boolean =>
  f.contaId !== null || f.categoriaId !== null || f.texto.trim() !== "" || f.semCategoria;

/** O pedido da lista: só o que o filtro tem, como o contrato pede. */
export function pedidoDaLista(f: Filtro, limite: number): PedidoLancamentos {
  const texto = f.texto.trim();
  return {
    mes: f.mes,
    limite,
    ...(f.contaId ? { contaId: f.contaId } : {}),
    ...(f.semCategoria ? { semCategoria: true } : f.categoriaId ? { categoriaId: f.categoriaId } : {}),
    ...(texto ? { texto: texto.slice(0, 200) } : {}),
  };
}

export interface DadosLancamentos {
  contas: Conta[];
  categorias: Categoria[];
  resumo: ResumoMes;
  pagina: PaginaLancamentos;
  /** Quantos do mês estão sem categoria, até o limite do canal; `semCategoriaMais` diz que há mais. */
  semCategoria: number;
  semCategoriaMais: boolean;
}

/** O que identifica os dados de um filtro: trocar o mês ou o filtro pede dados novos. */
const chaveDoFiltro = (f: Filtro) =>
  JSON.stringify([f.mes, f.contaId, f.categoriaId, f.texto, f.semCategoria]);

/**
 * A lista do mês com o filtro, o resumo do mês, as contas, as categorias e quantos estão sem
 * categoria; recarrega com `financas.mudou`. `limite` cresce com o "Carregar mais". Os dados de
 * outro mês ou filtro não passam pelos deste: até os novos chegarem, a leitura espera (ou falhou,
 * com o "Tentar de novo"); `ultimos` são os que vieram por último, para os filtros continuarem na
 * tela enquanto isso.
 */
export function useLancamentos(
  canal: EstadoConexao,
  filtro: Filtro,
  limite: number,
): Leitura<DadosLancamentos> & { ultimos: DadosLancamentos | null } {
  const [lido, setLido] = useState<{ chave: string; dados: DadosLancamentos } | null>(null);
  const [falhou, setFalhou] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const tentarDeNovo = useCallback(() => {
    setFalhou(null);
    setVersao((v) => v + 1);
  }, []);
  const chave = chaveDoFiltro(filtro);

  useEffect(() => {
    let pendente: ReturnType<typeof setTimeout> | null = null;
    // Os avisos do mesmo instante (os dois lados da transferência) viram uma recarga só.
    const parar = servico.ouvir("financas.mudou", (mudanca) => {
      if (!mudanca.partes.some((p) => p === "lancamentos" || p === "contas" || p === "categorias")) return;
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

  const { mes, contaId, categoriaId, texto, semCategoria } = filtro;
  useEffect(() => {
    if (canal !== "conectado") return;
    let vivo = true;
    const atual = { mes, contaId, categoriaId, texto, semCategoria };
    const pedida = chaveDoFiltro(atual);
    Promise.all([
      servico.pedir("financas.contas", { todas: true }),
      servico.pedir("financas.categorias"),
      servico.pedir("financas.resumo", { mes }),
      servico.pedir("financas.lancamentos", pedidoDaLista(atual, limite)),
      servico.pedir("financas.lancamentos", { mes, semCategoria: true, limite: LIMITE_LISTA }),
    ])
      .then(([contas, categorias, resumo, pagina, semCat]) => {
        if (!vivo) return;
        setFalhou(null);
        setLido({
          chave: pedida,
          dados: {
            contas,
            categorias,
            resumo,
            pagina,
            semCategoria: semCat.itens.length,
            semCategoriaMais: semCat.proximo !== null,
          },
        });
      })
      .catch(() => {
        if (vivo) setFalhou(pedida);
      });
    return () => {
      vivo = false;
    };
  }, [canal, versao, mes, contaId, categoriaId, texto, semCategoria, limite]);

  const ultimos = lido?.dados ?? null;
  if (lido && lido.chave === chave) return { estado: "pronta", dados: lido.dados, ultimos };
  if (falhou === chave) return { estado: "falhou", tentarDeNovo, ultimos };
  return { estado: "esperando", ultimos };
}

/**
 * O fuso da configuração (o mesmo do serviço), para "hoje", a hora da origem e o mês aberto;
 * `null` até chegar, e aí vale o relógio do Windows.
 */
export function useFuso(canal: EstadoConexao): string | null {
  const [fuso, setFuso] = useState<string | null>(null);
  useEffect(() => servico.ouvir("config.mudou", (estado) => setFuso(estado.config.dia.fuso)), []);
  useEffect(() => {
    if (canal !== "conectado") return;
    let vivo = true;
    servico
      .pedir("config.obter")
      .then((estado) => {
        if (vivo) setFuso(estado.config.dia.fuso);
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [canal]);
  return fuso;
}

export interface DadosDetalhe {
  detalhe: DetalheLancamento;
  /** A fatura do cartão em que o lançamento está, quando está numa. */
  fatura: Fatura | null;
  /** As faturas do cartão (para saber quais parcelas já foram pagas); vazio fora do cartão. */
  faturas: Fatura[];
}

/**
 * O detalhe aberto: o lançamento com as parcelas, o outro lado e a importação, e a fatura do
 * cartão. Recarrega quando ele (ou o outro lado) muda; `null` quando saiu (foi para a Lixeira).
 */
export function useDetalhe(
  canal: EstadoConexao,
  id: string,
): { dados: DadosDetalhe | null; saiu: boolean; receber: (l: Lancamento) => void } {
  const [dados, setDados] = useState<DadosDetalhe | null>(null);
  const [saiu, setSaiu] = useState(false);
  const [versao, setVersao] = useState(0);

  useEffect(() => {
    return servico.ouvir("financas.mudou", (mudanca) => {
      if (mudanca.apagados.includes(id)) setSaiu(true);
      else if (mudanca.partes.includes("lancamentos") || mudanca.partes.includes("faturas")) {
        setVersao((v) => v + 1);
      }
    });
  }, [id]);

  useEffect(() => {
    if (canal !== "conectado") return;
    let vivo = true;
    servico
      .pedir("financas.obterLancamento", { id })
      .then(async (detalhe) => {
        const { faturaId, contaId } = detalhe.lancamento;
        const faturas =
          faturaId === null
            ? []
            : await servico.pedir("financas.faturas", { contaId }).catch((): Fatura[] => []);
        const fatura = faturas.find((f) => f.id === faturaId) ?? null;
        if (vivo) setDados({ detalhe, fatura, faturas });
      })
      .catch(() => {
        // Lançamento que não existe mais (apagado em outro lugar) fecha o detalhe.
        if (vivo) setSaiu(true);
      });
    return () => {
      vivo = false;
    };
  }, [canal, id, versao]);

  // O que volta de um pedido entra na hora, antes do aviso do serviço.
  const receber = useCallback(
    (l: Lancamento) =>
      setDados((atual) =>
        atual && atual.detalhe.lancamento.id === l.id
          ? { ...atual, detalhe: { ...atual.detalhe, lancamento: l } }
          : atual,
      ),
    [],
  );

  return { dados, saiu, receber };
}

/** A categoria semeada das transferências: não aparece como opção. */
export const ehCategoriaDeTransferencia = (id: string | null): boolean => id === CATEGORIA_TRANSFERENCIA;
