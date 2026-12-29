import {
  MOEDA_PADRAO,
  type Categoria,
  type GastoCom,
  type Lancamento,
  type LinhaRelatorio,
  type PedidoGastoCom,
  type PedidoLancamentos,
  type RelatorioMes,
  type ResumoMes,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useCallback, useEffect, useState } from "react";
import { servico } from "../../servico/conexao.ts";
import { MESES, partesDoDia } from "../dia.ts";
import type { Leitura } from "../leitura.ts";
import { corDaCategoria } from "./categorias.ts";
import { mesVizinho, nomeDaCategoria, nomeDoMes } from "./lancamentos.ts";

/**
 * Os relatórios como a tela os mostra (RelatorioMes.dc.html): a tabela do mês por categoria contra
 * os três anteriores, as saídas e a sobra de cada mês, e o "quanto gastei com". Os números são os do
 * serviço (`relatorios.ts`), os mesmos que a Tula responde na conversa: a tela só pede o mês ou o
 * período e escreve; a média e a diferença são a conta do que já veio.
 */

/** Quantos meses o período "dos últimos meses" junta: o do relatório e os três anteriores. */
export const MESES_NO_PERIODO = 4;
/** Quantos meses para trás a lista do período oferece. */
export const MESES_NA_LISTA = 12;

const maiuscula = (texto: string) => `${texto.charAt(0).toUpperCase()}${texto.slice(1)}`;

/** O último dia do mês, `AAAA-MM-DD`. */
export function fimDoMes(mes: string): string {
  const ano = Number(mes.slice(0, 4));
  const numero = Number(mes.slice(5, 7));
  return `${mes}-${String(new Date(Date.UTC(ano, numero, 0)).getUTCDate()).padStart(2, "0")}`;
}

/** "ago", o mês curto. */
export const mesAbreviado = (mes: string): string => MESES[Number(mes.slice(5, 7)) - 1] ?? mes;

/** "ago, set e out": os anteriores do mais antigo ao mais recente. */
export function listaDeMeses(meses: readonly string[]): string {
  const nomes = [...meses].sort().map(mesAbreviado);
  if (nomes.length <= 1) return nomes.join("");
  return `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)}`;
}

// ---------- O período do "quanto gastei com" ----------

/**
 * O período escolhido: um mês inteiro (`AAAA-MM`) ou os quatro meses até um mês (`4:AAAA-MM`). O mês
 * é sempre inteiro, do dia 1 ao último, como o relatório conta: a linha da categoria e a resposta
 * para o mesmo mês dão o mesmo número.
 */
export interface Periodo {
  chave: string;
  inicio: string;
  fim: string;
  rotulo: string;
  /** O mês, quando o período é um só (para comparar com o anterior). */
  mes: string | null;
}

export function lerPeriodo(chave: string): Periodo {
  if (chave.startsWith(`${MESES_NO_PERIODO}:`)) {
    const ate = chave.slice(2);
    const de = mesVizinho(ate, -(MESES_NO_PERIODO - 1));
    return {
      chave,
      inicio: `${de}-01`,
      fim: fimDoMes(ate),
      rotulo: `${maiuscula(mesAbreviado(de))} a ${mesAbreviado(ate)} ${Number(ate.slice(0, 4))}`,
      mes: null,
    };
  }
  return {
    chave,
    inicio: `${chave}-01`,
    fim: fimDoMes(chave),
    rotulo: `${maiuscula(nomeDoMes(chave))} ${Number(chave.slice(0, 4))}`,
    mes: chave,
  };
}

/** Os períodos da lista: os quatro meses até `ate` e cada mês de `ate` para trás. */
export function opcoesDePeriodo(ate: string): Periodo[] {
  const meses = Array.from({ length: MESES_NA_LISTA }, (_, i) => lerPeriodo(mesVizinho(ate, -i)));
  return [meses[0]!, lerPeriodo(`${MESES_NO_PERIODO}:${ate}`), ...meses.slice(1)];
}

// ---------- A pergunta ----------

export type Procurar = "categoria" | "texto";

const normalizar = (texto: string) =>
  texto.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();

/**
 * A categoria que a pessoa escreveu: o nome igual primeiro, depois o que começa assim, depois o que
 * contém, sem acento nem caixa; no empate, a mãe antes da filha e a ordem do nome. "mercado" acha
 * Mercado, que soma as filhas no serviço.
 */
