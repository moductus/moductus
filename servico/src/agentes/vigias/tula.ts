import {
  MOEDA_PADRAO,
  formatarCentavos,
  simboloDaMoeda,
  type LinhaOrcamento,
  type Vencimento,
} from "@moductus/contrato";
import type { Conferencia, FonteDoRelogio } from "../../areas/dia/relogio.ts";
import {
  ULTIMO_NUMERO,
  diaDaSemana,
  diaNoFuso,
  diasEntre,
  inicioDoDia,
  numeroDoDia,
  somarDias,
} from "../../areas/dia/tempo.ts";
import type { ServicoCategorias } from "../../areas/financas/categorias.ts";
import type { ServicoContas } from "../../areas/financas/contas.ts";
import type { ServicoLancamentos } from "../../areas/financas/lancamentos.ts";
import { semanaNoMes, type ServicoOrcamento } from "../../areas/financas/orcamento.ts";
import type { ServicoRecorrencias } from "../../areas/financas/recorrencias.ts";
import type { ServicoRelatorios } from "../../areas/financas/relatorios.ts";
import type { LinhaDoResumo } from "../../areas/dia/briefing.ts";
import type { NovoAviso } from "../../notificacoes/notificacoes.ts";
import type { MarcasDosVigias } from "./marcas.ts";

/**
 * Os vigias da Tula (AGENTS.md §6 "Sempre vivos", ADR-0032): código sem token, no relógio do dia,
 * que avisa o que não pede julgamento. Nenhum deles chama o modelo:
 *
 * - **Orçamento:** a categoria que chega ao alerta e a que passa do limite avisam (`aviso`), uma
 *   vez por categoria e mês em cada nível; a que passa do limite sem ter avisado o alerta avisa só
 *   o limite. Quando a sobra de outra categoria cobre, o aviso diz de onde dá para remanejar.
 * - **Vencimentos:** a fatura, a parcela de dívida e a recorrente que vencem em até 3 dias lembram
 *   (`lembrete`), uma vez por item e data; a recorrente diária, uma vez só. Os de uma mesma
 *   conferência, como os que entraram na janela com o PC parado, saem num aviso só. Na volta de um
 *   PC parado, o que venceu nesse tempo e segue em aberto sai num lembrete só ("venceu na terça").
 * - **Recorrência detectada:** a sugestão nova da detecção por código avisa uma vez (`aviso`).
 * - **Fim do mês:** a virada do mês guarda o mês que fechou, e o resumo dele fica para o painel
 *   ({@link VigiaTula.fimDoMes}), sem aviso do Windows.
 *
 * O que já avisou fica em `vigias_marcas`, gravado depois de o aviso estar montado e antes de ele
 * sair: o serviço que reinicia, ou que cai depois de avisar, não repete. O vigia confere quando o
 * dinheiro muda e a cada dia novo; a conferência que falha se repete na próxima volta do relógio.
 */

export const TULA = "tula";

/** Até onde à frente o lembrete de vencimento olha: o mesmo "vence em até 3 dias" dos relatórios. */
export const DIAS_DO_LEMBRETE = 3;

/** Quantos itens um aviso que junta vários nomeia; o resto vira "e mais 2". */
export const ITENS_NO_AVISO = 3;

/** As recorrências já avisadas que a marca guarda, das mais novas. */
export const RECORRENCIAS_NA_MARCA = 200;

export const MARCA_ORCAMENTO = "tula.orcamento";
export const MARCA_VENCIMENTOS = "tula.vencimentos";
export const MARCA_RECORRENCIAS = "tula.recorrencias_avisadas";
export const MARCA_MES = "tula.mes";
export const MARCA_FIM_DO_MES = "tula.fim_do_mes";
/** O último dia em que os vencimentos foram conferidos: a volta de um PC parado se mede por ele. */
export const MARCA_DIA = "tula.dia";

/** Até quantos dias para trás a volta de um PC parado procura o que venceu. */
export const MAXIMO_DIAS_PARADO = 31;

