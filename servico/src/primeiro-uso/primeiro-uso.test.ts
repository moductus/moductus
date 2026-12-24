import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { EstadoPrimeiroUso } from "@moductus/contrato";
import { afterEach, describe, expect, test } from "vitest";
import { abrirBanco } from "../banco/conexao.ts";
import { migrar } from "../banco/migracoes.ts";
import { MIGRACOES } from "../migracoes/index.ts";
import { RepositorioPrimeiroUso, ServicoPrimeiroUso } from "./primeiro-uso.ts";

const pastas: string[] = [];
const bancos: DatabaseSync[] = [];
afterEach(() => {
  for (const db of bancos.splice(0)) if (db.isOpen) db.close();
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true });
});

function novaPasta() {
  const pasta = mkdtempSync(join(tmpdir(), "moductus-primeiro-uso-"));
  pastas.push(pasta);
  return pasta;
}

function montar(pasta = novaPasta()) {
  const db = abrirBanco(pasta, { duravel: false });
  bancos.push(db);
  const eventos: EstadoPrimeiroUso[] = [];
  const servico = new ServicoPrimeiroUso(new RepositorioPrimeiroUso(db), (e) => eventos.push(e));
  return { servico, eventos, db, pasta };
}

describe("primeiro uso", () => {
  test("banco novo: configuração pendente, todos os passos e missões pendentes", () => {
    const estado = montar().servico.obter();
    expect(estado.concluido).toBe(false);
    expect(estado.concluidoEm).toBeNull();
    expect(Object.values(estado.passos)).toEqual(Array(5).fill("pendente"));
    expect(Object.values(estado.missoes)).toEqual(Array(5).fill("pendente"));
    expect(estado.tutorial).toBe("pendente");
  });

  test("concluir grava como cada passo terminou, avisa e sobrevive a reabrir o banco", () => {
    const primeiro = montar();
    const estado = primeiro.servico.concluir({
      passos: {
        "boas-vindas": "feito",
        "tema-dock": "feito",
        modelo: "pulado",
        time: "feito",
        conexoes: "feito",
      },
    });
    expect(estado.concluido).toBe(true);
    expect(estado.concluidoEm).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(estado.passos.modelo).toBe("pulado");
    expect(primeiro.eventos.at(-1)).toEqual(estado);
    primeiro.db.close();

    const depois = montar(primeiro.pasta).servico.obter();
    expect(depois).toEqual(estado);
  });

  test("pular a configuração no meio: o que não foi visto conta como pulado, e conclui", () => {
    const { servico } = montar();
    const estado = servico.concluir({ passos: { "boas-vindas": "feito" } });
    expect(estado.concluido).toBe(true);
    expect(estado.passos).toEqual({
      "boas-vindas": "feito",
      "tema-dock": "pulado",
      modelo: "pulado",
      time: "pulado",
      conexoes: "pulado",
    });
  });

  test("passo fora do contrato é recusado e nada é gravado", () => {
    const { servico } = montar();
    expect(() => servico.concluir({ passos: { atalhos: "feito" } } as never)).toThrow();
    expect(() => servico.concluir({ passos: { modelo: "pendente" } } as never)).toThrow();
    expect(servico.obter().concluido).toBe(false);
  });

  test("tutorial: pular esconde, rever traz de volta; as quatro missões que valem o encerram", () => {
    const { servico } = montar();
    servico.concluir({ passos: {} });
    expect(servico.marcar({ alvo: "tutorial", estado: "pulado" }).tutorial).toBe("pulado");
    expect(servico.marcar({ alvo: "tutorial", estado: "pendente" }).tutorial).toBe("pendente");

    servico.marcar({ alvo: "missao", missao: "alba-lembrete", estado: "feito" });
    servico.marcar({ alvo: "missao", missao: "faina-aprovacao", estado: "feito" });
    servico.marcar({ alvo: "missao", missao: "nuno-sessao", estado: "feito" });
    // Com Finanças, a missão da Tula vale: sem ela, o tutorial segue aberto.
    expect(servico.obter().tutorial).toBe("pendente");
    const fim = servico.marcar({ alvo: "missao", missao: "tula-extrato", estado: "feito" });
    expect(fim.tutorial).toBe("feito");
    // A dos Downloads chega com Arquivos: pendente, não segura o fim.
    expect(fim.missoes["faina-downloads"]).toBe("pendente");
  });

  test("o lembrete da Alba fechando a última missão que vale encerra o tutorial", () => {
    const { servico, eventos } = montar();
    servico.concluir({ passos: {} });
    servico.marcar({ alvo: "missao", missao: "faina-aprovacao", estado: "feito" });
    servico.marcar({ alvo: "missao", missao: "tula-extrato", estado: "feito" });
    servico.sessaoDoClaudeCode();
    expect(servico.obter().tutorial).toBe("pendente");
    servico.lembretePedido();
    expect(servico.obter().tutorial).toBe("feito");
    expect(eventos.at(-1)!.tutorial).toBe("feito");
  });

  test("a primeira sessão do Claude Code faz a missão do Nuno; as seguintes não gravam nem avisam", () => {
    const { servico, eventos } = montar();
    servico.concluir({ passos: {} });
    const antes = eventos.length;
    servico.sessaoDoClaudeCode();
    expect(servico.obter().missoes["nuno-sessao"]).toBe("feito");
    expect(eventos).toHaveLength(antes + 1);
    expect(eventos.at(-1)!.missoes["nuno-sessao"]).toBe("feito");
    servico.sessaoDoClaudeCode();
    servico.sessaoDoClaudeCode();
    expect(eventos).toHaveLength(antes + 1);
    // Voltou a pendente: a próxima sessão faz a missão de novo.
    servico.marcar({ alvo: "missao", missao: "nuno-sessao", estado: "pendente" });
    servico.sessaoDoClaudeCode();
    expect(servico.obter().missoes["nuno-sessao"]).toBe("feito");
  });

  test("missão do Nuno já feita antes de reiniciar: a sessão não grava de novo", () => {
    const primeiro = montar();
    primeiro.servico.marcar({ alvo: "missao", missao: "nuno-sessao", estado: "feito" });
    primeiro.db.close();
    const depois = montar(primeiro.pasta);
    depois.servico.sessaoDoClaudeCode();
    expect(depois.eventos).toHaveLength(0);
    expect(depois.servico.obter().missoes["nuno-sessao"]).toBe("feito");
  });

  test("o primeiro lembrete pedido faz a missão da Alba; pulada, continua pulada", () => {
    const { servico, eventos } = montar();
    servico.lembretePedido();
    expect(servico.obter().missoes["alba-lembrete"]).toBe("feito");
    expect(eventos).toHaveLength(1);
    servico.lembretePedido();
    expect(eventos).toHaveLength(1);

    const outro = montar();
    outro.servico.marcar({ alvo: "missao", missao: "alba-lembrete", estado: "pulado" });
    outro.servico.lembretePedido();
    expect(outro.servico.obter().missoes["alba-lembrete"]).toBe("pulado");
    expect(outro.eventos).toHaveLength(1);
  });

  test("a primeira importação faz a missão da Tula e, sendo a última, encerra o tutorial", () => {
    const { servico, eventos } = montar();
    servico.concluir({ passos: {} });
    servico.lembretePedido();
    servico.marcar({ alvo: "missao", missao: "faina-aprovacao", estado: "feito" });
    servico.sessaoDoClaudeCode();
    expect(servico.obter().tutorial).toBe("pendente");
    const antes = eventos.length;
    servico.extratoImportado();
    expect(servico.obter().missoes["tula-extrato"]).toBe("feito");
    expect(servico.obter().tutorial).toBe("feito");
    expect(eventos).toHaveLength(antes + 1);
    // As importações seguintes não gravam nem avisam.
    servico.extratoImportado();
    expect(eventos).toHaveLength(antes + 1);

    const outro = montar();
    outro.servico.marcar({ alvo: "missao", missao: "tula-extrato", estado: "pulado" });
    outro.servico.extratoImportado();
    expect(outro.servico.obter().missoes["tula-extrato"]).toBe("pulado");
  });

  test("quem atualiza com preferências já gravadas não vê a configuração de novo", () => {
    const pasta = novaPasta();
    // Banco da versão anterior (só a migração 1), com uma preferência salva.
    const antigo = new DatabaseSync(join(pasta, "moductus.db"));
    migrar(antigo, MIGRACOES.slice(0, 1));
    antigo.prepare("INSERT INTO config (chave, valor) VALUES ('tema', '\"papel\"')").run();
    antigo.close();

    const estado = montar(pasta).servico.obter();
    expect(estado.concluido).toBe(true);
    expect(estado.tutorial).toBe("pendente");
  });

  test("banco da versão anterior sem preferências: primeiro uso aparece", () => {
    const pasta = novaPasta();
    const antigo = new DatabaseSync(join(pasta, "moductus.db"));
    migrar(antigo, MIGRACOES.slice(0, 1));
    antigo.close();
    expect(montar(pasta).servico.obter().concluido).toBe(false);
  });
});
