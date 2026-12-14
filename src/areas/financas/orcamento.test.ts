import type { Categoria, LinhaOrcamento, OrcamentoMes, ResumoMes } from "@moductus/contrato";
import { describe, expect, it } from "vitest";
import {
  diasQueFaltam,
  linhasDaTela,
  listaDeNomes,
  mudancaDaSituacao,
  previaDoRemanejar,
  semLimite,
  situacaoCom,
  sugestaoDeRemanejar,
  tomDoOrcamento,
  valorDoAlerta,
} from "./orcamento.ts";

const INSTANTE = "2026-11-01T12:00:00.000Z";
const categoria = (id: string, nome: string, extra: Partial<Categoria> = {}): Categoria => ({
  id,
  nome,
  categoriaPaiId: null,
  tipo: "gasto",
  cor: null,
  arquivada: false,
  origem: "usuario",
  agenteId: null,
  execucaoId: null,
  criadoEm: INSTANTE,
  atualizadoEm: INSTANTE,
  ...extra,
});

const CATEGORIAS = [
  categoria("casa", "Casa", { cor: "areia" }),
  categoria("mercado", "Mercado", { categoriaPaiId: "casa" }),
  categoria("contas", "Contas", { categoriaPaiId: "casa" }),
  categoria("lazer", "Lazer"),
  categoria("saude", "Saúde"),
  categoria("pets", "Pets"),
  categoria("vet", "Veterinário", { categoriaPaiId: "pets" }),
];

const linha = (categoriaId: string, limite: number, gasto: number, extra: Partial<LinhaOrcamento> = {}) => {
  const percentual = Math.round((gasto * 100) / limite);
  return {
    orcamentoId: `o-${categoriaId}`,
    categoriaId,
    doMes: false,
    limiteCentavos: limite,
    alertaPercentual: 80,
    gastoCentavos: gasto,
    percentual,
    sobraCentavos: limite - gasto,
    situacao: gasto > limite ? "estourado" : percentual >= 80 ? "alerta" : "ok",
    semana: null,
    ...extra,
  } satisfies LinhaOrcamento;
};

const mesCom = (linhas: LinhaOrcamento[]): OrcamentoMes => ({
  mes: "2026-11",
  linhas,
  limiteCentavos: 0,
  gastoCentavos: 0,
  semana: null,
});

describe("orçamento na tela", () => {
  it("a mãe sem limite aparece somando as filhas com limite, sem se editar", () => {
    const linhas = linhasDaTela(
      mesCom([
        linha("mercado", 60_000, 68_000),
        linha("contas", 70_000, 64_000),
        linha("lazer", 30_000, 16_000),
      ]),
      CATEGORIAS,
    );
    expect(linhas.map((l) => [l.nome, l.filha, l.linha === null])).toEqual([
      ["Casa", false, true],
      ["Mercado", true, false],
      ["Contas", true, false],
      ["Lazer", false, false],
    ]);
    expect(linhas[0]).toMatchObject({
      limiteCentavos: 130_000,
      gastoCentavos: 132_000,
      situacao: "estourado",
      estado: { tipo: "passou", centavos: 2_000 },
    });
    // A filha herda a cor da mãe, e o nome completo vai para o rótulo.
    expect(linhas[1]).toMatchObject({ cor: "areia", nomeCompleto: "Casa › Mercado" });
    expect(linhas[1]?.estado).toEqual({ tipo: "passou", centavos: 8_000 });
    expect(linhas[3]?.estado).toEqual({ tipo: "sobram", centavos: 14_000 });
  });

  it("o limite cheio é “no limite”, e o alerta diz o percentual e onde avisa", () => {
    const [cheio, perto] = linhasDaTela(
      mesCom([linha("lazer", 30_000, 30_000), linha("saude", 25_000, 22_500)]),
      CATEGORIAS,
    );
    expect(cheio?.estado).toEqual({ tipo: "no-limite" });
    expect(perto?.estado).toEqual({ tipo: "alerta", percentual: 90, alerta: 80 });
  });

  it("fora do orçamento: a mãe sem nenhum limite entra inteira; com filha com limite, só o resto", () => {
    const resumo = {
      porCategoria: [
        { categoriaId: "casa", gastoCentavos: 90_000, lancamentos: 9 },
        { categoriaId: "mercado", gastoCentavos: 68_000, lancamentos: 6 },
        { categoriaId: "contas", gastoCentavos: 12_000, lancamentos: 1 },
        { categoriaId: "pets", gastoCentavos: 12_100, lancamentos: 2 },
        { categoriaId: "vet", gastoCentavos: 10_000, lancamentos: 1 },
      ],
    } as unknown as ResumoMes;
    const sem = semLimite(mesCom([linha("mercado", 60_000, 68_000)]), CATEGORIAS, resumo);
    // Contas (sem limite, filha de Casa), o que foi direto em Casa e Pets com o Veterinário dentro.
    expect(sem).toEqual({
      nomes: ["Casa › Contas", "Casa", "Pets"],
      gastoCentavos: 12_000 + 10_000 + 12_100,
    });
    expect(listaDeNomes(sem.nomes)).toBe("Casa › Contas, Casa e Pets");
  });
});