export interface DependenciasVigiaTula {
  /** O fuso de `config` (`dia.fuso`), lido a cada conta. */
  lerFuso: () => string;
  orcamento: Pick<ServicoOrcamento, "orcamento" | "sugestaoRemanejar">;
  categorias: Pick<ServicoCategorias, "categorias">;
  /** A moeda da conta de cada sugestão de recorrente. */
  contas: Pick<ServicoContas, "contas">;
  relatorios: Pick<ServicoRelatorios, "vencimentos" | "vencidos" | "resumo">;
  recorrencias: Pick<ServicoRecorrencias, "sugestoes">;
  marcas: MarcasDosVigias;
  avisar: (aviso: NovoAviso) => Promise<unknown>;
  /** O relógio do dia, para conferir logo depois de o dinheiro mudar. */
  relogio: { mudou(): void };
}

/** O mês que fechou, como o painel Finanças mostra (a fala da Tula). */
export interface FimDoMes {
  mes: string;
  /** As saídas em real do mês, sem transferências. */
  saidasCentavos: number;
  /** A soma dos limites do mês; vazia sem orçamento. */
  limiteCentavos: number | null;
  texto: string;
  /** O mesmo, sem valor, para o modo privacidade (ADR-0047). */
  privado: string;
}

// ---------- Textos ----------

const MESES = [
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
];

export const nomeDoMes = (mes: string) => MESES[Number(mes.slice(5, 7)) - 1] ?? mes;

const DIAS_DA_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const DIAS_COM_ARTIGO = [
  "no domingo",
  "na segunda",
  "na terça",
  "na quarta",
  "na quinta",
  "na sexta",
  "no sábado",
];

const ddmm = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

/** "hoje", "amanhã", "na sexta" (até uma semana à frente) ou "em 22/11". */
export function quandoVence(dia: string, hoje: string): string {
  if (dia === hoje) return "hoje";
  if (dia === somarDias(hoje, 1)) return "amanhã";
  const dias = diasEntre(hoje, dia);
  if (dias > 0 && dias < 7) return DIAS_COM_ARTIGO[diaDaSemana(dia)]!;
  return `em ${ddmm(dia)}`;
}

/** "ontem", "na terça" (até uma semana para trás) ou "em 12/11": quando venceu. */
export function quandoVenceu(dia: string, hoje: string): string {
  if (dia === somarDias(hoje, -1)) return "ontem";
  const dias = diasEntre(dia, hoje);
  if (dias > 0 && dias < 7) return DIAS_COM_ARTIGO[diaDaSemana(dia)]!;
  return `em ${ddmm(dia)}`;
}

/** "hoje", "até amanhã", "até sexta", "até 22/11": o fim de uma lista de vencimentos. */
export function ateQuando(dia: string, hoje: string): string {
  if (dia === hoje) return "hoje";
  if (dia === somarDias(hoje, 1)) return "até amanhã";
  const dias = diasEntre(hoje, dia);
  if (dias > 0 && dias < 7) return `até ${DIAS_DA_SEMANA[diaDaSemana(dia)]!}`;
  return `até ${ddmm(dia)}`;
}

/** Como o valor aparece: o texto do contrato ou, no modo privacidade, a máscara da tela. */
export type Mostrar = (centavos: number, moeda?: string) => string;

export const mostrarValor: Mostrar = (centavos, moeda = MOEDA_PADRAO) =>
  formatarCentavos(centavos, { moeda });

export const esconderValor: Mostrar = (_centavos, moeda = MOEDA_PADRAO) => `${simboloDaMoeda(moeda)} •••`;

/** "a", "a e b", "a, b e c"; passando de `maximo`, "a, b, c e mais 2". */
export function listar(itens: readonly string[], maximo = ITENS_NO_AVISO): string {
  if (itens.length <= 1) return itens[0] ?? "";
  if (itens.length <= maximo) return `${itens.slice(0, -1).join(", ")} e ${itens.at(-1)!}`;
  return `${itens.slice(0, maximo).join(", ")} e mais ${itens.length - maximo}`;
}

/** O nome do vencimento num aviso: "Fatura do Nubank", "Parcela de Empréstimo", "Celular". */
export const nomeDoVencimento = (v: Pick<Vencimento, "tipo" | "descricao">) =>
  v.tipo === "divida" ? `Parcela de ${v.descricao}` : v.descricao;

/** Uma categoria do orçamento com o nome, para o texto. */
interface CategoriaNoAviso {
  linha: LinhaOrcamento;
  nome: string;
}

/**
 * A categoria que chegou ao alerta ("Mercado chegou a 85% do previsto"); várias juntas, uma lista
 * só com os percentuais. Sem julgamento: o número, e o que ainda sobra.
 */
