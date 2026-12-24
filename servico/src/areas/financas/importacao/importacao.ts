import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import {
  tipoDoExtrato,
  type Apagados,
  type Categoria,
  type CodificacaoCsv,
  type Conta,
  type DecimalCsv,
  type EtapaImportacao,
  type ExtratoLido,
  type FormatoDataCsv,
  type FormatoExtrato,
  type Importacao,
  type ImportacaoConcluida,
  type LeituraCsv,
  type LeituraExtrato,
  type LinhaPrevia,
  type LinhaRecusada,
  type MudancaFinancas,
  type NovaConta,
  type ParteFinancas,
  type PedidoConfirmarImportacao,
  type PedidoImportacao,
  type PedidoImportacoes,
  type PedidoLerExtrato,
  type PedidoPerfilImportacao,
  type PedidoPreviaImportacao,
  type PerfilImportacao,
  type PreviaImportacao,
  type ProgressoImportacao,
  type PropostaRegra,
  type RegraCategoria,
  type SeparadorCsv,
  type SugestaoTula,
  type TipoContaExtrato,
} from "@moductus/contrato";
import type { AutorizacoesDeArquivo } from "../../../arquivos/autorizacoes.ts";
import { colunasDeOrigem, DO_USUARIO, type Carimbo } from "../../../banco/tabela.ts";
import { novoId } from "../../../banco/ulid.ts";
import { somarDias } from "../../dia/tempo.ts";
import { chaveDescricao, type ServicoCategorias } from "../categorias.ts";
import { impressaoDoLancamento, type ServicoContas } from "../contas.ts";
import type { RepositorioLancamentos } from "../lancamentos.ts";
import {
  CODIFICACOES,
  DECIMAIS,
  detectarCsv,
  FORMATOS_DATA,
  lerCsv,
  MapeamentoCsv,
  SEPARADORES,
  type DeteccaoCsv,
  type OpcoesCsv,
} from "./csv.ts";
import { lerOfx, type ArquivoOfx, type ExtratoOfx } from "./ofx.ts";
import type { PerfisCsv } from "./perfis-csv.ts";
import { conferirRepetidos, type Conferida, type LancamentoDaConta, type Lapide } from "./repetidos.ts";
import { LINHAS_POR_LOTE, type CategoriaSugerivel, type LinhaASugerir, type Sugeridor } from "./sugestoes.ts";

/**
 * Importar extrato de ponta a ponta (ADR-0041, ADR-0042, ADR-0044, ADR-0045):
 *
 * 1. `ler`: consome a autorização de uso único, lê os bytes, reconhece o mesmo arquivo pelo hash e
 *    lê pelo conteúdo (OFX 1.x, OFX 2.x, que é o "XML", ou CSV), sem gravar nada; o OFX já aponta a
 *    conta daqui que recebeu o mesmo número de conta antes.
 * 2. `previa`: a conta de destino (uma que existe ou uma nova, criada só ao lançar), as linhas
 *    diante do que a conta tem (`repetidos.ts`), a categoria pela regra, pelo lançamento igual
 *    anterior e, no que sobrou, a sugestão da Tula em um lote só; sem modelo, "sem categoria".
 * 3. `confirmar`: numa transação, a conta nova, o perfil salvo, a importação, os lançamentos com a
 *    importação e os manuais conciliados; um aviso só pelo lote.
 * 4. `desfazer`: tira só o que a importação trouxe e devolve os conciliados como estavam.
 *
 * Leitura e prévia vivem na memória do serviço: o arquivo não é lido de novo nem copiado.
 */

export class ErroDaImportacao extends Error {}

export const MENSAGEM_LEITURA_VENCIDA =
  "A leitura deste arquivo não está mais aqui. Escolha o arquivo de novo.";
export const MENSAGEM_PREVIA_VENCIDA = "Esta prévia não está mais aqui. Escolha o arquivo de novo.";
export const MENSAGEM_IMPORTACAO_NAO_ENCONTRADA = "importação não encontrada";
export const MENSAGEM_SO_CONCLUIDA = "Só uma importação concluída pode ser desfeita.";
export const MENSAGEM_JA_DESFEITA = "Esta importação já foi desfeita.";
export const MENSAGEM_CONTA_ARQUIVADA = "A conta está arquivada: reative-a para importar nela.";
export const MENSAGEM_EXTRATO_DE_CARTAO = "Este extrato é de cartão: escolha um cartão ou crie um.";
export const MENSAGEM_EXTRATO_DE_CONTA = "Este extrato é de conta, não de cartão: escolha outra conta.";
export const MENSAGEM_EXTRATO_INEXISTENTE = "O arquivo não tem esse extrato.";
export const MENSAGEM_SO_CSV = "Perfil e colunas são só do CSV.";
export const MENSAGEM_SEM_PERFIL =
  "Não reconheci este extrato para este tipo de conta: diga o que é cada coluna.";
export const MENSAGEM_PERFIL_NAO_ENCONTRADO = "perfil não encontrado";
export const MENSAGEM_PERFIL_DE_FABRICA =
  "O perfil de fábrica não se apaga: salve o seu com as mesmas colunas, que ele passa a valer.";
export const MENSAGEM_LINHA_NAO_ENCONTRADA = "a linha não está na prévia";
export const MENSAGEM_CATEGORIA_INVALIDA = "categoria não encontrada ou arquivada";

/** Quanto a leitura e a prévia esperam por você antes de sair da memória. */
export const VALIDADE_DA_LEITURA_MS = 60 * 60 * 1000;
/** Quantas leituras e prévias o serviço guarda ao mesmo tempo; a mais antiga sai primeiro. */
const GUARDADAS = 5;
export const LIMITE_PADRAO = 50;
/** Quantas regras a prévia propõe a partir das sugestões da Tula. */
const PROPOSTAS = 5;
/** De quantas em quantas linhas o progresso do lançar avisa. */
const PASSO_DO_PROGRESSO = 100;
/** Quantos ids por consulta ao montar o aviso. */
const PEDACO_DO_AVISO = 500;
const SEM_DESCRICAO = "Sem descrição";

// ---------------------------------------------------------------------------------------------
// Texto

/** "Parcela 2/10", "PARC 02/10" em qualquer ponto; no cartão, também "LOJA 02/10" no fim. */
const PARCELA = /\bparc(?:ela)?\.?\s*(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})\b/i;
const PARCELA_NO_FIM = /\b(\d{1,2})\/(\d{1,2})\s*$/;

export function parcelaDaDescricao(
  descricao: string,
  cartao: boolean,
): { numero: number; total: number } | null {
  const achada = PARCELA.exec(descricao) ?? (cartao ? PARCELA_NO_FIM.exec(descricao) : null);
  if (!achada) return null;
  const numero = Number(achada[1]);
  const total = Number(achada[2]);
  return total >= 2 && numero >= 1 && numero <= total ? { numero, total } : null;
}

/**
 * A frase da Tula na prévia (quadro `ExtratoRevisar`): "Categorizei 79 sozinha. Faltam 2 que eu
 * não reconheci, marcadas na lista." Conta só o que vai virar lançamento novo.
 */
