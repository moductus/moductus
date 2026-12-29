# Moductus — Design

> O sistema visual do Moductus: três temas sobre a mesma estrutura. O produto está em [PRODUCT.md](PRODUCT.md); os desenhos vivem no canvas [Moductus — identidade visual](https://claude.ai/artifact/8im3xVzwsYkKuTocTiDfXZ), com cópia das fontes em [design/](design/).

**Status:** em uso desde a fase 1; a fase 2 acrescentou as telas dos agentes (seção 5) e a leitura dos estados no personagem (seção 6); a fase 3 acrescentou as telas do dia (tarefas, foco, notas, O dia, briefing e fechamento, tour) e os padrões que saíram delas; a fase 4, as telas do dinheiro e o modo privacidade. Os valores abaixo saem dos desenhos do canvas e são a fonte dos tokens em `src/tokens/`.

---

## 1. Princípio

**A estrutura é uma só; o tema troca a pele.** O dock, os painéis e o Sistema têm o mesmo layout, os mesmos componentes e o mesmo comportamento em qualquer tema. O que muda:

- cores e materiais (sólido ou vidro);
- raios;
- par de fontes;
- forma padrão do dock (colado na borda ou flutuante).

Nenhum componente conhece o nome do tema. Ele lê tokens, e o tema é só um conjunto de valores para esses tokens.

Regras que valem para os três:

- Sóbrio: **uma** cor de destaque por tema, e cor de status (sucesso, aviso, perigo) só onde há status.
- Dois pesos de fonte: 400 e 600.
- Números (tempo, dinheiro, contagem) e atalhos na fonte mono.
- Elevação por borda de 1 px + uma sombra suave. Nunca sombras empilhadas.
- Animação: entrada até 140 ms, saída até 90 ms, nada acima de 200 ms; duração zero quando o Windows pede menos animação.
- Ícones de traço único, 1,6 px, no mesmo conjunto.
- Texto com contraste mínimo de 4,5:1; status nunca só por cor (sempre acompanhado de texto ou forma). No Papel, `texto.3` e `aviso` ficaram um tom abaixo do canvas (`#6B6A64` e `#B5761A`) para passar sobre `fundo.ativo` e como texto de selo; pelo mesmo motivo, o nome da Alba na fala do agente é `#96671D` no Papel (canvas `#9A6A1E`) e o da Faina é `#D48461` no Vidro (canvas `#D2805E`), para passar sobre `fundo.elevado`. `src/tokens/acessibilidade.test.ts` mede todos os pares.
- Foco do teclado: anel de 2 px no token `--cor-foco` (o destaque do tema, 3:1 ou mais sobre todo fundo) em todo elemento interativo; no dock o anel fica por dentro do botão.
- Alto contraste do Windows (`forced-colors`): cores do sistema; item atual, opção marcada e foco em `Highlight` (`src/tokens/alto-contraste.css`). Personagens e prévias de tema mantêm as próprias cores, como imagem.

---

## 2. Os temas

| | Grafite | Papel | Vidro |
|---|---|---|---|
| **Clima** | Escuro, monocromático, denso | Claro, calmo, papel e tinta | Translúcido, integrado ao Windows 11 |
| **Modo** | Escuro | Claro | Escuro |
| **Material** | Sólido | Sólido | Vidro fosco (desfoque) com fallback sólido |
| **Dock padrão** | Colado na borda | Flutuante | Flutuante |
| **Fonte** | Geist | Instrument Sans | Onest |
| **Mono** | Geist Mono | JetBrains Mono | IBM Plex Mono |

As fontes vão empacotadas no app (todas têm licença OFL); nada é baixado em tempo de execução.

**Seguir o Windows:** a configuração "Automático" usa um tema escuro e um claro conforme o modo do sistema. Padrão: Grafite no escuro, Papel no claro.

---

## 3. Tokens

### Cor

| Token | Uso | Grafite | Papel | Vidro |
|---|---|---|---|---|
| `fundo.dock` | Dock | `#0D0E10` | `#FBFAF8` | `rgba(20,23,31,0.55)` + desfoque |
| `fundo.janela` | Painel e janela do Sistema | `#131417` | `#FFFFFF` | `rgba(18,21,29,0.62)` + desfoque |
| `fundo.lateral` | Barra lateral do Sistema | `#0D0E10` | `#F6F5F2` | `rgba(0,0,0,0.16)` |
| `fundo.cartao` | Cartões | `#16181B` | `#FFFFFF` | `rgba(255,255,255,0.05)` |
| `fundo.elevado` | Bloco em destaque (foco, briefing) | `#1A1C20` | `#F6F5F2` | `rgba(255,255,255,0.07)` |
| `fundo.campo` | Campos de texto | `#0F1012` | `#FFFFFF` | `rgba(0,0,0,0.18)` |
| `fundo.chip` | Atalho, código, seletor | `rgba(255,255,255,0.06)` | `#EFEEEA` | `rgba(255,255,255,0.08)` |
| `fundo.ativo` | Item selecionado | `rgba(255,255,255,0.08)` | `#EAE8E3` | `rgba(255,255,255,0.10)` |
| `fundo.trilho` | Fundo de barra de progresso | `rgba(255,255,255,0.08)` | `#E6E4DF` | `rgba(255,255,255,0.10)` |
| `borda` | Divisória e contorno | `rgba(255,255,255,0.07)` | `rgba(20,20,19,0.08)` | `rgba(255,255,255,0.09)` |
| `borda.forte` | Botão secundário, foco | `rgba(255,255,255,0.14)` | `rgba(20,20,19,0.16)` | `rgba(255,255,255,0.18)` |
| `texto` | Texto principal | `#E8E9EB` | `#1A1A18` | `#EEF0F6` |
| `texto.2` | Texto de apoio | `#B5B8BD` | `#3E3D39` | `#C4C9D4` |
| `texto.3` | Rótulos e metadados | `#8C9097` | `#686761` | `#9AA1B1` |
| `texto.apagado` | Concluído, desativado | `#6F737A` | `#8A8983` | `#7C8394` |
| `destaque` | Ação primária, progresso, marca | `#E8E9EB` | `#1A1A18` | `#A3B5FF` |
| `sobre.destaque` | Texto sobre o destaque | `#0D0E10` | `#FBFAF8` | `#10131C` |
| `sucesso` | Trabalhando, dentro do orçamento | `#7FB89E` | `#2F7A52` | `#7CCBA2` |
| `aviso` | Esperando você, perto do limite | `#E3B262` | `#96600F` | `#E8B86A` |
| `perigo` | Erro, estourou | `#E5787A` | `#B4443C` | `#F08A8A` |

### Forma

| Token | Grafite | Papel | Vidro |
|---|---|---|---|
| `raio.janela` | 10 | 14 | 16 |
| `raio.painel` | 12 | 16 | 18 |
| `raio.cartao` | 10 | 14 | 14 |
| `raio.controle` | 8 | 10 | 10 |
| `raio.botao` | 8 | pílula (17) | 10 |
| `raio.caixa` (checkbox) | 4 | círculo | 5 |
| `sombra.painel` | `0 24px 48px rgba(0,0,0,0.45)` | `0 16px 40px rgba(40,36,28,0.12)` | nenhuma (o vidro separa) |
| `desfoque` | — | — | `blur(28–40px) saturate(140%)` |

### Escala comum aos três

- **Espaço** (grade de 4): 4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 32.
- **Tipo:** 11 (meta, atalho), 12 (rótulo), 13 (corpo), 15 (linha de tarefa nos painéis e título da bolha do tour), 17–22 (título de painel), 26 (título do Sistema), 30–36 (número grande, mono). Os relógios do foco têm token próprio (48 no painel, 64 na área Foco) e o do Início, 34.
- **Dock:** 64–68 px de largura; botões de 44 × 44; badge de 16 px.
- **Painel lateral:** cartão de 400 px de largura, encostado no dock (decisão do humano na fase 3; no flutuante, o alto e o pé acompanham os do dock). A janela do painel tem 412 px (o cartão mais 12 px de folga do lado de fora, para a sombra) e não reserva espaço na tela: passa por cima do que estiver ao lado do dock. Fecha com Esc, com o fechar ou com um clique em outro app ou na área de trabalho, menos com um pedido de aprovação esperando a resposta; o briefing e o fechamento que o serviço abre ficam até uma ação ou o Esc.
- **Medidas de tela:** colunas de tabela, trilhos de progresso, o balão da conversa e afins também são tokens (`--largura-col-*`, `--altura-trilho-*`, `--largura-balao`…) em `src/tokens/temas.css`, e o lint visual reprova número solto. `--dur-correr` (1,4 s) é a barra indeterminada de "testando" e vira 0 com movimento reduzido.

---

## 4. Vidro sem sustos

- O desfoque usa o efeito nativo de janela do Windows 11 (Acrylic), não CSS sobre captura de tela.
- **Windows 10, economia de bateria ou "efeitos de transparência" desligados:** o Vidro cai para um fundo sólido `#1B1F2B` com os mesmos tokens de texto e destaque.
- O contraste é medido contra o pior caso do papel de parede (claro e saturado); se não passar, a opacidade do fundo sobe.

---

## 5. O que está desenhado

| Superfície | Grafite | Papel | Vidro |
|---|---|---|---|
| Dock + painel Hoje | ✓ | ✓ | ✓ |
| Sistema · Início | ✓ (troca de tema no próprio desenho) | ✓ | ✓ |
| Painel Agentes: time e sessões de IA, com aprovação | ✓ (tweak de tema) | ✓ | ✓ |
| Painel Mídia, controles e apps abertos | ✓ (tweak de tema) | ✓ | ✓ |
| Captura rápida | ✓ (tweak de tema) | ✓ | ✓ |
| Componente Dock, reutilizado pelos painéis | ✓ | ✓ | ✓ |
| Marca: quatro opções, com a **C · Borda e ponto** escolhida e aplicada em todos os desenhos | ✓ | ✓ | ✓ |
| Ícone do app e da bandeja, na barra clara, escura e de alto contraste | ✓ (tweak de tema) | ✓ | ✓ |
| Agentes: personagens, expressões e criar agente | ✓ (tweak de tema) | ✓ | ✓ |
| Componente Personagem (agente, expressão, corpo ou cabeça) | ✓ | ✓ | ✓ |
| Primeiro uso: boas-vindas, tema e dock, modelo, conhecer o time, conexões | ✓ (tweak de tema) | ✓ | ✓ |
| Tutorial "Primeiros passos" no Início, com cartão de aprovação de treino | ✓ (tweak de tema) | ✓ | ✓ |
| Briefing da manhã e fechamento do dia | ✓ (tweak de tema) | ✓ | ✓ |
| Painéis do dock: Foco, Finanças, Dev, Arquivos, Tarefas e Notas | ✓ (tweak de tema) | ✓ | ✓ |
| Lembrete no painel Hoje: chegando, tocando com Adiar e Feito, atrasados agrupados depois da suspensão | ✓ (tweak de tema) | ✓ | ✓ |
| Estados do agente: sem modelo, erro, teto de gasto, vazio, conexão caída, pausado | ✓ (tweak de tema) | ✓ | ✓ |
| Conversa com o time | ✓ (tweak de tema) | ✓ | ✓ |
| Importar extrato: mapear colunas e revisar antes de lançar | ✓ (tweak de tema) | ✓ | ✓ |
| Prévia da Faina antes de organizar | ✓ (tweak de tema) | ✓ | ✓ |
| Sistema: Tarefas, Finanças, Notas, Sessões de IA, Dev, Memória, página do agente, com restaurar padrão | ✓ (tweak de tema) | ✓ | ✓ |
| Configurações: notificações e levar para outro PC | ✓ (tweak de tema) | ✓ | ✓ |
| Configurações › Modelos: provedores, principal e reserva por agente, teto por dia, trocar o modelo, nenhum conectado | ✓ (tweak de tema) | ✓ | ✓ |
| Configurações › Conexões: Claude Code e GitHub, prévia do `settings.json` com consentimento, conectando, erros, nenhuma ligada | ✓ (tweak de tema) | ✓ | ✓ |
| Configurações › O dia: dias, fuso, briefing, hora de parar, expediente e ciclos do foco | ✓ (tweak de tema) | ✓ | ✓ |
| Sistema · Foco: rodando, em pausa, terminado, na pausa, rodada completa e vazio | ✓ (tweak de tema) | ✓ | ✓ |
| Detalhe de tarefa e de evento | ✓ (tweak de tema) | ✓ | ✓ |
| Início no modo de editar blocos | ✓ (tweak de tema) | ✓ | ✓ |
| Tour do tutorial em quatro paradas e as missões que ainda não valem | ✓ (tweak de tema) | ✓ | ✓ |
| Sistema · Finanças: contas e cartões, fatura, lançamentos e detalhe, orçamento, categorias e regras, dívidas e planos, recorrentes e relatório do mês | ✓ (tweak de tema) | ✓ | ✓ |
| Comprovante, importação de extrato e painel Finanças | ✓ (tweak de tema) | ✓ | ✓ |
| Configurações › Privacidade | ✓ (tweak de tema) | ✓ | ✓ |

O cartão de aprovação traz três ações: **Negar**, **Sempre neste projeto** e **Permitir**. A do meio vira uma regra do Moductus para aquele projeto: os próximos pedidos iguais (o mesmo comando, o mesmo caminho, o mesmo domínio) são decididos sem cartão. O Moductus não escreve nas permissões do Claude Code (ADR-0023). No aviso do Windows o rótulo é "Sempre aqui".

Padrões que saíram dessas telas e valem para o resto:

- **Aprovação:** cartão elevado com o que vai acontecer, o tamanho e se dá para desfazer; botão primário é verbo com objeto ("Organizar 142 arquivos"), o secundário recusa sem culpa ("Não mover", "Agora não").
- **Fala do agente:** cabeça do personagem (20 a 30 px) + nome na cor de identidade + até duas frases; ação logo abaixo, nunca num modal.
- **Origem:** todo item criado por agente diz quem e de onde ("Tula leu o extrato", "você, pela captura").
- **Status nunca só por cor:** ponto + texto ("esperando você", "CI falhou").
- **Seleção:** caixa marcada no destaque com ✓; tarefa feita fica apagada e riscada.
- **Configurações:** sub-navegação própria à esquerda; cada seção numa página.
- **Estado de uma conexão ou provedor:** ponto + texto ao lado do nome (`funcionando`, `testando`, `erro`, `desligada`, `em breve`); testando ganha uma barra indeterminada embaixo e o botão vira "Cancelar"; o erro vem numa linha abaixo, com impacto, motivo e saída.
- **Prévia de arquivo antes de mexer:** o agente diz numa fala o que muda e o tamanho; ao lado, o trecho antes e depois em mono, linhas novas marcadas com `+` no tom de sucesso; uma linha diz onde fica a cópia e como desfazer; o botão primário é verbo com objeto ("Ligar 8 hooks no Claude Code").
- **Estado do agente, em texto:** o status, a hora de volta e a frase de cada situação saem de um formatador só (`situacao.ts` e `quando.ts` em `src/componentes/personagem/`), então dock, painel, página do agente e conversa dizem o mesmo: "seg 9:00" curto no dock e "segunda às 9:00" no cartão (a hora é sempre HH:MM, inclusive a cheia: diferença deliberada do quadro Estados); "tentando de novo" quando a hora já chegou, em vez de prometer uma hora que passou. Um quadro novo de estado reaproveita esses textos (ADR-0026).
- **Lembrete:** quando toca, sobe para o topo do Hoje num bloco elevado com sino, hora e origem, com [Adiar 10 min] e [Feito]. O que venceu com o PC suspenso chega junto num cartão só, com a fala da Alba, Feito por item e as ações em grupo; nunca toca um por um.
- **Confirmação no lugar:** ação que não se desfaz abre um cartão elevado logo abaixo do botão, nunca modal. Diz o que muda e o que fica e termina em "Não dá para desfazer."; o secundário é "Manter como está" e o primário é verbo com objeto.
- **Valor pendente de decisão:** marcador tracejado no tom de aviso ("moeda a decidir") no lugar do símbolo, até a decisão ser registrada.
- **Detalhe ao lado:** tarefa ou evento abre num painel de 440 px à direita da lista ou da agenda, nunca em modal; o item aberto fica marcado na lista. Salva sozinho ("salvo agora"), e apagar fica no rodapé, no tom de perigo, dizendo para onde vai ("fica 30 dias na Lixeira").
- **Tour:** a parada fica num anel de 2 px no destaque e o resto da tela escurece e não recebe clique; a bolha fica ao lado do que aponta, com "n de 4", pontos de progresso, até duas frases e [Pular tour] [Voltar] [Próximo]. Esc pula, as setas andam, e o tour volta pelo menu Ajuda.
- **Ainda não vale:** missão ou conexão que chega com outra área aparece apagada, com caixa tracejada e o selo "chega com Arquivos", sem ação e fora da contagem.
- **Foco parado:** no painel Hoje, uma linha "Nenhum foco agora." com [Começar foco] no lugar do relógio, no padrão do vazio que explica. É um estado que o quadro do painel não desenhou; os outros estados do foco seguem `PainelFoco` e `AreaFocoEstados`.
- **Modo privacidade:** valores viram "R$ •••" e descrição de lançamento e nome de conta viram "•••••", no mesmo tamanho; o dock mostra um selo enquanto está ligado.
- **Orçamento e lançamento:** a categoria tem barra contra o limite, com o estado em cor e texto; o lançamento é uma linha com data, descrição, categoria e valor, saída com sinal de menos.
- **Editar blocos:** no modo de edição, cada bloco ganha alça, posição ("3 de 5"), mover para cima e para baixo e Esconder; o escondido vai para uma lista "Escondidos" com Mostrar, e cada mudança vale na hora.

**A desenhar:** Ferramentas no Sistema, instruções e ferramentas na página do agente, criar agente (fase 7), demais seções de Configurações (Geral, Atalhos) e o instalador.

**Ícones da marca:** em [design/marca/](design/marca/), iguais aos de `src-tauri/icons`: `moductus.ico` (16, 20, 24, 32, 40, 48, 64, 128 e 256 px, cada um desenhado no próprio tamanho), `app-*.png` (32 a 512), ícones da bandeja claro e escuro (16, 20, 24 e 32) e `marca.svg` em `currentColor`. Quadro: `Icones`.

- **App:** quadrado `#131417` com raio de 20% e a marca em `#E8E9EB`, com 62% do lado (o respiro de 0,25 da marca).
- **Bandeja:** só a marca, na altura toda, em branco puro na barra escura e preto puro na clara; no alto contraste vale o fundo do tema do Windows. Um desenho por escala (16 px a 100%, 20 a 125%, 24 a 150%, 32 a 200%), com linha e ponto em pixel inteiro. A casca troca o desenho sozinha quando o tema, o alto contraste ou a escala mudam (`src-tauri/src/bandeja.rs`).

---

## 6. Agentes

Cada agente é um **personagem**: corpo, rosto e um traço próprio. Formas simples e cores chapadas, sem contorno, para ler bem de 16 px a corpo inteiro. O tom do agente é a única cor de identidade; o resto da interface continua nos tokens do tema. Componente de referência: `design/canvas/Personagem.dc.html`.

| Agente | Silhueta | Traço | Corpo | Sombra (braços) | Acessório |
|---|---|---|---|---|---|
| **Alba** | Ovo | Três raios de sol | `#E2B26A` | `#C9974D` | `#A9762A` |
| **Tula** | Pera | Coque e óculos redondos | `#86BC9C` | `#6CA283` | `#3F7F5C` |
| **Faina** | Bloco arredondado | Bandana com nó | `#DE9070` | `#C67757` | `#A24F37` |
| **Nuno** | Cápsula alta | Fones de ouvido | `#8FAADE` | `#7590C6` | `#46639F` |

- **Rosto:** olhos e boca em `#1C1D20`, bochechas em branco a 22%. As cores do personagem não mudam com o tema: ele é o mesmo em Grafite, Papel e Vidro.
- **Expressões = estados:**

| Estado | Expressão | Moldura (cabeça em lista) |
|---|---|---|
| `ocioso` | Descansando: olhos normais, sorriso leve | Nenhuma |
| `trabalhando` | Focado: olhos baixos, boca reta, sobrancelhas concentradas | Anel em `sucesso` |
| `esperando você` | Atento: olhos grandes, sobrancelhas erguidas, boca em "o" | Anel em `aviso` |
| `erro` | Preocupado: sobrancelhas caídas, boca para baixo | Anel tracejado em `perigo` |
| `desligado` | Dormindo: olhos fechados e "z" | Nenhuma, a 55% |

- **Estados do serviço na tela:** `pausado`, `desligado`, `sem modelo` e o sono por limite de uso usam a expressão de `desligado` (olhos fechados, sem moldura), com o status escrito ao lado. A falha do provedor (fora do ar, chave recusada, CLI ausente) usa `erro`, com anel e um ponto vermelho no canto da cabeça no dock até o modelo voltar; o teto de gasto usa `erro` com anel e ponto em `aviso`. Vermelho vale mais que amarelo quando os dois acontecem. A tabela completa está em [AGENTS.md](AGENTS.md#7-estados-visíveis-do-agente).
- **Tamanhos:** cabeça a 16, 24 e 32 px (listas e dock) e 36 px (painéis); corpo inteiro a 168 px nos cartões e na página do agente.
- **Movimento:** respiração de 4,2 s e piscar a cada 5,5 s. Tudo para com `prefers-reduced-motion`. Nada de pulos, confetes ou balões de fala.
- **Agentes do usuário:** montados de peças fechadas (4 silhuetas, 8 traços, 8 tons), para o time continuar coerente.

---

## 7. Marca

**Borda e ponto:** uma linha vertical com um ponto ao lado, no alto. A linha é o dock na lateral da tela; o ponto é um agente presente, pronto para trabalhar.

Geometria num quadrado de lado `L`:

| Elemento | Posição | Tamanho | Raio |
|---|---|---|---|
| Linha | `x = 0,24 L`, de `y = 0,04 L` a `y = 0,96 L` | largura `0,15 L` | metade da largura |
| Ponto | `x = 0,50 L`, `y = 0,08 L` | diâmetro `0,32 L` | círculo |

- **Cor:** uma só, sempre. `destaque` do tema na interface (claro no Grafite, tinta no Papel, lavanda no Vidro); preto ou branco puro fora do app.
- **Tamanhos testados:** 104, 48, 32 e 16 px, em fundo claro e escuro. A 16 px a linha tem 2,4 px e o ponto 5 px, e continua legível na bandeja.
- **Área de respiro:** `0,25 L` em volta, sem texto nem borda encostando.
- **Com o nome:** marca à esquerda, "Moductus" em peso 600 com espaçamento de −0,02 em, altura do texto em 90% da marca.
- **Não fazer:** contorno, sombra, gradiente, rotação, trocar a ordem dos elementos ou colocar o ponto embaixo.