export function avisoDoAlerta(itens: readonly CategoriaNoAviso[], mes: string): NovoAviso {
  const referencia = `tula:orcamento:${mes}:alerta:${itens.map((i) => i.linha.categoriaId).join(",")}`;
  if (itens.length === 1) {
    const { linha, nome } = itens[0]!;
    const titulo = `${nome} chegou a ${linha.percentual}% do previsto`;
    return {
      agenteId: TULA,
      tipo: "aviso",
      titulo,
      corpo: `${mostrarValor(linha.gastoCentavos)} de ${mostrarValor(linha.limiteCentavos)} em ${nomeDoMes(mes)}. Sobram ${mostrarValor(linha.sobraCentavos)}.`,
      semValor: { titulo, corpo: `Em ${nomeDoMes(mes)}.` },
      referencia,
    };
  }
  return {
    agenteId: TULA,
    tipo: "aviso",
    titulo: `${itens.length} categorias chegaram perto do previsto`,
    corpo: `${listar(itens.map((i) => `${i.nome} (${i.linha.percentual}%)`))}, em ${nomeDoMes(mes)}.`,
    referencia,
  };
}

/**
 * A categoria que passou do limite ("Mercado passou R$ 80,00 do previsto"): primeiro o impacto,
 * depois a saída, se a sobra de outra categoria cobre ("Dá para cobrir com o que sobrou de Lazer.").
 * O aviso do Windows não tem botão: remanejar fica no painel Finanças. Várias juntas, uma lista
 * com quanto cada uma passou.
 */
export function avisoDoLimite(
  itens: readonly CategoriaNoAviso[],
  mes: string,
  cobrir: { paraCategoriaId: string; deNome: string } | null,
): NovoAviso {
  const referencia = `tula:orcamento:${mes}:limite:${itens.map((i) => i.linha.categoriaId).join(",")}`;
  if (itens.length === 1) {
    const { linha, nome } = itens[0]!;
    const passou = -linha.sobraCentavos;
    const saida =
      cobrir !== null && cobrir.paraCategoriaId === linha.categoriaId
        ? `Dá para cobrir com o que sobrou de ${cobrir.deNome}.`
        : null;
    return {
      agenteId: TULA,
      tipo: "aviso",
      titulo: `${nome} passou ${mostrarValor(passou)} do previsto`,
      corpo:
        saida ??
        `${mostrarValor(linha.gastoCentavos)} de ${mostrarValor(linha.limiteCentavos)} em ${nomeDoMes(mes)}.`,
      semValor: { titulo: `${nome} passou do previsto`, corpo: saida ?? `Em ${nomeDoMes(mes)}.` },
      referencia,
    };
  }
  return {
    agenteId: TULA,
    tipo: "aviso",
    titulo: `${itens.length} categorias passaram do previsto`,
    corpo: `${listar(itens.map((i) => `${i.nome} (${mostrarValor(-i.linha.sobraCentavos)} a mais)`))}, em ${nomeDoMes(mes)}.`,
    semValor: {
      titulo: `${itens.length} categorias passaram do previsto`,
      corpo: `${listar(itens.map((i) => i.nome))}, em ${nomeDoMes(mes)}.`,
    },
    referencia,
  };
}

/** A chave de um vencimento na marca: o item e a data, porque a recorrente vence todo mês. */
export const chaveDoVencimento = (v: Pick<Vencimento, "tipo" | "itemId" | "venceEm">) =>
  `${v.tipo}:${v.itemId}:${v.venceEm}`;

const itemDoVencimento = (v: Pick<Vencimento, "tipo" | "itemId">) => `${v.tipo}:${v.itemId}`;
const itemDaChave = (chave: string) => chave.slice(0, chave.lastIndexOf(":"));
const dataDaChave = (chave: string) => chave.slice(chave.lastIndexOf(":") + 1);

/** A primeira data de cada item, na ordem em que vieram: a recorrente diária aparece uma vez. */
export function primeiraDeCada<T extends Pick<Vencimento, "tipo" | "itemId">>(itens: readonly T[]): T[] {
  const vistos = new Set<string>();
  return itens.filter((v) => {
    const item = itemDoVencimento(v);
    if (vistos.has(item)) return false;
    vistos.add(item);
    return true;
  });
}

