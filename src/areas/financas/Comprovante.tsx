import {
  MeioPagamento,
  MOEDA_PADRAO,
  TAMANHO_MAXIMO_ARQUIVO,
  type CampoComprovante,
  type CamposComprovante,
  type Categoria,
  type Conta,
  type Lancamento,
  type PreviaOrcamento,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { FalaAgente } from "../../componentes/FalaAgente.tsx";
import { Icone } from "../../componentes/Icone.tsx";
import { Personagem } from "../../componentes/personagem/Personagem.tsx";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { DESFAZER_MS } from "../../janelas/painel/Dia.tsx";
import { escolherArquivoDoUsuario, finalidadeDoCaminho } from "../../nativo/arquivos.ts";
import { useServico } from "../../nativo/eventos.ts";
import { useSoltarArquivo } from "../../nativo/soltar.ts";
import { servico, useCanal } from "../../servico/conexao.ts";
import { LeituraPendente } from "../FaixaNuno.tsx";
import { Pagina } from "../Pagina.tsx";
import { ListaSuspensa, PainelDetalhe, useGravacao } from "../tarefas/PecasDetalhe.tsx";
import { useAgora } from "../tempo.ts";
import { tamanhoLegivel } from "./AlvoDeArquivo.tsx";
import {
  camposNoTexto,
  centavosDoFormulario,
  contaDoMeio,
  diaComSemana,
  formularioDoLido,
  linhasLidas,
  NOME_DO_MEIO,
  nomeDoArquivo,
  NUMERO_DO_CAMPO,
  pedidoDoFormulario,
  trechoDoCampo,
  type CampoDaTela,
  type ComprovanteLidoOk,
  type Formulario,
} from "./comprovante.ts";
import {
  diaEMes,
  mesDoDia,
  nomeDaCategoria,
  nomeDoMes,
  opcoesDeCategoria,
  opcoesDeConta,
  origemDaLinha,
  useFuso,
} from "./lancamentos.ts";
import { ESPERA_PREVIA_MS } from "./NovoLancamento.tsx";
import "./Lancamentos.css";
import "./Comprovante.css";

/** O que a tela mostra: o convite, a leitura, os dois jeitos de não ler e a prévia. */
type Tela =
  | { fase: "parado"; erro: string | null }
  | { fase: "lendo"; nome: string; bytes: number | null }
  | { fase: "sem_idioma" | "ilegivel"; caminho: string; nome: string }
  /** `lido` nulo: lançar à mão, depois de a imagem não dar texto. */
  | { fase: "previa"; nome: string; lido: ComprovanteLidoOk | null; leitura: number };

const SO_IMAGEM =
  "Aqui entra a imagem do comprovante, em PNG, JPEG, BMP, GIF ou TIFF. O extrato vai em Importar extrato.";

const PASSOS_IDIOMA = [
  "Nas Configurações do Windows, abra Hora e idioma › Idioma e região.",
  "Em Português (Brasil), entre em Opções de idioma.",
  "Em Recursos de idioma, baixe Reconhecimento óptico de caracteres e volte aqui.",
] as const;

const CAMPOS_VAZIOS: CamposComprovante = {
  valorCentavos: null,
  data: null,
  hora: null,
  nome: null,
  meio: null,
};

function mensagem(erro: unknown): string {
  return erro instanceof Error ? erro.message : String(erro);
}

/**
 * As contas (também as arquivadas: o "já lançado" pode estar numa) e as categorias; recarrega
 * quando mudam. Se o serviço recusou, `tentarDeNovo` pede outra vez.
 */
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
 * Finanças · Comprovante (Comprovante.dc.html): soltar o print na janela ou escolher pelo diálogo,
 * ler no próprio PC (ADR-0043), conferir os campos ao lado, cada um ligado pelo número ao trecho
 * lido, e lançar com "Desfazer". Sem o português no Windows, a tela ensina a instalar; sem texto
 * legível, oferece outra imagem ou lançar à mão; o que parece já lançado pergunta antes. O caminho
 * só vai ao `arquivos.autorizar` (ADR-0044) e não fica na tela.
 */
export function Comprovante() {
  const canal = useCanal(useServico({ silencioso: true }));
  const { dados, tentarDeNovo } = useContasECategorias(canal);
  const fuso = useFuso(canal);
  const agora = useAgora();
  const [tela, setTela] = useState<Tela>({ fase: "parado", erro: null });
  // O arquivo que não é imagem não troca a fase: a prévia (ou o lançado) continua, com o aviso.
  const [recusa, setRecusa] = useState<string | null>(null);
  // Cada imagem é um pedido novo: a resposta de uma anterior (ou cancelada) não troca a tela.
  const pedido = useRef(0);
  useEffect(
    () => () => {
      pedido.current++;
    },
    [],
  );
  const devolverFoco = useRef(false);

  const ler = useCallback(async (caminho: string) => {
    if (finalidadeDoCaminho(caminho) !== "comprovante") {
      setRecusa(SO_IMAGEM);
      return;
    }
    setRecusa(null);
    const meu = ++pedido.current;
    const nome = nomeDoArquivo(caminho);
    setTela({ fase: "lendo", nome, bytes: null });
    try {
      const autorizacao = await servico.pedir("arquivos.autorizar", { caminho, finalidade: "comprovante" });
      if (meu !== pedido.current) return;
      setTela({ fase: "lendo", nome: autorizacao.nome, bytes: autorizacao.bytes });
      const lido = await servico.pedir("financas.lerComprovante", { autorizacaoId: autorizacao.id });
      if (meu !== pedido.current) return;
      setTela(
        lido.estado === "lido"
          ? { fase: "previa", nome: lido.arquivoNome, lido, leitura: meu }
          : { fase: lido.estado, caminho, nome: autorizacao.nome },
      );
    } catch (erro) {
      if (meu === pedido.current) setTela({ fase: "parado", erro: mensagem(erro) });
    }
  }, []);

  const escolher = useCallback(async () => {
    try {
      const caminho = await escolherArquivoDoUsuario("comprovante");
      if (caminho) await ler(caminho);
    } catch (erro) {
      setTela({ fase: "parado", erro: mensagem(erro) });
    }
  }, [ler]);

  const sobre = useSoltarArquivo((caminho) => void ler(caminho));

  /** Descartar, cancelar ou fechar: nada fica guardado, e o foco volta ao "Escolher imagem". */
  const parar = useCallback(() => {
    pedido.current++;
    devolverFoco.current = true;
    setRecusa(null);
    setTela({ fase: "parado", erro: null });
  }, []);
  useEffect(() => {
    if (tela.fase !== "parado" || !devolverFoco.current) return;
    devolverFoco.current = false;
    document.querySelector<HTMLElement>(".comp-escolher")?.focus();
  }, [tela.fase]);

  /** Sem texto que dê para ler: o formulário vazio, com a mesma conferência antes de lançar. */
  const aMao = (nome: string) => setTela({ fase: "previa", nome, lido: null, leitura: ++pedido.current });

  const lido = tela.fase === "previa" ? tela.lido : null;
  const comDetalhe = tela.fase === "sem_idioma" || tela.fase === "ilegivel" || tela.fase === "previa";

  let corpo: ReactNode;
  if (tela.fase === "lendo") {
    corpo = <Lendo nome={tela.nome} bytes={tela.bytes} aoCancelar={parar} />;
  } else if (lido) {
    corpo = <TextoLido lido={lido} sobre={sobre} />;
  } else {
    corpo = (
      <Convite
        sobre={sobre}
        erro={recusa ?? (tela.fase === "parado" ? tela.erro : null)}
        aoEscolher={() => void escolher()}
      />
    );
  }

  let detalhe: ReactNode = null;
  if (tela.fase === "sem_idioma") {
    detalhe = (
      <SemIdioma
        nome={tela.nome}
        aoTentar={() => void ler(tela.caminho)}
        aoLancarAMao={() => aMao(tela.nome)}
        aoFechar={parar}
      />
    );
  } else if (tela.fase === "ilegivel") {
    detalhe = (
      <Ilegivel
        nome={tela.nome}
        aoEscolher={() => void escolher()}
        aoLancarAMao={() => aMao(tela.nome)}
        aoFechar={parar}
      />
    );
  } else if (tela.fase === "previa") {
    detalhe = dados ? (
      <Previa
        // Cada leitura (ou o lançar à mão) começa um formulário novo.
        key={tela.leitura}
        nome={tela.nome}
        lido={tela.lido}
        contas={dados.contas}
        categorias={dados.categorias}
        fuso={fuso}
        agora={agora}
        aoDescartar={parar}
      />
    ) : (
      <PainelDetalhe rotulo="Campos lidos" alto="Lido no seu PC" aoFechar={parar}>
        <LeituraPendente agente="tula" oQue="as suas contas" tentarDeNovo={tentarDeNovo} />
      </PainelDetalhe>
    );
  }

  return (
    <>
      <div className="comp-conteudo" data-com-detalhe={comDetalhe || undefined}>
        <Pagina
          titulo="Comprovante"
          rotulo="Finanças · trazer um gasto de uma imagem"
          acao={
            lido && (
              <Botao className="comp-escolher-outra" onClick={() => void escolher()}>
                Escolher outra imagem
              </Botao>
            )
          }
        >
          <div className="comp-corpo">
            {lido && (
              <p className="comp-arquivo">
                <Icone nome="imagem" tamanho={14} />
                <TextoSensivel className="comp-arquivo-nome">{lido.arquivoNome}</TextoSensivel>
                <span>· lido no seu PC · a imagem não sai do PC</span>
              </p>
            )}
            {recusa && (tela.fase === "lendo" || lido) && (
              <p className="lanc-erro" role="alert">
                {recusa}
              </p>
            )}
            {corpo}
          </div>
        </Pagina>
      </div>
      {detalhe}
    </>
  );
}

// ---------- A coluna da imagem ----------

/** O alvo de soltar e o "Escolher imagem"; o arquivo solto em qualquer ponto da janela vale. */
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
      <section className="comp-alvo" aria-label="Soltar ou escolher a imagem" data-sobre={sobre || undefined}>
        <span className="comp-alvo-icone" aria-hidden="true">
          <Icone nome="soltar" tamanho={20} />
        </span>
        <p className="comp-alvo-titulo">
          {sobre ? "Solte para ler o comprovante" : "Solte aqui o print ou a foto do comprovante"}
        </p>
        <p className="lanc-rot">
          PNG, JPEG, BMP, GIF ou TIFF, até {tamanhoLegivel(TAMANHO_MAXIMO_ARQUIVO.comprovante)}
        </p>
        <Botao variante="primario" className="comp-escolher" onClick={aoEscolher}>
          Escolher imagem
        </Botao>
        {erro && (
          <p className="lanc-erro comp-alvo-erro" role="alert">
            {erro}
          </p>
        )}
      </section>
      <p className="lanc-rot">
        O texto é lido pelo próprio Windows, no seu PC. A imagem não é copiada para o Moductus.
      </p>
    </>
  );
}

