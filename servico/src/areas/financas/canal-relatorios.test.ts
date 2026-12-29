import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { METODOS, type ContagensAreas, type MudancaFinancas, type NomeMetodo } from "@moductus/contrato";
import { ClienteServico } from "@moductus/contrato/cliente";
import { afterEach, describe, expect, test, vi } from "vitest";
import { RepositorioMarcasDosVigias } from "../../agentes/vigias/marcas.ts";
import { abrirServidorWs, semAtendente, type ServidorWs } from "../../api/servidor.ts";
import { abrirBanco } from "../../banco/conexao.ts";
import { ServicoContagens } from "../contagens.ts";
import { MENSAGEM_ERRO_INTERNO } from "./canal.ts";
import { atendentesDosLancamentos } from "./canal-lancamentos.ts";
import { atendentesDasRecorrencias } from "./canal-recorrencias.ts";
import { atendentesDosRelatorios } from "./canal-relatorios.ts";
import { RepositorioCategorias, ServicoCategorias } from "./categorias.ts";
import { RepositorioContas, ServicoContas } from "./contas.ts";
import { RepositorioDividas, ServicoDividas } from "./dividas.ts";
import { RepositorioLancamentos, ServicoLancamentos } from "./lancamentos.ts";
import { RepositorioOrcamento, ServicoOrcamento } from "./orcamento.ts";
import { RepositorioRecorrencias, ServicoRecorrencias } from "./recorrencias.ts";
import { MENSAGEM_CATEGORIA_NAO_ENCONTRADA, ServicoRelatorios } from "./relatorios.ts";