/**
 * O lembrete do que vence ("Fatura do Nubank vence amanhã", com o valor no corpo); vários, um só
 * ("3 contas vencem até domingo"), com cada um, quando e quanto.
 */
export function lembreteDosVencimentos(itens: readonly Vencimento[], hoje: string): NovoAviso {
  const referencia = `tula:vence:${itens.map(chaveDoVencimento).join(",")}`;
  if (itens.length === 1) {
    const v = itens[0]!;
    const titulo = `${nomeDoVencimento(v)} vence ${quandoVence(v.venceEm, hoje)}`;
    return {
      agenteId: TULA,
      tipo: "lembrete",
      titulo,
      corpo: `${mostrarValor(v.valorCentavos, v.moeda)} em ${ddmm(v.venceEm)}.`,
      semValor: { titulo, corpo: `Em ${ddmm(v.venceEm)}.` },
      referencia,
    };
  }
  const ultimo = itens.reduce((maior, v) => (v.venceEm > maior ? v.venceEm : maior), itens[0]!.venceEm);
  const titulo = `${itens.length} contas vencem ${ateQuando(ultimo, hoje)}`;
  const item = (v: Vencimento, mostrar: Mostrar | null) =>
    `${nomeDoVencimento(v)} ${quandoVence(v.venceEm, hoje)}${mostrar ? ` (${mostrar(v.valorCentavos, v.moeda)})` : ""}`;
  return {
    agenteId: TULA,
    tipo: "lembrete",
    titulo,
    corpo: `${listar(itens.map((v) => item(v, mostrarValor)))}.`,
    semValor: { titulo, corpo: `${listar(itens.map((v) => item(v, null)))}.` },
    referencia,
  };
}

/**
 * O que venceu com o PC parado e segue em aberto ("Academia venceu na terça", com o valor e
 * "Segue em aberto." no corpo); vários, um lembrete só com cada um, quando e quanto.
 */
export function lembreteDosVencidos(itens: readonly Vencimento[], hoje: string): NovoAviso {
  const referencia = `tula:venceu:${itens.map(chaveDoVencimento).join(",")}`;
  if (itens.length === 1) {
    const v = itens[0]!;
    const titulo = `${nomeDoVencimento(v)} venceu ${quandoVenceu(v.venceEm, hoje)}`;
    return {
      agenteId: TULA,
      tipo: "lembrete",
      titulo,
      corpo: `${mostrarValor(v.valorCentavos, v.moeda)} em ${ddmm(v.venceEm)}. Segue em aberto.`,
      semValor: { titulo, corpo: `Em ${ddmm(v.venceEm)}. Segue em aberto.` },
      referencia,
    };
  }
  const titulo = `${itens.length} contas venceram e seguem em aberto`;
  const item = (v: Vencimento, mostrar: Mostrar | null) =>
    `${nomeDoVencimento(v)} ${quandoVenceu(v.venceEm, hoje)}${mostrar ? ` (${mostrar(v.valorCentavos, v.moeda)})` : ""}`;
  return {
    agenteId: TULA,
    tipo: "lembrete",
    titulo,
    corpo: `${listar(itens.map((v) => item(v, mostrarValor)))}.`,
    semValor: { titulo, corpo: `${listar(itens.map((v) => item(v, null)))}.` },
    referencia,
  };
}

/** Uma sugestão de recorrente para o aviso, com a moeda da conta. */
interface SugestaoNoAviso {
  chave: string;
  descricao: string;
  valorCentavos: number;
  moeda: string;
  meses: number;
}

/**
 * A recorrência que a detecção achou ("Netflix se repete todo mês"); várias, um aviso só com os
 * nomes. Sem pergunta: criar a recorrente fica no painel Finanças.
 */
export function avisoDasRecorrencias(itens: readonly SugestaoNoAviso[]): NovoAviso {
  const referencia = `tula:recorrente:${itens.map((s) => s.chave).join(",")}`;
  if (itens.length === 1) {
    const s = itens[0]!;
    const titulo = `${s.descricao} se repete todo mês`;
    return {
      agenteId: TULA,
      tipo: "aviso",
      titulo,
      corpo: `${mostrarValor(Math.abs(s.valorCentavos), s.moeda)} nos últimos ${s.meses} meses.`,
      semValor: { titulo, corpo: `Nos últimos ${s.meses} meses.` },
      referencia,
    };
  }
  return {
    agenteId: TULA,
    tipo: "aviso",
    titulo: `Achei ${itens.length} lançamentos que se repetem todo mês`,
    corpo: `${listar(itens.map((s) => s.descricao))}.`,
    referencia,
  };
}

