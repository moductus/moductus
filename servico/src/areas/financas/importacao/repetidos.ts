import { diasEntre } from "../../dia/tempo.ts";

/**
 * Repetidos do extrato (ADR-0042), só por código e sem tocar no banco: cada linha do arquivo diante
 * do que a conta já tem. A chave natural é a `impressao` (conta, data e valor, sem a descrição);
 * para cada chave, o arquivo traz `n` e a conta já tem `m` (vivos, na lixeira ou em lápide), e
 * entram `max(0, n − m)`, sem depender da ordem: o mesmo período em dois arquivos entra uma vez, e
 * duas compras iguais no mesmo dia entram as duas. O FITID é sinal, nunca a única regra. O que é
 * só parecido (mesmo valor a ±1 dia) aparece como possível repetido, para você decidir.
 */

export type Situacao = "nova" | "repetida" | "possivel_repetida" | "conciliada";

/** Uma linha do arquivo, com a `impressao` já calculada para a conta de destino. */
export interface LinhaParaConferir {
  impressao: string;
  data: string;
  valorCentavos: number;
  idExterno: string | null;
}

/**
 * Um lançamento que a conta já tem. A `impressao` é a gravada: o importado editado guarda a chave
 * de como veio do banco, e é por ela que o mesmo extrato não entra de novo. `data` e valor são os
 * de agora, para o possível repetido.
 */
export interface LancamentoDaConta {
  id: string;
  impressao: string;
  data: string;
  valorCentavos: number;
  idExterno: string | null;
  naLixeira: boolean;
  /** Feito à mão (captura, tela, Tula): não veio de importação nenhuma. */
  manual: boolean;
  conciliado: boolean;
}

/** O importado que você apagou e tirou da lixeira de vez; o id é o do lançamento que se foi. */
export interface Lapide {
  id: string;
  impressao: string;
  idExterno: string | null;
}

export interface Conferida {
  situacao: Situacao;
  /** O lançamento (ou a lápide) com que a linha casou; vazio na nova. */
  casouCom: string | null;
}

const ehLancamento = (e: LancamentoDaConta | Lapide): e is LancamentoDaConta => "manual" in e;

/**
 * Até quantos dias o mesmo FITID com outra chave ainda é o mesmo lançamento. Entre uma exportação e
 * outra o banco acerta a data em poucos dias (o Nubank cartão passou 24/11 para 27/11). O Nubank
 * cartão dá o FITID da compra, não o do lançamento: ele volta na parcela do mês seguinte, no estorno
 * e nos juros do rotativo, uma semana ou mais depois, e aí é lançamento novo.
 */
export const JANELA_DO_FITID_DIAS = 5;

/** Quem a linha encontra primeiro na mesma chave: a manual ainda solta fica por último, para conciliar. */
function ordem(e: LancamentoDaConta | Lapide): number {
  if (!ehLancamento(e)) return 2;
  if (!e.manual) return e.naLixeira ? 1 : 0;
  if (e.naLixeira || e.conciliado) return 3;
  return 4;
}

/** A manual viva e ainda não conciliada: a linha que casa com ela a concilia em vez de entrar. */
const concilia = (e: LancamentoDaConta | Lapide) =>
  ehLancamento(e) && e.manual && !e.naLixeira && !e.conciliado;

/**
 * A situação de cada linha, na ordem do arquivo:
 * 1. FITID que a conta já tem: com a mesma chave, repetida. Com outra chave, só a até
 *    `JANELA_DO_FITID_DIAS` da data: o vivo de outro valor é possível repetida (o banco corrigiu o
 *    valor), o de mesmo valor é repetida (o banco mudou a data); na lixeira ou em lápide, repetida.
 *    A lápide não guarda a data e casa a qualquer distância.
 * 2. Pela chave, como multiconjunto: cada uma das `m` ocorrências que a conta tem absorve uma linha;
 *    absorvida por um lançamento feito à mão ainda solto, a linha o concilia.
 * 3. O que sobrou com o mesmo valor de um lançamento vivo a ±1 dia é possível repetido; o resto, nova.
 */
export function conferirRepetidos(
  linhas: readonly LinhaParaConferir[],
  daConta: readonly LancamentoDaConta[],
  lapides: readonly Lapide[],
): Conferida[] {
  const usados = new Set<string>();
  const resultado: (Conferida | null)[] = linhas.map(() => null);

  // 1. FITID
  const porFitid = new Map<string, (LancamentoDaConta | Lapide)[]>();
  for (const e of [...daConta, ...lapides]) {
    if (e.idExterno === null) continue;
    const lista = porFitid.get(e.idExterno) ?? [];
    lista.push(e);
    porFitid.set(e.idExterno, lista);
  }
  // Duas passadas: a de mesma chave primeiro, para a de outra chave não roubar o par de uma
  // linha seguinte que casa por inteiro.
  for (const mesmaChave of [true, false]) {
    linhas.forEach((linha, i) => {
      if (linha.idExterno === null || resultado[i] !== null) return;
      const mesmo = (porFitid.get(linha.idExterno) ?? []).find(
        (e) =>
          !usados.has(e.id) &&
          (mesmaChave
            ? e.impressao === linha.impressao
            : e.impressao !== linha.impressao &&
              (!ehLancamento(e) || Math.abs(diasEntre(e.data, linha.data)) <= JANELA_DO_FITID_DIAS)),
      );
      if (!mesmo) return;
      usados.add(mesmo.id);
      const valorCorrigido =
        !mesmaChave && ehLancamento(mesmo) && !mesmo.naLixeira && mesmo.valorCentavos !== linha.valorCentavos;
      resultado[i] = { situacao: valorCorrigido ? "possivel_repetida" : "repetida", casouCom: mesmo.id };
    });
  }

  // 2. Chave natural, como multiconjunto
  const porChave = new Map<string, (LancamentoDaConta | Lapide)[]>();
  for (const e of [...daConta, ...lapides]) {
    if (usados.has(e.id)) continue;
    const lista = porChave.get(e.impressao) ?? [];
    lista.push(e);
    porChave.set(e.impressao, lista);
  }
  for (const lista of porChave.values()) lista.sort((a, b) => ordem(a) - ordem(b));
  linhas.forEach((linha, i) => {
    if (resultado[i] !== null) return;
    const outro = porChave.get(linha.impressao)?.shift();
    if (!outro) return;
    usados.add(outro.id);
    resultado[i] = { situacao: concilia(outro) ? "conciliada" : "repetida", casouCom: outro.id };
  });

  // 3. Possíveis repetidos: mesmo valor, vivo, a ±1 dia, o mais perto primeiro
  const vivos = daConta.filter((e) => !e.naLixeira);
  return linhas.map((linha, i) => {
    const ja = resultado[i];
    if (ja) return ja;
    let perto: LancamentoDaConta | null = null;
    let distancia = 2;
    for (const e of vivos) {
      if (usados.has(e.id) || e.valorCentavos !== linha.valorCentavos) continue;
      const d = Math.abs(diasEntre(e.data, linha.data));
      if (d <= 1 && d < distancia) {
        perto = e;
        distancia = d;
      }
    }
    if (!perto) return { situacao: "nova", casouCom: null };
    usados.add(perto.id);
    return { situacao: "possivel_repetida", casouCom: perto.id };
  });
}
