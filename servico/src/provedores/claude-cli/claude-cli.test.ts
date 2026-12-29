import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { ferramenta, oferecida } from "../../ferramentas/ferramenta.ts";
import type { ConfigProvedor, EventoAgente, PedidoDoAgente } from "../provedor.ts";
import { RegistroProvedores } from "../registro.ts";
import {
  ambienteDoCli,
  argumentosDoClaude,
  fabricaClaudeCli,
  type AberturaMcp,
  type IniciarProcesso,
  montarPrompt,
  ProvedorClaudeCli,
  type OpcoesClaudeCli,
  PRAZO_CHAMADA_MCP_MS,
  PROMPT_SEM_INSTRUCOES,
  promptDeSistema,
  VARIAVEL_ACESSO_MCP,
} from "./claude-cli.ts";
import type { AlvoCli } from "../executavel.ts";
import { PRAZO_PRE_TOOL_USE_S } from "./pre-tool-use.ts";

const CLI_FALSO = fileURLToPath(new URL("./fixtures/cli-falso.mjs", import.meta.url));
const gravada = (nome: string) => fileURLToPath(new URL(`./fixtures/2.1.287/${nome}`, import.meta.url));

const config = (mudanca: Partial<ConfigProvedor> = {}): ConfigProvedor => ({
  id: "01JA0000000000000000000001",
  tipo: "claude-cli",
  modelo: null,
  baseUrl: null,
  credencial: null,
  ...mudanca,
});

const pedido = (mudanca: Partial<PedidoDoAgente> = {}): PedidoDoAgente => ({
  agenteId: "nuno",
  execucaoId: "exec-1",
  instrucoes: "Você é o Nuno, agente de dev do Moductus.",
  mensagens: [{ papel: "usuario", texto: "Quais sessões de IA estão abertas agora?" }],
  ferramentas: [{ nome: "sessoes.listar", descricao: "Lista as sessões de IA", esquema: { type: "object" } }],
  executarFerramenta: () => Promise.reject(new Error("o CLI roda a ferramenta pelo MCP")),
  continuarDe: null,
  ...mudanca,
});

async function coletar(eventos: AsyncIterable<EventoAgente>): Promise<EventoAgente[]> {
  const lista: EventoAgente[] = [];
  for await (const evento of eventos) lista.push(evento);
  return lista;
}

let pasta: string;
/** Os processos que o adaptador iniciou, na ordem, para o teste conferir vida e morte. */
let processos: ChildProcessWithoutNullStreams[];

beforeEach(() => {
  pasta = mkdtempSync(join(tmpdir(), "moductus-claude-cli-"));
  processos = [];
});

