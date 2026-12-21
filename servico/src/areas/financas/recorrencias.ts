import type { DatabaseSync } from "node:sqlite";
import {
  MOEDA_PADRAO,
  type Apagados,
  type MudancaFinancas,
  type MudancaRecorrente,
  type NovaRecorrente,
  type Origem,
  type PedidoRecorrente,
  type PedidoSugestaoRecorrente,
  type Recorrente,
  type SugestaoRecorrente,
  type Vencimento,
} from "@moductus/contrato";
import { z } from "zod";
import type { MarcasDosVigias } from "../../agentes/vigias/marcas.ts";
import { colunasDeOrigem, DO_USUARIO, type Carimbo } from "../../banco/tabela.ts";
import { novoId } from "../../banco/ulid.ts";
import { diasNoIntervalo, escreverRecorrencia, lerRecorrencia, proximoDia } from "../dia/recorrencia.ts";
import { diaNoFuso, diasEntre, diasNoMes, somarDias } from "../dia/tempo.ts";
import { chaveDescricao } from "./categorias.ts";

/**
 * Recorrentes da Tula (DATA.md §3, ADR-0046): contas fixas e assinaturas com a regra como RRULE do
 * relógio do dia (ADR-0034) e a próxima data que sai dela; o que vence nos próximos dias; e a
 * detecção por código, que olha os lançamentos e sugere, nunca cria sozinha. A recorrente não lança
 * nada: o gasto chega pelo extrato, pela captura ou por você.
 *
 * A próxima data anda pela regra do relógio do dia, sem regra própria: "todo dia 31" pula o mês que
 * não tem 31, como no RFC 5545. `proxima_em` guarda a próxima data do momento em que a recorrente
 * foi gravada, e é dela que a regra conta (o DTSTART); quem lê recebe a primeira data de hoje em
 * diante, sem gravar nada.
 */

export class ErroDasRecorrencias extends Error {}

export const MENSAGEM_RECORRENTE_NAO_ENCONTRADA = "recorrente não encontrada";
export const MENSAGEM_REGRA_DE_FORA = (motivo: string) =>
  `o Moductus não sabe repetir esta regra (${motivo})`;
export const MENSAGEM_REGRA_SEM_DATA = "a regra acaba antes da primeira data";
export const MENSAGEM_CONTA_NAO_ENCONTRADA = "conta não encontrada";
export const MENSAGEM_CATEGORIA_NAO_ENCONTRADA = "categoria não encontrada";
export const MENSAGEM_CATEGORIA_ARQUIVADA = "a categoria está arquivada";
export const MENSAGEM_SUGESTAO_NAO_ENCONTRADA = "essa sugestão não está mais na lista";

/** O que vence "em breve": hoje e os próximos 3 dias (os avisos da Tula e o resumo). */
export const DIAS_VENCENDO = 3;
/** Quantos meses de lançamentos, além do atual, a detecção lê. */
export const JANELA_MESES = 6;
/** Quantos meses seguidos fazem uma recorrência (ADR-0046). */
export const MESES_SEGUIDOS = 3;
/** A maior diferença entre os valores da série, em % do menor (ADR-0046). */
export const DIFERENCA_PERCENTUAL = 10;
/** O intervalo entre uma vez e a seguinte, em dias (ADR-0046). */
export const INTERVALO_MINIMO = 28;
export const INTERVALO_MAXIMO = 31;
/**
 * A série ainda corre se a última vez foi há até 62 dias: um mês e a folga do extrato do mês que
 * ainda não chegou. A assinatura cancelada há mais tempo não vira sugestão.
 */
export const SERIE_PARADA_DIAS = 62;
/**
 * O pagamento atrasado até este tanto de dias ainda paga a data que venceu. Com as datas a até 5
 * dias uma da outra, a tolerância é metade da distância, para as janelas não se cruzarem.
 */
export const TOLERANCIA_ATRASO_DIAS = 5;
/** As sugestões já respondidas, aceitas ou recusadas, em `vigias_marcas`: uma vez por descrição. */
export const MARCA_RESPONDIDAS = "tula.recorrencias_respondidas";

// ---------- Datas da regra ----------

/** Lê a regra que a recorrente vai guardar: só a que o relógio do dia sabe repetir. */
export function exigirRegra(regra: string): void {
  const leitura = lerRecorrencia(regra);
  if (!leitura.entendida) throw new ErroDasRecorrencias(MENSAGEM_REGRA_DE_FORA(leitura.motivo));
}

/**
 * O primeiro dia, de `desde` em diante (ele incluído), em que a regra cai. Sem `BYDAY` nem
 * `BYMONTHDAY`, o padrão vem do próprio começo ("todo mês" a partir de 20/12 é todo dia 20), e
 * `desde` já é a primeira. Com eles, `desde` só é a primeira se cair na regra; senão, é a primeira
 * depois dele, e o intervalo conta do período de `desde`. O `COUNT` não limita a busca (ele conta a
 * partir da primeira), o `UNTIL`, sim. `null` quando a regra acaba antes ou o Moductus não a expande.
 */
export function primeiraOcorrencia(regra: string, desde: string): string | null {
  const leitura = lerRecorrencia(regra);
  if (!leitura.entendida) return null;
  const r = leitura.regra;
  if (r.diasDaSemana.length === 0 && r.diasDoMes.length === 0) {
    return r.ate !== null && r.ate.dia < desde ? null : desde;
  }
  // `desde` cai na regra? Sem intervalo, sem COUNT e sem UNTIL, todo período vale.
  const soOsDias = escreverRecorrencia({ ...r, intervalo: 1, contagem: null, ate: null });
  const vespera = somarDias(desde, -1);
  const caiNoDia = proximoDia(soOsDias, vespera, vespera) === desde;
  if (caiNoDia) return r.ate !== null && r.ate.dia < desde ? null : desde;
  return proximoDia(escreverRecorrencia({ ...r, contagem: null }), desde, desde);
}

