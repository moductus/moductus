import type { PerfilCsvDeFabrica, PerfilOfxDeFabrica } from "./perfil-de-fabrica.ts";

/**
 * Nubank, cartão de crédito. Conferido com exportações de nov/2026 (fixtures `nubank-cartao-*`).
 *
 * O OFX vem em 1.02, 1252, só com LF, sem linha em branco depois do cabeçalho, e o `CCACCTFROM`
 * sem `BANKID`, com um UUID no `ACCTID`. O FITID é da compra, não do lançamento: repete na parcela
 * do mês seguinte, no estorno dela e nos juros, IOF e "valor pendente" do rotativo; e a mesma
 * transação muda de data entre uma exportação e outra (24/11 vira 27/11).
 *
 * O CSV traz a compra positiva e o pagamento negativo, com vírgula nos centavos entre aspas.
 */
export const NUBANK_CARTAO_OFX: PerfilOfxDeFabrica = {
  id: "nubank-cartao-ofx",
  versao: 1,
  banco: "Nubank",
  tipoConta: "cartao",
  formato: "ofx",
  versaoOfx: "102",
  codificacao: "windows-1252",
  assinatura: { org: "NU PAGAMENTOS S.A.", fid: "260", bankid: null },
};

export const NUBANK_CARTAO_CSV: PerfilCsvDeFabrica = {
  id: "nubank-cartao-csv",
  versao: 1,
  banco: "Nubank",
  tipoConta: "cartao",
  formato: "csv",
  mapeamento: {
    pularLinhas: 0,
    cabecalho: ["date", "title", "amount"],
    data: 0,
    descricao: [1],
    valor: { modo: "sinal", coluna: 2, negativo: "entrada" },
    identificador: null,
  },
  separador: ",",
  formatoDecimal: ",",
  formatoData: "aaaa-mm-dd",
  codificacao: "utf-8",
};