const TOKEN = "r".repeat(64);
const pastas: string[] = [];
const bancos: DatabaseSync[] = [];
const servidores: ServidorWs[] = [];
const clientes: ClienteServico[] = [];
afterEach(async () => {
  for (const c of clientes.splice(0)) c.fechar();
  for (const s of servidores.splice(0)) await s.fechar();
  for (const db of bancos.splice(0)) if (db.isOpen) db.close();
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/**
 * As áreas do dinheiro e as contagens ligadas ao canal WebSocket de verdade, como o `main.ts` monta:
 * cada `financas.mudou` reconta, e a contagem nova sai em `areas.contagens`, que a barra lateral e o
 * dock ouvem. Hoje é sexta, 20/11/2026, meio-dia em São Paulo.
 */
async function montar() {
  const pasta = mkdtempSync(join(tmpdir(), "moductus-relatorios-canal-"));
  pastas.push(pasta);
  const db = abrirBanco(pasta, { duravel: false });
  bancos.push(db);
  const relogio = () => new Date("2026-11-20T15:00:00.000Z");
  const fuso = () => "America/Sao_Paulo";
  let servidor: ServidorWs | null = null;
  let recontar = () => {};
  const avisos = {
    mudou: (m: MudancaFinancas) => {
      servidor?.emitir("financas.mudou", m);
      recontar();
    },
  };
  const contas = new ServicoContas(new RepositorioContas(db), { lerFuso: fuso }, avisos, { agora: relogio });
  const categorias = new ServicoCategorias(new RepositorioCategorias(db), avisos, { agora: relogio });
  const lancamentos = new ServicoLancamentos(
    new RepositorioLancamentos(db),
    { contas, categorias, lerFuso: fuso },
    avisos,
    { agora: relogio },
  );
  const dividas = new ServicoDividas(new RepositorioDividas(db), { lancamentos, lerFuso: fuso }, avisos, {
    agora: relogio,
  });
  const recorrencias = new ServicoRecorrencias(
    new RepositorioRecorrencias(db),
    { lerFuso: fuso, marcas: new RepositorioMarcasDosVigias(db, relogio) },
    avisos,
    { agora: relogio },
  );
  const orcamento = new ServicoOrcamento(
    new RepositorioOrcamento(db),
    { lancamentos, lerFuso: fuso },
    avisos,
    {
      agora: relogio,
    },
  );
  const relatorios = new ServicoRelatorios(
    { lancamentos, categorias, contas, dividas, recorrencias, orcamento, lerFuso: fuso },
    { agora: relogio },
  );
  const contagens = new ServicoContagens(
    {
      tarefasPendentes: () => 0,
      lembretesAtrasados: () => 0,
      sessoesEsperando: () => 0,
      devPrecisando: () => 0,
      financasVencendo: () => relatorios.contarVencendo(),
    },
    (novas) => servidor?.emitir("areas.contagens", novas),
  );
  recontar = () => contagens.recontar();
  servidor = await abrirServidorWs(TOKEN, {
    ...semAtendente(Object.keys(METODOS) as NomeMetodo[]),
    "areas.contagens": () => contagens.obter(),
    ...atendentesDosLancamentos(lancamentos),
    ...atendentesDasRecorrencias(recorrencias),
    ...atendentesDosRelatorios(relatorios),
  });
  servidores.push(servidor);
  const janela = new ClienteServico();
  clientes.push(janela);
  const conectada = new Promise<void>((pronto) => {
    const parar = janela.aoMudarEstado((e) => {
      if (e === "conectado") {
        parar();
        pronto();
      }
    });
  });
  janela.conectar({ porta: servidor.porta, token: TOKEN });
  await conectada;
  const conta = contas.criarConta({ nome: "Itaú", tipo: "corrente" });
  return { db, janela, conta };
}

/** A próxima contagem que chega à janela. */
const proximaContagem = (janela: ClienteServico) =>
  new Promise<ContagensAreas>((pronto) => {
    const parar = janela.ouvir("areas.contagens", (dados) => {
      parar();
      pronto(dados as ContagensAreas);
    });
  });

describe("Relatórios e vencimentos no canal", () => {
  test("a recorrente criada pela janela chega à contagem das Finanças pelo evento, e pausar tira", async () => {
    const { janela } = await montar();
    expect((await janela.pedir("areas.contagens")).financasVencendo).toBe(0);
    expect(await janela.pedir("financas.vencimentos", {})).toEqual({ itens: [], totalCentavos: 0 });

    let chegou = proximaContagem(janela);
    const internet = await janela.pedir("financas.criarRecorrente", {
      descricao: "Internet",
      valorCentavos: -12_000,
      regra: "FREQ=MONTHLY;BYMONTHDAY=22",
    });
    await expect(chegou).resolves.toMatchObject({ financasVencendo: 1 });
    expect(await janela.pedir("financas.vencimentos", {})).toEqual({
      itens: [
        {
          tipo: "recorrente",
          itemId: internet.id,
          descricao: "Internet",
          venceEm: "2026-11-22",
          valorCentavos: 12_000,
          moeda: "BRL",
          contaId: null,
        },
      ],
      totalCentavos: 12_000,
    });

    chegou = proximaContagem(janela);
    await janela.pedir("financas.definirRecorrente", { id: internet.id, ativa: false });
    await expect(chegou).resolves.toMatchObject({ financasVencendo: 0 });
  });

  test("relatório e quanto gastei respondem pela janela; erro da regra chega legível e o de dentro, genérico", async () => {
    const erros = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db, janela, conta } = await montar();
    await janela.pedir("financas.lancar", {
      contaId: conta.id,
      data: "2026-10-12",
      descricao: "Atacadão",
      valorCentavos: -15_000,
      categoriaId: "mercado",
    });
    const relatorio = await janela.pedir("financas.relatorio", { mes: "2026-11" });
    expect(relatorio.anteriores).toEqual(["2026-10", "2026-09", "2026-08"]);
    expect(relatorio.linhas).toEqual([
      { categoriaId: "mercado", gastoCentavos: 0, anterioresCentavos: [15_000, 0, 0] },
    ]);
    const gasto = await janela.pedir("financas.gastoCom", {
      categoriaId: "mercado",
      inicio: "2026-10-01",
      fim: "2026-10-31",
    });
    expect(gasto.gastoCentavos).toBe(15_000);

    await expect(
      janela.pedir("financas.gastoCom", {
        categoriaId: "01KA00000000000000000000ZZ",
        inicio: "2026-10-01",
        fim: "2026-10-31",
      }),
    ).rejects.toThrow(MENSAGEM_CATEGORIA_NAO_ENCONTRADA);
    db.close();
    const falha = janela.pedir("financas.relatorio", {});
    await expect(falha).rejects.toThrow(MENSAGEM_ERRO_INTERNO);
    await falha.catch((erro: unknown) => expect(String(erro)).not.toMatch(/database|sqlite/i));
    expect(erros).toHaveBeenCalledWith(expect.stringContaining("relatorios: pedido falhou por dentro"));
  });
});
