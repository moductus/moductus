import {
  formatarCentavos,
  lerValor,
  type CampoComprovante,
  type CamposComprovante,
  type ComprovanteLido,
  type Conta,
  type MeioPagamento,
  type NovoLancamento,
  type TrechoComprovante,
} from "@moductus/contrato";
import { partesDoDia } from "../dia.ts";

/**
 * O comprovante como a tela o mostra (Comprovante.dc.html): o texto lido em linhas com os trechos
 * que deram cada campo, o número que liga o campo ao trecho, o formulário editável e o pedido de
 * lançar. Quem lê a imagem e acha os campos é o serviço (ADR-0043); aqui só o texto e o formulário.
 */

export type ComprovanteLidoOk = Extract<ComprovanteLido, { estado: "lido" }>;

/** Os campos que a tela edita, na ordem do quadro; a hora vai junto com a data. */
export type CampoDaTela = Exclude<CampoComprovante, "hora">;

/** O número de cada campo, na bolinha do campo e na do trecho lido. */
export const NUMERO_DO_CAMPO: Readonly<Record<CampoComprovante, number>> = {
  valorCentavos: 1,
  data: 2,
  hora: 2,
  nome: 3,
  meio: 4,
};

export const NOME_DO_MEIO: Readonly<Record<MeioPagamento, string>> = {
  pix: "Pix",
  debito: "Débito",
  credito: "Crédito",
  boleto: "Boleto",
  transferencia: "Transferência",
};

/** "o valor", "a data": como o aviso da Tula cita o campo que ela completou. */
const CAMPO_NO_TEXTO: Readonly<Record<CampoComprovante, string>> = {
  valorCentavos: "o valor",
  data: "a data",
  hora: "a hora",
  nome: "o nome",
  meio: "o meio",
};

/** "o valor e a data", "o valor, a data e o nome". */
export function camposNoTexto(campos: readonly CampoComprovante[]): string {
  const nomes = [...new Set(campos.map((c) => CAMPO_NO_TEXTO[c]))];
  if (nomes.length <= 1) return nomes[0] ?? "";
  return `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)}`;
}

// ---------- Texto lido ----------

/** Um pedaço de uma linha: os campos que saíram dele (vazio é texto comum). */
export interface PedacoLido {
  texto: string;
  campos: CampoComprovante[];
}

/** Uma linha do texto lido, com os números dos trechos que começam nela. */
export interface LinhaLida {
  texto: string;
  pedacos: PedacoLido[];
  numeros: number[];
}

/**
 * O texto lido em linhas, cada uma cortada nos limites dos trechos: o pedaço que deu um campo vem
 * com o campo, e a linha onde um trecho começa leva o número dele (uma vez, mesmo com data e hora).
 */
export function linhasLidas(texto: string, trechos: readonly TrechoComprovante[]): LinhaLida[] {
  const linhas: LinhaLida[] = [];
  let inicio = 0;
  for (const linha of texto.split("\n")) {
    const fim = inicio + linha.length;
    const cortes = new Set([inicio, fim]);
    for (const t of trechos) {
      if (t.inicio > inicio && t.inicio < fim) cortes.add(t.inicio);
      if (t.fim > inicio && t.fim < fim) cortes.add(t.fim);
    }
    const pontos = [...cortes].sort((a, b) => a - b);
    const pedacos: PedacoLido[] = [];
    for (let i = 0; i < pontos.length - 1; i++) {
      const de = pontos[i]!;
      const ate = pontos[i + 1]!;
      pedacos.push({
        texto: texto.slice(de, ate),
        campos: trechos.filter((t) => t.inicio <= de && t.fim >= ate).map((t) => t.campo),
      });
    }
    // O trecho que começa na quebra de linha conta para a linha de cima.
    const comecam = trechos.filter((t) => t.inicio >= inicio && t.inicio <= fim);
    const numeros = [...new Set(comecam.map((t) => NUMERO_DO_CAMPO[t.campo]))].sort((a, b) => a - b);
    linhas.push({
      texto: linha,
      pedacos: pedacos.length > 0 ? pedacos : [{ texto: "", campos: [] }],
      numeros,
    });
    inicio = fim + 1;
  }
  return linhas;
}

/**
 * O trecho lido que deu o campo, numa linha só ("de 20/11/2026 às 18:42"): a data leva a hora
 * junto quando ela veio de outro lugar. `null` quando o campo não saiu do texto.
 */
