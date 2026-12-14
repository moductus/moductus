import type {
  Categoria,
  LinhaOrcamento,
  OrcamentoMes,
  PedidoRemanejar,
  Remanejamento,
  ResumoMes,
  SituacaoOrcamento,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useCallback, useEffect, useState } from "react";
import type { TomProgresso } from "../../componentes/Progresso.tsx";
import { servico } from "../../servico/conexao.ts";
import { partesDoDia } from "../dia.ts";
import type { Leitura } from "../leitura.ts";
import { mesVizinho, nomeDaCategoria } from "./lancamentos.ts";

/**
 * O orçamento como a tela o mostra (OrcamentoEditar.dc.html): as linhas do mês com a mãe somando as
 * filhas, o que está fora do orçamento, a sugestão de remanejar e o pedido de remanejar que o painel
 * e a área mandam igual. O limite, o gasto, o percentual e a situação de cada linha são do serviço
 * (ADR-0046); aqui só o agrupamento e o texto do que já veio.
 */

// ---------- Linhas ----------

/** O que a coluna "Já foi" diz embaixo do número: passou, no limite, no alerta ou o que sobra. */
export type EstadoDaLinha =
  | { tipo: "passou"; centavos: number }
  | { tipo: "no-limite" }
  | { tipo: "alerta"; percentual: number; alerta: number }
  | { tipo: "sobram"; centavos: number };

export interface LinhaDaTela {
  categoriaId: string;
  /** O nome na linha ("Mercado"); a filha vem recuada embaixo da mãe. */
  nome: string;
  /** "Casa › Mercado", para o rótulo do campo e os textos. */
  nomeCompleto: string;
  cor: string | null;
  filha: boolean;
  /** A linha do serviço; vazia na mãe sem limite próprio, que só soma as filhas com limite. */
  linha: LinhaOrcamento | null;
  limiteCentavos: number;
  gastoCentavos: number;
  percentual: number;
  situacao: SituacaoOrcamento;
  estado: EstadoDaLinha;
}

/** O texto da situação a partir do que o serviço calculou: o limite cheio é "no limite", sem alerta. */
export function estadoDaLinha(
  l: Pick<LinhaOrcamento, "sobraCentavos" | "situacao" | "percentual" | "alertaPercentual">,
): EstadoDaLinha {
  if (l.situacao === "estourado") return { tipo: "passou", centavos: -l.sobraCentavos };
  if (l.sobraCentavos === 0) return { tipo: "no-limite" };
  if (l.situacao === "alerta")
    return { tipo: "alerta", percentual: l.percentual, alerta: l.alertaPercentual };
  return { tipo: "sobram", centavos: l.sobraCentavos };
}

/**
 * As linhas na ordem do serviço (a mãe e logo abaixo as filhas). A filha com limite cuja mãe não
 * tem limite ganha a mãe por cima, somando os limites e os gastos das filhas com limite, como o total
 * do mês soma (o quadro: "Casa · soma R$ 2.800"); essa linha não se edita.
 */
export function linhasDaTela(orcamento: OrcamentoMes, categorias: readonly Categoria[]): LinhaDaTela[] {
  const porId = new Map(categorias.map((c) => [c.id, c]));
  const comLimite = new Set(orcamento.linhas.map((l) => l.categoriaId));
  const linhas: LinhaDaTela[] = [];
  const somadas = new Set<string>();
  for (const l of orcamento.linhas) {
    const categoria = porId.get(l.categoriaId);
    const maeId = categoria?.categoriaPaiId ?? null;
    if (maeId !== null && !comLimite.has(maeId) && !somadas.has(maeId)) {
      somadas.add(maeId);
      linhas.push(somaDaMae(maeId, orcamento.linhas, porId));
    }
    linhas.push({
      categoriaId: l.categoriaId,
      nome: categoria?.nome ?? "Categoria",
      nomeCompleto: nomeDaCategoria(categorias, l.categoriaId) ?? categoria?.nome ?? "Categoria",
      cor: categoria?.cor ?? (maeId ? (porId.get(maeId)?.cor ?? null) : null),
      filha: maeId !== null,
      linha: l,
      limiteCentavos: l.limiteCentavos,
      gastoCentavos: l.gastoCentavos,
      percentual: l.percentual,
      situacao: l.situacao,
      estado: estadoDaLinha(l),
    });
  }
  return linhas;
}

