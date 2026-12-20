import { Dia, formatarCentavos, Mes, MOEDA_PADRAO, type Categoria, type Conta } from "@moductus/contrato";
import { z } from "zod";
import { somarDias, type TempoDoDia } from "../../areas/dia/tempo.ts";
import { normalizarTexto } from "../../areas/financas/categorias.ts";

/**
 * O que as ferramentas da Tula têm em comum (AGENTS.md §2 e §4): o modelo fala por nome ("Nubank",
 * "Mercado"), em reais e por "hoje", "ontem" ou "outubro", e o serviço resolve para o id, o centavo e
 * a data no fuso de `config`. Nada disso depende de o modelo acertar conta, id ou que dia é hoje
 * (ADR-0008). O que volta ao modelo vem pronto para ser dito: o valor já formatado, a categoria com
 * a mãe, sem id de conta nem dado que a pergunta não pediu.
 */

/** O valor como a tela mostra ("R$ 1.234,56", "US$ 12,00"), para o modelo repetir sem fazer conta. */
export function emReais(centavos: number, moeda: string = MOEDA_PADRAO): string {
  return formatarCentavos(centavos, { moeda });
}

/** O valor que o modelo manda: em reais, sem sinal, até os centavos. */
export const ValorEmReais = z
  .number()
  .min(0.01)
  .max(1_000_000_000)
  .describe("O valor em reais, sem sinal: 30 ou 45.9");

/** Reais em centavos, sem o erro do ponto flutuante (45.9 * 100 = 4589.999...). */
export function centavosDe(valor: number): number {
  return Math.round(valor * 100);
}

/** O dia como o modelo manda: `hoje`, `ontem` ou a data. Gasto se lança no passado, não amanhã. */
export const DiaDaTula = z
  .union([z.enum(["hoje", "ontem"]), Dia])
  .describe("hoje, ontem ou a data no formato AAAA-MM-DD, no fuso do usuário");
export type DiaDaTula = z.infer<typeof DiaDaTula>;

export function resolverDia(tempo: TempoDoDia, dia: DiaDaTula | undefined): string {
  if (dia === undefined || dia === "hoje") return tempo.hoje();
  if (dia === "ontem") return somarDias(tempo.hoje(), -1);
  return dia;
}

/**
 * O mês como o modelo manda: `AAAA-MM`, ou só o número quando o usuário não disse o ano ("outubro"
 * é o outubro mais recente: deste ano, se já chegou, ou do ano passado). O modelo não sabe que dia é
 * hoje; o serviço sabe.
 */
export const MesDaTula = z
  .union([Mes, z.number().int().min(1).max(12)])
  .describe("O mês: AAAA-MM, ou só o número (10 é o outubro mais recente); sem o campo, o mês de hoje");
export type MesDaTula = z.infer<typeof MesDaTula>;

export function resolverMes(tempo: TempoDoDia, mes: MesDaTula | undefined): string {
  const hoje = tempo.hoje();
  if (mes === undefined) return hoje.slice(0, 7);
  if (typeof mes === "string") return mes;
  const ano = Number(hoje.slice(0, 4));
  const daqui = mes <= Number(hoje.slice(5, 7)) ? ano : ano - 1;
  return `${daqui}-${String(mes).padStart(2, "0")}`;
}

export const NomeDeCategoria = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe('O nome da categoria ("Mercado") ou com a mãe ("Casa › Mercado")');
export const NomeDeConta = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .describe('O nome da conta ou do cartão ("Nubank")');

/** O mesmo nome, sem acento nem caixa: dívida e plano pelo nome que o modelo mandou. */
export function mesmoNome(a: string, b: string): boolean {
  return normalizarTexto(a) === normalizarTexto(b);
}

