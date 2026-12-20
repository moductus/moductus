import type { PerfilCsvDeFabrica, PerfilOfxDeFabrica } from "./perfil-de-fabrica.ts";

/**
 * Nubank, conta. Conferido com exportações de nov/2026 (fixtures `nubank-conta-*`).
 *
 * O OFX vem em 1.02 com `ENCODING:UTF-8` e `CHARSET:NONE`, só com LF. O CSV traz o mesmo
 * identificador do FITID, ponto nos centavos e a saída negativa; o nome dele leva o número da
 * conta e o período.
 */
export const NUBANK_CONTA_OFX: PerfilOfxDeFabrica = {
  id: "nubank-conta-ofx",
  versao: 1,
  banco: "Nubank",
  tipoConta: "conta",
  formato: "ofx",
  versaoOfx: "102",
  codificacao: "utf-8",
  assinatura: { org: "NU PAGAMENTOS S.A.", fid: "260", bankid: "0260" },
};

export const NUBANK_CONTA_CSV: PerfilCsvDeFabrica = {
  id: "nubank-conta-csv",
  versao: 1,
  banco: "Nubank",
  tipoConta: "conta",
  formato: "csv",
  mapeamento: {
    pularLinhas: 0,
    cabecalho: ["Data", "Valor", "Identificador", "Descrição"],
    data: 0,
    descricao: [3],
    valor: { modo: "sinal", coluna: 1, negativo: "saida" },
    identificador: 2,
  },
  separador: ",",
  formatoDecimal: ".",
  formatoData: "dd/mm/aaaa",
  codificacao: "utf-8",
};