export function categoriaDaBusca(texto: string, categorias: readonly Categoria[]): Categoria | null {
  const busca = normalizar(texto);
  if (busca === "") return null;
  const nota = (c: Categoria) => {
    const nome = normalizar(c.nome);
    if (nome === busca) return 0;
    if (nome.startsWith(busca)) return 1;
    if (nome.includes(busca)) return 2;
    return 3;
  };
  const candidatas = categorias.filter((c) => c.tipo === "gasto" && nota(c) < 3);
  candidatas.sort(
    (a, b) =>
      nota(a) - nota(b) ||
      Number(a.categoriaPaiId !== null) - Number(b.categoriaPaiId !== null) ||
      Number(a.arquivada) - Number(b.arquivada) ||
      a.nome.localeCompare(b.nome, "pt-BR"),
  );
  return candidatas[0] ?? null;
}

/** O pedido ao serviço, o mesmo que a ferramenta da Tula faz para a mesma pergunta. */
export function pedidoDoGastoCom(
  procurar: Procurar,
  texto: string,
  categoria: Categoria | null,
  periodo: Pick<Periodo, "inicio" | "fim">,
): PedidoGastoCom | null {
  if (procurar === "categoria") {
    return categoria ? { categoriaId: categoria.id, inicio: periodo.inicio, fim: periodo.fim } : null;
  }
  const busca = texto.trim();
  return busca === "" ? null : { texto: busca.slice(0, 200), inicio: periodo.inicio, fim: periodo.fim };
}

/**
 * Os lançamentos que a resposta somou, para a lista do painel: as saídas em real, fora as
 * transferências (o lado de uma e o que está numa categoria do tipo transferência, ADR-0046), como o
 * serviço conta o gasto. A busca da lista traz também as entradas do mesmo texto (um estorno), que a
 * soma não leva.
 */
export function somados(lancamentos: readonly Lancamento[], categorias: readonly Categoria[]): Lancamento[] {
  const deTransferencia = new Set(categorias.filter((c) => c.tipo === "transferencia").map((c) => c.id));
  return lancamentos.filter(
    (l) =>
      l.valorCentavos < 0 &&
      l.transferenciaId === null &&
      !(l.categoriaId !== null && deTransferencia.has(l.categoriaId)) &&
      l.moeda === MOEDA_PADRAO,
  );
}

/** "Onde": os lançamentos somados agrupados pela descrição, do maior gasto para o menor. */
export function ondeFoi(
  lancamentos: readonly Lancamento[],
  categorias: readonly Categoria[],
): { descricao: string; vezes: number; gastoCentavos: number }[] {
  const grupos = new Map<string, { descricao: string; vezes: number; gastoCentavos: number }>();
  for (const l of somados(lancamentos, categorias)) {
    const chave = normalizar(l.descricao);
    const grupo = grupos.get(chave) ?? { descricao: l.descricao, vezes: 0, gastoCentavos: 0 };
    grupo.vezes += 1;
    grupo.gastoCentavos -= l.valorCentavos;
    grupos.set(chave, grupo);
  }
  return [...grupos.values()].sort(
    (a, b) => b.gastoCentavos - a.gastoCentavos || a.descricao.localeCompare(b.descricao, "pt-BR"),
  );
}

// ---------- A tabela ----------

/** A média dos três anteriores no centavo (a metade sobe), sem sinal como eles. */
export const mediaDosAnteriores = (anteriores: readonly number[]): number =>
  anteriores.length === 0 ? 0 : Math.round(anteriores.reduce((a, b) => a + b, 0) / anteriores.length);

export interface LinhaDaTabela {
  categoriaId: string | null;
  nome: string | null;
  cor: string | undefined;
  /** 0 a mãe (ou a sem mãe), 1 a filha logo abaixo dela. */
  nivel: 0 | 1;
  gastoCentavos: number;
  anterioresCentavos: number[];
  mediaCentavos: number;
  diferencaCentavos: number;
  /** O pedaço do total de saídas do mês, inteiro. */
  percentual: number;
}

/**
 * As linhas do relatório na ordem da tela: as mães (e a sem categoria) na ordem do serviço, do
 * maior gasto do mês para o menor, e logo abaixo de cada uma as filhas que têm linha, na mesma
 * ordem. A mãe já soma as filhas no serviço; aqui nada se soma.
 */
