import {
  CATEGORIA_TRANSFERENCIA,
  EXTENSOES_ARQUIVO,
  type AutorizacaoArquivo,
  type Conta,
  type DecimalCsv,
  type DeteccaoCsv,
  type EtapaImportacao,
  type ExtratoLido,
  type Importacao,
  type FormatoDataCsv,
  type FormatoExtrato,
  type LeituraCsv,
  type LeituraExtrato,
  type LinhaPrevia,
  type LinhaRecusada,
  type NovaConta,
  type PedidoConfirmarImportacao,
  type PreviaImportacao,
  type ProgressoImportacao,
  type SugestaoTula,
  type TipoConta,
  type TipoContaExtrato,
  tipoDoExtrato,
} from "@moductus/contrato";
import { partesDoDia } from "../dia.ts";
import { nomeDoMes } from "./lancamentos.ts";

/**
 * A importação de extrato como a tela a mostra (ExtratoColunas.dc.html, ExtratoRevisar.dc.html):
 * o arquivo que não entra, as colunas do CSV sem perfil, a conta de destino, o que a revisão mudou
 * e o pedido de lançar. Quem lê, reconhece os repetidos e categoriza é o serviço (ADR-0041,
 * ADR-0042, ADR-0045); aqui só o texto e a forma dos pedidos.
 */

// ---------- O extrato que chega já autorizado ----------

let pendente: AutorizacaoArquivo | null = null;
const ouvintes = new Set<() => void>();

/**
 * Leva à importação um extrato já escolhido (o alvo de soltar da Visão do mês, o primeiro uso): a
 * tela o lê assim que abre, ou na hora, se já estiver aberta. Só a autorização viaja, nunca o
 * caminho (ADR-0044).
 */
export function entregarExtrato(autorizacao: AutorizacaoArquivo): void {
  pendente = autorizacao;
  for (const ouvir of ouvintes) ouvir();
}

/** O extrato entregue e ainda não lido; quem toma fica com ele. */
export function tomarExtratoPendente(): AutorizacaoArquivo | null {
  const autorizacao = pendente;
  pendente = null;
  return autorizacao;
}

export function ouvirExtratoPendente(aoChegar: () => void): () => void {
  ouvintes.add(aoChegar);
  return () => {
    ouvintes.delete(aoChegar);
  };
}

/** A autorização de uso único passou dos 10 minutos: nem vale pedir a leitura. */
export const autorizacaoVencida = (a: Pick<AutorizacaoArquivo, "valeAte">, agora: Date): boolean =>
  Date.parse(a.valeAte) <= agora.getTime();

/**
 * O erro é da escolha do arquivo (venceu, já foi usada, o arquivo mudou), não do conteúdo: o
 * serviço termina essas recusas pedindo para escolher ou soltar de novo.
 */
export const ehRecusaDaEscolha = (mensagem: string): boolean => /escolha ou solte/i.test(mensagem);

// ---------- O arquivo que não entra ----------

/** Por que o arquivo não é lido, pela extensão, antes de chegar ao serviço. */
export type ArquivoRecusado = "pdf" | "planilha" | "imagem" | "outro";

const PLANILHAS = ["xls", "xlsx", "xlsm", "xlsb", "ods", "numbers"];
const IMAGENS_A_MAIS = ["heic", "heif", "webp"];

function extensaoDe(nome: string): string {
  const ponto = nome.lastIndexOf(".");
  return ponto < 0 ? "" : nome.slice(ponto + 1).toLowerCase();
}

/** `null` quando é extrato (OFX, CSV, XML, TXT); senão, o que ele é. */
export function recusaDoArquivo(nome: string): ArquivoRecusado | null {
  const extensao = extensaoDe(nome);
  if (EXTENSOES_ARQUIVO.extrato.includes(extensao)) return null;
  if (extensao === "pdf") return "pdf";
  if (PLANILHAS.includes(extensao)) return "planilha";
  if (EXTENSOES_ARQUIVO.comprovante.includes(extensao) || IMAGENS_A_MAIS.includes(extensao)) return "imagem";
  return "outro";
}

