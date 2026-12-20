import {
  MOEDA_PADRAO,
  type Categoria,
  type Conta,
  type Recorrente,
  type SugestaoRecorrente,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useCallback, useEffect, useState } from "react";
import { servico } from "../../servico/conexao.ts";
import {
  diaDoCalendario,
  diasEntre,
  ehDiaDoCalendario,
  formatarRepeticao,
  MESES,
  partesDoDia,
  somarDias,
} from "../dia.ts";
import type { Leitura } from "../leitura.ts";
import { corDaCategoria } from "./categorias.ts";
import { nomeDaCategoria } from "./lancamentos.ts";

/**
 * As recorrentes como a tela as mostra (Recorrentes.dc.html): os grupos pela próxima data, os três
 * números do alto, o texto de cada linha e a regra do formulário. A próxima data, a pausa e a
 * detecção são do serviço (ADR-0046); aqui só o texto e a soma do que já veio. Provisório: o "por
 * mês, estimado" e as próximas datas do formulário novo passam a vir do serviço quando houver o canal
 * (registrado no commit); até lá ficam isolados neste arquivo, pelas regras do relógio do dia.
 */

/** "Nos próximos 7 dias": de hoje até seis dias depois. */
export const DIAS_PROXIMOS = 7;
/** Quantas datas a prévia do formulário novo mostra. */
export const DATAS_NA_PREVIA = 3;

const SEMANA_CURTA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;
const DIAS_RRULE = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

/** O dia da semana de um `AAAA-MM-DD`, 0 é domingo. */
function semanaDoDia(dia: string): number {
  const p = partesDoDia(dia);
  const d = new Date(0);
  d.setUTCFullYear(p.ano, p.mes - 1, p.dia);
  return d.getUTCDay();
}

/** "ter 15 dez", a data da linha e do detalhe; com o ano quando não é o de `hoje`. */
export function diaDaRecorrente(dia: string, hoje: string): string {
  const p = partesDoDia(dia);
  const texto = `${SEMANA_CURTA[semanaDoDia(dia)]} ${p.dia} ${MESES[p.mes - 1]}`;
  return p.ano === partesDoDia(hoje).ano ? texto : `${texto} ${p.ano}`;
}

/** A nota embaixo da data, perto de hoje: "hoje", "amanhã", "em 3 dias". */
export function notaDaProxima(dia: string, hoje: string): string {
  const dias = diasEntre(hoje, dia);
  if (dias === 0) return "hoje";
  if (dias === 1) return "amanhã";
  if (dias > 1 && dias < DIAS_PROXIMOS) return `em ${dias} dias`;
  return "";
}

/** "mensal", "semanal", "anual" na linha; o que foge disso, a regra em poucas palavras. */
export function frequenciaNaLinha(regra: string): string {
  const forma = formaDaRegra(regra, null);
  if (forma.repete === "mes") return "mensal";
  if (forma.repete === "semana") return "semanal";
  if (forma.repete === "ano") return "anual";
  return formatarRepeticao(regra);
}

/** "Todo mês, no dia 10", "Toda semana, na terça", "Todo ano" ou a regra em poucas palavras. */
export function repeticaoPorExtenso(regra: string, proxima: string | null): string {
  const forma = formaDaRegra(regra, proxima);
  if (forma.repete === "mes") return `Todo mês, no dia ${forma.dia}`;
  if (forma.repete === "semana")
    return proxima ? `Toda semana, ${SEMANA_LONGA[semanaDoDia(proxima)]}` : "Toda semana";
  if (forma.repete === "ano") return "Todo ano";
  const curta = formatarRepeticao(regra);
  return `${curta.charAt(0).toUpperCase()}${curta.slice(1)}`;
}

const SEMANA_LONGA = [
  "no domingo",
  "na segunda",
  "na terça",
  "na quarta",
  "na quinta",
  "na sexta",
  "no sábado",
];

// ---------- A regra do formulário ----------

export type Repete = "mes" | "semana" | "ano";