export function linhasDaTabela(relatorio: RelatorioMes, categorias: readonly Categoria[]): LinhaDaTabela[] {
  const total = relatorio.totais.saidasCentavos;
  const comLinha = new Set(relatorio.linhas.map((l) => l.categoriaId));
  const maeDe = (l: LinhaRelatorio) => {
    const pai = categorias.find((c) => c.id === l.categoriaId)?.categoriaPaiId ?? null;
    return pai !== null && comLinha.has(pai) ? pai : null;
  };
  const paraLinha = (l: LinhaRelatorio, nivel: 0 | 1): LinhaDaTabela => {
    const categoria = categorias.find((c) => c.id === l.categoriaId);
    const mae = categoria && categorias.find((c) => c.id === categoria.categoriaPaiId);
    const media = mediaDosAnteriores(l.anterioresCentavos);
    return {
      categoriaId: l.categoriaId,
      nome: nivel === 1 ? (categoria?.nome ?? null) : nomeDaCategoria(categorias, l.categoriaId),
      cor: categoria
        ? (corDaCategoria(categoria.cor) ?? (mae ? corDaCategoria(mae.cor) : undefined))
        : undefined,
      nivel,
      gastoCentavos: l.gastoCentavos,
      anterioresCentavos: l.anterioresCentavos,
      mediaCentavos: media,
      diferencaCentavos: l.gastoCentavos - media,
      percentual: total > 0 ? Math.round((l.gastoCentavos * 100) / total) : 0,
    };
  };
  const linhas: LinhaDaTabela[] = [];
  for (const l of relatorio.linhas) {
    if (maeDe(l) !== null) continue;
    linhas.push(paraLinha(l, 0));
    for (const filha of relatorio.linhas) {
      if (l.categoriaId !== null && maeDe(filha) === l.categoriaId) linhas.push(paraLinha(filha, 1));
    }
  }
  return linhas;
}

/** Os meses anteriores não têm nenhum lançamento: o relatório mostra só o mês. */
export const semMesesAnteriores = (relatorio: RelatorioMes): boolean =>
  relatorio.totaisAnteriores.every((t) => t.lancamentosEntrada + t.lancamentosSaida === 0);

/** Os quatro meses do mais antigo ao mais recente, com as saídas e a sobra de cada um. */
export function mesesDoGrafico(
  relatorio: RelatorioMes,
): { mes: string; saidasCentavos: number; sobraCentavos: number }[] {
  const meses = [relatorio.mes, ...relatorio.anteriores];
  const totais = [relatorio.totais, ...relatorio.totaisAnteriores];
  return meses
    .map((mes, i) => ({
      mes,
      saidasCentavos: totais[i]?.saidasCentavos ?? 0,
      sobraCentavos: totais[i]?.sobraCentavos ?? 0,
    }))
    .reverse();
}

/**
 * A fala da Tula embaixo do gráfico, contra a média dos três meses inteiros: o mês que passou diz
 * se ficou acima ou abaixo; o mês de hoje só fala quando já passou da média (antes do fim, "abaixo"
 * ainda não quer dizer nada). Sem meses para comparar ou sem diferença, nada.
 */
export function falaDoMes(
  relatorio: RelatorioMes,
  hoje: string,
): { lado: "acima" | "abaixo"; diferencaCentavos: number; emAndamento: boolean } | null {
  if (semMesesAnteriores(relatorio)) return null;
  const media = mediaDosAnteriores(relatorio.totaisAnteriores.map((t) => t.saidasCentavos));
  const diferenca = relatorio.totais.saidasCentavos - media;
  const emAndamento = relatorio.mes === hoje.slice(0, 7);
  if (diferenca === 0 || (emAndamento && diferenca < 0)) return null;
  return { lado: diferenca > 0 ? "acima" : "abaixo", diferencaCentavos: Math.abs(diferenca), emAndamento };
}

/** "até o dia 21" no mês de hoje; o mês que passou é inteiro. */
export const ateODia = (mes: string, hoje: string): number | null =>
  mes === hoje.slice(0, 7) ? partesDoDia(hoje).dia : null;

// ---------- Leitura ----------

export interface DadosRelatorio {
  relatorio: RelatorioMes;
  /** O mesmo mês, pelo número de lançamentos sem categoria; `null` se não veio. */
  resumo: ResumoMes | null;
  categorias: Categoria[];
}

/** Recarrega com o que muda um número do relatório. */
const PARTES = new Set(["lancamentos", "categorias", "contas", "importacoes"]);

/** Ouve `financas.mudou` e devolve a versão: quem lê do serviço pede de novo quando ela muda. */
export function useVersaoDasFinancas(): number {
  const [versao, setVersao] = useState(0);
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
  return versao;
}

