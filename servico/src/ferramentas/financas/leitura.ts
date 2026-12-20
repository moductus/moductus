import { Dia, type Categoria, type Conta, type Lancamento } from "@moductus/contrato";
import { z } from "zod";
import type { TempoDoDia } from "../../areas/dia/tempo.ts";
import type { ServicoCategorias } from "../../areas/financas/categorias.ts";
import type { ServicoContas } from "../../areas/financas/contas.ts";
import type { ServicoDividas } from "../../areas/financas/dividas.ts";
import { periodoDoMes, type ServicoLancamentos } from "../../areas/financas/lancamentos.ts";
import type { ServicoOrcamento } from "../../areas/financas/orcamento.ts";
import type { ServicoPlanos } from "../../areas/financas/planos.ts";
import { faturaDaVez, type ServicoRelatorios } from "../../areas/financas/relatorios.ts";
import { ferramenta, type Ferramenta } from "../ferramenta.ts";
import {
  centavosDe,
  emReais,
  MesDaTula,
  nomeDaCategoria,
  nomesDasCategorias,
  resolverCategoria,
  resolverConta,
  resolverMes,
} from "./comum.ts";

/**
 * As ferramentas de leitura da Tula (AGENTS.md §2 e §4, F4-23), sobre as mesmas funções que as
 * telas das Finanças usam: o número que a Tula diz é o do relatório. Todas são `leitura` e devolvem
 * só o que a pergunta pede, com nomes no lugar de ids e o valor já formatado; nenhuma devolve o
 * identificador da conta no banco nem o que ninguém perguntou (PRODUCT.md §9). Só a Tula as tem: o
 * escopo é `financas.*`, `dividas.*` e `planos.*`, que nenhum outro agente de fábrica lista.
 */

/** As áreas que a Tula lê. */
export interface LeituraDaTula {
  contas: Pick<ServicoContas, "contas" | "faturas">;
  categorias: Pick<ServicoCategorias, "categorias">;
  lancamentos: Pick<ServicoLancamentos, "lancamentos">;
  relatorios: Pick<ServicoRelatorios, "resumo" | "gastoCom" | "vencimentos">;
  orcamento: Pick<ServicoOrcamento, "orcamento" | "sugestaoRemanejar">;
  dividas: Pick<ServicoDividas, "listar" | "simular">;
  planos: Pick<ServicoPlanos, "listar">;
}

/** Quantos lançamentos a busca mostra quando o modelo pede a lista: os mais novos. */
export const LANCAMENTOS_NA_BUSCA = 20;

/** Quantas categorias o resumo mostra entre as de maior gasto. */
export const CATEGORIAS_NO_RESUMO = 5;

const NomeDeCategoria = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe('O nome da categoria ("Mercado") ou com a mãe ("Casa › Mercado")');
const NomeDeConta = z.string().trim().min(1).max(120).describe('O nome da conta ou do cartão ("Nubank")');

