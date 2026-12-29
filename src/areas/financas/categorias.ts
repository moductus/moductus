import {
  CATEGORIA_TRANSFERENCIA,
  type Categoria,
  type Lancamento,
  type OrcamentoMes,
  type PropostaPendente,
  type RegraCategoria,
  type TipoCategoria,
  type TipoPadrao,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useCallback, useEffect, useState } from "react";
import { DADOS_AGENTES, eAgente, type Agente } from "../../componentes/personagem/agentes.ts";
import { servico } from "../../servico/conexao.ts";
import { hojeNoFuso, partesDoDia, relogioNoFuso, somarDias } from "../dia.ts";
import type { Leitura } from "../leitura.ts";
import { diaEMesCurto, LIMITE_LISTA, nomeDaCategoria } from "./lancamentos.ts";

/**
 * Categorias e regras como a tela as mostra (CategoriasRegras.dc.html): os grupos por tipo, a cor,
 * quantos lançamentos cada uma tem no mês, e de cada regra o que compara, quem criou e quantas vezes
 * valeu. Quem decide nome repetido, um nível só e a regex que serve é o serviço (ADR-0045).
 */

// ---------- Cores ----------

/** As oito cores de categoria do quadro, guardadas pela chave; o valor visual é do token. */
export const CORES_CATEGORIA = [
  { chave: "areia", nome: "Areia" },
  { chave: "azul", nome: "Azul" },
  { chave: "terra", nome: "Terra" },
  { chave: "verde", nome: "Verde" },
  { chave: "vermelho", nome: "Vermelho" },
  { chave: "musgo", nome: "Musgo" },
  { chave: "anil", nome: "Anil" },
  { chave: "cinza", nome: "Cinza" },
] as const;

/** A cor da categoria como variável de CSS; sem cor (ou uma que não é da paleta), a da interface. */
export function corDaCategoria(cor: string | null): string | undefined {
  return CORES_CATEGORIA.some((c) => c.chave === cor) ? `var(--categoria-${cor})` : undefined;
}

// ---------- Categorias ----------

export const NOMES_TIPO: Readonly<Record<TipoCategoria, string>> = {
  gasto: "Gasto",
  receita: "Receita",
  transferencia: "Transferência",
};

export const ehTransferenciaSemeada = (c: Pick<Categoria, "id">): boolean => c.id === CATEGORIA_TRANSFERENCIA;

/** "1 categoria", "9 categorias". */
const categoriasEm = (n: number) => `${n} ${n === 1 ? "categoria" : "categorias"}`;

export interface GrupoDeCategorias {
  tipo: TipoCategoria;
  nome: string;
  nota: string;
  itens: { categoria: Categoria; filha: boolean }[];
}

/**
 * Os grupos do quadro (Gasto, Receita, Transferência), cada mãe seguida das filhas na ordem do
 * serviço. As arquivadas só aparecem com `comArquivadas`; a filha de uma mãe arquivada aparece solta.
 */
export function gruposDeCategorias(
  categorias: readonly Categoria[],
  comArquivadas: boolean,
): GrupoDeCategorias[] {
  const visiveis = categorias.filter((c) => comArquivadas || !c.arquivada);
  const ids = new Set(visiveis.map((c) => c.id));
  return (["gasto", "receita", "transferencia"] as const)
    .map((tipo) => {
      const doTipo = visiveis.filter((c) => c.tipo === tipo);
      const itens = doTipo.map((c) => ({
        categoria: c,
        filha: c.categoriaPaiId !== null && ids.has(c.categoriaPaiId),
      }));
      return {
        tipo,
        nome: NOMES_TIPO[tipo],
        nota: tipo === "transferencia" ? "fora de gasto e receita" : categoriasEm(doTipo.length),
        itens,
      };
    })
    .filter((g) => g.itens.length > 0);
}

/** Quantos lançamentos do mês cada categoria tem; a mãe soma os dela e os das filhas. */
export function contagensDoMes(lancamentos: readonly Lancamento[], categorias: readonly Categoria[]) {
  const porId = new Map(categorias.map((c) => [c.id, c]));
  const contagens = new Map<string, number>();
  const somar = (id: string) => contagens.set(id, (contagens.get(id) ?? 0) + 1);
  for (const l of lancamentos) {
    if (l.categoriaId === null) continue;
    somar(l.categoriaId);
    const mae = porId.get(l.categoriaId)?.categoriaPaiId;
    if (mae) somar(mae);
  }
  return contagens;
}

