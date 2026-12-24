import { AutorizacaoArquivo } from "@moductus/contrato";
// Pelo módulo inteiro, como no tour: só o painel manda e só o Sistema ouve.
import * as eventos from "@tauri-apps/api/event";
import { useEffect } from "react";
import { registrar } from "../../nativo/eventos.ts";
import { entregarExtrato } from "./importar.ts";

/**
 * O extrato escolhido no painel Finanças do dock segue para a importação do Sistema (plano B do
 * ADR-0044: o painel só escolhe). As janelas não dividem memória: a autorização de uso único vai
 * por evento, nunca o caminho, e o Sistema a entrega à importação como o soltar da Visão do mês.
 */
export const EVENTO_EXTRATO = "financas:extrato";

/** O painel manda a autorização ao Sistema; quem abre a importação é o `sistema_abrir`. */
export const mandarExtratoAoSistema = (autorizacao: AutorizacaoArquivo): Promise<void> =>
  eventos.emitTo("sistema", EVENTO_EXTRATO, autorizacao);

/** No Sistema: o extrato que o painel mandou vai à importação, que o lê ao abrir. */
export function useExtratoDoPainel(): void {
  useEffect(() => {
    const parar = eventos
      .listen<unknown>(EVENTO_EXTRATO, (e) => {
        const lida = AutorizacaoArquivo.safeParse(e.payload);
        if (!lida.success) registrar(`${EVENTO_EXTRATO} ignorado: fora do formato`);
        // Só extrato vai à importação; um comprovante não tem o que importar.
        else if (lida.data.finalidade !== "extrato")
          registrar(`${EVENTO_EXTRATO} ignorado: finalidade ${lida.data.finalidade}`);
        else entregarExtrato(lida.data);
      })
      .catch(() => () => undefined);
    return () => {
      void parar.then((f) => f());
    };
  }, []);
}