/**
 * A primeira data de hoje em diante, pela regra que conta a partir de `ancora` (uma data da regra).
 * `null` quando a regra acabou ou o Moductus não a expande.
 */
export function proximaAPartirDe(regra: string, ancora: string, hoje: string): string | null {
  if (!lerRecorrencia(regra).entendida) return null;
  if (ancora >= hoje) return ancora;
  return proximoDia(regra, ancora, somarDias(hoje, -1));
}

// ---------- Detecção ----------

/** O lançamento como a detecção o lê: fora transferência, parcela, pagamento de dívida e o já ligado. */
export interface LancamentoParaDetectar {
  id: string;
  contaId: string;
  data: string;
  descricao: string;
  valorCentavos: number;
  categoriaId: string | null;
}

/**
 * Uma série achada: a descrição, o valor, a categoria e a conta da última vez, a regra que ela sugere
 * e as 3 últimas datas.
 */
export interface Deteccao {
  chave: string;
  descricao: string;
  valorCentavos: number;
  categoriaId: string | null;
  contaId: string;
  ultima: string;
  regra: string;
  ocorrencias: string[];
}

/**
 * A chave de uma descrição: a descrição normalizada, sem acento nem números (a mesma do "lançamento
 * igual" das categorias), com o sentido: a devolução de uma assinatura não se mistura com ela.
 */
export function chaveDaRecorrencia(descricao: string, valorCentavos: number): string | null {
  const chave = chaveDescricao(descricao);
  if (chave === "") return null;
  return `${valorCentavos < 0 ? "saida" : "entrada"}:${chave}`;
}

const indiceDoMes = (dia: string) => Number(dia.slice(0, 4)) * 12 + Number(dia.slice(5, 7)) - 1;
const doisDigitos = (n: number) => String(n).padStart(2, "0");

/** O primeiro dia do mês, 6 meses antes do de hoje: a detecção lê dele até hoje. */
export function inicioDaJanela(hoje: string): string {
  const indice = Math.max(0, indiceDoMes(hoje) - JANELA_MESES);
  return `${String(Math.floor(indice / 12)).padStart(4, "0")}-${doisDigitos((indice % 12) + 1)}-01`;
}

/** Os valores, sem sinal, ficam a até 10% um do outro: o maior passa do menor em até 10% dele. */
function valoresPerto(valores: readonly number[]): boolean {
  const absolutos = valores.map(Math.abs);
  const menor = Math.min(...absolutos);
  const maior = Math.max(...absolutos);
  return (maior - menor) * 100 <= menor * DIFERENCA_PERCENTUAL;
}

/**
 * A série que termina em `grupo[fim]`, andando só pelos vizinhos imediatos: cada vez entra se vem no
 * mês seguinte ao da anterior, de 28 a 31 dias depois dela, e com os valores da série a até 10%.
 */
function serieAte(grupo: readonly LancamentoParaDetectar[], fim: number): LancamentoParaDetectar[] {
  const serie = [grupo[fim]!];
  for (let i = fim - 1; i >= 0; i--) {
    const anterior = grupo[i]!;
    const seguinte = serie[0]!;
    const intervalo = diasEntre(anterior.data, seguinte.data);
    if (intervalo < INTERVALO_MINIMO || intervalo > INTERVALO_MAXIMO) break;
    if (indiceDoMes(seguinte.data) !== indiceDoMes(anterior.data) + 1) break;
    if (!valoresPerto([anterior.valorCentavos, ...serie.map((l) => l.valorCentavos)])) break;
    serie.unshift(anterior);
  }
  return serie;
}

const ehUltimoDoMes = (dia: string) =>
  Number(dia.slice(8, 10)) === diasNoMes(Number(dia.slice(0, 4)), Number(dia.slice(5, 7)));

/**
 * A regra que a série sugere: todo mês no último dia (`BYMONTHDAY=-1`) quando toda vez caiu no último
 * dia do mês (31/12, 31/01, 28/02); senão, no maior dia da série, para o mês curto não puxar o dia
 * para trás. Mês sem esse dia fica sem data, como no relógio do dia.
 */
export function regraDaSerie(datas: readonly string[]): string {
  if (datas.every(ehUltimoDoMes)) return "FREQ=MONTHLY;BYMONTHDAY=-1";
  return `FREQ=MONTHLY;BYMONTHDAY=${Math.max(...datas.map((d) => Number(d.slice(8, 10))))}`;
}

/**
 * A detecção por código (ADR-0046), uma por descrição: os lançamentos com a mesma chave, em ordem de
 * data. Cada vez a até 62 dias de hoje, da mais recente para trás, é testada como fim de uma série
 * (`serieAte`), e fica a primeira de 3 meses seguidos ou mais: um avulso com a mesma descrição ou
 * uma vez repetida no fim não apagam a série de antes. O mercado de toda semana não tem duas vezes
 * vizinhas a um mês de distância.
 */