export function fraseDaPrevia(entram: number, semCategoria: number, jaExistiam: number): string {
  if (entram === 0) {
    return jaExistiam > 0
      ? "Nada novo: tudo deste extrato já estava aqui."
      : "Este extrato não traz lançamentos para entrar.";
  }
  const categorizadas = entram - semCategoria;
  if (semCategoria === 0) {
    return categorizadas === 1
      ? "Categorizei o lançamento sozinha."
      : `Categorizei os ${categorizadas} sozinha.`;
  }
  if (categorizadas === 0) {
    return semCategoria === 1
      ? "Não reconheci o lançamento: ele ficou sem categoria."
      : `Não reconheci os ${semCategoria}: ficaram sem categoria, marcados na lista.`;
  }
  const faltam =
    semCategoria === 1
      ? "Falta 1 que eu não reconheci, marcada na lista."
      : `Faltam ${semCategoria} que eu não reconheci, marcadas na lista.`;
  return `Categorizei ${categorizadas} sozinha. ${faltam}`;
}

/**
 * O tipo, o banco e o final da conta no OFX ("conta:0341:7890"), em claro como a tela já mostra:
 * o número inteiro não fica guardado. Duas contas do mesmo banco com o mesmo final colidem, e aí a
 * leitura não sugere conta nenhuma.
 */
export function contaExternaDoExtrato(extrato: ExtratoOfx): string {
  return `${extrato.tipo}:${extrato.banco ?? ""}:${finalDaConta(extrato.conta)}`;
}

/** Os últimos 4 caracteres do número da conta, para escolher a conta sem mostrar o número. */
function finalDaConta(conta: string): string {
  const limpo = conta.replace(/[^\p{L}\p{N}]/gu, "");
  return (limpo || conta).slice(-4);
}

/** O começo do arquivo como texto, pela marca do começo (UTF-8, UTF-16) ou byte a byte. */
function comecoEmTexto(bytes: Uint8Array, tamanho: number): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3, 3 + tamanho));
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2, 2 + tamanho * 2));
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2, 2 + tamanho * 2));
  }
  return new TextDecoder("latin1").decode(bytes.subarray(0, tamanho));
}

/** Pelo conteúdo, não pela extensão: o OFX se anuncia no cabeçalho ou na tag; o XML abre com `<`. */
function pareceOfx(bytes: Uint8Array): boolean {
  const inicio = comecoEmTexto(bytes, 2048);
  return /OFXHEADER|<OFX>/i.test(inicio) || /^\s*</.test(inicio);
}

const umaDe = <T extends string>(lista: readonly T[], valor: string | null): T | null =>
  valor !== null && (lista as readonly string[]).includes(valor) ? (valor as T) : null;

// ---------------------------------------------------------------------------------------------
// Repositório

interface LinhaImportacao {
  id: string;
  conta_id: string | null;
  arquivo_nome: string;
  formato: FormatoExtrato;
  perfil_id: string | null;
  periodo_inicio: string | null;
  periodo_fim: string | null;
  lancamentos_novos: number;
  lancamentos_ignorados: number;
  estado: Importacao["estado"];
  erro: string | null;
  conciliados: string;
  origem: Importacao["origem"];
  agente_id: string | null;
  execucao_id: string | null;
  criado_em: string;
  atualizado_em: string;
}

const SELECT_IMPORTACAO = `SELECT id, conta_id, arquivo_nome, formato, perfil_id, periodo_inicio, periodo_fim,
  lancamentos_novos, lancamentos_ignorados, estado, erro, conciliados, origem, agente_id, execucao_id,
  criado_em, atualizado_em FROM importacoes`;

function paraImportacao(l: LinhaImportacao): Importacao {
  return {
    id: l.id,
    contaId: l.conta_id,
    arquivoNome: l.arquivo_nome,
    formato: l.formato,
    perfilId: l.perfil_id,
    periodoInicio: l.periodo_inicio,
    periodoFim: l.periodo_fim,
    lancamentosNovos: l.lancamentos_novos,
    lancamentosIgnorados: l.lancamentos_ignorados,
    estado: l.estado,
    erro: l.erro,
    origem: l.origem,
    agenteId: l.agente_id,
    execucaoId: l.execucao_id,
    criadoEm: l.criado_em,
    atualizadoEm: l.atualizado_em,
  };
}

interface LinhaPerfil {
  id: string;
  banco: string;
  tipo_conta: TipoContaExtrato;
  formato: FormatoExtrato;
  mapeamento: string;
  separador: string | null;
  formato_data: string | null;
  formato_decimal: string | null;
  codificacao: string | null;
  de_fabrica: number;
  origem: PerfilImportacao["origem"];
  agente_id: string | null;
  execucao_id: string | null;
  criado_em: string;
  atualizado_em: string;
}

function paraPerfil(l: LinhaPerfil): PerfilImportacao {
  let mapeamento: PerfilImportacao["mapeamento"] = null;
  if (l.formato === "csv") {
    try {
      const lido = MapeamentoCsv.safeParse(JSON.parse(l.mapeamento));
      if (lido.success) mapeamento = lido.data;
    } catch {
      mapeamento = null;
    }
  }
  return {
    id: l.id,
    banco: l.banco,
    tipoConta: l.tipo_conta,
    formato: l.formato,
    mapeamento,
    separador: umaDe<SeparadorCsv>(SEPARADORES, l.separador),
    formatoData: umaDe<FormatoDataCsv>(FORMATOS_DATA, l.formato_data),
    formatoDecimal: umaDe<DecimalCsv>(DECIMAIS, l.formato_decimal),
    codificacao: umaDe<CodificacaoCsv>(CODIFICACOES, l.codificacao),
    deFabrica: l.de_fabrica === 1,
    origem: l.origem,
    agenteId: l.agente_id,
    execucaoId: l.execucao_id,
    criadoEm: l.criado_em,
    atualizadoEm: l.atualizado_em,
  };
}

/** O manual que a importação conciliou e a descrição original de antes, para o desfazer. */
interface Conciliado {
  id: string;
  descricaoOriginal: string | null;
}

/** Uma importação como entra no banco: concluída, ou a que falhou ao ler (sem conta). */
export interface ImportacaoParaGravar {
  id: string;
  contaId: string | null;
  arquivoNome: string;
  arquivoHash: string;
  formato: FormatoExtrato;
  perfilId: string | null;
  periodoInicio: string | null;
  periodoFim: string | null;
  novos: number;
  ignorados: number;
  estado: "concluida" | "falhou";
  erro: string | null;
  contaExterna: string | null;
  conciliados: Conciliado[];
  agora: string;
}

/** O que a conta já tem, com a categoria do manual que pode ser conciliado. */
export interface LancamentoConferido extends LancamentoDaConta {
  categoriaId: string | null;
}

/** `importacoes` (migrações 030 e 033), o que a conta já tem e os perfis (029). */
export class RepositorioImportacoes {
  constructor(private readonly db: DatabaseSync) {}

