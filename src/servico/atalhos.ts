import type { Atalhos, EstadoConfig } from "@moductus/contrato";

/**
 * O atalho que responde de fato: o da configuração, menos o que o Windows recusou (outro programa
 * já usa a combinação, `falhasAtalhos`). Vazio é sem atalho; quem mostra a tecla não mostra a
 * recusada como se valesse.
 */
export function atalhoQueVale(estado: EstadoConfig, acao: keyof Atalhos): string {
  return estado.falhasAtalhos[acao] ? "" : estado.config.atalhos[acao];
}