/** "Outubro fechou com R$ 3.214,00 de R$ 4.200,00 previstos." */
export function textoDoFimDoMes(
  mes: string,
  saidasCentavos: number,
  limiteCentavos: number | null,
  mostrar: Mostrar,
): string {
  const nome = nomeDoMes(mes);
  const Nome = `${nome.charAt(0).toUpperCase()}${nome.slice(1)}`;
  if (limiteCentavos !== null)
    return `${Nome} fechou com ${mostrar(saidasCentavos)} de ${mostrar(limiteCentavos)} previstos.`;
  return `${Nome} fechou com ${mostrar(saidasCentavos)} em gastos.`;
}

// ---------- Vigia ----------

const soTextos = (valor: unknown): string[] =>
  Array.isArray(valor) ? valor.filter((v): v is string => typeof v === "string") : [];

/** A lista guardada na marca; a que não se lê conta como vazia. */
const lerLista = (texto: string | null): string[] => {
  if (texto === null) return [];
  try {
    return soTextos(JSON.parse(texto));
  } catch {
    return [];
  }
};

const lerOrcamento = (texto: string | null): { mes: string; avisados: string[] } | null => {
  if (texto === null) return null;
  try {
    const valor = JSON.parse(texto) as { mes?: unknown; avisados?: unknown };
    if (typeof valor.mes !== "string") return null;
    return { mes: valor.mes, avisados: soTextos(valor.avisados) };
  } catch {
    return null;
  }
};

const mesAnterior = (mes: string) => {
  const indice = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 2;
  return `${Math.floor(indice / 12)}-${String((indice % 12) + 1).padStart(2, "0")}`;
};

export class VigiaTula implements FonteDoRelogio {
  readonly nome = "vigias da Tula";
  /** O dinheiro mudou (ou o serviço acabou de subir): a próxima conferência olha tudo. */
  private sujo = true;
  /** O dia da última conferência; outro dia, olha tudo de novo. */
  private dia: string | null = null;

  constructor(private readonly deps: DependenciasVigiaTula) {}

  /** O dinheiro mudou (`financas.mudou`): confere no próximo giro, fora de quem escreveu. */
  financasMudaram(): void {
    this.sujo = true;
    this.deps.relogio.mudou();
  }

  proximo(agora: Date): Date | null {
    if (this.sujo) return agora;
    const fuso = this.deps.lerFuso();
    const hoje = diaNoFuso(agora, fuso);
    if (hoje !== this.dia) return agora;
    return numeroDoDia(hoje) >= ULTIMO_NUMERO ? null : inicioDoDia(somarDias(hoje, 1), fuso);
  }

  /**
   * Olha tudo quando o dinheiro mudou ou o dia virou; nas outras voltas do relógio, nada. Um vigia
   * que falha não leva os outros: a falha volta ao relógio no fim, e a conferência fica por fazer.
   */
  async conferir({ agora }: Conferencia): Promise<void> {
    const hoje = diaNoFuso(agora, this.deps.lerFuso());
    if (!this.sujo && hoje === this.dia) return;
    this.sujo = false;
    this.dia = hoje;
    let falha: unknown = null;
    for (const vigia of [
      () => this.virarMes(hoje),
      () => this.orcamento(hoje),
      () => this.vencimentos(hoje),
      () => this.recorrencias(),
    ]) {
      try {
        await vigia();
      } catch (erro) {
        falha ??= erro;
      }
    }
    if (falha !== null) {
      // A próxima volta do relógio (depois da espera de falha dele) confere de novo.
      this.sujo = true;
      throw falha;
    }
  }

  /**
   * O mês que fechou, para o painel, enquanto o mês seguinte não acaba: as saídas em real e o
   * orçamento dele, lidos agora (o lançamento atrasado do mês passado entra). Antes da primeira
   * virada que o vigia viu, nada.
   */
  fimDoMes(agora: Date = new Date()): FimDoMes | null {
    const mes = this.deps.marcas.ler(MARCA_FIM_DO_MES);
    const hoje = diaNoFuso(agora, this.deps.lerFuso());
    if (mes === null || mes !== mesAnterior(hoje.slice(0, 7))) return null;
    const resumo = this.deps.relatorios.resumo({ mes });
    const saidas = resumo.totais.saidasCentavos;
    const limite = resumo.orcamento?.limiteCentavos ?? null;
    return {
      mes,
      saidasCentavos: saidas,
      limiteCentavos: limite,
      texto: textoDoFimDoMes(mes, saidas, limite, mostrarValor),
      privado: textoDoFimDoMes(mes, saidas, limite, esconderValor),
    };
  }

