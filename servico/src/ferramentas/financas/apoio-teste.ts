import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { ChamadaFerramenta, MudancaFinancas } from "@moductus/contrato";
import { expect } from "vitest";
import { RepositorioAgentes } from "../../agentes/agentes.ts";
import { RepositorioExecucoes, ServicoExecucoes } from "../../agentes/execucoes.ts";
import { Runtime } from "../../agentes/runtime.ts";
import { RepositorioMarcasDosVigias } from "../../agentes/vigias/marcas.ts";
import { TempoDoDia } from "../../areas/dia/tempo.ts";
import { RepositorioCategorias, ServicoCategorias } from "../../areas/financas/categorias.ts";
import { RepositorioContas, ServicoContas } from "../../areas/financas/contas.ts";
import { RepositorioDividas, ServicoDividas } from "../../areas/financas/dividas.ts";
import { RepositorioLancamentos, ServicoLancamentos } from "../../areas/financas/lancamentos.ts";
import { RepositorioOrcamento, ServicoOrcamento } from "../../areas/financas/orcamento.ts";
import { RepositorioPlanos, ServicoPlanos } from "../../areas/financas/planos.ts";
import { RepositorioRecorrencias, ServicoRecorrencias } from "../../areas/financas/recorrencias.ts";
import { ServicoRelatorios } from "../../areas/financas/relatorios.ts";
import { abrirBanco } from "../../banco/conexao.ts";
import { ProvedorFalso, roteiros, type PassoRoteiro } from "../../provedores/falso.ts";
import { RegistroProvedores } from "../../provedores/registro.ts";
import { Catalogo } from "../catalogo.ts";
import { ferramentasInternasDaTula } from "./internas.ts";
import { ferramentasLeituraDaTula } from "./leitura.ts";

/**
 * A montagem dos testes das ferramentas da Tula: banco migrado de verdade, as áreas do dinheiro
 * como no `main.ts`, as ferramentas no catálogo e o runtime com um provedor falso por agente. O
 * desfazer roda pelo histórico, numa transação, como na interface. Hoje é sexta, 20/11/2026,
 * meio-dia em São Paulo, e o relógio anda um segundo a cada execução.
 */

export const FUSO = "America/Sao_Paulo";
export const HOJE = "2026-11-20";
export const ONTEM = "2026-11-19";

const pastas: string[] = [];
const bancos: DatabaseSync[] = [];

/** Para o `afterEach` de cada arquivo de teste. */
export function desmontar(): void {
  for (const db of bancos.splice(0)) if (db.isOpen) db.close();
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true });
}

export type AgenteDoTeste = "alba" | "tula" | "nuno";

