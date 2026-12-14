import type { Migracao } from "../banco/migracoes.ts";

/**
 * O que a importação de ponta a ponta precisa lembrar de cada extrato (ADR-0042):
 *
 * - `conta_externa`: SHA-256 do tipo, do `BANKID` e do `ACCTID` do OFX. A próxima leitura do mesmo
 *   número de conta já aponta a conta daqui que recebeu o extrato, sem guardar o número em claro.
 *   Vazio no CSV, que não diz de que conta é.
 * - `conciliados`: os lançamentos feitos à mão que a importação conciliou, com a descrição original
 *   de antes, para o desfazer devolvê-los como estavam. Ela não os trouxe: não levam `importacao_id`.
 */
export const m033: Migracao = {
  versao: 33,
  nome: "importacoes-conta-externa",
  sql: `
  ALTER TABLE importacoes ADD COLUMN conta_externa TEXT
    CHECK (conta_externa IS NULL OR (length(conta_externa) = 64 AND conta_externa NOT GLOB '*[^0-9a-f]*'));
  ALTER TABLE importacoes ADD COLUMN conciliados TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(conciliados) AND json_type(conciliados) = 'array');
  CREATE INDEX importacoes_conta_externa ON importacoes (conta_externa) WHERE conta_externa IS NOT NULL;`,
};
