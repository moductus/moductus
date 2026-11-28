import type { ItemNavegacao } from "../ListaNavegacao.tsx";

/**
 * As seções das Finanças, na ordem da sub-navegação (AreaLancamentos.dc.html): o mês e o que se
 * organiza nele, e o que traz dinheiro de fora ("Trazer"). O id é o que vem depois de
 * "financas/" no destino do Sistema.
 */
export const SECOES_MES = [
  { id: "visao", nome: "Visão do mês" },
  { id: "lancamentos", nome: "Lançamentos" },
  { id: "contas", nome: "Contas e cartões" },
  { id: "orcamento", nome: "Orçamento" },
  { id: "categorias", nome: "Categorias e regras" },
  { id: "dividas", nome: "Dívidas e planos" },
  { id: "recorrentes", nome: "Recorrentes" },
  { id: "relatorios", nome: "Relatórios" },
] as const satisfies readonly ItemNavegacao<string>[];

export const SECOES_TRAZER = [
  { id: "importar", nome: "Importar extrato" },
  { id: "comprovante", nome: "Comprovante" },
] as const satisfies readonly ItemNavegacao<string>[];

export type IdSecaoFinancas = (typeof SECOES_MES)[number]["id"] | (typeof SECOES_TRAZER)[number]["id"];

const TODAS: readonly { id: IdSecaoFinancas; nome: string }[] = [...SECOES_MES, ...SECOES_TRAZER];

export const SECAO_INICIAL_FINANCAS: IdSecaoFinancas = "visao";

export function eIdSecaoFinancas(valor: unknown): valor is IdSecaoFinancas {
  return TODAS.some((s) => s.id === valor);
}

export function nomeDaSecao(id: IdSecaoFinancas): string {
  return TODAS.find((s) => s.id === id)?.nome ?? "";
}