  /** A virada do mês guarda o que fechou; a primeira subida só começa a contar. */
  private virarMes(hoje: string): void {
    const mes = hoje.slice(0, 7);
    const visto = this.deps.marcas.ler(MARCA_MES);
    if (visto === mes) return;
    // Relógio para trás não fecha mês nenhum; a primeira subida também não.
    if (visto !== null && mes > visto) this.deps.marcas.gravar(MARCA_FIM_DO_MES, mesAnterior(mes));
    this.deps.marcas.gravar(MARCA_MES, mes);
  }

  /** Cada categoria no alerta e no limite do mês, uma vez em cada nível. */
  private async orcamento(hoje: string): Promise<void> {
    const mes = hoje.slice(0, 7);
    const { linhas } = this.deps.orcamento.orcamento({ mes });
    const marca = lerOrcamento(this.deps.marcas.ler(MARCA_ORCAMENTO));
    const avisados = new Set(marca?.mes === mes ? marca.avisados : []);
    const nomes = new Map(this.deps.categorias.categorias().map((c) => [c.id, c.nome]));
    const nome = (id: string) => nomes.get(id) ?? "Uma categoria";
    const alertas: CategoriaNoAviso[] = [];
    const limites: CategoriaNoAviso[] = [];
    for (const linha of linhas) {
      const id = linha.categoriaId;
      if (linha.situacao === "estourado" && !avisados.has(`${id}:limite`)) {
        limites.push({ linha, nome: nome(id) });
        // Passou do limite sem avisar o alerta: o alerta já não diz nada.
        avisados.add(`${id}:limite`).add(`${id}:alerta`);
      } else if (linha.situacao === "alerta" && !avisados.has(`${id}:alerta`)) {
        alertas.push({ linha, nome: nome(id) });
        avisados.add(`${id}:alerta`);
      }
    }
    if (alertas.length === 0 && limites.length === 0) {
      if (marca?.mes !== mes) this.deps.marcas.gravar(MARCA_ORCAMENTO, JSON.stringify({ mes, avisados: [] }));
      return;
    }
    const avisos: NovoAviso[] = [];
    if (limites.length > 0) {
      const sugestao = this.deps.orcamento.sugestaoRemanejar({ mes });
      const cobrir = sugestao
        ? { paraCategoriaId: sugestao.pedido.paraCategoriaId, deNome: nome(sugestao.pedido.deCategoriaId) }
        : null;
      avisos.push(avisoDoLimite(limites, mes, cobrir));
    }
    if (alertas.length > 0) avisos.push(avisoDoAlerta(alertas, mes));
    // A marca com os avisos já montados e antes de eles saírem: o que falha ao montar tenta de
    // novo, e o serviço que cai depois de avisar não avisa de novo.
    this.deps.marcas.gravar(MARCA_ORCAMENTO, JSON.stringify({ mes, avisados: [...avisados] }));
    for (const aviso of avisos) await this.deps.avisar(aviso);
  }