/** O relatório do mês, com o resumo e as categorias; os dados de outro mês não passam pelos deste. */
export function useRelatorio(
  canal: EstadoConexao,
  mes: string,
  versao: number,
): Leitura<DadosRelatorio> & { ultimos: DadosRelatorio | null } {
  const [lido, setLido] = useState<{ mes: string; dados: DadosRelatorio } | null>(null);
  const [falhou, setFalhou] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const tentarDeNovo = useCallback(() => {
    setFalhou(null);
    setTentativa((t) => t + 1);
  }, []);

  useEffect(() => {
    if (canal !== "conectado") return;
    let vivo = true;
    Promise.all([
      servico.pedir("financas.relatorio", { mes }),
      servico.pedir("financas.resumo", { mes }).catch(() => null),
      servico.pedir("financas.categorias"),
    ])
      .then(([relatorio, resumo, categorias]) => {
        if (!vivo) return;
        setFalhou(null);
        setLido({ mes, dados: { relatorio, resumo, categorias } });
      })
      .catch(() => {
        if (vivo) setFalhou(mes);
      });
    return () => {
      vivo = false;
    };
  }, [canal, mes, versao, tentativa]);

  const ultimos = lido?.dados ?? null;
  if (lido && lido.mes === mes) return { estado: "pronta", dados: lido.dados, ultimos };
  if (falhou === mes) return { estado: "falhou", tentarDeNovo, ultimos };
  return { estado: "esperando", ultimos };
}

/** A resposta do "quanto gastei com" e a do mês anterior (só quando o período é um mês). */
export interface RespostaGastoCom {
  resposta: GastoCom;
  anterior: GastoCom | null;
}

/**
 * Pergunta ao serviço o "quanto gastei com": a resposta vale só para o pedido que a gerou; mudou o
 * texto, a categoria ou o período, ela sai da tela. A recusa (categoria que sumiu) fica como erro,
 * com o "Tentar de novo".
 */
export function useGastoCom(
  canal: EstadoConexao,
  pedido: PedidoGastoCom | null,
  mesAnterior: string | null,
  versao: number,
): { chave: string | null; resposta: RespostaGastoCom | null; erro: boolean; tentarDeNovo: () => void } {
  const chave = pedido ? JSON.stringify([pedido, mesAnterior]) : null;
  const [lida, setLida] = useState<{ chave: string; resposta: RespostaGastoCom | null } | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const tentarDeNovo = useCallback(() => {
    setLida(null);
    setTentativa((t) => t + 1);
  }, []);

  useEffect(() => {
    if (canal !== "conectado" || chave === null) return;
    const [p, anterior] = JSON.parse(chave) as [PedidoGastoCom, string | null];
    let vivo = true;
    Promise.all([
      servico.pedir("financas.gastoCom", p),
      anterior === null
        ? null
        : servico.pedir("financas.gastoCom", { ...p, inicio: `${anterior}-01`, fim: fimDoMes(anterior) }),
    ])
      .then(([resposta, doAnterior]) => {
        if (vivo) setLida({ chave, resposta: { resposta, anterior: doAnterior } });
      })
      .catch(() => {
        if (vivo) setLida({ chave, resposta: null });
      });
    return () => {
      vivo = false;
    };
  }, [canal, chave, versao, tentativa]);

  const valida = lida !== null && lida.chave === chave;
  return {
    chave,
    resposta: valida ? lida.resposta : null,
    erro: valida && lida.resposta === null,
    tentarDeNovo,
  };
}

/**
 * Os lançamentos de um pedido, para a lista do painel e o "onde": `null` enquanto lê; a falha fica
 * como erro, com o "Tentar de novo".
 */
export function useLancamentosDoPedido(
  canal: EstadoConexao,
  pedido: PedidoLancamentos | null,
  versao: number,
): { itens: Lancamento[] | null; erro: boolean; tentarDeNovo: () => void } {
  const chave = pedido ? JSON.stringify(pedido) : null;
  const [lida, setLida] = useState<{ chave: string; itens: Lancamento[] | null } | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const tentarDeNovo = useCallback(() => {
    setLida(null);
    setTentativa((t) => t + 1);
  }, []);
  useEffect(() => {
    if (canal !== "conectado" || chave === null) return;
    let vivo = true;
    servico
      .pedir("financas.lancamentos", JSON.parse(chave) as PedidoLancamentos)
      .then((pagina) => {
        if (vivo) setLida({ chave, itens: pagina.itens });
      })
      .catch(() => {
        if (vivo) setLida({ chave, itens: null });
      });
    return () => {
      vivo = false;
    };
  }, [canal, chave, versao, tentativa]);
  const valida = lida !== null && lida.chave === chave;
  return { itens: valida ? lida.itens : null, erro: valida && lida.itens === null, tentarDeNovo };
}