/**
 * A regra como o formulário a mostra: todo mês num dia (o 31 é o último dia do mês, como a detecção
 * grava), toda semana ou todo ano; a que vem de outro lugar (uma ferramenta) é "outra" e fica como está.
 */
export type FormaDaRegra = { repete: Repete; dia: number } | { repete: "outra"; dia: null };

export function formaDaRegra(regra: string, proxima: string | null): FormaDaRegra {
  const partes = regra
    .replace(/^RRULE:/i, "")
    .trim()
    .toUpperCase();
  const noDia = /^FREQ=MONTHLY;BYMONTHDAY=(-1|\d{1,2})$/.exec(partes);
  if (noDia) {
    const dia = Number(noDia[1]);
    if (dia === -1) return { repete: "mes", dia: 31 };
    if (dia >= 1 && dia <= 31) return { repete: "mes", dia };
  }
  const diaDaProxima = proxima ? partesDoDia(proxima).dia : 1;
  if (partes === "FREQ=MONTHLY") return { repete: "mes", dia: diaDaProxima };
  if (/^FREQ=WEEKLY(;BYDAY=(SU|MO|TU|WE|TH|FR|SA))?$/.test(partes))
    return { repete: "semana", dia: diaDaProxima };
  if (partes === "FREQ=YEARLY") return { repete: "ano", dia: diaDaProxima };
  return { repete: "outra", dia: null };
}

/**
 * A RRULE que o formulário grava. Todo mês no dia 31 é o último dia (`BYMONTHDAY=-1`), como a
 * detecção grava; nos dias 29 e 30, o mês sem o dia fica sem data, como no relógio do dia. Toda
 * semana leva o dia da semana de `base` (o "Começa em", ou a próxima data ao editar), para trocar a
 * regra não levar a recorrente para o dia de hoje.
 */
export function regraDoFormulario(repete: Repete, dia: number, base: string): string {
  if (repete === "mes") return dia >= 31 ? "FREQ=MONTHLY;BYMONTHDAY=-1" : `FREQ=MONTHLY;BYMONTHDAY=${dia}`;
  if (repete === "semana") return `FREQ=WEEKLY;BYDAY=${DIAS_RRULE[semanaDoDia(base)]}`;
  return "FREQ=YEARLY";
}

/** O que a nota do "No dia" diz sobre o mês que não tem o dia. */
export function notaDoDia(dia: number): string | null {
  if (dia >= 31) return "Em mês sem o dia 31, vale o último.";
  if (dia >= 29) return `Em mês sem o dia ${dia}, não tem data.`;
  return null;
}

/** O dia do mês digitado, de 1 a 31; o resto não vale. */
export function lerDiaDoMes(texto: string): number | null {
  if (!/^\d{1,2}$/.test(texto.trim())) return null;
  const dia = Number(texto);
  return dia >= 1 && dia <= 31 ? dia : null;
}

/**
 * As primeiras datas da regra do formulário a partir de `comeca` (ela incluída), como o serviço as
 * conta: todo mês no dia (o mês sem o dia fica sem data, e o 31 é o último dia), toda semana a partir
 * do começo, todo ano no mesmo dia (o 29/02 só nos anos bissextos). Provisório até o serviço
 * mostrar as datas de uma regra antes de criar.
 */
export function proximasDatas(
  repete: Repete,
  dia: number,
  comeca: string,
  quantas = DATAS_NA_PREVIA,
): string[] {
  const datas: string[] = [];
  const inicio = partesDoDia(comeca);
  if (repete === "semana") {
    for (let i = 0; i < quantas; i++) datas.push(somarDias(comeca, 7 * i));
    return datas;
  }
  if (repete === "ano") {
    for (let ano = inicio.ano; datas.length < quantas && ano < inicio.ano + 8 * quantas; ano++) {
      if (ehDiaDoCalendario(ano, inicio.mes, inicio.dia))
        datas.push(diaDoCalendario(ano, inicio.mes, inicio.dia));
    }
    return datas;
  }
  for (let i = 0; datas.length < quantas && i < 24; i++) {
    const total = inicio.ano * 12 + inicio.mes - 1 + i;
    const ano = Math.floor(total / 12);
    const mes = (total % 12) + 1;
    const diasNoMes = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
    const noMes = dia >= 31 ? diasNoMes : dia;
    if (noMes > diasNoMes) continue;
    const data = diaDoCalendario(ano, mes, noMes);
    if (data >= comeca) datas.push(data);
  }
  return datas;
}