function somaDaMae(
  maeId: string,
  todas: readonly LinhaOrcamento[],
  porId: ReadonlyMap<string, Categoria>,
): LinhaDaTela {
  const filhas = todas.filter((l) => porId.get(l.categoriaId)?.categoriaPaiId === maeId);
  const limite = filhas.reduce((soma, l) => soma + l.limiteCentavos, 0);
  const gasto = filhas.reduce((soma, l) => soma + l.gastoCentavos, 0);
  const mae = porId.get(maeId);
  const sobra = limite - gasto;
  return {
    categoriaId: maeId,
    nome: mae?.nome ?? "Categoria",
    nomeCompleto: mae?.nome ?? "Categoria",
    cor: mae?.cor ?? null,
    filha: false,
    linha: null,
    limiteCentavos: limite,
    gastoCentavos: gasto,
    percentual: limite === 0 ? (gasto > 0 ? 100 : 0) : Math.round((gasto * 100) / limite),
    situacao: gasto > limite ? "estourado" : "ok",
    estado:
      gasto > limite
        ? { tipo: "passou", centavos: -sobra }
        : sobra === 0
          ? { tipo: "no-limite" }
          : { tipo: "sobram", centavos: sobra },
  };
}

// ---------- Fora do orçamento ----------

export interface SemLimite {
  nomes: string[];
  gastoCentavos: number;
}

/**
 * As categorias de gasto com saída no mês e sem limite nenhum (nem a delas, nem a da mãe): a mãe sem
 * filha com limite entra inteira; com filha com limite, entram as filhas sem limite e o que foi
 * direto na mãe. O gasto é o do resumo do mês (a mãe soma as filhas), sem contar duas vezes.
 */
export function semLimite(
  orcamento: OrcamentoMes,
  categorias: readonly Categoria[],
  resumo: ResumoMes,
): SemLimite {
  const comLimite = new Set(orcamento.linhas.map((l) => l.categoriaId));
  const gasto = (id: string) => resumo.porCategoria.find((g) => g.categoriaId === id)?.gastoCentavos ?? 0;
  const itens: { nome: string; gasto: number }[] = [];
  for (const mae of categorias.filter((c) => c.tipo === "gasto" && c.categoriaPaiId === null)) {
    if (comLimite.has(mae.id)) continue;
    const filhas = categorias.filter((c) => c.categoriaPaiId === mae.id);
    if (!filhas.some((f) => comLimite.has(f.id))) {
      itens.push({ nome: mae.nome, gasto: gasto(mae.id) });
      continue;
    }
    for (const f of filhas.filter((f) => !comLimite.has(f.id))) {
      itens.push({ nome: `${mae.nome} › ${f.nome}`, gasto: gasto(f.id) });
    }
    itens.push({ nome: mae.nome, gasto: gasto(mae.id) - filhas.reduce((s, f) => s + gasto(f.id), 0) });
  }
  const comGasto = itens.filter((i) => i.gasto > 0);
  return { nomes: comGasto.map((i) => i.nome), gastoCentavos: comGasto.reduce((s, i) => s + i.gasto, 0) };
}

/** "Educação, Presentes e Pets". */
export function listaDeNomes(nomes: readonly string[]): string {
  if (nomes.length <= 1) return nomes.join("");
  return `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)}`;
}

// ---------- Remanejar ----------

/**
 * A categoria que pode entrar num remanejamento sem mudar o total do mês: tem limite e a mãe dela
 * não tem (a filha cuja mãe tem limite já conta no limite da mãe). O serviço confere de novo.
 */
function remanejavel(l: LinhaOrcamento, porId: ReadonlyMap<string, Categoria>, comLimite: Set<string>) {
  const mae = porId.get(l.categoriaId)?.categoriaPaiId ?? null;
  return mae === null || !comLimite.has(mae);
}

const parentes = (a: string, b: string, porId: ReadonlyMap<string, Categoria>) =>
  porId.get(a)?.categoriaPaiId === b || porId.get(b)?.categoriaPaiId === a;

/** A fala da Tula: quem passou, de onde sai e quanto. */
export interface Sugestao {
  pedido: PedidoRemanejar;
  /** Quanto a que recebe passou do limite. */
  passouCentavos: number;
  /** Quanto sobra na de onde sai, antes de remanejar. */
  sobraCentavos: number;
}

/**
 * "Mercado passou R$ 80,00 do limite. Lazer tem R$ 140,00 sobrando": a categoria que mais passou do
 * limite recebe o que passou, da que mais sobra, quando a sobra cobre tudo. Sem as duas, nada.
 */
