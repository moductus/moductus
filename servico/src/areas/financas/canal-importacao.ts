import type { Atendentes } from "../../api/servidor.ts";
import { ErroDoArquivo } from "../../arquivos/autorizacoes.ts";
import { MENSAGEM_ERRO_INTERNO } from "./canal.ts";
import { ErroDasCategorias } from "./categorias.ts";
import { ErroDasContas } from "./contas.ts";
import { ErroDoCsv } from "./importacao/csv.ts";
import { ErroDaImportacao, type ServicoImportacao } from "./importacao/importacao.ts";
import { ErroDoOfx } from "./importacao/ofx.ts";

type MetodosDaImportacao =
  | "importacao.ler"
  | "importacao.previa"
  | "importacao.confirmar"
  | "importacao.cancelar"
  | "importacao.desfazer"
  | "importacao.listar"
  | "importacao.perfis"
  | "importacao.apagarPerfil";

/** Erro da regra ou do arquivo, que a janela mostra como veio. */
const daRegra = (erro: unknown) =>
  erro instanceof ErroDaImportacao ||
  erro instanceof ErroDoArquivo ||
  erro instanceof ErroDoOfx ||
  erro instanceof ErroDoCsv ||
  erro instanceof ErroDasContas ||
  erro instanceof ErroDasCategorias;

/**
 * Os métodos da importação de extrato sobre a área. Autorização vencida, arquivo que não é extrato,
 * repetido ou conta que não serve vão à janela como vieram; o resto vira um texto só, sem o caminho
 * nem o detalhe do banco.
 */
export function atendentesDaImportacao(importacao: ServicoImportacao): Pick<Atendentes, MetodosDaImportacao> {
  return {
    "importacao.ler": protegido((pedido) => importacao.ler(pedido)),
    "importacao.previa": protegidoAssincrono((pedido) => importacao.previa(pedido)),
    "importacao.confirmar": protegido((pedido) => importacao.confirmar(pedido)),
    "importacao.cancelar": protegido((pedido) => importacao.cancelar(pedido)),
    "importacao.desfazer": protegido((pedido) => importacao.desfazer(pedido)),
    "importacao.listar": protegido((pedido) => importacao.listar(pedido)),
    "importacao.perfis": protegido(() => importacao.perfis()),
    "importacao.apagarPerfil": protegido((pedido) => importacao.apagarPerfil(pedido)),
  };
}

function interno(erro: unknown): Error {
  console.error(
    `importação: pedido falhou por dentro: ${erro instanceof Error ? erro.message : String(erro)}`,
  );
  // A causa fica no objeto, para o log; o canal só manda a mensagem.
  return new Error(MENSAGEM_ERRO_INTERNO, { cause: erro });
}

function protegido<E, S>(atender: (entrada: E) => S): (entrada: E) => S {
  return (entrada) => {
    try {
      return atender(entrada);
    } catch (erro) {
      if (daRegra(erro)) throw erro;
      throw interno(erro);
    }
  };
}

function protegidoAssincrono<E, S>(atender: (entrada: E) => Promise<S>): (entrada: E) => Promise<S> {
  return async (entrada) => {
    try {
      return await atender(entrada);
    } catch (erro) {
      if (daRegra(erro)) throw erro;
      throw interno(erro);
    }
  };
}
