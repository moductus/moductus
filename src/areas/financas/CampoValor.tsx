import { formatarCentavos, lerValor, type Lancamento } from "@moductus/contrato";
import { useEffect, useId, useRef } from "react";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { Valor } from "../../componentes/Valor.tsx";

/** O valor no campo, como o `Valor` escreve: "− R$ 289,90"; a transferência vai sem sinal. */
export function valorNoCampo(l: Pick<Lancamento, "valorCentavos" | "moeda" | "transferenciaId">): string {
  const transferencia = l.transferenciaId !== null;
  return formatarCentavos(transferencia ? Math.abs(l.valorCentavos) : l.valorCentavos, {
    moeda: l.moeda,
    sinal: !transferencia,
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

/**
 * O valor grande do detalhe: grava ao sair (ou no Enter) quando mudou; o que não dá para ler volta
 * ao valor gravado. Com o modo privacidade ligado, o valor aparece mascarado e não se edita.
 */
export function ValorEditavel({
  lancamento,
  aoGravar,
}: {
  lancamento: Pick<Lancamento, "valorCentavos" | "moeda" | "transferenciaId">;
  aoGravar: (valorCentavos: number) => void;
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
          if (novo !== lancamento.valorCentavos) aoGravar(novo);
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

/** O valor grande do novo lançamento: só o número, o sentido vem do tipo escolhido. */
export function CampoValorNovo({ valor, aoMudar }: { valor: string; aoMudar: (texto: string) => void }) {
  const id = useId();
  return (
    <div className="lanc-valor-campo">
      <label htmlFor={id} className="so-leitor">
        Valor
      </label>
      <input
        id={id}
        className="lanc-valor-grande lanc-valor-entrada"
        value={valor}
        placeholder={formatarCentavos(0)}
        inputMode="decimal"
        autoComplete="off"
        autoFocus
        onChange={(e) => aoMudar(e.target.value)}
      />
    </div>
  );
}