export function sugestaoDeRemanejar(
  orcamento: OrcamentoMes,
  categorias: readonly Categoria[],
): Sugestao | null {
  const porId = new Map(categorias.map((c) => [c.id, c]));
  const comLimite = new Set(orcamento.linhas.map((l) => l.categoriaId));
  const validas = orcamento.linhas.filter(
    (l) => remanejavel(l, porId, comLimite) && porId.get(l.categoriaId)?.arquivada !== true,
  );
  const para = validas
    .filter((l) => l.situacao === "estourado")
    .sort((a, b) => a.sobraCentavos - b.sobraCentavos)[0];
  if (!para) return null;
  const passou = -para.sobraCentavos;
  const de = validas
    .filter((l) => l.categoriaId !== para.categoriaId && !parentes(l.categoriaId, para.categoriaId, porId))
    .filter((l) => l.sobraCentavos >= passou)
    .sort((a, b) => b.sobraCentavos - a.sobraCentavos)[0];
  if (!de) return null;
  return {
    pedido: {
      deCategoriaId: de.categoriaId,
      paraCategoriaId: para.categoriaId,
      mes: orcamento.mes,
      valorCentavos: passou,
    },
    passouCentavos: passou,
    sobraCentavos: de.sobraCentavos,
  };
}

/**
 * Remanejar, pelo painel ou pela área: o mesmo pedido ao mesmo método do serviço, que move o limite
 * só naquele mês e devolve o id que desfaz (ADR-0046).
 */
export const pedirRemanejar = (pedido: PedidoRemanejar): Promise<Remanejamento> =>
  servico.pedir("financas.remanejar", pedido);

export const pedirDesfazerRemanejar = (id: string): Promise<OrcamentoMes> =>
  servico.pedir("financas.desfazerRemanejar", { id });

/** O que acabou de ser remanejado, para a linha do "Desfazer". */
/**
 * "Como fica" antes de remanejar: os limites das duas antes e depois. `null` quando o valor passa do
 * limite de onde sai (o serviço recusa) ou falta alguma ponta; o destino sem limite começa em `null`.
 */
export interface PreviaRemanejar {
  deAntes: number;
  deDepois: number;
  paraAntes: number | null;
  paraDepois: number;
}

export function previaDoRemanejar(
  deLimite: number,
  paraLimite: number | null,
  valorCentavos: number,
): PreviaRemanejar | null {
  if (valorCentavos <= 0 || valorCentavos > deLimite) return null;
  return {
    deAntes: deLimite,
    deDepois: deLimite - valorCentavos,
    paraAntes: paraLimite,
    paraDepois: (paraLimite ?? 0) + valorCentavos,
  };
}

export interface Remanejado {
  id: string;
  pedido: PedidoRemanejar;
}

// ---------- Mudar um limite ----------

/** Quanto do limite já avisa: o valor do alerta, no centavo. */
export const valorDoAlerta = (limite: number, alerta: number): number => Math.round((limite * alerta) / 100);

/**
 * Como a categoria fica com o limite e o alerta novos, para a frase de antes de salvar ("e
 * Transporte sai do aviso"). Só a frase: quem decide a situação gravada é o serviço.
 */
export function situacaoCom(gasto: number, limite: number, alerta: number): SituacaoOrcamento {
  if (gasto > limite) return "estourado";
  const percentual = limite === 0 ? (gasto > 0 ? 100 : 0) : Math.round((gasto * 100) / limite);
  return gasto > 0 && percentual >= alerta ? "alerta" : "ok";
}

/**
 * A cor da barra, a mesma na tabela e no "Mudar um limite": o gasto igual ao limite é neutro, como
 * o "no limite" da linha; o resto segue a situação.
 */
export function tomDoOrcamento(situacao: SituacaoOrcamento, gasto: number, limite: number): TomProgresso {
  if (gasto === limite && gasto > 0) return "neutro";
  return situacao === "estourado" ? "perigo" : situacao === "alerta" ? "aviso" : "sucesso";
}

/** O fim da frase: o que muda na situação da categoria, ou nada. */
export function mudancaDaSituacao(antes: SituacaoOrcamento, depois: SituacaoOrcamento): string | null {
  if (depois === "estourado") return antes === "estourado" ? "continua acima do limite" : "passa do limite";
  if (depois === "alerta") return antes === "alerta" ? "continua no aviso" : "entra no aviso";
  return antes === "ok" ? null : "sai do aviso";
}