/** "PDF", "Planilha do Excel": o tipo do arquivo no cartão, antes do tamanho. */
export function tipoNoCartao(nome: string, recusa: ArquivoRecusado | null): string {
  if (recusa === "pdf") return "PDF";
  if (recusa === "planilha") return "Planilha do Excel";
  if (recusa === "imagem") return "Imagem";
  const extensao = extensaoDe(nome);
  return extensao === "" ? "Arquivo" : extensao.toUpperCase();
}

const DICA_DO_BANCO =
  'No app ou no site do banco, procure "Exportar extrato" e escolha OFX. Se não tiver, CSV também serve.';

/** O que a Tula diz (o impacto) e o que fazer no banco, como no quadro `ExtratoColunas`. */
export const FALA_DA_RECUSA: Readonly<Record<ArquivoRecusado, { fala: string; dica: string }>> = {
  pdf: { fala: "Não consigo ler extrato em PDF. Nada foi alterado.", dica: DICA_DO_BANCO },
  planilha: {
    fala: "Planilha do Excel ainda não entra. Nada foi alterado.",
    dica: 'No Excel, use "Salvar como" e escolha CSV. Depois, é só mandar o arquivo novo.',
  },
  imagem: {
    fala: "Esta imagem não é um extrato. Nada foi alterado.",
    dica: "O print de um comprovante entra em Comprovante. O extrato sai do app ou do site do banco, em OFX ou CSV.",
  },
  outro: { fala: "Não reconheço este formato. Nada foi alterado.", dica: DICA_DO_BANCO },
};

/** O serviço abriu o arquivo e não achou extrato: a frase dele, e o mesmo "nada foi alterado". */
export function falaDoConteudo(mensagem: string): { fala: string; dica: string } {
  const frase = /[.!?]$/.test(mensagem.trim()) ? mensagem.trim() : `${mensagem.trim()}.`;
  return { fala: `${frase} Nada foi alterado.`, dica: DICA_DO_BANCO };
}

// ---------- Textos do arquivo ----------

/** "OFX 1.02", "OFX 2.11", "CSV": o formato no topo da revisão. */
export function formatoNoTexto(formato: FormatoExtrato, versao: string | null = null): string {
  if (formato === "csv") return "CSV";
  if (versao !== null && /^\d{3}$/.test(versao)) return `OFX ${versao[0]}.${versao.slice(1)}`;
  return versao ? `OFX ${versao}` : "OFX";
}

const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/**
 * "1 a 30 de setembro", "15 out a 15 nov", "20 dez 2025 a 19 jan 2026": o período do extrato.
 * `null` quando o arquivo não diz.
 */
export function periodoNoTexto(periodo: { inicio: string | null; fim: string | null }): string | null {
  const { inicio, fim } = periodo;
  const curto = (dia: string, comAno: boolean) => {
    const p = partesDoDia(dia);
    return `${p.dia} ${MESES_CURTOS[p.mes - 1]}${comAno ? ` ${p.ano}` : ""}`;
  };
  if (inicio === null && fim === null) return null;
  if (inicio === null) return `até ${curto(fim as string, false)}`;
  if (fim === null) return `desde ${curto(inicio, false)}`;
  const a = partesDoDia(inicio);
  const b = partesDoDia(fim);
  if (a.ano === b.ano && a.mes === b.mes) {
    const mes = nomeDoMes(inicio.slice(0, 7));
    return a.dia === b.dia ? `${a.dia} de ${mes}` : `${a.dia} a ${b.dia} de ${mes}`;
  }
  const comAno = a.ano !== b.ano;
  return `${curto(inicio, comAno)} a ${curto(fim, comAno)}`;
}

/** "1 lançamento", "84 lançamentos". */
export const lancamentosNoTexto = (n: number): string => `${n} ${n === 1 ? "lançamento" : "lançamentos"}`;