// ---------- A lista ----------

const ehSaidaEmReal = (r: Recorrente, contas: readonly Conta[]) =>
  r.valorCentavos < 0 && moedaDaRecorrente(r, contas) === MOEDA_PADRAO;

/** A moeda é a da conta; sem conta, real. */
export function moedaDaRecorrente(r: Pick<Recorrente, "contaId">, contas: readonly Conta[]): string {
  return contas.find((c) => c.id === r.contaId)?.moeda ?? MOEDA_PADRAO;
}

export interface GruposRecorrentes {
  proximas: Recorrente[];
  depois: Recorrente[];
  pausadas: Recorrente[];
  /** As saídas em real de cada grupo, sem sinal. */
  totalProximas: number;
  totalDepois: number;
}

/**
 * A lista pela próxima data, como o serviço ordena: as ativas que vencem de hoje até seis dias depois,
 * as outras ativas (a sem data no fim) e as pausadas.
 */
export function gruposDasRecorrentes(
  recorrentes: readonly Recorrente[],
  contas: readonly Conta[],
  hoje: string,
): GruposRecorrentes {
  const limite = somarDias(hoje, DIAS_PROXIMOS - 1);
  const proximas = recorrentes.filter((r) => r.ativa && r.proximaEm !== null && r.proximaEm <= limite);
  const depois = recorrentes.filter((r) => r.ativa && !proximas.includes(r));
  const pausadas = recorrentes.filter((r) => !r.ativa);
  const soma = (lista: readonly Recorrente[]) =>
    lista.filter((r) => ehSaidaEmReal(r, contas)).reduce((t, r) => t - r.valorCentavos, 0);
  return { proximas, depois, pausadas, totalProximas: soma(proximas), totalDepois: soma(depois) };
}

/**
 * Quantas vezes por mês a regra cai, para o "por mês, estimado": todo mês 1, toda semana 52 em 12,
 * todo ano 1 em 12, todo dia 365 em 12, com o intervalo dividindo. Provisório até o serviço somar.
 */
function vezesPorMes(regra: string): number {
  const pares = new Map(
    regra
      .replace(/^RRULE:/i, "")
      .split(";")
      .map((p) => p.split("=") as [string, string | undefined])
      .map(([k, v]) => [k.trim().toUpperCase(), (v ?? "").trim().toUpperCase()]),
  );
  const intervalo = Number(pares.get("INTERVAL") ?? "1") || 1;
  const dias = (pares.get("BYDAY") ?? "").split(",").filter(Boolean).length || 1;
  const noMes = (pares.get("BYMONTHDAY") ?? "").split(",").filter(Boolean).length || 1;
  switch (pares.get("FREQ")) {
    case "DAILY":
      return 365 / 12 / intervalo;
    case "WEEKLY":
      return (52 * dias) / 12 / intervalo;
    case "MONTHLY":
      return noMes / intervalo;
    case "YEARLY":
      return 1 / 12 / intervalo;
    default:
      return 1;
  }
}

/** Os três números do alto: o estimado por mês das ativas, o que vence em 7 dias e as sugestões. */
export interface NumerosRecorrentes {
  porMesCentavos: number;
  ativas: number;
  proximasCentavos: number;
  primeira: Recorrente | null;
  sugeridasCentavos: number;
  sugestoes: number;
}