/** Quantos dias faltam no mês depois de hoje ("faltam 9 dias" em 21 de novembro). */
export function diasQueFaltam(hoje: string): number {
  const { ano, mes, dia } = partesDoDia(hoje);
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate() - dia;
}

/** Quanto do mês já foi, em %, contando hoje. */
export function percentualDoMes(hoje: string): number {
  const { ano, mes, dia } = partesDoDia(hoje);
  return Math.round((dia * 100) / new Date(Date.UTC(ano, mes, 0)).getUTCDate());
}

// ---------- Leitura ----------

export interface DadosOrcamento {
  orcamento: OrcamentoMes;
  categorias: Categoria[];
  resumo: ResumoMes;
}

/**
 * O orçamento do mês, as categorias e o resumo (para o que está fora do orçamento); recarrega com
 * `financas.mudou` do orçamento, dos lançamentos e das categorias. Os dados de outro mês não passam
 * pelos deste.
 */
export function useOrcamento(canal: EstadoConexao, mes: string): Leitura<DadosOrcamento> {
  const [lido, setLido] = useState<{ mes: string; dados: DadosOrcamento } | null>(null);
  const [falhou, setFalhou] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const tentarDeNovo = useCallback(() => {
    setFalhou(null);
    setVersao((v) => v + 1);
  }, []);

  useEffect(() => {
    let pendente: ReturnType<typeof setTimeout> | null = null;
    const parar = servico.ouvir("financas.mudou", (mudanca) => {
      if (!mudanca.partes.some((p) => p === "orcamento" || p === "lancamentos" || p === "categorias")) return;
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
      servico.pedir("financas.orcamento", { mes }),
      servico.pedir("financas.categorias"),
      servico.pedir("financas.resumo", { mes }),
    ])
      .then(([orcamento, categorias, resumo]) => {
        if (!vivo) return;
        setFalhou(null);
        setLido({ mes, dados: { orcamento, categorias, resumo } });
      })
      .catch(() => {
        if (vivo) setFalhou(mes);
      });
    return () => {
      vivo = false;
    };
  }, [canal, versao, mes]);

  if (lido && lido.mes === mes) return { estado: "pronta", dados: lido.dados };
  if (falhou === mes) return { estado: "falhou", tentarDeNovo };
  return { estado: "esperando" };
}

export interface ContextoDaCategoria {
  /** O gasto da categoria nos três meses antes deste, do mais antigo ao mais recente. */
  historico: { mes: string; gastoCentavos: number }[];
  /** O limite que vale no mês seguinte ("em dezembro volta para R$ 400,00"); `null` sem limite. */
  limiteDoProximo: number | null;
}

/**
 * O que o "Mudar um limite" mostra além da linha: o gasto dos três meses anteriores (do resumo de
 * cada um, a mãe somando as filhas) e o limite do mês seguinte. `null` enquanto chega ou se falhou.
 */
export function useContextoDaCategoria(
  canal: EstadoConexao,
  categoriaId: string | null,
  mes: string,
): ContextoDaCategoria | null {
  const [lido, setLido] = useState<{ chave: string; dados: ContextoDaCategoria } | null>(null);
  const chave = `${categoriaId ?? ""}|${mes}`;
  useEffect(() => {
    if (canal !== "conectado" || categoriaId === null) return;
    let vivo = true;
    const meses = [3, 2, 1].map((n) => mesVizinho(mes, -n));
    const proximo = mesVizinho(mes, 1);
    Promise.all([
      ...meses.map((m) => servico.pedir("financas.resumo", { mes: m })),
      servico.pedir("financas.orcamento", { mes: proximo }),
    ])
      .then((respostas) => {
        if (!vivo) return;
        const resumos = respostas.slice(0, 3) as ResumoMes[];
        const seguinte = respostas[3] as OrcamentoMes;
        setLido({
          chave: `${categoriaId}|${mes}`,
          dados: {
            historico: resumos.map((r, i) => ({
              mes: meses[i] ?? r.mes,
              gastoCentavos: r.porCategoria.find((g) => g.categoriaId === categoriaId)?.gastoCentavos ?? 0,
            })),
            limiteDoProximo:
              seguinte.linhas.find((l) => l.categoriaId === categoriaId)?.limiteCentavos ?? null,
          },
        });
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [canal, categoriaId, mes]);
  return lido && lido.chave === chave ? lido.dados : null;
}