export function detectarRecorrencias(
  lancamentos: readonly LancamentoParaDetectar[],
  hoje: string,
): Deteccao[] {
  const grupos = new Map<string, LancamentoParaDetectar[]>();
  for (const l of lancamentos) {
    const chave = chaveDaRecorrencia(l.descricao, l.valorCentavos);
    if (chave === null) continue;
    const grupo = grupos.get(chave);
    if (grupo) grupo.push(l);
    else grupos.set(chave, [l]);
  }
  const achadas: Deteccao[] = [];
  for (const [chave, grupo] of grupos) {
    grupo.sort((a, b) => a.data.localeCompare(b.data) || a.id.localeCompare(b.id));
    let serie: LancamentoParaDetectar[] | null = null;
    for (let fim = grupo.length - 1; fim >= 0; fim--) {
      if (diasEntre(grupo[fim]!.data, hoje) > SERIE_PARADA_DIAS) break;
      const candidata = serieAte(grupo, fim);
      if (candidata.length >= MESES_SEGUIDOS) {
        serie = candidata;
        break;
      }
    }
    if (serie === null) continue;
    const ultima = serie[serie.length - 1]!;
    achadas.push({
      chave,
      descricao: ultima.descricao,
      valorCentavos: ultima.valorCentavos,
      categoriaId: ultima.categoriaId,
      contaId: ultima.contaId,
      ultima: ultima.data,
      regra: regraDaSerie(serie.map((l) => l.data)),
      ocorrencias: serie.slice(-MESES_SEGUIDOS).map((l) => l.data),
    });
  }
  return achadas.sort(
    (a, b) => a.descricao.localeCompare(b.descricao, "pt-BR") || a.chave.localeCompare(b.chave),
  );
}

// ---------- Repositório ----------

interface LinhaRecorrencia {
  id: string;
  descricao: string;
  valor_centavos: number;
  categoria_id: string | null;
  conta_id: string | null;
  regra: string;
  proxima_em: string | null;
  ativa: 0 | 1;
  detectada_automaticamente: 0 | 1;
  origem: Origem;
  agente_id: string | null;
  execucao_id: string | null;
  criado_em: string;
  atualizado_em: string;
  /** A moeda da conta, quando há conta viva. */
  moeda: string | null;
}

/** Uma data em que a recorrente deve cair e que nenhum lançamento pagou, com o valor estimado com sinal. */
export interface RecorrentePrevista {
  recorrenteId: string;
  dia: string;
  valorCentavos: number;
  moeda: string;
}

/** O que a recorrente guarda e o serviço grava inteiro, na criação e em cada mudança. */
export interface CamposRecorrencia {
  descricao: string;
  valorCentavos: number;
  categoriaId: string | null;
  contaId: string | null;
  regra: string;
  proximaEm: string | null;
  ativa: boolean;
  detectadaAutomaticamente: boolean;
}

const SELECT_RECORRENCIA = `
  SELECT r.id, r.descricao, r.valor_centavos, r.categoria_id, r.conta_id, r.regra, r.proxima_em,
         r.ativa, r.detectada_automaticamente, r.origem, r.agente_id, r.execucao_id, r.criado_em,
         r.atualizado_em, c.moeda
    FROM recorrencias AS r
    LEFT JOIN contas AS c ON c.id = r.conta_id AND c.apagado_em IS NULL`;

/** O lançamento como a conciliação da previsão o lê: na moeda da conta. */
export interface LancamentoParaConciliar {
  id: string;
  contaId: string;
  data: string;
  descricao: string;
  descricaoOriginal: string | null;
  valorCentavos: number;
  moeda: string;
  categoriaId: string | null;
  recorrenciaId: string | null;
}

/** `recorrencias` (migração 031) e os lançamentos que a detecção lê (030). */
export class RepositorioRecorrencias {
  constructor(private readonly db: DatabaseSync) {}

  /** Vivas (fora da lixeira), ativas e pausadas. */
  listar(): LinhaRecorrencia[] {
    return this.db
      .prepare(`${SELECT_RECORRENCIA} WHERE r.apagado_em IS NULL ORDER BY r.id`)
      .all() as unknown as LinhaRecorrencia[];
  }

  viva(id: string): LinhaRecorrencia | null {
    return (
      (this.db.prepare(`${SELECT_RECORRENCIA} WHERE r.id = ? AND r.apagado_em IS NULL`).get(id) as
        LinhaRecorrencia | undefined) ?? null
    );
  }