/** "Lendo no seu PC", com o Cancelar: a resposta que chegar depois é descartada. */
function Lendo({ nome, bytes, aoCancelar }: { nome: string; bytes: number | null; aoCancelar: () => void }) {
  return (
    <section className="comp-lendo" aria-label="Lendo a imagem" role="status">
      <div className="comp-lendo-linha">
        <span className="comp-lendo-icone" aria-hidden="true">
          <Icone nome="imagem" tamanho={16} />
        </span>
        <span className="comp-lendo-texto">
          <span className="comp-lendo-titulo">Lendo no seu PC</span>
          <span className="lanc-rot">
            <TextoSensivel>{nome}</TextoSensivel>
            {bytes !== null && ` · ${tamanhoLegivel(bytes)}`}
          </span>
        </span>
        <Botao tamanho="pequeno" onClick={aoCancelar}>
          Cancelar
        </Botao>
      </div>
      <span className="comp-trilho" aria-hidden="true" />
      <span className="lanc-rot">Nada sai do PC nesta etapa.</span>
    </section>
  );
}

/**
 * O texto que o Windows leu, linha a linha, com o trecho de cada campo marcado e o número dele à
 * esquerda. A imagem não chega à janela (ADR-0044): o que a tela mostra é o que foi lido dela.
 */
