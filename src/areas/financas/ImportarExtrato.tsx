import {
  CATEGORIA_TRANSFERENCIA,
  FormatoDataCsv,
  TAMANHO_MAXIMO_ARQUIVO,
  tipoDoExtrato,
  type AutorizacaoArquivo,
  type Categoria,
  type Conta,
  type DecimalCsv,
  type Importacao,
  type Lancamento,
  type LeituraExtrato,
  type LinhaPrevia,
  type PedidoPreviaImportacao,
  type PreviaImportacao,
  type ProgressoImportacao,
  type TipoConta,
  type TipoContaExtrato,
} from "@moductus/contrato";
import { RecusaDoServico, type EstadoConexao } from "@moductus/contrato/cliente";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { Caixa } from "../../componentes/Caixa.tsx";
import { FalaAgente } from "../../componentes/FalaAgente.tsx";
import { Icone } from "../../componentes/Icone.tsx";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { escolherArquivoDoUsuario } from "../../nativo/arquivos.ts";
import { useServico } from "../../nativo/eventos.ts";
import { useSoltarArquivo } from "../../nativo/soltar.ts";
import { servico, useCanal } from "../../servico/conexao.ts";
import type { Destino } from "../areas.ts";
import { relogioNoFuso } from "../dia.ts";
import { LeituraPendente } from "../FaixaNuno.tsx";
import { Pagina } from "../Pagina.tsx";
import { mensagemDaRecusa } from "../tarefas/tarefas.ts";
import { ListaSuspensa, PainelDetalhe } from "../tarefas/PecasDetalhe.tsx";
import { useAgora } from "../tempo.ts";
import { tamanhoLegivel } from "./AlvoDeArquivo.tsx";
import { nomeDoArquivo } from "./comprovante.ts";
import { TIPOS_DE_CONTA } from "./contas.ts";
import {
  autorizacaoVencida,
  categoriaDaLinha,
  colunasSugeridas,
  contaInicial,
  contaNovaInicial,
  contaPadrao,
  contasDoExtrato,
  destinoDaPrevia,
  diaDaSemanaEMes,
  diaEMesCurto,
  ehRecusaDaEscolha,
  etapaNoTexto,
  FALA_DA_RECUSA,
  falaDaConcluida,
  falaDoConteudo,
  formatoNoTexto,
  incluida,
  lancamentosNoTexto,
  leituraDasColunas,
  moedaDaPrevia,
  NOME_DO_DECIMAL,
  NOME_DO_SEPARADOR,
  NOME_DO_TIPO_DE_COLUNA,
  nomeDoExtrato,
  notaDaLinha,
  NOVA_CONTA,
  opcoesSugeridas,
  ouvirExtratoPendente,
  pedidoDeConfirmar,
  periodoNoTexto,
  progressoDaEspera,
  recusaDoArquivo,
  recusadasNaTela,
  REVISAO_VAZIA,
  revisaoVazia,
  semanaEDia,
  tipoDoDestino,
  tipoNoCartao,
  tipoPreferido,
  tomarExtratoPendente,
  totaisDaRevisao,
  tulaSemModelo,
  type ArquivoRecusado,
  type ContaNova,
  type RevisaoVazia,
  type OpcoesColunas,
  type Revisao,
  type TipoColuna,
} from "./importar.ts";
import {
  diaEMes,
  ehCategoriaDeTransferencia,
  nomeDaCategoria,
  opcoesDeCategoria,
  origemDaLinha,
  useFuso,
} from "./lancamentos.ts";
import "./Lancamentos.css";
import "./ImportarExtrato.css";

type Ir = (destino: Destino) => void;
type LeituraCsvLida = Extract<LeituraExtrato, { leitor: "csv" }>;
/** De onde a revisão veio, para o "Voltar". */
type Passo = "banco" | "colunas";

/** O que a tela mostra, na ordem das etapas (Arquivo, Banco, Colunas, Revisar) e depois de lançar. */
type Tela =
  | { fase: "arquivo"; erro: string | null }
  | { fase: "lendo"; nome: string; bytes: number | null }
  | {
      fase: "recusado";
      nome: string;
      bytes: number | null;
      recusa: ArquivoRecusado | null;
      erro: string | null;
    }
  | { fase: "jaImportado"; leitura: LeituraExtrato }
  | { fase: "banco"; leitura: LeituraExtrato; aviso: string | null; repetir?: boolean }
  | { fase: "colunas"; leitura: LeituraCsvLida; aviso: string | null; repetir?: boolean }
  | { fase: "montando"; leitura: LeituraExtrato; voltar: Passo | null }
  | { fase: "revisar"; leitura: LeituraExtrato; voltar: Passo | null; previa: PreviaImportacao }
  | { fase: "concluida"; importacao: Importacao; jaEstavam: number; regras: number; anterior: boolean };

/** As escolhas que sobrevivem ao "Voltar": o extrato do OFX, a conta, as colunas e o perfil. */
interface Escolhas {
  extrato: number;
  /** `null`: a de início, decidida quando as contas chegam. */
  conta: string | null;
  nova: ContaNova;
  tipos: TipoColuna[] | null;
  opcoes: OpcoesColunas | null;
  /** O banco do "Salvar como perfil"; vazio não salva. */
  perfil: string;
}

const ESCOLHAS_VAZIAS: Escolhas = {
  extrato: 0,
  conta: null,
  nova: contaNovaInicial(null),
  tipos: null,
  opcoes: null,
  perfil: "",
};

const ETAPAS = ["Arquivo", "Banco", "Colunas", "Revisar"] as const;

const ETAPA_DA_FASE: Readonly<Record<Tela["fase"], number>> = {
  arquivo: 0,
  lendo: 0,
  recusado: 0,
  jaImportado: 0,
  banco: 1,
  colunas: 2,
  montando: 3,
  revisar: 3,
  concluida: 4,
};

/** Linhas da revisão por vez; "Mostrar mais" traz outras. */
const POR_VEZ = 100;

const mensagem = (erro: unknown): string => mensagemDaRecusa(erro);

/** As contas ativas e as categorias; recarrega quando mudam. Recusou: `tentarDeNovo`. */
function useContasECategorias(canal: EstadoConexao) {
  const [dados, setDados] = useState<{ contas: Conta[]; categorias: Categoria[] } | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [versao, setVersao] = useState(0);
  const tentarDeNovo = useCallback(() => {
    setFalhou(false);
    setVersao((v) => v + 1);
  }, []);
  useEffect(
    () =>
      servico.ouvir("financas.mudou", (mudanca) => {
        if (mudanca.partes.some((p) => p === "contas" || p === "categorias")) setVersao((v) => v + 1);
      }),
    [],
  );
  useEffect(() => {
    if (canal !== "conectado") return;
    let vivo = true;
    Promise.all([servico.pedir("financas.contas", { todas: true }), servico.pedir("financas.categorias")])
      .then(([contas, categorias]) => {
        if (vivo) setDados({ contas, categorias });
      })
      .catch(() => {
        if (vivo) setFalhou(true);
      });
    return () => {
      vivo = false;
    };
  }, [canal, versao]);
  return { dados, tentarDeNovo: falhou ? tentarDeNovo : undefined };
}

/**
 * Finanças · Importar extrato (ExtratoColunas.dc.html, ExtratoRevisar.dc.html): soltar o extrato na
 * janela ou escolher pelo diálogo (ADR-0044), escolher a conta, dizer o que é cada coluna do CSV sem
 * perfil (e salvar o perfil), revisar o que entra (os que já existiam ficam de fora, os possíveis
 * repetidos vêm desmarcados, a sugestão da Tula vem marcada, a regra proposta já aceita) e lançar,
 * com "Desfazer a importação". O arquivo que não é extrato, o já importado, a escolha vencida e o
 * "nada novo" explicam o que houve sem mudar nada. O caminho só vai ao `arquivos.autorizar`.
 */
