import type { Atendentes } from "../../api/servidor.ts";
import { MENSAGEM_ERRO_INTERNO } from "./canal.ts";
import { ErroDosPlanos, type ServicoPlanos } from "./planos.ts";

type MetodosDosPlanos =
  | "planos.listar"
  | "planos.obter"
  | "planos.criar"
  | "planos.definir"
  | "planos.apagar"
  | "planos.movimentar"
  | "planos.movimentos";

/**
 * Os métodos de planos do canal sobre a área. Erro da regra (plano que não existe, retirada maior
 * que o guardado, lançamento já ligado) vai à janela como veio; o resto vira um texto só, sem o
 * detalhe do banco.
 */
export function atendentesDosPlanos(planos: ServicoPlanos): Pick<Atendentes, MetodosDosPlanos> {
  return {
    "planos.listar": protegido(() => planos.listar()),
    "planos.obter": protegido((pedido) => planos.obter(pedido)),
    "planos.criar": protegido((novo) => planos.criar(novo)),
    "planos.definir": protegido((mudanca) => planos.definir(mudanca)),
    "planos.apagar": protegido((pedido) => planos.apagar(pedido)),
    "planos.movimentar": protegido((pedido) => planos.movimentar(pedido)),
    "planos.movimentos": protegido((pedido) => planos.movimentos(pedido)),
  };
}

function protegido<E, S>(atender: (entrada: E) => S): (entrada: E) => S {
  return (entrada) => {
    try {
      return atender(entrada);
    } catch (erro) {
      if (erro instanceof ErroDosPlanos) throw erro;
      console.error(
        `planos: pedido falhou por dentro: ${erro instanceof Error ? erro.message : String(erro)}`,
      );
      // A causa fica no objeto, para o log; o canal só manda a mensagem.
      throw new Error(MENSAGEM_ERRO_INTERNO, { cause: erro });
    }
  };
}