function TextoLido({ lido, sobre }: { lido: ComprovanteLidoOk; sobre: boolean }) {
  const mascarado = usePrivacidade();
  const linhas = linhasLidas(lido.texto, lido.trechos);
  return (
    <div className="comp-moldura" data-sobre={sobre || undefined}>
      <div className="comp-folha" role="group" aria-label="Texto lido do comprovante">
        {linhas.map((linha, i) => (
          <div key={i} className="comp-linha">
            <span className="comp-linha-numeros" aria-hidden="true">
              {linha.numeros.map((n) => (
                <span key={n} className="comp-numero">
                  {n}
                </span>
              ))}
            </span>
            <span className="comp-linha-texto">
              {mascarado ? (
                <TextoSensivel>{linha.texto}</TextoSensivel>
              ) : (
                linha.pedacos.map((p, j) =>
                  p.campos.length > 0 ? (
                    <mark key={j} className="comp-trecho">
                      {p.texto}
                    </mark>
                  ) : (
                    <span key={j}>{p.texto}</span>
                  ),
                )
              )}
            </span>
          </div>
        ))}
      </div>
      <p className="lanc-rot comp-moldura-nota">
        {sobre
          ? "Solte para trocar a imagem."
          : "Solte outra imagem aqui para trocar. Os números ligam cada campo ao trecho lido."}
      </p>
    </div>
  );
}

// ---------- Quando não deu para ler ----------

