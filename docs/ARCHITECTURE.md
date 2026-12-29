# Moductus — Arquitetura

> O que o produto é e por que existe está em [PRODUCT.md](PRODUCT.md); os agentes estão em [AGENTS.md](AGENTS.md). Aqui está **como o app funciona por dentro**.

**Status:** fases 1 (a casca), 2 (os agentes), 3 (o dia) e 4 (o dinheiro) implementadas. A fase 1 entregou a casca Tauri com o dock, o painel, o Sistema e a captura, o serviço Node como sidecar supervisionado, o canal WebSocket com token, as configurações de ponta a ponta, os temas, a acessibilidade e o release. A fase 2 ligou o motor dos agentes ao serviço: banco com agentes, sessões e conversas; provedores (Claude Code CLI e APIs compatíveis com a da OpenAI); catálogo de ferramentas e servidor MCP; aprovações com desfazer; runtime com estados, agendador e os vigias do Nuno; receptor dos hooks do Claude Code; GitHub pelo `gh`; notificações. A fase 3 acrescentou ao serviço as áreas do dia (`areas/`: tarefas, agenda, lembretes, foco, notas e captura), o relógio do dia que dispara lembretes sem modelo e sem rede, os vigias, o briefing e o fechamento da Alba, o protocolo 3 e as migrações 013 a 025; à casca, abrir endereço e arquivo autorizados, o desbloqueio da sessão e o atalho do foco; e fez cada janela carregar só o próprio código. A fase 4 acrescentou as finanças (`areas/financas/`), a importação de OFX e CSV, as ferramentas e os vigias da Tula, a autorização de arquivo, o OCR do comprovante, o modo privacidade, o protocolo 4 e as migrações 029 a 035. A Faina conversa, mas só ganha área e ferramentas na fase 5. Onde o texto descreve algo ainda não feito, ele diz "previsto". A arquitetura do v0 (.NET + WPF) está em [v0/ARCHITECTURE.md](v0/ARCHITECTURE.md).

---

## 1. Visão geral

São três processos, cada um com um papel:

```
┌──────────────────────────────── moductus.exe (Tauri / Rust) ────────────────────────────────┐
│  Casca nativa: janelas, dock (AppBar), atalhos globais, bandeja, mídia, janelas abertas,     │
│  tela cheia, credenciais, autostart, atualização                                            │
│                                                                                             │
│   ┌─ WebView: dock ─┐  ┌─ WebView: painel ─┐  ┌─ WebView: sistema ─┐  ┌─ WebView: captura ─┐ │
│   │  React + TS     │  │  React + TS       │  │  React + TS        │  │  React + TS        │ │
│   └────────┬────────┘  └────────┬──────────┘  └─────────┬──────────┘  └─────────┬──────────┘ │
└────────────┼────────────────────┼───────────────────────┼───────────────────────┼────────────┘
             │  Tauri IPC (comandos nativos)              │
             └───────────── WebSocket local (dados, agentes, eventos) ────────────┘
                                         │
                       ┌─────────────────▼──────────────────┐
                       │  moductus-servico (Node, sidecar)  │
                       │  banco · agentes · provedores ·    │
                       │  ferramentas · MCP · agendador ·   │
                       │  receptor de sessões de IA         │
                       └─────────────────┬──────────────────┘
                                         │
              ┌──────────────────────────┼───────────────────────────┐
              ▼                          ▼                           ▼
       claude / codex / gemini     APIs (Anthropic, OpenAI,     gh, Git, sistema
       (subprocesso CLI)           compatível, local)           de arquivos
```

Só há adaptador para o `claude` (CLI) e para APIs compatíveis com a da OpenAI; `codex` e `gemini` são previstos. O `gh` é o do usuário, com a autenticação dele.

### Por que três processos

- **A casca em Rust** é o que precisa falar com o Windows: posicionar o dock reservando espaço, detectar tela cheia, ler a mídia tocando, listar janelas, guardar credenciais. Fica fina de propósito: nenhuma regra de negócio mora nela.
- **As WebViews** desenham tudo. Cada superfície é uma janela própria (dock, painel lateral, Sistema, captura), todas abrindo o mesmo `index.html` e cada uma carregando só o chunk da própria tela.
- **O serviço em Node** é onde mora o produto: dados, agentes, provedores e ferramentas. É separado da interface por três razões:
  1. Os agentes trabalham em segundo plano mesmo com todas as janelas fechadas.
  2. O ecossistema de agentes (SDK de MCP, Claude Agent SDK, SDKs de provedores) é TypeScript.
  3. Uma falha num agente não derruba a interface; a casca reinicia o serviço.

---

## 2. Stack