export function montarTula() {
  const pasta = mkdtempSync(join(tmpdir(), "moductus-ferramentas-tula-"));
  pastas.push(pasta);
  const db = abrirBanco(pasta, { duravel: false });
  bancos.push(db);
  db.exec(`
    INSERT OR IGNORE INTO provedores (id, tipo, nome) VALUES
      ('p-alba', 'claude-cli', 'Falso'), ('p-tula', 'claude-cli', 'Falso'), ('p-nuno', 'claude-cli', 'Falso');
    UPDATE agentes SET provedor_id = 'p-' || id WHERE id IN ('alba', 'tula', 'nuno');
  `);
  const relogio = { ms: Date.parse(`${HOJE}T12:00:00.000-03:00`) };
  const agora = () => new Date(relogio.ms);
  const fuso = () => FUSO;
  const eventos: MudancaFinancas[] = [];
  const avisos = { mudou: (m: MudancaFinancas) => eventos.push(m) };
  const marcas = new RepositorioMarcasDosVigias(db, agora);
  const categorias = new ServicoCategorias(new RepositorioCategorias(db), avisos, { agora, marcas });
  const contas = new ServicoContas(new RepositorioContas(db), { lerFuso: fuso }, avisos, { agora });
  const lancamentos = new ServicoLancamentos(
    new RepositorioLancamentos(db),
    { contas, categorias, lerFuso: fuso },
    avisos,
    { agora },
  );
  const orcamento = new ServicoOrcamento(
    new RepositorioOrcamento(db),
    { lancamentos, lerFuso: fuso },
    avisos,
    {
      agora,
    },
  );
  const dividas = new ServicoDividas(new RepositorioDividas(db), { lancamentos, lerFuso: fuso }, avisos, {
    agora,
  });
  const planos = new ServicoPlanos(new RepositorioPlanos(db), { lerFuso: fuso }, avisos, { agora });
  const recorrencias = new ServicoRecorrencias(
    new RepositorioRecorrencias(db),
    { lerFuso: fuso, marcas },
    avisos,
    { agora },
  );
  const relatorios = new ServicoRelatorios(
    { lancamentos, categorias, contas, dividas, recorrencias, orcamento, lerFuso: fuso },
    { agora },
  );
  const tempo = new TempoDoDia(fuso, agora);
  const areas = { contas, categorias, lancamentos, relatorios, orcamento, dividas, planos };
  const catalogo = new Catalogo([
    ...ferramentasLeituraDaTula(areas, tempo),
    ...ferramentasInternasDaTula(areas, tempo),
  ]);

  const falsos = {
    alba: new ProvedorFalso("p-alba"),
    tula: new ProvedorFalso("p-tula"),
    nuno: new ProvedorFalso("p-nuno"),
  };
  const agentes = new RepositorioAgentes(db);
  const execucoes = new RepositorioExecucoes(db);
  const runtime = new Runtime(
    {
      agentes,
      execucoes,
      provedores: new RegistroProvedores().registrar(
        "claude-cli",
        (config) => falsos[config.id.slice(2) as AgenteDoTeste],
      ),
      catalogo,
    },
    { execucao: () => {}, agente: () => {} },
    { agora },
  );
  const historico = new ServicoExecucoes(execucoes, catalogo, { agora, fuso: FUSO });

  /** Uma execução do agente com os passos dados e um "Feito." no fim; devolve as chamadas dela. */
  const rodar = async (agenteId: AgenteDoTeste, ...passos: PassoRoteiro[]): Promise<ChamadaFerramenta[]> => {
    falsos[agenteId].roteirizar([...passos, ...roteiros.resposta("Feito.")]);
    const r = await runtime.executar({
      agenteId,
      gatilho: "mensagem",
      mensagens: [{ papel: "usuario", texto: "pode fazer" }],
    });
    expect(r.execucao.estado).toBe("ok");
    relogio.ms += 1000;
    return historico.obter({ id: r.execucao.id }).chamadas;
  };
  const tula = (...passos: PassoRoteiro[]) => rodar("tula", ...passos);
  /** O "Desfazer" do histórico, como a interface pede; o relógio anda um segundo. */
  const desfazer = (chamada: ChamadaFerramenta | undefined) => {
    const desfeita = historico.desfazer({ chamadaId: chamada!.id });
    relogio.ms += 1000;
    return desfeita;
  };

  return {
    db,
    relogio,
    agora,
    tempo,
    eventos,
    ...areas,
    recorrencias,
    catalogo,
    falsos,
    agentes,
    runtime,
    historico,
    rodar,
    tula,
    desfazer,
  };
}

export const chamar = (nome: string, entrada: unknown): PassoRoteiro => ({
  tipo: "ferramenta",
  nome,
  entrada,
});

/** O valor que a ferramenta devolveu ao modelo; falha o teste se ela deu erro. */
export function valor<T = Record<string, unknown>>(chamada: ChamadaFerramenta | undefined): T {
  const resultado = chamada?.resultado as { ok: boolean; valor?: unknown; erro?: string } | undefined;
  expect(resultado?.ok, resultado?.erro).toBe(true);
  return resultado?.valor as T;
}

/** O erro que a ferramenta devolveu ao modelo; falha o teste se ela deu certo. */
export function erro(chamada: ChamadaFerramenta | undefined): string {
  const resultado = chamada?.resultado as { ok: boolean; erro?: string } | undefined;
  expect(resultado?.ok).toBe(false);
  return resultado?.erro ?? "";
}