interface PropsSemLeitura {
  nome: string;
  aoLancarAMao: () => void;
  aoFechar: () => void;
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

function AltoDoArquivo({ antes, nome }: { antes: string; nome: string }) {
  return (
    <>
      {antes} · <TextoSensivel>{nome}</TextoSensivel>
    </>
  );
}

/** Sem o reconhecimento em português, nada é lido e a tela ensina a instalar (ADR-0043). */
function SemIdioma({ nome, aoTentar, aoLancarAMao, aoFechar }: PropsSemLeitura & { aoTentar: () => void }) {
  const foco = useFocoNaColuna();
  return (
    <PainelDetalhe
      rotulo="Sem o reconhecimento em português"
      alto={<AltoDoArquivo antes="Comprovante" nome={nome} />}
      aoFechar={aoFechar}
    >
      <FalaAgente agente="tula" estado="erro" tamanho="faixa">
        Não li o comprovante: falta o reconhecimento de texto em português no Windows. Em outro idioma,
        acentos e valores saem trocados, então não tento.
      </FalaAgente>
      <section className="comp-cartao" aria-label="Como instalar">
        <span className="comp-cartao-titulo">Como instalar</span>
        <ol className="comp-passos">
          {PASSOS_IDIOMA.map((passo, i) => (
            <li key={passo} className="comp-passo">
              <span className="comp-passo-numero" aria-hidden="true">
                {i + 1}
              </span>
              <span>{passo}</span>
            </li>
          ))}
        </ol>
        <p className="lanc-rot">
          Se o português não estiver na lista, comece por “Adicionar um idioma”. O download é do próprio
          Windows.
        </p>
      </section>
      <div className="comp-botoes" ref={foco}>
        <Botao variante="primario" icone="tentarDeNovo" onClick={aoTentar}>
          Tentar de novo
        </Botao>
        <Botao onClick={aoLancarAMao}>Lançar à mão</Botao>
      </div>
      <p className="lanc-rot">Nada foi lançado nem guardado.</p>
    </PainelDetalhe>
  );
}

/** Sem texto que dê para ler: outra imagem ou lançar à mão; nada é lançado. */
function Ilegivel({
  nome,
  aoEscolher,
  aoLancarAMao,
  aoFechar,
}: PropsSemLeitura & { aoEscolher: () => void }) {
  const foco = useFocoNaColuna();
  return (
    <PainelDetalhe
      rotulo="Imagem ilegível"
      alto={<AltoDoArquivo antes="Comprovante" nome={nome} />}
      aoFechar={aoFechar}
    >
      <div className="comp-ilegivel" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </div>
      <FalaAgente agente="tula" estado="erro" tamanho="faixa">
        Não achei texto legível nesta imagem. Nada foi lançado.
      </FalaAgente>
      <div className="comp-dicas">
        <span className="lanc-rot">Costuma funcionar</span>
        <ul className="comp-dicas-lista">
          <li>O print da tela do app, sem cortar e sem zoom.</li>
          <li>Foto reta, com luz, com o papel inteiro no quadro.</li>
        </ul>
      </div>
      <div className="comp-botoes" ref={foco}>
        <Botao variante="primario" onClick={aoEscolher}>
          Escolher outra imagem
        </Botao>
        <Botao onClick={aoLancarAMao}>Lançar à mão</Botao>
      </div>
    </PainelDetalhe>
  );
}

// ---------- A prévia ----------

/** O valor do comprovante sem o "−" da saída; a entrada leva o "+". */
function ValorDoComprovante({
  centavos,
  moeda,
  className,
}: {
  centavos: number;
  moeda?: string;
  className?: string;
}) {
  return <Valor className={className} centavos={Math.abs(centavos)} moeda={moeda} sinal={centavos > 0} />;
}

interface PropsPrevia {
  nome: string;
  lido: ComprovanteLidoOk | null;
  contas: readonly Conta[];
  categorias: readonly Categoria[];
  fuso: string | null;
  agora: Date;
  aoDescartar: () => void;
}

/**
 * Os campos lidos para conferir e lançar; o que parece já lançado pergunta antes; depois de lançar,
 * o "Desfazer" por 10 s, que manda o lançamento para a Lixeira e devolve o formulário como estava.
 */
function Previa({ nome, lido, contas, categorias, fuso, agora, aoDescartar }: PropsPrevia) {
  const campos = lido?.campos ?? CAMPOS_VAZIOS;
  const entrada = (campos.valorCentavos ?? 0) > 0;
  const [form, setForm] = useState<Formulario>(() => formularioDoLido(campos, contas));
  const [contaEscolhida, setContaEscolhida] = useState(false);
  // Os campos que a Tula completou ficam marcados até a pessoa mexer neles.
  const [aConferir, setAConferir] = useState<readonly CampoComprovante[]>(lido?.pelaTula ?? []);
  const [mesmoAssim, setMesmoAssim] = useState(false);
  const [lancado, setLancado] = useState<Lancamento | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const gravacao = useGravacao();

  const mudar = (parte: Partial<Formulario>, campo?: CampoDaTela) => {
    setAviso(null);
    setForm((f) => ({ ...f, ...parte }));
    if (campo) setAConferir((c) => c.filter((x) => x !== campo && !(campo === "data" && x === "hora")));
  };

  const lancar = (e: FormEvent) => {
    e.preventDefault();
    setAviso(null);
    const r = pedidoDoFormulario(form, entrada);
    if ("aviso" in r) return setAviso(r.aviso);
    gravacao.gravar(
      () => servico.pedir("financas.lancar", r.pedido),
      ([l]) => l && setLancado(l),
    );
  };

  const desfazer = (l: Lancamento) =>
    servico.pedir("financas.apagarLancamento", { id: l.id }).then(() => setLancado(null));

  const quantos = (["valorCentavos", "data", "nome", "meio"] as const).filter(
    (c) => campos[c] !== null,
  ).length;
  const alto = !lido ? (
    <AltoDoArquivo antes="Lançar à mão" nome={nome} />
  ) : lido.pelaTula.length > 0 || lido.jaLancado ? (
    <AltoDoArquivo antes="Lido no seu PC" nome={nome} />
  ) : (
    `Lido no seu PC · ${quantos} ${quantos === 1 ? "campo achado" : "campos achados"}`
  );

  if (lancado) {
    return (
      <PainelDetalhe rotulo="Comprovante lançado" alto={alto} aoFechar={aoDescartar}>
        <Lancado
          lancamento={lancado}
          conta={contas.find((c) => c.id === lancado.contaId)?.nome ?? ""}
          categoria={nomeDaCategoria(categorias, lancado.categoriaId)}
          aoDesfazer={() => desfazer(lancado)}
        />
      </PainelDetalhe>
    );
  }

  const jaLancado = lido?.jaLancado ?? null;
  if (jaLancado && !mesmoAssim) {
    return (
      <PainelDetalhe rotulo="Comprovante já lançado" alto={alto} aoFechar={aoDescartar}>
        <JaLancado
          campos={campos}
          existente={jaLancado}
          conta={contas.find((c) => c.id === jaLancado.contaId)?.nome ?? ""}
          categoria={nomeDaCategoria(categorias, jaLancado.categoriaId)}
          origem={origemDaLinha(jaLancado, fuso, agora).texto}
          aoLancarMesmoAssim={() => setMesmoAssim(true)}
          aoDescartar={aoDescartar}
        />
      </PainelDetalhe>
    );
  }

  return (
    <PainelDetalhe rotulo={lido ? "Campos lidos" : "Lançar à mão"} alto={alto} aoFechar={aoDescartar}>
      <CamposDoComprovante
        form={form}
        lido={lido}
        entrada={entrada}
        contas={contas}
        categorias={categorias}
        aConferir={aConferir}
        // Com o modo privacidade, só o que já veio lido fica trancado; o vazio se preenche à mão.
        trancar={{ valor: campos.valorCentavos !== null, nome: campos.nome !== null }}
        aviso={aviso ?? gravacao.erro}
        lancando={gravacao.gravando}
        aoMudar={mudar}
        aoMudarMeio={(meio) =>
          mudar({ meio, ...(contaEscolhida ? {} : { contaId: contaDoMeio(contas, meio) }) }, "meio")
        }
        aoMudarConta={(contaId) => {
          setContaEscolhida(true);
          mudar({ contaId });
        }}
        aoLancar={lancar}
        aoDescartar={aoDescartar}
      />
    </PainelDetalhe>
  );
}

interface PropsCampos {
  form: Formulario;
  lido: ComprovanteLidoOk | null;
  entrada: boolean;
  contas: readonly Conta[];
  categorias: readonly Categoria[];
  aConferir: readonly CampoComprovante[];
  trancar: { valor: boolean; nome: boolean };
  aviso: string | null;
  lancando: boolean;
  aoMudar: (parte: Partial<Formulario>, campo?: CampoDaTela) => void;
  aoMudarMeio: (meio: MeioPagamento | "") => void;
  aoMudarConta: (contaId: string) => void;
  aoLancar: (e: FormEvent) => void;
  aoDescartar: () => void;
}

/** Valor, data, quem e meio com o trecho de origem; conta, categoria e o orçamento; o lançar. */
function CamposDoComprovante({
  form,
  lido,
  entrada,
  contas,
  categorias,
  aConferir,
  trancar,
  aviso,
  lancando,
  aoMudar,
  aoMudarMeio,
  aoMudarConta,
  aoLancar,
  aoDescartar,
}: PropsCampos) {
  const mascarado = usePrivacidade();
  const foco = useFocoNaColuna();
  const ids = { valor: useId(), data: useId(), nome: useId(), meio: useId() };
  const trecho = (campo: CampoDaTela) => (lido ? trechoDoCampo(lido.texto, lido.trechos, campo) : null);
  // A hora não tem campo: a Tula completar só a hora não acende a data.
  const tula = (campo: CampoDaTela) => aConferir.includes(campo);
  const valorTrancado = mascarado && trancar.valor;
  const nomeTrancado = mascarado && trancar.nome;
  const centavos = centavosDoFormulario(form.valor, entrada);
  const conta = contas.find((c) => c.id === form.contaId);
  const moeda = conta?.moeda ?? MOEDA_PADRAO;
  const pelaTula = lido?.pelaTula ?? [];

  return (
    <form className="comp-form" onSubmit={aoLancar} noValidate>
      <div className="comp-campos" ref={foco}>
        <CampoLido
          campo="valorCentavos"
          rotulo="Valor"
          id={ids.valor}
          trecho={trecho("valorCentavos")}
          tula={tula("valorCentavos")}
          soLeitura={valorTrancado}
        >
          {valorTrancado ? (
            <span className="lanc-detalhe-fixo">
              {centavos === null ? "" : <ValorDoComprovante centavos={centavos} moeda={moeda} />}
            </span>
          ) : (
            <input
              id={ids.valor}
              className="tarefas-detalhe-entrada comp-entrada-valor"
              value={form.valor}
              inputMode="decimal"
              autoComplete="off"
              onChange={(e) => aoMudar({ valor: e.target.value }, "valorCentavos")}
            />
          )}
        </CampoLido>
        <CampoLido campo="data" rotulo="Data" id={ids.data} trecho={trecho("data")} tula={tula("data")}>
          <input
            id={ids.data}
            type="date"
            className="tarefas-detalhe-entrada"
            value={form.data}
            onChange={(e) => aoMudar({ data: e.target.value }, "data")}
          />
        </CampoLido>
        <CampoLido
          campo="nome"
          rotulo={entrada ? "Quem mandou" : "Quem recebeu"}
          id={ids.nome}
          trecho={trecho("nome")}
          tula={tula("nome")}
          soLeitura={nomeTrancado}
        >
          {nomeTrancado ? (
            <span className="lanc-detalhe-fixo">
              <TextoSensivel>{form.nome}</TextoSensivel>
            </span>
          ) : (
            <input
              id={ids.nome}
              className="tarefas-detalhe-entrada"
              value={form.nome}
              maxLength={500}
              autoComplete="off"
              onChange={(e) => aoMudar({ nome: e.target.value }, "nome")}
            />
          )}
        </CampoLido>
        <CampoLido campo="meio" rotulo="Meio" id={ids.meio} trecho={trecho("meio")} tula={tula("meio")}>
          <span className="tarefas-detalhe-lista">
            <select
              id={ids.meio}
              value={form.meio}
              onChange={(e) => {
                const v = e.target.value;
                aoMudarMeio(MeioPagamento.safeParse(v).success ? (v as MeioPagamento) : "");
              }}
            >
              <option value="">Não sei</option>
              {MeioPagamento.options.map((m) => (
                <option key={m} value={m}>
                  {NOME_DO_MEIO[m]}
                </option>
              ))}
            </select>
            <Icone nome="abrirLista" tamanho={12} />
          </span>
        </CampoLido>
      </div>
      <div className="tarefas-detalhe-grade comp-destino">
        {mascarado ? (
          <div className="tarefas-detalhe-campo">
            <span className="tarefas-detalhe-rot">Conta</span>
            <span className="lanc-detalhe-fixo">
              <TextoSensivel>{conta?.nome ?? ""}</TextoSensivel>
            </span>
          </div>
        ) : (
          <ListaSuspensa
            rotulo="Conta"
            valor={form.contaId}
            opcoes={opcoesDeConta(contas, form.contaId)}
            aoMudar={aoMudarConta}
          />
        )}
        <ListaSuspensa
          rotulo="Categoria"
          valor={form.categoriaId}
          opcoes={[
            { valor: "", rotulo: "Pela regra, se houver" },
            ...opcoesDeCategoria(categorias, entrada ? "receita" : "gasto"),
          ]}
          aoMudar={(categoriaId) => aoMudar({ categoriaId })}
        />
      </div>
      {!entrada &&
        moeda === MOEDA_PADRAO &&
        centavos !== null &&
        form.categoriaId !== "" &&
        form.data !== "" && (
          <LinhaOrcamento
            categoriaId={form.categoriaId}
            mes={mesDoDia(form.data)}
            gastoCentavos={Math.abs(centavos)}
            categorias={categorias}
          />
        )}
      {pelaTula.length > 0 && (
        <p className="comp-nota-tula">
          O código não achou {camposNoTexto(pelaTula)} no texto lido; a Tula completou só pelo texto, com CPF,
          CNPJ e números longos escondidos. A imagem ficou no PC.
        </p>
      )}
      <p className="lanc-rot">Confira os campos: o que você mudar vale para este lançamento.</p>
      {aviso && (
        <p className="lanc-erro" role="alert">
          {aviso}
        </p>
      )}
      <div className="tarefas-detalhe-espaco" />
      <div className="comp-rodape">
        <span className="lanc-rot comp-rodape-nota">Dá para desfazer.</span>
        <Botao onClick={aoDescartar}>Descartar</Botao>
        <Botao type="submit" variante="primario" disabled={lancando}>
          Lançar{centavos !== null && " "}
          {centavos !== null && <ValorDoComprovante centavos={centavos} moeda={moeda} />}
        </Botao>
      </div>
    </form>
  );
}

/**
 * Um campo lido: o número que o liga ao trecho, o rótulo, a marca da Tula quando foi ela quem
 * completou, o controle e o trecho de origem embaixo.
 */
function CampoLido({
  campo,
  rotulo,
  id,
  trecho,
  tula,
  soLeitura,
  children,
}: {
  campo: CampoDaTela;
  rotulo: string;
  id: string;
  trecho: string | null;
  tula: boolean;
  /** Com o modo privacidade, o controle vira texto: o rótulo não aponta para um campo. */
  soLeitura?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="comp-campo" data-tula={tula || undefined}>
      <div className="comp-campo-alto">
        <span className="comp-numero" aria-hidden="true">
          {NUMERO_DO_CAMPO[campo]}
        </span>
        {soLeitura ? (
          <span className="tarefas-detalhe-rot">{rotulo}</span>
        ) : (
          <label htmlFor={id} className="tarefas-detalhe-rot">
            {rotulo}
          </label>
        )}
        {tula && (
          <span className="comp-tula">
            <span className="comp-tula-cabeca" aria-hidden="true">
              <Personagem agente="tula" modo="cabeca" tamanho="mini" estado="ocioso" />
            </span>
            a Tula completou · confira
          </span>
        )}
      </div>
      {children}
      {trecho !== null && (
        <span className="lanc-rot comp-origem">
          <span className="comp-origem-de">de</span>
          <code className="lanc-codigo comp-origem-trecho">
            <TextoSensivel>{trecho}</TextoSensivel>
          </code>
        </span>
      )}
    </div>
  );
}

/** "Com este, Casa › Mercado fica em R$ 766,40 de R$ 680,00 em novembro." */
function LinhaOrcamento({
  categoriaId,
  mes,
  gastoCentavos,
  categorias,
}: {
  categoriaId: string;
  mes: string;
  gastoCentavos: number;
  categorias: readonly Categoria[];
}) {
  const chave = JSON.stringify([categoriaId, mes, gastoCentavos]);
  const [previa, setPrevia] = useState<{ chave: string; previa: PreviaOrcamento } | null>(null);
  useEffect(() => {
    let vivo = true;
    const relogio = setTimeout(() => {
      servico
        .pedir("financas.previaOrcamento", { categoriaId, mes, gastoCentavos })
        .then((p) => {
          if (vivo) setPrevia({ chave, previa: p });
        })
        .catch(() => undefined);
    }, ESPERA_PREVIA_MS);
    return () => {
      vivo = false;
      clearTimeout(relogio);
    };
  }, [chave, categoriaId, mes, gastoCentavos]);
  const p = previa?.chave === chave ? previa.previa : null;
  if (!p) return null;
  return (
    <p className="comp-orcamento">
      <Icone nome="grafico" tamanho={14} />
      <span>
        Com este, {nomeDaCategoria(categorias, p.categoriaId) ?? "a categoria"} fica em{" "}
        <Valor centavos={p.gastoComCentavos} /> de <Valor centavos={p.limiteCentavos} /> em {nomeDoMes(mes)}.
      </span>
    </p>
  );
}

/** O que parece já lançado: qual é, e a pergunta antes de lançar de novo. */
function JaLancado({
  campos,
  existente,
  conta,
  categoria,
  origem,
  aoLancarMesmoAssim,
  aoDescartar,
}: {
  campos: CamposComprovante;
  existente: Lancamento;
  conta: string;
  categoria: string | null;
  origem: string;
  aoLancarMesmoAssim: () => void;
  aoDescartar: () => void;
}) {
  const foco = useFocoNaColuna();
  const quando = campos.data ? `${diaComSemana(campos.data)}${campos.hora ? `, ${campos.hora}` : ""}` : null;
  return (
    <>
      <div className="comp-resumo">
        {campos.valorCentavos !== null && (
          <ValorDoComprovante className="comp-resumo-valor" centavos={campos.valorCentavos} />
        )}
        <span className="lanc-rot">
          {campos.nome !== null && <TextoSensivel>{campos.nome}</TextoSensivel>}
          {[campos.meio && NOME_DO_MEIO[campos.meio], quando]
            .filter(Boolean)
            .map((parte) => ` · ${parte}`)
            .join("")}
        </span>
      </div>
      <section className="comp-ja-lancado" aria-label="Parece já lançado">
        <FalaAgente agente="tula" estado="esperando" tamanho="lista">
          Este parece já estar lançado:{" "}
          <ValorDoComprovante centavos={existente.valorCentavos} moeda={existente.moeda} /> para{" "}
          <TextoSensivel>{existente.descricao}</TextoSensivel> em {diaComSemana(existente.data)}, na conta{" "}
          <TextoSensivel>{conta}</TextoSensivel>.
        </FalaAgente>
        <div className="comp-ja-linha">
          <span className="comp-ja-dia">{diaEMes(existente.data)}</span>
          <span className="comp-ja-texto">
            <TextoSensivel>{existente.descricao}</TextoSensivel>
            <span className="lanc-rot">
              {categoria ?? "sem categoria"} · {origem}
            </span>
          </span>
          <ValorDoComprovante
            className="comp-ja-valor"
            centavos={existente.valorCentavos}
            moeda={existente.moeda}
          />
        </div>
        <p className="lanc-rot">
          Mesmo valor, mesmo dia e o mesmo nome. Descartar não apaga nada: o comprovante não fica guardado.
        </p>
        <div className="comp-botoes comp-botoes-fim" ref={foco}>
          <Botao onClick={aoLancarMesmoAssim}>Lançar mesmo assim</Botao>
          <Botao variante="primario" onClick={aoDescartar}>
            Descartar o comprovante
          </Botao>
        </div>
      </section>
    </>
  );
}

/** "Lançado: R$ 129,90 em Compras, na conta Cartão Nubank." com o Desfazer por 10 s. */
function Lancado({
  lancamento: l,
  conta,
  categoria,
  aoDesfazer,
}: {
  lancamento: Lancamento;
  conta: string;
  categoria: string | null;
  aoDesfazer: () => Promise<unknown>;
}) {
  const [expirou, setExpirou] = useState(false);
  const [desfazendo, setDesfazendo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const expirouAgora = useRef(false);
  const emVoo = useRef(false);
  // O botão vai sair: o foco que estava nele passa à linha, que fica na coluna (o Esc segue fechando).
  const guardarFoco = () => {
    const ativo = document.activeElement;
    if (ativo === botao.current || ativo === document.body || ativo === null) status.current?.focus();
  };
  useEffect(() => {
    botao.current?.focus();
    const prazo = setTimeout(() => {
      expirouAgora.current = true;
      // Com o Desfazer a caminho, o botão fica até a resposta; quem esconde é ela.
      if (!emVoo.current) guardarFoco();
      setExpirou(true);
    }, DESFAZER_MS);
    return () => clearTimeout(prazo);
  }, []);
  const desfazer = () => {
    emVoo.current = true;
    setDesfazendo(true);
    setErro(null);
    aoDesfazer()
      .catch(() => {
        if (expirouAgora.current) guardarFoco();
        setErro("Não consegui desfazer agora.");
      })
      .finally(() => {
        emVoo.current = false;
        setDesfazendo(false);
      });
  };
  return (
    <>
      <div className="comp-lancado" role="status" tabIndex={-1} ref={status}>
        <span className="comp-lancado-texto">
          Lançado: <ValorDoComprovante centavos={l.valorCentavos} moeda={l.moeda} />
          {categoria ? ` em ${categoria}` : ", sem categoria"}, na conta{" "}
          <TextoSensivel>{conta}</TextoSensivel>.
        </span>
        {(!expirou || desfazendo) && (
          <Botao ref={botao} tamanho="pequeno" onClick={desfazer} disabled={desfazendo}>
            Desfazer
          </Botao>
        )}
      </div>
      {erro && (
        <p className="lanc-erro" role="alert">
          {erro}
        </p>
      )}
      <p className="lanc-rot">
        Está nos Lançamentos, com a origem “você”. Solte outra imagem para o próximo.
      </p>
    </>
  );
}
