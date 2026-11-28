import type { Atendentes } from "../../api/servidor.ts";
import { MENSAGEM_ERRO_INTERNO } from "./canal.ts";
import { ErroDasRecorrencias, type ServicoRecorrencias } from "./recorrencias.ts";

type MetodosDasRecorrencias =
  | "financas.recorrentes"
  | "financas.criarRecorrente"
  | "financas.definirRecorrente"
  | "financas.apagarRecorrente"
  | "financas.sugestoesRecorrentes"
  | "financas.aceitarRecorrente"
  | "financas.recusarRecorrente";

/**
 * Os métodos de recorrentes do canal sobre a área. Erro da regra (recorrente que não existe, RRULE
 * que o Moductus não repete, sugestão que já saiu da lista) vai à janela como veio; o resto vira um
 * texto só, sem o detalhe do banco.
 */
export function atendentesDasRecorrencias(
  recorrencias: ServicoRecorrencias,
): Pick<Atendentes, MetodosDasRecorrencias> {
  return {
    "financas.recorrentes": protegido(() => recorrencias.listar()),
    "financas.criarRecorrente": protegido((nova) => recorrencias.criar(nova)),
    "financas.definirRecorrente": protegido((mudanca) => recorrencias.definir(mudanca)),
    "financas.apagarRecorrente": protegido((pedido) => recorrencias.apagar(pedido)),
    "financas.sugestoesRecorrentes": protegido(() => recorrencias.sugestoes()),
    "financas.aceitarRecorrente": protegido((pedido) => recorrencias.aceitar(pedido)),
    "financas.recusarRecorrente": protegido((pedido) => recorrencias.recusar(pedido)),
  };
}

function protegido<E, S>(atender: (entrada: E) => S): (entrada: E) => S {
  return (entrada) => {
    try {
      return atender(entrada);
    } catch (erro) {
      if (erro instanceof ErroDasRecorrencias) throw erro;
      console.error(
        `recorrencias: pedido falhou por dentro: ${erro instanceof Error ? erro.message : String(erro)}`,
      );
      // A causa fica no objeto, para o log; o canal só manda a mensagem.
      throw new Error(MENSAGEM_ERRO_INTERNO, { cause: erro });
    }
  };
}