/** "Conta final 7890", "Cartão final 4321": o extrato de dentro do OFX. */
export const nomeDoExtrato = (e: Pick<ExtratoLido, "tipo" | "contaFinal">): string =>
  `${e.tipo === "cartao" ? "Cartão" : "Conta"} final ${e.contaFinal}`;

const SEMANA_CURTA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;

/** "ter 15/09": o dia dos possíveis repetidos. */
export function semanaEDia(dia: string): string {
  const p = partesDoDia(dia);
  const d = new Date(0);
  d.setUTCFullYear(p.ano, p.mes - 1, p.dia);
  return `${SEMANA_CURTA[d.getUTCDay()]} ${String(p.dia).padStart(2, "0")}/${String(p.mes).padStart(2, "0")}`;
}

/** "qui 12 nov": quando o mesmo arquivo entrou. */
export function diaDaSemanaEMes(dia: string): string {
  const p = partesDoDia(dia);
  const d = new Date(0);
  d.setUTCFullYear(p.ano, p.mes - 1, p.dia);
  return `${SEMANA_CURTA[d.getUTCDay()]} ${p.dia} ${MESES_CURTOS[p.mes - 1]}`;
}

/** "12 nov": o botão que leva à importação anterior. */
export function diaEMesCurto(dia: string): string {
  const p = partesDoDia(dia);
  return `${p.dia} ${MESES_CURTOS[p.mes - 1]}`;
}

const NOME_DA_ETAPA: Readonly<Record<EtapaImportacao, string>> = {
  lendo: "Lendo o arquivo",
  repetidos: "Conferindo o que já está na conta",
  categorizando: "Categorizando pelas regras",
  tula: "A Tula está sugerindo categorias",
  lancando: "Lançando",
  desfazendo: "Desfazendo a importação",
};

/** "Lançando · 200 de 1.100": por onde a importação vai. */
export function etapaNoTexto(p: Pick<ProgressoImportacao, "etapa" | "feitos" | "total">): string {
  const nome = NOME_DA_ETAPA[p.etapa];
  if (p.total === null || p.total <= 1) return nome;
  const n = (x: number) => x.toLocaleString("pt-BR");
  return `${nome} · ${n(p.feitos)} de ${n(p.total)}`;
}

/**
 * As etapas que cada espera mostra: a leitura só "lendo"; a montagem da revisão, conferir os
 * repetidos, categorizar e a Tula. O resto (o lançar de outra tela, uma leitura que ficou para
 * trás) não é desta espera.
 */
const ETAPAS_DA_ESPERA: Readonly<Record<"lendo" | "montando", readonly EtapaImportacao[]>> = {
  lendo: ["lendo"],
  montando: ["repetidos", "categorizando", "tula"],
};

/**
 * O progresso que vale para a espera atual: da etapa dela e do mesmo id do primeiro que chegou
 * (o id só se sabe quando o serviço responde). `id` é o que a espera já adotou, ou `null`.
 */
export function progressoDaEspera(
  p: Pick<ProgressoImportacao, "id" | "etapa">,
  espera: "lendo" | "montando" | null,
  id: string | null,
): boolean {
  if (espera === null || !ETAPAS_DA_ESPERA[espera].includes(p.etapa)) return false;
  return id === null || id === p.id;
}

// ---------- A conta de destino ----------

/** O valor da lista "Conta de destino" que cria uma conta ao lançar. */
export const NOVA_CONTA = "nova";

export interface ContaNova {
  nome: string;
  tipo: TipoConta;
  diaFechamento: string;
  diaVencimento: string;
}

/** As contas que recebem este extrato: ativas e, no OFX, do mesmo tipo (conta ou cartão). */
export function contasDoExtrato(contas: readonly Conta[], tipo: TipoContaExtrato | null): Conta[] {
  return contas.filter((c) => c.ativa && (tipo === null || tipoDoExtrato(c.tipo) === tipo));
}

