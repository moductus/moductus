import { Divida, Id, Orcamento, PARCELAS_MAXIMAS, TipoPadrao, type Categoria } from "@moductus/contrato";
import { z } from "zod";
import type { TempoDoDia } from "../../areas/dia/tempo.ts";
import type { ServicoCategorias } from "../../areas/financas/categorias.ts";
import type { ServicoContas } from "../../areas/financas/contas.ts";
import type { ServicoDividas } from "../../areas/financas/dividas.ts";
import type { ServicoLancamentos } from "../../areas/financas/lancamentos.ts";
import type { ServicoOrcamento } from "../../areas/financas/orcamento.ts";
import type { ServicoPlanos } from "../../areas/financas/planos.ts";
import { carimboDe, ferramenta, type Ferramenta } from "../ferramenta.ts";
import {
  centavosDe,
  DiaDaTula,
  emReais,
  MesDaTula,
  mesmoNome,
  NomeDeCategoria,
  NomeDeConta,
  nomeDaCategoria,
  nomesDasCategorias,
  resolverCategoria,
  resolverConta,
  resolverDia,
  resolverMes,
  ValorEmReais,
} from "./comum.ts";

/**
 * As ferramentas internas da Tula (AGENTS.md §2 e §4, F4-24): lançar, categorizar, criar regra,
 * remanejar o orçamento, registrar o pagamento de uma dívida e guardar num plano, pelas mesmas
 * funções das telas. Todas são `interno`: rodam direto, aparecem no histórico da Tula e se desfazem
 * por 24 horas, numa transação, só enquanto o que ela fez continua como ela deixou (ADR-0029). O
 * que cada uma devolve leva a `volta`, que é o que a inversa lê: o histórico a guarda e ela vale
 * depois de reiniciar.
 *
 * Nenhuma paga, transfere ou fala com banco: registrar um pagamento é anotar o que o usuário já fez.
 * Transferir entre contas e pagar fatura ficam com a tela.
 */

/** As áreas que as ferramentas internas usam. */
export interface InternasDaTula {
  contas: Pick<ServicoContas, "contas">;
  categorias: Pick<ServicoCategorias, "categorias" | "regras" | "criarRegra" | "desfazerRegra">;
  lancamentos: Pick<
    ServicoLancamentos,
    "lancar" | "obterLancamento" | "definirLancamento" | "desfazerLancar" | "desfazerCategoria"
  >;
  orcamento: Pick<ServicoOrcamento, "remanejarComVolta" | "desfazerRemanejamento">;
  dividas: Pick<ServicoDividas, "listar" | "registrarPagamento" | "desfazerPagamento">;
  planos: Pick<ServicoPlanos, "listar" | "movimentarComVolta" | "desfazerMovimento">;
}

const Versao = z.object({ id: z.string(), versao: z.string() });

const TEXTO_DO_TIPO: Record<TipoPadrao, string> = {
  contem: "contém",
  comeca_com: "começa com",
  regex: "segue a expressão",
};

/** Categoria onde um lançamento pode ir: viva, não arquivada e fora da de transferência. */
const deLancamento = (c: Categoria) => !c.arquivada && c.tipo !== "transferencia";

/**
 * O mês do remanejamento: só o número é o deste ano, porque remanejar olha para frente; o que já
 * passou só com o ano dito (AAAA-MM), para não mexer no orçamento de um mês fechado por engano.
 */
function mesDoRemanejar(tempo: TempoDoDia, mes: MesDaTula | undefined): string {
  if (typeof mes !== "number") return resolverMes(tempo, mes);
  const [ano, atual] = tempo.hoje().split("-").map(Number) as [number, number];
  if (mes < atual) {
    throw new Error(`o mês ${mes} deste ano já passou: para remanejar um mês fechado, diga o ano (AAAA-MM)`);
  }
  return `${ano}-${String(mes).padStart(2, "0")}`;
}