describe("sugestão de remanejar", () => {
  it("a que mais passou recebe o que passou, da que mais sobra quando a sobra cobre", () => {
    const sugestao = sugestaoDeRemanejar(
      mesCom([
        linha("mercado", 60_000, 68_000),
        linha("contas", 70_000, 64_000),
        linha("lazer", 30_000, 16_000),
        linha("saude", 25_000, 14_100),
      ]),
      CATEGORIAS,
    );
    expect(sugestao).toEqual({
      pedido: { deCategoriaId: "lazer", paraCategoriaId: "mercado", mes: "2026-11", valorCentavos: 8_000 },
      passouCentavos: 8_000,
      sobraCentavos: 14_000,
    });
  });

  it("nada quando nenhuma sobra cobre, e nunca entre mãe e filha nem com a filha cuja mãe tem limite", () => {
    expect(
      sugestaoDeRemanejar(
        mesCom([linha("mercado", 60_000, 68_000), linha("lazer", 30_000, 25_000)]),
        CATEGORIAS,
      ),
    ).toBeNull();
    // Casa tem limite: Mercado já conta nele e não entra; e Casa não recebe da própria filha.
    expect(
      sugestaoDeRemanejar(
        mesCom([
          linha("casa", 100_000, 110_000),
          linha("mercado", 60_000, 10_000),
          linha("lazer", 30_000, 29_000),
        ]),
        CATEGORIAS,
      ),
    ).toBeNull();
  });
});

describe("mudar um limite", () => {
  it("o alerta no centavo e o que muda na situação", () => {
    expect(valorDoAlerta(45_000, 80)).toBe(36_000);
    // Como o serviço: o percentual que aparece na tela (79,6% vira 80%) já é o alerta.
    expect(situacaoCom(35_800, 45_000, 80)).toBe("alerta");
    expect(situacaoCom(35_700, 45_000, 80)).toBe("ok");
    expect(situacaoCom(35_800, 40_000, 80)).toBe("alerta");
    expect(situacaoCom(35_800, 30_000, 80)).toBe("estourado");
    expect(mudancaDaSituacao("alerta", "ok")).toBe("sai do aviso");
    expect(mudancaDaSituacao("ok", "alerta")).toBe("entra no aviso");
    expect(mudancaDaSituacao("ok", "estourado")).toBe("passa do limite");
    expect(mudancaDaSituacao("ok", "ok")).toBeNull();
  });

  it("a cor da barra: o gasto igual ao limite é neutro, na tabela e no painel", () => {
    expect(tomDoOrcamento("alerta", 150_000, 150_000)).toBe("neutro");
    expect(tomDoOrcamento("alerta", 64_000, 70_000)).toBe("aviso");
    expect(tomDoOrcamento("estourado", 68_000, 60_000)).toBe("perigo");
    expect(tomDoOrcamento("ok", 0, 0)).toBe("sucesso");
  });

  it("a prévia do remanejar nunca deixa limite negativo, e o destino sem limite começa sem", () => {
    expect(previaDoRemanejar(30_000, 60_000, 8_000)).toEqual({
      deAntes: 30_000,
      deDepois: 22_000,
      paraAntes: 60_000,
      paraDepois: 68_000,
    });
    expect(previaDoRemanejar(30_000, null, 30_000)).toEqual({
      deAntes: 30_000,
      deDepois: 0,
      paraAntes: null,
      paraDepois: 30_000,
    });
    expect(previaDoRemanejar(30_000, null, 30_001)).toBeNull();
    expect(previaDoRemanejar(30_000, null, 0)).toBeNull();
  });

  it("os dias que faltam no mês, em mês de 30, 31 e fevereiro", () => {
    expect(diasQueFaltam("2026-11-21")).toBe(9);
    expect(diasQueFaltam("2026-12-31")).toBe(0);
    expect(diasQueFaltam("2028-02-01")).toBe(28);
  });
});
