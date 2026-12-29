import type {
  Categoria,
  Lancamento,
  LinhaOrcamento,
  OrcamentoMes,
  ResumoMes,
  Totais,
  Vencimento,
} from "@moductus/contrato";

/*
 * O dinheiro dos testes de tela: categorias, linhas do orçamento, o resumo do mês, lançamentos e
 * vencimentos como o serviço devolve, com o que importa ao caso por cima.
 */

const INSTANTE = "2026-10-01T12:00:00.000Z";
const ORIGEM = { origem: "usuario" as const, agenteId: null, execucaoId: null };

export const categoria = (id: string, nome: string, extra: Partial<Categoria> = {}): Categoria => ({
  id,
  nome,
  categoriaPaiId: null,
  tipo: "gasto",
  cor: null,
  arquivada: false,
  ...ORIGEM,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

export const linhaOrcamento = (
  categoriaId: string,
  limite: number,
  gasto: number,
  percentual: number,
  situacao: LinhaOrcamento["situacao"],
  extra: Partial<LinhaOrcamento> = {},
): LinhaOrcamento => ({
  orcamentoId: `o-${categoriaId}`,
  categoriaId,
  doMes: false,
  limiteCentavos: limite,
  alertaPercentual: 80,
  gastoCentavos: gasto,
  percentual,
  sobraCentavos: limite - gasto,
  situacao,
  semana: null,
  ...extra,
});

export const orcamentoMes = (mes: string, extra: Partial<OrcamentoMes> = {}): OrcamentoMes => ({
  mes,
  linhas: [],
  limiteCentavos: 0,
  gastoCentavos: 0,
  semana: null,
  ...extra,
});

export const totais = (saidas: number, moeda = "BRL"): Totais => ({
  moeda,
  entradasCentavos: 0,
  saidasCentavos: saidas,
  sobraCentavos: -saidas,
  lancamentosEntrada: 0,
  lancamentosSaida: saidas > 0 ? 1 : 0,
});

/** O resumo de um mês com uma conta em real e nada mais; o caso põe o que precisa por cima. */
export const resumoMes = (mes: string, extra: Partial<ResumoMes> = {}): ResumoMes => ({
  mes,
  totais: totais(0),
  outrasMoedas: [],
  porCategoria: [],
  contas: [{ contaId: "nubank", moeda: "BRL", saldoCentavos: 100_000 }],
  saldoCentavos: 100_000,
  contasNoSaldo: 1,
  cartoes: 0,
  faturas: [],
  faturaCentavos: 0,
  orcamento: null,
  sobraPrevista: { sobraCentavos: 0, entradasPrevistasCentavos: 0, aVencerCentavos: 0 },
  ...extra,
});

export const lancamento = (id: string, extra: Partial<Lancamento> = {}): Lancamento => ({
  id,
  contaId: "nubank",
  data: "2026-10-08",
  descricao: "Mercado do bairro",
  descricaoOriginal: null,
  valorCentavos: -13_218,
  moeda: "BRL",
  categoriaId: null,
  faturaId: null,
  parcelaNumero: null,
  parcelaTotal: null,
  compraId: null,
  transferenciaId: null,
  recorrenciaId: null,
  dividaId: null,
  importacaoId: null,
  idExterno: null,
  conciliado: false,
  notas: null,
  ...ORIGEM,
  criadoEm: "2026-10-08T13:05:00.000Z",
  atualizadoEm: "2026-10-08T13:05:00.000Z",
  ...extra,
});

export const vencimento = (itemId: string, extra: Partial<Vencimento> = {}): Vencimento => ({
  tipo: "recorrente",
  itemId,
  descricao: "Internet",
  venceEm: "2026-10-12",
  valorCentavos: 9_990,
  moeda: "BRL",
  contaId: "nubank",
  ...extra,
});