const percentual = (bp: number) => `${(bp / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;

export function ferramentasLeituraDaTula(areas: LeituraDaTula, tempo: TempoDoDia): Ferramenta[] {
  const categorias = () => areas.categorias.categorias();
  const nomes = () => nomesDasCategorias(categorias());

  /** Um lançamento como o modelo precisa para falar dele ou citá-lo numa ferramenta interna. */
  const lancamento = (
    l: Lancamento,
    contas: ReadonlyMap<string, string>,
    n: ReadonlyMap<string, string>,
  ) => ({
    id: l.id,
    data: l.data,
    descricao: l.descricao,
    valor: emReais(l.valorCentavos, l.moeda),
    categoria: nomeDaCategoria(n, l.categoriaId),
    conta: contas.get(l.contaId) ?? null,
    ...(l.parcelaTotal === null ? {} : { parcela: `${l.parcelaNumero}/${l.parcelaTotal}` }),
  });

  return [
    ferramenta({
      nome: "financas.resumo",
      descricao:
        "O resumo do mês: entradas, saídas e a sobra em real, a sobra prevista até o fim do mês, o saldo das contas, a fatura da vez de cada cartão, o total do orçamento e as categorias com mais gasto. Traz a data de hoje.",
      entrada: z.object({ mes: MesDaTula.optional() }),
      efeito: "leitura",
      executar: ({ mes }) => {
        const r = areas.relatorios.resumo({ mes: resolverMes(tempo, mes) });
        const n = nomes();
        const contas = new Map(areas.contas.contas({ todas: true }).map((c) => [c.id, c.nome]));
        return {
          hoje: tempo.hoje(),
          mes: r.mes,
          entradas: emReais(r.totais.entradasCentavos),
          saidas: emReais(r.totais.saidasCentavos),
          sobra: emReais(r.totais.sobraCentavos),
          sobraPrevista: emReais(r.sobraPrevista.sobraCentavos),
          saldoDasContas: emReais(r.saldoCentavos),
          faturas: r.faturas.map((f) => ({
            cartao: contas.get(f.contaId) ?? null,
            total: emReais(f.quantiaCentavos, f.moeda),
            venceEm: f.fatura.venceEm,
            estado: f.fatura.estado,
          })),
          orcamento:
            r.orcamento === null
              ? null
              : {
                  limite: emReais(r.orcamento.limiteCentavos),
                  gasto: emReais(r.orcamento.gastoCentavos),
                  percentual: r.orcamento.percentual,
                  situacao: r.orcamento.situacao,
                },
          maioresGastos: r.porCategoria
            .filter((g) => g.categoriaId === null || !categoriaTemMae(categorias(), g.categoriaId))
            .slice(0, CATEGORIAS_NO_RESUMO)
            .map((g) => ({ categoria: nomeDaCategoria(n, g.categoriaId), gasto: emReais(g.gastoCentavos) })),
          outrasMoedas: r.outrasMoedas.map((t) => ({
            moeda: t.moeda,
            entradas: emReais(t.entradasCentavos, t.moeda),
            saidas: emReais(t.saidasCentavos, t.moeda),
          })),
        };
      },
    }),
    ferramenta({
      nome: "financas.buscar",
      descricao:
        'Quanto o usuário gastou num período ("quanto gastei com mercado em outubro?"): pela categoria (com as subcategorias), por um texto da descrição (iFood, Uber) ou tudo, só as saídas em real, sem transferências. Com lancamentos: true, traz também os lançamentos do período (os 20 mais novos), com o id que financas.categorizar usa.',
      entrada: z.object({
        categoria: NomeDeCategoria.optional(),
        texto: z.string().trim().min(1).max(200).optional().describe("Um texto da descrição: iFood, Uber"),
        conta: NomeDeConta.optional().describe("Só nesta conta ou cartão"),
        mes: MesDaTula.optional(),
        inicio: Dia.optional().describe("O começo do período, AAAA-MM-DD; com fim, no lugar do mês"),
        fim: Dia.optional().describe("O fim do período, AAAA-MM-DD"),
        lancamentos: z.boolean().optional().describe("true para ver os lançamentos do período"),
      }),
      efeito: "leitura",
      executar: (pedido) => {
        const periodo =
          pedido.inicio !== undefined || pedido.fim !== undefined
            ? periodoLivre(pedido.inicio, pedido.fim, tempo)
            : periodoDoMes(resolverMes(tempo, pedido.mes));
        const todas = categorias();
        const categoria = pedido.categoria === undefined ? null : resolverCategoria(todas, pedido.categoria);
        const contasTodas = areas.contas.contas({ todas: true });
        const conta = pedido.conta === undefined ? null : resolverConta(contasTodas, pedido.conta);
        const gasto = areas.relatorios.gastoCom({
          ...periodo,
          ...(categoria ? { categoriaId: categoria.id } : {}),
          ...(pedido.texto === undefined ? {} : { texto: pedido.texto }),
          ...(conta ? { contaId: conta.id } : {}),
        });
        const n = nomesDasCategorias(todas);
        return {
          hoje: tempo.hoje(),
          inicio: gasto.inicio,
          fim: gasto.fim,
          categoria: categoria ? nomeDaCategoria(n, categoria.id) : null,
          texto: gasto.texto,
          conta: conta?.nome ?? null,
          gasto: emReais(gasto.gastoCentavos),
          lancamentosNoGasto: gasto.lancamentos,
          ...(gasto.porMes.length > 1
            ? { porMes: gasto.porMes.map((m) => ({ mes: m.mes, gasto: emReais(m.gastoCentavos) })) }
            : {}),
          ...(pedido.lancamentos === true
            ? {
                lancamentos: areas.lancamentos
                  .lancamentos({
                    ...periodo,
                    ...(categoria ? { categoriaId: categoria.id } : {}),
                    ...(pedido.texto === undefined ? {} : { texto: pedido.texto }),
                    ...(conta ? { contaId: conta.id } : {}),
                    limite: LANCAMENTOS_NA_BUSCA,
                  })
                  .itens.map((l) => lancamento(l, new Map(contasTodas.map((c) => [c.id, c.nome])), n)),
              }
            : {}),
        };
      },
    }),
    ferramenta({
      nome: "financas.orcamento",
      descricao:
        "O orçamento do mês por categoria: limite, gasto, quanto sobra e a situação (ok, alerta, estourado), a semana de hoje contra o previsto e, quando alguma passou do limite e outra sobra, a sugestão de remanejar.",
      entrada: z.object({ mes: MesDaTula.optional() }),
      efeito: "leitura",
      executar: ({ mes }) => {
        const doMes = resolverMes(tempo, mes);
        const o = areas.orcamento.orcamento({ mes: doMes });
        const n = nomes();
        const sugestao = areas.orcamento.sugestaoRemanejar({ mes: doMes });
        return {
          mes: o.mes,
          limite: emReais(o.limiteCentavos),
          gasto: emReais(o.gastoCentavos),
          semana:
            o.semana === null
              ? null
              : {
                  previsto: emReais(o.semana.previstoCentavos),
                  gasto: emReais(o.semana.gastoCentavos),
                  diasRestantes: o.semana.diasRestantes,
                },
          categorias: o.linhas.map((l) => ({
            categoria: nomeDaCategoria(n, l.categoriaId),
            limite: emReais(l.limiteCentavos),
            gasto: emReais(l.gastoCentavos),
            sobra: emReais(l.sobraCentavos),
            percentual: l.percentual,
            situacao: l.situacao,
          })),
          sugestaoRemanejar:
            sugestao === null
              ? null
              : {
                  de: nomeDaCategoria(n, sugestao.pedido.deCategoriaId),
                  para: nomeDaCategoria(n, sugestao.pedido.paraCategoriaId),
                  valor: emReais(sugestao.pedido.valorCentavos),
                },
        };
      },
    }),
    ferramenta({
      nome: "financas.vencimentos",
      descricao:
        "O que vence de hoje até alguns dias adiante (3 sem o número): faturas de cartão, parcelas de dívida e contas recorrentes, do mais próximo ao mais distante, com o total em real.",
      entrada: z.object({
        dias: z.number().int().min(1).max(60).optional().describe("Quantos dias adiante; sem o campo, 3"),
      }),
      efeito: "leitura",
      executar: ({ dias }) => {
        const v = areas.relatorios.vencimentos(dias === undefined ? {} : { dias });
        return {
          hoje: tempo.hoje(),
          total: emReais(v.totalCentavos),
          itens: v.itens.map((i) => ({
            tipo: i.tipo,
            descricao: i.descricao,
            venceEm: i.venceEm,
            valor: emReais(i.valorCentavos, i.moeda),
          })),
        };
      },
    }),
    ferramenta({
      nome: "financas.contas",
      descricao:
        "As contas e cartões ativos pelo nome, com o tipo, a moeda e o saldo de hoje; no cartão, o limite e a fatura da vez. Use o nome nas outras ferramentas.",
      entrada: z.object({}),
      efeito: "leitura",
      executar: () => areas.contas.contas().map((c) => conta(c, areas.contas)),
    }),
    ferramenta({
      nome: "dividas.listar",
      descricao:
        "As dívidas em aberto (com quitadas: true, também as quitadas): saldo, juros ao mês, parcela, parcelas que faltam, próximo vencimento e quanto ainda vai de juros.",
      entrada: z.object({ quitadas: z.boolean().optional().describe("true inclui as quitadas") }),
      efeito: "leitura",
      executar: ({ quitadas }) =>
        areas.dividas.listar(quitadas === true ? { todas: true } : {}).map((d) => ({
          nome: d.nome,
          credor: d.credor,
          tipo: d.tipo,
          saldo: emReais(d.saldoCentavos),
          saldoEm: d.saldoEm,
          jurosAoMes: percentual(d.jurosMensalBp),
          parcela: d.parcelaCentavos === null ? null : emReais(d.parcelaCentavos),
          parcelasRestantes: d.parcelasRestantes,
          proximaParcelaEm: d.proximaParcelaEm,
          jurosQueAindaVao: d.custoTotalCentavos === null ? null : emReais(d.custoTotalCentavos),
          quitadaEm: d.quitadaEm,
        })),
    }),
    ferramenta({
      nome: "dividas.simular",
      descricao:
        "Simula quitar as dívidas em aberto com um valor extra por mês, sem gravar nada: só as parcelas, maior juro primeiro e menor saldo primeiro, com a estratégia que paga menos juros. Diz em quantos meses acaba e quando cada uma sai.",
      entrada: z.object({
        extraMensal: z
          .number()
          .min(0)
          .max(1_000_000_000)
          .describe("O extra por mês, em reais; 0 só as parcelas"),
        dividas: z
          .array(z.string().trim().min(1).max(120))
          .min(1)
          .max(50)
          .optional()
          .describe("Só estas dívidas, pelo nome; sem o campo, todas as em aberto"),
      }),
      efeito: "leitura",
      executar: ({ extraMensal, dividas }) => {
        const abertas = areas.dividas.listar();
        const porNome = (nome: string) => {
          const achada = abertas.find((d) => d.id === nome || mesmoNome(d.nome, nome));
          if (!achada) {
            throw new Error(
              `dívida não encontrada: "${nome}". As em aberto: ${abertas.map((d) => d.nome).join(", ")}`,
            );
          }
          return achada.id;
        };
        const s = areas.dividas.simular({
          extraMensalCentavos: centavosDe(extraMensal),
          ...(dividas === undefined ? {} : { ids: dividas.map(porNome) }),
        });
        const nome = new Map(abertas.map((d) => [d.id, d.nome]));
        const resultado = (r: (typeof s)["semExtra"]) => ({
          meses: r.meses,
          terminaEm: r.terminaEm,
          juros: emReais(r.jurosPagosCentavos),
          quitacoes: r.quitacoes.map((q) => ({ divida: nome.get(q.id) ?? null, mes: q.mes })),
        });
        return {
          extraMensal: emReais(s.extraMensalCentavos),
          soParcelas: resultado(s.semExtra),
          maiorJuroPrimeiro: resultado(s.maiorJuro),
          menorSaldoPrimeiro: resultado(s.menorSaldo),
          recomendada: s.recomendacao.estrategia === "maiorJuro" ? "maiorJuroPrimeiro" : "menorSaldoPrimeiro",
          economiaDaRecomendada: emReais(s.recomendacao.economiaCentavos),
        };
      },
    }),
    ferramenta({
      nome: "planos.listar",
      descricao:
        "Os planos de economia: o alvo, o guardado, quanto falta, o prazo, quanto guardar por mês para chegar no prazo e o estado.",
      entrada: z.object({}),
      efeito: "leitura",
      executar: () =>
        areas.planos.listar().map((p) => ({
          nome: p.nome,
          alvo: emReais(p.valorAlvoCentavos),
          guardado: emReais(p.guardadoCentavos),
          falta: emReais(p.faltaCentavos),
          prazo: p.prazo,
          porMes: p.aporteMensalSugeridoCentavos === null ? null : emReais(p.aporteMensalSugeridoCentavos),
          prazoPassou: p.prazoPassou,
          estado: p.estado,
        })),
    }),
  ];
}

/** O mesmo nome, sem acento nem caixa. */
export function mesmoNome(a: string, b: string): boolean {
  const chave = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR").trim();
  return chave(a) === chave(b);
}

/** A subcategoria já soma na mãe: no "maiores gastos", só as de cima, para não contar duas vezes. */
function categoriaTemMae(categorias: readonly Categoria[], id: string): boolean {
  return categorias.find((c) => c.id === id)?.categoriaPaiId != null;
}

/** Só o começo vai até hoje; só o fim começa no primeiro dia do mês dele. */
function periodoLivre(
  inicio: string | undefined,
  fim: string | undefined,
  tempo: TempoDoDia,
): { inicio: string; fim: string } {
  const ate = fim ?? tempo.hoje();
  const de = inicio ?? `${ate.slice(0, 7)}-01`;
  if (de > ate) throw new Error("o período termina depois de começar");
  return { inicio: de, fim: ate };
}

/** A conta como a Tula fala dela: sem o id, o banco nem a conta de pagamento. */
function conta(c: Conta, contas: Pick<ServicoContas, "faturas">) {
  const base = { nome: c.nome, tipo: c.tipo, moeda: c.moeda, saldo: emReais(c.saldoCentavos, c.moeda) };
  if (c.tipo !== "cartao") return base;
  const fatura = faturaDaVez(contas.faturas({ contaId: c.id }));
  return {
    ...base,
    limite: c.limiteCentavos === null ? null : emReais(c.limiteCentavos, c.moeda),
    fatura:
      fatura === null
        ? null
        : {
            total: emReais(Math.abs(fatura.totalCentavos), c.moeda),
            fechaEm: fatura.fechaEm,
            venceEm: fatura.venceEm,
            estado: fatura.estado,
          },
  };
}