  /**
   * O que vence em até 3 dias e ainda não lembrou, os desta conferência num lembrete só; a
   * recorrente com uma data ainda por vencer já lembrada não lembra a seguinte. Na volta de um PC
   * parado (o último dia conferido antes de ontem), o que venceu nesse tempo, até 31 dias para trás,
   * e segue em aberto, num lembrete só: cada data fica numa janela só, então lembra uma vez.
   */
  private async vencimentos(hoje: string): Promise<void> {
    const ontem = somarDias(hoje, -1);
    const visto = this.deps.marcas.ler(MARCA_DIA);
    const marcados = lerLista(this.deps.marcas.ler(MARCA_VENCIMENTOS));
    // A data que passou não volta: a marca guarda só o que ainda pode vencer.
    const lembrados = marcados.filter((chave) => dataDaChave(chave) >= hoje);
    const ja = new Set(lembrados);
    const pendentes = new Set(lembrados.map(itemDaChave));

    let vencidos: Vencimento[] = [];
    if (visto !== null && visto < ontem) {
      const depoisDoVisto = somarDias(visto, 1);
      const limite = somarDias(hoje, -MAXIMO_DIAS_PARADO);
      vencidos = primeiraDeCada(
        this.deps.relatorios.vencidos(depoisDoVisto > limite ? depoisDoVisto : limite, ontem),
      );
    }
    const itens = this.deps.relatorios
      .vencimentos({ dias: DIAS_DO_LEMBRETE })
      .itens.filter((v) => !ja.has(chaveDoVencimento(v)));
    const novos = primeiraDeCada(itens).filter((v) => !pendentes.has(itemDoVencimento(v)));

    const avisos: NovoAviso[] = [];
    if (vencidos.length > 0) avisos.push(lembreteDosVencidos(vencidos, hoje));
    if (novos.length > 0) avisos.push(lembreteDosVencimentos(novos, hoje));
    // Toda data da janela fica marcada, também a que não entrou no lembrete (a diária).
    if (itens.length > 0 || lembrados.length !== marcados.length)
      this.deps.marcas.gravar(
        MARCA_VENCIMENTOS,
        JSON.stringify([...lembrados, ...itens.map(chaveDoVencimento)]),
      );
    if (visto !== hoje) this.deps.marcas.gravar(MARCA_DIA, hoje);
    for (const aviso of avisos) await this.deps.avisar(aviso);
  }

  /** A sugestão de recorrente que ainda não avisou; as desta conferência, num aviso só. */
  private async recorrencias(): Promise<void> {
    const sugestoes = this.deps.recorrencias.sugestoes();
    if (sugestoes.length === 0) return;
    const avisadas = lerLista(this.deps.marcas.ler(MARCA_RECORRENCIAS));
    const ja = new Set(avisadas);
    const novas = sugestoes.filter((s) => !ja.has(s.chave));
    if (novas.length === 0) return;
    const moedas = new Map(this.deps.contas.contas({ todas: true }).map((c) => [c.id, c.moeda]));
    const aviso = avisoDasRecorrencias(
      novas.map((s) => ({
        chave: s.chave,
        descricao: s.descricao,
        valorCentavos: s.valorCentavos,
        moeda: moedas.get(s.contaId) ?? MOEDA_PADRAO,
        meses: s.ocorrencias.length,
      })),
    );
    const todas = [...avisadas, ...novas.map((s) => s.chave)].slice(-RECORRENCIAS_NA_MARCA);
    this.deps.marcas.gravar(MARCA_RECORRENCIAS, JSON.stringify(todas));
    await this.deps.avisar(aviso);
  }
}

// ---------- Linhas do briefing e do fechamento ----------

/** O que as linhas da Tula leem: o orçamento da semana, o que vence e as saídas. */
export interface FontesDasLinhasDaTula {
  lerFuso: () => string;
  orcamento: Pick<ServicoOrcamento, "orcamento">;
  relatorios: Pick<ServicoRelatorios, "vencimentos">;
  lancamentos: Pick<ServicoLancamentos, "saidasDoPeriodo">;
  agora?: () => Date;
}

/** Quantos vencimentos a linha do briefing nomeia; o resto vira "e mais 2". */
export const VENCIMENTOS_NA_LINHA = 2;

/** O nome do que vence, aparado para a linha caber: título de fora não estica o briefing. */
const NOME_NA_LINHA = 24;

export const LANCAR_O_QUE_FALTOU = "Lançar algo que faltou?";

const aparar = (texto: string) => {
  const limpo = texto.replace(/\s+/g, " ").trim();
  return limpo.length <= NOME_NA_LINHA ? limpo : `${limpo.slice(0, NOME_NA_LINHA - 1).trimEnd()}…`;
};

/** O nome no meio da frase: "a fatura do Nubank", "a parcela de Empréstimo", "Celular". */
export function nomeNaLinha(v: Pick<Vencimento, "tipo" | "descricao">): string {
  if (v.tipo === "divida") return `a parcela de ${aparar(v.descricao)}`;
  if (v.tipo === "fatura")
    return `a ${aparar(`${v.descricao.charAt(0).toLowerCase()}${v.descricao.slice(1)}`)}`;
  return aparar(v.descricao);
}

