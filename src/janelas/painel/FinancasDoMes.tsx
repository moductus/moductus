import type { SituacaoOrcamento, Totais } from "@moductus/contrato";
import type { TomProgresso } from "../../componentes/Progresso.tsx";
import { Valor } from "../../componentes/Valor.tsx";

/** A barra do total no tom da situação que o serviço deu; dentro do previsto, só mede. */
export const TOM_DO_TOTAL: Readonly<Record<SituacaoOrcamento, TomProgresso>> = {
  ok: "neutro",
  alerta: "aviso",
  estourado: "perigo",
};

/**
 * As saídas do mês nas contas em outra moeda, cada uma na própria moeda: o total em real não as
 * soma calado ("Em outra moeda: US$ 40,00").
 */
export function OutrasMoedas({ totais, className }: { totais: readonly Totais[]; className?: string }) {
  const comSaida = totais.filter((t) => t.saidasCentavos > 0);
  if (comSaida.length === 0) return null;
  return (
    <p className={className}>
      Em outra moeda:{" "}
      {comSaida.map((t, i) => (
        <span key={t.moeda}>
          {i > 0 && " · "}
          <Valor centavos={t.saidasCentavos} moeda={t.moeda} />
        </span>
      ))}
    </p>
  );
}