export function ImportarExtrato({ ir }: { ir: Ir }) {
  const canal = useCanal(useServico({ silencioso: true }));
  const { dados, tentarDeNovo } = useContasECategorias(canal);
  const fuso = useFuso(canal);
  const agora = useAgora();
  const [tela, setTela] = useState<Tela>({ fase: "arquivo", erro: null });
  const [escolhas, setEscolhas] = useState<Escolhas>(ESCOLHAS_VAZIAS);
  const [progresso, setProgresso] = useState<ProgressoImportacao | null>(null);
  // Cada arquivo é um pedido novo: a resposta de um anterior (ou cancelado) não troca a tela.
  const pedido = useRef(0);
  const vivo = useRef(true);
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);
  const vale = (meu: number) => vivo.current && meu === pedido.current;
  const devolverFoco = useRef(false);
  const previaAberta = useRef<string | null>(null);

  // O progresso que vale é o da espera na tela (ler ou montar), e de um pedido só.
  const espera = useRef<"lendo" | "montando" | null>(null);
  const idDoProgresso = useRef<string | null>(null);
  useEffect(
    () =>
      servico.ouvir("importacao.progresso", (p) => {
        if (!progressoDaEspera(p, espera.current, idDoProgresso.current)) return;
        idDoProgresso.current = p.id;
        setProgresso(p);
      }),
    [],
  );
  useEffect(() => {
    if (tela.fase !== "lendo" && tela.fase !== "montando") espera.current = null;
  }, [tela.fase]);
  // Lançando, o arquivo solto não troca a revisão por baixo do pedido.
  const lancando = useRef(false);

  const contas = dados?.contas ?? [];
  const escolher = (mudanca: Partial<Escolhas>) => setEscolhas((e) => ({ ...e, ...mudanca }));

  /** A prévia que ficou para trás sai da memória do serviço. */
  const largarPrevia = () => {
    const id = previaAberta.current;
    previaAberta.current = null;
    if (id) servico.pedir("importacao.cancelar", { id }).catch(() => undefined);
  };

  const montar = useCallback(
    async (leitura: LeituraExtrato, e: Escolhas, contasAgora: readonly Conta[], voltar: Passo | null) => {
      const conta = e.conta ?? contaPadrao(leitura, e.extrato, contasAgora);
      const destino = destinoDaPrevia(conta, e.nova);
      const onde = voltar ?? "banco";
      const recusar = (aviso: string, repetir = false) =>
        setTela(
          onde === "colunas" && leitura.leitor === "csv"
            ? { fase: "colunas", leitura, aviso, repetir }
            : { fase: "banco", leitura, aviso, repetir },
        );
      if ("aviso" in destino) return recusar(destino.aviso);
      let corpo: PedidoPreviaImportacao = { leituraId: leitura.leituraId, ...destino };
      if (leitura.leitor === "ofx") corpo = { ...corpo, extrato: e.extrato };
      else if (voltar === "colunas") {
        const d = leitura.deteccao;
        const tipo = tipoDoDestino(contasAgora, conta, e.nova);
        const lida = leituraDasColunas(
          d,
          e.tipos ?? colunasSugeridas(d),
          e.opcoes ?? opcoesSugeridas(d, tipo),
        );
        if ("aviso" in lida) return recusar(lida.aviso);
        const banco = e.perfil.trim();
        corpo = {
          ...corpo,
          csv: lida.csv,
          ...(banco ? { salvarPerfil: { banco: banco.slice(0, 60) } } : {}),
        };
      }
      const meu = ++pedido.current;
      espera.current = "montando";
      idDoProgresso.current = null;
      setProgresso(null);
      setTela({ fase: "montando", leitura, voltar });
      try {
        const previa = await servico.pedir("importacao.previa", corpo);
        if (!vale(meu)) return;
        previaAberta.current = previa.importacaoId;
        setTela({ fase: "revisar", leitura, voltar, previa });
      } catch (erro) {
        if (vale(meu)) recusar(mensagem(erro), falhaDoCanal(erro));
      }
    },
    [],
  );

  /** O que vem depois da leitura: o já importado, a conta, as colunas ou direto a revisão. */
  const depoisDaLeitura = useCallback(
    (leitura: LeituraExtrato, contasAgora: readonly Conta[] | null) => {
      if (leitura.jaImportado) return setTela({ fase: "jaImportado", leitura });
      if (leitura.leitor === "ofx") {
        const [primeiro] = leitura.extratos;
        const e: Escolhas = { ...ESCOLHAS_VAZIAS, nova: contaNovaInicial(primeiro?.tipo ?? null) };
        setEscolhas(e);
        // Um extrato só, numa conta que já o recebeu: a revisão abre direto.
        const sugerida = primeiro?.contaId ?? null;
        if (
          leitura.extratos.length === 1 &&
          contasAgora &&
          sugerida !== null &&
          contaInicial(contasAgora, primeiro?.tipo ?? null, sugerida) === sugerida
        ) {
          void montar(leitura, { ...e, conta: sugerida }, contasAgora, null);
          return;
        }
        return setTela({ fase: "banco", leitura, aviso: null });
      }
      const semPerfil = leitura.perfis.conta === null && leitura.perfis.cartao === null;
      const tipo = tipoPreferido(leitura) ?? "conta";
      setEscolhas({
        ...ESCOLHAS_VAZIAS,
        nova: contaNovaInicial(tipoPreferido(leitura)),
        tipos: colunasSugeridas(leitura.deteccao),
        opcoes: opcoesSugeridas(leitura.deteccao, tipo),
      });
      setTela(
        semPerfil ? { fase: "colunas", leitura, aviso: null } : { fase: "banco", leitura, aviso: null },
      );
    },
    [montar],
  );

  const ultimasContas = useRef<readonly Conta[] | null>(null);
  useEffect(() => {
    ultimasContas.current = dados?.contas ?? null;
  }, [dados]);

  /** Lê o extrato já autorizado: a escolha vencida nem chega ao serviço. */
  const ler = useCallback(
    async (autorizacao: AutorizacaoArquivo) => {
      const meu = ++pedido.current;
      largarPrevia();
      if (autorizacaoVencida(autorizacao, new Date())) {
        setTela({
          fase: "arquivo",
          erro: `A escolha de ${autorizacao.nome} venceu depois de 10 minutos. Escolha ou solte o arquivo de novo.`,
        });
        return;
      }
      espera.current = "lendo";
      idDoProgresso.current = null;
      setProgresso(null);
      setTela({ fase: "lendo", nome: autorizacao.nome, bytes: autorizacao.bytes });
      try {
        const leitura = await servico.pedir("importacao.ler", { autorizacaoId: autorizacao.id });
        if (vale(meu)) depoisDaLeitura(leitura, ultimasContas.current);
      } catch (erro) {
        if (!vale(meu)) return;
        const texto = mensagem(erro);
        // Só a recusa do conteúdo vira "formato não reconhecido"; a da escolha e a falha do canal
        // voltam ao convite, para escolher de novo.
        setTela(
          !(erro instanceof RecusaDoServico) || ehRecusaDaEscolha(texto)
            ? { fase: "arquivo", erro: texto }
            : {
                fase: "recusado",
                nome: autorizacao.nome,
                bytes: autorizacao.bytes,
                recusa: null,
                erro: texto,
              },
        );
      }
    },
    [depoisDaLeitura],
  );

  /** O arquivo solto ou escolhido: o que não é extrato fica aqui; o resto vai ao serviço. */
  const receber = useCallback(
    async (caminho: string) => {
      const nome = nomeDoArquivo(caminho);
      const recusa = recusaDoArquivo(nome);
      const meu = ++pedido.current;
      if (recusa) {
        largarPrevia();
        setTela({ fase: "recusado", nome, bytes: null, recusa, erro: null });
        return;
      }
      setTela({ fase: "lendo", nome, bytes: null });
      try {
        const autorizacao = await servico.pedir("arquivos.autorizar", { caminho, finalidade: "extrato" });
        if (vale(meu)) await ler(autorizacao);
      } catch (erro) {
        if (vale(meu)) setTela({ fase: "arquivo", erro: mensagem(erro) });
      }
    },
    [ler],
  );

  const escolherArquivo = useCallback(async () => {
    try {
      const caminho = await escolherArquivoDoUsuario("extrato");
      if (caminho) await receber(caminho);
    } catch (erro) {
      setTela({ fase: "arquivo", erro: mensagem(erro) });
    }
  }, [receber]);

  // O extrato que chegou já escolhido (a Visão do mês, o primeiro uso) é lido ao abrir ou na hora.
  useEffect(() => {
    const lerPendente = () => {
      const autorizacao = tomarExtratoPendente();
      if (autorizacao) void ler(autorizacao);
    };
    // Depois do render: a leitura troca a tela.
    const relogio = setTimeout(lerPendente, 0);
    const parar = ouvirExtratoPendente(lerPendente);
    return () => {
      clearTimeout(relogio);
      parar();
    };
  }, [ler]);

  const naoLendo = tela.fase !== "lendo" && tela.fase !== "montando";
  const sobre = useSoltarArquivo((caminho) => {
    if (naoLendo && !lancando.current) void receber(caminho);
  });

  /** Cancelar ou fechar: nada fica guardado, e o foco volta ao "Escolher arquivo". */
  const parar = useCallback(() => {
    pedido.current++;
    largarPrevia();
    devolverFoco.current = true;
    setEscolhas(ESCOLHAS_VAZIAS);
    setTela({ fase: "arquivo", erro: null });
  }, []);
  // O convite recebe o foco ao fechar, ou quando o botão que o tinha sumiu (a leitura que falhou).
  useEffect(() => {
    if (tela.fase !== "arquivo") return;
    const perdido = document.activeElement === null || document.activeElement === document.body;
    if (!devolverFoco.current && !perdido) return;
    devolverFoco.current = false;
    document.querySelector<HTMLElement>(".imp-escolher")?.focus();
  }, [tela.fase]);
  // A etapa que abre leva o foco ao primeiro campo; sem campo (nada novo), ao botão principal.
  const comDados = dados !== null;
  const previaId = tela.fase === "revisar" ? tela.previa.importacaoId : null;
  useEffect(() => {
    if (!comDados || (tela.fase !== "banco" && tela.fase !== "colunas" && tela.fase !== "revisar")) return;
    const corpo = document.querySelector(".imp-corpo");
    const primeiro =
      corpo?.querySelector<HTMLElement>("input:not([disabled]), select:not([disabled])") ??
      corpo?.querySelector<HTMLElement>(".imp-rodape .botao:last-child");
    primeiro?.focus();
  }, [tela.fase, comDados, previaId]);

  const lancado = (importacao: Importacao, jaEstavam: number, regras: number) => {
    previaAberta.current = null;
    setTela({ fase: "concluida", importacao, jaEstavam, regras, anterior: false });
  };

  // ---------- O que cada etapa mostra ----------

  const etapa = ETAPA_DA_FASE[tela.fase];
  let titulo = "Importar extrato";
  let corpo: ReactNode = null;
  let detalhe: ReactNode = null;

  const convite = (erro: string | null) => (
    <Convite sobre={sobre} erro={erro} aoEscolher={() => void escolherArquivo()} />
  );

  if (tela.fase === "arquivo") {
    corpo = convite(tela.erro);
  } else if (tela.fase === "lendo") {
    corpo = <Lendo nome={tela.nome} bytes={tela.bytes} progresso={progresso} aoCancelar={parar} />;
  } else if (tela.fase === "recusado") {
    corpo = convite(null);
    detalhe = (
      <NaoReconhecido
        nome={tela.nome}
        bytes={tela.bytes}
        recusa={tela.recusa}
        erro={tela.erro}
        aoEscolher={() => void escolherArquivo()}
        aoAbrirComprovante={() => ir({ area: "financas", secao: "comprovante" })}
        aoFechar={parar}
      />
    );
  } else if (tela.fase === "jaImportado") {
    corpo = convite(null);
    detalhe = (
      <JaImportado
        leitura={tela.leitura}
        contas={contas}
        fuso={fuso}
        aoVer={(importacao) =>
          setTela({ fase: "concluida", importacao, jaEstavam: 0, regras: 0, anterior: true })
        }
        aoEscolher={() => void escolherArquivo()}
        aoFechar={parar}
      />
    );
  } else if (!dados && (tela.fase === "banco" || tela.fase === "colunas" || tela.fase === "revisar")) {
    corpo = <LeituraPendente agente="tula" oQue="as suas contas" tentarDeNovo={tentarDeNovo} />;
  } else if (tela.fase === "banco" && dados) {
    titulo = "Escolha a conta do extrato";
    corpo = (
      <EtapaBanco
        leitura={tela.leitura}
        contas={dados.contas}
        escolhas={escolhas}
        aviso={tela.aviso}
        repetir={tela.repetir === true}
        aoEscolher={escolher}
        aoTrocarArquivo={() => void escolherArquivo()}
        aoCancelar={parar}
        aoVoltar={parar}
        aoSeguir={() => {
          const leitura = tela.leitura;
          if (leitura.leitor === "csv") {
            const conta = escolhas.conta ?? contaPadrao(leitura, escolhas.extrato, dados.contas);
            const tipo = tipoDoDestino(dados.contas, conta, escolhas.nova);
            if (leitura.perfis[tipo] === null) {
              setEscolhas((e) => ({ ...e, conta }));
              return setTela({ fase: "colunas", leitura, aviso: null });
            }
          }
          void montar(leitura, escolhas, dados.contas, "banco");
        }}
      />
    );
  } else if (tela.fase === "colunas" && dados) {
    titulo = "Diga o que é cada coluna";
    const temPerfil = tela.leitura.perfis.conta !== null || tela.leitura.perfis.cartao !== null;
    corpo = (
      <EtapaColunas
        leitura={tela.leitura}
        contas={dados.contas}
        escolhas={escolhas}
        aviso={tela.aviso}
        repetir={tela.repetir === true}
        aoEscolher={escolher}
        aoTrocarArquivo={() => void escolherArquivo()}
        aoCancelar={parar}
        aoVoltar={() =>
          temPerfil ? setTela({ fase: "banco", leitura: tela.leitura, aviso: null }) : parar()
        }
        aoSeguir={() => void montar(tela.leitura, escolhas, dados.contas, "colunas")}
      />
    );
  } else if (tela.fase === "montando") {
    titulo = "Revisar antes de lançar";
    corpo = (
      <Lendo
        nome={tela.leitura.arquivoNome}
        bytes={null}
        progresso={progresso}
        titulo="Montando a revisão"
        aoCancelar={parar}
      />
    );
  } else if (tela.fase === "revisar" && dados) {
    titulo = "Revisar antes de lançar";
    const voltar = tela.voltar;
    const leitura = tela.leitura;
    corpo = (
      <EtapaRevisar
        // Cada prévia começa uma revisão nova.
        key={tela.previa.importacaoId}
        leitura={leitura}
        previa={tela.previa}
        moeda={moedaDaPrevia(tela.previa, dados.contas, leitura, escolhas.extrato)}
        contas={dados.contas}
        categorias={dados.categorias}
        fuso={fuso}
        agora={agora}
        ir={ir}
        aoCancelar={parar}
        aoVoltar={() => {
          if (voltar === "colunas" && leitura.leitor === "csv")
            setTela({ fase: "colunas", leitura, aviso: null });
          else if (voltar === "banco") setTela({ fase: "banco", leitura, aviso: null });
          else parar();
        }}
        aoEscolherOutro={() => void escolherArquivo()}
        aoConferirColunas={
          leitura.leitor === "csv"
            ? () => {
                largarPrevia();
                setTela({ fase: "colunas", leitura, aviso: null });
              }
            : null
        }
        aoLancando={(sim) => {
          lancando.current = sim;
        }}
        aoLancado={lancado}
      />
    );
  } else if (tela.fase === "concluida") {
    titulo = tela.anterior ? "Importação anterior" : "Extrato importado";
    corpo = (
      <Concluida
        importacao={tela.importacao}
        jaEstavam={tela.jaEstavam}
        regras={tela.regras}
        anterior={tela.anterior}
        contas={contas}
        fuso={fuso}
        ir={ir}
        aoImportarOutro={parar}
      />
    );
  }

  return (
    <>
      <div className="imp-conteudo" data-com-detalhe={detalhe ? true : undefined}>
        <Pagina
          titulo={titulo}
          rotulo="Finanças · importar extrato"
          acao={etapa < ETAPAS.length && <Etapas atual={etapa} />}
        >
          <div className="imp-corpo">{corpo}</div>
        </Pagina>
      </div>
      {detalhe}
    </>
  );
}