export function numerosDasRecorrentes(
  recorrentes: readonly Recorrente[],
  sugestoes: readonly SugestaoRecorrente[],
  contas: readonly Conta[],
  hoje: string,
): NumerosRecorrentes {
  const grupos = gruposDasRecorrentes(recorrentes, contas, hoje);
  const ativas = recorrentes.filter((r) => r.ativa);
  // A ativa cuja regra não tem mais datas não cai em mês nenhum.
  const porMes = ativas
    .filter((r) => r.proximaEm !== null && ehSaidaEmReal(r, contas))
    .reduce((t, r) => t - r.valorCentavos * vezesPorMes(r.regra), 0);
  return {
    porMesCentavos: Math.round(porMes),
    ativas: ativas.length,
    proximasCentavos: grupos.totalProximas,
    primeira: grupos.proximas[0] ?? null,
    sugeridasCentavos: sugestoes
      .filter((s) => s.valorCentavos < 0 && moedaDaRecorrente(s, contas) === MOEDA_PADRAO)
      .reduce((t, s) => t - s.valorCentavos, 0),
    sugestoes: sugestoes.length,
  };
}

/** A cor da linha: a da categoria ou, na filha sem cor, a da mãe. */
export function corDaRecorrente(categorias: readonly Categoria[], id: string | null): string | undefined {
  const categoria = categorias.find((c) => c.id === id);
  if (!categoria) return undefined;
  const mae = categorias.find((c) => c.id === categoria.categoriaPaiId);
  return corDaCategoria(categoria.cor) ?? (mae ? corDaCategoria(mae.cor) : undefined);
}

/** "Casa › Contas · Cooperativa · mensal": a categoria, a conta e a frequência, o que houver. */
export function partesDaLinha(
  r: Pick<Recorrente, "categoriaId" | "contaId" | "regra">,
  categorias: readonly Categoria[],
  contas: readonly Conta[],
): { categoria: string | null; conta: string | null; frequencia: string } {
  return {
    categoria: nomeDaCategoria(categorias, r.categoriaId),
    conta: contas.find((c) => c.id === r.contaId)?.nome ?? null,
    frequencia: frequenciaNaLinha(r.regra),
  };
}

/** "12/09, 12/10 e 12/11": as vezes em que a sugestão apareceu. */
export function vezesVistas(datas: readonly string[]): string {
  const curtas = datas.map((d) => {
    const p = partesDoDia(d);
    return `${String(p.dia).padStart(2, "0")}/${String(p.mes).padStart(2, "0")}`;
  });
  if (curtas.length <= 1) return curtas.join("");
  return `${curtas.slice(0, -1).join(", ")} e ${curtas.at(-1)}`;
}

// ---------- Leitura ----------

export interface DadosRecorrentes {
  recorrentes: Recorrente[];
  /** `null`: o serviço não respondeu as sugestões, e a faixa da Tula fica fora em vez de mentir. */
  sugestoes: SugestaoRecorrente[] | null;
  contas: Conta[];
  categorias: Categoria[];
}

const PARTES = new Set(["recorrentes", "contas", "categorias", "lancamentos"]);

/**
 * As recorrentes, as sugestões da Tula, as contas (com as arquivadas, para o nome) e as categorias.
 * Recarrega com `financas.mudou`: um lançamento novo pode virar sugestão.
 */
export function useRecorrentes(
  canal: EstadoConexao,
): Leitura<DadosRecorrentes> & { ultimos: DadosRecorrentes | null } {
  const [dados, setDados] = useState<DadosRecorrentes | null>(null);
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
      servico.pedir("financas.recorrentes"),
      servico.pedir("financas.sugestoesRecorrentes").catch(() => null),
      servico.pedir("financas.contas", { todas: true }),
      servico.pedir("financas.categorias"),
    ])
      .then(([recorrentes, sugestoes, contas, categorias]) => {
        if (!vivo) return;
        setFalhou(false);
        setDados({ recorrentes, sugestoes, contas, categorias });
      })
      .catch(() => {
        if (vivo) setFalhou(true);
      });
    return () => {
      vivo = false;
    };
  }, [canal, versao]);

  // Depois da primeira leitura, a lista fica na tela enquanto a nova chega.
  if (dados) return { estado: "pronta", dados, ultimos: dados };
  if (falhou) return { estado: "falhou", tentarDeNovo, ultimos: dados };
  return { estado: "esperando", ultimos: dados };
}