/** A conta que começa escolhida: a que já recebeu este extrato, a primeira que serve ou uma nova. */
export function contaInicial(
  contas: readonly Conta[],
  tipo: TipoContaExtrato | null,
  sugerida: string | null,
): string {
  const servem = contasDoExtrato(contas, tipo);
  if (sugerida !== null && servem.some((c) => c.id === sugerida)) return sugerida;
  return servem[0]?.id ?? NOVA_CONTA;
}

/** O tipo de extrato que o arquivo sugere: o do OFX; no CSV, o do perfil que o cabeçalho reconheceu. */
export function tipoPreferido(leitura: LeituraExtrato, extrato = 0): TipoContaExtrato | null {
  if (leitura.leitor === "ofx") return leitura.extratos[extrato]?.tipo ?? null;
  if (leitura.perfis.conta !== null) return "conta";
  return leitura.perfis.cartao !== null ? "cartao" : null;
}

/**
 * A conta que a etapa mostra escolhida antes de você mexer: no OFX, a que já recebeu este extrato ou
 * a primeira do tipo; no CSV, a primeira do tipo que tem perfil, ou a primeira ativa.
 */
export function contaPadrao(leitura: LeituraExtrato, extrato: number, contas: readonly Conta[]): string {
  const tipo = tipoPreferido(leitura, extrato);
  if (leitura.leitor === "ofx") return contaInicial(contas, tipo, leitura.extratos[extrato]?.contaId ?? null);
  const conta = contaInicial(contas, tipo, null);
  return conta === NOVA_CONTA && tipo !== null ? contaInicial(contas, null, null) : conta;
}

/**
 * A moeda dos valores da revisão: a da conta de destino; na conta nova, a do extrato do OFX (ela
 * nasce nessa moeda); o CSV não diz, e fica o real.
 */
export function moedaDaPrevia(
  previa: Pick<PreviaImportacao, "contaId">,
  contas: readonly Conta[],
  leitura: LeituraExtrato,
  extrato: number,
): string {
  const conta = contas.find((c) => c.id === previa.contaId);
  if (conta) return conta.moeda;
  return leitura.leitor === "ofx" ? (leitura.extratos[extrato]?.moeda ?? "BRL") : "BRL";
}

/** A conta nova de início: no OFX, o tipo do extrato; o nome fica para você. */
export function contaNovaInicial(tipo: TipoContaExtrato | null): ContaNova {
  return { nome: "", tipo: tipo === "cartao" ? "cartao" : "corrente", diaFechamento: "", diaVencimento: "" };
}

function diaDoMes(texto: string): number | null {
  const n = Number(texto.trim());
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null;
}

/** A conta escolhida ou a nova, como a prévia pede; ou o que falta na nova. */
export function destinoDaPrevia(
  conta: string,
  nova: ContaNova,
): { contaId: string } | { novaConta: NovaConta } | { aviso: string } {
  if (conta !== NOVA_CONTA) return { contaId: conta };
  const nome = nova.nome.trim();
  if (nome === "") return { aviso: "Dê um nome à conta nova." };
  if (nova.tipo !== "cartao") return { novaConta: { nome: nome.slice(0, 80), tipo: nova.tipo } };
  const diaFechamento = diaDoMes(nova.diaFechamento);
  const diaVencimento = diaDoMes(nova.diaVencimento);
  if (diaFechamento === null || diaVencimento === null) {
    return { aviso: "Diga os dias de fechamento e de vencimento do cartão, de 1 a 31." };
  }
  return { novaConta: { nome: nome.slice(0, 80), tipo: "cartao", diaFechamento, diaVencimento } };
}

/** O tipo do extrato que vai para a conta escolhida (o perfil do CSV depende dele). */
export function tipoDoDestino(contas: readonly Conta[], conta: string, nova: ContaNova): TipoContaExtrato {
  const escolhida = contas.find((c) => c.id === conta);
  return tipoDoExtrato(conta === NOVA_CONTA || !escolhida ? nova.tipo : escolhida.tipo);
}

