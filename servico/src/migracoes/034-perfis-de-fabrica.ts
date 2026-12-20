import type { Migracao } from "../banco/migracoes.ts";

/**
 * Os perfis de importação de fábrica (ADR-0041), só dos bancos com arquivo real conferido: Nubank
 * (cartão e conta) e Inter (conta), em OFX e CSV. Id fixo, igual em todo PC; os valores estão
 * escritos aqui, como o de fábrica estava ao semear (`importacao/perfis/`). Mudança de perfil daqui
 * em diante é migração nova com `sqlPerfilDeFabrica`, que não passa por cima do que o usuário mudou.
 *
 * O OFX não tem colunas: o `mapeamento` dele anota a versão do cabeçalho e a assinatura do banco.
 */
export const m034: Migracao = {
  versao: 34,
  nome: "perfis-de-fabrica",
  sql: `
  INSERT INTO perfis_importacao
    (id, banco, tipo_conta, formato, mapeamento, separador, formato_data, formato_decimal, codificacao, de_fabrica)
  VALUES
  ('inter-conta-ofx', 'Inter', 'conta', 'ofx',
   '{"versaoOfx":"102","assinatura":{"org":"Banco Intermedium S/A","fid":"077","bankid":"077"}}',
   NULL, NULL, NULL, 'windows-1252', 1),
  ('inter-conta-csv', 'Inter', 'conta', 'csv',
   '{"pularLinhas":4,"cabecalho":["Data Lançamento","Histórico","Descrição","Valor","Saldo"],"data":0,"descricao":[1,2],"valor":{"modo":"sinal","coluna":3,"negativo":"saida"},"identificador":null}',
   ';', 'dd/mm/aaaa', ',', 'utf-8', 1),
  ('nubank-cartao-ofx', 'Nubank', 'cartao', 'ofx',
   '{"versaoOfx":"102","assinatura":{"org":"NU PAGAMENTOS S.A.","fid":"260","bankid":null}}',
   NULL, NULL, NULL, 'windows-1252', 1),
  ('nubank-cartao-csv', 'Nubank', 'cartao', 'csv',
   '{"pularLinhas":0,"cabecalho":["date","title","amount"],"data":0,"descricao":[1],"valor":{"modo":"sinal","coluna":2,"negativo":"entrada"},"identificador":null}',
   ',', 'aaaa-mm-dd', ',', 'utf-8', 1),
  ('nubank-conta-ofx', 'Nubank', 'conta', 'ofx',
   '{"versaoOfx":"102","assinatura":{"org":"NU PAGAMENTOS S.A.","fid":"260","bankid":"0260"}}',
   NULL, NULL, NULL, 'utf-8', 1),
  ('nubank-conta-csv', 'Nubank', 'conta', 'csv',
   '{"pularLinhas":0,"cabecalho":["Data","Valor","Identificador","Descrição"],"data":0,"descricao":[3],"valor":{"modo":"sinal","coluna":1,"negativo":"saida"},"identificador":2}',
   ',', 'dd/mm/aaaa', '.', 'utf-8', 1);`,
};
