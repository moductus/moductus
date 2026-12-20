import { INTER_CONTA_CSV, INTER_CONTA_OFX } from "./inter-conta.ts";
import { NUBANK_CARTAO_CSV, NUBANK_CARTAO_OFX } from "./nubank-cartao.ts";
import { NUBANK_CONTA_CSV, NUBANK_CONTA_OFX } from "./nubank-conta.ts";
import type { PerfilDeFabrica } from "./perfil-de-fabrica.ts";

export {
  colunasDoPerfil,
  sqlPerfilDeFabrica,
  type PerfilCsvDeFabrica,
  type PerfilDeFabrica,
  type PerfilOfxDeFabrica,
} from "./perfil-de-fabrica.ts";

/** Os perfis de fábrica de agora, um arquivo por banco e tipo de conta. */
export const PERFIS_DE_FABRICA: readonly PerfilDeFabrica[] = [
  INTER_CONTA_OFX,
  INTER_CONTA_CSV,
  NUBANK_CARTAO_OFX,
  NUBANK_CARTAO_CSV,
  NUBANK_CONTA_OFX,
  NUBANK_CONTA_CSV,
];