// ---------- As colunas do CSV ----------

export type TipoColuna = "data" | "descricao" | "valor" | "debito" | "credito" | "identificador" | "ignorar";

/** Na ordem da lista de cada coluna. */
export const NOME_DO_TIPO_DE_COLUNA: Readonly<Record<TipoColuna, string>> = {
  data: "Data",
  descricao: "Descrição",
  valor: "Valor",
  debito: "Débito",
  credito: "Crédito",
  identificador: "Identificador",
  ignorar: "Ignorar",
};

export const NOME_DO_SEPARADOR: Readonly<Record<DeteccaoCsv["separador"], string>> = {
  ";": "Ponto e vírgula",
  ",": "Vírgula",
  "\t": "Tabulação",
};

export const NOME_DO_DECIMAL: Readonly<Record<DecimalCsv, string>> = { ",": "Vírgula", ".": "Ponto" };

export interface OpcoesColunas {
  formatoData: FormatoDataCsv;
  formatoDecimal: DecimalCsv;
  /** Com uma coluna de valor: o negativo é saída (conta) ou entrada (cartão, em geral). */
  negativo: "saida" | "entrada";
}

/** O que cada coluna é, pela sugestão da amostra; o resto fica "Ignorar". */
export function colunasSugeridas(d: DeteccaoCsv): TipoColuna[] {
  const tipos: TipoColuna[] = Array.from({ length: d.colunas }, () => "ignorar");
  const m = d.mapeamento;
  if (!m) return tipos;
  const marcar = (i: number, tipo: TipoColuna) => {
    if (i < tipos.length) tipos[i] = tipo;
  };
  marcar(m.data, "data");
  for (const i of m.descricao) marcar(i, "descricao");
  if (m.valor.modo === "sinal") marcar(m.valor.coluna, "valor");
  else {
    marcar(m.valor.debito, "debito");
    marcar(m.valor.credito, "credito");
  }
  if (m.identificador !== null) marcar(m.identificador, "identificador");
  return tipos;
}

/** As opções de início: as da amostra e, sem coluna de valor sugerida, o negativo pelo tipo da conta. */
export function opcoesSugeridas(d: DeteccaoCsv, tipo: TipoContaExtrato): OpcoesColunas {
  const valor = d.mapeamento?.valor;
  return {
    formatoData: d.formatoData ?? "dd/mm/aaaa",
    formatoDecimal: d.formatoDecimal,
    negativo: valor?.modo === "sinal" ? valor.negativo : tipo === "cartao" ? "entrada" : "saida",
  };
}

/** A leitura do CSV pelas colunas escolhidas, ou o que falta escolher. */
export function leituraDasColunas(
  d: DeteccaoCsv,
  tipos: readonly TipoColuna[],
  opcoes: OpcoesColunas,
): { csv: LeituraCsv } | { aviso: string } {
  const de = (tipo: TipoColuna) => tipos.flatMap((t, i) => (t === tipo ? [i] : []));
  const datas = de("data");
  if (datas.length === 0) return { aviso: "Marque a coluna da data." };
  if (datas.length > 1) return { aviso: "Só uma coluna pode ser a data." };
  const descricao = de("descricao");
  if (descricao.length === 0) return { aviso: "Marque a coluna da descrição." };
  const valores = de("valor");
  const debitos = de("debito");
  const creditos = de("credito");
  let valor: LeituraCsv["mapeamento"]["valor"];
  if (valores.length === 1 && debitos.length === 0 && creditos.length === 0) {
    valor = { modo: "sinal", coluna: valores[0] as number, negativo: opcoes.negativo };
  } else if (valores.length === 0 && debitos.length === 1 && creditos.length === 1) {
    valor = { modo: "debito_credito", debito: debitos[0] as number, credito: creditos[0] as number };
  } else {
    return { aviso: "Marque uma coluna de valor, ou uma de débito e outra de crédito." };
  }
  const identificadores = de("identificador");
  if (identificadores.length > 1) return { aviso: "Só uma coluna pode ser o identificador." };
  return {
    csv: {
      mapeamento: {
        pularLinhas: d.pularLinhas,
        cabecalho: d.cabecalho && d.cabecalho.length > 0 ? d.cabecalho : null,
        data: datas[0] as number,
        descricao,
        valor,
        identificador: identificadores[0] ?? null,
      },
      separador: d.separador,
      formatoDecimal: opcoes.formatoDecimal,
      formatoData: opcoes.formatoData,
      codificacao: d.codificacao,
    },
  };
}

