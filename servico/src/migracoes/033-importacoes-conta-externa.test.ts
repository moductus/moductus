import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { migrar } from "../banco/migracoes.ts";
import { MIGRACOES } from "./index.ts";

// Pela posição do nome, para o teste não mudar se a migração for renumerada.
const posicao = MIGRACOES.findIndex((m) => m.nome === "importacoes-conta-externa");
const HASH = "a".repeat(64);

function banco(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrar(db, MIGRACOES);
  db.exec("INSERT INTO contas (id, nome, tipo) VALUES ('c1', 'Itaú', 'corrente')");
  return db;
}

function importacao(db: DatabaseSync, id: string, colunas: Record<string, string | null> = {}) {
  const nomes = [
    "id",
    "conta_id",
    "arquivo_nome",
    "arquivo_hash",
    "formato",
    "estado",
    ...Object.keys(colunas),
  ];
  const valores = [id, "c1", "extrato.ofx", HASH, "ofx", "concluida", ...Object.values(colunas)];
  db.prepare(`INSERT INTO importacoes (${nomes.join(", ")}) VALUES (${nomes.map(() => "?").join(", ")})`).run(
    ...valores,
  );
}

describe("migração importacoes-conta-externa", () => {
  test("a importação que já existia fica sem conta externa e sem conciliados", () => {
    const db = new DatabaseSync(":memory:");
    migrar(db, MIGRACOES.slice(0, posicao));
    db.exec("INSERT INTO contas (id, nome, tipo) VALUES ('c1', 'Itaú', 'corrente')");
    importacao(db, "antiga");
    migrar(db, MIGRACOES);
    expect(db.prepare("SELECT conta_externa, conciliados FROM importacoes").get()).toEqual({
      conta_externa: null,
      conciliados: "[]",
    });
  });

  test("conta externa é tipo, banco e final, nunca o número inteiro; conciliados é uma lista JSON", () => {
    const db = banco();
    importacao(db, "i1", {
      conta_externa: "conta:0341:7890",
      conciliados: '[{"id":"l1","descricaoOriginal":null}]',
    });
    importacao(db, "i2", { conta_externa: "cartao::4444" });
    expect(() => importacao(db, "i3", { conta_externa: "56789-0" })).toThrow(/CHECK/);
    expect(() => importacao(db, "i4", { conta_externa: "conta:0341:" })).toThrow(/CHECK/);
    expect(() => importacao(db, "i5", { conta_externa: `conta:${"9".repeat(60)}:1` })).toThrow(/CHECK/);
    expect(() => importacao(db, "i6", { conciliados: "{}" })).toThrow(/CHECK/);
    expect(() => importacao(db, "i7", { conciliados: "não é json" })).toThrow(/CHECK/);
  });
});
