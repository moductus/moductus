import type { Atendentes } from "../../api/servidor.ts";
import { MENSAGEM_ERRO_INTERNO } from "./canal.ts";
import { ErroDosRelatorios, type ServicoRelatorios } from "./relatorios.ts";

type MetodosDosRelatorios =
  "financas.resumo" | "financas.relatorio" | "financas.gastoCom" | "financas.vencimentos";

/**
 * Os métodos do resumo do mês, dos relatórios e dos vencimentos do canal sobre a área. Erro da regra (categoria ou conta
 * que não existe) vai à janela como veio; o resto vira um texto só, sem o detalhe do banco.
 */
export function atendentesDosRelatorios(
  relatorios: ServicoRelatorios,
): Pick<Atendentes, MetodosDosRelatorios> {
  return {
    "financas.resumo": protegido((pedido) => relatorios.resumo(pedido)),
    "financas.relatorio": protegido((pedido) => relatorios.relatorio(pedido)),
    "financas.gastoCom": protegido((pedido) => relatorios.gastoCom(pedido)),
    "financas.vencimentos": protegido((pedido) => relatorios.vencimentos(pedido)),
  };
}

function protegido<E, S>(atender: (entrada: E) => S): (entrada: E) => S {
  return (entrada) => {
    try {
      return atender(entrada);
    } catch (erro) {
      if (erro instanceof ErroDosRelatorios) throw erro;
      console.error(
        `relatorios: pedido falhou por dentro: ${erro instanceof Error ? erro.message : String(erro)}`,
      );
      // A causa fica no objeto, para o log; o canal só manda a mensagem.
      throw new Error(MENSAGEM_ERRO_INTERNO, { cause: erro });
    }
  };
}
