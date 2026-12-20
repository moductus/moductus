import { describe, expect, test } from "vitest";
import { conferirRepetidos, type LancamentoDaConta, type LinhaParaConferir } from "./repetidos.ts";

/** A chave é só um nome aqui: a `impressao` de verdade (SHA-256) é da importação. */
const linha = (
  impressao: string,
  data = "2026-10-01",
  valorCentavos = -100,
  idExterno: string | null = null,
  descricao = "LOJA",
) => ({ impressao, data, valorCentavos, idExterno, descricao }) satisfies LinhaParaConferir;

const lancamento = (
  id: string,
  impressao: string,
  campos: Partial<LancamentoDaConta> = {},
): LancamentoDaConta => ({
  id,
  impressao,
  data: "2026-10-01",
  valorCentavos: -100,
  idExterno: null,
  descricao: "LOJA",
  naLixeira: false,
  manual: false,
  conciliado: false,
  ...campos,
});

const situacoes = (r: ReturnType<typeof conferirRepetidos>) => r.map((c) => c.situacao);

describe("conferirRepetidos", () => {
  test("multiconjunto: o arquivo traz n, a conta tem m, entram n − m, sem depender da ordem", () => {
    const linhas = [linha("k"), linha("j"), linha("k"), linha("k")];
    const r = conferirRepetidos(linhas, [lancamento("a", "k"), lancamento("b", "k")], []);
    expect(situacoes(r)).toEqual(["repetida", "nova", "repetida", "nova"]);
    expect(r.map((c) => c.casouCom)).toEqual(["a", null, "b", null]);
  });

  test("a lixeira e a lápide contam como o que a conta já tem", () => {
    const r = conferirRepetidos(
      [linha("k"), linha("k"), linha("k")],
      [lancamento("a", "k", { naLixeira: true })],
      [{ id: "morto", impressao: "k", idExterno: null }],
    );
    expect(r).toEqual([
      { situacao: "repetida", casouCom: "a" },
      { situacao: "repetida", casouCom: "morto" },
      { situacao: "nova", casouCom: null },
    ]);
  });

  test("o feito à mão concilia, depois que os importados absorveram as suas", () => {
    const r = conferirRepetidos(
      [linha("k"), linha("k"), linha("k")],
      [lancamento("manual", "k", { manual: true }), lancamento("importado", "k")],
      [],
    );
    expect(r).toEqual([
      { situacao: "repetida", casouCom: "importado" },
      { situacao: "conciliada", casouCom: "manual" },
      { situacao: "nova", casouCom: null },
    ]);
  });

  test("manual já conciliado ou na lixeira não concilia de novo: é repetido", () => {
    const r = conferirRepetidos(
      [linha("k"), linha("k")],
      [
        lancamento("m1", "k", { manual: true, conciliado: true }),
        lancamento("m2", "k", { manual: true, naLixeira: true }),
      ],
      [],
    );
    expect(situacoes(r)).toEqual(["repetida", "repetida"]);
  });

  test("FITID: mesma chave é repetido; outra chave com o vivo é possível repetido; a lápide de outra chave não casa", () => {
    const r = conferirRepetidos(
      [
        linha("k", "2026-10-01", -100, "F1"),
        linha("x", "2026-10-01", -110, "F2"),
        linha("y", "2026-10-01", -120, "F3"),
      ],
      [
        lancamento("a", "k", { idExterno: "F1" }),
        lancamento("b", "z", { idExterno: "F2", valorCentavos: -105 }),
      ],
      [{ id: "morto", impressao: "w", idExterno: "F3" }],
    );
    expect(r).toEqual([
      { situacao: "repetida", casouCom: "a" },
      { situacao: "possivel_repetida", casouCom: "b" },
      { situacao: "nova", casouCom: null },
    ]);
  });

  test("FITID: a linha de mesma chave fica com o par, mesmo vindo depois da de outra chave", () => {
    const r = conferirRepetidos(
      [linha("k1", "2026-10-01", -100, "F1"), linha("k2", "2026-10-05", -200, "F1")],
      [lancamento("e1", "k2", { idExterno: "F1", data: "2026-10-05", valorCentavos: -200 })],
      [],
    );
    expect(r).toEqual([
      { situacao: "nova", casouCom: null },
      { situacao: "repetida", casouCom: "e1" },
    ]);
  });

  test("FITID com outra chave e o mesmo valor, a poucos dias: o banco mudou a data, é repetido", () => {
    const r = conferirRepetidos(
      [
        linha("k27", "2026-11-27", -3599, "GOOGLE"),
        linha("k07", "2026-12-07", -800, "CONV", "Conveniencia - Parcela 2/2"),
      ],
      [
        lancamento("google", "k24", { idExterno: "GOOGLE", data: "2026-11-24", valorCentavos: -3599 }),
        lancamento("conv", "k01", {
          idExterno: "CONV",
          data: "2026-12-01",
          valorCentavos: -800,
          descricao: "Conveniencia - Parcela 1/2",
        }),
      ],
      [],
    );
    // A três dias é a mesma; a seis, com outra descrição, não (nem o mesmo valor a ±1 dia).
    expect(r).toEqual([
      { situacao: "repetida", casouCom: "google" },
      { situacao: "nova", casouCom: null },
    ]);
    expect(
      conferirRepetidos(
        [linha("k06", "2026-12-06", -800, "CONV")],
        [lancamento("conv", "k01", { idExterno: "CONV", data: "2026-12-01", valorCentavos: -800 })],
        [],
      ),
    ).toEqual([{ situacao: "repetida", casouCom: "conv" }]);
    // Outro valor perto da data: o banco corrigiu o valor, você decide.
    expect(
      conferirRepetidos(
        [linha("k06", "2026-12-06", -850, "CONV")],
        [lancamento("conv", "k01", { idExterno: "CONV", data: "2026-12-01", valorCentavos: -800 })],
        [],
      ),
    ).toEqual([{ situacao: "possivel_repetida", casouCom: "conv" }]);
  });

  test("FITID da compra no Nubank cartão: a parcela do mês seguinte, o estorno e os juros são novos", () => {
    const parcela = lancamento("parcela-2", "p2", {
      idExterno: "COMPRA",
      data: "2026-11-01",
      valorCentavos: -3331,
      descricao: "Loja - Parcela 2/6",
    });
    const pendente = lancamento("pendente", "vp", {
      idExterno: "ROT",
      data: "2026-11-09",
      valorCentavos: -42821,
    });
    const r = conferirRepetidos(
      [
        linha("p3", "2026-12-15", -3331, "COMPRA", "Loja - Parcela 3/6"),
        linha("est", "2026-11-28", 6666, "COMPRA"),
        linha("juros", "2026-11-17", -1693, "ROT"),
      ],
      [parcela, pendente],
      [],
    );
    expect(situacoes(r)).toEqual(["nova", "nova", "nova"]);
  });

  test("a lápide não casa por FITID com outra chave: a parcela seguinte da compra apagada de vez é nova", () => {
    const lapide = { id: "parcela-2", impressao: "p2", idExterno: "COMPRA" };
    const r = conferirRepetidos(
      [
        linha("p3", "2026-12-01", -3331, "COMPRA", "Loja - Parcela 3/6"),
        linha("p2", "2026-11-01", -3331, "COMPRA"),
      ],
      [],
      [lapide],
    );
    // A mesma chave ainda casa com a lápide: a parcela apagada não volta.
    expect(r).toEqual([
      { situacao: "nova", casouCom: null },
      { situacao: "repetida", casouCom: "parcela-2" },
    ]);
  });

  test("outra chave na janela: o de mesmo valor primeiro, e a linha que sobra é nova", () => {
    const daConta = [
      lancamento("a", "ka", { idExterno: "F", data: "2026-10-01", valorCentavos: -100 }),
      lancamento("b", "kb", { idExterno: "F", data: "2026-10-01", valorCentavos: -200 }),
    ];
    const r = conferirRepetidos(
      [
        linha("kc", "2026-10-04", -300, "F"),
        linha("ka2", "2026-10-04", -100, "F"),
        linha("kb2", "2026-10-04", -200, "F"),
      ],
      daConta,
      [],
    );
    expect(r).toEqual([
      { situacao: "nova", casouCom: null },
      { situacao: "repetida", casouCom: "a" },
      { situacao: "repetida", casouCom: "b" },
    ]);
  });

  test("outra chave na janela: entre os de mesmo valor, o mais perto da data", () => {
    const daConta = [
      lancamento("longe", "k1", { idExterno: "F", data: "2026-10-01" }),
      lancamento("perto", "k2", { idExterno: "F", data: "2026-10-04" }),
    ];
    expect(conferirRepetidos([linha("k5", "2026-10-05", -100, "F")], daConta, [])).toEqual([
      { situacao: "repetida", casouCom: "perto" },
    ]);
  });

  test("fora da janela, FITID, valor e descrição iguais é possível repetido; descrição de outra parcela, nova", () => {
    const daConta = [
      lancamento("assinatura", "k1", {
        idExterno: "MES",
        data: "2026-10-01",
        valorCentavos: -3599,
        descricao: "Google  One",
      }),
      lancamento("parcela-2", "k2", {
        idExterno: "COMPRA",
        data: "2026-10-01",
        valorCentavos: -3331,
        descricao: "Loja - Parcela 2/10",
      }),
    ];
    const r = conferirRepetidos(
      [
        linha("k3", "2026-10-15", -3599, "MES", "GOOGLE ONE"),
        linha("k4", "2026-11-01", -3331, "COMPRA", "Loja - Parcela 3/10"),
      ],
      daConta,
      [],
    );
    expect(r).toEqual([
      { situacao: "possivel_repetida", casouCom: "assinatura" },
      { situacao: "nova", casouCom: null },
    ]);
  });

  test("o FITID nunca é a única regra: FITID novo com a chave que a conta tem é repetido", () => {
    const r = conferirRepetidos(
      [linha("k", "2026-10-01", -100, "NOVO")],
      [lancamento("a", "k", { idExterno: "VELHO" })],
      [],
    );
    expect(r).toEqual([{ situacao: "repetida", casouCom: "a" }]);
  });

  test("possível repetido: mesmo valor a ±1 dia, vivo, o mais perto, cada lançamento uma vez", () => {
    const daConta = [
      lancamento("ontem", "a", { data: "2026-10-09" }),
      lancamento("hoje-outro-valor", "b", { data: "2026-10-10", valorCentavos: -999 }),
      lancamento("longe", "c", { data: "2026-10-13" }),
      lancamento("lixeira", "d", { data: "2026-10-10", naLixeira: true }),
    ];
    const r = conferirRepetidos(
      [linha("k1", "2026-10-10"), linha("k2", "2026-10-10"), linha("k3", "2026-10-11")],
      daConta,
      [],
    );
    expect(r).toEqual([
      { situacao: "possivel_repetida", casouCom: "ontem" },
      { situacao: "nova", casouCom: null },
      { situacao: "nova", casouCom: null },
    ]);
  });

  test("a chave exata vence o FITID fraco: compra nova desloca o FITID posicional do Pix", () => {
    // Inter: FITID = data + 077 + posição no dia. O Pix entrou como ...0771; agora uma compra vem antes.
    const r = conferirRepetidos(
      [
        linha("compra", "2026-11-22", -5000, "202611220771", "Compra no debito"),
        linha("pix", "2026-11-22", -3000, "202611220772", "Pix enviado"),
      ],
      [lancamento("p", "pix", { data: "2026-11-22", valorCentavos: -3000, idExterno: "202611220771" })],
      [],
    );
    expect(r).toEqual([
      { situacao: "nova", casouCom: null },
      { situacao: "repetida", casouCom: "p" },
    ]);
  });

  test("estorno com o FITID da compra, a 3 dias, é novo com a compra viva ou na lixeira", () => {
    for (const naLixeira of [false, true]) {
      const r = conferirRepetidos(
        [linha("estorno", "2026-12-20", 10000, "COMPRA", "Estorno de compra")],
        [
          lancamento("c", "compra", {
            data: "2026-12-17",
            valorCentavos: -10000,
            idExterno: "COMPRA",
            naLixeira,
          }),
        ],
        [],
      );
      expect(r).toEqual([{ situacao: "nova", casouCom: null }]);
    }
  });
});