const hojeNoFuso = (f: Pick<FontesDasLinhasDaTula, "lerFuso" | "agora">) =>
  diaNoFuso(f.agora?.() ?? new Date(), f.lerFuso());

const quantos = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/**
 * A linha da Tula no briefing (AGENTS.md §2, ADR-0039): a semana contra o previsto e o que vence em
 * até 3 dias, numa linha ("Semana: R$ 688,40 de R$ 1.015,00 previstos. Vencem a fatura do Nubank
 * hoje (R$ 452,10) e Celular no domingo (R$ 59,90)."). Sem orçamento, a semana é o que saiu dela,
 * por moeda; a recorrente diária, só na primeira data. Ao modelo vão os números sem os nomes, que o
 * usuário escreveu; no modo privacidade, sem valor nem nome. Sem gasto na semana e sem nada
 * vencendo, `null`: a Tula não aparece.
 */
export function resumoDoDiaDaTula(f: FontesDasLinhasDaTula): LinhaDoResumo | null {
  const hoje = hojeNoFuso(f);
  const mes = hoje.slice(0, 7);
  const texto: string[] = [];
  const paraModelo: string[] = [];
  const privado: string[] = [];
  const as = (frase: (m: Mostrar) => string) => {
    texto.push(frase(mostrarValor));
    paraModelo.push(frase(mostrarValor));
    privado.push(frase(esconderValor));
  };

  const semana = f.orcamento.orcamento({ mes }).semana;
  if (semana !== null) {
    if (semana.gastoCentavos > 0)
      as((m) => `Semana: ${m(semana.gastoCentavos)} de ${m(semana.previstoCentavos)} previstos.`);
  } else {
    const { inicio, fim } = semanaNoMes(hoje, mes);
    const saidas = f.lancamentos.saidasDoPeriodo(inicio, fim);
    if (saidas.length > 0)
      as(
        (m) =>
          `Semana: ${listar(
            saidas.map((s) => m(s.saidasCentavos, s.moeda)),
            saidas.length,
          )} em gastos.`,
      );
  }

  const itens = primeiraDeCada(f.relatorios.vencimentos().itens);
  if (itens.length > 0) {
    const quando = (v: Vencimento) => quandoVence(v.venceEm, hoje);
    const valor = (v: Vencimento, m: Mostrar) => `(${m(v.valorCentavos, v.moeda)})`;
    const verbo = itens.length === 1 ? "Vence" : "Vencem";
    const contas = itens.length === 1 ? "Vence 1 conta" : `Vencem ${itens.length} contas`;
    texto.push(
      `${verbo} ${listar(
        itens.map((v) => `${nomeNaLinha(v)} ${quando(v)} ${valor(v, mostrarValor)}`),
        VENCIMENTOS_NA_LINHA,
      )}.`,
    );
    paraModelo.push(
      `${contas}: ${listar(
        itens.map((v) => `${quando(v)} ${valor(v, mostrarValor)}`),
        VENCIMENTOS_NA_LINHA,
      )}.`,
    );
    privado.push(`${contas}: ${listar(itens.map(quando), VENCIMENTOS_NA_LINHA)}.`);
  }

  if (texto.length === 0) return null;
  return { texto: texto.join(" "), paraModelo: paraModelo.join(" "), privado: privado.join(" ") };
}

/**
 * A linha da Tula no fechamento (AGENTS.md §2): o gasto do dia, por moeda, e "Lançar algo que
 * faltou?", que a janela liga à captura ("Hoje: R$ 86,40 em 3 lançamentos. Lançar algo que
 * faltou?"). Sem gasto lançado hoje, `null`: a Tula só aparece com novidade (AGENTS.md §2).
 */
export function resumoDoFechamentoDaTula(f: FontesDasLinhasDaTula): LinhaDoResumo | null {
  const hoje = hojeNoFuso(f);
  const saidas = f.lancamentos.saidasDoPeriodo(hoje, hoje);
  if (saidas.length === 0) return null;
  const n = saidas.reduce((total, s) => total + s.lancamentos, 0);
  const frase = (m: Mostrar) =>
    `Hoje: ${listar(
      saidas.map((s) => m(s.saidasCentavos, s.moeda)),
      saidas.length,
    )} em ${quantos(n, "lançamento", "lançamentos")}. ${LANCAR_O_QUE_FALTOU}`;
  return { texto: frase(mostrarValor), privado: frase(esconderValor) };
}
