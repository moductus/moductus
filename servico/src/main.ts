import { mkdirSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { VERSAO_PROTOCOLO, type EstadoConfig, type MudancaFinancas } from "@moductus/contrato";
import { RepositorioAgentes, ServicoAgentes } from "./agentes/agentes.ts";
import { autorizarPorAprovacao } from "./agentes/autorizar.ts";
import { RepositorioExecucoes, ServicoExecucoes } from "./agentes/execucoes.ts";
import { aberturaMcpDoRuntime } from "./agentes/mcp.ts";
import { classificadorPeloRuntime, Roteador } from "./agentes/roteador.ts";
import { encerrarInterrompidas, Runtime } from "./agentes/runtime.ts";
import { redacaoPelaAlba, VigiaAlba } from "./agentes/vigias/alba.ts";
import { RepositorioMarcasDosVigias } from "./agentes/vigias/marcas.ts";
import { resumoDoDiaDoNuno, resumoDoFechamentoDoNuno, VigiaNuno } from "./agentes/vigias/nuno.ts";
import { resumoDoDiaDaTula, resumoDoFechamentoDaTula, VigiaTula } from "./agentes/vigias/tula.ts";
import { Agendador, RepositorioDisparos } from "./agendador/agendador.ts";
import { abrirServidorWs, type ServidorWs } from "./api/servidor.ts";
import { RepositorioAprovacoes, ServicoAprovacoes } from "./aprovacoes/aprovacoes.ts";
import { RepositorioAgenda, ServicoAgenda } from "./areas/agenda/agenda.ts";
import { RepositorioTarefasDoDia } from "./areas/agenda/tarefas-do-dia.ts";
import { ServicoCaptura } from "./areas/captura/captura.ts";
import { atendentesDaCaptura } from "./areas/captura/canal.ts";
import { interpretePeloRuntime } from "./areas/captura/modelo.ts";
import { ServicoContagens, sessoesEsperando } from "./areas/contagens.ts";
import {
  motivoDaCasca,
  PrimeiraAtividade,
  RepositorioAtividade,
  type MotivoAtividade,
} from "./areas/dia/atividade.ts";
import { ServicoBriefing, type ResumoDoAgente } from "./areas/dia/briefing.ts";
import { atendentesDasRotinas } from "./areas/dia/canal.ts";
import { ServicoFechamento } from "./areas/dia/fechamento.ts";
import { RepositorioRotinas, ServicoRotinas } from "./areas/dia/horarios.ts";
import { ServicoIgnorados } from "./areas/dia/ignorados.ts";
import { RelogioDoDia } from "./areas/dia/relogio.ts";
import { RepositorioRegistroRotinas } from "./areas/dia/rotinas.ts";
import { TempoDoDia } from "./areas/dia/tempo.ts";
import { atendentesDasCategorias } from "./areas/financas/canal-categorias.ts";
import { RepositorioCategorias, ServicoCategorias } from "./areas/financas/categorias.ts";
import { atendentesDasContas } from "./areas/financas/canal.ts";
import { RepositorioContas, ServicoContas } from "./areas/financas/contas.ts";
import { atendentesDasDividas } from "./areas/financas/canal-dividas.ts";
import { RepositorioDividas, ServicoDividas } from "./areas/financas/dividas.ts";
import { atendentesDosLancamentos } from "./areas/financas/canal-lancamentos.ts";
import { atendentesDoComprovante } from "./areas/financas/canal-comprovante.ts";
import { atendentesDaImportacao } from "./areas/financas/canal-importacao.ts";
import { estruturadorPeloRuntime, ServicoComprovante } from "./areas/financas/comprovante.ts";
import { RepositorioImportacoes, ServicoImportacao } from "./areas/financas/importacao/importacao.ts";
import { PerfisCsv } from "./areas/financas/importacao/perfis-csv.ts";
import { sugeridorPeloRuntime } from "./areas/financas/importacao/sugestoes.ts";
import { RepositorioLancamentos, ServicoLancamentos } from "./areas/financas/lancamentos.ts";
import { atendentesDoOrcamento } from "./areas/financas/canal-orcamento.ts";
import { RepositorioOrcamento, ServicoOrcamento } from "./areas/financas/orcamento.ts";
import { atendentesDosPlanos } from "./areas/financas/canal-planos.ts";
import { RepositorioPlanos, ServicoPlanos } from "./areas/financas/planos.ts";
import { atendentesDasRecorrencias } from "./areas/financas/canal-recorrencias.ts";
import { RepositorioRecorrencias, ServicoRecorrencias } from "./areas/financas/recorrencias.ts";
import { atendentesDosRelatorios } from "./areas/financas/canal-relatorios.ts";
import { ServicoRelatorios } from "./areas/financas/relatorios.ts";
import { atendentesDoFoco, ouvirAtalhoDoFoco } from "./areas/foco/canal.ts";
import { RepositorioFoco, ServicoFoco } from "./areas/foco/foco.ts";
import { RepositorioLembretes, ServicoLembretes } from "./areas/lembretes/lembretes.ts";
import { RepositorioNotas, ServicoNotas } from "./areas/notas/notas.ts";
import { atendentesDasTarefas } from "./areas/tarefas/canal.ts";
import { RepositorioTarefas } from "./areas/tarefas/repositorio.ts";
import { ServicoTarefas } from "./areas/tarefas/tarefas.ts";
import { abrirBanco, pastaDeDados, portable } from "./banco/conexao.ts";
import { ligarBandeja } from "./bandeja/bandeja.ts";
import { converterPelaConfig, ServicoCambio, vigiarCotacao } from "./cambio/cambio.ts";
import { AutorizacoesDeArquivo } from "./arquivos/autorizacoes.ts";
import { atendentesDosArquivos } from "./arquivos/canal.ts";
import { lerTextoDaImagem } from "./arquivos/texto-da-imagem.ts";
import { abrirPelaCasca, projetosNaCasca } from "./casca/abrir.ts";
import { ambientePelaCasca } from "./casca/ambiente.ts";
import { avisosPelaCasca, CLIQUE_NO_AVISO, lerClique } from "./casca/avisos.ts";
import { CanalCasca } from "./casca/canal.ts";
import { credenciaisPelaCasca } from "./casca/credenciais.ts";
import { ocrPelaCasca } from "./casca/ocr.ts";
import { painelPelaCasca } from "./casca/painel.ts";
import { RepositorioConfig, ServicoConfig, type AplicadorNativo } from "./config/config.ts";
import { alternarPrivacidade, ouvirAtalhoDaPrivacidade, vigiarPrivacidade } from "./config/privacidade.ts";
import { RepositorioConexoes, ServicoConexoes } from "./conexoes/conexoes.ts";
import { RepositorioConversas, ServicoConversas } from "./conversas/conversas.ts";
import { executorGh } from "./conexoes/github/gh.ts";
import { RepositorioGithub, ServicoGithub } from "./conexoes/github/github.ts";
import { ferramentasAgenda } from "./ferramentas/agenda/agenda.ts";
import { Catalogo } from "./ferramentas/catalogo.ts";
import { ferramentasInternasDaTula } from "./ferramentas/financas/internas.ts";
import { ferramentasLeituraDaTula } from "./ferramentas/financas/leitura.ts";
import { ferramentasFoco } from "./ferramentas/foco/foco.ts";
import { ferramentasGithub } from "./ferramentas/github/github.ts";
import { ferramentasLembretes } from "./ferramentas/lembretes/lembretes.ts";
import { ferramentasNotas } from "./ferramentas/notas/notas.ts";
import { ferramentasSessoes } from "./ferramentas/sessoes/sessoes.ts";
import { ferramentasTarefas } from "./ferramentas/tarefas/tarefas.ts";
import { ferramentasUso } from "./ferramentas/uso/uso.ts";
import { abrirServidorMcp } from "./mcp/servidor.ts";
import { MIGRACOES } from "./migracoes/index.ts";
import { avisarAprovacoes } from "./notificacoes/aprovacoes.ts";
import { avisarContexto, avisarDoVigia } from "./notificacoes/nuno.ts";
import { RepositorioNotificacoes, ServicoNotificacoes } from "./notificacoes/notificacoes.ts";
import { ServicoOutroPc } from "./outro-pc/outro-pc.ts";
import { RepositorioPrimeiroUso, ServicoPrimeiroUso } from "./primeiro-uso/primeiro-uso.ts";
import { fabricaClaudeCli, rotaPreToolUse, type AberturaMcp } from "./provedores/claude-cli/claude-cli.ts";
import { detectar } from "./provedores/deteccao.ts";
import { listarModelos } from "./provedores/openai-compativel/modelos.ts";
import { fabricaOpenAiCompativel } from "./provedores/openai-compativel/openai-compativel.ts";
import { RepositorioProvedores, ServicoProvedores } from "./provedores/provedores.ts";
import { RegistroProvedores } from "./provedores/registro.ts";
import { TRANSCRIPTS_DO_DISCO } from "./sessoes/contexto.ts";
import { caminhoSettingsClaude, LigacaoClaudeCode } from "./sessoes/ligacao.ts";
import { atenderHooks } from "./sessoes/permissao.ts";
import { abrirReceptorHooks, portaDosHooks } from "./sessoes/receptor.ts";
import { RepositorioSessoes, ServicoSessoes } from "./sessoes/sessoes.ts";
import { tokenDosHooks } from "./sessoes/token.ts";
import pacote from "../package.json" with { type: "json" };

/**
 * moductus-servico: sobe pela casca como sidecar. Recebe a pasta de dados e o token
 * por variável de ambiente, abre o servidor em 127.0.0.1 numa porta aleatória e avisa
 * a casca pelo stdout. Se cair, a casca sobe outro.
 */
const banco = abrirBanco(pastaDeDados());
const canal = new CanalCasca(process.stdout);
canal.ouvir(process.stdin);

const token = process.env.MODUCTUS_TOKEN;
if (!token) {
  console.error("MODUCTUS_TOKEN ausente: o serviço só sobe pela casca");
  process.exit(1);
}

/** A casca aplica o que é nativo e responde { ok, falhas_atalhos } ou { erro }. */
const nativo: AplicadorNativo = {
  async aplicar(config, mudou) {
    const r = await canal.pedir<{ erro?: string; falhas_atalhos?: Record<string, string> }>({
      tipo: "aplicar",
      config,
      mudou,
    });
    if (r.erro) throw new Error(r.erro);
    return { falhasAtalhos: r.falhas_atalhos ?? {} };
  },
};

let servidor: ServidorWs | null = null;
// Os vigias do Nuno (F2-26) nascem com o runtime; os eventos de antes disso não pedem julgamento.
let vigiaNuno: VigiaNuno | null = null;
// Os vigias da Alba (F3-28) nascem com o relógio do dia; a agenda que muda antes disso não perde nada.
let vigiaAlba: VigiaAlba | null = null;
// Os vigias da Tula nascem com as áreas do dinheiro; o que muda antes disso não perde nada.
let vigiaTula: VigiaTula | null = null;
// O foco (F3-18) nasce com o relógio do dia, mais adiante; até lá, ninguém está em foco.
let foco: ServicoFoco | null = null;
// O fechamento do dia (F3-30) também; até lá, o dia não está encerrado.
let fechamentoDoDia: ServicoFechamento | null = null;
const repositorioConfig = new RepositorioConfig(banco);
// A cotação nova vale já (F3-08), venha de config.definir ou de config.importar: os dois passam
// pelo aviso abaixo. A reação (acordar quem saiu do teto) nasce com o runtime, mais adiante.
let reagirACotacao: () => void = () => {};
const cotacaoMudou = vigiarCotacao(repositorioConfig.ler().cambio, () => reagirACotacao());
// As contagens das áreas (F3-20) nascem depois das áreas que contam; até lá, recontar não faz nada.
let recontarAreas: () => void = () => {};
// O relógio do dia (F3-17) nasce mais adiante; o fuso que muda antes disso não tem o que rearmar.
let rearmarRelogio: () => void = () => {};
// A bandeja nasce com o time, mais adiante; o modo privacidade que muda antes disso só avisa as janelas.
let atualizarBandeja: () => void = () => {};
// O modo privacidade (F4-29, ADR-0047): ligado pelo atalho, pela bandeja ou em Configurações, todos
// por `config.definir`; as janelas mascaram com o `privacidade.mudou` e a bandeja marca o item.
const privacidadeMudou = vigiarPrivacidade(repositorioConfig.ler().privacidade, (privacidade) => {
  servidor?.emitir("privacidade.mudou", privacidade);
  atualizarBandeja();
});
const config = new ServicoConfig(
  repositorioConfig,
  nativo,
  (estado: EstadoConfig) => {
    servidor?.emitir("config.mudou", estado);
    cotacaoMudou(estado.config.cambio);
    privacidadeMudou(estado.config.privacidade);
    // O fuso pode ter mudado: o "hoje" das tarefas muda junto, e as horas das rotinas e dos
    // lembretes caem em outro instante.
    recontarAreas();
    rearmarRelogio();
  },
  portable(),
);
const primeiroUso = new ServicoPrimeiroUso(new RepositorioPrimeiroUso(banco), (estado) =>
  servidor?.emitir("primeiroUso.mudou", estado),
);
const outroPc = new ServicoOutroPc(config, banco, {
  versaoApp: pacote.version,
  versaoEsquema: MIGRACOES.length,
  pcOrigem: hostname(),
});
// Notificações (F2-20): preferência por agente e tipo, ponto no dock e aviso do Windows pela casca.
const agentesDoTime = new RepositorioAgentes(banco);
const notificacoes = new ServicoNotificacoes(
  new RepositorioNotificacoes(banco),
  {
    agentes: () => agentesDoTime.agentes().map((a) => ({ id: a.id, nome: a.nome })),
    silencio: () => config.obter().config.silencio,
    windows: avisosPelaCasca(canal),
    // Com um foco correndo, o Windows só mostra aprovações e lembretes; na pausa, tudo volta.
    emFoco: () => foco?.emFoco() ?? false,
    // Com o dia encerrado, o mesmo até a manhã, venha o silêncio ligado ou não.
    diaEncerrado: () => fechamentoDoDia?.diaEncerrado() ?? false,
    // Com o modo privacidade ligado, o aviso do Windows sai sem o valor; o histórico fica inteiro.
    privacidade: () => config.obter().config.privacidade.ativo,
  },
  {
    estado: (estado) => servidor?.emitir("notificacoes.mudou", estado),
    nova: (notificacao) => servidor?.emitir("notificacoes.nova", notificacao),
    naoVistas: (lista) => servidor?.emitir("notificacoes.naoVistas", lista),
  },
);
const leituraSessoes = new RepositorioSessoes(banco);
const avisarAprovacao = avisarAprovacoes(
  notificacoes,
  { obter: (id) => aprovacoes.obter(id), decidir: (pedido) => aprovacoes.decidir(pedido) },
  {
    nomeDoAgente: (id) => agentesDoTime.agente(id)?.nome ?? null,
    projetoDaSessao: (id) => {
      const projetoId = leituraSessoes.sessao(id)?.projetoId;
      return projetoId ? (leituraSessoes.projeto(projetoId)?.nome ?? null) : null;
    },
  },
);
canal.aoAvisar(CLIQUE_NO_AVISO, (aviso) => {
  const clique = lerClique(aviso);
  if (!clique) return;
  notificacoes
    .aoClicar(clique.id, clique.botao)
    .catch((erro: unknown) => console.error(`notificações: clique no aviso falhou: ${String(erro)}`));
});
const avisarContextoAoUsuario = avisarContexto(notificacoes);
// A casca só abre arquivo de projeto que conhece (ADR-0038): ela recebe as pastas ao subir e quando
// chega sessão de projeto novo.
const projetosDaCasca = projetosNaCasca(abrirPelaCasca(canal), () => sessoes.projetos());
const sessoes = new ServicoSessoes(
  new RepositorioSessoes(banco),
  (mudanca) => {
    servidor?.emitir("sessoes.mudou", mudanca);
    projetosDaCasca.aoMudarSessao(mudanca.sessao.projetoId);
    vigiaNuno?.aoMudarSessao(mudanca);
    // A missão do Nuno nos Primeiros passos (F2-32): a primeira sessão do Claude Code que chega.
    if (mudanca.sessao.ferramenta === "claude-code") primeiroUso.sessaoDoClaudeCode();
  },
  {
    transcripts: TRANSCRIPTS_DO_DISCO,
    // O aviso de contexto vai às notificações (preferência do Nuno, ponto, Windows) e ao vigia.
    aoAvisarContexto: (aviso) => {
      avisarContextoAoUsuario(aviso);
      vigiaNuno?.aoAvisarContexto(aviso);
    },
  },
);
projetosDaCasca.mandar();
const aprovacoes = new ServicoAprovacoes(new RepositorioAprovacoes(banco), {
  aprovacao: (aprovacao) => {
    servidor?.emitir("aprovacoes.mudou", aprovacao);
    recontarAreas();
    avisarAprovacao(aprovacao).catch((erro: unknown) =>
      console.error(`notificações: aviso da aprovação falhou: ${String(erro)}`),
    );
  },
  regras: (regras) => servidor?.emitir("regras.mudou", regras),
});
// Quem segurava a resposta dos hooks do terminal era o serviço que caiu: esses cartões expiram.
aprovacoes.expirarDoTerminal();
const repositorioConexoes = new RepositorioConexoes(banco);
const github = new ServicoGithub(new RepositorioGithub(banco), repositorioConexoes, executorGh(), {
  github: (situacao) => {
    servidor?.emitir("github.mudou", situacao);
    recontarAreas();
    vigiaNuno?.aoLerGithub(situacao);
  },
  conexao: (conexao) => servidor?.emitir("conexoes.mudou", conexao),
});
const conexoes = new ServicoConexoes(
  repositorioConexoes,
  {
    github,
    ligacao: new LigacaoClaudeCode({
      caminho: caminhoSettingsClaude(),
      porta: portaDosHooks(),
      memoria: join(pastaDeDados(), "ligacao-claude-code.json"),
      copiasForaDoLink: join(pastaDeDados(), "copias", "claude-code"),
    }),
    ambiente: ambientePelaCasca(canal),
    token: () => tokenDosHooks(credenciaisPelaCasca(canal)),
  },
  (conexao) => servidor?.emitir("conexoes.mudou", conexao),
);

/**
 * Os adaptadores de modelo que esta versão tem. O CLI roda numa pasta própria, para não herdar
 * CLAUDE.md nem `.claude/` de um projeto qualquer, e recebe as ferramentas do agente pelo MCP do
 * Moductus. Sem o MCP, o agente ainda conversa, só sem ferramentas. As APIs compatíveis com OpenAI
 * rodam o ciclo de ferramentas no serviço e leem a chave do Gerenciador de Credenciais a cada uso.
 */
function registrarProvedores(mcp: AberturaMcp | undefined): RegistroProvedores {
  const pastaDoClaudeCli = join(pastaDeDados(), "claude-cli");
  mkdirSync(pastaDoClaudeCli, { recursive: true });
  const api = fabricaOpenAiCompativel({ credenciais: credenciaisPelaCasca(canal) });
  return new RegistroProvedores()
    .registrar("claude-cli", fabricaClaudeCli({ pasta: pastaDoClaudeCli, mcp }))
    .registrar("openai-compativel", api)
    .registrar("openai", api);
}

// Servidor MCP do Moductus (F2-11): cada execução em CLI abre o próprio acesso, e as chamadas rodam
// pelo executor da execução no runtime (escopo, cartão e registro). O mesmo acesso atende o
// PreToolUse do CLI (F2-12).
const servidorMcp = await abrirServidorMcp(0, [rotaPreToolUse]).catch((erro: unknown) => {
  console.error(`MCP do Moductus fora do ar: ${String(erro)}`);
  return null;
});
if (servidorMcp) console.error(`MCP do Moductus na porta ${servidorMcp.porta}`);

// Runtime dos agentes (F2-15).
const provedores = registrarProvedores(
  servidorMcp
    ? aberturaMcpDoRuntime(servidorMcp, (execucaoId) => runtime.executorDaExecucao(execucaoId))
    : undefined,
);
const repositorioExecucoes = new RepositorioExecucoes(banco);
// As horas e os dias do briefing e do fechamento (F3-45, Configurações › O dia); os dias delas são
// os dias de trabalho, fora dos quais a agenda não tem expediente.
const repositorioRotinas = new RepositorioRotinas(banco);
// Agenda (F3-16): o calendário local, o livre no expediente de `config` e o encaixe da Alba, que
// só o clique aplica e o histórico desfaz.
const agenda = new ServicoAgenda(
  {
    repo: new RepositorioAgenda(banco),
    tarefas: new RepositorioTarefasDoDia(banco),
    chamadas: repositorioExecucoes,
    lerDia: () => ({ ...repositorioConfig.ler().dia, diasDeTrabalho: repositorioRotinas.diasDeTrabalho() }),
  },
  {
    mudou: (mudanca) => {
      servidor?.emitir("agenda.mudou", mudanca);
      vigiaAlba?.agendaMudou();
    },
    calendarios: (calendarios) => {
      servidor?.emitir("agenda.calendarios", calendarios);
      vigiaAlba?.agendaMudou();
    },
  },
);
// O dia das ferramentas da Alba: "hoje" e "amanhã" no fuso de config, lido a cada pergunta.
const tempoDoDia = new TempoDoDia(() => repositorioConfig.ler().dia.fuso);

// As ferramentas de cada área (F2-26: as do Nuno; F3-26: as da Alba); cada agente só vê as da lista
// dele. As das áreas que nascem mais adiante entram quando elas nascem, antes do servidor abrir.
const catalogo = new Catalogo([
  ...ferramentasSessoes(sessoes),
  ...ferramentasUso(sessoes),
  ...ferramentasGithub(github),
  ...ferramentasAgenda(agenda, tempoDoDia),
]);
const repositorioAgentes = new RepositorioAgentes(banco);
// Quem rodava essas execuções era o serviço que parou: fecham como erro e os cartões delas expiram.
const interrompidas = encerrarInterrompidas(repositorioExecucoes, aprovacoes);
if (interrompidas.length > 0)
  console.error(`execuções interrompidas na última subida: ${interrompidas.length}`);
const runtime = new Runtime(
  {
    agentes: repositorioAgentes,
    execucoes: repositorioExecucoes,
    provedores,
    catalogo,
    autorizar: autorizarPorAprovacao(aprovacoes),
  },
  {
    execucao: (execucao) => {
      servidor?.emitir("execucoes.mudou", execucao);
      // O que custou muda o gasto de hoje contra o teto, que vem com o agente.
      if (execucao.fim !== null && execucao.custoEstimadoMicrodolares !== null)
        emitirAgente(execucao.agenteId);
    },
    agente: (agenteId) => {
      const agente = agentes.procurar(agenteId);
      if (agente) servidor?.emitir("agentes.mudou", agente);
      // O Nuno retomou ou acordou: o vigia confere o que anotou enquanto ele não podia chamar o modelo.
      if (agente) vigiaNuno?.aoMudarAgente(agente);
      bandeja.atualizar();
    },
  },
  // O teto diário vale na moeda escolhida, pela cotação da configuração (ADR-0040).
  { emCentavos: converterPelaConfig(() => config.obter().config.cambio) },
);
const agentes = new ServicoAgentes(
  repositorioAgentes,
  catalogo,
  (agente) => runtime.situacao(agente),
  runtime.estados,
);
/** Avisa as janelas de um agente que mudou (estado, modelo ou o gasto de hoje). */
function emitirAgente(agenteId: string): void {
  const agente = agentes.procurar(agenteId);
  if (agente) servidor?.emitir("agentes.mudou", agente);
}
// Pausar pela bandeja (F2-18): o menu do ícone mostra o estado de cada agente e se refaz quando muda.
const bandeja = ligarBandeja({
  agentes,
  canal,
  privacidade: {
    ativo: () => config.obter().config.privacidade.ativo,
    alternar: () => alternarPrivacidade(config),
  },
});
atualizarBandeja = () => bandeja.atualizar();
// A cotação mudou: o gasto de hoje muda, e o teto vale de novo para cada agente (acorda ou adormece).
reagirACotacao = () => {
  for (const agente of repositorioAgentes.agentes()) {
    runtime.estados.tetoMudou(agente.id);
    emitirAgente(agente.id);
  }
  bandeja.atualizar();
};
// "Buscar cotação" (ADR-0040): só quando o usuário pede, e o valor só vale depois de confirmado.
const cambio = new ServicoCambio();
// Provedores (F2-08): detecção dos CLIs, configuração e o teste de verdade, pelo registro do runtime.
const servicoProvedores = new ServicoProvedores(
  new RepositorioProvedores(banco),
  {
    credenciais: credenciaisPelaCasca(canal),
    registro: provedores,
    detectar: () => detectar({ atende: (tipo) => provedores.atende(tipo) }),
    listarModelos: (destino, sinal) => listarModelos(destino, { sinal }),
  },
  {
    provedores: (lista) => servidor?.emitir("provedores.mudou", lista),
    agentesMudaram: (ids) => {
      for (const id of ids) {
        const agente = agentes.procurar(id);
        if (agente) servidor?.emitir("agentes.mudou", agente);
      }
      bandeja.atualizar();
    },
    // Só vêm os que dormem pelo provedor; quem dorme pelo teto continua dormindo.
    provedorVoltou: (ids) => ids.forEach((id) => runtime.estados.acordar(id)),
  },
);
vigiaNuno = new VigiaNuno({
  executar: (pedido) => runtime.executar(pedido),
  githubConhecido: github.obter().itens,
  avisar: avisarDoVigia(notificacoes),
  detalhar: (alvo) => github.detalhe(alvo),
});
const execucoes = new ServicoExecucoes(repositorioExecucoes, catalogo, {
  mudou: (execucao) => servidor?.emitir("execucoes.mudou", execucao),
});
// Conversas (F2-19): o roteamento classifica pelo modelo da Alba o que as regras não pegam.
const conversas = new ServicoConversas(
  {
    repo: new RepositorioConversas(banco),
    agentes: repositorioAgentes,
    runtime,
    roteador: new Roteador(classificadorPeloRuntime(runtime, repositorioAgentes)),
  },
  {
    conversa: (conversa) => servidor?.emitir("conversas.mudou", conversa),
    mensagem: (mensagem) => servidor?.emitir("conversas.mensagem", mensagem),
    parcial: (parcial) => servidor?.emitir("conversas.parcial", parcial),
  },
);
// Notas (F3-19): salvam com a versão que a janela conhece; o bloco rápido fica fixo no topo.
const notas = new ServicoNotas(new RepositorioNotas(banco), {
  mudou: (mudanca) => servidor?.emitir("notas.mudou", mudanca),
});
// Relógio do dia (F3-17, ADR-0032): lembretes disparam por um timer próprio, sem modelo e sem rede.
const relogio = new RelogioDoDia();
rearmarRelogio = () => relogio.mudou();
// Mudar a hora do briefing ou a de parar rearma o relógio: vale já hoje (F3-45).
const rotinas = new ServicoRotinas({
  repo: repositorioRotinas,
  emitir: (lista) => servidor?.emitir("rotinas.mudou", lista),
  relogio,
});
const lembretes = new ServicoLembretes(
  new RepositorioLembretes(banco),
  {
    lerFuso: () => repositorioConfig.ler().dia.fuso,
    notificacoes,
    relogio,
  },
  {
    mudou: (mudanca) => {
      servidor?.emitir("lembretes.mudou", mudanca);
      // Disparou, adiou, concluiu ou virou perdido: os atrasados das contagens mudam.
      recontarAreas();
    },
    hoje: (hoje) => servidor?.emitir("lembretes.hoje", hoje),
  },
);
relogio.registrar(lembretes);
// Foco (F3-18): o fim de cada etapa pelo mesmo relógio; a janela conta o tempo pelo fim planejado.
const servicoFoco = new ServicoFoco(
  new RepositorioFoco(banco),
  { lerDia: () => repositorioConfig.ler().dia, notificacoes, relogio },
  { mudou: (estado) => servidor?.emitir("foco.mudou", estado) },
);
foco = servicoFoco;
relogio.registrar(servicoFoco);
// Tarefas (F3-15): "hoje" no fuso de config; a tarefa com hora mantém o lembrete ligado a ela.
const tarefas = new ServicoTarefas(
  new RepositorioTarefas(banco),
  { lerFuso: () => repositorioConfig.ler().dia.fuso, notas },
  {
    tarefas: (mudanca) => {
      servidor?.emitir("tarefas.mudou", mudanca);
      recontarAreas();
    },
    listas: (listas) => servidor?.emitir("listas.mudou", listas),
    // O lembrete da tarefa muda pelas Tarefas: o relógio se rearma e o aviso da ocorrência trocada sai.
    lembretes: (mudanca) => {
      servidor?.emitir("lembretes.mudou", mudanca);
      lembretes.mudaramPorFora(mudanca);
      recontarAreas();
    },
  },
);
// O que mudou no dinheiro vai às janelas e reconta o que vence (F4-15): lançar, pagar a fatura ou
// pausar uma recorrente muda o número da barra lateral e do dock no mesmo aviso.
const financasMudaram = (mudanca: MudancaFinancas) => {
  servidor?.emitir("financas.mudou", mudanca);
  recontarAreas();
  vigiaTula?.financasMudaram();
};
// Até onde os vigias olharam, a pergunta dos ignorados, as sugestões de recorrente respondidas e as
// propostas de regra esperando resposta (vigias_marcas, deste PC).
const marcasDosVigias = new RepositorioMarcasDosVigias(banco);
// Categorias e regras da Tula (F4-10): a categorização por código do ADR-0045 e as propostas de
// regra que esperam resposta na tela de regras.
const categorias = new ServicoCategorias(
  new RepositorioCategorias(banco),
  { mudou: financasMudaram },
  { marcas: marcasDosVigias },
);
// Contas e cartões (F4-08): saldo derivado, fatura pelo dia de fechamento e "Pagar fatura".
const contas = new ServicoContas(
  new RepositorioContas(banco),
  { lerFuso: () => repositorioConfig.ler().dia.fuso },
  { mudou: financasMudaram },
);
// Lançamentos (F4-09): transferência com dois lados, parcelas por fatura, busca e resumo do mês.
const lancamentos = new ServicoLancamentos(
  new RepositorioLancamentos(banco),
  { contas, categorias, lerFuso: () => repositorioConfig.ler().dia.fuso },
  { mudou: financasMudaram },
);
// Orçamento (F4-11): limite por categoria, semana contra o previsto e remanejar com desfazer.
const orcamento = new ServicoOrcamento(
  new RepositorioOrcamento(banco),
  { lancamentos, lerFuso: () => repositorioConfig.ler().dia.fuso },
  { mudou: financasMudaram },
);
// Dívidas (F4-13): custo total pela amortização, pagamento ligado a lançamento e simulação na hora.
const dividas = new ServicoDividas(
  new RepositorioDividas(banco),
  { lancamentos, lerFuso: () => repositorioConfig.ler().dia.fuso },
  { mudou: financasMudaram },
);
// Planos (F4-14): o guardado pelos movimentos, o aporte sugerido pelo prazo e a conclusão no alvo.
const planos = new ServicoPlanos(
  new RepositorioPlanos(banco),
  { lerFuso: () => repositorioConfig.ler().dia.fuso },
  { mudou: financasMudaram },
);
// Recorrentes (F4-12): a próxima data pela regra do relógio do dia e a detecção que só sugere.
const recorrencias = new ServicoRecorrencias(
  new RepositorioRecorrencias(banco),
  { lerFuso: () => repositorioConfig.ler().dia.fuso, marcas: marcasDosVigias },
  { mudou: financasMudaram },
);
// Resumo e relatórios (F4-15): o resumo do mês com o saldo, a fatura da vez, o total do orçamento e
// a sobra prevista; o mês contra os três anteriores, "quanto gastei com X" e o que vence em até 3
// dias, que é também a contagem das Finanças.
const relatorios = new ServicoRelatorios({
  lancamentos,
  categorias,
  contas,
  dividas,
  recorrencias,
  orcamento,
  lerFuso: () => repositorioConfig.ler().dia.fuso,
});
// Os vigias da Tula (AGENTS.md §6): orçamento no alerta e no limite, o que vence em até 3
// dias, a recorrente detectada e a virada do mês, no relógio do dia, sem modelo. Conferem quando o
// dinheiro muda e a cada dia novo; o que já avisou fica em `vigias_marcas`.
vigiaTula = new VigiaTula({
  lerFuso: () => repositorioConfig.ler().dia.fuso,
  orcamento,
  categorias,
  contas,
  relatorios,
  recorrencias,
  marcas: marcasDosVigias,
  avisar: (aviso) => notificacoes.avisar(aviso),
  relogio,
});
relogio.registrar(vigiaTula);
// As ferramentas da Tula: as de leitura (F4-23), com o número do relatório, e as internas (F4-24),
// que se desfazem pelo histórico; pelas mesmas funções das telas. Só ela tem `financas.*`,
// `dividas.*` e `planos.*`.
catalogo.registrar(
  ...ferramentasLeituraDaTula(
    { contas, categorias, lancamentos, relatorios, orcamento, dividas, planos },
    tempoDoDia,
  ),
  ...ferramentasInternasDaTula({ contas, categorias, lancamentos, orcamento, dividas, planos }, tempoDoDia),
);
// As ferramentas da Alba sobre as áreas do dia (F3-26); o `tarefas.criar` vale também para o Nuno.
catalogo.registrar(
  ...ferramentasTarefas(tarefas, tempoDoDia),
  ...ferramentasLembretes(lembretes, tempoDoDia),
  ...ferramentasFoco(servicoFoco, tempoDoDia),
  ...ferramentasNotas(notas),
);
// Captura rápida (F3-32, ADR-0034): o entendedor de frases e, quando ele não reconhece nada além do
// título, o modelo da Alba com prazo de 8 s. Lança pela área de cada tipo; o desfazer vale por 10 s.
// O gasto (F4-27) vai aos lançamentos da Tula, com a conta, a categoria e a linha do orçamento.
const captura = new ServicoCaptura({
  lerFuso: () => repositorioConfig.ler().dia.fuso,
  tarefas,
  lembretes,
  agenda,
  notas,
  financas: { contas, categorias, lancamentos, orcamento },
  interpretar: interpretePeloRuntime(runtime, repositorioAgentes),
  pediuLembrete: () => primeiroUso.lembretePedido(),
});
// O briefing e o fechamento leem as rotinas e o registro delas, e abrem o painel Hoje pela casca.
const repositorioAtividade = new RepositorioAtividade(banco);
const registroRotinas = new RepositorioRegistroRotinas(banco);
const painelDoDock = painelPelaCasca(canal);
const painelHoje = { mostrar: () => painelDoDock.mostrar("hoje"), aberto: () => painelDoDock.aberto("hoje") };
// O resumo de cada agente nas rotinas (ADR-0039); a Faina ainda não tem o dela. No briefing, a Tula
// diz a semana contra o previsto e o que vence em até 3 dias, e o Nuno conta o que espera você no
// GitHub; no fechamento, a Tula diz o gasto do dia e pergunta o que faltou lançar, e o Nuno, as
// sessões ainda abertas, PRs e CI.
const nomeDoNuno = () => agentesDoTime.agente("nuno")?.nome ?? "Nuno";
const nomeDaTula = () => agentesDoTime.agente("tula")?.nome ?? "Tula";
const fontesDaTula = {
  lerFuso: () => repositorioConfig.ler().dia.fuso,
  orcamento,
  relatorios,
  lancamentos,
};
const resumosDoTime: ResumoDoAgente[] = [
  {
    agenteId: "tula",
    get nome() {
      return nomeDaTula();
    },
    resumoDoDia: () => resumoDoDiaDaTula(fontesDaTula),
  },
  {
    agenteId: "nuno",
    get nome() {
      return nomeDoNuno();
    },
    resumoDoDia: () => resumoDoDiaDoNuno(github.obter()),
  },
];
const resumosDoFechamento: ResumoDoAgente[] = [
  {
    agenteId: "tula",
    get nome() {
      return nomeDaTula();
    },
    resumoDoDia: () => resumoDoFechamentoDaTula(fontesDaTula),
  },
  {
    agenteId: "nuno",
    get nome() {
      return nomeDoNuno();
    },
    resumoDoDia: () => resumoDoFechamentoDoNuno(sessoes.listar().sessoes, github.obter()),
  },
];
// Pausado ou desligado, o agente não fala nas rotinas.
const estadoDoAgente = (agenteId: string) => agentes.procurar(agenteId)?.situacao.estado ?? null;
// O fechamento do dia (F3-30, ADR-0039): na hora de parar que o vigia da Alba avisa, linhas por
// código e a abertura pela Alba (sem modelo, o molde); "Adiar 30 min" volta pelo relógio do dia e
// "Encerrar o dia" cala o Windows até a manhã. Atende também `rotinas.hoje` e `rotinas.agir`.
const fechamento = new ServicoFechamento({
  lerFuso: () => repositorioConfig.ler().dia.fuso,
  agenda,
  tarefas,
  foco: servicoFoco,
  resumos: resumosDoFechamento,
  estadoDo: estadoDoAgente,
  redigir: redacaoPelaAlba(runtime, repositorioAgentes),
  registro: registroRotinas,
  rotinas: repositorioAtividade,
  painel: painelHoje,
  avisar: (aviso) => notificacoes.avisar(aviso),
  relogio,
  apareceu: (apresentacao) => servidor?.emitir("rotinas.apareceu", apresentacao),
});
fechamentoDoDia = fechamento;
relogio.registrar(fechamento);
// Rituais ignorados (F3-31, AGENTS.md §2 "Se você ignorar"): depois de 3 briefings fechados
// sozinhos seguidos, a Alba pergunta uma vez se deixa o briefing mais curto ou desliga.
const ignorados = new ServicoIgnorados({
  lerFuso: () => repositorioConfig.ler().dia.fuso,
  registro: registroRotinas,
  marcas: marcasDosVigias,
  rotinas,
  emitir: (lista) => servidor?.emitir("rotinas.mudou", lista),
});
// Contagens das áreas (F3-20): a barra lateral do Sistema e os badges do dock leem daqui. As
// sessões esperando são os pedidos do terminal, como o Nuno no dock.
const leituraAprovacoes = new RepositorioAprovacoes(banco);
const leituraLembretes = new RepositorioLembretes(banco);
const leituraGithub = new RepositorioGithub(banco);
const contagens = new ServicoContagens(
  {
    tarefasPendentes: () => tarefas.pendentesDeHoje(),
    lembretesAtrasados: () => leituraLembretes.contarPerdidos(),
    sessoesEsperando: () => sessoesEsperando(leituraAprovacoes.pendentes()),
    devPrecisando: () => leituraGithub.contarPrecisandoDeMim(),
    // Faturas, parcelas de dívida e recorrentes que vencem em até 3 dias.
    financasVencendo: () => relatorios.contarVencendo(),
  },
  (novas) => servidor?.emitir("areas.contagens", novas),
);
recontarAreas = () => contagens.recontar();
contagens.recontar();
contagens.vigiar();

// Estados (F2-16): acorda quem passou da hora com o serviço parado e programa os despertadores.
// Depois, a fala que esperava resposta quando o serviço parou vai de novo à fila do agente.
runtime.estados.vigiar();
bandeja.atualizar();
conversas
  .retomarPendentes()
  .then((n) => n > 0 && console.error(`falas pendentes retomadas: ${n}`))
  .catch((erro: unknown) => console.error(`falas pendentes não retomadas: ${String(erro)}`));

// Arquivo do usuário (F4-20, ADR-0044): o caminho escolhido vira um id de uso único de 10 min, que a
// importação e o comprovante consomem; nenhuma ferramenta de agente recebe caminho nem id.
const autorizacoesDeArquivo = new AutorizacoesDeArquivo();
// Comprovante (F4-22, ADR-0043): o OCR do Windows na casca lê a imagem autorizada; os campos saem
// por código e, só sem valor ou data, a Tula estrutura o texto mascarado, sem ferramentas, em 15 s.
const comprovante = new ServicoComprovante({
  lerTexto: lerTextoDaImagem(autorizacoesDeArquivo, ocrPelaCasca(canal)),
  lancamentos,
  lerFuso: () => repositorioConfig.ler().dia.fuso,
  estruturar: estruturadorPeloRuntime(runtime, repositorioAgentes),
});
// Importar extrato (F4-19, ADR-0042, ADR-0045): ler pelo id de uso único, prévia com os repetidos e
// a categoria pela regra, pelo igual anterior e pela Tula em um lote só (sem ferramentas, 30 s), e
// lançar numa transação. As contas e as categorias que ela usa por dentro são as mesmas tabelas,
// caladas: o lote avisa uma vez só, pelo `financasMudaram`.
const calado = { mudou: () => {} };
const importacao = new ServicoImportacao(
  {
    repo: new RepositorioImportacoes(banco),
    autorizacoes: autorizacoesDeArquivo,
    perfis: new PerfisCsv(banco),
    contas: new ServicoContas(
      new RepositorioContas(banco),
      { lerFuso: () => repositorioConfig.ler().dia.fuso },
      calado,
    ),
    categorias: new ServicoCategorias(new RepositorioCategorias(banco), calado),
    lancamentos: new RepositorioLancamentos(banco),
    sugerir: sugeridorPeloRuntime(runtime, repositorioAgentes),
  },
  {
    mudou: financasMudaram,
    progresso: (progresso) => servidor?.emitir("importacao.progresso", progresso),
    concluiu: () => primeiroUso.extratoImportado(),
  },
);

servidor = await abrirServidorWs(token, {
  "sistema.ping": () => ({ protocolo: VERSAO_PROTOCOLO, pid: process.pid }),
  "config.obter": () => config.obter(),
  "config.definir": (mudanca) => config.definir(mudanca),
  "cambio.buscar": (pedido) => cambio.buscar(pedido.moeda),
  "config.exportar": (pedido) => outroPc.exportar(pedido),
  "config.previaImportar": (pedido) => outroPc.previa(pedido),
  "config.importar": (pedido) => outroPc.importar(pedido),
  "primeiroUso.obter": () => primeiroUso.obter(),
  "primeiroUso.concluir": (pedido) => primeiroUso.concluir(pedido),
  "primeiroUso.marcar": (pedido) => primeiroUso.marcar(pedido),
  "sessoes.listar": () => sessoes.listar(),
  "sessoes.eventos": (pedido) => sessoes.eventos(pedido),
  "sessoes.uso": (pedido) => sessoes.uso(pedido),
  "aprovacoes.pendentes": () => aprovacoes.pendentes(),
  "aprovacoes.decidir": (pedido) => aprovacoes.decidir(pedido),
  "regras.listar": () => aprovacoes.regras(),
  "regras.remover": (pedido) => aprovacoes.removerRegra(pedido),
  "conexoes.listar": () => conexoes.listar(),
  "conexoes.previa": (pedido) => conexoes.previa(pedido),
  "conexoes.ligar": (pedido) => conexoes.ligar(pedido),
  "conexoes.desligar": (pedido) => conexoes.desligar(pedido),
  "github.obter": () => github.obter(),
  "github.atualizar": () => github.atualizar(),
  "agentes.listar": () => agentes.listar(),
  "agentes.obter": (pedido) => agentes.obter(pedido),
  "agentes.capacidades": (pedido) => agentes.capacidades(pedido),
  "agentes.ligar": (pedido) => agentes.ligar(pedido),
  "agentes.pausar": (pedido) => agentes.pausar(pedido),
  "agentes.retomar": (pedido) => agentes.retomar(pedido),
  "agentes.acordar": (pedido) => agentes.acordar(pedido),
  // O cartão de teto (F3-08): solta mais até a meia-noite e a fila roda; o aviso sai pelo runtime.
  "agentes.liberarTeto": (pedido) => agentes.liberarTeto(pedido),
  // Configurações › Modelos (F2-32): vale na próxima execução; as janelas ficam sabendo pelo aviso.
  "agentes.definir": (mudanca) => {
    const agente = agentes.definir(mudanca);
    servidor?.emitir("agentes.mudou", agente);
    bandeja.atualizar();
    return agente;
  },
  // A página do agente (F3-04): volta ao de fábrica; o modelo e o estado ficam.
  "agentes.restaurarPadrao": (pedido) => {
    const agente = agentes.restaurarPadrao(pedido);
    servidor?.emitir("agentes.mudou", agente);
    bandeja.atualizar();
    return agente;
  },
  "execucoes.listar": (pedido) => execucoes.listar(pedido),
  "execucoes.obter": (pedido) => execucoes.obter(pedido),
  "execucoes.desfazer": (pedido) => execucoes.desfazer(pedido),
  "conversas.listar": () => conversas.listar(),
  "conversas.abrir": (pedido) => conversas.abrir(pedido),
  "conversas.mensagens": (pedido) => conversas.mensagens(pedido),
  "conversas.enviar": (pedido) => conversas.enviar(pedido),
  "conversas.arquivar": (pedido) => conversas.arquivar(pedido),
  "conversas.apagar": (pedido) => conversas.apagar(pedido),
  "conversas.parar": (pedido) => conversas.parar(pedido),
  "notificacoes.obter": () => notificacoes.obter(),
  "notificacoes.definir": (mudanca) => notificacoes.definir(mudanca),
  "notificacoes.restaurar": (pedido) => notificacoes.restaurar(pedido),
  "notificacoes.listar": (pedido) => notificacoes.listar(pedido),
  "notificacoes.naoVistas": () => notificacoes.naoVistas(),
  "notificacoes.marcarVistas": (pedido) => notificacoes.marcarVistas(pedido),
  "provedores.listar": () => servicoProvedores.listar(),
  "provedores.detectar": () => servicoProvedores.detectar(),
  "provedores.criar": (novo) => servicoProvedores.criar(novo),
  "provedores.definir": (mudanca) => servicoProvedores.definir(mudanca),
  "provedores.remover": (pedido) => servicoProvedores.remover(pedido),
  "provedores.testar": (pedido) => servicoProvedores.testar(pedido),
  "provedores.modelos": (pedido) => servicoProvedores.modelos(pedido),
  "notas.listar": (pedido) => notas.listar(pedido),
  "notas.obter": (pedido) => notas.obter(pedido),
  "notas.criar": (nova) => notas.criar(nova),
  "notas.salvar": (pedido) => notas.salvar(pedido),
  "notas.definir": (mudanca) => notas.definir(mudanca),
  "notas.apagar": (pedido) => notas.apagar(pedido),
  "notas.buscar": (pedido) => notas.buscar(pedido),
  ...atendentesDasTarefas(tarefas),
  ...atendentesDoFoco(servicoFoco),
  ...atendentesDasCategorias(categorias),
  "agenda.calendarios": () => agenda.calendarios(),
  "agenda.definirCalendario": (mudanca) => agenda.definirCalendario(mudanca),
  "agenda.consultar": (pedido) => agenda.consultar(pedido),
  "agenda.obterEvento": (pedido) => agenda.obterEvento(pedido),
  "agenda.criarEvento": (novo) => agenda.criarEvento(novo),
  "agenda.definirEvento": (mudanca) => agenda.definirEvento(mudanca),
  "agenda.apagarEvento": (pedido) => agenda.apagarEvento(pedido),
  "agenda.aplicarSugestao": (pedido) => agenda.aplicarSugestao(pedido),
  "lembretes.listar": (pedido) => lembretes.listar(pedido),
  "lembretes.hoje": () => lembretes.hoje(),
  "lembretes.criar": (novo) => lembretes.criar(novo),
  "lembretes.definir": (mudanca) => lembretes.definir(mudanca),
  "lembretes.adiar": (pedido) => lembretes.adiar(pedido),
  "lembretes.concluir": (pedido) => lembretes.concluir(pedido),
  "lembretes.cancelar": (pedido) => lembretes.cancelar(pedido),
  ...atendentesDaCaptura(captura),
  ...atendentesDasRotinas(fechamento, ignorados),
  "rotinas.listar": () => rotinas.listar(),
  "rotinas.definir": (mudanca) => rotinas.definir(mudanca),
  "areas.contagens": () => contagens.obter(),
  ...atendentesDasContas(contas),
  ...atendentesDosLancamentos(lancamentos),
  ...atendentesDoOrcamento(orcamento),
  ...atendentesDasDividas(dividas),
  ...atendentesDosPlanos(planos),
  ...atendentesDasRecorrencias(recorrencias),
  ...atendentesDosRelatorios(relatorios),
  // A fala de fim do mês no painel Finanças; antes de o vigia subir, nada.
  "financas.fimDoMes": () => vigiaTula?.fimDoMes() ?? null,
  ...atendentesDosArquivos(autorizacoesDeArquivo),
  ...atendentesDoComprovante(comprovante),
  ...atendentesDaImportacao(importacao),
});
console.error(`servico pronto na porta ${servidor.porta}, pid ${process.pid}`);
canal.avisar({ tipo: "pronto", porta: servidor.porta, pid: process.pid });
config
  .aplicarAoSubir()
  .catch((erro: unknown) => console.error(`configuração não aplicada ao subir: ${String(erro)}`));

// Hooks das sessões de IA (F2-21): sem o token ou com a porta ocupada, o resto do serviço segue.
sessoes.vigiar();
aprovacoes.vigiar();
// GitHub pelo `gh` (F2-25): lê agora e a cada 15 min, se a conexão não estiver desligada.
github.vigiar();

// Agendador (F2-17): horário, intervalo e evento. As áreas avisam os eventos internos por
// `agendador.emitir` (o tipo `EmitirEvento`). Na volta da suspensão (a casca avisa), depois do
// prazo para a rede voltar, o que venceu dispara uma vez só e o GitHub é lido (AGENTS.md §6).
const agendador = new Agendador({
  agentes: repositorioAgentes,
  disparos: new RepositorioDisparos(banco),
  runtime,
});
agendador.vigiar();
// A primeira atividade do dia (F3-27, ADR-0033): o desbloqueio ou o logon (a casca avisa
// `atividade`), a retomada e a subida, depois das 05:00 no fuso de config, ou o horário fixo do
// briefing, que o vigia da Alba confere no relógio do dia. Uma vez por dia, abre o briefing.
const leituraNotificacoes = new RepositorioNotificacoes(banco);
// O briefing da manhã (F3-29, ADR-0039): linhas por código, a abertura pela Alba sem ferramentas e
// com prazo (sem modelo, o molde), o registro em `rotinas_registro` e o painel Hoje pela casca; se
// ele ficar fechado 10 min sem resposta, o aviso do Windows sai pelo relógio do dia. O dia que
// ficou sem fechamento (o PC suspendeu antes da hora de parar) vira o "Ontem" no topo dele.
const briefing = new ServicoBriefing({
  lerFuso: () => repositorioConfig.ler().dia.fuso,
  agenda,
  tarefas,
  resumos: resumosDoTime,
  estadoDo: estadoDoAgente,
  redigir: redacaoPelaAlba(runtime, repositorioAgentes),
  registro: registroRotinas,
  painel: painelHoje,
  avisar: (aviso) => notificacoes.avisar(aviso),
  relogio,
  apareceu: (apresentacao) => servidor?.emitir("rotinas.apareceu", apresentacao),
  semFechamento: (hoje) => fechamento.semFechamento(hoje),
  curto: () => repositorioRotinas.porId("briefing")?.curta ?? false,
  ignorados,
});
relogio.registrar(briefing);
canal.aoAvisar(CLIQUE_NO_AVISO, (aviso) => {
  const clique = lerClique(aviso);
  if (!clique || clique.botao !== null) return;
  briefing.aoClicarNoAviso(leituraNotificacoes.notificacao(clique.id)?.referencia ?? null);
});
const primeiraAtividade = new PrimeiraAtividade(
  repositorioAtividade,
  new TempoDoDia(() => repositorioConfig.ler().dia.fuso),
  // O briefing que falha (agenda, tarefas, banco) libera o dia: o próximo sinal tenta de novo.
  (inicio) => {
    console.error(`dia: ${inicio.dia} começou (${inicio.motivo})`);
    return briefing.aparecer(inicio);
  },
);
// Os vigias da Alba (F3-28, AGENTS.md §6): a virada do dia, os alertas dos compromissos e as horas
// das rotinas, no relógio do dia, sem modelo. A hora de parar abre o fechamento.
vigiaAlba = new VigiaAlba({
  lerFuso: () => repositorioConfig.ler().dia.fuso,
  abertasEntre: (desde, ate) => tarefas.abertasQueVenciam(desde, ate),
  compromissos: (janela) => agenda.alertasDeCompromissos(janela),
  jaAvisou: (referencia) => leituraNotificacoes.idsDa(referencia).length > 0,
  avisar: (aviso) => notificacoes.avisar(aviso),
  rotinas: repositorioAtividade,
  briefingNoHorario: () => sinalDeAtividade("horario"),
  marcas: marcasDosVigias,
  relogio,
  avisos: {
    // As abertas de ontem passam à vista das atrasadas, com o dia em que venciam: as janelas e as
    // contagens não esperam a próxima leitura delas.
    virou: ({ de, para, abertas }) => {
      console.error(`dia: virou de ${de} para ${para}, ${abertas.length} aberta(s) vêm para hoje`);
      if (abertas.length > 0) servidor?.emitir("tarefas.mudou", { tarefas: abertas, apagadas: [] });
      recontarAreas();
    },
    fechamento: (hora) => {
      console.error(`dia: hora do fechamento de ${hora.dia}${hora.atrasado ? " (atrasado)" : ""}`);
      fechamento
        .aparecer(hora)
        .catch((erro: unknown) => console.error(`dia: o fechamento de ${hora.dia} falhou: ${String(erro)}`));
    },
  },
});
for (const fonte of vigiaAlba.fontes) relogio.registrar(fonte);
// O que venceu com o serviço parado vira atrasado, num aviso só; depois o timer fica armado.
relogio.ligar().catch((erro: unknown) => console.error(`relógio do dia não ligou: ${String(erro)}`));
/** Um sinal de atividade; banco com problema não derruba quem avisou. */
function sinalDeAtividade(motivo: MotivoAtividade): void {
  try {
    primeiraAtividade.sinal(motivo);
  } catch (erro) {
    console.error(`dia: sinal de atividade (${motivo}) falhou: ${String(erro)}`);
  }
}
sinalDeAtividade("subida");
canal.aoAvisar("atividade", (aviso) => sinalDeAtividade(motivoDaCasca(aviso)));
// O atalho do foco (Ctrl+Alt+P) vem da casca e inicia, pausa ou retoma.
ouvirAtalhoDoFoco(canal, servicoFoco);
// O do modo privacidade (Ctrl+Alt+H) liga ou desliga, como a bandeja e Configurações.
ouvirAtalhoDaPrivacidade(canal, config);
canal.aoAvisar("retomou", () => {
  sinalDeAtividade("retomada");
  // Na volta da suspensão, os lembretes que venceram com o PC dormindo chegam juntos.
  relogio
    .retomar()
    .catch((erro: unknown) => console.error(`relógio do dia: retomada falhou: ${String(erro)}`));
  // O PC dormiu: o dia pode ter virado antes da próxima volta do relógio das contagens.
  recontarAreas();
  agendador
    .retomar()
    .then(() => github.atualizar("conexao"))
    .catch((erro: unknown) => console.error(`github: leitura na retomada falhou: ${String(erro)}`));
});
tokenDosHooks(credenciaisPelaCasca(canal))
  .then((tokenHooks) => abrirReceptorHooks(tokenHooks, atenderHooks(sessoes, aprovacoes), portaDosHooks()))
  .then((receptor) => console.error(`hooks das sessões na porta ${receptor.porta}`))
  .catch((erro: unknown) => console.error(`hooks das sessões fora do ar: ${String(erro)}`));

// A casca fechou o stdin: ela saiu, então o serviço sai junto.
process.stdin.on("end", () => {
  banco.close();
  process.exit(0);
});