afterEach(async () => {
  // No Windows a pasta só sai depois que nenhum processo a usa como pasta de trabalho, e o Windows
  // solta a pasta de um processo derrubado (o neto do CLI) um pouco depois de ele sumir: EPERM espera.
  for (const p of processos) if (p.exitCode === null) p.kill();
  await Promise.all(processos.map(esperarSaida));
  rmSync(pasta, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

interface Anotacao {
  argumentos: string[];
  entrada: string;
  pasta: string;
  temAcessoMcp: boolean;
  /** Só os nomes das variáveis `MODUCTUS_*` que chegaram ao CLI, nunca os valores. */
  variaveisMoductus: string[];
  /** Só os nomes das variáveis de autenticação (`ANTHROPIC_*`, `CLAUDE_CODE_USE_*`...) que chegaram. */
  variaveisDeAutenticacao: string[];
}

/**
 * O adaptador com o CLI trocado pelo falso, que devolve a saída gravada. `saidas` e `modos` valem
 * por processo, na ordem em que sobem; o último se repete.
 */
function comCliFalso(saidas: string[], modos: string | string[] = "normal", extra: OpcoesClaudeCli = {}) {
  const listaDeModos = typeof modos === "string" ? [modos] : modos;
  const anotacao = (n: number) => join(pasta, `anotacao-${n}.json`);
  /** O programa que o adaptador iniciaria em cada processo, na ordem. */
  const alvos: AlvoCli[] = [];
  const iniciar: IniciarProcesso = (argumentos, opcoes, alvo) => {
    const n = processos.length;
    const saida = saidas[n] ?? saidas.at(-1) ?? "-";
    const modo = listaDeModos[n] ?? listaDeModos.at(-1) ?? "normal";
    alvos.push(alvo);
    const processo = spawn(
      process.execPath,
      [CLI_FALSO, saida, modo, anotacao(n), "--", ...argumentos],
      opcoes,
    );
    processos.push(processo);
    return processo;
  };
  const provedor = new ProvedorClaudeCli(config({ modelo: "haiku" }), {
    pasta,
    // O `claude` deste PC não entra: o CLI falso roda no lugar de qualquer programa.
    comando: process.execPath,
    ...extra,
    iniciar,
  });
  /** O que o processo `n` recebeu; sem `n`, o último. */
  const anotado = (n = processos.length - 1) => JSON.parse(readFileSync(anotacao(n), "utf8")) as Anotacao;
  return { provedor, anotado, iniciar, alvos };
}

/** Um `claude.cmd` do npm de executável nativo cujo pacote foi apagado: só rodaria pelo `cmd.exe`. */
function shimSemPacote(pastaDoShim: string): string {
  mkdirSync(pastaDoShim, { recursive: true });
  const shim = join(pastaDoShim, "claude.cmd");
  writeFileSync(
    shim,
    `@ECHO off\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n`,
  );
  return shim;
}

/**
 * Uma instalação pelo npm, como em `%APPDATA%\npm`: o `claude.cmd` no formato que o npm grava e,
 * no lugar do `cli.js` do pacote, um script que entrega ao CLI falso os argumentos que recebeu.
 */
function npmComCliFalso(saida: string) {
  const shim = join(pasta, "claude.cmd");
  const anotacao = join(pasta, "anotacao-npm.json");
  writeFileSync(
    shim,
    [
      "@ECHO off",
      "GOTO start",
      ":find_dp0",
      "SET dp0=%~dp0",
      "EXIT /b",
      ":start",
      "SETLOCAL",
      "CALL :find_dp0",
      "",
      'IF EXIST "%dp0%\\node.exe" (',
      '  SET "_prog=%dp0%\\node.exe"',
      ") ELSE (",
      '  SET "_prog=node"',
      "  SET PATHEXT=%PATHEXT:;.JS;=;%",
      ")",
      "",
      'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
      "",
    ].join("\r\n"),
  );
  const pacote = join(pasta, "node_modules", "@anthropic-ai", "claude-code");
  mkdirSync(pacote, { recursive: true });
  writeFileSync(
    join(pacote, "cli.js"),
    [
      `process.argv.splice(2, 0, ${JSON.stringify(saida)}, "normal", ${JSON.stringify(anotacao)}, "--");`,
      `import(${JSON.stringify(pathToFileURL(CLI_FALSO).href)});`,
    ].join("\n"),
  );
  return { shim, anotacao };
}

/** Cada teste sobe processos node de verdade: com a máquina carregada, os 5 s de padrão não bastam. */
const PRAZO_COM_PROCESSOS_MS = 30_000;

describe("adaptador Claude Code CLI", { timeout: PRAZO_COM_PROCESSOS_MS }, () => {
  test("roda a sessão gravada: ferramenta, resultado, texto, uso e fim, e o processo termina", async () => {
    const { provedor, anotado } = comCliFalso([gravada("sessao-com-ferramenta.jsonl")]);
    const eventos = await coletar(provedor.executar(pedido(), new AbortController().signal));

    expect(eventos[0]).toEqual({
      tipo: "ferramenta",
      chamada: {
        id: "toolu_01N6gwQaTSkzQRRptwy6srjm",
        nome: "sessoes.listar",
        entrada: { projeto: "moductus" },
      },
    });
    expect(eventos[1]).toMatchObject({ tipo: "resultado", resultado: { ok: true } });
    expect(eventos.flatMap((e) => (e.tipo === "texto" ? [e.texto] : [])).join("")).toMatch(
      /^Tem duas sessões/,
    );
    expect(eventos.slice(-2)).toEqual([
      { tipo: "uso", tokensEntrada: 20769, tokensSaida: 579 },
      { tipo: "fim", continuacao: "78e523d4-fecc-4ec2-9fd7-87a2c33372d6" },
    ]);
    expect(processos[0]?.exitCode).toBe(0);

    // O pedido chega pela entrada padrão; instruções e modelo pelos argumentos.
    const { argumentos, entrada } = anotado();
    expect(entrada).toBe("Quais sessões de IA estão abertas agora?");
    expect(argumentos.slice(0, 5)).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
    ]);
    // O prompt inteiro é o do agente, com a data de hoje: nada do prompt de agente de código.
    expect(argumentos).not.toContain("--append-system-prompt");
    expect(argumentos[argumentos.indexOf("--system-prompt") + 1]).toMatch(
      /^Você é o Nuno, agente de dev do Moductus\.$/,
    );
    expect(argumentos[argumentos.indexOf("--model") + 1]).toBe("haiku");
    // O argumento vazio sobrevive à linha de comando do Windows: nenhuma ferramenta nativa.
    expect(argumentos[argumentos.indexOf("--tools") + 1]).toBe("");
    // Instrução editada vale já, mesmo continuando a sessão.
    expect(argumentos[argumentos.indexOf("--system-prompt-snapshot") + 1]).toBe("off");
    expect(argumentos).not.toContain("--resume");
  });

  test("o token do MCP chega ao CLI pelo ambiente e nunca pelos argumentos", async () => {
    const token = "acesso-de-teste-que-nao-pode-aparecer";
    const abertos: { fechado: boolean; execucao: unknown }[] = [];
    const mcp: AberturaMcp = {
      abrir(execucao) {
        const acesso = { fechado: false, execucao };
        abertos.push(acesso);
        return { url: "http://127.0.0.1:47822/mcp", token, fechar: () => (acesso.fechado = true) };
      },
    };
    const { provedor, anotado } = comCliFalso([gravada("sessao-com-ferramenta.jsonl")], "normal", { mcp });
    const doPedido = pedido();
    await coletar(provedor.executar(doPedido, new AbortController().signal));
    const { argumentos, temAcessoMcp } = anotado();
    expect(temAcessoMcp).toBe(true);
    expect(argumentos.join(" ")).not.toContain(token);
    expect(argumentos.join(" ")).toContain(`\${${VARIAVEL_ACESSO_MCP}}`);
    // Um acesso por execução, com as ferramentas do pedido, fechado quando o processo termina.
    expect(abertos).toEqual([{ fechado: true, execucao: doPedido }]);

    const semMcp = comCliFalso([gravada("sessao-com-ferramenta.jsonl")]);
    await coletar(semMcp.provedor.executar(pedido(), new AbortController().signal));
    expect(semMcp.anotado().temAcessoMcp).toBe(false);
  });

  test("o CLI não herda o token do canal nem outra variável MODUCTUS_*, só o acesso ao MCP", async () => {
    vi.stubEnv("MODUCTUS_TOKEN", "token-do-canal-das-janelas");
    vi.stubEnv("MODUCTUS_PASTA", pasta);
    vi.stubEnv("MODUCTUS_PORTABLE", "1");
    // Um acesso velho no ambiente do serviço também não passa.
    vi.stubEnv("MODUCTUS_MCP_ACESSO", "acesso-velho");
    try {
      const mcp: AberturaMcp = {
        abrir: () => ({ url: "http://127.0.0.1:47822/mcp", token: "acesso-novo", fechar: () => {} }),
      };
      const comMcp = comCliFalso([gravada("sessao-com-ferramenta.jsonl")], "normal", { mcp });
      await coletar(comMcp.provedor.executar(pedido(), new AbortController().signal));
      expect(comMcp.anotado().variaveisMoductus).toEqual(["MODUCTUS_MCP_ACESSO"]);

      const semMcp = comCliFalso([gravada("sessao-com-ferramenta.jsonl")]);
      await coletar(semMcp.provedor.executar(pedido(), new AbortController().signal));
      expect(semMcp.anotado().variaveisMoductus).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("o CLI roda com a assinatura: chave de API, gateway e nuvem não chegam, o login por OAuth chega", async () => {
    const cobrariamPorToken = [
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
      "ANTHROPIC_BASE_URL",
      // Um `x-api-key` aqui trocaria a assinatura por uma chave de API (ADR-0024).
      "ANTHROPIC_CUSTOM_HEADERS",
      "ANTHROPIC_PROFILE",
      "ANTHROPIC_FEDERATION_RULE_ID",
      "ANTHROPIC_ORGANIZATION_ID",
      "ANTHROPIC_WORKSPACE_ID",
      "ANTHROPIC_AWS_API_KEY",
      "ANTHROPIC_FOUNDRY_API_KEY",
      "ANTHROPIC_FOUNDRY_AUTH_TOKEN",
      "AWS_BEARER_TOKEN_BEDROCK",
      "CLAUDE_CODE_USE_BEDROCK",
      "CLAUDE_CODE_USE_MANTLE",
      "CLAUDE_CODE_USE_VERTEX",
      "CLAUDE_CODE_USE_FOUNDRY",
      "CLAUDE_CODE_USE_ANTHROPIC_AWS",
    ];
    for (const nome of cobrariamPorToken) vi.stubEnv(nome, "valor-falso");
    vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "login-falso-da-assinatura");
    try {
      const { provedor, anotado } = comCliFalso([gravada("sessao-com-ferramenta.jsonl")]);
      await coletar(provedor.executar(pedido(), new AbortController().signal));
      // Outras do PC de quem roda o teste (ANTHROPIC_MODEL...) podem chegar; estas não.
      const chegaram = anotado().variaveisDeAutenticacao.map((nome) => nome.toUpperCase());
      expect(chegaram).toContain("CLAUDE_CODE_OAUTH_TOKEN");
      expect(chegaram.filter((nome) => cobrariamPorToken.includes(nome))).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
    // Em qualquer caixa: no Windows o nome da variável não diferencia.
    expect(
      ambienteDoCli({ PATH: "C:\\bin", Anthropic_Api_Key: "x", claude_code_use_vertex: "1" }, null),
    ).toEqual({
      PATH: "C:\\bin",
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    });
  });

  test("ambiente do CLI: tira MODUCTUS_* em qualquer caixa e põe o acesso desta execução", () => {
    const ambiente = ambienteDoCli(
      {
        PATH: "C:\\bin",
        Moductus_Token: "x",
        MODUCTUS_MCP_ACESSO: "velho",
        MODUCTUS_HOOKS_TOKEN: "dos-hooks",
        USERPROFILE: "C:\\u",
        CLAUDE_CODE_PLUGIN_DIRS: "C:\\u\\mods",
        CLAUDE_CODE_DISABLE_CLAUDE_MDS: "0",
      },
      "novo",
    );
    expect(ambiente).toEqual({
      PATH: "C:\\bin",
      USERPROFILE: "C:\\u",
      MODUCTUS_MCP_ACESSO: "novo",
      // Nenhum CLAUDE.md nem memória automática do usuário: as instruções vêm só do Moductus.
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    });
    expect(ambienteDoCli({ PATH: "C:\\bin" }, null)).not.toHaveProperty(VARIAVEL_ACESSO_MCP);
  });

  test("sessão do --resume sumiu: recomeça sem --resume, com o histórico curto", async () => {
    const { provedor, anotado } = comCliFalso(
      ["-", gravada("sessao-com-ferramenta.jsonl")],
      ["falhar", "normal"],
    );
    const mensagens = [
      { papel: "usuario" as const, texto: "Quais sessões estão abertas?" },
      { papel: "agente" as const, texto: "Duas." },
      { papel: "usuario" as const, texto: "E qual espera por mim?" },
    ];
    const eventos = await coletar(
      provedor.executar(pedido({ continuarDe: "sessao-apagada", mensagens }), new AbortController().signal),
    );
    expect(processos).toHaveLength(2);
    expect(anotado(0).argumentos).toContain("--resume");
    const segunda = anotado(1);
    expect(segunda.argumentos).not.toContain("--resume");
    expect(segunda.entrada).toBe(
      "Conversa até aqui:\nUsuário: Quais sessões estão abertas?\nVocê: Duas.\n\nMensagem nova:\nE qual espera por mim?",
    );
    // A continuação nova vem no fim, para o runtime trocar a que sumiu.
    expect(eventos.at(-1)).toEqual({ tipo: "fim", continuacao: "78e523d4-fecc-4ec2-9fd7-87a2c33372d6" });
  });

  test("sem --resume, a mesma falha não vira nova tentativa", async () => {
    const { provedor } = comCliFalso(["-"], "falhar");
    await expect(coletar(provedor.executar(pedido(), new AbortController().signal))).rejects.toThrow(
      /saiu sem resposta/,
    );
    expect(processos).toHaveLength(1);
  });

  test("limite gravado vira erro `limite` com a hora de volta", async () => {
    const { provedor } = comCliFalso([gravada("limite-montada.jsonl")]);
    expect(await coletar(provedor.executar(pedido(), new AbortController().signal))).toEqual([
      {
        tipo: "erro",
        falha: {
          motivo: "limite",
          mensagem:
            "O limite de uso do Claude Code acabou: You've hit your limit · resets 5:40pm (America/Sao_Paulo)",
          voltaEm: "2026-10-09T20:40:00.000Z",
        },
      },
    ]);
  });

  test("continuidade: `--resume` com a sessão anterior e só a mensagem nova na entrada", async () => {
    const { provedor, anotado } = comCliFalso([gravada("sessao-com-ferramenta.jsonl")]);
    await coletar(
      provedor.executar(
        pedido({
          continuarDe: "78e523d4-fecc-4ec2-9fd7-87a2c33372d6",
          mensagens: [
            { papel: "usuario", texto: "Quais sessões estão abertas?" },
            { papel: "agente", texto: "Duas." },
            { papel: "usuario", texto: "E qual espera por mim?" },
          ],
        }),
        new AbortController().signal,
      ),
    );
    const { argumentos, entrada, pasta: pastaDoCli } = anotado();
    expect(argumentos[argumentos.indexOf("--resume") + 1]).toBe("78e523d4-fecc-4ec2-9fd7-87a2c33372d6");
    expect(entrada).toBe("E qual espera por mim?");
    // O --resume só acha a sessão na mesma pasta: a do adaptador, não a do serviço.
    expect(pastaDoCli.toLowerCase()).toBe(pasta.toLowerCase());
  });

  test("cancelar pelo AbortSignal encerra o processo e a execução falha com o motivo", async () => {
    // O CLI ainda está trabalhando: nada de `result`, e o processo não sai sozinho.
    const { provedor } = comCliFalso([gravadaSemResult()], "pendurar");
    const controle = new AbortController();
    const eventos = provedor.executar(pedido(), controle.signal)[Symbol.asyncIterator]();
    expect((await eventos.next()).value).toMatchObject({ tipo: "ferramenta" });
    controle.abort(new Error("pausado pela bandeja"));
    await expect(drenar(eventos)).rejects.toThrow("pausado pela bandeja");
    // A execução só termina depois que o processo saiu.
    expect(vivo(processos[0])).toBe(false);
    // Já cancelado, nem sobe outro processo.
    await expect(coletar(provedor.executar(pedido(), controle.signal))).rejects.toThrow(
      "pausado pela bandeja",
    );
    expect(processos).toHaveLength(1);
  });

  test("depois do `result`, espera o CLI sair sozinho em vez de encerrá-lo", async () => {
    const { provedor } = comCliFalso([gravada("sessao-com-ferramenta.jsonl")]);
    await coletar(provedor.executar(pedido(), new AbortController().signal));
    expect(processos[0]?.killed).toBe(false);
    expect(processos[0]?.exitCode).toBe(0);
  });

  test("cancelar durante a espera depois do `result` encerra o processo na hora", async () => {
    // A saída termina no `result`, mas o processo não sai sozinho: o adaptador esperaria 5 s.
    const { provedor } = comCliFalso([gravada("sessao-com-ferramenta.jsonl")], "pendurar");
    const controle = new AbortController();
    const eventos = provedor.executar(pedido(), controle.signal)[Symbol.asyncIterator]();
    let evento = await eventos.next();
    while (!evento.done && evento.value.tipo !== "fim") evento = await eventos.next();
    expect(evento.value).toMatchObject({ tipo: "fim" });

    const inicio = Date.now();
    const depoisDoFim = eventos.next();
    controle.abort(new Error("pausado pela bandeja"));
    expect((await depoisDoFim).done).toBe(true);
    expect(Date.now() - inicio).toBeLessThan(2000);
    expect(vivo(processos[0])).toBe(false);
  });

  // Parar a resposta (F3-53) derruba a árvore do CLI, como a detecção: matar só o processo deixaria
  // vivo o que ele abriu, como um hook ainda rodando. O teste só acaba com o neto morto.
  test.runIf(process.platform === "win32")(
    "cancelar derruba também o que o CLI abriu, não só o processo dele",
    async () => {
      const { provedor } = comCliFalso([gravadaSemResult()], "neto");
      const controle = new AbortController();
      const eventos = provedor.executar(pedido(), controle.signal)[Symbol.asyncIterator]();
      expect((await eventos.next()).value).toMatchObject({ tipo: "ferramenta" });
      const arquivoDoNeto = join(pasta, "anotacao-0.json.neto");
      const neto = await vi.waitFor(
        () => {
          const pid = Number(readFileSync(arquivoDoNeto, "utf8"));
          if (!(pid > 0)) throw new Error("o neto ainda não gravou o pid");
          return pid;
        },
        { timeout: 10_000, interval: 20 },
      );
      try {
        controle.abort(new Error("você parou a resposta"));
        await expect(drenar(eventos)).rejects.toThrow("você parou a resposta");
        expect(vivo(processos[0])).toBe(false);
        await vi.waitFor(() => expect(pidVivo(neto)).toBe(false), { timeout: 10_000, interval: 50 });
      } finally {
        if (pidVivo(neto)) process.kill(neto);
      }
    },
  );

  test("CLI que não está instalado vira erro `ausente`", async () => {
    const provedor = new ProvedorClaudeCli(config(), { comando: "claude-que-nao-existe-moductus", pasta });
    expect(await coletar(provedor.executar(pedido(), new AbortController().signal))).toEqual([
      {
        tipo: "erro",
        falha: {
          motivo: "ausente",
          mensagem:
            "O Claude Code não foi encontrado (claude-que-nao-existe-moductus). Instale o CLI ou escolha outro modelo para o agente.",
          voltaEm: null,
        },
      },
    ]);
  });

  test.runIf(process.platform === "win32")(
    "o Claude Code do npm roda pelo caminho guardado, pelo node e sem shell: os argumentos chegam inteiros",
    async () => {
      const { shim, anotacao } = npmComCliFalso(gravada("sessao-com-ferramenta.jsonl"));
      // O shim não tem node.exe ao lado: vale o do PATH, como no npm global.
      vi.stubEnv("PATH", dirname(process.execPath));
      try {
        // O comando das opções não existe: só o caminho guardado pela detecção faz o CLI rodar.
        const provedor = new ProvedorClaudeCli(config({ caminho: shim }), {
          comando: "claude-que-nao-existe-moductus",
          pasta,
        });
        const instrucoes = 'Você é o Nuno. "Aspas", 100% & nada de | nem ^ para o cmd.exe.';
        const eventos = await coletar(
          provedor.executar(pedido({ instrucoes }), new AbortController().signal),
        );

        expect(eventos.at(-1)).toEqual({ tipo: "fim", continuacao: "78e523d4-fecc-4ec2-9fd7-87a2c33372d6" });
        const { argumentos, entrada } = JSON.parse(readFileSync(anotacao, "utf8")) as Anotacao;
        expect(entrada).toBe("Quais sessões de IA estão abertas agora?");
        // As instruções passam inteiras, sem shell.
        expect(argumentos[argumentos.indexOf("--system-prompt") + 1]).toBe(instrucoes);
        expect(argumentos[argumentos.indexOf("--tools") + 1]).toBe("");
      } finally {
        vi.unstubAllEnvs();
      }
    },
    20_000,
  );

  test("caminho guardado que já não existe cai no comando de sempre", async () => {
    const provedor = new ProvedorClaudeCli(config({ caminho: join(pasta, "desinstalado", "claude.exe") }), {
      comando: "claude-que-nao-existe-moductus",
      pasta,
    });
    const [evento] = await coletar(provedor.executar(pedido(), new AbortController().signal));
    expect(evento).toMatchObject({ tipo: "erro", falha: { motivo: "ausente" } });
    expect(evento?.tipo === "erro" && evento.falha.mensagem).toContain("(claude-que-nao-existe-moductus)");
  });

  test.runIf(process.platform === "win32")(
    "sem caminho guardado, o shim do npm no PATH roda pelo node: o npm instalado depois da detecção",
    async () => {
      const { anotacao } = npmComCliFalso(gravada("sessao-com-ferramenta.jsonl"));
      vi.stubEnv("PATH", `${pasta};${dirname(process.execPath)}`);
      try {
        const provedor = new ProvedorClaudeCli(config(), { pasta });
        const eventos = await coletar(provedor.executar(pedido(), new AbortController().signal));

        expect(eventos.at(-1)).toEqual({ tipo: "fim", continuacao: "78e523d4-fecc-4ec2-9fd7-87a2c33372d6" });
        expect((JSON.parse(readFileSync(anotacao, "utf8")) as Anotacao).entrada).toBe(
          "Quais sessões de IA estão abertas agora?",
        );
      } finally {
        vi.unstubAllEnvs();
      }
    },
    20_000,
  );

  test.runIf(process.platform === "win32")(
    "shim guardado que não roda não esconde o claude.exe adiante no PATH",
    async () => {
      const shim = shimSemPacote(join(pasta, "npm"));
      const nativo = join(pasta, "nativo");
      mkdirSync(nativo);
      writeFileSync(join(nativo, "claude.exe"), "");
      vi.stubEnv("PATH", `${join(pasta, "npm")};${nativo}`);
      try {
        const { iniciar, alvos } = comCliFalso([gravada("sessao-com-ferramenta.jsonl")]);
        const provedor = new ProvedorClaudeCli(config({ caminho: shim }), { pasta, iniciar });
        const eventos = await coletar(provedor.executar(pedido(), new AbortController().signal));

        expect(eventos.at(-1)).toMatchObject({ tipo: "fim" });
        expect(alvos).toEqual([{ executavel: join(nativo, "claude.exe"), antes: [] }]);
      } finally {
        vi.unstubAllEnvs();
      }
    },
    20_000,
  );

  test("shim do npm sem o pacote que ele chama vira erro `ausente`, sem tentar o cmd.exe", async () => {
    const shim = shimSemPacote(pasta);
    // Nada no PATH que rode: o erro aponta o shim guardado.
    vi.stubEnv("PATH", join(pasta, "vazia"));
    const iniciar = vi.fn<IniciarProcesso>();
    const provedor = new ProvedorClaudeCli(config({ caminho: shim }), { pasta, iniciar });
    let eventos: EventoAgente[];
    try {
      eventos = await coletar(provedor.executar(pedido(), new AbortController().signal));
    } finally {
      vi.unstubAllEnvs();
    }
    expect(eventos).toEqual([
      {
        tipo: "erro",
        falha: {
          motivo: "ausente",
          mensagem: `O Claude Code em ${shim} foi instalado pelo npm de um jeito que o Moductus não consegue rodar. Instale pelo instalador nativo ou escolha outro modelo para o agente.`,
          voltaEm: null,
        },
      },
    ]);
    expect(iniciar).not.toHaveBeenCalled();
  });

  test("CLI que sai sem `result` falha a execução com o que escreveu no stderr", async () => {
    const { provedor } = comCliFalso(["-"], "falhar");
    await expect(coletar(provedor.executar(pedido(), new AbortController().signal))).rejects.toThrow(
      /saiu sem resposta \(código 1\): Error: No conversation found/,
    );
  });

  test("um processo por agente: o segundo pedido do mesmo agente espera; outro agente não", async () => {
    const semResult = gravadaSemResult();
    const { provedor } = comCliFalso([semResult], "pendurar");
    const primeiro = new AbortController();
    const doNuno = provedor.executar(pedido(), primeiro.signal)[Symbol.asyncIterator]();
    expect((await doNuno.next()).value).toMatchObject({ tipo: "ferramenta" });

    const segundo = provedor.executar(pedido({ execucaoId: "exec-2" }), new AbortController().signal);
    const proximoDoNuno = segundo[Symbol.asyncIterator]().next();
    const daAlba = provedor.executar(pedido({ agenteId: "alba" }), new AbortController().signal);
    expect((await daAlba[Symbol.asyncIterator]().next()).value).toMatchObject({ tipo: "ferramenta" });
    expect(processos).toHaveLength(2); // Nuno e Alba; o segundo do Nuno ainda na fila

    primeiro.abort(new Error("fim do primeiro"));
    await expect(drenar(doNuno)).rejects.toThrow("fim do primeiro");
    expect((await proximoDoNuno).value).toMatchObject({ tipo: "ferramenta" });
    expect(processos).toHaveLength(3);
  });

  test("pedido com fila própria não espera o processo do agente", async () => {
    const { provedor } = comCliFalso([gravadaSemResult()], "pendurar");
    const primeiro = new AbortController();
    const doNuno = provedor.executar(pedido(), primeiro.signal)[Symbol.asyncIterator]();
    await doNuno.next();

    const proprio = new AbortController();
    const classificador = provedor
      .executar(pedido({ execucaoId: "exec-2", fila: "exec-2" }), proprio.signal)
      [Symbol.asyncIterator]();
    expect((await classificador.next()).value).toMatchObject({ tipo: "ferramenta" });
    expect(processos).toHaveLength(2);
    primeiro.abort(new Error("fim"));
    proprio.abort(new Error("fim"));
    await expect(drenar(doNuno)).rejects.toThrow("fim");
    await expect(drenar(classificador)).rejects.toThrow("fim");
  });

  test("pedido cancelado enquanto espera na fila sai sem iniciar processo", async () => {
    const { provedor } = comCliFalso([gravadaSemResult()], "pendurar");
    const primeiro = new AbortController();
    const doNuno = provedor.executar(pedido(), primeiro.signal)[Symbol.asyncIterator]();
    await doNuno.next();

    const naFila = new AbortController();
    const esperando = provedor
      .executar(pedido({ execucaoId: "exec-2" }), naFila.signal)
      [Symbol.asyncIterator]();
    const resultado = esperando.next();
    naFila.abort(new Error("desisti"));
    await expect(resultado).rejects.toThrow("desisti");
    expect(processos).toHaveLength(1);

    // Quem chega depois do cancelado continua esperando o primeiro, que ainda roda.
    const terceiro = provedor
      .executar(pedido({ execucaoId: "exec-3" }), new AbortController().signal)
      [Symbol.asyncIterator]();
    const doTerceiro = terceiro.next();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(processos).toHaveLength(1);

    primeiro.abort(new Error("fim"));
    await expect(drenar(doNuno)).rejects.toThrow("fim");
    expect((await doTerceiro).value).toMatchObject({ tipo: "ferramenta" });
    expect(processos).toHaveLength(2);
    expect(vivo(processos[0])).toBe(false);
  });

  test("a fábrica registra o tipo claude-cli no registro de provedores", () => {
    const registro = new RegistroProvedores().registrar("claude-cli", fabricaClaudeCli({ pasta }));
    const provedor = registro.obter(config());
    expect(provedor).toBeInstanceOf(ProvedorClaudeCli);
    expect(provedor.id).toBe("01JA0000000000000000000001");
  });
});

describe("argumentos e prompt", () => {
  test("o prompt de sistema é só o do pedido e substitui o do Claude Code", () => {
    const instrucoes =
      "Você é a Faina.\n\nComo você age:\n- Você age só pelas ferramentas que recebeu.\n\nHoje é sábado, 24/10/2026.";
    const argumentos = argumentosDoClaude(pedido({ instrucoes }), config(), null);
    expect(argumentos.filter((a) => a.includes("system-prompt") && a !== "--system-prompt-snapshot")).toEqual(
      ["--system-prompt"],
    );
    // Como veio: a data, quando há, é da voz do agente; o adaptador não põe outra.
    expect(argumentos[argumentos.indexOf("--system-prompt") + 1]).toBe(instrucoes);
    expect(argumentos.join(" ").match(/Hoje é/g)).toHaveLength(1);
    // Sem instrução, ainda assim não sobra o prompt de agente de código.
    expect(promptDeSistema("  ")).toBe(PROMPT_SEM_INSTRUCOES);
    expect(promptDeSistema(undefined)).toBe(PROMPT_SEM_INSTRUCOES);
    // O resto do modo -p continua: nenhuma ferramenta nativa e o prompt refeito a cada pedido.
    expect(argumentos[argumentos.indexOf("--tools") + 1]).toBe("");
    expect(argumentos[argumentos.indexOf("--system-prompt-snapshot") + 1]).toBe("off");
    expect(argumentos[0]).toBe("-p");
  });

  test("MCP do Moductus: token por variável, nunca literal, e só as ferramentas do agente", () => {
    const argumentos = argumentosDoClaude(pedido(), config(), "http://127.0.0.1:47822/mcp");
    const mcp = JSON.parse(argumentos[argumentos.indexOf("--mcp-config") + 1] ?? "{}");
    expect(mcp).toEqual({
      mcpServers: {
        moductus: {
          type: "http",
          url: "http://127.0.0.1:47822/mcp",
          headers: { Authorization: "Bearer ${MODUCTUS_MCP_ACESSO}" },
          // A chamada `externo` espera o cartão além dos 60 s que o CLI dá por pedido HTTP.
          timeout: PRAZO_CHAMADA_MCP_MS,
        },
      },
    });
    expect(PRAZO_CHAMADA_MCP_MS).toBeGreaterThan(60_000);
    // Nome neutro: nada de TOKEN, KEY, SECRET, PASSWORD ou AUTH.
    expect(VARIAVEL_ACESSO_MCP).not.toMatch(/token|key|secret|password|auth/i);
    expect(argumentos[argumentos.indexOf("--allowedTools") + 1]).toBe("mcp__moductus__sessoes_listar");
    expect(argumentos).toContain("--strict-mcp-config");
  });

  test("PreToolUse do Moductus por --settings, no mesmo acesso do MCP, e nenhum settings.json do usuário", () => {
    const argumentos = argumentosDoClaude(pedido(), config(), "http://127.0.0.1:47822/mcp");
    // O argumento vazio carrega nenhuma fonte: nem usuário, nem projeto, nem local.
    expect(argumentos[argumentos.indexOf("--setting-sources") + 1]).toBe("");
    const settings = JSON.parse(argumentos[argumentos.indexOf("--settings") + 1] ?? "{}");
    expect(settings).toEqual({
      hooks: {
        PreToolUse: [
          {
            matcher: "*",
            hooks: [
              {
                type: "http",
                url: "http://127.0.0.1:47822/hooks/pre-tool-use",
                timeout: PRAZO_PRE_TOOL_USE_S,
                headers: { Authorization: "Bearer ${MODUCTUS_MCP_ACESSO}" },
                allowedEnvVars: ["MODUCTUS_MCP_ACESSO"],
              },
            ],
          },
        ],
      },
    });
    // Sem MCP, o isolamento continua; só não há hook a quem perguntar (nem ferramenta a chamar).
    const semMcp = argumentosDoClaude(pedido(), config());
    expect(semMcp[semMcp.indexOf("--setting-sources") + 1]).toBe("");
    expect(semMcp).not.toContain("--settings");
  });

  test("sem MCP ou sem ferramentas, nenhuma ferramenta é liberada", () => {
    expect(argumentosDoClaude(pedido(), config())).not.toContain("--allowedTools");
    const semFerramentas = argumentosDoClaude(
      pedido({ ferramentas: [] }),
      config(),
      "http://127.0.0.1:47822/mcp",
    );
    expect(semFerramentas).not.toContain("--mcp-config");
    expect(semFerramentas).not.toContain("--allowedTools");
    expect(semFerramentas).not.toContain("--settings");
  });

  test("o --allowedTools usa o nome que o MCP publica: o do modelo, com `__`", () => {
    const listar = ferramenta({
      nome: "sessoes.listar",
      descricao: "Lista as sessões de IA",
      entrada: z.object({}),
      efeito: "leitura",
      executar: () => [],
    });
    const argumentos = argumentosDoClaude(
      pedido({ ferramentas: [oferecida(listar)] }),
      config(),
      "http://127.0.0.1:47822/mcp",
    );
    expect(argumentos[argumentos.indexOf("--allowedTools") + 1]).toBe("mcp__moductus__sessoes__listar");
  });

  test("sessão nova leva o histórico curto; continuando, só o que veio depois do agente", () => {
    const mensagens = [
      { papel: "usuario" as const, texto: "Tem PR esperando?" },
      { papel: "agente" as const, texto: "Um, o #12." },
      { papel: "usuario" as const, texto: "Resume ele." },
      { papel: "usuario" as const, texto: "Em uma frase." },
    ];
    expect(montarPrompt(pedido({ mensagens }))).toBe(
      "Conversa até aqui:\nUsuário: Tem PR esperando?\nVocê: Um, o #12.\n\nMensagem nova:\nResume ele.\n\nEm uma frase.",
    );
    expect(montarPrompt(pedido({ mensagens, continuarDe: "s1" }))).toBe("Resume ele.\n\nEm uma frase.");
  });
});

/** A sessão gravada até antes do `result`: o CLI ainda está trabalhando. */
function gravadaSemResult(): string {
  const destino = join(pasta, "sem-result.jsonl");
  const linhas = readFileSync(gravada("sessao-com-ferramenta.jsonl"), "utf8").split(/\r?\n/);
  const corte = linhas.findIndex((l) => l.includes('"type":"result"'));
  writeFileSync(destino, linhas.slice(0, corte).join("\n"));
  return destino;
}

async function drenar(eventos: AsyncIterator<EventoAgente>): Promise<void> {
  for (;;) if ((await eventos.next()).done) return;
}

function vivo(processo: ChildProcessWithoutNullStreams | undefined): boolean {
  return processo !== undefined && processo.exitCode === null && processo.signalCode === null;
}

/** Se o processo do pid ainda existe (sinal 0 só pergunta). */
function pidVivo(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function esperarSaida(processo: ChildProcessWithoutNullStreams | undefined): Promise<void> {
  if (!processo || processo.exitCode !== null || processo.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => processo.once("close", () => resolve()));
}
