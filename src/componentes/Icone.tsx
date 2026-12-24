import type { ReactElement } from "react";
import "./Icone.css";

/*
 * Os 24 desenhos canônicos de traço 1,6 em caixa 24 (DESIGN.md, ícones). "hoje" e "inicio" são
 * o mesmo desenho com dois nomes, porque a área Hoje é o início do Sistema.
 */
const CASA = <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />;

const DESENHOS = {
  hoje: CASA,
  inicio: CASA,
  tarefas: <path d="M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />,
  foco: <path d="M10 2h4M12 14l3-3M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16z" />,
  financas: (
    <path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
  ),
  dev: (
    <path d="M6 9v12M18 15V9a3 3 0 0 0-3-3h-4M14 3l-3 3 3 3M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z" />
  ),
  notas: <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8" />,
  arquivos: (
    <path d="M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
  ),
  agentes: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  sessoes: <path d="M4 17l6-6-6-6M12 19h8" />,
  memoria: <path d="M12 3a9 9 0 1 0 9 9M12 7v5l3 3M21 3v6h-6" />,
  ferramentas: (
    <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z" />
  ),
  configuracoes: (
    <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4 12h2M18 12h2M12 4v2M12 18v2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4" />
  ),
  busca: <path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-3.5-3.5" />,
  mic: <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3" />,
  "mic-mudo": (
    <path d="M2 2l20 20M12 19v3M19 10v2a7 7 0 0 1-1.3 4M5 10v2a7 7 0 0 0 9.7 6.5M9 9V5a3 3 0 0 1 5.12-2.12M15 9.34V12a3 3 0 0 1-.45 1.57" />
  ),
  awake: (
    <path d="M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" />
  ),
  "awake-desligado": <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />,
  // Mídia é cheia, sem traço: em tamanho pequeno o contorno some.
  tocar: <polygon points="5 3 19 12 5 21 5 3" fill="currentColor" stroke="none" />,
  pausar: (
    <>
      <rect x="6" y="4" width="4" height="16" fill="currentColor" stroke="none" />
      <rect x="14" y="4" width="4" height="16" fill="currentColor" stroke="none" />
    </>
  ),
  anterior: <path d="M6 5h2v14H6zM20 5v14L9 12z" fill="currentColor" stroke="none" />,
  proxima: <path d="M16 5h2v14h-2zM4 5v14l11-7z" fill="currentColor" stroke="none" />,
  minimizar: <path d="M4 12h16" />,
  maximizar: <path d="M5 5h14v14H5z" />,
  // Dois quadros sobrepostos, como o Windows mostra com a janela maximizada.
  restaurar: <path d="M8 8h11v11H8zM5 16V5h11" />,
  fechar: <path d="M6 6l12 12M18 6L6 18" />,
  // Mais: a captura rápida (Captura.dc.html) e o campo de nova tarefa (AreaTarefas.dc.html).
  mais: <path d="M12 5v14M5 12h14" />,
  // Seta da lista suspensa (o "Onde" de AreaNotificacoes.dc.html).
  abrirLista: <path d="M6 9l6 6 6-6" />,
  // Escudo do aviso "Tudo fica neste PC" (Uso1Boas.dc.html).
  escudo: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />,
  // Triângulo de aviso: recusa da casca ou do serviço (atalho em uso, opção bloqueada).
  alerta: (
    <path d="M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
  ),
  // Sino cortado: avisos em silêncio durante o foco (PainelFoco.dc.html).
  silencio: (
    <path d="M13.7 21a2 2 0 0 1-3.4 0M18.6 13A17.9 17.9 0 0 1 18 8M6.3 6.3A6 6 0 0 0 6 8c0 7-3 9-3 9h14M18 8a6 6 0 0 0-9.3-5M2 2l20 20" />
  ),
  // Sino do lembrete (LembreteHoje.dc.html).
  sino: <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" />,
  // Calendário da faixa do "Moductus" no detalhe da tarefa (DetalheTarefa.dc.html).
  calendario: (
    <path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />
  ),
  // Editar os blocos do Início (InicioEditar.dc.html): a alça de arrastar (pontos cheios, que o
  // traço fino apagaria), mover para cima e para baixo, esconder e mostrar.
  arrastar: (
    <g fill="currentColor" stroke="none">
      <circle cx="9" cy="6" r="1.4" />
      <circle cx="9" cy="12" r="1.4" />
      <circle cx="9" cy="18" r="1.4" />
      <circle cx="15" cy="6" r="1.4" />
      <circle cx="15" cy="12" r="1.4" />
      <circle cx="15" cy="18" r="1.4" />
    </g>
  ),
  subir: <path d="M12 19V5M5 12l7-7 7 7" />,
  descer: <path d="M12 5v14M19 12l-7 7-7-7" />,
  esconder: (
    <path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4M6.6 6.6C3.9 8.4 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 5.4-1.6" />
  ),
  mostrar: <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z" />,
  // Linha de lançamento (AreaLancamentos.dc.html): setas da transferência e o visto do conciliado.
  transferencia: <path d="M7 7h13M16 3l4 4-4 4M17 17H4M8 13l-4 4 4 4" />,
  visto: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  // Linha da regra (CategoriasRegras.dc.html): editar e apagar.
  editar: <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />,
  apagar: <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />,
  // Contas e cartões (ContaCartao.dc.html): a conta no banco, a poupança e o cartão.
  banco: <path d="M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" />,
  cofre: <path d="M4 5h16v14H4zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM7 19v2M17 19v2" />,
  cartao: <path d="M3 6h18v12H3zM3 10h18M7 15h3" />,
  // Comprovante (Comprovante.dc.html): a imagem lida, a seta de soltar, o tentar de novo e o
  // gráfico do orçamento com o gasto.
  imagem: <path d="M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9.5a1 1 0 1 0 0-.01" />,
  soltar: <path d="M12 4v11M7 10l5 5 5-5M4 19h16" />,
  tentarDeNovo: <path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" />,
  grafico: <path d="M4 19V5M4 19h16M8 15l4-4 3 3 5-6" />,
} satisfies Record<string, ReactElement>;

export type NomeIcone = keyof typeof DESENHOS;
export const NOMES_ICONES = Object.keys(DESENHOS) as NomeIcone[];

/** Tamanhos de uso; cada um é um token `--icone-N`. */
export type TamanhoIcone = 12 | 14 | 16 | 18 | 20 | 24;

export function ehNomeIcone(nome: string): nome is NomeIcone {
  return Object.hasOwn(DESENHOS, nome);
}

interface PropsIcone {
  nome: NomeIcone;
  tamanho?: TamanhoIcone;
  /** Sem rótulo o ícone é decorativo (aria-hidden): o texto ao lado já diz o que é. */
  rotulo?: string;
  className?: string;
}

/** Ícone de traço em currentColor. Nome desconhecido (vindo de dado, não do código) não desenha nada. */
export function Icone({ nome, tamanho = 16, rotulo, className }: PropsIcone) {
  if (!ehNomeIcone(nome)) return null;
  const classes = ["icone", `icone-${tamanho}`, nome === "busca" && "icone-busca", className]
    .filter(Boolean)
    .join(" ");
  return (
    <svg
      className={classes}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      {...(rotulo ? { role: "img", "aria-label": rotulo } : { "aria-hidden": true })}
    >
      {DESENHOS[nome]}
    </svg>
  );
}
