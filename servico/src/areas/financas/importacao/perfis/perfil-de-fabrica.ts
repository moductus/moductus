import { AGORA_SQL } from "../../../../banco/tabela.ts";
import { MapeamentoCsv, type Codificacao, type Decimal, type FormatoData, type Separador } from "../csv.ts";
import type { TipoContaPerfil } from "../perfis-csv.ts";

/**
 * Perfil de importação de fábrica (ADR-0041): como ler o extrato de um banco, conferido com o
 * arquivo real dele (anonimizado em `fixtures/`, que vira teste). Banco sem arquivo conferido não
 * tem perfil de fábrica; o mapeamento guiado cobre.
 *
 * Os de fábrica moram em `perfis_importacao` com `de_fabrica = 1` e id fixo, igual em todo PC. A
 * migração 034 os semeou com os valores escritos no SQL dela (migração publicada não muda). Daqui
 * em diante, quem mudar um perfil muda aqui, sobe a `versao` e escreve uma migração nova com
 * `sqlPerfilDeFabrica`, que só troca o perfil ainda igual ao de fábrica de antes, como os agentes
 * de fábrica (`agentes/de-fabrica.ts`).
 */

interface Comum {
  /** Fixo: o mesmo em todo PC, para a migração achar o seu e o outro PC não duplicar. */
  id: string;
  /** Sobe a cada mudança; a mudança chega por migração. */
  versao: number;
  banco: string;
  tipoConta: TipoContaPerfil;
}

/**
 * O OFX se lê sem mapeamento: o perfil anota como o arquivo real veio (versão do cabeçalho e
 * codificação) e por onde o banco se reconhece (`ORG` e `FID` do `SONRS`, `BANKID` da conta; o
 * cartão não tem `BANKID`). No banco, a anotação vai no `mapeamento`.
 */
export interface PerfilOfxDeFabrica extends Comum {
  formato: "ofx";
  versaoOfx: string;
  codificacao: Codificacao;
  assinatura: { org: string; fid: string; bankid: string | null };
}

/** O CSV com tudo fixo, como o arquivo real veio: nada sai da amostra. */
export interface PerfilCsvDeFabrica extends Comum {
  formato: "csv";
  mapeamento: MapeamentoCsv;
  separador: Separador;
  formatoDecimal: Decimal;
  formatoData: FormatoData;
  codificacao: Codificacao;
}

export type PerfilDeFabrica = PerfilOfxDeFabrica | PerfilCsvDeFabrica;

/** As colunas de `perfis_importacao` que o perfil de fábrica define. */
export interface ColunasDoPerfil {
  banco: string;
  tipo_conta: TipoContaPerfil;
  formato: "ofx" | "csv";
  mapeamento: string;
  separador: string | null;
  formato_data: string | null;
  formato_decimal: string | null;
  codificacao: string;
}

/** O perfil como fica nas colunas: o mapeamento em JSON. */
export function colunasDoPerfil(p: PerfilDeFabrica): ColunasDoPerfil {
  const comuns = { banco: p.banco, tipo_conta: p.tipoConta, formato: p.formato, codificacao: p.codificacao };
  if (p.formato === "ofx") {
    return {
      ...comuns,
      mapeamento: JSON.stringify({ versaoOfx: p.versaoOfx, assinatura: p.assinatura }),
      separador: null,
      formato_data: null,
      formato_decimal: null,
    };
  }
  return {
    ...comuns,
    mapeamento: JSON.stringify(MapeamentoCsv.parse(p.mapeamento)),
    separador: p.separador,
    formato_data: p.formatoData,
    formato_decimal: p.formatoDecimal,
  };
}

const literal = (valor: string | null) => (valor === null ? "NULL" : `'${valor.replaceAll("'", "''")}'`);

/**
 * O SQL com que uma migração leva um perfil de fábrica de `antes` para `agora` sem passar por cima
 * do que o usuário mudou: a linha só muda se ainda é exatamente o `antes` (o mapeamento compara
 * por `json()`, que não liga para espaço; o resto, por `IS`, que casa o vazio). Um `UPDATE` para o
 * perfil inteiro, ao contrário dos agentes: colunas e separadores só valem juntos. Migração é
 * texto SQL numa transação: os valores entram como literais, com a aspa dobrada.
 */
export function sqlPerfilDeFabrica(antes: PerfilDeFabrica, agora: PerfilDeFabrica): string {
  if (antes.id !== agora.id) throw new Error("antes e agora são de perfis diferentes");
  if (agora.versao <= antes.versao) throw new Error("a versão nova do perfil precisa subir");
  const velho = colunasDoPerfil(antes);
  const novo = colunasDoPerfil(agora);
  const campos = Object.keys(novo) as (keyof ColunasDoPerfil)[];
  const atribuicoes = campos.map((c) => `${c} = ${literal(novo[c])}`);
  const condicoes = campos.map((c) =>
    c === "mapeamento"
      ? `json(mapeamento) = json(${literal(velho.mapeamento)})`
      : `${c} IS ${literal(velho[c])}`,
  );
  return `UPDATE perfis_importacao SET ${atribuicoes.join(", ")}, atualizado_em = ${AGORA_SQL}
  WHERE id = ${literal(agora.id)} AND de_fabrica = 1 AND ${condicoes.join(" AND ")};`;
}
