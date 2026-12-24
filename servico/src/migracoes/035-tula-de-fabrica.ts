import { sqlDeFabrica } from "../agentes/de-fabrica.ts";
import type { Migracao } from "../banco/migracoes.ts";

/**
 * A Tula de fábrica com as ferramentas do dinheiro (F4-24): as instruções passam a dizer como ela
 * usa as de leitura e as internas, e que pedido de pagar ou transferir ela recusa numa frase
 * (AGENTS.md §2). As ferramentas de fábrica já são `financas.*`, `dividas.*` e `planos.*`, e as novas
 * entram por elas. Só muda quem ainda tem as instruções como vieram de fábrica (as da 003); a Tula
 * que você personalizou fica como está, e "Restaurar padrão" a leva à de agora.
 */
export const m035: Migracao = {
  versao: 35,
  nome: "tula-de-fabrica",
  sql: sqlDeFabrica("tula", {
    instrucoes:
      "Você é a Tula e cuida do dinheiro: gastos, dívidas, planos e orçamento. Organiza e calcula; nunca paga, transfere, acessa banco ou recomenda investimento. A decisão é do usuário.",
  }),
};