  criar(i: ImportacaoParaGravar, carimbo: Carimbo): void {
    const o = colunasDeOrigem(carimbo);
    this.db
      .prepare(
        `INSERT INTO importacoes (id, conta_id, arquivo_nome, arquivo_hash, formato, perfil_id,
           periodo_inicio, periodo_fim, lancamentos_novos, lancamentos_ignorados, estado, erro,
           conta_externa, conciliados, criado_em, atualizado_em, origem, agente_id, execucao_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        i.id,
        i.contaId,
        i.arquivoNome,
        i.arquivoHash,
        i.formato,
        i.perfilId,
        i.periodoInicio,
        i.periodoFim,
        i.novos,
        i.ignorados,
        i.estado,
        i.erro,
        i.contaExterna,
        JSON.stringify(i.conciliados),
        i.agora,
        i.agora,
        o.origem,
        o.agente_id,
        o.execucao_id,
      );
  }

  obter(id: string): Importacao | null {
    const linha = this.db.prepare(`${SELECT_IMPORTACAO} WHERE id = ?`).get(id) as unknown as
      LinhaImportacao | undefined;
    return linha ? paraImportacao(linha) : null;
  }

  conciliadosDe(id: string): Conciliado[] {
    const linha = this.db.prepare("SELECT conciliados FROM importacoes WHERE id = ?").get(id) as
      { conciliados: string } | undefined;
    return linha ? (JSON.parse(linha.conciliados) as Conciliado[]) : [];
  }

  /** Da mais nova para a mais antiga. */
  listar(contaId: string | null, limite: number): Importacao[] {
    const onde = contaId === null ? "" : "WHERE conta_id = ?";
    const linhas = this.db
      .prepare(`${SELECT_IMPORTACAO} ${onde} ORDER BY criado_em DESC, id DESC LIMIT ?`)
      .all(...(contaId === null ? [limite] : [contaId, limite])) as unknown as LinhaImportacao[];
    return linhas.map(paraImportacao);
  }

  /** A última vez que este arquivo (pelo hash) entrou. */
  jaImportado(hash: string): { importacaoId: string; em: string } | null {
    const linha = this.db
      .prepare(
        `SELECT id, criado_em FROM importacoes WHERE arquivo_hash = ? AND estado = 'concluida'
          ORDER BY criado_em DESC, id DESC LIMIT 1`,
      )
      .get(hash) as { id: string; criado_em: string } | undefined;
    return linha ? { importacaoId: linha.id, em: linha.criado_em } : null;
  }

  /** As contas que já receberam, numa importação concluída, o extrato deste banco e final. */
  contasDaContaExterna(contaExterna: string): string[] {
    return (
      this.db
        .prepare(
          `SELECT DISTINCT conta_id FROM importacoes WHERE conta_externa = ? AND estado = 'concluida'
            ORDER BY conta_id`,
        )
        .all(contaExterna) as { conta_id: string }[]
    ).map((l) => l.conta_id);
  }

  /**
   * O que a conta tem (vivo ou na lixeira) com uma destas chaves, um destes FITIDs ou no período
   * com um dia de folga de cada lado (o possível repetido).
   */
  daConta(
    contaId: string,
    impressoes: readonly string[],
    fitids: readonly string[],
    inicio: string,
    fim: string,
  ): LancamentoConferido[] {
    const linhas = this.db
      .prepare(
        `SELECT id, impressao, data, valor_centavos, id_externo, COALESCE(descricao_original, descricao) AS descricao,
                apagado_em IS NOT NULL AS na_lixeira,
                importacao_id IS NULL AS manual, conciliado, categoria_id
           FROM lancamentos
          WHERE conta_id = ?
            AND (impressao IN (SELECT value FROM json_each(?))
                 OR id_externo IN (SELECT value FROM json_each(?))
                 OR data BETWEEN ? AND ?)
          ORDER BY data, criado_em, id`,
      )
      .all(contaId, JSON.stringify(impressoes), JSON.stringify(fitids), inicio, fim) as {
      id: string;
      impressao: string;
      data: string;
      valor_centavos: number;
      id_externo: string | null;
      descricao: string;
      na_lixeira: number;
      manual: number;
      conciliado: number;
      categoria_id: string | null;
    }[];
    return linhas.map((l) => ({
      id: l.id,
      impressao: l.impressao,
      data: l.data,
      valorCentavos: l.valor_centavos,
      idExterno: l.id_externo,
      descricao: l.descricao,
      naLixeira: l.na_lixeira === 1,
      manual: l.manual === 1,
      conciliado: l.conciliado === 1,
      categoriaId: l.categoria_id,
    }));
  }

  lapides(contaId: string, impressoes: readonly string[], fitids: readonly string[]): Lapide[] {
    const linhas = this.db
      .prepare(
        `SELECT id, impressao, id_externo FROM importacao_lapides
          WHERE conta_id = ?
            AND (impressao IN (SELECT value FROM json_each(?)) OR id_externo IN (SELECT value FROM json_each(?)))
          ORDER BY criado_em, id`,
      )
      .all(contaId, JSON.stringify(impressoes), JSON.stringify(fitids)) as {
      id: string;
      impressao: string;
      id_externo: string | null;
    }[];
    return linhas.map((l) => ({ id: l.id, impressao: l.impressao, idExterno: l.id_externo }));
  }

  /**
   * Concilia o manual vivo que ainda não estava conciliado; devolve a descrição original de antes,
   * ou `undefined` se ele mudou desde a prévia (apagado ou já conciliado) e ficou como estava.
   */
  conciliar(id: string, descricaoOriginal: string, agora: string): string | null | undefined {
    const antes = this.db
      .prepare(
        "SELECT descricao_original FROM lancamentos WHERE id = ? AND apagado_em IS NULL AND conciliado = 0",
      )
      .get(id) as { descricao_original: string | null } | undefined;
    if (!antes) return undefined;
    this.db
      .prepare(
        "UPDATE lancamentos SET conciliado = 1, descricao_original = ?, atualizado_em = ? WHERE id = ?",
      )
      .run(descricaoOriginal, agora, id);
    return antes.descricao_original;
  }

  /** Devolve o conciliado como estava, se ele ainda está vivo e conciliado. */
  desconciliar(c: Conciliado, agora: string): boolean {
    return (
      Number(
        this.db
          .prepare(
            `UPDATE lancamentos SET conciliado = 0, descricao_original = ?, atualizado_em = ?
              WHERE id = ? AND conciliado = 1 AND apagado_em IS NULL`,
          )
          .run(c.descricaoOriginal, agora, c.id).changes,
      ) > 0
    );
  }

  /** Os lançamentos vivos que a importação trouxe; os da lixeira ficam como você os deixou. */
  vivosDaImportacao(id: string): string[] {
    return (
      this.db
        .prepare("SELECT id FROM lancamentos WHERE importacao_id = ? AND apagado_em IS NULL ORDER BY id")
        .all(id) as { id: string }[]
    ).map((l) => l.id);
  }

  /** Apaga de vez: vivo apagado de vez não deixa lápide, e a importação desfeita pode entrar de novo. */
  removerLancamentos(ids: readonly string[]): void {
    const remover = this.db.prepare("DELETE FROM lancamentos WHERE id = ? AND apagado_em IS NULL");
    for (const id of ids) remover.run(id);
  }

  marcarDesfeita(id: string, agora: string, carimbo: Carimbo): void {
    const o = colunasDeOrigem(carimbo);
    this.db
      .prepare(
        `UPDATE importacoes SET estado = 'desfeita', atualizado_em = ?, origem = ?, agente_id = ?, execucao_id = ?
          WHERE id = ?`,
      )
      .run(agora, o.origem, o.agente_id, o.execucao_id, id);
  }

  /** Os vivos: os seus antes dos de fábrica, por banco. */
  perfis(): PerfilImportacao[] {
    const linhas = this.db
      .prepare(
        `SELECT id, banco, tipo_conta, formato, mapeamento, separador, formato_data, formato_decimal,
                codificacao, de_fabrica, origem, agente_id, execucao_id, criado_em, atualizado_em
           FROM perfis_importacao WHERE apagado_em IS NULL
          ORDER BY de_fabrica ASC, banco COLLATE NOCASE, tipo_conta, id`,
      )
      .all() as unknown as LinhaPerfil[];
    return linhas.map(paraPerfil);
  }

  apagarPerfil(id: string, agora: string, carimbo: Carimbo): void {
    const o = colunasDeOrigem(carimbo);
    this.db
      .prepare(
        `UPDATE perfis_importacao SET apagado_em = ?, atualizado_em = ?, origem = ?, agente_id = ?, execucao_id = ?
          WHERE id = ? AND apagado_em IS NULL`,
      )
      .run(agora, agora, o.origem, o.agente_id, o.execucao_id, id);
  }

  /** Por `SAVEPOINT`: as áreas que a importação chama abrem as delas dentro desta. */
  transacao<T>(fazer: () => T): T {
    this.db.exec("SAVEPOINT importacao");
    try {
      const resultado = fazer();
      this.db.exec("RELEASE importacao");
      return resultado;
    } catch (erro) {
      this.db.exec("ROLLBACK TO importacao");
      this.db.exec("RELEASE importacao");
      throw erro;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Serviço

/** Uma linha do arquivo, antes de saber o que a conta já tem. */
interface LinhaDoArquivo {
  data: string;
  descricao: string;
  descricaoOriginal: string;
  valorCentavos: number;
  idExterno: string | null;
}

interface LeituraGuardada {
  id: string;
  nome: string;
  hash: string;
  formato: FormatoExtrato;
  ofx: ArquivoOfx | null;
  csv: {
    bytes: Uint8Array;
    deteccao: DeteccaoCsv;
    perfis: { conta: string | null; cartao: string | null };
  } | null;
  vence: number;
  /** Sobe a cada prévia pedida: a que termina depois de outra mais nova é descartada. */
  geracao: number;
}

/** A linha da prévia e a regra que a categorizou, para contar o uso ao lançar. */
type LinhaGuardada = LinhaPrevia & { regraId: string | null };

interface PreviaGuardada {
  id: string;
  leituraId: string;
  conta: Conta | null;
  novaConta: NovaConta | null;
  nome: string;
  hash: string;
  formato: FormatoExtrato;
  perfilId: string | null;
  salvarPerfil: { banco: string; leitura: LeituraCsv } | null;
  contaExterna: string | null;
  periodo: { inicio: string | null; fim: string | null };
  linhas: LinhaGuardada[];
  vence: number;
}

export interface DepsImportacao {
  repo: RepositorioImportacoes;
  /** O arquivo pela autorização de uso único (ADR-0044); o caminho não sai daqui. */
  autorizacoes: Pick<AutorizacoesDeArquivo, "usar">;
  perfis: PerfisCsv;
  /**
   * As áreas que a importação usa dentro da transação dela. O aviso sai uma vez pelo lote: o
   * `main.ts` passa instâncias que não avisam sozinhas.
   */
  contas: Pick<
    ServicoContas,
    "contas" | "obterConta" | "conferirNovaConta" | "criarConta" | "faturaDaCompra"
  >;
  categorias: Pick<
    ServicoCategorias,
    "categorias" | "categorizar" | "registrarAplicacoes" | "proporRegra" | "criarRegra"
  >;
  lancamentos: Pick<RepositorioLancamentos, "criar" | "porIds">;
  /** A Tula sugerindo em lote; sem ela, o que a regra não pegou fica sem categoria. */
  sugerir?: Sugeridor;
}

export interface AvisosImportacao {
  /** Um aviso só por lote (`financas.mudou`). */
  mudou: (mudanca: MudancaFinancas) => void;
  /** Por onde a importação vai (`importacao.progresso`). */
  progresso: (progresso: ProgressoImportacao) => void;
  /** Uma importação terminou lançada: a missão "mande um extrato para a Tula" fica feita. */
  concluiu?: () => void;
}

export interface OpcoesImportacao {
  agora?: () => Date;
  gerarId?: () => string;
  lerArquivo?: (caminho: string) => Uint8Array;
}

export class ServicoImportacao {
  private readonly agora: () => Date;
  private readonly gerarId: () => string;
  private readonly lerArquivo: (caminho: string) => Uint8Array;
  private readonly leituras = new Map<string, LeituraGuardada>();
  private readonly previas = new Map<string, PreviaGuardada>();

  constructor(
    private readonly deps: DepsImportacao,
    private readonly avisos: AvisosImportacao,
    opcoes: OpcoesImportacao = {},
  ) {
    this.agora = opcoes.agora ?? (() => new Date());
    this.gerarId = opcoes.gerarId ?? novoId;
    this.lerArquivo = opcoes.lerArquivo ?? ((caminho) => readFileSync(caminho));
  }

  // ----- Ler -----

  /**
   * Lê o arquivo escolhido, sem gravar lançamento. Arquivo que não dá para ler fica registrado
   * como importação que falhou, com o motivo; autorização vencida ou arquivo mudado não chegam a
   * ser lidos e só voltam o erro.
   */
  ler(pedido: PedidoLerExtrato): LeituraExtrato {
    this.esquecerVencidas();
    const arquivo = this.deps.autorizacoes.usar(pedido.autorizacaoId, "extrato");
    const id = this.gerarId();
    this.progresso(id, "lendo", 0, null);
    const bytes = this.lerArquivo(arquivo.caminho);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const jaImportado = this.deps.repo.jaImportado(hash);
    const ofx = pareceOfx(bytes);
    let lida: LeituraGuardada;
    try {
      lida = ofx
        ? this.lerComoOfx(id, arquivo.nome, hash, bytes)
        : this.lerComoCsv(id, arquivo.nome, hash, bytes);
    } catch (erro) {
      this.registrarFalha(arquivo.nome, hash, ofx ? "ofx" : "csv", erro);
      throw erro;
    }
    this.guardar(this.leituras, id, lida);
    this.progresso(id, "lendo", 1, 1);
    if (lida.ofx) {
      return {
        leitor: "ofx",
        leituraId: id,
        arquivoNome: lida.nome,
        formato: lida.formato as "ofx" | "xml",
        jaImportado,
        versao: lida.ofx.versao,
        extratos: lida.ofx.extratos.map((e, indice) => this.extratoLido(e, indice)),
      };
    }
    const csv = lida.csv as NonNullable<LeituraGuardada["csv"]>;
    return {
      leitor: "csv",
      leituraId: id,
      arquivoNome: lida.nome,
      formato: "csv",
      jaImportado,
      perfis: csv.perfis,
      deteccao: csv.deteccao,
    };
  }

  private lerComoOfx(id: string, nome: string, hash: string, bytes: Uint8Array): LeituraGuardada {
    const ofx = lerOfx(bytes);
    const texto = comecoEmTexto(bytes, 64);
    const xml = ofx.versao?.startsWith("2") === true || /^\s*<\?xml/i.test(texto);
    return {
      id,
      nome,
      hash,
      formato: xml ? "xml" : "ofx",
      ofx,
      csv: null,
      vence: this.vencimento(),
      geracao: 0,
    };
  }

  private lerComoCsv(id: string, nome: string, hash: string, bytes: Uint8Array): LeituraGuardada {
    const deteccao = detectarCsv(bytes);
    const perfis = {
      conta: this.deps.perfis.reconhecer(deteccao.cabecalho, "conta")?.id ?? null,
      cartao: this.deps.perfis.reconhecer(deteccao.cabecalho, "cartao")?.id ?? null,
    };
    return {
      id,
      nome,
      hash,
      formato: "csv",
      ofx: null,
      csv: { bytes, deteccao, perfis },
      vence: this.vencimento(),
      geracao: 0,
    };
  }

  private extratoLido(e: ExtratoOfx, indice: number): ExtratoLido {
    return {
      indice,
      tipo: e.tipo,
      banco: e.banco,
      contaFinal: finalDaConta(e.conta),
      moeda: moedaDoExtrato(e),
      periodo: periodoDoExtrato(e),
      transacoes: e.transacoes.length,
      contaId: this.contaQueRecebeu(contaExternaDoExtrato(e), e.tipo),
    };
  }

  /**
   * A conta ativa que já recebeu este banco e final, se é uma só e serve para o tipo do extrato.
   * Mais de uma (dois finais iguais no mesmo banco): você escolhe.
   */
  private contaQueRecebeu(contaExterna: string, tipo: TipoContaExtrato): string | null {
    const ids = new Set(this.deps.repo.contasDaContaExterna(contaExterna));
    if (ids.size === 0) return null;
    const servem = this.deps.contas.contas().filter((c) => ids.has(c.id) && tipoDoExtrato(c.tipo) === tipo);
    return servem.length === 1 ? (servem[0] as Conta).id : null;
  }

  private registrarFalha(nome: string, hash: string, formato: FormatoExtrato, erro: unknown): void {
    try {
      this.deps.repo.criar(
        {
          id: this.gerarId(),
          contaId: null,
          arquivoNome: nome,
          arquivoHash: hash,
          formato,
          perfilId: null,
          periodoInicio: null,
          periodoFim: null,
          novos: 0,
          ignorados: 0,
          estado: "falhou",
          erro: erro instanceof Error && erro.message ? erro.message : "o arquivo não deu para ler",
          contaExterna: null,
          conciliados: [],
          agora: this.instante(),
        },
        DO_USUARIO,
      );
      this.avisar(["importacoes"], [], []);
    } catch (falha) {
      console.error(`importação: a falha não foi registrada: ${String(falha)}`);
    }
  }

  // ----- Prévia -----

  /**
   * A prévia: as linhas diante do que a conta tem, categorizadas pela regra, pelo lançamento igual
   * anterior e, no que sobrou, pela sugestão da Tula. Nada é gravado; outra prévia da mesma leitura
   * (você voltou e trocou a conta ou as colunas) substitui esta.
   */
  async previa(pedido: PedidoPreviaImportacao): Promise<PreviaImportacao> {
    this.esquecerVencidas();
    const leitura = this.exigirLeitura(pedido.leituraId);
    const geracao = ++leitura.geracao;
    const conta = pedido.contaId !== undefined ? this.exigirContaAtiva(pedido.contaId) : null;
    let novaConta = pedido.novaConta ?? null;
    const tipo = tipoDoExtrato(conta?.tipo ?? (novaConta as NovaConta).tipo);
    const id = this.gerarId();

    let linhasDoArquivo: LinhaDoArquivo[];
    let recusadas: LinhaRecusada[] = [];
    let periodo: { inicio: string | null; fim: string | null };
    let perfilId: string | null = null;
    let salvarPerfil: PreviaGuardada["salvarPerfil"] = null;
    let contaExterna: string | null = null;
    if (leitura.ofx) {
      if (pedido.perfilId !== undefined || pedido.csv !== undefined || pedido.salvarPerfil !== undefined) {
        throw new ErroDaImportacao(MENSAGEM_SO_CSV);
      }
      const extrato = leitura.ofx.extratos[pedido.extrato ?? 0];
      if (!extrato) throw new ErroDaImportacao(MENSAGEM_EXTRATO_INEXISTENTE);
      if (extrato.tipo !== tipo) {
        throw new ErroDaImportacao(
          extrato.tipo === "cartao" ? MENSAGEM_EXTRATO_DE_CARTAO : MENSAGEM_EXTRATO_DE_CONTA,
        );
      }
      const moeda = moedaDoExtrato(extrato);
      const moedaDestino = conta?.moeda ?? novaConta?.moeda ?? moeda;
      if (moedaDestino !== moeda) {
        throw new ErroDaImportacao(`O extrato está em ${moeda} e a conta, em ${moedaDestino}.`);
      }
      // A conta nova nasce na moeda do extrato.
      if (novaConta && novaConta.moeda === undefined) novaConta = { ...novaConta, moeda };
      linhasDoArquivo = extrato.transacoes.map((t) => ({
        data: t.data,
        descricao: descricaoLimpa(t.descricao) || t.tipo || SEM_DESCRICAO,
        descricaoOriginal: t.descricao.trim() || t.tipo || SEM_DESCRICAO,
        valorCentavos: t.valor,
        idExterno: t.fitid,
      }));
      periodo = periodoDoExtrato(extrato);
      contaExterna = contaExternaDoExtrato(extrato);
    } else {
      const csv = leitura.csv as NonNullable<LeituraGuardada["csv"]>;
      let leituraCsv: OpcoesCsv & { mapeamento: MapeamentoCsv };
      if (pedido.csv !== undefined) {
        leituraCsv = pedido.csv;
        if (pedido.salvarPerfil) salvarPerfil = { banco: pedido.salvarPerfil.banco, leitura: pedido.csv };
      } else {
        const perfil = this.deps.perfis.porId(pedido.perfilId ?? csv.perfis[tipo] ?? "");
        if (!perfil) {
          throw new ErroDaImportacao(
            pedido.perfilId !== undefined ? MENSAGEM_PERFIL_NAO_ENCONTRADO : MENSAGEM_SEM_PERFIL,
          );
        }
        if (perfil.tipoConta !== tipo) {
          throw new ErroDaImportacao(
            perfil.tipoConta === "cartao" ? MENSAGEM_EXTRATO_DE_CARTAO : MENSAGEM_EXTRATO_DE_CONTA,
          );
        }
        perfilId = perfil.id;
        leituraCsv = perfil;
      }
      const lido = lerCsv(csv.bytes, leituraCsv.mapeamento, leituraCsv);
      linhasDoArquivo = lido.linhas.map((l) => ({
        data: l.data,
        descricao: descricaoLimpa(l.descricao) || SEM_DESCRICAO,
        descricaoOriginal: l.descricao.trim() || SEM_DESCRICAO,
        valorCentavos: l.valorCentavos,
        idExterno: l.idExterno,
      }));
      recusadas = lido.recusadas;
      periodo = lido.periodo ?? { inicio: null, fim: null };
    }
    // A conta nova que não daria para criar é recusada agora, não depois de você revisar tudo.
    if (novaConta) this.deps.contas.conferirNovaConta(novaConta);
    const cartao = tipo === "cartao";

    // Repetidos
    this.progresso(id, "repetidos", 0, linhasDoArquivo.length);
    const conferidas = this.conferir(conta, linhasDoArquivo);
    this.progresso(id, "repetidos", linhasDoArquivo.length, linhasDoArquivo.length);

    // Categorias por código: regra, depois o lançamento igual anterior
    this.progresso(id, "categorizando", 0, linhasDoArquivo.length);
    const linhas: LinhaGuardada[] = linhasDoArquivo.map((l, indice) => {
      const { situacao, casouCom, categoriaId } = conferidas[indice] as Conferida & {
        categoriaId: string | null;
      };
      return {
        indice,
        data: l.data,
        descricao: l.descricao,
        descricaoOriginal: l.descricaoOriginal,
        valorCentavos: l.valorCentavos,
        idExterno: l.idExterno,
        situacao,
        incluir: situacao === "nova" || situacao === "conciliada",
        // O conciliado fica com a categoria que você deu ao lançá-lo.
        categoriaId: situacao === "conciliada" ? categoriaId : null,
        categoriaPor: situacao === "conciliada" && categoriaId !== null ? "usuario" : null,
        casouCom,
        parcela: parcelaDaDescricao(l.descricaoOriginal, cartao),
        regraId: null,
      };
    });
    const aCategorizar = linhas.filter((l) => l.situacao === "nova" || l.situacao === "possivel_repetida");
    const porCodigo = this.deps.categorias.categorizar(
      aCategorizar.map((l) => ({ contaId: conta?.id ?? "", descricao: l.descricaoOriginal })),
    );
    aCategorizar.forEach((l, i) => {
      const c = porCodigo[i];
      if (!c || c.categoriaId === null || c.fonte === null) return;
      l.categoriaId = c.categoriaId;
      l.categoriaPor = c.fonte;
      l.regraId = c.regraId;
    });
    this.progresso(id, "categorizando", linhasDoArquivo.length, linhasDoArquivo.length);

    // A Tula no que sobrou, em um lote só
    const { sugestao, propostas } = await this.sugerir(id, aCategorizar);
    // Enquanto a Tula pensava, você cancelou, a leitura venceu ou pediu outra prévia dela: esta
    // não vale mais.
    if (this.leituras.get(leitura.id) !== leitura || leitura.geracao !== geracao) {
      throw new ErroDaImportacao(MENSAGEM_PREVIA_VENCIDA);
    }

    const entram = linhas.filter((l) => l.incluir && l.situacao !== "conciliada");
    let entradas = 0;
    let saidas = 0;
    for (const l of entram) {
      if (l.valorCentavos >= 0) entradas += l.valorCentavos;
      else saidas -= l.valorCentavos;
    }
    const semCategoria = entram.filter((l) => l.categoriaId === null).length;
    const contar = (s: LinhaPrevia["situacao"]) => linhas.filter((l) => l.situacao === s).length;
    const repetidas = contar("repetida");
    const previa: PreviaGuardada = {
      id,
      leituraId: leitura.id,
      conta,
      novaConta,
      nome: leitura.nome,
      hash: leitura.hash,
      formato: leitura.formato,
      perfilId,
      salvarPerfil,
      contaExterna,
      periodo,
      linhas,
      vence: this.vencimento(),
    };
    for (const [outro, p] of this.previas) if (p.leituraId === leitura.id) this.previas.delete(outro);
    this.guardar(this.previas, id, previa);
    return {
      importacaoId: id,
      contaId: conta?.id ?? null,
      arquivoNome: leitura.nome,
      formato: leitura.formato,
      periodo,
      linhas: linhas.map(semRegra),
      recusadas,
      novas: contar("nova"),
      repetidas,
      possiveisRepetidas: contar("possivel_repetida"),
      semCategoria,
      entradasCentavos: entradas,
      saidasCentavos: saidas,
      sobraCentavos: entradas - saidas,
      sugestao,
      frase: fraseDaPrevia(entram.length, semCategoria, repetidas + contar("conciliada")),
      propostasRegra: propostas,
    };
  }

  /** Cada linha diante do que a conta tem; na conta nova, tudo é novo. */
  private conferir(
    conta: Conta | null,
    linhas: readonly LinhaDoArquivo[],
  ): (Conferida & { categoriaId: string | null })[] {
    if (conta === null || linhas.length === 0) {
      return linhas.map(() => ({ situacao: "nova", casouCom: null, categoriaId: null }));
    }
    const comChave = linhas.map((l) => ({
      impressao: impressaoDoLancamento(conta.id, l.data, l.valorCentavos),
      data: l.data,
      valorCentavos: l.valorCentavos,
      idExterno: l.idExterno,
      descricao: l.descricaoOriginal,
    }));
    const impressoes = [...new Set(comChave.map((l) => l.impressao))];
    const fitids = [...new Set(comChave.flatMap((l) => (l.idExterno === null ? [] : [l.idExterno])))];
    const datas = linhas.map((l) => l.data).sort();
    const daConta = this.deps.repo.daConta(
      conta.id,
      impressoes,
      fitids,
      somarDias(datas[0] as string, -1),
      somarDias(datas[datas.length - 1] as string, 1),
    );
    const categoriaDe = new Map(daConta.map((e) => [e.id, e.categoriaId]));
    const lapides = this.deps.repo.lapides(conta.id, impressoes, fitids);
    return conferirRepetidos(comChave, daConta, lapides).map((c) => ({
      ...c,
      categoriaId: c.casouCom === null ? null : (categoriaDe.get(c.casouCom) ?? null),
    }));
  }

  /**
   * O que sobrou sem categoria vai à Tula em um lote, uma linha por descrição e sentido (a mesma
   * loja vinte vezes é uma pergunta só), até 200. A sugestão vale para todas as linhas iguais, e
   * cada padrão sugerido vira proposta de regra.
   */
  private async sugerir(
    id: string,
    linhas: readonly LinhaGuardada[],
  ): Promise<{ sugestao: SugestaoTula; propostas: PropostaRegra[] }> {
    const grupos = new Map<string, LinhaGuardada[]>();
    for (const l of linhas) {
      if (l.categoriaId !== null) continue;
      const descricao = chaveDescricao(l.descricaoOriginal);
      if (descricao === "") continue;
      const chave = `${l.valorCentavos < 0 ? "-" : "+"}${descricao}`;
      const grupo = grupos.get(chave) ?? [];
      grupo.push(l);
      grupos.set(chave, grupo);
    }
    if (grupos.size === 0) return { sugestao: "nada_a_sugerir", propostas: [] };
    if (!this.deps.sugerir) return { sugestao: "sem_modelo", propostas: [] };
    const categorias = sugeriveis(this.deps.categorias.categorias());
    if (categorias.length === 0) return { sugestao: "nada_a_sugerir", propostas: [] };
    const lote = [...grupos.values()].slice(0, LINHAS_POR_LOTE);
    const pedido: LinhaASugerir[] = lote.map((g) => {
      const primeira = g[0] as LinhaGuardada;
      return { descricao: chaveDescricao(primeira.descricaoOriginal), valorCentavos: primeira.valorCentavos };
    });
    this.progresso(id, "tula", 0, lote.length);
    const resultado = await this.deps.sugerir({ linhas: pedido, categorias });
    if (resultado.estado !== "feita") {
      this.progresso(id, "tula", lote.length, lote.length);
      return { sugestao: resultado.estado, propostas: [] };
    }
    const propostas = new Map<string, { proposta: PropostaRegra; linhas: number }>();
    lote.forEach((grupo, i) => {
      const categoriaId = resultado.categorias[i];
      if (!categoriaId) return;
      for (const l of grupo) {
        l.categoriaId = categoriaId;
        l.categoriaPor = "tula";
      }
      const primeira = grupo[0] as LinhaGuardada;
      const proposta = this.deps.categorias.proporRegra({
        descricao: primeira.descricao,
        descricaoOriginal: primeira.descricaoOriginal,
        importacaoId: id,
        categoriaAntes: null,
        categoriaDepois: categoriaId,
      });
      if (!proposta) return;
      const chave = `${proposta.padrao}\n${proposta.categoriaId}`;
      const ja = propostas.get(chave);
      propostas.set(chave, { proposta, linhas: (ja?.linhas ?? 0) + grupo.length });
    });
    this.progresso(id, "tula", lote.length, lote.length);
    const ordenadas = [...propostas.values()].sort((a, b) => b.linhas - a.linhas);
    return { sugestao: "feita", propostas: ordenadas.slice(0, PROPOSTAS).map((p) => p.proposta) };
  }

  // ----- Confirmar e cancelar -----

  /**
   * Lança numa transação: a conta nova, o perfil que você mandou salvar, a importação, cada linha
   * que entra (com a importação e, no cartão, a fatura em que cai), os manuais conciliados e as
   * regras aceitas. Os repetidos são conferidos de novo dentro da transação: o que entrou na conta
   * depois da prévia (outra prévia do mesmo arquivo, um lançamento à mão) não entra duas vezes.
   * Um aviso só pelo lote.
   */
  confirmar(pedido: PedidoConfirmarImportacao, carimbo: Carimbo = DO_USUARIO): ImportacaoConcluida {
    const previa = this.previas.get(pedido.importacaoId);
    if (!previa || previa.vence < this.agora().getTime()) throw new ErroDaImportacao(MENSAGEM_PREVIA_VENCIDA);
    const linhas = previa.linhas.map((l) => ({ ...l }));
    const validas = new Set(
      this.deps.categorias
        .categorias()
        .filter((c) => !c.arquivada)
        .map((c) => c.id),
    );
    for (const mudanca of pedido.linhas) {
      const linha = linhas[mudanca.indice];
      if (!linha) throw new ErroDaImportacao(MENSAGEM_LINHA_NAO_ENCONTRADA);
      if (mudanca.incluir !== undefined) linha.incluir = mudanca.incluir;
      if (mudanca.categoriaId !== undefined && mudanca.categoriaId !== linha.categoriaId) {
        if (mudanca.categoriaId !== null && !validas.has(mudanca.categoriaId)) {
          throw new ErroDaImportacao(MENSAGEM_CATEGORIA_INVALIDA);
        }
        linha.categoriaId = mudanca.categoriaId;
        linha.categoriaPor = mudanca.categoriaId === null ? null : "usuario";
        linha.regraId = null;
      }
    }
    // A categoria que a prévia deu pode ter sido apagada ou arquivada depois: a linha fica sem.
    for (const linha of linhas) {
      if (linha.categoriaId === null || validas.has(linha.categoriaId)) continue;
      linha.categoriaId = null;
      linha.categoriaPor = null;
      linha.regraId = null;
    }
    // A conta escolhida pode ter sido arquivada depois da prévia.
    if (previa.conta) this.exigirContaAtiva(previa.conta.id);
    const agora = this.instante();

    const feito = this.deps.repo.transacao(() => {
      const conta = previa.conta ?? this.deps.contas.criarConta(previa.novaConta as NovaConta, carimbo);
      // De novo, agora dentro da transação: o que a conta tem hoje decide. A linha que deixou de ser
      // nova não entra (ou concilia o feito à mão que apareceu); o possível repetido que você marcou
      // segue a sua escolha.
      const agoraNaConta = previa.conta ? this.conferir(conta, linhas) : null;
      let jaEstavam = 0;
      for (const [i, l] of linhas.entries()) {
        const hoje = agoraNaConta?.[i];
        // O repetido que você marcou para entrar entra: foi escolha sua, vendo o par.
        if (!l.incluir || !hoje || l.situacao === "repetida") continue;
        const jaEsta = hoje.situacao === "repetida" || hoje.situacao === "conciliada";
        // O conciliado segue o que a conta tem hoje: o feito à mão apagado de vez deixa a linha entrar.
        if (l.situacao !== "conciliada" && !jaEsta) continue;
        if (l.situacao !== "conciliada") jaEstavam += 1;
        l.situacao = hoje.situacao;
        l.casouCom = hoje.casouCom;
        if (hoje.situacao === "repetida") l.incluir = false;
      }
      const novas = linhas.filter((l) => l.incluir && l.situacao !== "conciliada");
      const conciliar = linhas.filter((l) => l.incluir && l.situacao === "conciliada");
      // Os que já existiam e ficaram de fora: o conciliado também, que não vira lançamento novo.
      const ignorados = linhas.filter(
        (l) => l.situacao !== "nova" && !(l.incluir && l.situacao !== "conciliada"),
      ).length;
      this.progresso(previa.id, "lancando", 0, novas.length);
      let perfilId = previa.perfilId;
      if (previa.salvarPerfil) {
        const { banco, leitura } = previa.salvarPerfil;
        perfilId = this.deps.perfis.salvar(
          {
            banco,
            tipoConta: tipoDoExtrato(conta.tipo),
            mapeamento: leitura.mapeamento,
            separador: leitura.separador,
            formatoDecimal: leitura.formatoDecimal,
            formatoData: leitura.formatoData,
            codificacao: leitura.codificacao,
          },
          carimbo,
        ).id;
      }
      const conciliados: Conciliado[] = [];
      for (const l of conciliar) {
        const antes = this.deps.repo.conciliar(l.casouCom as string, l.descricaoOriginal, agora);
        if (antes !== undefined) conciliados.push({ id: l.casouCom as string, descricaoOriginal: antes });
      }
      this.deps.repo.criar(
        {
          id: previa.id,
          contaId: conta.id,
          arquivoNome: previa.nome,
          arquivoHash: previa.hash,
          formato: previa.formato,
          perfilId,
          periodoInicio: previa.periodo.inicio,
          periodoFim: previa.periodo.fim,
          novos: novas.length,
          ignorados,
          estado: "concluida",
          erro: null,
          contaExterna: previa.contaExterna,
          conciliados,
          agora,
        },
        carimbo,
      );
      const ids: string[] = [];
      for (const [i, l] of novas.entries()) {
        const faturaId =
          conta.tipo === "cartao" ? this.deps.contas.faturaDaCompra(conta.id, l.data).id : null;
        const lancamentoId = this.gerarId();
        this.deps.lancamentos.criar(
          {
            id: lancamentoId,
            contaId: conta.id,
            data: l.data,
            descricao: l.descricao,
            descricaoOriginal: l.descricaoOriginal,
            valorCentavos: l.valorCentavos,
            categoriaId: l.categoriaId,
            faturaId,
            parcelaNumero: null,
            parcelaTotal: null,
            compraId: null,
            transferenciaId: null,
            importacaoId: previa.id,
            idExterno: l.idExterno,
            conciliado: false,
            notas: null,
            agora,
          },
          { origem: "importacao" },
        );
        ids.push(lancamentoId);
        if ((i + 1) % PASSO_DO_PROGRESSO === 0) this.progresso(previa.id, "lancando", i + 1, novas.length);
      }
      const regras: RegraCategoria[] = (pedido.regras ?? []).map((r) =>
        this.deps.categorias.criarRegra(r, carimbo),
      );
      const usadas = novas.flatMap((l) => (l.categoriaPor === "regra" && l.regraId ? [l.regraId] : []));
      this.deps.categorias.registrarAplicacoes(usadas);
      return { conta, ids, conciliados, regras, usadas, jaEstavam };
    });

    this.previas.delete(previa.id);
    this.leituras.delete(previa.leituraId);
    this.progresso(previa.id, "lancando", feito.ids.length, feito.ids.length);
    const partes: ParteFinancas[] = ["lancamentos", "contas", "importacoes"];
    if (feito.conta.tipo === "cartao") partes.push("faturas");
    if (feito.regras.length > 0 || feito.usadas.length > 0) partes.push("regras");
    this.avisar(partes, this.mudados([...feito.ids, ...feito.conciliados.map((c) => c.id)]), []);
    try {
      this.avisos.concluiu?.();
    } catch (erro) {
      // A missão do tutorial não desfaz o que já foi lançado.
      console.error(`importação: missão do extrato não marcada: ${String(erro)}`);
    }
    return { importacao: this.exigirImportacao(previa.id), regras: feito.regras, jaEstavam: feito.jaEstavam };
  }

  /** Larga a prévia e a leitura dela sem lançar nada. */
  cancelar(pedido: PedidoImportacao): Apagados {
    const previa = this.previas.get(pedido.id);
    if (!previa) return { ids: [] };
    this.previas.delete(previa.id);
    this.leituras.delete(previa.leituraId);
    return { ids: [previa.id] };
  }

  // ----- Desfazer -----

  /**
   * Tira só o que a importação trouxe: os lançamentos vivos dela saem de vez (sem lápide, para o
   * extrato poder entrar de novo), os manuais que ela conciliou voltam como estavam, e ela fica
   * desfeita. O que você já tinha mandado à lixeira fica lá.
   */
  desfazer(pedido: PedidoImportacao, carimbo: Carimbo = DO_USUARIO): Importacao {
    const importacao = this.exigirImportacao(pedido.id);
    if (importacao.estado === "desfeita") throw new ErroDaImportacao(MENSAGEM_JA_DESFEITA);
    if (importacao.estado !== "concluida") throw new ErroDaImportacao(MENSAGEM_SO_CONCLUIDA);
    const agora = this.instante();
    const ids = this.deps.repo.vivosDaImportacao(importacao.id);
    this.progresso(importacao.id, "desfazendo", 0, ids.length);
    const voltaram = this.deps.repo.transacao(() => {
      this.deps.repo.removerLancamentos(ids);
      const voltaram = this.deps.repo
        .conciliadosDe(importacao.id)
        .filter((c) => this.deps.repo.desconciliar(c, agora))
        .map((c) => c.id);
      this.deps.repo.marcarDesfeita(importacao.id, agora, carimbo);
      return voltaram;
    });
    this.progresso(importacao.id, "desfazendo", ids.length, ids.length);
    this.avisar(["lancamentos", "contas", "faturas", "importacoes"], this.mudados(voltaram), ids);
    return this.exigirImportacao(importacao.id);
  }

  // ----- Listas e perfis -----

  listar(pedido: PedidoImportacoes = {}): Importacao[] {
    return this.deps.repo.listar(pedido.contaId ?? null, pedido.limite ?? LIMITE_PADRAO);
  }

  perfis(): PerfilImportacao[] {
    return this.deps.repo.perfis();
  }

  /** O perfil que você salvou vai à lixeira; o de fábrica fica, e o seu com as mesmas colunas vence. */
  apagarPerfil(pedido: PedidoPerfilImportacao, carimbo: Carimbo = DO_USUARIO): Apagados {
    const perfil = this.deps.repo.perfis().find((p) => p.id === pedido.id);
    if (!perfil) throw new ErroDaImportacao(MENSAGEM_PERFIL_NAO_ENCONTRADO);
    if (perfil.deFabrica) throw new ErroDaImportacao(MENSAGEM_PERFIL_DE_FABRICA);
    this.deps.repo.apagarPerfil(perfil.id, this.instante(), carimbo);
    return { ids: [perfil.id] };
  }

  // ----- Apoio -----

  private exigirLeitura(id: string): LeituraGuardada {
    const leitura = this.leituras.get(id);
    if (!leitura) throw new ErroDaImportacao(MENSAGEM_LEITURA_VENCIDA);
    leitura.vence = this.vencimento();
    return leitura;
  }

  private exigirContaAtiva(id: string): Conta {
    const conta = this.deps.contas.obterConta({ id });
    if (!conta.ativa) throw new ErroDaImportacao(MENSAGEM_CONTA_ARQUIVADA);
    return conta;
  }

  private exigirImportacao(id: string): Importacao {
    const importacao = this.deps.repo.obter(id);
    if (!importacao) throw new ErroDaImportacao(MENSAGEM_IMPORTACAO_NAO_ENCONTRADA);
    return importacao;
  }

  /** Guarda até `GUARDADAS`; a mais antiga sai primeiro (o `Map` lembra a ordem de entrada). */
  private guardar<T>(mapa: Map<string, T>, id: string, valor: T): void {
    mapa.set(id, valor);
    while (mapa.size > GUARDADAS) mapa.delete(mapa.keys().next().value as string);
  }

  private esquecerVencidas(): void {
    const agora = this.agora().getTime();
    for (const [id, l] of this.leituras) if (l.vence < agora) this.leituras.delete(id);
    for (const [id, p] of this.previas) if (p.vence < agora) this.previas.delete(id);
  }

  private vencimento(): number {
    return this.agora().getTime() + VALIDADE_DA_LEITURA_MS;
  }

  private progresso(id: string, etapa: EtapaImportacao, feitos: number, total: number | null): void {
    this.avisos.progresso({ id, etapa, feitos, total });
  }

  private avisar(
    partes: ParteFinancas[],
    lancamentos: MudancaFinancas["lancamentos"],
    apagados: string[],
  ): void {
    this.avisos.mudou({ partes, lancamentos, apagados });
  }

  private instante(): string {
    return this.agora().toISOString();
  }

  /**
   * Os lançamentos do aviso, em pedaços: um CSV enorme não estoura o limite de parâmetros. Só vêm
   * vivos: o lançado agora, e o conciliado ou desconciliado, que só muda se está vivo.
   */
  private mudados(ids: readonly string[]): MudancaFinancas["lancamentos"] {
    const lancamentos: MudancaFinancas["lancamentos"] = [];
    for (let i = 0; i < ids.length; i += PEDACO_DO_AVISO) {
      lancamentos.push(...this.deps.lancamentos.porIds(ids.slice(i, i + PEDACO_DO_AVISO)));
    }
    return lancamentos;
  }
}

const semRegra = ({ regraId: _regraId, ...linha }: LinhaGuardada): LinhaPrevia => linha;

/** Espaços colapsados: o texto que a lista mostra; o original fica como veio. */
const descricaoLimpa = (texto: string) => texto.replace(/\s+/g, " ").trim();

function moedaDoExtrato(e: ExtratoOfx): string {
  return /^[A-Z]{3}$/.test(e.moeda) ? e.moeda : "BRL";
}

/** O período do OFX, na ordem; sem ele, a primeira e a última data das transações. */
function periodoDoExtrato(e: ExtratoOfx): { inicio: string | null; fim: string | null } {
  const datas = e.transacoes.map((t) => t.data).sort();
  let inicio = e.periodo.inicio ?? datas[0] ?? null;
  let fim = e.periodo.fim ?? datas[datas.length - 1] ?? null;
  if (inicio !== null && fim !== null && inicio > fim) [inicio, fim] = [fim, inicio];
  return { inicio, fim };
}

/** As categorias que a Tula pode sugerir, com o nome como a lista mostra ("Casa › Mercado"). */
function sugeriveis(categorias: readonly Categoria[]): CategoriaSugerivel[] {
  const porId = new Map(categorias.map((c) => [c.id, c]));
  return categorias.flatMap((c): CategoriaSugerivel[] => {
    if (c.arquivada || c.tipo === "transferencia") return [];
    const mae = c.categoriaPaiId ? porId.get(c.categoriaPaiId) : undefined;
    return [{ id: c.id, nome: mae ? `${mae.nome} › ${c.nome}` : c.nome, tipo: c.tipo }];
  });
}
