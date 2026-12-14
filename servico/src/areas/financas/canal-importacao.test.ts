import { describe, expect, test, vi } from "vitest";
import { ErroDoArquivo } from "../../arquivos/autorizacoes.ts";
import { MENSAGEM_ERRO_INTERNO } from "./canal.ts";
import { atendentesDaImportacao } from "./canal-importacao.ts";
import { ErroDaImportacao, type ServicoImportacao } from "./importacao/importacao.ts";
import { ErroDoOfx } from "./importacao/ofx.ts";

/** A área falsa: cada método lança o erro dado. */
function comErro(erro: Error) {
  const lanca = () => {
    throw erro;
  };
  return {
    ler: lanca,
    previa: async () => lanca(),
    confirmar: lanca,
    cancelar: lanca,
    desfazer: lanca,
    listar: lanca,
    perfis: lanca,
    apagarPerfil: lanca,
  } as unknown as ServicoImportacao;
}

describe("atendentesDaImportacao", () => {
  test("erro da regra e do arquivo vai à janela como veio", async () => {
    for (const erro of [
      new ErroDaImportacao("Esta prévia não está mais aqui."),
      new ErroDoArquivo("A escolha do arquivo venceu."),
      new ErroDoOfx("Este arquivo não parece um extrato OFX."),
    ]) {
      const a = atendentesDaImportacao(comErro(erro));
      expect(() => a["importacao.ler"]({ autorizacaoId: "x" })).toThrow(erro);
      await expect(a["importacao.previa"]({ leituraId: "x", contaId: "c" })).rejects.toThrow(erro);
    }
  });

  test("o resto vira um texto só, sem o detalhe do banco", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = atendentesDaImportacao(comErro(new Error("SQLITE_BUSY: C:\\Users\\x\\moductus.db")));
    expect(() => a["importacao.confirmar"]({ importacaoId: "x", linhas: [] })).toThrow(MENSAGEM_ERRO_INTERNO);
    await expect(a["importacao.previa"]({ leituraId: "x", contaId: "c" })).rejects.toThrow(
      MENSAGEM_ERRO_INTERNO,
    );
    vi.restoreAllMocks();
  });
});
