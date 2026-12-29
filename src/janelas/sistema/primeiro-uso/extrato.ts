import type { AutorizacaoArquivo } from "@moductus/contrato";
import { RecusaDoServico } from "@moductus/contrato/cliente";
import { useCallback, useRef, useState } from "react";
import { FALA_DA_RECUSA, recusaDoArquivo } from "../../../areas/financas/importar.ts";
import { escolherArquivoDoUsuario } from "../../../nativo/arquivos.ts";
import { servico } from "../../../servico/conexao.ts";

/**
 * O primeiro extrato do passo Conexões: escolhido aqui, lido na importação quando a configuração
 * termina. O erro do canal guarda o caminho para "Tentar de novo"; a recusa do serviço (arquivo
 * grande, sumiu) pede outra escolha.
 */
export type EstadoExtrato =
  | { fase: "parado"; depois: boolean }
  | { fase: "conferindo" }
  | { fase: "pronto"; autorizacao: AutorizacaoArquivo }
  | { fase: "erro"; mensagem: string; caminho: string | null };

export const EXTRATO_INICIAL: EstadoExtrato = { fase: "parado", depois: false };

function mensagem(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const nomeDoCaminho = (caminho: string) =>
  caminho.slice(Math.max(caminho.lastIndexOf("\\"), caminho.lastIndexOf("/")) + 1);

/** "A escolha venceu": a autorização de uso único passou dos 10 minutos antes de a configuração acabar. */
export const escolhaVencida = (nome: string) =>
  `A escolha de ${nome} venceu depois de 10 minutos. Escolha o arquivo de novo ou conclua sem ele.`;

export function usePrimeiroExtrato() {
  const [estado, setEstado] = useState<EstadoExtrato>(EXTRATO_INICIAL);
  // Cada escolha é um pedido novo: a resposta de uma anterior que chegar depois não troca a tela.
  const pedido = useRef(0);
  const ocupado = estado.fase === "conferindo";

  const autorizar = useCallback(async (caminho: string) => {
    const meu = ++pedido.current;
    const recusa = recusaDoArquivo(nomeDoCaminho(caminho));
    if (recusa) {
      const { fala, dica } = FALA_DA_RECUSA[recusa];
      setEstado({ fase: "erro", mensagem: `${fala} ${dica}`, caminho: null });
      return;
    }
    setEstado({ fase: "conferindo" });
    try {
      const autorizacao = await servico.pedir("arquivos.autorizar", { caminho, finalidade: "extrato" });
      if (meu === pedido.current) setEstado({ fase: "pronto", autorizacao });
    } catch (e) {
      if (meu !== pedido.current) return;
      setEstado(
        e instanceof RecusaDoServico
          ? { fase: "erro", mensagem: mensagem(e), caminho: null }
          : { fase: "erro", mensagem: `Não deu para conferir o arquivo (${mensagem(e)}).`, caminho },
      );
    }
  }, []);

  const escolher = useCallback(async () => {
    if (ocupado) return;
    try {
      const caminho = await escolherArquivoDoUsuario("extrato");
      if (caminho) await autorizar(caminho);
    } catch (e) {
      setEstado({ fase: "erro", mensagem: mensagem(e), caminho: null });
    }
  }, [autorizar, ocupado]);

  const tentarDeNovo = useCallback(() => {
    if (estado.fase === "erro" && estado.caminho) void autorizar(estado.caminho);
  }, [autorizar, estado]);

  /** "Agora não": o arquivo escolhido fica de fora, e o passo diz "depois". */
  const deixarParaDepois = useCallback(() => {
    if (ocupado) return;
    pedido.current++;
    setEstado({ fase: "parado", depois: true });
  }, [ocupado]);

  return { estado, setEstado, escolher, tentarDeNovo, deixarParaDepois };
}