export function trechoDoCampo(
  texto: string,
  trechos: readonly TrechoComprovante[],
  campo: CampoDaTela,
): string | null {
  const daqui = trechos
    .filter((t) => t.campo === campo || (campo === "data" && t.campo === "hora"))
    .sort((a, b) => a.inicio - b.inicio || b.fim - a.fim);
  // Trechos na mesma linha viram um pedaço só, com o que há entre eles ("20/11/2026 às 18:42").
  const pedacos: { inicio: number; fim: number }[] = [];
  for (const t of daqui) {
    const ultimo = pedacos.at(-1);
    if (ultimo && (t.inicio <= ultimo.fim || !texto.slice(ultimo.fim, t.inicio).includes("\n"))) {
      ultimo.fim = Math.max(ultimo.fim, t.fim);
    } else {
      pedacos.push({ inicio: t.inicio, fim: t.fim });
    }
  }
  const partes = pedacos.map((p) => texto.slice(p.inicio, p.fim));
  const junto = partes.join(" ").replace(/\s+/g, " ").trim();
  return junto === "" ? null : junto;
}

// ---------- Formulário ----------

export interface Formulario {
  /** O valor como se digita, sem sinal ("R$ 86,40"); o sentido vem do comprovante. */
  valor: string;
  data: string;
  nome: string;
  meio: MeioPagamento | "";
  contaId: string;
  /** Vazio deixa a regra do usuário escolher, se houver. */
  categoriaId: string;
}

/**
 * A conta em que o comprovante entra de início: o crédito vai ao primeiro cartão; o resto, à
 * primeira conta que não é cartão. Só contas ativas; sem nenhuma, vazio.
 */
export function contaDoMeio(contas: readonly Conta[], meio: MeioPagamento | ""): string {
  const ativas = contas.filter((c) => c.ativa);
  const cartao = (c: Conta) => c.tipo === "cartao";
  const escolhida = meio === "credito" ? ativas.find(cartao) : ativas.find((c) => !cartao(c));
  return (escolhida ?? ativas[0])?.id ?? "";
}

/** O formulário como o serviço leu: o que não veio fica vazio, para a pessoa preencher. */
export function formularioDoLido(campos: CamposComprovante, contas: readonly Conta[]): Formulario {
  const meio = campos.meio ?? "";
  return {
    valor: campos.valorCentavos === null ? "" : formatarCentavos(Math.abs(campos.valorCentavos)),
    data: campos.data ?? "",
    nome: campos.nome ?? "",
    meio,
    contaId: contaDoMeio(contas, meio),
    categoriaId: "",
  };
}

/** Os centavos do formulário no sentido do comprovante (negativo é saída); `null` se não dá para ler. */
export function centavosDoFormulario(valor: string, entrada: boolean): number | null {
  const lido = lerValor(valor);
  if (lido === null || lido === 0) return null;
  return entrada ? Math.abs(lido) : -Math.abs(lido);
}

/**
 * O pedido de `financas.lancar` com o que a pessoa conferiu, ou o que falta, na ordem do
 * formulário. O nome vira a descrição do lançamento.
 */
export function pedidoDoFormulario(
  f: Formulario,
  entrada: boolean,
): { pedido: NovoLancamento } | { aviso: string } {
  const valorCentavos = centavosDoFormulario(f.valor, entrada);
  if (valorCentavos === null) return { aviso: "Escreva o valor, como 45,90." };
  if (f.data === "") return { aviso: "Escolha a data." };
  const descricao = f.nome.trim();
  if (descricao === "") return { aviso: entrada ? "Escreva quem mandou." : "Escreva quem recebeu." };
  if (f.contaId === "") return { aviso: "Escolha a conta." };
  return {
    pedido: {
      contaId: f.contaId,
      data: f.data,
      descricao: descricao.slice(0, 500),
      valorCentavos,
      ...(f.categoriaId ? { categoriaId: f.categoriaId } : {}),
    },
  };
}

// ---------- Texto ----------

const SEMANA_CURTA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;
const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "sex 20 nov", o dia do comprovante. */
export function diaComSemana(dia: string): string {
  const p = partesDoDia(dia);
  const d = new Date(0);
  d.setUTCFullYear(p.ano, p.mes - 1, p.dia);
  return `${SEMANA_CURTA[d.getUTCDay()]} ${p.dia} ${MESES_CURTOS[p.mes - 1]}`;
}

/** O nome do arquivo no fim do caminho: é o que aparece; o caminho não fica na tela. */
export function nomeDoArquivo(caminho: string): string {
  return caminho.split(/[\\/]/).pop() || caminho;
}
