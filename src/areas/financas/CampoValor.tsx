import {
  formatarCentavos,
  lerValor,
  MOEDA_PADRAO,
  simboloDaMoeda,
  type Lancamento,
} from "@moductus/contrato";
import { useEffect, useId, useRef } from "react";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { Valor } from "../../componentes/Valor.tsx";

/**
 * O número no campo, como o contrato escreve, sem o símbolo (que fica ao lado): "−289,90". A
 * transferência vai sem sinal. Sem o símbolo, o que se digita numa conta em CAD ou JPY também se lê.
 */
export function valorNoCampo(l: Pick<Lancamento, "valorCentavos" | "moeda" | "transferenciaId">): string {
  const transferencia = l.transferenciaId !== null;
  return formatarCentavos(transferencia ? Math.abs(l.valorCentavos) : l.valorCentavos, {
    moeda: l.moeda,
    sinal: !transferencia,
    semSimbolo: true,
  });
}

/**
 * O que a pessoa digitou, com o sentido do lançamento: editar não troca gasto por receita nem o
 * lado da transferência, então o sinal é sempre o de antes. Vazio, zero ou ilegível é `null`.
 */
export function lerNoSentido(texto: string, valorAtual: number): number | null {
  const lido = lerValor(texto);
  if (lido === null || lido === 0) return null;
  return valorAtual < 0 ? -Math.abs(lido) : Math.abs(lido);
}

/** O símbolo da moeda ao lado do número ("R$", "US$"). */
function Simbolo({ moeda }: { moeda: string }) {
  return (
    <span className="lanc-valor-simbolo" aria-hidden="true">
      {simboloDaMoeda(moeda)}
    </span>
  );
}

/**
 * O valor grande do detalhe: grava ao sair (ou no Enter) quando mudou; o que não dá para ler, ou o
 * que o serviço recusou, volta ao valor gravado. Com o modo privacidade ligado, o valor aparece
 * mascarado e não se edita.
 */
export function ValorEditavel({
  lancamento,
  aoGravar,
}: {
  lancamento: Pick<Lancamento, "valorCentavos" | "moeda" | "transferenciaId">;
  /** `voltar` devolve o campo ao valor gravado, quando o pedido não deu certo. */
  aoGravar: (valorCentavos: number, voltar: () => void) => void;
}) {
  const id = useId();
  const mascarado = usePrivacidade();
  const campo = useRef<HTMLInputElement>(null);
  const escrito = valorNoCampo(lancamento);
  // O valor que muda por fora (a resposta, o outro lado) troca o texto, menos no meio da digitação.
  useEffect(() => {
    const el = campo.current;
    if (el && el !== document.activeElement) el.value = escrito;
  }, [escrito]);
  if (mascarado) {
    return (
      <Valor
        className="lanc-valor-grande"
        centavos={lancamento.valorCentavos}
        moeda={lancamento.moeda}
        sinal
        transferencia={lancamento.transferenciaId !== null}
      />
    );
  }
  return (
    <div className="lanc-valor-campo">
      <label htmlFor={id} className="so-leitor">
        Valor
      </label>
      <Simbolo moeda={lancamento.moeda} />
      <input
        ref={campo}
        id={id}
        className="lanc-valor-grande lanc-valor-entrada"
        defaultValue={escrito}
        inputMode="decimal"
        autoComplete="off"
        onBlur={(e) => {
          const el = e.currentTarget;
          const novo = lerNoSentido(el.value, lancamento.valorCentavos);
          if (novo === null) {
            el.value = escrito;
            return;
          }
          el.value = valorNoCampo({ ...lancamento, valorCentavos: novo });
          if (novo !== lancamento.valorCentavos) {
            aoGravar(novo, () => {
              if (campo.current && campo.current !== document.activeElement) campo.current.value = escrito;
            });
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

/** O valor grande do novo lançamento: só o número, na moeda da conta; o sentido vem do tipo escolhido. */
export function CampoValorNovo({
  valor,
  moeda = MOEDA_PADRAO,
  aoMudar,
}: {
  valor: string;
  moeda?: string;
  aoMudar: (texto: string) => void;
}) {
  const id = useId();
  return (
    <div className="lanc-valor-campo">
      <label htmlFor={id} className="so-leitor">
        Valor
      </label>
      <Simbolo moeda={moeda} />
      <input
        id={id}
        className="lanc-valor-grande lanc-valor-entrada"
        value={valor}
        placeholder={formatarCentavos(0, { moeda, semSimbolo: true })}
        inputMode="decimal"
        autoComplete="off"
        autoFocus
        onChange={(e) => aoMudar(e.target.value)}
      />
    </div>
  );
}
