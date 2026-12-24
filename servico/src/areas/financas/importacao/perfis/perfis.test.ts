import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { migrar } from "../../../../banco/migracoes.ts";
import { MIGRACOES } from "../../../../migracoes/index.ts";
import { detectarCsv, lerCsv, MapeamentoCsv } from "../csv.ts";
import { contaExternaDoExtrato } from "../importacao.ts";
import { lerOfx, type TransacaoOfx } from "../ofx.ts";
import { PerfisCsv } from "../perfis-csv.ts";
import {
  colunasDoPerfil,
  PERFIS_DE_FABRICA,
  sqlPerfilDeFabrica,
  type PerfilCsvDeFabrica,
  type PerfilDeFabrica,
  type PerfilOfxDeFabrica,
} from "./index.ts";
import { INTER_CONTA_CSV, INTER_CONTA_OFX } from "./inter-conta.ts";
import { NUBANK_CARTAO_CSV, NUBANK_CARTAO_OFX } from "./nubank-cartao.ts";
import { NUBANK_CONTA_CSV, NUBANK_CONTA_OFX } from "./nubank-conta.ts";

/** Os extratos reais, anonimizados: nomes, documentos, contas e valores trocados, o resto byte a byte. */
const fixture = (nome: string) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/${nome}`, import.meta.url)));

const INTER = {
  novembro: "inter-conta-2026-11-25-Extrato-27-10-2026-a-25-11-2026",
  dezembro: "inter-conta-2026-12-01-Extrato-01-11-2026-a-01-12-2026",
};
const NUBANK_CONTA = {
  dia18: "nubank-conta-2026-11-18-NU_842130796_01NOV2026_17NOV2026",
  dia25: "nubank-conta-2026-11-25-NU_842130796_01NOV2026_24NOV2026",
};
const NUBANK_CARTAO_OFX_ARQUIVOS = [
  "nubank-cartao-2026-11-18-Nubank_2026-12-19.ofx",
  "nubank-cartao-2026-11-25-Nubank_2026-12-19.ofx",
  "nubank-cartao-2026-11-25-Nubank_2027-01-19.ofx",
  "nubank-cartao-2026-11-25-Nubank_2027-03-19.ofx",
  "nubank-cartao-2026-12-01-Nubank_2026-12-19.ofx",
  "nubank-cartao-2026-12-14-Nubank_2026-12-19.ofx",
];

/** Cada perfil e os arquivos reais que ele lê. */
const ARQUIVOS: readonly [PerfilDeFabrica, readonly string[]][] = [
  [INTER_CONTA_OFX, [`${INTER.novembro}-OFX.ofx`, `${INTER.dezembro}-OFX.ofx`]],
  [INTER_CONTA_CSV, [`${INTER.novembro}-CSV.csv`, `${INTER.dezembro}-CSV.csv`]],
  [NUBANK_CARTAO_OFX, NUBANK_CARTAO_OFX_ARQUIVOS],
  [NUBANK_CARTAO_CSV, ["nubank-cartao-2026-11-25-Nubank_2027-02-19.csv"]],
  [NUBANK_CONTA_OFX, [`${NUBANK_CONTA.dia18}.ofx`, `${NUBANK_CONTA.dia25}.ofx`]],
  [NUBANK_CONTA_CSV, [`${NUBANK_CONTA.dia18}.csv`, `${NUBANK_CONTA.dia25}.csv`]],
];

const ofxDe = ARQUIVOS.filter((a): a is [PerfilOfxDeFabrica, readonly string[]] => a[0].formato === "ofx");
const csvDe = ARQUIVOS.filter((a): a is [PerfilCsvDeFabrica, readonly string[]] => a[0].formato === "csv");

function banco(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  migrar(db, MIGRACOES);
  return db;
}

/** As transações de um arquivo como multiconjunto de data e valor, para comparar CSV e OFX. */
const chaves = (lista: readonly { data: string; valor: number }[]) =>
  lista.map((t) => `${t.data} ${t.valor}`).sort();

const doOfx = (nome: string) => lerOfx(fixture(nome)).extratos.flatMap((e) => e.transacoes);

describe("perfis de fábrica", () => {
  test("um arquivo por banco e tipo, ids únicos, todo perfil com arquivo real", () => {
    expect(new Set(PERFIS_DE_FABRICA.map((p) => p.id)).size).toBe(PERFIS_DE_FABRICA.length);
    expect(ARQUIVOS.map(([p]) => p.id).sort()).toEqual(PERFIS_DE_FABRICA.map((p) => p.id).sort());
    for (const p of PERFIS_DE_FABRICA)
      expect(p.id).toBe(`${p.banco.toLowerCase()}-${p.tipoConta}-${p.formato}`);
    // O mapeamento do CSV já vem inteiro: o que o schema completaria fica escrito no perfil.
    for (const [p] of csvDe) expect(MapeamentoCsv.parse(p.mapeamento)).toEqual(p.mapeamento);
  });

  test.each(ofxDe)("OFX %s: a versão, a codificação e a assinatura do arquivo real", (perfil, arquivos) => {
    for (const nome of arquivos) {
      const lido = lerOfx(fixture(nome));
      expect(lido, nome).toMatchObject({
        versao: perfil.versaoOfx,
        codificacao: perfil.codificacao,
        organizacao: perfil.assinatura.org,
        fid: perfil.assinatura.fid,
      });
      expect(lido.extratos.length).toBe(1);
      for (const e of lido.extratos) {
        expect(e).toMatchObject({ tipo: perfil.tipoConta, banco: perfil.assinatura.bankid, moeda: "BRL" });
        expect(e.transacoes.length).toBeGreaterThan(0);
      }
    }
  });

  test.each(csvDe)("CSV %s: reconhecido pelo cabeçalho e lido sem linha recusada", (perfil, arquivos) => {
    const perfis = new PerfisCsv(banco());
    const outroTipo = perfil.tipoConta === "conta" ? "cartao" : "conta";
    for (const nome of arquivos) {
      const bytes = fixture(nome);
      const deteccao = detectarCsv(bytes);
      expect(perfis.reconhecer(deteccao.cabecalho, perfil.tipoConta)?.id, nome).toBe(perfil.id);
      expect(perfis.reconhecer(deteccao.cabecalho, outroTipo)).toBeNull();
      const lido = lerCsv(bytes, perfil.mapeamento, perfil);
      expect(lido.recusadas, nome).toEqual([]);
      expect(lido.linhas.length).toBe(deteccao.totalLinhas);
    }
  });
});

describe("os arquivos reais de cada banco", () => {
  test("Inter: o CSV, com quatro linhas antes dos títulos e milhar, dá as mesmas datas e valores do OFX", () => {
    for (const exportacao of [INTER.novembro, INTER.dezembro]) {
      const csv = fixture(`${exportacao}-CSV.csv`);
      const deteccao = detectarCsv(csv);
      expect(deteccao).toMatchObject({ separador: ";", pularLinhas: 4, formatoDecimal: "," });
      const lido = lerCsv(csv, INTER_CONTA_CSV.mapeamento, INTER_CONTA_CSV);
      const ofx = doOfx(`${exportacao}-OFX.ofx`);
      expect(chaves(lido.linhas.map((l) => ({ data: l.data, valor: l.valorCentavos })))).toEqual(chaves(ofx));
      // Valor com milhar ("1.420,00") lido inteiro, e o "Pix enviado " do banco com o espaço.
      expect(lido.linhas.some((l) => Math.abs(l.valorCentavos) >= 100_000)).toBe(true);
      expect(lido.linhas.some((l) => l.descricao.startsWith("Pix enviado "))).toBe(true);
    }
  });

  test("Inter: OFX com data sem hora, cidade colada no NAME e FITID igual entre exportações", () => {
    const novembro = doOfx(`${INTER.novembro}-OFX.ofx`);
    const dezembro = doOfx(`${INTER.dezembro}-OFX.ofx`);
    expect(novembro.every((t) => /^\d{4}-\d{2}-\d{2}$/.test(t.data))).toBe(true);
    expect(novembro.some((t) => /\S {2,}\S+ {2,}Bra$/.test(t.nome ?? ""))).toBe(true);
    const porFitid = new Map(novembro.map((t) => [t.fitid, t]));
    const nosDois = dezembro.filter((t) => porFitid.has(t.fitid));
    expect(nosDois.length).toBe(79);
    for (const t of nosDois) {
      expect(porFitid.get(t.fitid)).toMatchObject({ data: t.data, valor: t.valor });
    }
  });

  test("Nubank conta: o CSV traz o mesmo identificador, data e valor do OFX", () => {
    for (const exportacao of [NUBANK_CONTA.dia18, NUBANK_CONTA.dia25]) {
      const lido = lerCsv(fixture(`${exportacao}.csv`), NUBANK_CONTA_CSV.mapeamento, NUBANK_CONTA_CSV);
      const ofx = doOfx(`${exportacao}.ofx`);
      expect(lido.linhas.map((l) => [l.idExterno, l.data, l.valorCentavos])).toEqual(
        ofx.map((t) => [t.fitid, t.data, t.valor]),
      );
    }
  });

  test("Nubank cartão: sem BANKID, ACCTID em UUID, e a conta externa fica tipo, nada e o final", () => {
    const [extrato] = lerOfx(fixture(NUBANK_CARTAO_OFX_ARQUIVOS[0] as string)).extratos;
    expect(extrato?.banco).toBeNull();
    expect(extrato?.conta).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    const externa = contaExternaDoExtrato(extrato!);
    expect(externa).toBe(`cartao::${extrato!.conta.slice(-4)}`);
  });

  test("Nubank cartão: o FITID é da compra, repetido em lançamentos distintos do mesmo arquivo", () => {
    const transacoes = doOfx("nubank-cartao-2026-12-14-Nubank_2026-12-19.ofx");
    const porFitid = new Map<string | null, TransacaoOfx[]>();
    for (const t of transacoes) porFitid.set(t.fitid, [...(porFitid.get(t.fitid) ?? []), t]);
    const memos = (lista: TransacaoOfx[] | undefined) => (lista ?? []).map((t) => t.memo ?? "");
    // Juros, IOF e o valor pendente do rotativo.
    const rotativo = [...porFitid.values()].find((l) => l.length === 3);
    expect(
      memos(rotativo)
        .map((m) => m.split(" ")[0])
        .sort(),
    ).toEqual(["IOF", "Juros", "Valor"]);
    // A parcela e o estorno dela: valores de sinais opostos.
    const estorno = [...porFitid.values()].find((l) => memos(l).some((m) => m.startsWith("Estorno")));
    expect(estorno?.length).toBe(2);
    expect(estorno?.map((t) => Math.sign(t.valor)).sort()).toEqual([-1, 1]);
  });

  test("Nubank cartão: entre exportações, o mesmo FITID muda de data e o estorno muda de texto", () => {
    const dia01 = doOfx("nubank-cartao-2026-12-01-Nubank_2026-12-19.ofx");
    const dia14 = doOfx("nubank-cartao-2026-12-14-Nubank_2026-12-19.ofx");
    const mudou = dia01.filter((a) =>
      dia14.some((b) => b.fitid === a.fitid && b.valor === a.valor && b.data !== a.data),
    );
    expect(mudou.map((t) => t.data)).toEqual(["2026-12-01"]);
    expect(dia14.find((b) => b.fitid === mudou[0]?.fitid)?.data).toBe("2026-12-02");
    const estorno = (lista: TransacaoOfx[]) => lista.find((t) => t.memo?.startsWith("Estorno"));
    expect(estorno(dia01)?.fitid).toBe(estorno(dia14)?.fitid);
    expect(estorno(dia01)?.memo).not.toBe(estorno(dia14)?.memo);
  });

  test("Nubank cartão: a parcela do mês seguinte tem o FITID e o valor da anterior", () => {
    const dezembro = doOfx("nubank-cartao-2026-11-25-Nubank_2026-12-19.ofx");
    const janeiro = doOfx("nubank-cartao-2026-11-25-Nubank_2027-01-19.ofx");
    for (const t of janeiro) {
      const anterior = dezembro.find((d) => d.fitid === t.fitid);
      expect(anterior?.valor).toBe(t.valor);
      expect(anterior !== undefined && anterior.data < t.data).toBe(true);
    }
  });

  test("Nubank cartão: no CSV a compra vem positiva e entra como saída, como no OFX", () => {
    const lido = lerCsv(
      fixture("nubank-cartao-2026-11-25-Nubank_2027-02-19.csv"),
      NUBANK_CARTAO_CSV.mapeamento,
      NUBANK_CARTAO_CSV,
    );
    const janeiro = doOfx("nubank-cartao-2026-11-25-Nubank_2027-01-19.ofx");
    expect(lido.linhas.length).toBe(3);
    for (const l of lido.linhas) {
      const [, compra, parcela = 0, de] = /^(.*) - Parcela (\d+)\/(\d+)$/.exec(l.descricao) ?? [];
      const anterior = janeiro.find((t) => t.memo === `${compra} - Parcela ${Number(parcela) - 1}/${de}`);
      expect(anterior, l.descricao).toBeDefined();
      expect(l.valorCentavos).toBe(anterior?.valor);
      expect(l.valorCentavos).toBeLessThan(0);
    }
  });
});

describe("sqlPerfilDeFabrica", () => {
  const novaVersao: PerfilCsvDeFabrica = {
    ...INTER_CONTA_CSV,
    versao: 2,
    mapeamento: { ...INTER_CONTA_CSV.mapeamento, descricao: [2, 1] },
  };
  const outraNova: PerfilCsvDeFabrica = {
    ...NUBANK_CONTA_CSV,
    versao: 2,
    mapeamento: { ...NUBANK_CONTA_CSV.mapeamento, descricao: [3, 2] },
  };
  const ler = (db: DatabaseSync, id: string) =>
    db
      .prepare(
        "SELECT banco, tipo_conta, formato, mapeamento, separador, formato_data, formato_decimal, codificacao FROM perfis_importacao WHERE id = ?",
      )
      .get(id) as unknown as Record<string, string | null>;
  const comoNoCodigo = (p: PerfilDeFabrica) => ({ ...colunasDoPerfil(p) });

  test("troca o perfil ainda igual ao de fábrica e deixa como está o que o usuário mudou", () => {
    const db = banco();
    // O usuário mudou o perfil do Nubank conta (o separador): a versão nova não passa por cima.
    db.prepare("UPDATE perfis_importacao SET separador = ';' WHERE id = 'nubank-conta-csv'").run();
    const mudado = ler(db, "nubank-conta-csv");
    db.exec(sqlPerfilDeFabrica(INTER_CONTA_CSV, novaVersao));
    db.exec(sqlPerfilDeFabrica(NUBANK_CONTA_CSV, outraNova));

    const inter = ler(db, "inter-conta-csv");
    expect({ ...inter, mapeamento: JSON.parse(inter.mapeamento as string) }).toEqual({
      ...comoNoCodigo(novaVersao),
      mapeamento: JSON.parse(colunasDoPerfil(novaVersao).mapeamento),
    });
    expect(ler(db, "nubank-conta-csv")).toEqual(mudado);
    // De novo não muda nada: a linha já não é a de antes.
    const depois = ler(db, "inter-conta-csv");
    db.exec(sqlPerfilDeFabrica(INTER_CONTA_CSV, novaVersao));
    expect(ler(db, "inter-conta-csv")).toEqual(depois);
  });

  test("recusa versão que não sobe e perfis diferentes", () => {
    expect(() => sqlPerfilDeFabrica(INTER_CONTA_CSV, INTER_CONTA_CSV)).toThrow(/versão/);
    expect(() => sqlPerfilDeFabrica(INTER_CONTA_CSV, outraNova)).toThrow(/diferentes/);
  });
});
