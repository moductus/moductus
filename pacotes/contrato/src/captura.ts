import { z } from "zod";
import { Dia, Id, Instante, Recorrencia } from "./comum.ts";
import { HoraDoDia } from "./config.ts";
import { Mes } from "./financas.ts";
import { MinutosAntes } from "./tarefas.ts";

/**
 * Captura rápida (PRODUCT.md §3; ADR-0034): uma frase solta vira tarefa, lembrete, evento, nota ou
 * gasto. O entendedor de frases do serviço devolve a prévia ("entendeu como") antes de lançar; nada
 * é criado sem ela. Memória é reconhecida, mas só chega com a Memória (fase 5): a prévia diz isso e
 * oferece nota ou tarefa.
 */

export const TipoCaptura = z.enum(["tarefa", "lembrete", "evento", "nota", "gasto", "memoria"]);
export type TipoCaptura = z.infer<typeof TipoCaptura>;

/** O que dá para lançar nesta versão. */
export const TipoLancavel = TipoCaptura.extract(["tarefa", "lembrete", "evento", "nota", "gasto"]);
export type TipoLancavel = z.infer<typeof TipoLancavel>;

/**
 * Os campos que a frase deu, editáveis com Tab antes de lançar. O que a frase não disse vem vazio.
 * No gasto, `valorCentavos` é a quantia sem sinal (o lançamento sai negativo), `titulo` é a
 * descrição, `dia` a data, `contaId` a conta ("no débito", "no Nubank") e `categoriaId` a categoria
 * que a regra deu; vazia é "sem categoria".
 */
export const CamposCaptura = z.object({
  titulo: z.string().trim().min(1).max(500),
  dia: Dia.nullable(),
  hora: HoraDoDia.nullable(),
  duracaoMin: z.number().int().positive().max(1440).nullable(),
  recorrencia: Recorrencia.nullable(),
  lembreteMinutosAntes: MinutosAntes.nullable(),
  listaId: Id.nullable(),
  valorCentavos: z.number().int().nullable(),
  contaId: Id.nullable(),
  categoriaId: Id.nullable(),
});
export type CamposCaptura = z.infer<typeof CamposCaptura>;

/** Um campo da prévia. */
export const CampoCaptura = CamposCaptura.keyof();
export type CampoCaptura = z.infer<typeof CampoCaptura>;

/** O pedaço da frase que deu um campo, em posições de caractere ("amanhã 15h" → dia e hora). */
export const TrechoReconhecido = z
  .object({ campo: CampoCaptura, inicio: z.number().int().nonnegative(), fim: z.number().int().positive() })
  .refine((t) => t.fim > t.inicio, { path: ["fim"], message: "o trecho termina depois de começar" });
export type TrechoReconhecido = z.infer<typeof TrechoReconhecido>;

/**
 * `comModelo` deixa a captura perguntar ao modelo da Alba quando o código não reconhece nada além do
 * título. Sem ele, a prévia é só a do código: a janela pede o modelo depois de uma pausa longa na
 * digitação ou por um atalho, para cada tecla não virar uma execução.
 */
export const PedidoEntender = z.object({
  texto: z.string().trim().min(1).max(1000),
  comModelo: z.boolean().optional(),
});
export type PedidoEntender = z.infer<typeof PedidoEntender>;

const Quantia = z.number().int().nonnegative();

/**
 * A linha do orçamento antes do Enter ("Outubro fica em R$ 1.285 de R$ 1.980 · Mercado chega a 93%
 * do orçamento"): o mês do gasto com ele somado, contra a soma dos limites, e a categoria com
 * limite que ele toca (a dele ou a mãe), em percentual. Mês sem orçamento não tem linha.
 */
export const OrcamentoDoGasto = z.object({
  mes: Mes,
  gastoCentavos: Quantia,
  limiteCentavos: Quantia,
  categoria: z
    .object({ categoriaId: Id, nome: z.string().min(1), percentual: z.number().int().nonnegative() })
    .nullable(),
});
export type OrcamentoDoGasto = z.infer<typeof OrcamentoDoGasto>;

/**
 * O que a prévia do gasto mostra além dos campos: o nome da conta e da categoria que ela entendeu
 * (vazio quando não entendeu) e a linha do orçamento.
 */
export const DetalheGasto = z.object({
  conta: z.string().min(1).nullable(),
  categoria: z.string().min(1).nullable(),
  orcamento: OrcamentoDoGasto.nullable(),
});
export type DetalheGasto = z.infer<typeof DetalheGasto>;

/**
 * A prévia. `alternativas` são os outros tipos do "Na verdade é", na ordem das teclas 1, 2 e 3.
 * `aviso` é o que a captura diz quando o tipo ainda não chegou (memória) ou falta algo que a frase
 * não deu (a conta do gasto). `entendidoPor` diz se foi o entendedor de frases ou o modelo da Alba,
 * que só entra quando o código não reconhece nada além do título. `gasto` vem só no gasto.
 */
export const PreviaCaptura = z.object({
  texto: z.string(),
  tipo: TipoCaptura,
  campos: CamposCaptura,
  trechos: z.array(TrechoReconhecido),
  alternativas: z.array(TipoLancavel),
  aviso: z.string().min(1).nullable(),
  entendidoPor: z.enum(["codigo", "modelo"]),
  gasto: DetalheGasto.nullable(),
});
export type PreviaCaptura = z.infer<typeof PreviaCaptura>;

/** A linha do orçamento de novo, depois que a pessoa trocou o valor, a categoria, a conta ou a data. */
export const PedidoOrcamentoGasto = z.object({
  contaId: Id,
  categoriaId: Id.nullable(),
  valorCentavos: z.number().int().positive(),
  dia: Dia,
});
export type PedidoOrcamentoGasto = z.infer<typeof PedidoOrcamentoGasto>;

/** Lançar o que a prévia mostrou, com os campos como ficaram depois do Tab. */
export const PedidoLancar = z.object({
  texto: z.string().trim().min(1).max(1000),
  tipo: TipoLancavel,
  campos: CamposCaptura,
});
export type PedidoLancar = z.infer<typeof PedidoLancar>;

/** O que foi criado e até quando dá para desfazer (10 s depois de lançar). */
export const LancamentoCaptura = z.object({
  id: Id,
  tipo: TipoLancavel,
  itemId: Id,
  desfazerAte: Instante,
});
export type LancamentoCaptura = z.infer<typeof LancamentoCaptura>;

/** Desfazer passado o prazo volta erro dizendo por quê. */
export const PedidoDesfazerCaptura = z.object({ id: Id });
export type PedidoDesfazerCaptura = z.infer<typeof PedidoDesfazerCaptura>;
