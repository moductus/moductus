import type { PerfilCsvDeFabrica, PerfilOfxDeFabrica } from "./perfil-de-fabrica.ts";

/**
 * Inter, conta corrente. Conferido com exportações de out a dez/2026 (fixtures `inter-conta-*`).
 *
 * O OFX vem em 1.02, 1252, com CRLF, data sem hora e a cidade colada no `NAME` ("Seagull
 * Curitiba     Bra"); o FITID é a data e uma sequência, igual entre exportações.
 *
 * O CSV abre com quatro linhas (título, conta, período e saldo) e uma em branco antes dos títulos,
 * usa ponto e vírgula, milhar com ponto ("1.103,50") e uma coluna de saldo, que fica de fora. A
 * descrição junta o histórico ("Pix enviado ", com o espaço do banco) e a contraparte.
 */
export const INTER_CONTA_OFX: PerfilOfxDeFabrica = {
  id: "inter-conta-ofx",
  versao: 1,
  banco: "Inter",
  tipoConta: "conta",
  formato: "ofx",
  versaoOfx: "102",
  codificacao: "windows-1252",
  assinatura: { org: "Banco Intermedium S/A", fid: "077", bankid: "077" },
};

export const INTER_CONTA_CSV: PerfilCsvDeFabrica = {
  id: "inter-conta-csv",
  versao: 1,
  banco: "Inter",
  tipoConta: "conta",
  formato: "csv",
  mapeamento: {
    pularLinhas: 4,
    cabecalho: ["Data Lançamento", "Histórico", "Descrição", "Valor", "Saldo"],
    data: 0,
    descricao: [1, 2],
    valor: { modo: "sinal", coluna: 3, negativo: "saida" },
    identificador: null,
  },
  separador: ";",
  formatoDecimal: ",",
  formatoData: "dd/mm/aaaa",
  codificacao: "utf-8",
};