export function ferramentasInternasDaTula(areas: InternasDaTula, tempo: TempoDoDia): Ferramenta[] {
  const categorias = () => areas.categorias.categorias();

  return [
    ferramenta({
      nome: "financas.lancar",
      descricao:
        "Lança um gasto ou uma receita que o usuário já fez, numa conta ou cartão pelo nome; no cartão, cai na fatura. Sem categoria, a regra ou o lançamento igual anterior decide. Com parcelas, o valor é o total da compra. Não paga nada. O usuário pode desfazer pelo histórico.",
      entrada: z.object({
        valor: ValorEmReais.describe(
          "O valor, sempre positivo, na moeda da conta (financas.contas diz a moeda de cada uma)",
        ),
        descricao: z.string().trim().min(1).max(500).describe("O que foi, curto: Padaria, Uber, Salário"),
        conta: NomeDeConta,
        tipo: z.enum(["gasto", "receita"]).optional().describe("gasto (o padrão) ou receita"),
        categoria: NomeDeCategoria.optional(),
        data: DiaDaTula.optional().describe("hoje (o padrão), ontem ou AAAA-MM-DD"),
        parcelas: z
          .number()
          .int()
          .min(2)
          .max(PARCELAS_MAXIMAS)
          .optional()
          .describe("Compra parcelada: em quantas vezes"),
        notas: z.string().max(10_000).optional().describe("Detalhes, em texto livre"),
      }),
      efeito: "interno",
      executar: (e, ctx) => {
        const conta = resolverConta(areas.contas.contas(), e.conta);
        const tipo = e.tipo ?? "gasto";
        const todas = categorias();
        const categoria =
          e.categoria === undefined
            ? undefined
            : resolverCategoria(todas, e.categoria, (c) => !c.arquivada && c.tipo === tipo);
        const centavos = centavosDe(e.valor);
        const lancados = areas.lancamentos.lancar(
          {
            contaId: conta.id,
            data: resolverDia(tempo, e.data),
            descricao: e.descricao,
            valorCentavos: tipo === "gasto" ? -centavos : centavos,
            ...(categoria === undefined ? {} : { categoriaId: categoria.id }),
            ...(e.parcelas === undefined ? {} : { parcelas: e.parcelas }),
            ...(e.notas === undefined ? {} : { notas: e.notas }),
          },
          carimboDe(ctx),
        );
        const primeiro = lancados[0]!;
        const nomes = nomesDasCategorias(todas);
        return {
          conta: conta.nome,
          data: primeiro.data,
          descricao: primeiro.descricao,
          valor: emReais(tipo === "gasto" ? -centavos : centavos, conta.moeda),
          categoria: nomeDaCategoria(nomes, primeiro.categoriaId),
          ...(lancados.length > 1
            ? { parcelas: lancados.map((l) => ({ data: l.data, valor: emReais(l.valorCentavos, l.moeda) })) }
            : {}),
          volta: lancados.map((l) => ({ id: l.id, versao: l.atualizadoEm })),
        };
      },
      desfazer: (resultado, ctx) => {
        const { volta } = z.object({ volta: z.array(Versao).min(1) }).parse(resultado);
        areas.lancamentos.desfazerLancar(volta, ctx.carimbo);
      },
    }),
    ferramenta({
      nome: "financas.categorizar",
      descricao:
        'Muda a categoria de um lançamento ("isso é lazer"), pelo id que financas.buscar devolve com lancamentos: true; numa compra parcelada, as outras parcelas com a mesma categoria vão junto. Se o lançamento veio de extrato, volta a regra sugerida, que financas.criar_regra cria se o usuário quiser.',
      entrada: z.object({
        lancamento: Id.describe("O id do lançamento, como financas.buscar devolve"),
        categoria: NomeDeCategoria,
      }),
      efeito: "interno",
      executar: (e, ctx) => {
        const antes = areas.lancamentos.obterLancamento({ id: e.lancamento }).lancamento;
        const todas = categorias();
        const nova = resolverCategoria(todas, e.categoria, deLancamento);
        const editado = areas.lancamentos.definirLancamento(
          { id: antes.id, categoriaId: nova.id },
          carimboDe(ctx),
        );
        const nomes = nomesDasCategorias(todas);
        const proposta = editado.propostaRegra;
        return {
          descricao: antes.descricao,
          data: antes.data,
          valor: emReais(antes.valorCentavos, antes.moeda),
          categoria: nomeDaCategoria(nomes, nova.id),
          antes: nomeDaCategoria(nomes, antes.categoriaId),
          lancamentosMudados: editado.lancamentos.length,
          ...(proposta === null
            ? {}
            : {
                regraSugerida: {
                  padrao: proposta.padrao,
                  tipo: proposta.tipoPadrao,
                  categoria: nomeDaCategoria(nomes, proposta.categoriaId),
                },
              }),
          volta: editado.lancamentos.map((l) => ({
            id: l.id,
            versao: l.atualizadoEm,
            categoriaId: antes.categoriaId,
          })),
        };
      },
      desfazer: (resultado, ctx) => {
        const { volta } = z
          .object({ volta: z.array(Versao.extend({ categoriaId: z.string().nullable() })).min(1) })
          .parse(resultado);
        areas.lancamentos.desfazerCategoria(volta, ctx.carimbo);
      },
    }),
    ferramenta({
      nome: "financas.criar_regra",
      descricao:
        'Ensina uma regra de categoria ("daqui em diante, IFOOD é Restaurantes"): todo lançamento novo cuja descrição tiver o padrão cai na categoria. A regra do usuário com o mesmo padrão vence e não muda.',
      entrada: z.object({
        padrao: z
          .string()
          .trim()
          .min(2)
          .max(200)
          .describe("O texto da descrição que identifica o lançamento: IFOOD, UBER TRIP"),
        categoria: NomeDeCategoria,
        tipo: TipoPadrao.optional().describe("contem (o padrão), comeca_com ou regex"),
      }),
      efeito: "interno",
      executar: (e, ctx) => {
        const todas = categorias();
        const categoria = resolverCategoria(todas, e.categoria, deLancamento);
        const antes = new Map(areas.categorias.regras().map((r) => [r.id, r]));
        const regra = areas.categorias.criarRegra(
          { padrao: e.padrao, tipoPadrao: e.tipo ?? "contem", categoriaId: categoria.id },
          carimboDe(ctx),
        );
        const anterior = antes.get(regra.id) ?? null;
        // A mesma regra, já com essa categoria, volta como estava: não há o que desfazer.
        const mudou = anterior === null || anterior.atualizadoEm !== regra.atualizadoEm;
        return {
          regra: `descrição ${TEXTO_DO_TIPO[regra.tipoPadrao]} ${regra.padrao} → ${nomeDaCategoria(nomesDasCategorias(todas), regra.categoriaId)}`,
          criada: anterior === null,
          volta: mudou
            ? { id: regra.id, versao: regra.atualizadoEm, categoriaAntes: anterior?.categoriaId ?? null }
            : null,
        };
      },
      desfazer: (resultado, ctx) => {
        const { volta } = z
          .object({
            volta: z
              .object({ id: z.string(), versao: z.string(), categoriaAntes: z.string().nullable() })
              .nullable(),
          })
          .parse(resultado);
        if (volta !== null) areas.categorias.desfazerRegra(volta, ctx.carimbo);
      },
    }),
    ferramenta({
      nome: "financas.remanejar",
      descricao:
        "Move parte do limite do orçamento de uma categoria para outra, só naquele mês (a que passou do limite recebe de onde sobra). O total do mês fica igual. O usuário pode desfazer pelo histórico.",
      entrada: z.object({
        de: NomeDeCategoria.describe("A categoria de onde sai o valor"),
        para: NomeDeCategoria.describe("A categoria que recebe"),
        valor: ValorEmReais,
        mes: MesDaTula.optional().describe(
          "O mês: AAAA-MM, ou só o número (o deste ano; mês que já passou só com o ano); sem o campo, o de hoje",
        ),
      }),
      efeito: "interno",
      executar: (e, ctx) => {
        const mes = mesDoRemanejar(tempo, e.mes);
        const todas = categorias();
        const deGasto = (c: Categoria) => !c.arquivada && c.tipo === "gasto";
        const de = resolverCategoria(todas, e.de, deGasto);
        const para = resolverCategoria(todas, e.para, deGasto);
        const { remanejamento, volta } = areas.orcamento.remanejarComVolta(
          {
            deCategoriaId: de.id,
            paraCategoriaId: para.id,
            mes,
            valorCentavos: centavosDe(e.valor),
          },
          carimboDe(ctx),
        );
        const nomes = nomesDasCategorias(todas);
        const limite = (id: string) => {
          const linha = remanejamento.orcamento.linhas.find((l) => l.categoriaId === id);
          return linha ? emReais(linha.limiteCentavos) : null;
        };
        return {
          mes: volta.mes,
          valor: emReais(centavosDe(e.valor)),
          de: { categoria: nomeDaCategoria(nomes, de.id), limite: limite(de.id) },
          para: { categoria: nomeDaCategoria(nomes, para.id), limite: limite(para.id) },
          volta,
        };
      },
      desfazer: (resultado) => {
        const { volta } = z
          .object({
            volta: z.object({
              id: z.string(),
              mes: z.string(),
              pontas: z.array(z.object({ antes: Orcamento.nullable(), depois: Orcamento })).min(1),
            }),
          })
          .parse(resultado);
        areas.orcamento.desfazerRemanejamento(volta);
      },
    }),
    ferramenta({
      nome: "dividas.registrar_pagamento",
      descricao:
        "Registra o pagamento de uma dívida que o usuário já fez: os juros do mês entram e o valor abate o saldo; o que zera o saldo quita. Com a conta, lança a saída nela; com o lançamento do extrato, liga o que já está lá. Não paga nada. O usuário pode desfazer pelo histórico.",
      entrada: z.object({
        divida: z.string().trim().min(1).max(120).describe("A dívida, pelo nome que dividas.listar devolve"),
        valor: ValorEmReais,
        data: DiaDaTula.optional().describe("hoje (o padrão), ontem ou AAAA-MM-DD"),
        conta: NomeDeConta.optional().describe("A conta de onde saiu: lança a saída nela"),
        lancamento: Id.optional().describe(
          "O id do lançamento do extrato que já é esse pagamento, como financas.buscar devolve",
        ),
      }),
      efeito: "interno",
      executar: (e, ctx) => {
        if (e.conta !== undefined && e.lancamento !== undefined) {
          throw new Error("o pagamento liga um lançamento ou lança outro, não os dois");
        }
        const abertas = areas.dividas.listar();
        const antes = abertas.find((d) => d.id === e.divida || mesmoNome(d.nome, e.divida));
        if (!antes) {
          throw new Error(
            `dívida não encontrada: "${e.divida}". As em aberto: ${abertas.map((d) => d.nome).join(", ")}`,
          );
        }
        const conta = e.conta === undefined ? null : resolverConta(areas.contas.contas(), e.conta);
        const centavos = centavosDe(e.valor);
        const pago = areas.dividas.registrarPagamento(
          {
            id: antes.id,
            valorCentavos: centavos,
            data: resolverDia(tempo, e.data),
            ...(conta === null ? {} : { contaId: conta.id }),
            ...(e.lancamento === undefined ? {} : { lancamentoId: e.lancamento }),
          },
          carimboDe(ctx),
        );
        const { divida, lancamento } = pago;
        return {
          divida: divida.nome,
          pago: emReais(centavos),
          data: lancamento?.data ?? divida.saldoEm,
          saldo: emReais(divida.saldoCentavos),
          quitada: divida.quitadaEm !== null,
          proximaParcelaEm: divida.proximaParcelaEm,
          lancamento:
            lancamento === null
              ? null
              : {
                  descricao: lancamento.descricao,
                  valor: emReais(lancamento.valorCentavos, lancamento.moeda),
                },
          volta: {
            antes,
            versao: divida.atualizadoEm,
            lancamento: lancamento === null ? null : { id: lancamento.id, versao: lancamento.atualizadoEm },
            lancado: conta !== null,
          },
        };
      },
      desfazer: (resultado, ctx) => {
        const { volta } = z
          .object({
            volta: z.object({
              antes: Divida,
              versao: z.string(),
              lancamento: Versao.nullable(),
              lancado: z.boolean(),
            }),
          })
          .parse(resultado);
        const lancamento = areas.dividas.desfazerPagamento(volta, ctx.carimbo);
        // O lançado pelo pagamento vai à lixeira; o do extrato fica, só sem pagar a dívida.
        if (volta.lancado && lancamento !== null) {
          areas.lancamentos.desfazerLancar(
            [{ id: lancamento.id, versao: lancamento.atualizadoEm }],
            ctx.carimbo,
          );
        }
      },
    }),
    ferramenta({
      nome: "planos.guardar",
      descricao:
        "Registra um valor guardado num plano de economia, pelo nome que planos.listar devolve; o que leva o guardado ao alvo conclui o plano. Não move dinheiro. O usuário pode desfazer pelo histórico.",
      entrada: z.object({
        plano: z.string().trim().min(1).max(120).describe("O plano, pelo nome"),
        valor: ValorEmReais,
        data: DiaDaTula.optional().describe("hoje (o padrão), ontem ou AAAA-MM-DD"),
      }),
      efeito: "interno",
      executar: (e, ctx) => {
        const planos = areas.planos.listar();
        const plano = planos.find((p) => p.id === e.plano || mesmoNome(p.nome, e.plano));
        if (!plano) {
          throw new Error(
            `plano não encontrado: "${e.plano}". Os planos: ${planos.map((p) => p.nome).join(", ")}`,
          );
        }
        const { movimentado: r, volta } = areas.planos.movimentarComVolta(
          { id: plano.id, valorCentavos: centavosDe(e.valor), data: resolverDia(tempo, e.data) },
          carimboDe(ctx),
        );
        return {
          plano: r.plano.nome,
          guardou: emReais(r.movimento.valorCentavos),
          guardado: emReais(r.plano.guardadoCentavos),
          falta: emReais(r.plano.faltaCentavos),
          concluiu: r.concluiuAgora,
          volta,
        };
      },
      desfazer: (resultado, ctx) => {
        const { volta } = z
          .object({
            volta: z.object({
              planoId: z.string(),
              movimentoId: z.string(),
              versao: z.string(),
              estadoAntes: z.enum(["ativo", "concluido", "pausado"]),
              aporteAntes: z.number().int().nullable(),
            }),
          })
          .parse(resultado);
        areas.planos.desfazerMovimento(volta, ctx.carimbo);
      },
    }),
  ];
}
