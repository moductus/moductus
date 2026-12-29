import { useState, type KeyboardEvent, type Ref } from "react";
import { Atalho } from "./Atalho.tsx";
import "./CampoAtalho.css";

const SO_MODIFICADOR = new Set(["Control", "Alt", "Shift", "Meta", "OS", "AltGraph"]);

/** Nome da tecla no formato do registro de atalhos ("K", "5", "Space", "F5"), pela tecla física. */
function nomeDaTecla(codigo: string): string {
  return /^Key([A-Z])$/.exec(codigo)?.[1] ?? /^Digit([0-9])$/.exec(codigo)?.[1] ?? codigo;
}

/**
 * Combinação de um keydown como a configuração guarda ("Ctrl+Alt+K"); null enquanto só há
 * modificadores apertados. Se a combinação vale, quem diz é a casca.
 */
export function combinacaoDoTeclado(
  e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">,
): string | null {
  if (SO_MODIFICADOR.has(e.key) || !e.code) return null;
  const partes = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"];
  return [...partes.filter(Boolean), nomeDaTecla(e.code)].join("+");
}

/** Como a combinação aparece no chip: "Space" vira "Espaço", como no resto da interface. */
export function textoDoAtalho(combinacao: string): string {
  return combinacao.replace(/(^|\+)Space$/, "$1Espaço");
}

interface PropsCampoAtalho {
  /** Nome da ação ("Abrir o Sistema"): vira o nome acessível do campo. */
  rotulo: string;
  valor: string;
  aoCapturar: (combinacao: string) => void;
  desativado?: boolean;
  /** Manda de novo a mesma combinação (a que o Windows recusou: o outro programa pode ter fechado). */
  reenviarIgual?: boolean;
  /** Para quem leva o foco ao campo e começa a gravar (o aviso de atalho recusado). */
  ref?: Ref<HTMLButtonElement>;
}

/**
 * Campo que grava uma combinação: Enter ou clique começa, a próxima combinação com tecla
 * comum vale, Esc ou sair do campo cancela. Mostra o chip do atalho atual.
 */
export function CampoAtalho({ rotulo, valor, aoCapturar, desativado, reenviarIgual, ref }: PropsCampoAtalho) {
  const [gravando, setGravando] = useState(false);

  const aoTeclar = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!gravando) return;
    // Enquanto grava, nenhuma tecla vai para a página nem para o Windows (Tab inclusive).
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
      setGravando(false);
      return;
    }
    const combinacao = combinacaoDoTeclado(e);
    if (!combinacao) return;
    setGravando(false);
    if (combinacao !== valor || reenviarIgual) aoCapturar(combinacao);
  };

  return (
    <button
      ref={ref}
      type="button"
      className="campo-atalho"
      data-gravando={gravando || undefined}
      aria-label={
        gravando
          ? `${rotulo}: pressione a nova combinação, Esc cancela`
          : `${rotulo}: ${valor === "" ? "sem atalho" : textoDoAtalho(valor)}. Enter para trocar`
      }
      disabled={desativado}
      onClick={() => setGravando(true)}
      onKeyDown={aoTeclar}
      onBlur={() => setGravando(false)}
    >
      {gravando ? (
        <span className="campo-atalho-espera">Pressione a combinação…</span>
      ) : valor === "" ? (
        // Ação sem atalho (o padrão colidia com outro): diz isso, como em O dia, em vez do chip vazio.
        <span className="campo-atalho-vazio">sem atalho</span>
      ) : (
        <Atalho teclas={textoDoAtalho(valor)} />
      )}
    </button>
  );
}