  criar(id: string, c: CamposRecorrencia, agora: string, carimbo: Carimbo): void {
    const o = colunasDeOrigem(carimbo);
    this.db
      .prepare(
        `INSERT INTO recorrencias (id, descricao, valor_centavos, categoria_id, conta_id, regra,
           proxima_em, ativa, detectada_automaticamente, criado_em, atualizado_em, origem, agente_id,
           execucao_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        c.descricao,
        c.valorCentavos,
        c.categoriaId,
        c.contaId,
        c.regra,
        c.proximaEm,
        c.ativa ? 1 : 0,
        c.detectadaAutomaticamente ? 1 : 0,
        agora,
        agora,
        o.origem,
        o.agente_id,
        o.execucao_id,
      );
  }

  gravar(id: string, c: CamposRecorrencia, agora: string, carimbo: Carimbo): void {
    const o = colunasDeOrigem(carimbo);
    this.db
      .prepare(
        `UPDATE recorrencias SET descricao = ?, valor_centavos = ?, categoria_id = ?, conta_id = ?,
           regra = ?, proxima_em = ?, ativa = ?, detectada_automaticamente = ?, atualizado_em = ?,
           origem = ?, agente_id = ?, execucao_id = ?
         WHERE id = ? AND apagado_em IS NULL`,
      )
      .run(
        c.descricao,
        c.valorCentavos,
        c.categoriaId,
        c.contaId,
        c.regra,
        c.proximaEm,
        c.ativa ? 1 : 0,
        c.detectadaAutomaticamente ? 1 : 0,
        agora,
        o.origem,
        o.agente_id,
        o.execucao_id,
        id,
      );
  }

  apagar(id: string, agora: string, carimbo: Carimbo): void {
    const o = colunasDeOrigem(carimbo);
    this.db
      .prepare(
        `UPDATE recorrencias SET apagado_em = ?, atualizado_em = ?, origem = ?, agente_id = ?, execucao_id = ?
          WHERE id = ? AND apagado_em IS NULL`,
      )
      .run(agora, agora, o.origem, o.agente_id, o.execucao_id, id);
  }

  contaViva(id: string): boolean {
    return this.db.prepare("SELECT 1 FROM contas WHERE id = ? AND apagado_em IS NULL").get(id) !== undefined;
  }

  /** A categoria viva e se está arquivada, ou nada quando ela não existe. */
  categoria(id: string): { arquivada: boolean } | null {
    const linha = this.db
      .prepare("SELECT arquivada FROM categorias WHERE id = ? AND apagado_em IS NULL")
      .get(id) as { arquivada: 0 | 1 } | undefined;
    return linha ? { arquivada: linha.arquivada === 1 } : null;
  }

  /**
   * Os lançamentos vivos de `inicio` a `fim` nas contas ativas que a detecção lê: fora as
   * transferências, as parcelas de compra, os pagamentos de dívida e os já ligados a uma recorrente.
   */
  paraDetectar(inicio: string, fim: string): LancamentoParaDetectar[] {
    return this.db
      .prepare(
        `SELECT l.id, l.conta_id AS contaId, l.data, l.descricao, l.valor_centavos AS valorCentavos,
                l.categoria_id AS categoriaId
           FROM lancamentos AS l
           JOIN contas AS c ON c.id = l.conta_id AND c.apagado_em IS NULL AND c.ativa = 1
          WHERE l.apagado_em IS NULL AND l.data BETWEEN ? AND ?
            AND l.transferencia_id IS NULL AND l.compra_id IS NULL AND l.parcela_total IS NULL
            AND l.divida_id IS NULL AND l.recorrencia_id IS NULL
          ORDER BY l.data, l.id`,
      )
      .all(inicio, fim) as unknown as LancamentoParaDetectar[];
  }

  /**
   * Os lançamentos vivos de `inicio` a `fim` que podem pagar uma data de recorrente: fora as
   * transferências, as parcelas de compra e os pagamentos de dívida (a previsão conta as parcelas à
   * parte). Contas arquivadas entram: o que foi pago por elas foi pago.
   */
  paraConciliar(inicio: string, fim: string): LancamentoParaConciliar[] {
    return this.db
      .prepare(
        `SELECT l.id, l.conta_id AS contaId, l.data, l.descricao, l.descricao_original AS descricaoOriginal,
                l.valor_centavos AS valorCentavos, c.moeda, l.categoria_id AS categoriaId,
                l.recorrencia_id AS recorrenciaId
           FROM lancamentos AS l
           JOIN contas AS c ON c.id = l.conta_id AND c.apagado_em IS NULL
          WHERE l.apagado_em IS NULL AND l.data BETWEEN ? AND ?
            AND l.transferencia_id IS NULL AND l.parcela_total IS NULL AND l.divida_id IS NULL
          ORDER BY l.data, l.id`,
      )
      .all(inicio, fim) as unknown as LancamentoParaConciliar[];
  }

  /** Por `SAVEPOINT`, não `BEGIN`: a área pode ser chamada de dentro de outra transação. */
  transacao<T>(fazer: () => T): T {
    this.db.exec("SAVEPOINT recorrencias");
    try {
      const resultado = fazer();
      this.db.exec("RELEASE recorrencias");
      return resultado;
    } catch (erro) {
      this.db.exec("ROLLBACK TO recorrencias");
      this.db.exec("RELEASE recorrencias");
      throw erro;
    }
  }
}

// ---------- Conciliação da previsão ----------

/** Uma data da recorrente com a janela em que um lançamento a paga, `(desde, ate]`. */
interface DataParaConciliar {
  linha: LinhaRecorrencia;
  moeda: string;
  dia: string;
  desde: string;
  ate: string;
  paga: boolean;
}

/** O mesmo dia `n` meses antes, ou `null` quando o mês não tem o dia. */
function mesesAntes(dia: string, n: number): string | null {
  const [ano, mes, doMes] = dia.split("-").map(Number) as [number, number, number];
  const indice = ano * 12 + mes - 1 - n;
  const novoAno = Math.floor(indice / 12);
  const novoMes = (indice % 12) + 1;
  if (doMes > diasNoMes(novoAno, novoMes)) return null;
  return `${String(novoAno).padStart(4, "0")}-${String(novoMes).padStart(2, "0")}-${String(doMes).padStart(2, "0")}`;
}

/**
 * A data da regra logo antes de `primeira`, mesmo antes da âncora (quando a recorrente nasceu depois
 * dela): a mesma regra, sem `COUNT` nem `UNTIL`, começando períodos inteiros antes da âncora, para o
 * intervalo não mudar de fase. `null` quando o Moductus não expande a regra.
 */
function anteriorDaRegra(regra: string, ancora: string, primeira: string): string | null {
  const leitura = lerRecorrencia(regra);
  if (!leitura.entendida) return null;
  const r = leitura.regra;
  const livre = escreverRecorrencia({ ...r, contagem: null, ate: null });
  const semDias = r.diasDaSemana.length === 0 && r.diasDoMes.length === 0;
  const passo = { DAILY: 1, WEEKLY: 7, MONTHLY: 31, YEARLY: 366 }[r.frequencia] * r.intervalo;
  const limite = somarDias(primeira, -(passo + 1));
  for (let n = 1; n <= 1000; n++) {
    const periodos = r.intervalo * n;
    const recuado =
      r.frequencia === "DAILY"
        ? somarDias(ancora, -periodos)
        : r.frequencia === "WEEKLY"
          ? somarDias(ancora, -7 * periodos)
          : mesesAntes(ancora, r.frequencia === "MONTHLY" ? periodos : 12 * periodos);
    if (recuado === null || recuado > limite) continue;
    // Sem dia na regra, o padrão vem do começo: o recuado já é uma data dela.
    const virtual = semDias ? recuado : primeiraOcorrencia(livre, recuado);
    if (virtual === null || virtual >= primeira) return null;
    return diasNoIntervalo(livre, virtual, virtual, somarDias(primeira, -1)).ocorrencias.at(-1) ?? null;
  }
  return null;
}

/** Na moeda, no sentido e na conta (quando a recorrente tem conta) dela, e não ligado a outra. */
function mesmaOrigem(l: LinhaRecorrencia, moeda: string, x: LancamentoParaConciliar): boolean {
  return (
    x.recorrenciaId === null &&
    x.moeda === moeda &&
    Math.sign(x.valorCentavos) === Math.sign(l.valor_centavos) &&
    (l.conta_id === null || x.contaId === l.conta_id)
  );
}

/**
 * O lançamento paga a recorrente pela ligação ou pela descrição: o ligado a ela; ou, da mesma
 * origem, com a descrição (ou a original do extrato) de chave igual à da recorrente.
 */
function pagaPelaDescricao(l: LinhaRecorrencia, moeda: string, x: LancamentoParaConciliar): boolean {
  if (x.recorrenciaId !== null) return x.recorrenciaId === l.id;
  if (!mesmaOrigem(l, moeda, x)) return false;
  const chave = chaveDescricao(l.descricao);
  return (
    chave !== "" &&
    (chaveDescricao(x.descricao) === chave ||
      (x.descricaoOriginal !== null && chaveDescricao(x.descricaoOriginal) === chave))
  );
}

/** A reserva: da mesma origem, na categoria da recorrente, com o valor a até 10% do dela. */
function pagaPelaCategoria(l: LinhaRecorrencia, moeda: string, x: LancamentoParaConciliar): boolean {
  return (
    mesmaOrigem(l, moeda, x) &&
    l.categoria_id !== null &&
    x.categoriaId === l.categoria_id &&
    valoresPerto([x.valorCentavos, l.valor_centavos])
  );
}

// ---------- Serviço ----------

export interface DepsRecorrencias {
  /** O fuso de `config`, lido a cada pergunta: "hoje" muda quando o fuso muda. */
  lerFuso: () => string;
  /** Onde ficam as sugestões já respondidas (`vigias_marcas`, deste PC). */
  marcas: MarcasDosVigias;
}

export interface AvisosRecorrencias {
  /** O que mudou no dinheiro, de qualquer janela ou ferramenta (`financas.mudou`). */
  mudou: (mudanca: MudancaFinancas) => void;
}

export interface OpcoesRecorrencias {
  agora?: () => Date;
  gerarId?: () => string;
}

const Respondidas = z.array(z.string());

export class ServicoRecorrencias {
  private readonly agora: () => Date;
  private readonly gerarId: () => string;

  constructor(
    private readonly repo: RepositorioRecorrencias,
    private readonly deps: DepsRecorrencias,
    private readonly avisos: AvisosRecorrencias,
    opcoes: OpcoesRecorrencias = {},
  ) {
    this.agora = opcoes.agora ?? (() => new Date());
    this.gerarId = opcoes.gerarId ?? novoId;
  }

  /** Pela próxima data: as ativas primeiro (a sem data por último), depois as pausadas. */
  listar(): Recorrente[] {
    const hoje = this.hoje();
    const recorrentes = this.repo.listar().map((l) => paraRecorrente(l, hoje));
    return recorrentes.sort(
      (a, b) =>
        Number(b.ativa) - Number(a.ativa) ||
        Number(a.proximaEm === null) - Number(b.proximaEm === null) ||
        (a.proximaEm ?? "").localeCompare(b.proximaEm ?? "") ||
        a.descricao.localeCompare(b.descricao, "pt-BR") ||
        a.id.localeCompare(b.id),
    );
  }

  /** A primeira data é o primeiro dia da regra a partir de `comecaEm`, ou de hoje. */
  criar(nova: NovaRecorrente, carimbo: Carimbo = DO_USUARIO): Recorrente {
    exigirRegra(nova.regra);
    const categoriaId = this.exigirCategoria(nova.categoriaId ?? null);
    const contaId = this.exigirConta(nova.contaId ?? null);
    const id = this.gerarId();
    this.repo.criar(
      id,
      {
        descricao: nova.descricao,
        valorCentavos: nova.valorCentavos,
        categoriaId,
        contaId,
        regra: nova.regra,
        proximaEm: this.exigirPrimeira(nova.regra, nova.comecaEm ?? this.hoje()),
        ativa: true,
        detectadaAutomaticamente: false,
      },
      this.instante(),
      carimbo,
    );
    return this.avisar(this.exigir(id));
  }

  /**
   * Mudança parcial. Regra nova recomeça do primeiro dia dela a partir de hoje, ou, com a data atual
   * no futuro (um "Começa em" adiante), do primeiro dia do mês dela; sem regra nova, a data segue a
   * mesma regra. `ativa: false` pausa e `true` retoma: a próxima data volta a ser a primeira de hoje
   * em diante, e com `COUNT` as datas que passaram na pausa contam.
   */
  definir(mudanca: MudancaRecorrente, carimbo: Carimbo = DO_USUARIO): Recorrente {
    const atual = camposDe(this.exigir(mudanca.id));
    const regraNova = mudanca.regra !== undefined && mudanca.regra !== atual.regra;
    if (regraNova) exigirRegra(mudanca.regra!);
    // Retomada: as datas que caíram na pausa não ficam para trás como vencidas.
    const retomada =
      !regraNova && !atual.ativa && mudanca.ativa === true && atual.proximaEm !== null
        ? retomar(atual.regra, atual.proximaEm, this.hoje())
        : null;
    const regra = retomada?.regra ?? mudanca.regra ?? atual.regra;
    const nova: CamposRecorrencia = {
      descricao: mudanca.descricao ?? atual.descricao,
      valorCentavos: mudanca.valorCentavos ?? atual.valorCentavos,
      // A categoria que já era dela fica, mesmo arquivada depois; só a trocada é conferida.
      categoriaId:
        mudanca.categoriaId === undefined || mudanca.categoriaId === atual.categoriaId
          ? atual.categoriaId
          : this.exigirCategoria(mudanca.categoriaId),
      contaId: mudanca.contaId === undefined ? atual.contaId : this.exigirConta(mudanca.contaId),
      regra,
      proximaEm:
        retomada?.proximaEm ??
        (regraNova || atual.proximaEm === null
          ? this.exigirPrimeira(regra, recomeco(atual.proximaEm, this.hoje()))
          : atual.proximaEm),
      ativa: mudanca.ativa ?? atual.ativa,
      detectadaAutomaticamente: atual.detectadaAutomaticamente,
    };
    this.repo.gravar(mudanca.id, nova, this.instante(), carimbo);
    return this.avisar(this.exigir(mudanca.id));
  }

  /** Manda à lixeira. Os lançamentos ligados a ela ficam como estão. */
  apagar(pedido: PedidoRecorrente, carimbo: Carimbo = DO_USUARIO): Apagados {
    const atual = this.exigir(pedido.id);
    this.repo.apagar(atual.id, this.instante(), carimbo);
    this.avisos.mudou({ partes: ["recorrentes"], lancamentos: [], apagados: [] });
    return { ids: [atual.id] };
  }

  /**
   * As sugestões da detecção por código, uma por descrição: fora as já respondidas (aceitas ou
   * recusadas não voltam) e as que já têm uma recorrente viva com a mesma descrição.
   */
  sugestoes(): SugestaoRecorrente[] {
    const hoje = this.hoje();
    const respondidas = new Set(this.respondidas());
    const jaTem = new Set(
      this.repo
        .listar()
        .map((l) => chaveDaRecorrencia(l.descricao, l.valor_centavos))
        .filter((c) => c !== null),
    );
    const sugestoes: SugestaoRecorrente[] = [];
    for (const d of detectarRecorrencias(this.repo.paraDetectar(inicioDaJanela(hoje), hoje), hoje)) {
      if (respondidas.has(d.chave) || jaTem.has(d.chave)) continue;
      // A próxima depois da última vez, de hoje em diante: a de hoje já veio.
      const depoisDe = d.ultima >= hoje ? d.ultima : somarDias(hoje, -1);
      const proximaEm = proximoDia(d.regra, d.ultima, depoisDe);
      if (proximaEm === null) continue;
      sugestoes.push({
        chave: d.chave,
        descricao: d.descricao,
        valorCentavos: d.valorCentavos,
        categoriaId: d.categoriaId,
        contaId: d.contaId,
        regra: d.regra,
        proximaEm,
        ocorrencias: d.ocorrencias,
      });
    }
    return sugestoes;
  }

  /**
   * "Criar recorrente" da sugestão: nasce como ela veio, marcada como detectada, e a descrição não é
   * sugerida de novo. Tudo numa transação.
   */
  aceitar(pedido: PedidoSugestaoRecorrente, carimbo: Carimbo = DO_USUARIO): Recorrente {
    const sugestao = this.exigirSugestao(pedido.chave);
    const id = this.gerarId();
    this.repo.transacao(() => {
      this.repo.criar(
        id,
        {
          descricao: sugestao.descricao,
          valorCentavos: sugestao.valorCentavos,
          categoriaId: this.categoriaQueServe(sugestao.categoriaId),
          contaId: sugestao.contaId,
          regra: sugestao.regra,
          proximaEm: sugestao.proximaEm,
          ativa: true,
          detectadaAutomaticamente: true,
        },
        this.instante(),
        carimbo,
      );
      this.responder(sugestao.chave);
    });
    return this.avisar(this.exigir(id));
  }

  /** Recusada não volta, nem depois de reiniciar; devolve as que sobraram. */
  recusar(pedido: PedidoSugestaoRecorrente): SugestaoRecorrente[] {
    const sugestao = this.exigirSugestao(pedido.chave);
    this.responder(sugestao.chave);
    this.avisos.mudou({ partes: ["recorrentes"], lancamentos: [], apagados: [] });
    return this.sugestoes();
  }

  /**
   * O que vence de hoje até `dias` adiante (3 sem o número, como os avisos da Tula): cada data das
   * recorrentes ativas de saída no período. A de entrada (salário) não vence; o valor estimado vem
   * sem sinal, na moeda da conta (real, sem conta).
   */
  vencendo(dias: number = DIAS_VENCENDO): Vencimento[] {
    const hoje = this.hoje();
    const ate = somarDias(hoje, dias);
    const vencimentos: Vencimento[] = [];
    for (const l of this.repo.listar()) {
      if (l.ativa === 0 || l.valor_centavos >= 0) continue;
      const ancora = l.proxima_em ?? primeiraOcorrencia(l.regra, hoje);
      if (ancora === null) continue;
      for (const venceEm of diasNoIntervalo(l.regra, ancora, hoje, ate, dias + 1).ocorrencias) {
        vencimentos.push({
          tipo: "recorrente",
          itemId: l.id,
          descricao: l.descricao,
          venceEm,
          valorCentavos: -l.valor_centavos,
          moeda: l.moeda ?? MOEDA_PADRAO,
          contaId: l.conta_id,
        });
      }
    }
    return vencimentos.sort(
      (a, b) =>
        a.venceEm.localeCompare(b.venceEm) ||
        a.descricao.localeCompare(b.descricao, "pt-BR") ||
        a.itemId.localeCompare(b.itemId),
    );
  }

  /**
   * O que venceu de `inicio` a `fim` e segue em aberto: cada data das recorrentes ativas de saída
   * que nenhum lançamento pagou, pela mesma conciliação da previsão ({@link previstas}). O valor
   * estimado vem sem sinal, na moeda da conta (real, sem conta).
   */
  vencidas(inicio: string, fim: string): Vencimento[] {
    const porId = new Map(this.repo.listar().map((l) => [l.id, l]));
    const vencidas: Vencimento[] = [];
    for (const p of this.previstas(inicio, fim)) {
      const l = porId.get(p.recorrenteId);
      if (!l || p.valorCentavos >= 0) continue;
      vencidas.push({
        tipo: "recorrente",
        itemId: l.id,
        descricao: l.descricao,
        venceEm: p.dia,
        valorCentavos: -p.valorCentavos,
        moeda: p.moeda,
        contaId: l.conta_id,
      });
    }
    return vencidas;
  }

  /**
   * Cada data das recorrentes ativas de `inicio` a `fim`, inclusive, que nenhum lançamento pagou,
   * com o valor estimado com sinal (a de entrada, positivo) e a moeda da conta (real, sem conta): a
   * previsão do mês. Cada data D tem a janela (anterior + 5, D + 5], com a anterior pela mesma
   * regra mesmo antes da âncora (uma data virtual, só para a janela): as janelas de uma recorrente
   * não se cruzam, e o atraso de uma data nunca paga a seguinte. Em duas passadas, cada lançamento,
   * do mais antigo ao mais novo, paga a data em aberto mais antiga em cuja janela cai: primeiro o
   * ligado à recorrente e o de descrição igual (`pagaPelaDescricao`), em toda a janela; depois o da
   * mesma categoria com o valor perto (`pagaPelaCategoria`), só de 31 dias antes da data em diante.
   * A data que já passou sem lançamento continua prevista.
   */
  previstas(inicio: string, fim: string): RecorrentePrevista[] {
    if (fim < inicio) return [];
    const hoje = this.hoje();
    const datas: DataParaConciliar[] = [];
    for (const l of this.repo.listar()) {
      if (l.ativa === 0) continue;
      const ancora = l.proxima_em ?? primeiraOcorrencia(l.regra, hoje);
      if (ancora === null) continue;
      const maximo = diasEntre(inicio, fim) + 1;
      const doMes = diasNoIntervalo(l.regra, ancora, inicio, fim, maximo).ocorrencias;
      if (doMes.length === 0) continue;
      const anterior = anteriorDaRegra(l.regra, ancora, doMes[0]!) ?? somarDias(doMes[0]!, -INTERVALO_MAXIMO);
      const todas = [anterior, ...doMes];
      let menor = Number.POSITIVE_INFINITY;
      for (let i = 1; i < todas.length; i++) menor = Math.min(menor, diasEntre(todas[i - 1]!, todas[i]!));
      const tolerancia = menor <= TOLERANCIA_ATRASO_DIAS ? Math.floor(menor / 2) : TOLERANCIA_ATRASO_DIAS;
      const moeda = l.moeda ?? MOEDA_PADRAO;
      for (let i = 1; i < todas.length; i++) {
        const dia = todas[i]!;
        datas.push({
          linha: l,
          moeda,
          dia,
          desde: somarDias(todas[i - 1]!, tolerancia),
          ate: somarDias(dia, tolerancia),
          paga: false,
        });
      }
    }
    if (datas.length === 0) return [];

    datas.sort((a, b) => a.dia.localeCompare(b.dia) || a.linha.id.localeCompare(b.linha.id));
    const desde = datas.reduce((menor, d) => (d.desde < menor ? d.desde : menor), datas[0]!.desde);
    const ate = datas.reduce((maior, d) => (d.ate > maior ? d.ate : maior), datas[0]!.ate);
    const lancamentos = this.repo.paraConciliar(somarDias(desde, 1), ate);
    const usados = new Set<string>();
    const passadas = [
      (d: DataParaConciliar, x: LancamentoParaConciliar) => pagaPelaDescricao(d.linha, d.moeda, x),
      (d: DataParaConciliar, x: LancamentoParaConciliar) =>
        x.data >= somarDias(d.dia, -INTERVALO_MAXIMO) && pagaPelaCategoria(d.linha, d.moeda, x),
    ];
    for (const bate of passadas) {
      for (const x of lancamentos) {
        if (usados.has(x.id)) continue;
        const paga = datas.find((d) => !d.paga && x.data > d.desde && x.data <= d.ate && bate(d, x));
        if (!paga) continue;
        paga.paga = true;
        usados.add(x.id);
      }
    }
    return datas
      .filter((d) => !d.paga)
      .map((d) => ({
        recorrenteId: d.linha.id,
        dia: d.dia,
        valorCentavos: d.linha.valor_centavos,
        moeda: d.moeda,
      }));
  }

  // ----- Apoio -----

  private exigir(id: string): LinhaRecorrencia {
    const linha = this.repo.viva(id);
    if (!linha) throw new ErroDasRecorrencias(MENSAGEM_RECORRENTE_NAO_ENCONTRADA);
    return linha;
  }

  private exigirPrimeira(regra: string, desde: string): string {
    const primeira = primeiraOcorrencia(regra, desde);
    if (primeira === null) throw new ErroDasRecorrencias(MENSAGEM_REGRA_SEM_DATA);
    return primeira;
  }

  private exigirConta(id: string | null): string | null {
    if (id !== null && !this.repo.contaViva(id)) throw new ErroDasRecorrencias(MENSAGEM_CONTA_NAO_ENCONTRADA);
    return id;
  }

  private exigirCategoria(id: string | null): string | null {
    if (id === null) return null;
    const categoria = this.repo.categoria(id);
    if (categoria === null) throw new ErroDasRecorrencias(MENSAGEM_CATEGORIA_NAO_ENCONTRADA);
    if (categoria.arquivada) throw new ErroDasRecorrencias(MENSAGEM_CATEGORIA_ARQUIVADA);
    return id;
  }

  /** A categoria da sugestão só vai junto se ainda dá para usar; arquivada ou apagada, fica sem. */
  private categoriaQueServe(id: string | null): string | null {
    if (id === null) return null;
    const categoria = this.repo.categoria(id);
    return categoria === null || categoria.arquivada ? null : id;
  }

  private exigirSugestao(chave: string): SugestaoRecorrente {
    const sugestao = this.sugestoes().find((s) => s.chave === chave);
    if (!sugestao) throw new ErroDasRecorrencias(MENSAGEM_SUGESTAO_NAO_ENCONTRADA);
    return sugestao;
  }

  /** As chaves já respondidas; a marca que não se lê (outra versão, mexida à mão) vale como vazia. */
  private respondidas(): string[] {
    const valor = this.deps.marcas.ler(MARCA_RESPONDIDAS);
    if (valor === null) return [];
    try {
      const lidas = Respondidas.safeParse(JSON.parse(valor));
      return lidas.success ? lidas.data : [];
    } catch {
      return [];
    }
  }

  private responder(chave: string): void {
    const respondidas = this.respondidas();
    if (respondidas.includes(chave)) return;
    this.deps.marcas.gravar(MARCA_RESPONDIDAS, JSON.stringify([...respondidas, chave]));
  }

  private avisar(linha: LinhaRecorrencia): Recorrente {
    this.avisos.mudou({ partes: ["recorrentes"], lancamentos: [], apagados: [] });
    return paraRecorrente(linha, this.hoje());
  }

  private hoje(): string {
    return diaNoFuso(this.agora(), this.deps.lerFuso());
  }

  private instante(): string {
    return this.agora().toISOString();
  }
}

/** De onde a regra nova recomeça: hoje, ou o 1º do mês da data atual quando ela ainda está por vir. */
/**
 * A recorrente pausada que volta: a âncora passa à primeira data de hoje em diante, e o `COUNT`
 * desconta as datas que ficaram para trás (as vezes que faltam continuam as mesmas). `null` quando
 * nada muda ou a regra já acabou.
 */
function retomar(regra: string, ancora: string, hoje: string): { regra: string; proximaEm: string } | null {
  const proxima = proximaAPartirDe(regra, ancora, hoje);
  if (proxima === null || proxima === ancora) return null;
  const leitura = lerRecorrencia(regra);
  if (!leitura.entendida || leitura.regra.contagem === null) return { regra, proximaEm: proxima };
  const passadas = diasNoIntervalo(regra, ancora, ancora, somarDias(proxima, -1)).ocorrencias.length;
  const contagem = leitura.regra.contagem - passadas;
  if (contagem < 1) return null;
  return { regra: escreverRecorrencia({ ...leitura.regra, contagem }), proximaEm: proxima };
}

function recomeco(ancora: string | null, hoje: string): string {
  if (ancora === null || ancora <= hoje) return hoje;
  const primeiroDoMes = `${ancora.slice(0, 7)}-01`;
  return primeiroDoMes > hoje ? primeiroDoMes : hoje;
}

function camposDe(l: LinhaRecorrencia): CamposRecorrencia {
  return {
    descricao: l.descricao,
    valorCentavos: l.valor_centavos,
    categoriaId: l.categoria_id,
    contaId: l.conta_id,
    regra: l.regra,
    proximaEm: l.proxima_em,
    ativa: l.ativa === 1,
    detectadaAutomaticamente: l.detectada_automaticamente === 1,
  };
}

/**
 * A próxima data sai da linha na hora: a primeira de hoje em diante pela regra, também na pausada (é
 * quando ela volta ao retomar). Vazia quando a regra acabou ou o Moductus não a expande.
 */
function paraRecorrente(l: LinhaRecorrencia, hoje: string): Recorrente {
  const ancora = l.proxima_em ?? primeiraOcorrencia(l.regra, hoje);
  return {
    id: l.id,
    descricao: l.descricao,
    valorCentavos: l.valor_centavos,
    categoriaId: l.categoria_id,
    contaId: l.conta_id,
    regra: l.regra,
    proximaEm: ancora === null ? null : proximaAPartirDe(l.regra, ancora, hoje),
    ativa: l.ativa === 1,
    detectadaAutomaticamente: l.detectada_automaticamente === 1,
    origem: l.origem,
    agenteId: l.agente_id,
    execucaoId: l.execucao_id,
    criadoEm: l.criado_em,
    atualizadoEm: l.atualizado_em,
  };
}