/** As mães em que a categoria pode entrar: do mesmo tipo, sem mãe, vivas, nem ela mesma. */
export function maesPossiveis(categorias: readonly Categoria[], tipo: TipoCategoria, propria: string | null) {
  return categorias
    .filter((c) => c.tipo === tipo && c.categoriaPaiId === null && !c.arquivada && c.id !== propria)
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

// ---------- Regras ----------

export const NOMES_TIPO_PADRAO: Readonly<Record<TipoPadrao, string>> = {
  contem: "contém",
  comeca_com: "começa com",
  regex: "regex",
};

/** "valeu 23 vezes", "valeu 1 vez", "ainda não valeu". */
export function textoDasVezes(n: number): string {
  if (n === 0) return "ainda não valeu";
  return `valeu ${n} ${n === 1 ? "vez" : "vezes"}`;
}

/** "N lançamentos categorizados por elas", a soma do que as regras já categorizaram. */
export const lancamentosPorRegras = (regras: readonly RegraCategoria[]): number =>
  regras.reduce((soma, r) => soma + r.vezesAplicada, 0);

const SEMANA_CURTA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;

/** "hoje", "ontem", "em 8 out"; `comSemana` dá "em qui 8 out". */
export function quandoFoi(instante: string, fuso: string | null, agora: Date, comSemana = false): string {
  const dia = relogioNoFuso(new Date(instante), fuso).dia;
  const hoje = hojeNoFuso(agora, fuso);
  if (dia === hoje) return "hoje";
  if (dia === somarDias(hoje, -1)) return "ontem";
  if (!comSemana) return `em ${diaEMesCurto(dia)}`;
  const p = partesDoDia(dia);
  const semana = SEMANA_CURTA[new Date(Date.UTC(p.ano, p.mes - 1, p.dia)).getUTCDay()];
  return `em ${semana} ${diaEMesCurto(dia)}`;
}

/** Quem ensinou a regra: o agente (com a cabeça dele) ou você. */
export function quemCriou(r: Pick<RegraCategoria, "criadaPor" | "agenteId">): {
  agente: Agente | null;
  nome: string;
} {
  if (r.criadaPor === "usuario") return { agente: null, nome: "você" };
  const agente = eAgente(r.agenteId) ? r.agenteId : "tula";
  return { agente, nome: DADOS_AGENTES[agente].nome };
}

/** "Tula criou em 8 out", "você criou ontem". */
export function origemDaRegra(r: RegraCategoria, fuso: string | null, agora: Date): string {
  return `${quemCriou(r).nome} criou ${quandoFoi(r.criadoEm, fuso, agora)}`;
}

/** As regras que mandam para a categoria (ou para as filhas dela). */
export function regrasDaCategoria(
  regras: readonly RegraCategoria[],
  categorias: readonly Categoria[],
  id: string,
): RegraCategoria[] {
  const filhas = new Set(categorias.filter((c) => c.categoriaPaiId === id).map((c) => c.id));
  return regras.filter((r) => r.categoriaId === id || filhas.has(r.categoriaId));
}

/** Sem acento e em caixa alta, como o serviço compara a descrição com o padrão. */
/** Como o serviço compara (normalizarTexto): sem acento, em maiúsculas e com os espaços colapsados. */
const normalizar = (texto: string) =>
  texto.normalize("NFD").replace(/\p{M}/gu, "").toLocaleUpperCase("pt-BR").replace(/\s+/g, " ").trim();

/**
 * Os lançamentos em que o padrão bate, da busca por texto (que acha "contém"): o "começa com" ainda
 * confere o começo. A regex não tem busca no canal e fica sem exemplos.
 */
export function bateComARegra(r: Pick<RegraCategoria, "padrao" | "tipoPadrao">, l: Lancamento): boolean {
  const padrao = normalizar(r.padrao);
  const descricoes = [l.descricaoOriginal, l.descricao]
    .filter((d): d is string => d !== null)
    .map(normalizar);
  if (r.tipoPadrao === "comeca_com") return descricoes.some((d) => d.startsWith(padrao));
  return descricoes.some((d) => d.includes(padrao));
}

// ---------- Leitura ----------

export interface DadosCategorias {
  categorias: Categoria[];
  regras: RegraCategoria[];
  /** As propostas de regra que esperam resposta; vazias quando o serviço não respondeu. */
  propostas: PropostaPendente[];
  orcamento: OrcamentoMes;
  /** Quantos lançamentos cada categoria tem no mês; `null` quando o mês passa do que o canal lista. */
  contagens: Map<string, number> | null;
}

/**
 * Categorias, regras, as propostas de regra, o orçamento do mês (o limite que aparece na categoria)
 * e os lançamentos do mês para as contagens; recarrega com `financas.mudou` dessas partes.
 */
export function useCategorias(canal: EstadoConexao, mes: string): Leitura<DadosCategorias> {
  const [dados, setDados] = useState<DadosCategorias | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [versao, setVersao] = useState(0);
  const tentarDeNovo = useCallback(() => {
    setFalhou(false);
    setVersao((v) => v + 1);
  }, []);

  useEffect(() => {
    let pendente: ReturnType<typeof setTimeout> | null = null;
    const parar = servico.ouvir("financas.mudou", (mudanca) => {
      const partes = ["categorias", "regras", "lancamentos", "orcamento"] as const;
      if (!mudanca.partes.some((p) => (partes as readonly string[]).includes(p))) return;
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
      servico.pedir("financas.categorias"),
      servico.pedir("financas.regras"),
      servico.pedir("financas.orcamento", { mes }),
      servico.pedir("financas.lancamentos", { mes, limite: LIMITE_LISTA }),
      servico.pedir("financas.propostasRegra").catch((): PropostaPendente[] => []),
    ])
      .then(([categorias, regras, orcamento, pagina, propostas]) => {
        if (!vivo) return;
        setFalhou(false);
        setDados({
          categorias,
          regras,
          propostas,
          orcamento,
          contagens: pagina.proximo === null ? contagensDoMes(pagina.itens, categorias) : null,
        });
      })
      .catch(() => {
        if (vivo) setFalhou(true);
      });
    return () => {
      vivo = false;
    };
  }, [canal, versao, mes]);

  if (dados) return { estado: "pronta", dados };
  if (falhou) return { estado: "falhou", tentarDeNovo };
  return { estado: "esperando" };
}

/**
 * Até três lançamentos em que a regra vale, os mais recentes, para o "Onde a regra vale": a busca
 * pelo padrão na categoria da regra. `null` na regex (sem busca no canal) e enquanto chega.
 */
export function useExemplos(
  canal: EstadoConexao,
  regra: Pick<RegraCategoria, "padrao" | "tipoPadrao" | "categoriaId"> | null,
): Lancamento[] | null {
  const [lido, setLido] = useState<{ chave: string; itens: Lancamento[] } | null>(null);
  const padrao = regra?.padrao ?? null;
  const tipo = regra?.tipoPadrao ?? null;
  const categoriaId = regra?.categoriaId ?? null;
  const chave = `${padrao}|${tipo}|${categoriaId}`;
  useEffect(() => {
    if (canal !== "conectado" || padrao === null || tipo === null || tipo === "regex" || !categoriaId) return;
    let vivo = true;
    servico
      .pedir("financas.lancamentos", { texto: padrao, categoriaId, limite: 20 })
      .then((pagina) => {
        if (!vivo) return;
        const itens = pagina.itens.filter((l) => bateComARegra({ padrao, tipoPadrao: tipo }, l)).slice(0, 3);
        setLido({ chave: `${padrao}|${tipo}|${categoriaId}`, itens });
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [canal, padrao, tipo, categoriaId]);
  return lido && lido.chave === chave ? lido.itens : null;
}

/** O nome da categoria da regra ("Casa › Mercado"), ou um aviso se ela saiu. */
export const nomeDoDestino = (categorias: readonly Categoria[], id: string): string =>
  nomeDaCategoria(categorias, id) ?? "categoria que saiu";
