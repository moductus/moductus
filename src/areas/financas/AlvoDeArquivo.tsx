import { TAMANHO_MAXIMO_ARQUIVO, type AutorizacaoArquivo } from "@moductus/contrato";
import { useCallback, useEffect, useRef, useState } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { Icone } from "../../componentes/Icone.tsx";
import { escolherArquivoDoUsuario, finalidadeDoCaminho } from "../../nativo/arquivos.ts";
import { useSoltarArquivo } from "../../nativo/soltar.ts";
import { servico } from "../../servico/conexao.ts";
import "./AlvoDeArquivo.css";

type Estado =
  | { fase: "parado" }
  | { fase: "conferindo" }
  | { fase: "pronto"; autorizacao: AutorizacaoArquivo }
  | { fase: "erro"; mensagem: string };

const MB = 1024 * 1024;

/** "23 KB", "1,4 MB": o tamanho que a pessoa reconhece no Explorer. */
export function tamanhoLegivel(bytes: number): string {
  if (bytes < MB) return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
  return `${(Math.ceil((bytes / MB) * 10) / 10).toLocaleString("pt-BR")} MB`;
}

function mensagem(erro: unknown): string {
  return erro instanceof Error ? erro.message : String(erro);
}

/**
 * O extrato ou o comprovante escolhido ou solto (ADR-0044): o caminho vai uma vez ao
 * `arquivos.autorizar` e o que volta é a autorização de uso único, que a importação e o
 * comprovante consomem. `autorizar` recebe o caminho do soltar; `escolher` abre o diálogo.
 */
export function useArquivoDoUsuario(aoAutorizar?: (autorizacao: AutorizacaoArquivo) => void) {
  const [estado, setEstado] = useState<Estado>({ fase: "parado" });
  // Cada arquivo solto ou escolhido é um pedido novo: a resposta de um anterior que chegar depois
  // não troca a tela nem é entregue. Sair de cena também invalida o que estava a caminho.
  const pedido = useRef(0);
  useEffect(
    () => () => {
      pedido.current++;
    },
    [],
  );

  const autorizar = useCallback(
    async (caminho: string) => {
      const meu = ++pedido.current;
      const finalidade = finalidadeDoCaminho(caminho);
      if (!finalidade) {
        setEstado({
          fase: "erro",
          mensagem:
            "Este arquivo não é um extrato nem um comprovante: use OFX, CSV, XML, TXT ou uma imagem PNG, JPEG, BMP, GIF ou TIFF.",
        });
        return;
      }
      setEstado({ fase: "conferindo" });
      try {
        const autorizacao = await servico.pedir("arquivos.autorizar", { caminho, finalidade });
        if (meu !== pedido.current) return;
        setEstado({ fase: "pronto", autorizacao });
        aoAutorizar?.(autorizacao);
      } catch (erro) {
        if (meu === pedido.current) setEstado({ fase: "erro", mensagem: mensagem(erro) });
      }
    },
    [aoAutorizar],
  );

  // Do diálogo do Windows aberto até o arquivo conferido: o painel do dock não fecha com o clique
  // fora enquanto isso, para o arquivo escolhido não chegar a um painel escondido.
  const [escolhendo, setEscolhendo] = useState(false);
  const escolher = useCallback(async () => {
    setEscolhendo(true);
    try {
      const caminho = await escolherArquivoDoUsuario("extrato");
      if (caminho) await autorizar(caminho);
    } catch (erro) {
      setEstado({ fase: "erro", mensagem: mensagem(erro) });
    } finally {
      setEscolhendo(false);
    }
  }, [autorizar]);

  return { estado, autorizar, escolher, escolhendo };
}

interface PropsArquivo {
  aoAutorizar?: (autorizacao: AutorizacaoArquivo) => void;
}

/** Depois da escolha: conferindo, o arquivo recebido ou o motivo da recusa. */
export function EstadoDoArquivo({ estado }: { estado: Estado }) {
  return (
    <>
      {estado.fase === "conferindo" && (
        <p className="alvo-arquivo-estado" role="status">
          Conferindo o arquivo…
        </p>
      )}
      {estado.fase === "pronto" && (
        <p className="alvo-arquivo-estado" role="status" data-autorizacao={estado.autorizacao.id}>
          {estado.autorizacao.nome} recebido, {tamanhoLegivel(estado.autorizacao.bytes)}.
        </p>
      )}
      {estado.fase === "erro" && (
        <p className="alvo-arquivo-estado alvo-arquivo-erro" role="alert">
          {estado.mensagem}
        </p>
      )}
    </>
  );
}

/**
 * O alvo de soltar da área Finanças do Sistema (`AreaFinancas`; caixa tracejada do `Comprovante`):
 * o texto, o "Escolher arquivo" e, depois, o arquivo recebido ou o motivo da recusa. Soltar vale em
 * qualquer ponto da janela enquanto a área está aberta.
 */
export function AlvoDeArquivo({ aoAutorizar }: PropsArquivo) {
  const { estado, autorizar, escolher } = useArquivoDoUsuario(aoAutorizar);
  const sobre = useSoltarArquivo((caminho) => void autorizar(caminho));
  const limiteExtrato = tamanhoLegivel(TAMANHO_MAXIMO_ARQUIVO.extrato);
  const limiteImagem = tamanhoLegivel(TAMANHO_MAXIMO_ARQUIVO.comprovante);

  return (
    <section className="alvo-arquivo" aria-label="Extrato ou comprovante" data-sobre={sobre || undefined}>
      <span className="alvo-arquivo-icone" aria-hidden="true">
        <Icone nome="arquivos" tamanho={20} />
      </span>
      <p className="alvo-arquivo-titulo">
        {sobre ? "Solte para conferir o arquivo" : "Solte aqui o extrato ou o comprovante"}
      </p>
      <p className="alvo-arquivo-dica">
        Extrato em OFX, CSV, XML ou TXT, até {limiteExtrato}; comprovante em PNG, JPEG, BMP, GIF ou TIFF, até{" "}
        {limiteImagem}. O arquivo não é copiado para o Moductus.
      </p>
      <Botao onClick={() => void escolher()} disabled={estado.fase === "conferindo"}>
        Escolher arquivo
      </Botao>
      <EstadoDoArquivo estado={estado} />
    </section>
  );
}

/**
 * O painel Finanças do dock só escolhe pelo diálogo (plano B do ADR-0044): a janela do painel não
 * recebe o arquivo solto, então não há alvo nem texto que convide a soltar. Do diálogo aberto até o
 * arquivo conferido, a seção leva `data-arquivo-a-caminho`, que segura o painel no clique fora.
 */
export function EscolherArquivo({ aoAutorizar }: PropsArquivo) {
  const { estado, escolher, escolhendo } = useArquivoDoUsuario(aoAutorizar);
  return (
    <section
      className="escolher-arquivo"
      aria-label="Extrato ou comprovante"
      data-arquivo-a-caminho={escolhendo || undefined}
    >
      <Botao tamanho="pequeno" onClick={() => void escolher()} disabled={estado.fase === "conferindo"}>
        Escolher arquivo
      </Botao>
      <EstadoDoArquivo estado={estado} />
    </section>
  );
}
