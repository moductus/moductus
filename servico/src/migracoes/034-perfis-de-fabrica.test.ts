import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { colunasDoPerfil, PERFIS_DE_FABRICA } from "../areas/financas/importacao/perfis/index.ts";
import { migrar } from "../banco/migracoes.ts";
import { MIGRACOES } from "./index.ts";

function banco(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrar(db, MIGRACOES);
  return db;
}

describe("migração perfis-de-fabrica", () => {
  test("um banco novo, com todas as migrações, tem os perfis de fábrica exatamente como estão no código", () => {
    const linhas = banco()
      .prepare(
        `SELECT id, banco, tipo_conta, formato, mapeamento, separador, formato_data, formato_decimal,
                codificacao, de_fabrica, origem, apagado_em
           FROM perfis_importacao ORDER BY id`,
      )
      .all() as unknown as Record<string, unknown>[];
    const esperado = PERFIS_DE_FABRICA.map((p) => ({ id: p.id, ...colunasDoPerfil(p) })).sort((a, b) =>
      a.id.localeCompare(b.id),
    );
    expect(linhas.map((l) => ({ ...l, mapeamento: JSON.parse(l.mapeamento as string) }))).toEqual(
      esperado.map((p) => ({
        ...p,
        mapeamento: JSON.parse(p.mapeamento),
        de_fabrica: 1,
        origem: "usuario",
        apagado_em: null,
      })),
    );
  });
});