/** "Casa › Mercado": a categoria como a tela mostra, com a mãe. */
export function nomesDasCategorias(categorias: readonly Categoria[]): Map<string, string> {
  const porId = new Map(categorias.map((c) => [c.id, c]));
  return new Map(
    categorias.map((c) => {
      const mae = c.categoriaPaiId === null ? null : porId.get(c.categoriaPaiId);
      return [c.id, mae ? `${mae.nome} › ${c.nome}` : c.nome];
    }),
  );
}

/** O nome da categoria, "sem categoria" quando não há. */
export function nomeDaCategoria(nomes: ReadonlyMap<string, string>, id: string | null): string {
  return id === null ? "sem categoria" : (nomes.get(id) ?? "sem categoria");
}

const comparavel = (texto: string) => normalizarTexto(texto.replace(/\s*[›>/]\s*/g, " › "));

/** Quantos nomes a mensagem de "não achei" lista, para o modelo tentar de novo sem despejar tudo. */
const NOMES_NA_MENSAGEM = 40;

function lista(nomes: readonly string[]): string {
  const mostrados = nomes.slice(0, NOMES_NA_MENSAGEM).join(", ");
  return nomes.length > NOMES_NA_MENSAGEM ? `${mostrados} e outras` : mostrados;
}

/**
 * A categoria pelo nome que o modelo mandou: o id, o caminho ("Casa › Mercado") ou só o nome, sem
 * acento nem caixa. Duas com o mesmo nome em mães diferentes pedem o caminho; nenhuma, a lista das
 * que existem, para o modelo escolher (ou buscar pelo texto).
 */
export function resolverCategoria(
  categorias: readonly Categoria[],
  pedido: string,
  filtro: (c: Categoria) => boolean = () => true,
): Categoria {
  const candidatas = categorias.filter(filtro);
  const porId = candidatas.find((c) => c.id === pedido);
  if (porId) return porId;
  const nomes = nomesDasCategorias(categorias);
  const chave = comparavel(pedido);
  const peloCaminho = candidatas.filter((c) => comparavel(nomes.get(c.id) ?? c.nome) === chave);
  if (peloCaminho.length === 1) return peloCaminho[0]!;
  const peloNome = candidatas.filter((c) => comparavel(c.nome) === chave);
  if (peloNome.length === 1) return peloNome[0]!;
  if (peloNome.length > 1) {
    throw new Error(
      `há mais de uma categoria "${pedido}": ${lista(peloNome.map((c) => nomes.get(c.id) ?? c.nome))}; diga qual`,
    );
  }
  throw new Error(
    `categoria não encontrada: "${pedido}". As categorias: ${lista(candidatas.map((c) => nomes.get(c.id) ?? c.nome))}`,
  );
}

/** "Cartão Inter" também atende por "Inter", como na captura rápida. */
const semGenerico = (nome: string) => nome.replace(/^(CONTA|CARTAO)\s+/, "");

/**
 * A conta pelo nome que o modelo mandou: o id, o nome sem acento nem caixa, o nome sem "Conta" ou
 * "Cartão" na frente e, por último, a única cujo nome contém o pedido. Ambígua ou nenhuma, o erro
 * lista os nomes para o modelo perguntar ao usuário.
 */
export function resolverConta(contas: readonly Conta[], pedido: string): Conta {
  const porId = contas.find((c) => c.id === pedido);
  if (porId) return porId;
  const chave = normalizarTexto(pedido);
  const passos: ((c: Conta) => boolean)[] = [
    (c) => normalizarTexto(c.nome) === chave,
    (c) => semGenerico(normalizarTexto(c.nome)) === semGenerico(chave),
    (c) => normalizarTexto(c.nome).includes(semGenerico(chave)),
  ];
  for (const passo of passos) {
    const achadas = contas.filter(passo);
    if (achadas.length === 1) return achadas[0]!;
    if (achadas.length > 1) {
      throw new Error(`há mais de uma conta "${pedido}": ${lista(achadas.map((c) => c.nome))}; diga qual`);
    }
  }
  throw new Error(`conta não encontrada: "${pedido}". As contas: ${lista(contas.map((c) => c.nome))}`);
}