// ---------- A revisão ----------

/** O que você mudou na prévia: entrar ou não, a categoria e as regras propostas (marcadas de início). */
export interface Revisao {
  incluir: Readonly<Record<number, boolean>>;
  categorias: Readonly<Record<number, string | null>>;
  /** Pelo índice da proposta; sem entrada, aceita. */
  regras: Readonly<Record<number, boolean>>;
}

export const REVISAO_VAZIA: Revisao = { incluir: {}, categorias: {}, regras: {} };

export const incluida = (l: LinhaPrevia, r: Revisao): boolean => r.incluir[l.indice] ?? l.incluir;

export const categoriaDaLinha = (l: LinhaPrevia, r: Revisao): string | null =>
  l.indice in r.categorias ? (r.categorias[l.indice] ?? null) : l.categoriaId;

/** A linha vira lançamento novo ao lançar: nova ou possível repetido marcado. */
export const entraComoNova = (l: LinhaPrevia, r: Revisao): boolean =>
  incluida(l, r) && (l.situacao === "nova" || l.situacao === "possivel_repetida");

export interface Totais {
  entram: number;
  semCategoria: number;
  entradasCentavos: number;
  saidasCentavos: number;
  sobraCentavos: number;
}

/** Os números da direita, só com o que está marcado. */
export function totaisDaRevisao(previa: Pick<PreviaImportacao, "linhas">, r: Revisao): Totais {
  let entram = 0;
  let semCategoria = 0;
  let entradas = 0;
  let saidas = 0;
  for (const l of previa.linhas) {
    if (!entraComoNova(l, r)) continue;
    entram++;
    if (categoriaDaLinha(l, r) === null) semCategoria++;
    if (l.valorCentavos >= 0) entradas += l.valorCentavos;
    else saidas -= l.valorCentavos;
  }
  return {
    entram,
    semCategoria,
    entradasCentavos: entradas,
    saidasCentavos: saidas,
    sobraCentavos: entradas - saidas,
  };
}

/** O pedido de lançar: só as linhas que você mudou, e as regras que ficaram marcadas. */
export function pedidoDeConfirmar(previa: PreviaImportacao, r: Revisao): PedidoConfirmarImportacao {
  const linhas: PedidoConfirmarImportacao["linhas"] = [];
  for (const l of previa.linhas) {
    const mudanca: PedidoConfirmarImportacao["linhas"][number] = { indice: l.indice };
    const incluir = incluida(l, r);
    if (incluir !== l.incluir) mudanca.incluir = incluir;
    const categoria = categoriaDaLinha(l, r);
    if (categoria !== l.categoriaId) mudanca.categoriaId = categoria;
    if (Object.keys(mudanca).length > 1) linhas.push(mudanca);
  }
  return {
    importacaoId: previa.importacaoId,
    linhas,
    regras: previa.propostasRegra.filter((_, i) => r.regras[i] !== false),
  };
}

/**
 * Por que a revisão não tem nada a decidir: tudo do arquivo já estava na conta; o arquivo tinha
 * linhas, mas nenhuma deu para ler (colunas erradas, formato de data trocado); ou ele não traz
 * lançamento. `null` quando há o que lançar, conferir ou conciliar.
 */
