import type { Atalhos } from "@moductus/contrato";
import { useRef, useState } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { CampoAtalho } from "../../componentes/CampoAtalho.tsx";
import { Aviso, Carregando, Grupo, Opcao } from "./Partes.tsx";
import { Secao } from "./Secao.tsx";
import { useConfig } from "./useConfig.ts";

const ACOES: readonly { acao: keyof Atalhos; nome: string; descricao: string }[] = [
  { acao: "sistema", nome: "Abrir o Sistema", descricao: "Abre e esconde esta janela de qualquer lugar." },
  {
    acao: "dock",
    nome: "Mostrar o dock",
    descricao: "Mostra o dock, passa o foco para ele e esconde de novo.",
  },
  { acao: "captura", nome: "Captura rápida", descricao: "Abre a barra para anotar uma tarefa ou ideia." },
  {
    acao: "foco",
    nome: "Iniciar ou pausar o foco",
    descricao: "Começa um ciclo de foco, pausa e retoma, sem abrir o Moductus.",
  },
  {
    acao: "privacidade",
    nome: "Modo privacidade",
    descricao: "Esconde valores e textos sensíveis da tela, para compartilhar a tela, e mostra de novo.",
  },
];

/**
 * Atalhos globais: o campo grava a combinação e manda ao serviço, que pede à casca. A recusa
 * aparece na linha do atalho: a que o Windows deu ao registrar (outro programa já usa a
 * combinação), com o botão que volta ao campo para escolher outra, ou a da troca que acabou de
 * falhar, quando o atalho anterior continua valendo.
 */
export function SecaoAtalhos() {
  const { estado, conectado, erro, definir } = useConfig();
  // A linha da última troca pedida: é nela que a recusa da troca aparece.
  const [trocando, setTrocando] = useState<keyof Atalhos | null>(null);
  const campos = useRef<Partial<Record<keyof Atalhos, HTMLButtonElement | null>>>({});
  if (!estado) {
    return (
      <Secao titulo="Atalhos">
        <Carregando />
      </Secao>
    );
  }
  const { atalhos } = estado.config;
  return (
    <Secao titulo="Atalhos">
      <Grupo titulo="Atalhos globais">
        {ACOES.map(({ acao, nome, descricao }) => {
          const falha = estado.falhasAtalhos[acao];
          const recusaDaTroca = trocando === acao ? erro : null;
          // Só um atalho registrado de fato "continua valendo" depois de uma troca recusada.
          const anteriorValia = !falha && atalhos[acao] !== "";
          return (
            <div key={acao} className="config-atalho">
              <Opcao titulo={nome} descricao={descricao}>
                <CampoAtalho
                  ref={(campo) => {
                    campos.current[acao] = campo;
                  }}
                  rotulo={nome}
                  valor={atalhos[acao]}
                  reenviarIgual={Boolean(falha) && atalhos[acao] !== ""}
                  desativado={!conectado}
                  aoCapturar={(combinacao) => {
                    setTrocando(acao);
                    void definir({ atalhos: { ...atalhos, [acao]: combinacao } });
                  }}
                />
              </Opcao>
              {recusaDaTroca && (
                <Aviso>
                  {`${recusaDaTroca.replace(/\.$/, "")}.${anteriorValia ? " O atalho anterior continua valendo." : ""}`}
                </Aviso>
              )}
              {falha && (
                <Aviso
                  acao={
                    atalhos[acao] !== "" && (
                      // Contorno e texto na cor normal: é a saída do alerta, legível em todo tema.
                      <Botao
                        tamanho="pequeno"
                        disabled={!conectado}
                        onClick={() => {
                          const campo = campos.current[acao];
                          campo?.focus();
                          campo?.click();
                        }}
                      >
                        Escolher outra
                      </Botao>
                    )
                  }
                >
                  {`${falha.replace(/\.$/, "")}.`}
                </Aviso>
              )}
            </div>
          );
        })}
      </Grupo>
    </Secao>
  );
}