// ---------- Peças comuns ----------

/** Arquivo, Banco, Colunas e Revisar: as feitas com o visto, a atual cheia. */
function Etapas({ atual }: { atual: number }) {
  return (
    <ol className="imp-etapas" aria-label="Etapas da importação">
      {ETAPAS.map((nome, i) => {
        const estado = i < atual ? "feita" : i === atual ? "atual" : "depois";
        return (
          <li
            key={nome}
            className="imp-etapa"
            data-estado={estado}
            aria-current={i === atual ? "step" : undefined}
          >
            <span className="imp-etapa-numero" aria-hidden="true">
              {i < atual ? <Icone nome="visto" tamanho={12} /> : i + 1}
            </span>
            <span className="imp-etapa-nome">
              {nome}
              {i < atual && <span className="so-leitor">, feita</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** O arquivo no alto da etapa: o nome, o que se sabe dele e a ação ("Trocar arquivo"). */
function CartaoDoArquivo({ nome, meta, acao }: { nome: string; meta: string; acao?: ReactNode }) {
  return (
    <div className="imp-arquivo">
      <span className="imp-arquivo-icone" aria-hidden="true">
        <Icone nome="arquivos" tamanho={16} />
      </span>
      <span className="imp-arquivo-texto">
        <TextoSensivel className="imp-arquivo-nome">{nome}</TextoSensivel>
        <span className="lanc-rot">{meta}</span>
      </span>
      {acao}
    </div>
  );
}

/** O alvo de soltar e o "Escolher arquivo"; o arquivo solto em qualquer ponto da janela vale. */
function Convite({
  sobre,
  erro,
  aoEscolher,
}: {
  sobre: boolean;
  erro: string | null;
  aoEscolher: () => void;
}) {
  return (
    <>
      <section className="imp-alvo" aria-label="Soltar ou escolher o extrato" data-sobre={sobre || undefined}>
        <span className="imp-alvo-icone" aria-hidden="true">
          <Icone nome="soltar" tamanho={20} />
        </span>
        <p className="imp-alvo-titulo">
          {sobre ? "Solte para ler o extrato" : "Solte aqui o extrato do banco"}
        </p>
        <p className="lanc-rot">OFX, CSV, XML ou TXT, até {tamanhoLegivel(TAMANHO_MAXIMO_ARQUIVO.extrato)}</p>
        <Botao variante="primario" className="imp-escolher" onClick={aoEscolher}>
          Escolher arquivo
        </Botao>
        {erro && (
          <p className="lanc-erro imp-alvo-erro" role="alert">
            {erro}
          </p>
        )}
      </section>
      <p className="lanc-rot">
        Entram OFX, CSV e XML. O CSV sem perfil vem para o mapeamento de colunas. O arquivo não é copiado para
        o Moductus.
      </p>
    </>
  );
}

/** Lendo o arquivo ou montando a revisão, com a etapa do serviço e o Cancelar. */
function Lendo({
  nome,
  bytes,
  progresso,
  titulo = "Lendo o extrato",
  aoCancelar,
}: {
  nome: string;
  bytes: number | null;
  progresso: ProgressoImportacao | null;
  titulo?: string;
  aoCancelar: () => void;
}) {
  return (
    <section className="imp-lendo" aria-label={titulo} role="status">
      <div className="imp-lendo-linha">
        <span className="imp-arquivo-icone" aria-hidden="true">
          <Icone nome="arquivos" tamanho={16} />
        </span>
        <span className="imp-arquivo-texto">
          <span className="imp-lendo-titulo">{titulo}</span>
          <span className="lanc-rot">
            <TextoSensivel>{nome}</TextoSensivel>
            {bytes !== null && ` · ${tamanhoLegivel(bytes)}`}
          </span>
        </span>
        <Botao tamanho="pequeno" onClick={aoCancelar}>
          Cancelar
        </Botao>
      </div>
      <span className="imp-trilho" aria-hidden="true" />
      <span className="lanc-rot">{progresso ? etapaNoTexto(progresso) : "Nada é lançado nesta etapa."}</span>
    </section>
  );
}

/** O foco vai ao primeiro controle da coluna quando ela abre, fora do alto (o fechar). */
function useFocoNaColuna() {
  const dentro = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const coluna = dentro.current?.closest("aside");
    const primeiro = [
      ...(coluna?.querySelectorAll<HTMLElement>("input:not([disabled]), select:not([disabled]), button") ??
        []),
    ].find((el) => !el.closest(".tarefas-detalhe-alto"));
    primeiro?.focus();
  }, []);
  return dentro;
}

/** O rodapé das etapas: Cancelar, Voltar e o principal. */
function Rodape({
  aoCancelar,
  aoVoltar,
  principal,
  ocupado = false,
}: {
  aoCancelar: () => void;
  aoVoltar?: () => void;
  principal: ReactNode;
  /** Lançando: Cancelar e Voltar esperam a resposta. */
  ocupado?: boolean;
}) {
  return (
    <div className="imp-rodape">
      <Botao variante="fantasma" onClick={aoCancelar} disabled={ocupado}>
        Cancelar
      </Botao>
      {aoVoltar && (
        <Botao onClick={aoVoltar} disabled={ocupado}>
          Voltar
        </Botao>
      )}
      {principal}
    </div>
  );
}

/**
 * O que deu errado embaixo da etapa. A falha do canal (caiu, demorou) leva o "Tentar de novo"; a
 * recusa do serviço e o que falta escolher, não: repetir daria o mesmo.
 */
function Erro({ texto, aoTentar }: { texto: string; aoTentar?: (() => void) | null }) {
  return (
    <div className="lanc-erro imp-erro" role="alert">
      <span>{texto}</span>
      {aoTentar && (
        <Botao tamanho="pequeno" icone="tentarDeNovo" onClick={aoTentar}>
          Tentar de novo
        </Botao>
      )}
    </div>
  );
}

/** A falha é do canal, não uma recusa do serviço: vale tentar de novo. */
const falhaDoCanal = (erro: unknown): boolean => !(erro instanceof RecusaDoServico);

// ---------- O arquivo que não entra ----------

/** Formato que não é extrato, ou o conteúdo que o serviço não leu: o impacto, depois o que fazer. */
function NaoReconhecido({
  nome,
  bytes,
  recusa,
  erro,
  aoEscolher,
  aoAbrirComprovante,
  aoFechar,
}: {
  nome: string;
  bytes: number | null;
  recusa: ArquivoRecusado | null;
  erro: string | null;
  aoEscolher: () => void;
  aoAbrirComprovante: () => void;
  aoFechar: () => void;
}) {
  const foco = useFocoNaColuna();
  const { fala, dica } = recusa
    ? FALA_DA_RECUSA[recusa]
    : falaDoConteudo(erro ?? "Não achei extrato neste arquivo");
  const meta = [tipoNoCartao(nome, recusa), bytes !== null ? tamanhoLegivel(bytes) : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <PainelDetalhe rotulo="Formato não reconhecido" alto="Importar extrato · arquivo" aoFechar={aoFechar}>
      <CartaoDoArquivo nome={nome} meta={meta} />
      <section className="imp-cartao" aria-label="O que houve">
        <FalaAgente agente="tula" estado="esperando" tamanho="lista">
          {fala}
        </FalaAgente>
        <p className="lanc-rot">{dica}</p>
        <div className="imp-botoes" ref={foco}>
          <Botao variante="primario" onClick={aoEscolher}>
            Escolher outro arquivo
          </Botao>
          {recusa === "imagem" && <Botao onClick={aoAbrirComprovante}>Abrir Comprovante</Botao>}
        </div>
      </section>
      <p className="lanc-rot">Entram OFX, CSV e XML. O CSV sem perfil vem para o mapeamento de colunas.</p>
    </PainelDetalhe>
  );
}

/** O mesmo arquivo (pelo conteúdo) já entrou: nada muda; ver a importação ou escolher outro. */
function JaImportado({
  leitura,
  contas,
  fuso,
  aoVer,
  aoEscolher,
  aoFechar,
}: {
  leitura: LeituraExtrato;
  contas: readonly Conta[];
  fuso: string | null;
  aoVer: (importacao: Importacao) => void;
  aoEscolher: () => void;
  aoFechar: () => void;
}) {
  const foco = useFocoNaColuna();
  const ja = leitura.jaImportado as NonNullable<LeituraExtrato["jaImportado"]>;
  const [anterior, setAnterior] = useState<Importacao | null>(null);
  useEffect(() => {
    let vivo = true;
    servico
      .pedir("importacao.listar", { limite: 200 })
      .then((lista) => {
        if (vivo) setAnterior(lista.find((i) => i.id === ja.importacaoId) ?? null);
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [ja.importacaoId]);
  const dia = relogioNoFuso(new Date(ja.em), fuso).dia;
  const conta = anterior?.contaId ? contas.find((c) => c.id === anterior.contaId)?.nome : undefined;
  const n = anterior?.lancamentosNovos ?? null;
  const meta = [
    formatoNoTexto(leitura.formato, leitura.leitor === "ofx" ? leitura.versao : null),
    leitura.leitor === "ofx"
      ? lancamentosNoTexto(leitura.extratos.reduce((soma, e) => soma + e.transacoes, 0))
      : `${leitura.deteccao.totalLinhas} linhas`,
    leitura.leitor === "ofx"
      ? periodoNoTexto(leitura.extratos[0]?.periodo ?? { inicio: null, fim: null })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <PainelDetalhe rotulo="Arquivo já importado" alto="Importar extrato · arquivo" aoFechar={aoFechar}>
      <CartaoDoArquivo nome={leitura.arquivoNome} meta={meta} />
      <section className="imp-cartao" aria-label="Já importado">
        <FalaAgente agente="tula" estado="esperando" tamanho="lista">
          Este arquivo já entrou em {diaDaSemanaEMes(dia)}
          {n !== null && `, com ${lancamentosNoTexto(n)}`}. Nada foi alterado.
        </FalaAgente>
        {n !== null && conta !== undefined && (
          <p className="lanc-rot">
            Ler de novo não traz nada: {n === 1 ? "o lançamento já está" : `os ${n} já estão`} na conta{" "}
            <TextoSensivel>{conta}</TextoSensivel>.
          </p>
        )}
        <div className="imp-botoes" ref={foco}>
          {anterior && <Botao onClick={() => aoVer(anterior)}>Ver a importação de {diaEMesCurto(dia)}</Botao>}
          <Botao variante="primario" onClick={aoEscolher}>
            Escolher outro arquivo
          </Botao>
        </div>
      </section>
      <p className="lanc-rot">
        O arquivo é reconhecido pelo conteúdo, não pelo nome. Um extrato de período sobreposto passa, e os
        repetidos ficam de fora na revisão.
      </p>
    </PainelDetalhe>
  );
}

// ---------- A conta de destino ----------

/**
 * "Conta de destino": as contas que recebem este extrato e "Nova conta", com o nome, o tipo e, no
 * cartão, os dias. Com o modo privacidade, a conta escolhida fica só para ler.
 */
function ContaDeDestino({
  contas,
  tipo,
  conta,
  nova,
  aoEscolher,
}: {
  contas: readonly Conta[];
  /** No OFX, o tipo do extrato; no CSV, qualquer. */
  tipo: TipoContaExtrato | null;
  conta: string;
  nova: ContaNova;
  aoEscolher: (mudanca: Partial<Escolhas>) => void;
}) {
  const mascarado = usePrivacidade();
  const ids = { nome: useId(), fechamento: useId(), vencimento: useId() };
  const servem = contasDoExtrato(contas, tipo);
  const escolhida = servem.find((c) => c.id === conta);
  const tipos = TIPOS_DE_CONTA.filter((t) => tipo === null || tipoDoExtrato(t.valor) === tipo);
  const mudarNova = (parte: Partial<ContaNova>) => aoEscolher({ nova: { ...nova, ...parte } });
  return (
    <div className="imp-destino">
      {mascarado && escolhida ? (
        <div className="tarefas-detalhe-campo">
          <span className="tarefas-detalhe-rot">Conta de destino</span>
          <span className="lanc-detalhe-fixo">
            <TextoSensivel>{escolhida.nome}</TextoSensivel>
          </span>
        </div>
      ) : (
        <ListaSuspensa
          rotulo="Conta de destino"
          valor={conta}
          opcoes={[
            ...(mascarado ? [] : servem.map((c) => ({ valor: c.id, rotulo: c.nome }))),
            { valor: NOVA_CONTA, rotulo: "Nova conta" },
          ]}
          aoMudar={(valor) => aoEscolher({ conta: valor })}
        />
      )}
      {conta === NOVA_CONTA && (
        <div className="imp-nova-conta">
          <div className="tarefas-detalhe-campo">
            <label htmlFor={ids.nome} className="tarefas-detalhe-rot">
              Nome da conta nova
            </label>
            <input
              id={ids.nome}
              className="tarefas-detalhe-entrada"
              value={nova.nome}
              maxLength={80}
              autoComplete="off"
              onChange={(e) => mudarNova({ nome: e.target.value })}
            />
          </div>
          {tipos.length > 1 && (
            <ListaSuspensa
              rotulo="Tipo"
              valor={nova.tipo}
              opcoes={tipos}
              aoMudar={(valor) => mudarNova({ tipo: valor as TipoConta })}
            />
          )}
          {nova.tipo === "cartao" && (
            <div className="imp-dias">
              <div className="tarefas-detalhe-campo">
                <label htmlFor={ids.fechamento} className="tarefas-detalhe-rot">
                  Fecha no dia
                </label>
                <input
                  id={ids.fechamento}
                  className="tarefas-detalhe-entrada"
                  inputMode="numeric"
                  value={nova.diaFechamento}
                  maxLength={2}
                  onChange={(e) => mudarNova({ diaFechamento: e.target.value })}
                />
              </div>
              <div className="tarefas-detalhe-campo">
                <label htmlFor={ids.vencimento} className="tarefas-detalhe-rot">
                  Vence no dia
                </label>
                <input
                  id={ids.vencimento}
                  className="tarefas-detalhe-entrada"
                  inputMode="numeric"
                  value={nova.diaVencimento}
                  maxLength={2}
                  onChange={(e) => mudarNova({ diaVencimento: e.target.value })}
                />
              </div>
            </div>
          )}
          <span className="lanc-rot">A conta nasce quando você lançar.</span>
        </div>
      )}
    </div>
  );
}

// ---------- Banco ----------

/**
 * A conta que recebe o extrato: os extratos do OFX (o arquivo pode trazer mais de um) e a conta de
 * destino. Sem quadro próprio: o cartão do arquivo, a coluna da direita e o rodapé do `ExtratoColunas`.
 */
function EtapaBanco({
  leitura,
  contas,
  escolhas,
  aviso,
  repetir,
  aoEscolher,
  aoTrocarArquivo,
  aoCancelar,
  aoVoltar,
  aoSeguir,
}: {
  leitura: LeituraExtrato;
  contas: readonly Conta[];
  escolhas: Escolhas;
  aviso: string | null;
  /** O aviso é uma falha do canal: o "Tentar de novo" pede a revisão de novo. */
  repetir: boolean;
  aoEscolher: (mudanca: Partial<Escolhas>) => void;
  aoTrocarArquivo: () => void;
  aoCancelar: () => void;
  aoVoltar: () => void;
  aoSeguir: () => void;
}) {
  const ofx = leitura.leitor === "ofx" ? leitura : null;
  const extrato = ofx?.extratos[escolhas.extrato] ?? null;
  const tipo = extrato?.tipo ?? null;
  const conta = escolhas.conta ?? contaPadrao(leitura, escolhas.extrato, contas);
  const total = ofx ? (extrato?.transacoes ?? 0) : (leitura as LeituraCsvLida).deteccao.totalLinhas;
  const meta = ofx
    ? [
        formatoNoTexto(ofx.formato, ofx.versao),
        lancamentosNoTexto(ofx.extratos.reduce((s, e) => s + e.transacoes, 0)),
      ]
    : ["CSV", `${(leitura as LeituraCsvLida).deteccao.totalLinhas} linhas`, "banco reconhecido"];
  const seguir = (e: FormEvent) => {
    e.preventDefault();
    aoSeguir();
  };
  return (
    <form className="imp-etapa-corpo" onSubmit={seguir} noValidate>
      <div className="imp-grade">
        <div className="imp-principal">
          <CartaoDoArquivo
            nome={leitura.arquivoNome}
            meta={meta.join(" · ")}
            acao={
              <Botao tamanho="pequeno" onClick={aoTrocarArquivo}>
                Trocar arquivo
              </Botao>
            }
          />
          {ofx && (
            <fieldset className="imp-extratos">
              <legend className="lanc-rot">
                {ofx.extratos.length === 1 ? "O extrato do arquivo" : "Os extratos do arquivo: escolha um"}
              </legend>
              {ofx.extratos.map((e) => (
                <label
                  key={e.indice}
                  className="imp-extrato"
                  data-marcada={e.indice === escolhas.extrato || undefined}
                >
                  <input
                    type="radio"
                    name="imp-extrato"
                    checked={e.indice === escolhas.extrato}
                    onChange={() =>
                      aoEscolher({
                        extrato: e.indice,
                        conta: contaInicial(contas, e.tipo, e.contaId),
                        nova: contaNovaInicial(e.tipo),
                      })
                    }
                  />
                  <span className="imp-arquivo-texto">
                    <span className="imp-extrato-nome">{nomeDoExtrato(e)}</span>
                    <span className="lanc-rot">
                      {[
                        e.banco ? `banco ${e.banco}` : null,
                        periodoNoTexto(e.periodo),
                        lancamentosNoTexto(e.transacoes),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
        <div className="imp-lado">
          <ContaDeDestino
            contas={contas}
            tipo={tipo}
            conta={conta}
            nova={escolhas.nova}
            aoEscolher={aoEscolher}
          />
        </div>
      </div>
      {aviso && <Erro texto={aviso} aoTentar={repetir ? aoSeguir : null} />}
      <Rodape
        aoCancelar={aoCancelar}
        aoVoltar={aoVoltar}
        principal={
          <Botao type="submit" variante="primario">
            Revisar {lancamentosNoTexto(total)}
          </Botao>
        }
      />
    </form>
  );
}

// ---------- Colunas ----------

/** O CSV sem perfil (ExtratoColunas.dc.html): o que é cada coluna, as opções, o perfil e a conta. */
function EtapaColunas({
  leitura,
  contas,
  escolhas,
  aviso,
  repetir,
  aoEscolher,
  aoTrocarArquivo,
  aoCancelar,
  aoVoltar,
  aoSeguir,
}: {
  leitura: LeituraCsvLida;
  contas: readonly Conta[];
  escolhas: Escolhas;
  aviso: string | null;
  /** O aviso é uma falha do canal: o "Tentar de novo" pede a revisão de novo. */
  repetir: boolean;
  aoEscolher: (mudanca: Partial<Escolhas>) => void;
  aoTrocarArquivo: () => void;
  aoCancelar: () => void;
  aoVoltar: () => void;
  aoSeguir: () => void;
}) {
  const d = leitura.deteccao;
  const conta = escolhas.conta ?? contaPadrao(leitura, escolhas.extrato, contas);
  const tipo = tipoDoDestino(contas, conta, escolhas.nova);
  const tipos = escolhas.tipos ?? colunasSugeridas(d);
  const opcoes = escolhas.opcoes ?? opcoesSugeridas(d, tipo);
  const perfilId = useId();
  const comSinal = tipos.includes("valor");
  const mudarOpcoes = (parte: Partial<OpcoesColunas>) => aoEscolher({ opcoes: { ...opcoes, ...parte } });
  const mudarTipo = (i: number, t: TipoColuna) =>
    aoEscolher({ tipos: tipos.map((x, j) => (j === i ? t : x)) });
  const nomeDaColuna = (i: number) => d.cabecalho?.[i]?.trim() || `Coluna ${i + 1}`;
  const contaEscolhida = contas.find((c) => c.id === conta);
  const seguir = (e: FormEvent) => {
    e.preventDefault();
    aoSeguir();
  };
  return (
    <form className="imp-etapa-corpo" onSubmit={seguir} noValidate>
      <div className="imp-grade">
        <div className="imp-principal">
          <CartaoDoArquivo
            nome={leitura.arquivoNome}
            meta={`CSV · ${d.totalLinhas} linhas · banco sem perfil pronto`}
            acao={
              <Botao tamanho="pequeno" onClick={aoTrocarArquivo}>
                Trocar arquivo
              </Botao>
            }
          />
          <div className="imp-csv" role="group" aria-label="As colunas do arquivo">
            <div className="imp-csv-linha imp-csv-cabeca">
              {tipos.map((t, i) => (
                <div key={i} className="imp-csv-coluna">
                  <span className="imp-csv-titulo">{nomeDaColuna(i)}</span>
                  <span className="imp-csv-tipo" data-ignorada={t === "ignorar" || undefined}>
                    <select
                      aria-label={`O que é ${nomeDaColuna(i)}`}
                      value={t}
                      onChange={(e) => mudarTipo(i, e.target.value as TipoColuna)}
                    >
                      {(Object.keys(NOME_DO_TIPO_DE_COLUNA) as TipoColuna[]).map((v) => (
                        <option key={v} value={v}>
                          {NOME_DO_TIPO_DE_COLUNA[v]}
                        </option>
                      ))}
                    </select>
                    <Icone nome="abrirLista" tamanho={12} />
                  </span>
                </div>
              ))}
            </div>
            {d.amostra.map((linha, j) => (
              <div key={j} className="imp-csv-linha">
                {tipos.map((_, i) => (
                  <span key={i} className="imp-csv-celula">
                    <TextoSensivel>{linha[i] ?? ""}</TextoSensivel>
                  </span>
                ))}
              </div>
            ))}
          </div>
          <div className="imp-opcoes">
            <div className="tarefas-detalhe-campo">
              <span className="tarefas-detalhe-rot">Separador</span>
              <span className="lanc-detalhe-fixo">{NOME_DO_SEPARADOR[d.separador]}</span>
            </div>
            <ListaSuspensa
              rotulo="Data"
              valor={opcoes.formatoData}
              opcoes={FormatoDataCsv.options.map((f) => ({ valor: f, rotulo: f }))}
              aoMudar={(v) => mudarOpcoes({ formatoData: v as OpcoesColunas["formatoData"] })}
            />
            <ListaSuspensa
              rotulo="Centavos"
              valor={opcoes.formatoDecimal}
              opcoes={(Object.keys(NOME_DO_DECIMAL) as DecimalCsv[]).map((v) => ({
                valor: v,
                rotulo: NOME_DO_DECIMAL[v],
              }))}
              aoMudar={(v) => mudarOpcoes({ formatoDecimal: v as DecimalCsv })}
            />
            <ListaSuspensa
              rotulo="Valor negativo é"
              valor={opcoes.negativo}
              desativada={!comSinal}
              opcoes={[
                { valor: "saida", rotulo: "Saída" },
                { valor: "entrada", rotulo: "Entrada" },
              ]}
              aoMudar={(v) => mudarOpcoes({ negativo: v === "entrada" ? "entrada" : "saida" })}
            />
          </div>
        </div>
        <div className="imp-lado">
          <section className="imp-cartao" aria-label="O que a Tula detectou">
            <FalaAgente agente="tula" estado="trabalhando" tamanho="lista">
              {d.frase}
            </FalaAgente>
          </section>
          <div className="tarefas-detalhe-campo">
            <label htmlFor={perfilId} className="tarefas-detalhe-rot">
              Salvar como perfil
            </label>
            <input
              id={perfilId}
              className="tarefas-detalhe-entrada"
              value={escolhas.perfil}
              placeholder={contaEscolhida?.banco ?? "Nome do banco"}
              maxLength={60}
              autoComplete="off"
              onChange={(e) => aoEscolher({ perfil: e.target.value })}
            />
            <span className="lanc-rot">Na próxima vez, este banco é reconhecido sozinho.</span>
          </div>
          <ContaDeDestino
            contas={contas}
            tipo={null}
            conta={conta}
            nova={escolhas.nova}
            aoEscolher={aoEscolher}
          />
        </div>
      </div>
      {aviso && <Erro texto={aviso} aoTentar={repetir ? aoSeguir : null} />}
      <Rodape
        aoCancelar={aoCancelar}
        aoVoltar={aoVoltar}
        principal={
          <Botao type="submit" variante="primario">
            Revisar {lancamentosNoTexto(d.totalLinhas)}
          </Botao>
        }
      />
    </form>
  );
}

// ---------- Revisar ----------

/** O lançamento da conta com que cada linha casou (possível repetido, conciliado). */
function useCasados(ids: readonly string[]) {
  const [casados, setCasados] = useState<Readonly<Record<string, Lancamento>>>({});
  const chave = ids.join(",");
  useEffect(() => {
    if (chave === "") return;
    let vivo = true;
    Promise.all(
      chave.split(",").map((id) =>
        servico
          .pedir("financas.obterLancamento", { id })
          .then((d) => d.lancamento)
          .catch(() => null),
      ),
    ).then((lista) => {
      if (!vivo) return;
      const porId: Record<string, Lancamento> = {};
      for (const l of lista) if (l) porId[l.id] = l;
      setCasados(porId);
    });
    return () => {
      vivo = false;
    };
  }, [chave]);
  return casados;
}

interface PropsRevisar {
  leitura: LeituraExtrato;
  previa: PreviaImportacao;
  /** A moeda da conta de destino: os valores nunca viram real calados. */
  moeda: string;
  contas: readonly Conta[];
  categorias: readonly Categoria[];
  fuso: string | null;
  agora: Date;
  ir: Ir;
  aoCancelar: () => void;
  aoVoltar: () => void;
  aoEscolherOutro: () => void;
  /** No CSV, voltar às colunas quando nenhuma linha deu para ler; `null` no OFX. */
  aoConferirColunas: (() => void) | null;
  /** Enquanto lança: nada de cancelar, voltar ou trocar o arquivo no meio. */
  aoLancando: (lancando: boolean) => void;
  aoLancado: (importacao: Importacao, jaEstavam: number, regras: number) => void;
}

/**
 * Revisar antes de lançar (ExtratoRevisar.dc.html): o topo com o que o arquivo trouxe, a lista do
 * que entra com a categoria de cada um, os possíveis repetidos desmarcados, os totais do que está
 * marcado, a Tula com as regras propostas e o "Lançar". Sem modelo, a Tula dorme e o resto segue.
 */
function EtapaRevisar({
  leitura,
  previa,
  moeda,
  contas,
  categorias,
  fuso,
  agora,
  ir,
  aoCancelar,
  aoVoltar,
  aoEscolherOutro,
  aoConferirColunas,
  aoLancando,
  aoLancado,
}: PropsRevisar) {
  const [revisao, setRevisao] = useState<Revisao>(REVISAO_VAZIA);
  const [aberto, setAberto] = useState<number | null>(null);
  const [mostrar, setMostrar] = useState(POR_VEZ);
  const [lancando, setLancando] = useState(false);
  const [erro, setErro] = useState<{ texto: string; repetir: boolean } | null>(null);
  const quemAbriu = useRef<HTMLElement | null>(null);

  const conta = contas.find((c) => c.id === previa.contaId);
  const nomeDaConta = conta?.nome ?? null;
  const totais = totaisDaRevisao(previa, revisao);
  const naLista = previa.linhas.filter((l) => l.situacao === "nova" || l.situacao === "conciliada");
  const possiveis = previa.linhas.filter((l) => l.situacao === "possivel_repetida");
  const casados = useCasados(
    previa.linhas
      .filter((l) => l.situacao !== "nova" && l.situacao !== "repetida")
      .flatMap((l) => l.casouCom ?? []),
  );
  const semModelo = tulaSemModelo(previa.sugestao) && totais.semCategoria > 0;
  const conciliadas = previa.linhas.filter((l) => l.situacao === "conciliada").length;

  const mudar = (parte: (r: Revisao) => Partial<Revisao>) => {
    setErro(null);
    setRevisao((r) => ({ ...r, ...parte(r) }));
  };
  const marcar = (indice: number, valor: boolean) =>
    mudar((r) => ({ incluir: { ...r.incluir, [indice]: valor } }));
  const categorizar = (indice: number, valor: string | null) =>
    mudar((r) => ({ categorias: { ...r.categorias, [indice]: valor } }));

  const abrir = (indice: number) => {
    if (aberto === null && document.activeElement instanceof HTMLElement)
      quemAbriu.current = document.activeElement;
    setAberto(indice);
  };
  const fechar = () => {
    setAberto(null);
    const alvo = quemAbriu.current;
    quemAbriu.current = null;
    if (alvo?.isConnected) alvo.focus();
  };

  const lancar = () => {
    setErro(null);
    setLancando(true);
    aoLancando(true);
    servico
      .pedir("importacao.confirmar", pedidoDeConfirmar(previa, revisao))
      .then((r) => aoLancado(r.importacao, r.jaEstavam, r.regras.length))
      .catch((e: unknown) => setErro({ texto: mensagem(e), repetir: falhaDoCanal(e) }))
      .finally(() => {
        setLancando(false);
        aoLancando(false);
      });
  };

  const extrato = leitura.leitor === "ofx" ? leitura : null;
  const periodo = periodoNoTexto(previa.periodo);
  const umMes =
    previa.periodo.inicio !== null &&
    previa.periodo.fim !== null &&
    previa.periodo.inicio.slice(0, 7) === previa.periodo.fim.slice(0, 7);
  const vazio = revisaoVazia(previa);
  const recusadas = recusadasNaTela(previa.recusadas);
  const aberta = aberto === null ? null : (previa.linhas.find((l) => l.indice === aberto) ?? null);

  return (
    <>
      <div className="imp-etapa-corpo" data-com-detalhe={aberta ? true : undefined}>
        <div className="imp-chips">
          <code className="lanc-codigo imp-chip">
            {nomeDaConta !== null ? <TextoSensivel>{nomeDaConta}</TextoSensivel> : "Conta nova"} ·{" "}
            {formatoNoTexto(previa.formato, extrato?.versao ?? null)}
          </code>
          {periodo && <code className="lanc-codigo imp-chip">{periodo}</code>}
          <code className="lanc-codigo imp-chip">{lancamentosNoTexto(previa.linhas.length)}</code>
          {previa.repetidas > 0 && (
            <span className="imp-selo">
              {previa.repetidas === 1
                ? "1 já existia e fica de fora"
                : `${previa.repetidas} já existiam e ficam de fora`}
            </span>
          )}
          {conciliadas > 0 && (
            <span className="imp-selo">
              {conciliadas === 1 ? "1 você já tinha lançado" : `${conciliadas} você já tinha lançado`}
            </span>
          )}
          {possiveis.length > 0 && (
            <span className="imp-selo" data-tom="aviso">
              {possiveis.length === 1
                ? "1 possível repetido, desmarcado"
                : `${possiveis.length} possíveis repetidos, desmarcados`}
            </span>
          )}
          {previa.recusadas.length > 0 && (
            <span className="imp-selo" data-tom="aviso">
              {previa.recusadas.length === 1
                ? "1 linha do arquivo não deu para ler"
                : `${previa.recusadas.length} linhas do arquivo não deram para ler`}
            </span>
          )}
        </div>
        <div className="imp-grade">
          <div className="imp-principal">
            {vazio ? (
              <RevisaoSemNada
                vazio={vazio}
                nomeDaConta={nomeDaConta}
                csv={leitura.leitor === "csv"}
                aoConferirColunas={aoConferirColunas}
              />
            ) : (
              <ListaDaRevisao
                linhas={naLista.slice(0, mostrar)}
                restantes={Math.max(0, naLista.length - mostrar)}
                revisao={revisao}
                previa={previa}
                moeda={moeda}
                categorias={categorias}
                aoCategorizar={categorizar}
                aoMostrarMais={() => setMostrar((m) => m + POR_VEZ)}
              />
            )}
            {recusadas.primeiras.length > 0 && (
              <section className="imp-recusadas" aria-label="Linhas que não deram para ler">
                <span className="lanc-rot">Não deram para ler e ficam de fora:</span>
                <ul className="imp-recusadas-lista">
                  {recusadas.primeiras.map((r) => (
                    <li key={r.linha} className="lanc-rot">
                      Linha {r.linha}: <TextoSensivel>{r.motivo}</TextoSensivel>
                    </li>
                  ))}
                </ul>
                {recusadas.mais > 0 && (
                  <span className="lanc-rot">
                    {recusadas.mais === 1 ? "e mais 1 linha" : `e mais ${recusadas.mais} linhas`}
                  </span>
                )}
              </section>
            )}
            {possiveis.length > 0 && (
              <section className="imp-repetidos" aria-label="Possíveis repetidos">
                <div className="imp-repetidos-alto">
                  <span className="imp-repetidos-titulo">
                    {possiveis.length === 1
                      ? "1 possível repetido"
                      : `${possiveis.length} possíveis repetidos`}
                  </span>
                  <span className="lanc-rot">desmarcados: ficam de fora se você não marcar</span>
                </div>
                <ul className="imp-repetidos-lista">
                  {possiveis.map((l) => {
                    const ja = l.casouCom ? casados[l.casouCom] : undefined;
                    return (
                      <li
                        key={l.indice}
                        className="imp-repetido"
                        data-aberta={aberto === l.indice || undefined}
                      >
                        <Caixa
                          marcado={incluida(l, revisao)}
                          aoMudar={(v) => marcar(l.indice, v)}
                          aria-label={`Lançar também, ${semanaEDia(l.data)}`}
                        />
                        <button type="button" className="imp-repetido-abrir" onClick={() => abrir(l.indice)}>
                          <span className="imp-dia">{diaEMes(l.data)}</span>
                          <span className="imp-arquivo-texto">
                            <TextoSensivel className="imp-original">{l.descricaoOriginal}</TextoSensivel>
                            <span className="lanc-rot imp-nota">
                              {ja ? (
                                <>
                                  parecido com <TextoSensivel>{ja.descricao}</TextoSensivel>,{" "}
                                  {semanaEDia(ja.data)}, {origemDaLinha(ja, fuso, agora).texto}
                                </>
                              ) : (
                                "parecido com um lançamento da conta"
                              )}
                            </span>
                          </span>
                          <Valor className="imp-valor" centavos={l.valorCentavos} moeda={moeda} sinal />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>
          <div className="imp-lado">
            <section className="imp-cartao imp-totais" aria-label="Totais do que está marcado">
              <span className="imp-total">
                <span>Entradas</span>
                <Valor centavos={totais.entradasCentavos} moeda={moeda} />
              </span>
              <span className="imp-total">
                <span>Saídas</span>
                <Valor centavos={totais.saidasCentavos} moeda={moeda} />
              </span>
              <span className="imp-total imp-total-sobra">
                <span>{umMes ? "Sobra do mês" : "Sobra do período"}</span>
                <Valor centavos={totais.sobraCentavos} moeda={moeda} />
              </span>
              <span className="lanc-rot">Só com o que está marcado.</span>
            </section>
            {!vazio && (
              <FalaDaTula
                previa={previa}
                semModelo={semModelo}
                semCategoria={totais.semCategoria}
                entram={totais.entram}
                conciliadas={conciliadas}
                revisao={revisao}
                categorias={categorias}
                aoMarcarRegra={(i, v) => mudar((r) => ({ regras: { ...r.regras, [i]: v } }))}
                aoVerModelos={() => ir({ area: "configuracoes", secao: "modelos" })}
              />
            )}
          </div>
        </div>
        {erro && <Erro texto={erro.texto} aoTentar={erro.repetir ? lancar : null} />}
        <Rodape
          aoCancelar={aoCancelar}
          aoVoltar={aoVoltar}
          ocupado={lancando}
          principal={
            vazio ? (
              <Botao variante="primario" onClick={aoEscolherOutro}>
                Escolher outro arquivo
              </Botao>
            ) : totais.entram === 0 && conciliadas > 0 ? (
              <Botao variante="primario" disabled={lancando} onClick={lancar}>
                Conferir {conciliadas} com o extrato
              </Botao>
            ) : (
              <Botao variante="primario" disabled={lancando || totais.entram === 0} onClick={lancar}>
                Lançar {lancamentosNoTexto(totais.entram)}
              </Botao>
            )
          }
        />
      </div>
      {aberta && (
        <PossivelRepetido
          linha={aberta}
          existente={aberta.casouCom ? (casados[aberta.casouCom] ?? null) : null}
          conta={nomeDaConta}
          moeda={moeda}
          lancar={incluida(aberta, revisao)}
          fuso={fuso}
          agora={agora}
          aoMudar={(v) => marcar(aberta.indice, v)}
          aoFechar={fechar}
        />
      )}
    </>
  );
}

/**
 * A revisão sem nada a decidir, pelo motivo: tudo já estava na conta; nenhuma linha deu para ler
 * (no CSV, quase sempre a coluna errada: volta às colunas); ou o arquivo não traz lançamento.
 */
function RevisaoSemNada({
  vazio,
  nomeDaConta,
  csv,
  aoConferirColunas,
}: {
  vazio: RevisaoVazia;
  nomeDaConta: string | null;
  csv: boolean;
  aoConferirColunas: (() => void) | null;
}) {
  if (vazio === "ja_estavam") {
    return (
      <section className="imp-cartao" aria-label="Nada novo">
        <FalaAgente agente="tula" estado="ocioso" tamanho="lista">
          Nada novo: tudo deste extrato já estava aqui.
        </FalaAgente>
        <p className="lanc-rot">
          {nomeDaConta !== null && (
            <>
              Os lançamentos deste arquivo já estão na conta <TextoSensivel>{nomeDaConta}</TextoSensivel>
              .{" "}
            </>
          )}
          Nada foi alterado.
        </p>
      </section>
    );
  }
  if (vazio === "nao_lidas") {
    return (
      <section className="imp-cartao" aria-label="Nenhuma linha lida">
        <FalaAgente agente="tula" estado="esperando" tamanho="lista">
          Não consegui ler nenhuma linha deste arquivo. Nada foi alterado.
        </FalaAgente>
        <p className="lanc-rot">
          {csv
            ? "Confira as colunas: a data, a descrição e o valor precisam ser os do arquivo, e o formato da data também."
            : "No app ou no site do banco, exporte o extrato de novo em OFX. Se não tiver, CSV também serve."}
        </p>
        {aoConferirColunas && (
          <div className="imp-botoes">
            <Botao onClick={aoConferirColunas}>Conferir as colunas</Botao>
          </div>
        )}
      </section>
    );
  }
  return (
    <section className="imp-cartao" aria-label="Nada para lançar">
      <FalaAgente agente="tula" estado="ocioso" tamanho="lista">
        Este arquivo não traz lançamentos. Nada foi alterado.
      </FalaAgente>
    </section>
  );
}

/** As linhas que entram: data, descrição com a nota, a categoria para trocar e o valor. */
function ListaDaRevisao({
  linhas,
  restantes,
  revisao,
  previa,
  moeda,
  categorias,
  aoCategorizar,
  aoMostrarMais,
}: {
  linhas: readonly LinhaPrevia[];
  restantes: number;
  revisao: Revisao;
  previa: PreviaImportacao;
  moeda: string;
  categorias: readonly Categoria[];
  aoCategorizar: (indice: number, categoria: string | null) => void;
  aoMostrarMais: () => void;
}) {
  const mascarado = usePrivacidade();
  return (
    <div className="imp-lista">
      <div className="imp-colunas" aria-hidden="true">
        <span>Data</span>
        <span>Descrição</span>
        <span>Categoria</span>
        <span className="imp-colunas-valor">Valor</span>
      </div>
      <ul className="imp-linhas" aria-label="O que entra">
        {linhas.map((l) => {
          const categoria = categoriaDaLinha(l, revisao);
          const nota = notaDaLinha(l, categoria, previa.sugestao);
          const extras = categorias
            .filter((c) => ehCategoriaDeTransferencia(c.id) && !c.arquivada)
            .map((c) => c.id);
          const opcoes = opcoesDeCategoria(
            categorias,
            l.valorCentavos < 0 ? "gasto" : "receita",
            categoria,
            extras,
          );
          const conciliada = l.situacao === "conciliada";
          return (
            <li
              key={l.indice}
              className="imp-linha"
              data-falta={categoria === null || undefined}
              data-tula={nota.tom === "tula" || undefined}
            >
              <span className="imp-dia">{diaEMes(l.data)}</span>
              <span className="imp-arquivo-texto">
                <TextoSensivel className="imp-descricao">{l.descricao}</TextoSensivel>
                <span className="lanc-rot imp-nota" data-tom={nota.tom}>
                  {nota.tom === "original" ? <TextoSensivel>{nota.texto}</TextoSensivel> : nota.texto}
                </span>
              </span>
              {conciliada ? (
                <span className="imp-categoria-fixa">
                  {nomeDaCategoria(categorias, categoria) ?? "sem categoria"}
                </span>
              ) : (
                <span className="imp-categoria" data-falta={categoria === null || undefined}>
                  <select
                    aria-label={
                      mascarado
                        ? `Categoria do lançamento de ${diaEMes(l.data)}`
                        : `Categoria de ${l.descricao}`
                    }
                    value={categoria ?? ""}
                    onChange={(e) => aoCategorizar(l.indice, e.target.value === "" ? null : e.target.value)}
                  >
                    <option value="">Escolher</option>
                    {opcoes.map((o) => (
                      <option key={o.valor} value={o.valor}>
                        {o.rotulo}
                      </option>
                    ))}
                  </select>
                  <Icone nome="abrirLista" tamanho={12} />
                </span>
              )}
              <Valor
                className="imp-valor"
                centavos={l.valorCentavos}
                moeda={moeda}
                sinal
                transferencia={categoria === CATEGORIA_TRANSFERENCIA}
              />
            </li>
          );
        })}
      </ul>
      {restantes > 0 && (
        <div className="imp-mais">
          <Botao tamanho="pequeno" variante="fantasma" onClick={aoMostrarMais}>
            Mostrar mais {Math.min(restantes, POR_VEZ)} de {restantes}
          </Botao>
        </div>
      )}
    </div>
  );
}

/** A Tula: a frase da prévia e as regras que ela propõe (marcadas); sem modelo, dormindo. */
function FalaDaTula({
  previa,
  semModelo,
  semCategoria,
  entram,
  conciliadas,
  revisao,
  categorias,
  aoMarcarRegra,
  aoVerModelos,
}: {
  previa: PreviaImportacao;
  semModelo: boolean;
  semCategoria: number;
  entram: number;
  conciliadas: number;
  revisao: Revisao;
  categorias: readonly Categoria[];
  aoMarcarRegra: (indice: number, marcada: boolean) => void;
  aoVerModelos: () => void;
}) {
  if (semModelo) {
    const motivo =
      previa.sugestao === "pausada"
        ? "Estou pausada agora"
        : previa.sugestao === "prazo"
          ? "Não deu tempo de sugerir agora"
          : "Estou sem modelo agora";
    const quantas =
      semCategoria === 1
        ? "a 1 que nenhuma regra reconheceu entra"
        : `as ${semCategoria} que nenhuma regra reconheceu entram`;
    return (
      <section className="imp-cartao" aria-label="A Tula sem modelo" data-tula="sem-modelo">
        <FalaAgente agente="tula" estado="dormindo" tamanho="lista">
          {motivo}: {quantas} sem categoria. O resto entra igual.
        </FalaAgente>
        <span className="imp-selo">sem modelo</span>
        <p className="lanc-rot">
          As regras e os lançamentos iguais de antes continuam valendo: {entram - semCategoria} de {entram} já
          têm categoria.
        </p>
        <div className="imp-botoes">
          <Botao tamanho="pequeno" onClick={aoVerModelos}>
            Ver modelos
          </Botao>
        </div>
      </section>
    );
  }
  return (
    <section className="imp-cartao" aria-label="A Tula">
      <FalaAgente agente="tula" estado="ocioso" tamanho="lista">
        {entram === 0 && conciliadas > 0
          ? `Nada novo para lançar. ${
              conciliadas === 1
                ? "O que você já tinha lançado fica conferido com o extrato"
                : `Os ${conciliadas} que você já tinha lançado ficam conferidos com o extrato`
            }, sem repetir.`
          : (previa.frase ?? `${lancamentosNoTexto(entram)} para entrar.`)}
      </FalaAgente>
      {previa.propostasRegra.map((p, i) => (
        <Caixa
          key={`${p.padrao}-${p.categoriaId}`}
          className="imp-regra"
          marcado={revisao.regras[i] !== false}
          aoMudar={(v) => aoMarcarRegra(i, v)}
        >
          Daqui em diante, <TextoSensivel>{`"${p.padrao}"`}</TextoSensivel> é sempre{" "}
          {nomeDaCategoria(categorias, p.categoriaId) ?? "a categoria sugerida"}.
        </Caixa>
      ))}
    </section>
  );
}

/** Os dois lado a lado: o do extrato e o que já está na conta; deixar de fora ou lançar também. */
function PossivelRepetido({
  linha,
  existente,
  conta,
  moeda,
  lancar,
  fuso,
  agora,
  aoMudar,
  aoFechar,
}: {
  linha: LinhaPrevia;
  existente: Lancamento | null;
  conta: string | null;
  moeda: string;
  lancar: boolean;
  fuso: string | null;
  agora: Date;
  aoMudar: (lancar: boolean) => void;
  aoFechar: () => void;
}) {
  const foco = useFocoNaColuna();
  const nome = useId();
  const mesmoValor = existente === null || existente.valorCentavos === linha.valorCentavos;
  const dias = existente ? Math.abs(Date.parse(existente.data) - Date.parse(linha.data)) / 86_400_000 : null;
  const explicacao = !mesmoValor
    ? "O banco mandou o mesmo identificador com outro valor. Pode ser uma correção do banco ou dois lançamentos."
    : dias === 1
      ? "Mesmo valor, na mesma conta, com 1 dia de diferença. Pode ser o mesmo gasto ou dois iguais."
      : "Mesmo valor, na mesma conta, em dias próximos. Pode ser o mesmo gasto ou dois iguais.";
  const saida = linha.valorCentavos < 0;
  const lado = (titulo: string, descricao: string, dia: string, centavos: number, origem?: string) => (
    <section className="imp-lado-a-lado" aria-label={titulo}>
      <span className="lanc-rot">{titulo}</span>
      <TextoSensivel className="imp-original">{descricao}</TextoSensivel>
      <span className="lanc-rot">
        {semanaEDia(dia)}
        {conta !== null && (
          <>
            {" · "}
            <TextoSensivel>{conta}</TextoSensivel>
          </>
        )}
      </span>
      <Valor className="imp-lado-valor" centavos={centavos} moeda={moeda} sinal />
      {origem && <span className="lanc-rot">{origem}</span>}
    </section>
  );
  return (
    <PainelDetalhe rotulo="Possível repetido" alto="Revisar · possível repetido" aoFechar={aoFechar}>
      <p className="lanc-rot">{explicacao}</p>
      <div className="imp-dois">
        {lado("Do extrato", linha.descricaoOriginal, linha.data, linha.valorCentavos)}
        {existente ? (
          lado(
            "Já na conta",
            existente.descricao,
            existente.data,
            existente.valorCentavos,
            origemDaLinha(existente, fuso, agora).texto,
          )
        ) : (
          <section className="imp-lado-a-lado" aria-label="Já na conta">
            <span className="lanc-rot">Já na conta</span>
          </section>
        )}
      </div>
      <div className="imp-decide" role="radiogroup" aria-label="O que fazer com o do extrato" ref={foco}>
        <label className="imp-decide-opcao" data-marcada={!lancar || undefined}>
          <input type="radio" name={nome} checked={!lancar} onChange={() => aoMudar(false)} />
          <span className="imp-arquivo-texto">
            <span>Deixar de fora</span>
            <span className="lanc-rot">{saida ? "é o mesmo gasto" : "é a mesma entrada"}</span>
          </span>
        </label>
        <label className="imp-decide-opcao" data-marcada={lancar || undefined}>
          <input type="radio" name={nome} checked={lancar} onChange={() => aoMudar(true)} />
          <span className="imp-arquivo-texto">
            <span>Lançar também</span>
            <span className="lanc-rot">
              {saida ? "são dois gastos de " : "são duas entradas de "}
              <Valor centavos={Math.abs(linha.valorCentavos)} moeda={moeda} />
            </span>
          </span>
        </label>
      </div>
      <p className="lanc-rot">
        Na dúvida, fica de fora: nada some, e o que já está na conta continua como está.
      </p>
    </PainelDetalhe>
  );
}

// ---------- Depois de lançar ----------

/**
 * A importação lançada (ou a anterior, do arquivo já importado): quantos entraram, quantos já
 * existiam, as regras aprendidas, e o "Desfazer a importação", que tira só o que ela trouxe.
 */
function Concluida({
  importacao,
  jaEstavam,
  regras,
  anterior,
  contas,
  fuso,
  ir,
  aoImportarOutro,
}: {
  importacao: Importacao;
  jaEstavam: number;
  regras: number;
  anterior: boolean;
  contas: readonly Conta[];
  fuso: string | null;
  ir: Ir;
  aoImportarOutro: () => void;
}) {
  const [estado, setEstado] = useState<Importacao>(importacao);
  const [desfazendo, setDesfazendo] = useState(false);
  const [erro, setErro] = useState<{ texto: string; repetir: boolean } | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    botao.current?.focus();
  }, []);
  const conta = contas.find((c) => c.id === estado.contaId)?.nome ?? null;
  const n = estado.lancamentosNovos;
  const fala = falaDaConcluida(estado, jaEstavam, anterior);
  const desfeita = estado.estado === "desfeita";
  const dia = relogioNoFuso(new Date(estado.criadoEm), fuso).dia;

  const desfazer = () => {
    setDesfazendo(true);
    setErro(null);
    servico
      .pedir("importacao.desfazer", { id: estado.id })
      .then((i) => {
        setEstado(i);
        status.current?.focus();
      })
      .catch((e: unknown) => setErro({ texto: mensagem(e), repetir: falhaDoCanal(e) }))
      .finally(() => setDesfazendo(false));
  };

  const naConta = conta !== null && (
    <>
      {" "}
      na conta <TextoSensivel>{conta}</TextoSensivel>
    </>
  );
  return (
    <section className="imp-concluida" aria-label={desfeita ? "Importação desfeita" : "Importação concluída"}>
      <CartaoDoArquivo
        nome={estado.arquivoNome}
        meta={[
          formatoNoTexto(estado.formato),
          periodoNoTexto({ inicio: estado.periodoInicio, fim: estado.periodoFim }),
          `importado em ${diaDaSemanaEMes(dia)}`,
        ]
          .filter(Boolean)
          .join(" · ")}
      />
      <div className="imp-cartao" role="status" tabIndex={-1} ref={status}>
        {desfeita ? (
          <FalaAgente agente="tula" estado="ocioso" tamanho="lista">
            {n === 0 ? (
              <>
                Importação desfeita: os que você já tinha lançado voltaram como estavam
                {naConta}.
              </>
            ) : (
              <>
                Importação desfeita: {n === 1 ? "o lançamento saiu" : `os ${n} saíram`}
                {naConta}.
              </>
            )}{" "}
            O extrato pode entrar de novo.
          </FalaAgente>
        ) : (
          <FalaAgente agente="tula" estado="ocioso" tamanho="lista">
            {fala.inicio}
            {naConta}.{fala.fim}
          </FalaAgente>
        )}
        {!desfeita && fala.nota && <p className="lanc-rot">{fala.nota}</p>}
        {!desfeita && regras > 0 && (
          <p className="lanc-rot">
            {regras === 1
              ? "1 regra nova vale daqui em diante."
              : `${regras} regras novas valem daqui em diante.`}
          </p>
        )}
        {erro && <Erro texto={erro.texto} aoTentar={erro.repetir ? desfazer : null} />}
        <div className="imp-botoes">
          {!desfeita && (
            <Botao
              ref={botao}
              variante="primario"
              onClick={() => ir({ area: "financas", secao: "lancamentos" })}
            >
              Ver nos Lançamentos
            </Botao>
          )}
          {!desfeita && estado.estado === "concluida" && (
            <Botao onClick={desfazer} disabled={desfazendo}>
              Desfazer a importação
            </Botao>
          )}
          <Botao variante={desfeita ? "primario" : "secundario"} onClick={aoImportarOutro}>
            Importar outro extrato
          </Botao>
        </div>
      </div>
      {!desfeita && (
        <p className="lanc-rot">
          Desfazer tira só o que esta importação trouxe; o que você lançou à mão volta como estava.
        </p>
      )}
    </section>
  );
}