export type RevisaoVazia = "ja_estavam" | "nao_lidas" | "sem_linhas";

export function revisaoVazia(previa: Pick<PreviaImportacao, "linhas" | "recusadas">): RevisaoVazia | null {
  if (previa.linhas.some((l) => l.situacao !== "repetida")) return null;
  if (previa.linhas.length > 0) return "ja_estavam";
  return previa.recusadas.length > 0 ? "nao_lidas" : "sem_linhas";
}

/**
 * As linhas que não deram para ler: as primeiras, com o motivo do serviço (que pode trazer o texto
 * da célula, então vai mascarável), e quantas mais.
 */
export function recusadasNaTela(
  recusadas: readonly LinhaRecusada[],
  maximo = 3,
): { primeiras: LinhaRecusada[]; mais: number } {
  return { primeiras: recusadas.slice(0, maximo), mais: Math.max(0, recusadas.length - maximo) };
}

/**
 * O que a Tula diz depois de lançar, em volta do nome da conta ("Lancei 4 lançamentos" + " na
 * conta Nubank" + "."), e o que ficou de fora. `jaEstavam` é parte dos que ficaram de fora
 * (entraram na conta entre a revisão e o lançar), não outro número.
 */
export function falaDaConcluida(
  i: Pick<Importacao, "lancamentosNovos" | "lancamentosIgnorados">,
  jaEstavam: number,
  anterior: boolean,
): { inicio: string; fim: string; nota: string | null } {
  const n = i.lancamentosNovos;
  const fora = i.lancamentosIgnorados;
  const inicio =
    n === 0 ? "Nada novo entrou" : `${anterior ? "Entraram" : "Lancei"} ${lancamentosNoTexto(n)}`;
  const fim =
    fora === 0
      ? ""
      : fora === 1
        ? " 1 já existia e ficou de fora."
        : ` ${fora} já existiam e ficaram de fora.`;
  const parte = Math.min(jaEstavam, fora);
  const nota =
    parte === 0
      ? null
      : parte === fora
        ? parte === 1
          ? "Ele chegou à conta entre a revisão e o lançar."
          : `Os ${parte} chegaram à conta entre a revisão e o lançar.`
        : parte === 1
          ? "Destes, 1 chegou à conta entre a revisão e o lançar."
          : `Destes, ${parte} chegaram à conta entre a revisão e o lançar.`;
  return { inicio, fim, nota };
}

/** A Tula não sugeriu porque não pôde (sem modelo, pausada, sem tempo): o estado "sem modelo". */
export const tulaSemModelo = (s: SugestaoTula): boolean =>
  s === "sem_modelo" || s === "pausada" || s === "prazo";

export type TomDaNota = "original" | "tula" | "falta" | "comum";

/**
 * A linha embaixo da descrição: a sugestão da Tula (até você trocar), o que ficou sem categoria, a
 * parcela, a transferência, o conciliado ou a descrição como veio do banco.
 */
export function notaDaLinha(
  l: LinhaPrevia,
  categoria: string | null,
  sugestao: SugestaoTula,
): { texto: string; tom: TomDaNota } {
  if (l.situacao === "conciliada") return { texto: "você já tinha lançado: fica um só", tom: "comum" };
  if (categoria === null) {
    return { texto: tulaSemModelo(sugestao) ? "nenhuma regra" : "não reconheci", tom: "falta" };
  }
  if (l.categoriaPor === "tula" && categoria === l.categoriaId)
    return { texto: "sugestão da Tula", tom: "tula" };
  if (l.parcela) return { texto: `parcela ${l.parcela.numero} de ${l.parcela.total}`, tom: "comum" };
  if (categoria === CATEGORIA_TRANSFERENCIA) {
    return { texto: "transferência entre suas contas, não é gasto", tom: "comum" };
  }
  return { texto: l.descricaoOriginal, tom: "original" };
}