| Camada | Tecnologia | Observação |
|---|---|---|
| Casca | Tauri 2, Rust estável, crate `windows` 0.62 | Plugins: global-shortcut, single-instance, autostart, dialog. O sidecar sobe por `std::process` com Job object, não pelo plugin shell. Updater previsto, desligado por padrão |
| Interface | React 19, TypeScript, Vite | Um bundle dividido em chunks: um por janela e, no Sistema, um por área |
| Estilo | CSS com variáveis (tokens) em `src/tokens` | Nenhum valor visual literal fora dos tokens, conferido por `scripts/lint-visual.mjs`. Tailwind não entrou |
| Animação | Transições CSS com as durações dos tokens | Curta: nada acima de 200 ms. Motion fica para quando uma animação pedir |
| Estado na UI | Hooks do React | Zustand e TanStack Query ficam para quando as áreas tiverem dados |
| Serviço | Node 24 LTS empacotado como sidecar (`node.exe` + um `servico.mjs` do esbuild) | Escolhido no teste de viabilidade (seção 9) |
| Banco | SQLite pelo `node:sqlite` do Node 24, FTS5 na busca das notas | Migrações versionadas no repositório |
| Datas e recorrência | Código próprio no serviço: `Intl.DateTimeFormat` para o fuso, subconjunto de RRULE e frases em pt-BR | Sem biblioteca de fuso, `rrule` nem `chrono-node` (ADR-0034) |
| Notas | `markdown-it` com `html: false` para ler; edição num `<textarea>` | Única dependência nova da interface na fase 3 (ADR-0036) |
| Extratos | `ofx-js` 1.1.2 para OFX e leitor próprio de CSV | O `ofx-js` só monta a árvore; a camada do serviço decide o resto (ADR-0041) |
| Modelos | Claude Code CLI (`claude -p`) e APIs compatíveis com a da OpenAI, atrás da interface `Provedor` | Anthropic, Gemini e Codex CLI são previstos. Ver [AGENTS.md](AGENTS.md#3-provedores-de-modelo) |
| Ferramentas e MCP | Catálogo com schema Zod; servidor MCP HTTP escrito no próprio serviço, sem SDK | Um catálogo só serve as APIs, o MCP e a lista de capacidades |
| GitHub | `gh`, o do usuário | A autenticação é a dele: o Moductus nunca vê o token do GitHub |
| Validação | Zod 4, no pacote `@moductus/contrato` | Mesmo schema na interface e no serviço; a entrada de cada ferramenta também é Zod, e o JSON Schema que as APIs e o MCP recebem sai dela |
| Testes | Vitest (TS; `happy-dom` nos componentes), `cargo test` (Rust), roteiros de tela em PowerShell (`scripts/verificar.ps1`) | Playwright não entrou: os fluxos de tela rodam no app real, com UI Automation. Nenhum teste chama modelo nem rede: o provedor é um falso roteirizado, e saídas reais do CLI e dos hooks entram como fixtures gravadas por versão (ADR-0016) |
| Pacotes | pnpm workspace: raiz (interface), `servico`, `pacotes/contrato` | |

---

## 3. A casca nativa (Rust)

Expõe comandos Tauri pequenos e eventos. Tudo o que ela sabe fazer:

| Capacidade | API do Windows | Usado por |
|---|---|---|
| Dock que reserva espaço | `SHAppBarMessage` (AppBar), lado e monitor configuráveis, com limpeza de reserva órfã (seção 9) | Dock no modo fixo |
| Mostrar ao encostar na borda | Posição do cursor + janela fina na borda | Dock no modo esconder |
| Tela cheia e apresentação | `SHQueryUserNotificationState` | Dock some |
| Mídia tocando | `GlobalSystemMediaTransportControlsSessionManager` (WinRT) | Seção Mídia |
| Janelas abertas | `EnumWindows` + filtros de janela de app, ícone do processo | Seção Apps abertos |
| Prévia de janela | `DwmRegisterThumbnail` numa janela nativa sobre o painel | Apps abertos (herança do Peek) |
| Ocultar a barra do Windows | `SHAppBarMessage(ABM_SETSTATE)`, restaurado ao sair | Opção do dock |
| Microfone mudo | `IAudioEndpointVolume` | Controle Mic |
| Manter acordado | `PowerCreateRequest` / `PowerSetRequest` | Controle Awake |
| Credenciais | Gerenciador de Credenciais (crate `keyring`) | Chaves de API e tokens |
| OCR | `Windows.Media.Ocr` (motor pt-BR) | Comprovante das Finanças. Captura de tela fica para Ferramentas e Arquivos |
| Notificação | Toast do Windows (`ToastNotification`, esquema ToastGeneric), com os botões do cartão | Avisos dos agentes (fase 2) |
| Variável do usuário | `HKCU\Environment` + `WM_SETTINGCHANGE` | Token dos hooks do Claude Code (fase 2) |
| Retomada da suspensão | `WM_POWERBROADCAST` (`PBT_APMRESUMEAUTOMATIC`) | Agendador, GitHub e relógio do dia (fases 2 e 3) |
| Desbloqueio e logon da sessão | `WTSRegisterSessionNotification` (`WM_WTSSESSION_CHANGE`) | Primeira atividade do dia, que abre o briefing (fase 3) |
| Abrir endereço, arquivo e terminal | `ShellExecuteExW`, `AssocIsDangerous`, `CreateProcessW` | "Entrar" no CLI, "Abrir arquivo" e "Abrir no GitHub" (fase 3) |

Os módulos nativos do v0 (`Power.cs`, `DwmThumbnail.cs`, `MicrophoneMute.cs`, `TcpListeners.cs`, `ScreenCapture.cs`, `TextRecognizer.cs`) são a especificação do port: mesmas chamadas, agora pela crate `windows`.

Na fase 1 entraram o dock que reserva espaço (com os modos esconder e inteligente), tela cheia, mídia, microfone, manter acordado e credenciais. Na fase 2 entraram o aviso do Windows com botões, a variável de ambiente do usuário, a retomada da suspensão e o menu do time na bandeja. Na fase 3, abrir endereço, arquivo e terminal, o desbloqueio da sessão, o atalho do foco, o menu Ajuda da bandeja e os pedidos do serviço ao painel. Na fase 4, o OCR de imagem (comprovante), o atalho `Ctrl+Alt+H` com o item "Modo privacidade" na bandeja e o diálogo de abrir do painel. Janelas abertas, prévia de janela, ocultar a barra do Windows e captura de tela ficam para as fases que os usam.

### Módulos (`src-tauri/src`)

| Módulo | O que faz |
|---|---|
| `lib.rs` | Monta o app: plugins, comandos, ordem do `setup`, eventos de janela e limpeza na saída |
| `dados.rs` | Pasta de dados: `%APPDATA%\Moductus`, ou a pasta do exe quando há `portable.txt` ao lado |
| `registro.rs` | `moductus.log` na pasta de dados, uma linha `<epoch ms> <texto>` por evento; a interface escreve nele pelo comando `interface_registro`. Nunca recebe segredo (há teste para isso) |
| `appbar.rs` | O dock como AppBar (`SHAppBarMessage`): reserva, `ABN_POSCHANGED`, DPI, `TaskbarCreated`; grava o identificador em `appbar.hwnd` e chama `ABM_REMOVE` com ele ao iniciar e ao sair (seção 9) |
| `dock.rs` | Lado, modo (fixo, esconder, inteligente) e forma (colada, flutuante) do dock; `WS_EX_NOACTIVATE` + `WS_EX_TOOLWINDOW`; modo teclado (Ctrl+Alt+D) |
| `clique_fora.rs` | Gancho de mouse de baixo nível (`WH_MOUSE_LL`), num fio próprio, ligado só enquanto o painel que você abriu está à vista (o briefing e o fechamento que o serviço abre não fecham assim): botão apertado numa janela de outro processo vira `painel:clique-fora`, e a interface fecha o painel se nenhum pedido de aprovação espera resposta. Não contam a janela com dona do Moductus (calendário, lista e menu que o WebView abre em outro processo) nem o painel de emoji (`TextInputHost.exe`) com um campo do painel usando o teclado. O painel não ativa, então não perde o foco: o clique é o sinal |
| `tela_cheia.rs` | `SHQueryUserNotificationState` a cada 500 ms: no modo inteligente o dock some, no fixo só perde o "sempre no topo" |
| `janelas.rs` | Painel encostado no dock desenhado (no flutuante, a janela entra na margem transparente do dock; com a medição de abertura; `painel_mostrar` abre sem alternar, para o clique no aviso do Windows; `painel_foco` dá o teclado ao painel enquanto um campo o pede), Sistema (lembra posição em `sistema.json`, 12 áreas, preso à área útil do monitor onde está) e captura (`captura_altura` ajusta a altura ao cartão). Também atende o serviço: `painel mostrar` abre o painel Hoje, onde o briefing e o fechamento aparecem (em tela cheia não abre e responde `ok: false`), e `painel aberto` diz se ele está à vista, o que só vale depois de a interface confirmar que desenhou a área (`painel_pronto`) |
| `atalhos.rs` | Atalhos globais: Ctrl+Alt+N (Sistema), Ctrl+Alt+D (dock), Ctrl+Alt+Espaço (captura), Ctrl+Alt+P (iniciar ou pausar o foco: a casca só avisa o serviço com `foco-alternar`, e a regra é dele) e Ctrl+Alt+H (modo privacidade, do mesmo jeito, com `privacidade-alternar`); recusa com motivo o que outro programa já usa. O atalho do foco pode ficar vazio, e o motivo vem do serviço |
| `bandeja.rs`, `inicio.rs` | Ícone na bandeja, com o menu do time que o serviço manda pronto (pausar todos ou um agente, o estado de cada um; sem serviço, só os itens fixos) o item "Modo privacidade" com marca, e o submenu Ajuda ("Ver o tour" e "Primeiros passos"), que a casca só passa à interface por evento; instância única (a segunda execução foca a primeira); autostart, inclusive `--autostart ligar\|desligar` |
| `midia.rs` | Sessão de mídia do Windows por evento, com capa |
| `controles.rs` | Microfone mudo (`IAudioEndpointVolume` com callback) e manter acordado (`PowerSetRequest`) |
| `servico.rs` | Sobe e supervisiona o serviço (seção 4) e roteia as linhas do canal stdio: credencial, ambiente, notificação, abrir, painel, bandeja e OCR |
| `ocr.rs` | Texto de uma imagem pelo `Windows.Media.Ocr` (ADR-0043). Só o serviço pede (`{"tipo":"ocr","op":"ler_texto_imagem","caminho"}`), com o caminho que ele autorizou; a casca confere de novo unidade local, arquivo comum e extensão (`png`, `jpg`, `jpeg`, `bmp`, `gif`, `tif`, `tiff`). Motor sempre pt-BR (`sem_idioma` se não houver), imagem acima de 10.000 px reduzida e acima de 200 megapixels recusada. As linhas saem remontadas pela posição, com TAB entre as colunas; print com o lado menor a partir de 1.000 px é lido também na metade do tamanho, só para preencher o que faltou. O registro leva só linhas e tempo |
| `abrir.rs` | O que a casca abre fora dela (ADR-0038). **Endereço:** só `https://`, no navegador padrão, e o registro leva o endereço sem a query. **Arquivo ou pasta:** só caminho absoluto existente numa unidade local, dentro das raízes autorizadas (a pasta de dados; o `settings.json` do Claude Code e as cópias de segurança dele; as pastas de projeto que o serviço informa, desde que não sejam do sistema, do Claude Code nem a pasta do usuário), e arquivo só se a extensão estiver na lista do que o Moductus abre (`txt`, `md`, `json`, `jsonl`, `log`, `csv`, `moductus`, imagens e PDF; qualquer outra é recusada, e o Windows ainda pode vetar por `AssocIsDangerous`). **Terminal:** `cmd.exe`, pelo caminho do sistema, num console novo com a linha fixa do login do Claude Code, escolhida por chave de `LOGINS_CLI`. Chegam o serviço (linha `abrir`) e a interface (`abrir_endereco`, `abrir_arquivo`, `abrir_settings_claude`, `abrir_terminal`); o terminal só pela interface, num clique. Entra uma vez no MTA do COM (`CoIncrementMTAUsage`) para a consulta ao Shell não depender de uma thread que pode acabar |
| `sessao_windows.rs` | Registra a janela do dock em `WTSRegisterSessionNotification` e avisa o serviço do desbloqueio e do logon da sessão (`{"tipo":"atividade"}`); bloquear e desconectar não contam. Se o registro falhar, valem a retomada, a subida e o horário fixo (ADR-0033) |
| `config_nativa.rs` | Aplica o que o serviço manda sobre dock, atalhos e autostart, desfazendo tudo se uma parte falhar |
| `credenciais.rs` | Gerenciador de Credenciais (`Cred*`, alvo `Moductus/<nome>`), atendendo pedidos do serviço pelo canal stdio: chaves dos provedores e o token dos hooks |
| `ambiente.rs` | Variáveis do usuário em `HKCU\Environment`: só nomes que começam com `MODUCTUS_`, e o registro leva o nome, nunca o valor. Avisa o Windows depois de gravar, mas terminal já aberto não relê |
| `notificacao.rs` | Aviso do Windows com os botões que o serviço manda; o clique volta ao serviço. Instalado, o atalho do Menu Iniciar dá o AppUserModelID; em `target\release` o aviso sai pelo id do PowerShell; no portable não há aviso, só o ponto no dock |
| `energia.rs` | Escuta `WM_POWERBROADCAST` pela janela do dock e avisa o serviço (`retomou`) |
| `material.rs` | Acrylic ou fundo sólido por janela (ver Temas) |
| `acessibilidade.rs` | Lê "Efeitos de animação" do Windows e avisa as janelas quando muda (`WM_SETTINGCHANGE`) |

### Janelas

As quatro são declaradas no `tauri.conf.json`, todas sem borda do sistema e transparentes, e criadas no início, escondidas, para abrirem sem atraso. Só o dock é criado pelo Tauri antes do `setup`; painel, Sistema e captura têm `"create": false` e nascem no `setup` (`janelas::criar`, com a mesma configuração) depois de o dock reservar a faixa, para que os três WebViews não atrasem o dock. Cada uma abre o mesmo `index.html`; `src/main.tsx` lê o rótulo da janela e `src/janelas/Aplicacao.tsx` importa só a tela dela (`src/janelas/{dock,painel,sistema,captura}`), com o JavaScript e o CSS que ela usa. No Sistema, cada área e a configuração inicial vêm na primeira vez que abrem (`src/janelas/sistema/sobDemanda.tsx`), e a troca de área é uma transição: a área atual fica na tela até a nova chegar. Os tokens (`src/tokens`) entram como um `<style>` no fim do `<body>`, depois do CSS de qualquer chunk, para a base e o alto contraste continuarem por último.

| Janela | Rótulo e tamanho | Detalhe |
|---|---|---|
| Dock | `dock`, 64 px de largura (80 na forma flutuante) | Sempre no topo, fora da barra de tarefas, não ativa ao clicar; fechar o dock encerra o app |
| Painel | `painel`, 412 px (cartão de 400 mais 12 de afastamento do dock) | Sempre no topo, encostado no dock, mostrado com `SW_SHOWNOACTIVATE`; ganha foco só quando um campo pede o teclado. Sem a sombra do Windows (`shadow: false`), como o dock: com ela, a moldura invisível tira 8 px de cada lado da área do WebView; a sombra do cartão vem do CSS |
| Sistema | `sistema`, 1200×780 (mínimo 800×520) | Janela normal com barra de título própria; fechar só esconde; lembra posição |
| Captura | `captura`, 640 de largura e a altura do cartão | Centralizada, ganha foco; some ao perder o foco ou com `Esc`. A interface mede o cartão e pede a altura (`captura_altura`, de 48 a 560): a janela cresce para baixo quando a prévia chega, com o topo no mesmo lugar. Sem a sombra do Windows (`shadow: false`), como o painel |

Medição do custo disso (memória e tempo até o dock) na [seção 7](#medições-da-fase-1).

### Temas e material

Os tokens ficam em `src/tokens` (`temas.css`, `base.css`, `fontes.css`); o tema entra como `data-tema` (`grafite`, `papel`, `vidro`) na raiz de cada janela. O modo automático segue `prefers-color-scheme` ao vivo (Grafite no escuro, Papel no claro). Componente não conhece o nome do tema.

O Vidro pede Acrylic à casca (`tema_material`). `material.rs` só liga o Acrylic com Windows 11, transparência ligada no Windows e economia de bateria desligada; em qualquer outro caso, ou se o efeito falhar, a janela recebe `data-material="solido"` e o CSS usa a versão sólida do Vidro.

### Acessibilidade

- Foco visível (`:focus-visible`) em todo controle; dentro do dock valem setas, `Home`, `End` e `Esc`, e `Tab` dá a volta nas três superfícies sem parar em nada sem nome.
- Movimento reduzido por dois caminhos: `prefers-reduced-motion` e `data-movimento="reduzido"`, que a casca liga a partir de "Efeitos de animação" do Windows.
- Alto contraste por `forced-colors: active` (`src/tokens/alto-contraste.css`, carregado por último).
- Nome acessível em todo controle, conferido nos testes de componente (`src/teste/acessibilidade.ts`) e, no app real, pelo roteiro `acessibilidade` do `verificar.ps1` com UI Automation.

---

## 4. O serviço (Node)

### Módulos internos

```
servico/src/
  main.ts         entrada: monta os serviços, abre o banco, liga o canal com a casca, o WebSocket, o MCP e o receptor dos hooks
  api/            servidor WebSocket para a interface (servidor.ts)
  banco/          conexão (WAL, foreign_keys, busy_timeout), executor de migrações, ULID, carimbo de origem e lixeira de 30 dias
  migracoes/      uma migração por arquivo, de 001-config a 035-tula-de-fabrica
  casca/          canal stdio com a casca: credenciais, variáveis do usuário (ambiente), avisos do Windows, abrir endereço ou arquivo, o painel e o OCR
  arquivos/       autorização de uso único de um arquivo escolhido pelo usuário e o texto de uma imagem
  config/         preferências: valida, manda à casca o que é nativo, grava, avisa quem ouve
  primeiro-uso/   os cinco passos do primeiro uso e o tutorial
  outro-pc/       exportar e importar as configurações num arquivo .moductus (zip, até 4 MB)
  provedores/     interface Provedor, registro, provedor falso, claude-cli/, openai-compativel/, detecção do que há no PC, preços
  ferramentas/    catálogo (schema Zod, efeito, desfazer) e as ferramentas de sessoes/, uso/, github/, tarefas/, lembretes/, agenda/, foco/, notas/ e financas/
  mcp/            servidor MCP HTTP sobre o catálogo, que também atende o PreToolUse do CLI
  agentes/        repositório, runtime, fila por agente, estado (dormir, pausar, tentar agora, teto), execuções e desfazer, roteador, autorizar e vigias/ (nuno.ts, alba.ts, tula.ts e as marcas de até onde cada vigia olhou)
  agendador/      gatilhos por horário, por intervalo e por evento
  aprovacoes/     cartões de aprovação e regras de permissão
  conversas/      conversa com o time e com cada agente
  notificacoes/   preferências, histórico, aviso do Windows e ponto no dock
  bandeja/        o menu do time que a casca desenha
  sessoes/        receptor HTTP dos hooks, ligação do Claude Code, transcript, contexto e uso, plugin do OpenCode
  conexoes/       as conexões ligadas; github/ lê PRs, issues e CI pelo gh
  areas/          a regra de cada área, que a interface e as ferramentas chamam: financas/ (contas, lançamentos, categorias, orçamento, recorrentes, dívidas, planos, relatórios, comprovante e importacao/), tarefas/ (com listas e etiquetas), agenda/ (calendários, eventos e horário livre), lembretes/, foco/, notas/, captura/ e dia/ (o tempo no fuso, a recorrência, o entendedor de frases, o relógio do dia, a primeira atividade, o briefing, o fechamento e os rituais ignorados), mais as contagens do dock
  cambio/         a cotação do teto de gasto, digitada ou buscada
```

Previstos na fase 5, no mesmo serviço: `areas/` de arquivos e memória e os vigias da Faina em `agentes/vigias/`.

Os quatro agentes de fábrica não têm arquivo: são linhas semeadas pela migração `003-agentes`, com instruções, ferramentas e personagem. O serviço é empacotado pelo esbuild num arquivo só (`servico/dist/servico.mjs`); as dependências de execução são `ws`, `fflate`, `zod`, `ofx-js` e o pacote `@moductus/contrato`. O banco é o `node:sqlite` do próprio Node 24.

### Regras

- **A regra de negócio mora na área, não no prompt.** A interface e as ferramentas dos agentes chamam a mesma função: `sessoes/`, `conexoes/github`, `aprovacoes/` e, desde a fase 3, `areas/tarefas`, `areas/lembretes`, `areas/agenda`, `areas/foco`, `areas/notas`, `areas/captura` e, desde a fase 4, `areas/financas`; as de arquivos e memória chegam com as áreas. Assim agente e tela nunca divergem, nada que importa depende de o modelo acertar uma conta ou um formato, e as ferramentas são testáveis sem modelo.
- **Ferramenta é uma área exposta.** Cada ferramenta é um schema Zod, uma função de área e um nível de efeito (`leitura`, `interno`, `externo`). `externo` sempre gera cartão de aprovação e declara o texto dele; `interno` declara como se desfaz (a inversa roda numa transação, só dentro de 24 horas e nunca com a execução ainda rodando); `leitura` executa direto.
- **Um único catálogo** alimenta o tool calling das APIs, o servidor MCP e a lista de capacidades de cada agente (`agentes.capacidades`). O agente só enxerga as ferramentas da lista dele; no MCP elas se chamam `dominio__acao` (`github__comentar`), porque o ponto não vale no nome de uma ferramenta de modelo.

### Comunicação

- **Interface ↔ serviço:** WebSocket em `127.0.0.1`, porta escolhida pelo sistema (o serviço escuta na porta 0 e informa a real) e token gerado pela casca a cada subida do serviço: 32 bytes do `BCryptGenRandom`, em hexadecimal. A casca entrega porta e token às janelas pelo evento `servico` e pelo comando `servico_estado`. A conexão leva o token no parâmetro `token` da URL; o serviço compara em tempo constante e recusa com 401 antes do upgrade. Cada mensagem é validada pelo contrato: requisições e respostas por grupo (`config.*`, `primeiroUso.*`, `agentes.*`, `execucoes.*`, `provedores.*`, `conversas.*`, `aprovacoes.*`, `regras.*`, `sessoes.*`, `github.*`, `conexoes.*`, `cambio.*`, `notificacoes.*` e, do dia, `listas.*`, `tarefas.*`, `lembretes.*`, `agenda.*`, `foco.*`, `notas.*`, `rotinas.*`, `captura.*` e `areas.contagens` e, do dinheiro, `financas.*`, `dividas.*`, `planos.*`, `importacao.*` e `arquivos.autorizar`) e eventos (`sistema.ola`, `config.mudou`, `agentes.mudou`, `conversas.parcial`, `importacao.progresso`, `privacidade.mudou` e os demais `*.mudou`).
- **Versão do protocolo:** o cliente manda a que fala no parâmetro `protocolo` da URL (hoje 4). Sem o parâmetro, o serviço entende que é uma janela da versão 1: aceita a conexão, mas cada pedido dela recebe um erro legível pedindo para abrir o Moductus de novo; só `sistema.ping` continua respondendo (ADR-0020).
- **Interface ↔ casca:** comandos Tauri, só para o que é nativo (dock, painel, Sistema, captura, mídia, microfone, manter acordado, material, atalhos, autostart, abrir endereço, arquivo e terminal).
- **Serviço ↔ casca:** linhas JSON pelo stdin e stdout do serviço, cada pedido com um `id` e a resposta com o mesmo `id`. O serviço manda `pronto` (com a porta), `aplicar` (configuração nativa), `credencial` (guardar, ler, apagar), `ambiente` (definir ou apagar uma variável `MODUCTUS_*` do usuário), `notificacao` (mostrar ou retirar um aviso do Windows, ou perguntar se há tela cheia), `ocr` (ler o texto de uma imagem autorizada), `abrir` (um endereço `https://`, um arquivo ou uma pasta, ou a lista de pastas de projeto que a casca aceita abrir; a casca valida e recusa o resto) e `painel` (`mostrar` o painel Hoje ou perguntar se está `aberto`); o menu do time na bandeja (`bandeja`) vai sem `id`. A casca avisa sem `id` a retomada da suspensão (`retomou`), o desbloqueio ou o logon da sessão (`atividade`), o atalho do foco (`foco-alternar`), o da privacidade (`privacidade-alternar`) e os cliques num aviso (`notificacao-clique`) e num item da bandeja (`bandeja-clique`). O stderr vai para o log como `servico: …`. Chave nunca fica em variável persistente nem em log.
- **Agentes em CLI → serviço (MCP):** servidor MCP HTTP em `127.0.0.1`, porta escolhida pelo sistema. Cada execução abre o próprio acesso: um token sorteado (o serviço guarda só o hash) que enxerga apenas as ferramentas daquele agente e deixa de valer quando a execução termina. O CLI recebe o token na variável `MODUCTUS_MCP_ACESSO`, referenciada no `--mcp-config`, e o manda em `Authorization: Bearer`; sem ele, 401 antes de ler o corpo. O mesmo servidor atende `/hooks/pre-tool-use` (ADR-0017). Não depende do SDK de MCP (ADR-0014).
- **Sessões de IA externas → serviço:** receptor HTTP separado do WebSocket e do MCP, em `127.0.0.1:47821` (`MODUCTUS_HOOKS_PORTA` troca), com as rotas `/hooks/claude-code` e `/hooks/opencode`. O token é próprio e estável: fica no Gerenciador de Credenciais e a casca o publica como variável do usuário `MODUCTUS_HOOKS_TOKEN` (ADR-0015), porque o `settings.json` do Claude Code o lê do ambiente. Variável só vale para processo novo; enquanto isso o receptor responde 401 pedindo um terminal novo ou, no app Claude Desktop, sair pela bandeja e abrir de novo. O `PermissionRequest` fica segurado até a decisão no dock (no máximo 600 s). Detalhe em [AGENTS.md](AGENTS.md#5-sessões-de-ia-externas).
- **Serviço → GitHub:** pelo `gh` do usuário, sem shell e sem janela, a cada 15 minutos e na retomada da suspensão (GraphQL; o GitHub não devolve ETag nessas buscas).
- **Serviço → cotação:** só sob pedido do usuário ("Buscar cotação", em Configurações › Modelos), `GET https://api.frankfurter.dev/v2/rate/USD/<moeda>`, com cache de 24 horas; o valor só vira cotação depois de confirmado (ADR-0040).

### Arquivo escolhido pelo usuário

Extrato e comprovante entram por uma autorização de uso único (ADR-0044): a janela pede `arquivos.autorizar` com o caminho que o usuário escolheu ou soltou, e o serviço devolve um id que vale 10 minutos. Extrato tem até 10 MB; imagem, até 15 MB. O caminho é resolvido, precisa estar numa unidade local (caminho de rede e de dispositivo são recusados) e a identidade do arquivo (volume, índice, tamanho e data) é conferida de novo no uso. Ferramenta de agente nunca recebe caminho nem id.

### O contrato (`pacotes/contrato`)

Um pacote só de schemas Zod e tipos, usado pela interface e pelo serviço: `canal.ts` (envelope de pedido, resposta e evento), `metodos.ts` (cada método com o schema da entrada e da saída, e os eventos), `config.ts` (a configuração e o padrão), `primeiro-uso.ts`, `outro-pc.ts`, um arquivo por domínio da fase 2 (`agentes.ts`, `provedores.ts`, `conversas.ts`, `aprovacoes.ts`, `sessoes.ts`, que também traz GitHub e conexões, e `notificacoes.ts`) e da fase 3 (`tarefas.ts`, com listas e etiquetas, `lembretes.ts`, `agenda.ts`, `foco.ts`, `notas.ts`, `rotinas.ts`, `captura.ts`, `areas.ts` e `cambio.ts`, a cotação do teto) e da fase 4 (`dinheiro.ts`, o texto e a leitura de valores em centavos, `financas.ts`, com contas, cartões, faturas, lançamentos, categorias, regras, orçamento, recorrentes, resumo e relatórios, `dividas.ts`, `planos.ts`, `importacao.ts` e `arquivos.ts`, a autorização de uso único do ADR-0044), `comum.ts` (Id, Instante, Dia, carimbo de origem) e `cliente.ts`, o cliente WebSocket da interface, que reconecta sozinho (250 ms dobrando até 5 s) e troca de endereço quando a casca sobe um serviço novo. `VERSAO_PROTOCOLO` marca mudanças incompatíveis e vale 4 desde a fase 4. Método que o contrato tem e o serviço ainda não atende responde com erro claro (`semAtendente`). Do dia, os pares `captura.entender` e `captura.lancar` (a janela pede o modelo com `comModelo`, e só depois de uma pausa na digitação).

### Supervisor do serviço

`servico.rs` sobe o `node.exe` empacotado ao lado do exe com `servico/servico.mjs` (em desenvolvimento, o `node` do PATH com `servico/dist/servico.mjs`), sem janela de console, passando `MODUCTUS_PASTA`, `MODUCTUS_TOKEN` e `MODUCTUS_PORTABLE` pelo ambiente.

- **Job object** com `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`: se a casca morrer de qualquer jeito, o Windows encerra o serviço junto. Nada fica órfão.
- **Reinício:** se o serviço sair, a casca espera 500 ms, dobrando a cada queda seguida até 30 s, e sobe outro com token novo; quem ficou de pé mais de 60 s recomeça a contagem. O dock mostra o estado (`iniciando`, `pronto`, `reiniciando`, `parado`) e as janelas reconectam sozinhas.
- **Saída:** a casca fecha o stdin (o serviço encerra ao ver o fim) e, por garantia, termina o processo.

### Configuração: interface → serviço → casca

A regra mora no serviço, inclusive para o que é nativo:

1. A interface chama `config.definir` com a mudança.
2. O serviço valida pelo contrato e pelas regras (no modo portable, por exemplo, recusa ligar o autostart).
3. Se a mudança toca `dock`, `atalhos` ou `autostart`, o serviço manda `aplicar` à casca e espera até 10 s. `config_nativa.rs` aplica dock e autostart, depois os atalhos, e desfaz tudo se um atalho estiver ocupado por outro programa.
4. Só com o sim da casca o serviço grava no banco e emite `config.mudou`; toda janela aberta se atualiza por esse evento.
5. Ao subir, o serviço reaplica na casca a configuração gravada.

### Migrações

`banco/migracoes.ts` guarda a versão do banco em `PRAGMA user_version`. As migrações ficam em `servico/src/migracoes`, numeradas de 1 em diante sem buraco; cada uma roda na sua própria transação (`BEGIN IMMEDIATE`) e, se falhar, nada dela fica. Banco mais novo que o código é recusado em vez de ser mexido.

| Migração | Fase | O que cria |
|---|---|---|
| `001-config`, `002-onboarding` | 1 | `config`, `onboarding` |
| `003-agentes` | 2 | `provedores`, `agentes` (com os quatro de fábrica), `execucoes`, `chamadas_ferramenta`, `aprovacoes`, `regras_permissao`, `conversas`, `mensagens` |
| `004-sessoes-dev` | 2 | `projetos`, `sessoes_ia`, `eventos_sessao`, `uso_ia`, `github_itens`, `conexoes` |
| `005-notificacoes` | 2 | `notificacoes_preferencias`, `notificacoes` |
| `006` a `012` | 2 | `lida_em` nas conexões; leitura incremental do transcript; `uso_ia_mensagens`; `cobranca` nas execuções; `agendador_disparos`; motivo do sono e fim da pausa nos agentes; motivo da falha do provedor na execução |
| `013-tarefas` | 3 | `listas` (com as três padrão), `tarefas`, `etiquetas`, `tarefa_etiquetas`, `lembretes` |
| `014-agenda-foco` | 3 | `calendarios` (com o local), `eventos`, `sessoes_foco`, `rotinas` (com o briefing e o fechamento), `rotinas_registro` |
| `015-notas` | 3 | `notas` (com o bloco rápido) e o índice `notas_fts` |
| `016` a `025` | 3 | `caminho` do CLI nos provedores (016); moeda e "Liberar" do teto (017); `fechada_em` e `gerada_por` nas tarefas (018); `inicio_recorrencia` nos lembretes (019); as etapas do foco (021); as ferramentas e as instruções da Alba de fábrica (023 e 024, esta com `vigias_marcas`); `curta` nas rotinas (025) |
| `026` a `028` | 3 | onde a sessão do Claude Code roda (026); se o modelo de um provedor de API aceita ferramentas (027); a agenda só local (028) |
| `029-financas-cadastro` | 4 | `contas`, `categorias` (com as semeadas), `regras_categoria`, `perfis_importacao` |
| `030-lancamentos` | 4 | `faturas`, `importacoes`, `lancamentos`, `importacao_lapides` e os gatilhos |
| `031-planejamento` | 4 | `orcamentos`, `recorrencias`, `dividas`, `planos`, `plano_movimentos` |
| `032` a `035` | 4 | rotinas só nos dias úteis (032); `conta_externa` e `conciliados` nas importações (033); os perfis de fábrica (034); a Tula de fábrica (035) |

Cada tabela nova nasce com o carimbo de origem e, se for cadastro ou configuração, com lixeira ([DATA.md](DATA.md#1-regras-que-valem-para-tudo)). Chave estrangeira para tabela com lixeira só de filha que vai junto com o pai, e os quatro agentes de fábrica são protegidos por gatilho no banco (ADR-0019).

### Ciclo de vida

1. O Windows inicia `moductus.exe` (autostart).
2. A casca garante instância única, limpa a reserva órfã do dock, cria as janelas escondidas (o dock visível), registra a AppBar e sobe o serviço como sidecar.
3. O serviço abre o banco e aplica as migrações (a limpeza da lixeira roda aí), abre o servidor MCP, monta o runtime (execuções que ficaram "rodando" fecham como erro e os cartões do terminal que esperavam expiram), liga o WebSocket, avisa `pronto` e reaplica a configuração nativa. Depois sobem, cada um isolado dos outros: os vigias do Nuno, o GitHub (lê agora e a cada 15 minutos), o agendador, o receptor dos hooks (sem token ou com a porta ocupada, o resto do serviço segue) e o relógio do dia, que registra as fontes (lembretes, foco, briefing, fechamento, virada do dia e compromissos) e confere já o que venceu com o serviço parado.
4. As janelas recebem porta e token e se conectam.
5. Se o serviço cair, a casca reinicia com espera crescente e o dock mostra o estado. Na volta da suspensão, a casca avisa; o agendador dispara, uma vez só, o que venceu enquanto o PC dormia, e o relógio do dia confere lembretes, foco e rotinas (o que venceu vira atrasado, sem tocar um por um). O desbloqueio da sessão também é avisado pela casca e abre o briefing, quando é a primeira atividade do dia.

### Uma execução de agente

1. Algo pede o agente: uma mensagem na conversa, um gatilho do agendador ou um vigia. O pedido entra na fila dele (uma por agente; agentes diferentes rodam em paralelo).
2. Agente `pausado` ou `dormindo` não chama o modelo: o pedido espera na frente da fila. `desligado` recusa.
3. O runtime registra a execução e chama o provedor do agente, ou a reserva, quando o principal falhou há pouco. O adaptador de API roda o ciclo de ferramentas no serviço; o de CLI recebe as ferramentas pelo MCP e só relata o que aconteceu.
4. Cada chamada de ferramenta passa pelo executor da execução: escopo do agente, validação do Zod, cartão de aprovação se for `externo`, registro em `chamadas_ferramenta`.
5. A falha tipada do provedor (`limite`, `fora_do_ar`, `credencial`, `ausente`) põe o agente para dormir; o teto de gasto do dia também. Ele acorda na hora de volta que o provedor deu ou, sem ela, com espera crescente.
6. O fim da execução grava tokens e custo, derruba o sinal que prendia o cartão pendente e avisa as janelas.

---

## 5. Dados

Um arquivo `moductus.db` em `%APPDATA%\Moductus` (ou ao lado do executável com `portable.txt`, como no v0). Na mesma pasta ficam `moductus.log`, `sistema.json` (posição do Sistema) e `appbar.hwnd` (identificador do dock para limpar reserva órfã).

Na mesma pasta ficam também `ligacao-claude-code.json` (como o `settings.json` do Claude Code estava antes de ligar, para desligar devolvê-lo como era), `claude-cli/` (a pasta em que o CLI dos agentes roda, para não herdar o `CLAUDE.md` nem o `.claude/` de um projeto) e `copias/claude-code/` (as cópias de segurança do `settings.json` quando a pasta dele é um link para um repositório de configuração; nos demais casos as cópias ficam ao lado do próprio arquivo).

O banco está na migração 35. A fase 1 criou `config` (preferências, uma linha JSON por chave) e `onboarding` (passos do primeiro uso); a fase 2 criou as tabelas de agentes, sessões de IA, GitHub, conexões e notificações; a fase 3 criou as do dia (tarefas, lembretes, agenda, foco, rotinas e notas); a fase 4, as do dinheiro. As demais entram com as áreas.

| Tabela (agrupada) | Conteúdo | Situação |
|---|---|---|
| `config`, `onboarding` | Preferências e passos do primeiro uso | fase 1 |
| `agentes`, `provedores`, `conversas`, `mensagens`, `execucoes`, `chamadas_ferramenta` | Configuração e histórico dos agentes | fase 2 |
| `aprovacoes`, `regras_permissao` | Cartões pendentes e decididos; "sempre neste projeto" e afins | fase 2 |
| `projetos`, `sessoes_ia`, `eventos_sessao`, `uso_ia`, `uso_ia_mensagens` | Sessões externas, o que fizeram e o gasto | fase 2 |
| `github_itens`, `conexoes` | Cache do GitHub e as conexões ligadas | fase 2 |
| `notificacoes_preferencias`, `notificacoes` | O que cada agente avisa e o que já avisou | fase 2 |
| `agendador_disparos` | Até onde o agendador já contou cada gatilho | fase 2 |
| `listas`, `tarefas`, `etiquetas`, `tarefa_etiquetas`, `lembretes` | Tarefas, listas e o que dispara; a recorrência é coluna, não tabela | fase 3 |
| `calendarios`, `eventos` | A agenda local | fase 3 |
| `sessoes_foco` | Cada etapa do ciclo de foco | fase 3 |
| `rotinas`, `rotinas_registro`, `vigias_marcas` | Briefing e fechamento, o que apareceu e até onde os vigias olharam | fase 3 |
| `notas` (e o índice `notas_fts`) | Notas com busca FTS5 | fase 3 |
| `contas`, `categorias`, `regras_categoria`, `perfis_importacao` | Cadastro das finanças | fase 4 |
| `lancamentos`, `faturas`, `importacoes`, `importacao_lapides` | O movimento do dinheiro e o que veio de extrato | fase 4 |
| `orcamentos`, `recorrencias`, `dividas`, `planos`, `plano_movimentos` | Planejamento | fase 4 |
| `arquivos`, `memorias` | Caixa de entrada, fatos com origem | previsto (fase 5) |

Todo registro criado por agente guarda qual agente e qual execução, para o histórico e o desfazer. O modelo completo, campo a campo, está em [DATA.md](DATA.md).

---

## 6. Estrutura do repositório

```
moductus/
├─ src-tauri/          casca em Rust (src/, tauri.conf.json, capabilities/, examples/)
│  └─ binaries/        node.exe do sidecar, copiado no build (fora do Git)
├─ src/                interface React
│  ├─ janelas/         dock, painel, sistema, captura (uma rota por janela, cada uma num chunk) e o tour do tutorial, que desenha uma camada por cima delas
│  ├─ areas/           uma pasta por área do Sistema
│  ├─ componentes/     base visual: cartão de aprovação, fala do agente, selo e o personagem com a leitura do estado
│  ├─ nativo/          hooks e comandos da casca (eventos.ts, acessibilidade.ts, arquivos.ts)
│  ├─ servico/         conexão com o serviço (useCanal) e os hooks de agentes, aprovações, conversas, notificações e conexões
│  ├─ teste/           apoio dos testes de componente
│  └─ tokens/          design tokens, temas, fontes, alto contraste
├─ servico/            sidecar Node
├─ pacotes/
│  └─ contrato/        schemas Zod e cliente WebSocket compartilhados entre interface e serviço
├─ scripts/            build do sidecar, lint visual (valores literais e classe CSS repetida entre arquivos), fumaça, roteiros de tela e de medição, zip portable
├─ docs/
│  ├─ PRODUCT.md, ARCHITECTURE.md, AGENTS.md, DESIGN.md, DATA.md
│  ├─ design/          canvas e marca
│  └─ v0/              o Moductus suíte de utilitários
└─ .github/workflows/  ci.yml e release.yml
```

O código .NET do v0 saiu da árvore na fase 1; a tag `v0.4.0` preserva a versão final dele.

---

## 7. Build e distribuição

- **CI (`ci.yml`):** GitHub Actions em `windows-latest`, a cada push no `main` e em PR: `pnpm format:check`, `pnpm -r lint` (ESLint e o lint visual), `pnpm -r typecheck`, `pnpm -r test`, `pnpm build`, fumaça do serviço (`pnpm --filter @moductus/servico fumaca`: o bundle sobe e fica pronto), `cargo clippy --all-targets -- -D warnings`, `cargo test` e `pnpm tauri build --no-bundle`.
- **Sidecar:** o `pnpm build` (que o Tauri roda antes de empacotar) gera o `servico.mjs` e copia o `node.exe` que está rodando para `src-tauri/binaries/node-x86_64-pc-windows-msvc.exe` (`scripts/preparar-sidecar.mjs`). O instalador leva os dois.
- **Release (`release.yml`):** numa tag `v*` (que tem de bater com a versão do `tauri.conf.json`), gera o instalador NSIS (`moductus-<versão>-win-x64-setup.exe`, dados em `%APPDATA%\Moductus`) e o zip portable (`moductus-<versão>-win-x64-portable.zip`, montado por `scripts/empacotar-portable.ps1`, com `portable.txt` e dados ao lado do exe), atesta os dois com `actions/attest-build-provenance` e cria a release como rascunho, pré-release quando a tag tem `-`. No `0.5.0-alpha`, o instalador tem 23,6 MB e o zip 35,6 MB; o `node.exe` é a maior parte dos dois.
- **Atualização:** ainda não entrou. Quando entrar (plugin updater do Tauri, manifesto assinado no GitHub Releases), chega desligada, com opt-in nas configurações.
- **Orçamentos medidos a cada release:** memória privada em repouso abaixo de 200 MB somando casca, WebView2 e serviço (o teste de viabilidade mediu cerca de 150 MB em build de debug); dock visível em menos de 1 s após o login; painel abre em menos de 100 ms. Desde a fase 2, o `node.exe` do serviço tem meta própria: até 40 MB a mais que os 32,1 MB da fase 1; na fase 3, até 10 MB a mais que os 34,6 MB da fase 2, e o total do app não passar dos 346,9 MB da fase 2.

### Medições da fase 1

Feitas em 08/10/2026 no build de release (`pnpm tauri build --no-bundle`, `0.5.0-alpha`), numa máquina com Windows 11 Pro build 26300, AMD Ryzen 5 1600, 16 GB, monitor principal de 2560×1440 com a barra de tarefas no topo, WebView2 154.0.4258.62 e Node 24.9.0 como sidecar. O roteiro é `scripts/medir.ps1`: abre e fecha o app sozinho e não mexe no mouse nem no teclado.

```powershell
taskkill /IM moductus.exe /F
pnpm tauri build --no-bundle
pwsh -NoProfile -File scripts\medir.ps1
```

| Orçamento | Meta | Medido | Situação |
|---|---|---|---|
| Memória privada em repouso | < 200 MB | **341,7 MB** (337,5 MB numa medição anterior; 341,0 e 349,9 MB depois de o dock nascer antes das outras janelas) | ❌ não cumprido; fica para uma etapa dedicada |
| Dock no lugar depois de iniciar | < 1 s | **0,56 s** com a reserva feita (janela visível em 0,10 s); era 1,08 s antes de o dock nascer antes das outras janelas | ✅ |
| Painel abre | < 100 ms | **mediana 12,9 ms**, máximo 21,4 ms (mediana 11,8 ms, máximo 20,4 ms depois da mudança no dock) | ✅ |

**Memória.** Soma dos bytes privados de `moductus.exe` e de todos os descendentes (o `node.exe` do serviço e os processos do WebView2) depois de 60 s parado, com as quatro janelas criadas e só o dock visível:

| Processo | Privado |
|---|---|
| WebView2, processo de GPU | 101,7 MB |
| WebView2, 4 renderizadores (dock, painel, Sistema, captura) | 26–34 MB cada, 118,5 MB juntos |
| WebView2, processo principal | 50,9 MB |
| WebView2, utilitários (rede, armazenamento, áudio etc.) | 23,8 MB |
| `node.exe` do serviço | 32,1 MB |
| `moductus.exe` (casca) | 12,4 MB |
| `conhost.exe` do serviço | 2,2 MB |
| **Total** | **341,7 MB** |

O WebView2 é 86% da conta; casca, serviço e `conhost` juntos ficam em 47 MB. Flags testadas pela variável `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, mesma máquina, a partir de 337,5 MB:

| Flags | Total |
|---|---|
| nenhuma | 337,5 MB |
| `--renderer-process-limit=1` | 308,3 MB |
| `--disable-gpu` | 252,5 MB |
| as duas | 206,7 MB |
| as duas + `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection` | 204,0 MB |

Nem a combinação mais agressiva chega aos 200 MB, e cada flag tem custo (sem GPU, o Acrylic e as animações passam para a CPU; um renderizador só põe as quatro janelas no mesmo processo). **Decisão:** o orçamento de memória não é cumprido na fase 1. Estes números são o ponto de partida de uma etapa futura dedicada, que deve avaliar criar painel, Sistema e captura só quando forem abertos pela primeira vez (hoje as quatro janelas nascem com o app), as flags acima e o custo de cada uma no visual.

**Dock.** Média de 5 execuções seguidas, de `Start-Process` até a janela `Moductus dock` estar visível e a área de trabalho já reservada. Primeira medição: 1.146, 1.147, 1.050, 1.032 e 1.024 ms (média 1.080 ms; 1.128 ms pelo `%APPDATA%\Moductus\moductus.log`, do início até a linha `dock fixado`, gravada depois de a reserva valer). A janela aparecia em cerca de 110 ms, mas a reserva só entrava quando o `setup` do Tauri rodava, e ele roda depois de todas as janelas declaradas no `tauri.conf.json` criarem os seus WebViews. Agora só o dock é criado antes do `setup`, que fixa o dock e depois cria painel, Sistema e captura (`janelas::criar`): 626, 551, 575, 548 e 507 ms (média 562 ms; 641 ms pelo log), com a janela visível em 96 ms na média. Os cerca de 450 ms que sobram entre a janela aparecer e a reserva são a criação do WebView do próprio dock. Numa rodada anterior, a primeira execução do executável recém-compilado levou 1.966 ms (janela visível só em 1.136 ms, partida a frio do disco) e as outras quatro ficaram entre 520 e 568 ms. A medição parte do processo já pedido; o login acrescenta o tempo até o Windows rodar a entrada de autostart, que não depende do app.

**Painel.** A casca marca o instante em `painel_abrir` e fecha a conta quando a interface avisa, por `painel_pronto`, que desenhou a área (depois de dois quadros); o resultado vai para o log como `painel hoje aberto em N ms`. Cinco aberturas pelo roteiro: 21,4, 15,9, 9,8, 7,9 e 12,9 ms. O roteiro `janelas` do `verificar.ps1`, com clique de verdade, mediu 29,1, 8,3, 8,0, 9,6 e 4,7 ms.

### Medições da fase 2

Feitas em 10/10/2026 no build de release (`pnpm tauri build --no-bundle`) de `feat/fase-2-agentes` no commit `e07bb0b`, na mesma máquina da fase 1 (Windows 11 Pro build 26300, AMD Ryzen 5 1600, 16 GB), com WebView2, Node 24.9.0 como sidecar e o Claude Code 2.1.287 logado.

**Método.** A memória é a da fase 1: bytes privados de `moductus.exe` e de todos os descendentes depois de 60 s parado, só o dock visível (`scripts/medir.ps1`), mais o `node.exe` do serviço isolado, que é o número comparável com os 32,1 MB da fase 1. Cada medida foi repetida três vezes, em pasta de dados temporária e banco novo. As latências vêm de um roteiro do verificador (fora do repositório) que fala com o WebView2 de release pelo protocolo de depuração, com os relógios do dock e do painel calibrados contra o do Node (menor tempo de ida e volta de 40 trocas), um POST de verdade no receptor dos hooks com um `PermissionRequest` sintético e 30 amostras depois de uma de aquecimento. A primeira resposta e o teste de provedor chamam o Claude Code real (poucas chamadas curtas).

| Item | Fase 1 | Fase 2 | Meta |
|---|---|---|---|
| `node.exe` do serviço, repouso 60 s, sem agentes, vigias criados | 32,1 MB | **34,6 MB** (34,2 / 34,6 / 34,6), +2,5 MB | até +40 MB ✅ |
| `node.exe` com os 4 agentes ativos e um modelo conectado, repouso 60 s | — | **35,0 MB** (35,0 / 34,2 / 35,0), +2,9 MB; depois de testar o modelo e 2 conversas, com o depurador ligado: 40,1 MB, +8,0 MB | até +40 MB ✅ |
| Total do app (casca, WebView2, serviço), repouso 60 s, banco novo | 353,5 MB | **354,0 MB** (casca 13,8; WebView2 291,5; serviço 47,7 com o Node 26.15.1; conhost 1,2), uma rodada | fora do pronto da fase; só o número |
| Dock visível com a área reservada | — | média 541 ms, pior 824 ms (5) | 1 s ✅ |
| Painel aberto | — | mediana 15,2 ms, pior 32 ms (5) | 100 ms ✅ |
| Total do app com agentes ativos | — | **350,7 MB** (350,7 / 373,6 / 349,1) | idem |
| Hook (POST) até o ponto no dock, no DOM | — | mediana 8,0 ms, pior 107,4 ms | — |
| Hook até o ponto no dock pintado (2 quadros) | — | mediana 16,0 ms, pior 117,2 ms | — |
| Hook até `aprovacoes.mudou` no canal | — | mediana 7,2 ms, pior 106,5 ms | — |
| Hook até o cartão com "Permitir" no painel | — | mediana 29,5 ms, pior 130,1 ms | — |
| Aprovação ida e volta: clique em Permitir até a resposta HTTP do hook | — | mediana 31,5 ms, pior 139,5 ms | — |
| `aprovacoes.decidir` até a resposta HTTP | — | mediana 5,8 ms, pior 108,2 ms | — |
| Primeira resposta: `conversas.enviar` até o primeiro `conversas.parcial` | — | 3.548 e 3.243 ms (2 amostras) | — |
| `conversas.enviar` até a mensagem pronta | — | 4.825 e 4.392 ms | — |
| `provedores.testar` (chamada curta ao Claude Code) | — | 4.759 ms | — |

**Leitura.**

- **Serviço.** Os agentes, o MCP, o receptor e os vigias custam 2,5 MB em repouso e 2,9 MB com o time ativo, muito abaixo dos 40 MB que a fase se permitia. Todo o aumento de memória do app está no `node.exe`; o total ficou a ±5 MB do da fase 1, dentro da variação entre rodadas.
- **Orçamento total.** Segue não cumprido, pelo mesmo motivo da fase 1 (ADR-0013): a etapa dedicada a reduzir a memória do WebView2 continua pendente.
- **Aprovação pelo dock.** Do POST do hook ao cartão com "Permitir" no painel, a mediana é de 29,5 ms, e o clique de volta custa 31,5 ms: o dock não é o gargalo de nenhum pedido de permissão.
- **Piores casos.** Os 100 a 140 ms do pior caso são bimodais (6 a 8 ms contra 50 a 110 ms) e aparecem também do lado do serviço, então são jitter do serviço ou do sistema, e não foram investigados. Uma rodada sem a calibração dos relógios deu mediana de 38,7 ms e pior caso de 163 ms: o número varia com a carga da máquina.
- **Primeira resposta.** A espera de 3 a 5 s é quase toda do CLI: o serviço devolve o `enviar` em menos de 150 ms e transmite o texto assim que o Claude Code o produz.

### Medições da fase 3

Feitas em 24/10/2026 no build de release (`pnpm tauri build --no-bundle`) de `feat/fase-3-o-dia` no commit `27c571e`, na mesma máquina das fases 1 e 2 (Windows 11 Pro build 26300, AMD Ryzen 5 1600, 16 GB), com WebView2 155.0.4283.62 (era 154 na fase 1) e Node 24.9.0 como sidecar. Sem modelo conectado.

**Método.** A memória é a das fases 1 e 2: bytes privados de `moductus.exe` e de todos os descendentes depois de 60 s parado, só o dock visível, em pasta de dados temporária (`APPDATA` apontado para uma pasta vazia) e banco novo, três rodadas. Para separar o que é da fase do que é da máquina, o `main` da fase 2 (`11fc549`) foi compilado e medido no mesmo dia, do mesmo jeito. As latências do serviço vêm de um roteiro fora do repositório que sobe o `node.exe` e o `servico.mjs` do build de release, faz o papel da casca no canal (responde os pedidos e manda `{"tipo":"atividade","motivo":"desbloqueio"}`) e fala com o serviço pelo WebSocket com o protocolo 3; os relógios são os do mesmo processo, então não há calibração a fazer. O Enter da captura foi medido no app de release de verdade, pelo protocolo de depuração do WebView2 (`--remote-debugging-port`): a tecla vai por `Input.dispatchKeyEvent`, e a página marca o `keydown`, o envio do `captura.lancar`, a resposta e a primeira mudança do DOM.

| Item | Fase 2 | Fase 3 | Meta |
|---|---|---|---|
| `node.exe` do serviço, repouso 60 s, com o relógio do dia e os vigias da Alba | 34,6 MB | **43,0 MB** (43,7 / 42,7 / 42,7), +8,4 MB; no mesmo dia, o `main` deu 34,6 MB (34,1 / 35,0 / 34,6) | até +10 MB ✅ |
| Total do app (casca, WebView2, serviço) | 346,9 MB | **372,6 MB** (379,3 / 375,8 / 362,8); no mesmo dia, o `main` deu 337,5 MB (338,9 / 335,6 / 338,1). Depois da F3-49: 353,5 MB (354,2 / 356,5 / 349,8), contra 359,0 MB do `90221ef` medido no mesmo dia, diferença dentro da variação entre rodadas; os renderizadores foram de 140,4 para 133,8 MB | 346,9 MB ❌ (+25,7 MB sobre a fase 2; +35,1 MB sobre o `main` do mesmo dia; depois da F3-49, ainda acima) |
| Atraso do disparo do lembrete: horário marcado até `disparadoEm` | — | mediana 11,0 ms, pior 17,0 ms (20 lembretes) | mediana < 2 s ✅ |
| Lembrete: horário marcado até `notificacoes.nova` na interface | — | mediana 23,3 ms, pior 40,8 ms | — |
| Lembrete: horário marcado até o pedido do aviso do Windows à casca | — | mediana 24,8 ms, pior 41,5 ms | — |
| Enter da captura até a tarefa existir (`captura.lancar`, no app de release) | — | mediana 13,4 ms, pior 41,5 ms (32 lançamentos) | 150 ms ✅ |
| Enter da captura até a tela mostrar o desfazer, pintada em 2 quadros | — | mediana 22,5 ms, pior 50,2 ms | — |
| `captura.lancar` no serviço, do pedido à resposta | — | mediana 8,6 ms (30, com um build rodando ao lado) e 21,1 ms (40, máquina em uso), pior 70,2 ms | — |
| `captura.entender` sem modelo | — | mediana 2,0 ms, pior 3,1 ms | — |
| Primeira atividade até o briefing aparecer, com o molde e sem modelo | — | mediana 41,3 ms, pior 55,2 ms (10 execuções, 9 tarefas, 3 compromissos); 36,3 ms com o dia vazio | 1 s ✅ |

**Leitura.**

- **Serviço.** O relógio, os vigias da Alba, as áreas do dia, a captura e o briefing custam 8,4 MB em repouso (8,1 a 9,1 nas três rodadas), dentro dos 10 MB da meta. Foi medido o conjunto da fase; não houve rodada só com o relógio e os vigias.
- **Orçamento total.** Não cumprido: 372,6 MB contra os 346,9 MB da fase 2. Do aumento sobre o `main` do mesmo dia, 8,4 MB são do `node.exe`, cerca de 1 MB da casca e o resto, uns 25 MB, do WebView2 (de 290,0 para 315,7 MB nas médias das três rodadas, com o processo de GPU indo de uns 100 para 109 a 125 MB). Causa provável: o JavaScript da interface cresceu de 523 KB para 773 KB (mais 96 KB do `markdown-it`, só no Sistema) e as quatro janelas carregam o mesmo bundle; os valores oscilam 16 MB entre rodadas, sobretudo na GPU. Não foi investigado nem otimizado, como a tarefa pede: segue na etapa dedicada à memória do WebView2 (ADR-0013), agora com ponto de partida maior.
- **Cada janela com o próprio código (F3-49).** Desde então cada janela importa só a própria tela e o Sistema baixa cada área na primeira vez que ela abre (seção 3, "Janelas"). O JavaScript que cada janela carrega na subida caiu de 773 KB para 405 KB no dock, 402 KB na captura, 514 KB no painel e 562 KB no Sistema (com a configuração inicial aberta), e o CSS, de 1.364 regras em todas para 105, 119, 367 e 569. Medido em 24/10/2026, mesma máquina e mesmo método (três rodadas de 60 s, `APPDATA` vazio, release `pnpm tauri build --no-bundle`), contra o commit `90221ef` compilado e medido no mesmo dia: o ganho que dá para medir é o dos quatro renderizadores, que foram de **140,4 MB** para **133,8 MB** juntos (−6,6 MB). O total foi de 359,0 MB (355,7 / 357,9 / 363,4) para 353,5 MB (354,2 / 356,5 / 349,8): os −5,5 MB ficam dentro da variação entre rodadas, porque a GPU, o processo principal do WebView2 e o `node.exe` oscilam alguns MB de uma para outra. Continua acima dos 346,9 MB da fase 2. O heap de JavaScript de cada janela é de uns 3,5 MB antes e depois: o peso dos renderizadores é do próprio WebView2, não do bundle, e o que falta cortar está nas alavancas da etapa dedicada (ADR-0013). Uma rodada indicativa com `--renderer-process-limit=1` deu 272,9 e 305,2 MB.
- **Lembrete.** O disparo sai 11 ms depois da hora marcada e a interface o recebe 12 ms depois disso. Sem modelo e sem rede, por construção. Não cobre o PC suspenso: a retomada é roteiro do humano.
- **Captura.** Do Enter à resposta são 13,4 ms, dos quais 1 ms é da janela montando o pedido e o resto é o serviço gravando. A janela de captura estava oculta na medição (o atalho `Ctrl+Alt+Espaço` é de outro programa nesta máquina e o `ShowWindow` do roteiro não a mostrou), mas o WebView2 a considera visível e o caminho de código é o mesmo.
- **Briefing.** Mede do aviso `atividade` da casca até o evento `rotinas.apareceu` e o pedido de abrir o painel Hoje à casca (os dois chegam com 0,2 ms de diferença). Não inclui o desenho do painel nem o desbloqueio de verdade: a casca foi simulada pelo roteiro, e o fuso da configuração foi posto em `Asia/Tokyo` para passar das 05:00, porque a medição rodou de madrugada. O briefing nunca aguardou o modelo (a Alba não tinha provedor, então a abertura saiu em molde, com `daExecucaoId` vazio).

### Medições da fase 4

Feitas em 23/12/2026 sobre o build de release (`pnpm tauri build --no-bundle`) de `feat/fase-4-o-dinheiro` no commit `3e3b42a`, na mesma máquina das fases anteriores (Windows 11 Pro build 26300, AMD Ryzen 5 1600, 16 GB), em uso enquanto media. Nessa data só o serviço (`servico.mjs` do build) e o OCR da casca foram medidos; o app inteiro, em 28/12. Sem modelo conectado.

**Método.** Um roteiro fora do repositório sobe o `node.exe` e o `servico.mjs`, faz o papel da casca no canal e fala com o serviço pelo WebSocket com o protocolo 4, com `APPDATA` numa pasta temporária vazia e banco novo. O `node.exe` é o 24.24.0, da mesma linha que o CI usa para publicar (o build local copiou o 26.15.1 da máquina, medido à parte). A memória são os bytes privados do `node.exe` **sozinho, fora do app**, 60 s depois de subir, três rodadas; o `main` da fase 3 (`aba0186`, protocolo 3) foi compilado e medido no mesmo dia e do mesmo jeito. O extrato é um OFX de 1.000 lançamentos gerado no formato da fixture da conta do Nubank; o comprovante, um PNG sintético de 1080 × 2400. O OCR foi cronometrado num binário temporário que compila o `ocr.rs` da casca em release e chama `ler_texto_imagem`.

| Item | Fase 3 | Fase 4 | Meta |
|---|---|---|---|
| `node.exe` do serviço, repouso 60 s, banco novo, sozinho | 43,0 MB no app; 42,6 MB no roteiro desta fase (42,4 / 42,5 / 42,8) | **47,6 MB** (47,6 / 48,1 / 47,0), +5,0 MB sobre o `main` do mesmo dia e +4,6 MB sobre os 43,0 MB; com o Node 26.15.1: 48,2 MB (48,0 / 48,1 / 48,5) | até +10 MB sobre 43,0 MB ✅ |
| `node.exe` depois de importar os 1.000 e lançar 41 gastos | — | 99,1 / 98,1 / 109,1 MB logo depois; 60 s depois, 53,2 / 54,8 / 56,0 MB | — (a meta é com banco novo) |
| OFX de 1.000 lançamentos até a prévia (`arquivos.autorizar`, `importacao.ler`, `importacao.previa`) | — | **primeira do processo: 91, 94 e 79 ms**; seguintes: mediana 52,0 ms, pior 94,0 ms (27); com os 1.000 já na conta, 67 a 72 ms | 1 s ✅ (só o serviço) |
| `importacao.confirmar` dos 1.000 | — | 163, 156 e 197 ms | — |
| OCR de um print de 1080 × 2400 (`ocr.rs`) | — | **processo novo: mediana 134 ms, pior 217 ms** (10); leituras seguintes: mediana 88 ms, pior 111 ms (30) | 1 s ✅ (só o OCR) |
| `captura.entender` de gasto, sem modelo | 2,0 ms (tarefa, evento etc.), pior 3,1 ms | banco novo com uma conta: mediana 3,1 ms, pior 6,0 ms (40); com 1.000 lançamentos e orçamento: medianas de 4,2 a 4,9 ms, pior 8,9 ms (3 × 40) | — |
| `captura.lancar` de gasto, do pedido à resposta | 8,6 e 21,1 ms, pior 70,2 ms | banco novo: mediana 5,2 ms, pior 41,7 ms (40); com 1.000 lançamentos e orçamento: medianas de 12,0 a 18,9 ms, pior 247,4 ms (3 × 40) | — |
| Enter da captura até "Gasto lançado" na tela, no app | 13,4 e 22,5 ms (tarefa) | **mediana 17,2 ms, pior 148,5 ms** (15), com 104 lançamentos importados | 150 ms ✅ |
| Total do app (casca, WebView2, serviço) | 353,5 MB | **a medir** | fora do pronto da fase; só o número |

**Leitura.**

- **Serviço.** As finanças custam 5,0 MB em repouso com o banco novo, dentro dos 10 MB. Com dados e depois de uso, o processo ainda estava em 53 a 56 MB um minuto depois, acima dos 53,0 MB que a meta daria; não houve espera mais longa nem investigação.
- **Importação e OCR.** Os dois ficam uma ordem de grandeza abaixo de 1 s, mas os números não incluem a janela: nem o diálogo de arquivo, nem desenhar as 1.000 linhas da prévia, nem o caminho do comprovante entre serviço e casca.
- **Leitura do OCR.** O motor separa as duas colunas do comprovante e, no tamanho cheio, deixa passar palavras como a hora. Desde 28/12 a casca remonta as linhas pela posição e lê de novo na metade do tamanho, só para preencher lacunas: no app, um print de 1080 × 2400 levou 141 ms com as duas leituras (uma medida). Em seis comprovantes fictícios (Pix claro, escuro e com letra pequena, outro banco, cupom e boleto em colunas), valor, data, nome e meio saíram certos em todos. A hora faltou no de letra pequena e no cupom.
- **Captura.** Os piores casos (42 a 247 ms no `lancar`) não foram investigados; a máquina estava em uso.
- **No app (28/12/2026).** Os números do app inteiro são do build de release com o leitor de comprovante corrigido, `APPDATA` temporário, máquina sem uso: `scripts/medir.ps1` para memória, dock e painel; o Enter, dentro da janela da captura, da tecla ao quadro desenhado.

---

## 8. Questões em aberto

- **Prévia de janela** com `DwmRegisterThumbnail` exige uma janela nativa por cima da WebView; validar no spike da fase 6 antes de prometer.
- **Translucidez (Acrylic)** no tema Vidro: implementada na fase 1 com fallback sólido ([seção 3](#temas-e-material)); o Windows 10 fica sempre no sólido.
- **Vários monitores:** dock em todos ou só no principal — a fase 1 usa só o principal.
- **Memória em release:** 341,7 MB na fase 1, 346,9 MB na fase 2 e 353,5 MB na fase 3 depois da F3-49 (372,6 MB antes dela), acima do orçamento de 200 MB e, na fase 3, 6,6 MB acima da meta de 346,9 MB ([seção 7](#medições-da-fase-3)). O serviço custa 8,4 MB a mais na fase 3 e 5,0 MB a mais na fase 4 ([seção 7](#medições-da-fase-4), serviço sozinho; o total da fase 4 ficou em 354,0 MB), dentro das metas; o resto está no WebView2, e reduzir o total continua sendo uma etapa própria. **Pendente de decisão do humano**, junto com o ADR-0013: aceitar os 353,5 MB ou escolher uma das alavancas medidas na F3-49 (`--renderer-process-limit=1`, que deu 272,9 e 305,2 MB numa rodada indicativa; `--disable-gpu`, que custa o Acrylic e as animações; criar painel, Sistema e captura só na primeira abertura; ou `IsVisible` e `MemoryUsageTargetLevel` do WebView2 nas janelas escondidas, que pedem `webview2-com` como dependência direta da casca).
- **Agentes em outros modelos:** Codex CLI, Gemini CLI e as APIs da Anthropic e do Gemini não têm adaptador; o Codex só entra pela varredura de processos, porque os hooks dele não falam HTTP ([AGENTS.md](AGENTS.md#5-sessões-de-ia-externas)).
- **Varredura de processos** (`claude`, `codex`, `gemini`) para sessões sem hook: descrita, não implementada.
- **Sessão do Claude Code sem ligação por hooks:** o estado depende de a conexão estar ligada e de a variável `MODUCTUS_HOOKS_TOKEN` existir no terminal que abriu a sessão.

---

## 9. Testes de viabilidade

Feitos em 06/10/2026, numa máquina com Windows 10 Pro, monitor de 2560×1080 e barra de tarefas no topo. O código dos testes fica fora do repositório; aqui estão os resultados.

### Dock no Tauri

| O que | Resultado |
|---|---|
| Reservar espaço como AppBar | ✅ A área de trabalho passou de `0,40,2560,1080` para `64,40,2560,1080`; janela maximizada respeitou o dock; convive com a barra de tarefas em outra borda |
| Não roubar foco | ✅ Com `WS_EX_NOACTIVATE`, abrir o dock e clicar num botão dele não tirou o foco da janela em primeiro plano, e o clique chegou ao Rust |
| Sumir em tela cheia | ✅ `SHQueryUserNotificationState` devolveu `QUNS_BUSY`; o dock escondeu e voltou ao fechar a tela cheia, com consulta a cada 500 ms |
| Memória | Cerca de 112 MB privados (291 MB de working set, com a memória compartilhada do WebView2) em 8 processos, build de debug |

**Achado: o Windows não devolve a reserva sozinho.** Se o processo cai, e até no fechamento normal quando a janela já foi destruída antes da limpeza, a faixa fica reservada e a próxima execução empilha outra. A correção, validada:

1. Ao registrar a AppBar, gravar o identificador da janela num arquivo.
2. Ao iniciar, chamar `ABM_REMOVE` com o identificador gravado — funciona mesmo com a janela morta — antes de registrar de novo.
3. Ao sair, fazer o mesmo com o valor guardado, sem depender da janela ainda existir.

Com isso, fechamento normal libera a faixa e uma queda seguida de nova execução não empilha reservas.

### Serviço: Node ou Bun

Serviço mínimo com SQLite (1.000 inserções) e HTTP, mediana de 5 execuções:

| | Subida até pronto | Memória em repouso | Tamanho |
|---|---|---|---|
| Node 22 (`node:sqlite`) | ~555 ms | ~38 MB | 82 MB (`node.exe`) + scripts |
| Bun 1.3 compilado | ~260 ms | ~51 MB | 94 MB, binário único |

**Decisão: Node.** O serviço sobe uma vez por login, então a diferença de subida não pesa; a memória fica ligada o dia inteiro, e os SDKs de agentes e de MCP têm compatibilidade garantida no Node. Usar Node 24 LTS, em que o `node:sqlite` já não é experimental como no 22.

### Mídia e janelas abertas

| O que | Resultado |
|---|---|
| Mídia tocando (`GlobalSystemMediaTransportControlsSessionManager`) | ✅ Sessões em 22 ms, com app de origem, título, artista, estado e capa |
| Janelas abertas (`EnumWindows`) | ✅ Filtro de janela de app (visível, sem dono, não ferramenta, não camuflada pelo DWM) e agrupamento por executável, em menos de 1 ms |

### Aprovação do Claude Code

Resultado em [AGENTS.md](AGENTS.md#5-sessões-de-ia-externas).
