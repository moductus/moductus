import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { DE_FABRICA } from "../agentes/de-fabrica.ts";
import { migrar } from "../banco/migracoes.ts";
import { MIGRACOES } from "./index.ts";

// Pela posição do nome, para o teste não mudar se a migração for renumerada.
const posicao = MIGRACOES.findIndex((m) => m.nome === "tula-de-fabrica");

const daTula = (db: DatabaseSync) =>
  db.prepare("SELECT instrucoes, ferramentas FROM agentes WHERE id = 'tula'").get() as {
    instrucoes: string;
    ferramentas: string;
  };

describe("migração tula-de-fabrica", () => {
  test("a Tula como veio de fábrica ganha as instruções das ferramentas; as ferramentas já as cobrem", () => {
    const db = new DatabaseSync(":memory:");
    migrar(db, MIGRACOES.slice(0, posicao));
    const antes = daTula(db);
    migrar(db, MIGRACOES);
    const depois = daTula(db);
    expect(depois.instrucoes).toBe(DE_FABRICA.tula.instrucoes);
    expect(depois.instrucoes).not.toBe(antes.instrucoes);
    expect(depois.instrucoes).toContain("recusa numa frase");
    expect(JSON.parse(depois.ferramentas)).toEqual(DE_FABRICA.tula.ferramentas);
  });

  test("a Tula que você personalizou fica como você deixou", () => {
    const db = new DatabaseSync(":memory:");
    migrar(db, MIGRACOES.slice(0, posicao));
    db.prepare("UPDATE agentes SET instrucoes = ? WHERE id = 'tula'").run("Fale só em tópicos.");
    migrar(db, MIGRACOES);
    expect(daTula(db).instrucoes).toBe("Fale só em tópicos.");
  });
});
