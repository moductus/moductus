import { formatarCentavos, lerValor, type Categoria, type PedidoRemanejar } from "@moductus/contrato";
import { RecusaDoServico, type EstadoConexao } from "@moductus/contrato/cliente";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { FalaAgente } from "../../componentes/FalaAgente.tsx";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { Progresso } from "../../componentes/Progresso.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { useServico } from "../../nativo/eventos.ts";
import { servico, useCanal } from "../../servico/conexao.ts";
import { hojeNoFuso } from "../dia.ts";
import { LeituraPendente } from "../FaixaNuno.tsx";
import { EstadoVazio, Pagina } from "../Pagina.tsx";
import { ListaSuspensa, PainelDetalhe, useGravacao } from "../tarefas/PecasDetalhe.tsx";
import { mensagemDaRecusa } from "../tarefas/tarefas.ts";
import { useAgora } from "../tempo.ts";
import { CampoValorNovo } from "./CampoValor.tsx";
import { corDaCategoria } from "./categorias.ts";
import {
  DESFAZER_APAGAR_MS,
  mesDoDia,
  mesVizinho,
  nomeDaCategoria,
  nomeDoMes,
  opcoesDeCategoria,
  plural,
  tituloDoMes,
  useFuso,
} from "./lancamentos.ts";
import {
  diasQueFaltam,
  linhasDaTela,
  listaDeNomes,
  mudancaDaSituacao,
  pedirDesfazerRemanejar,
  pedirRemanejar,
  percentualDoMes,
  previaDoRemanejar,
  semLimite,
  situacaoCom,
  sugestaoDeRemanejar,
  tomDoOrcamento,
  useContextoDaCategoria,
  useOrcamento,
  valorDoAlerta,
  type DadosOrcamento,
  type EstadoDaLinha,
  type LinhaDaTela,
  type Remanejado,
  type Sugestao,
} from "./orcamento.ts";
import "./Lancamentos.css";
import "./Orcamento.css";
import "../../janelas/painel/Dia.css";

/** O alerta que a linha nova ganha quando ninguém escolhe outro (o padrão do serviço). */
const ALERTA_INICIAL = 80;

type Aberto =
  | { tipo: "limite"; categoriaId: string }
  | { tipo: "novo" }
  | { tipo: "remanejar"; inicial: PedidoRemanejar | null };

/** "R$ 80" quando é inteiro, "R$ 80,50" quando não: o arredondamento nunca muda o que se move. */
function Quantia({ centavos }: { centavos: number }) {
  return <Valor centavos={centavos} semCentavos={centavos % 100 === 0} />;
}

/** "faltam 9 dias", "falta 1 dia". */
const textoDosDias = (n: number) => (n === 1 ? "falta 1 dia" : `faltam ${n} dias`);

/** "Mês" com a primeira em maiúscula, para começar a frase ("Novembro"). */
const capitalizado = (texto: string) => `${texto.charAt(0).toUpperCase()}${texto.slice(1)}`;

/**
 * Finanças · Orçamento (OrcamentoEditar.dc.html): o mês com as setas, o limite, o que já foi e o que
 * está fora do orçamento; a sugestão da Tula de remanejar; a tabela por categoria com a mãe somando
 * as filhas, o limite que se muda no lugar (para o que a linha já vale), o "vale" e o alerta. O
 * "Mudar um limite" e o "Remanejar" abrem ao lado.
 */
export function Orcamento() {
  const canal = useCanal(useServico({ silencioso: true }));
  const agora = useAgora();
  const fuso = useFuso(canal);
  const hoje = hojeNoFuso(agora, fuso);
  const [mes, setMes] = useState<string | null>(null);
  const mesAtual = mes ?? mesDoDia(hoje);
  const leitura = useOrcamento(canal, mesAtual);
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [remanejado, setRemanejado] = useState<(Remanejado & { ate: number }) | null>(null);
  // As sugestões que você deixou como estão, para não voltarem neste mês.
  const [deixadas, setDeixadas] = useState<ReadonlySet<string>>(new Set());
  const quemAbriu = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!remanejado) return;
    const prazo = setTimeout(() => setRemanejado(null), Math.max(0, remanejado.ate - Date.now()));
    return () => clearTimeout(prazo);
  }, [remanejado]);

  const abrir = (a: Aberto) => {
    if (aberto === null && document.activeElement instanceof HTMLElement) {
      quemAbriu.current = document.activeElement;
    }
    setAberto(a);
  };
  const fechar = () => {
    setAberto(null);
    const alvo = quemAbriu.current;
    quemAbriu.current = null;
    // Depois de o detalhe sair, o foco volta a quem abriu.
    setTimeout(() => {
      if (alvo?.isConnected) alvo.focus();
    }, 0);
  };
  const trocarMes = (delta: number) => {
    setMes(mesVizinho(mesAtual, delta));
    setAberto(null);
  };
  const remanejou = (r: Remanejado) => {
    setRemanejado({ ...r, ate: Date.now() + DESFAZER_APAGAR_MS });
    fechar();
  };

  const comDetalhe = aberto !== null;
  const acoes = (
    <div className="lanc-acoes">
      <Botao tamanho="pequeno" aria-label="Mês anterior" onClick={() => trocarMes(-1)}>
        ‹
      </Botao>
      <span className="lanc-mes" aria-live="polite">
        {tituloDoMes(mesAtual)}
      </span>
      <Botao tamanho="pequeno" aria-label="Próximo mês" onClick={() => trocarMes(1)}>
        ›
      </Botao>
      {!comDetalhe && leitura.estado === "pronta" && (
        <>
          {leitura.dados.orcamento.linhas.length > 1 && (
            <Botao className="lanc-importar" onClick={() => abrir({ tipo: "remanejar", inicial: null })}>
              Remanejar
            </Botao>
          )}
          <Botao
            className={leitura.dados.orcamento.linhas.length > 1 ? undefined : "lanc-importar"}
            onClick={() => abrir({ tipo: "novo" })}
          >
            Pôr limite numa categoria
          </Botao>
        </>
      )}
    </div>
  );

  let corpo: ReactNode = (
    <LeituraPendente
      agente="tula"
      oQue="o orçamento"
      tentarDeNovo={leitura.estado === "falhou" ? leitura.tentarDeNovo : undefined}
    />
  );
  const dados = leitura.estado === "pronta" ? leitura.dados : null;
  if (dados) {
    const linhas = linhasDaTela(dados.orcamento, dados.categorias);
    const sugestao = sugestaoDeRemanejar(dados.orcamento, dados.categorias);
    const chave = sugestao ? JSON.stringify(sugestao.pedido) : null;
    const aberta = aberto?.tipo === "limite" ? aberto.categoriaId : null;
    corpo = (
      <>
        <Totais dados={dados} hoje={hoje} compacto={comDetalhe} />
        {sugestao && chave && !deixadas.has(chave) && !comDetalhe && (
          <SugestaoRemanejar
            sugestao={sugestao}
            categorias={dados.categorias}
            aoRemanejar={(pedido) => abrir({ tipo: "remanejar", inicial: pedido })}
            aoDeixar={() => setDeixadas((d) => new Set(d).add(chave))}
          />
        )}
        {remanejado && (
          <AvisoRemanejado
            key={remanejado.id}
            remanejado={remanejado}
            categorias={dados.categorias}
            aoAcabar={() => setRemanejado(null)}
          />
        )}
        {linhas.length === 0 ? (
          <EstadoVazio
            agentes={["tula"]}
            titulo={`Nenhum limite em ${nomeDoMes(mesAtual)}`}
            texto="Ponha um limite numa categoria de gasto: a Tula mostra quanto já foi e avisa quando chegar perto."
            acoes={
              <Botao variante="primario" onClick={() => abrir({ tipo: "novo" })}>
                Pôr limite numa categoria
              </Botao>
            }
          />
        ) : (
          <Tabela
            linhas={linhas}
            mes={mesAtual}
            comDetalhe={comDetalhe}
            aberta={aberta}
            aoAbrir={(categoriaId) => abrir({ tipo: "limite", categoriaId })}
          />
        )}
        <Rodape dados={dados} />
      </>
    );
  }

  return (
    <>
      <div className="lanc-conteudo" data-com-detalhe={comDetalhe || undefined}>
        <Pagina
          titulo="Orçamento"
          rotulo={comDetalhe ? "Finanças" : "Finanças · o limite do mês por categoria"}
          acao={acoes}
        >
          <div className="lanc-corpo">{corpo}</div>
        </Pagina>
      </div>
      {dados && (aberto?.tipo === "limite" || aberto?.tipo === "novo") && (
        <MudarLimite
          key={aberto.tipo === "limite" ? aberto.categoriaId : "novo"}
          canal={canal}
          dados={dados}
          categoriaInicial={aberto.tipo === "limite" ? aberto.categoriaId : null}
          hoje={hoje}
          aoFechar={fechar}
        />
      )}
      {dados && aberto?.tipo === "remanejar" && (
        <Remanejar dados={dados} inicial={aberto.inicial} aoFechar={fechar} aoRemanejar={remanejou} />
      )}
    </>
  );
}

/** O limite do mês, quanto já foi (contra quanto do mês passou) e o que ficou fora do orçamento. */
function Totais({ dados, hoje, compacto }: { dados: DadosOrcamento; hoje: string; compacto: boolean }) {
  const { orcamento, resumo } = dados;
  const noMes = mesDoDia(hoje) === orcamento.mes;
  const percentual =
    orcamento.limiteCentavos > 0
      ? Math.round((orcamento.gastoCentavos * 100) / orcamento.limiteCentavos)
      : null;
  const doMes = noMes ? percentualDoMes(hoje) : null;
  const situacao =
    orcamento.gastoCentavos > orcamento.limiteCentavos && orcamento.linhas.length > 0
      ? "estourado"
      : percentual !== null && doMes !== null && percentual > doMes
        ? "alerta"
        : undefined;
  const fora = Math.max(0, resumo.totais.saidasCentavos - orcamento.gastoCentavos);
  const cartoes = [
    {
      rotulo: `Limite de ${nomeDoMes(orcamento.mes)}`,
      valor: <Valor centavos={orcamento.limiteCentavos} />,
      nota: `${plural(orcamento.linhas.length, "categoria", "categorias")} com limite`,
      situacao: undefined,
    },
    {
      rotulo: "Já foi",
      valor: <Valor centavos={orcamento.gastoCentavos} />,
      nota:
        percentual === null
          ? "sem limite no mês"
          : doMes !== null
            ? `${percentual}% do limite, com ${doMes}% do mês`
            : `${percentual}% do limite`,
      situacao,
    },
    {
      rotulo: "Fora do orçamento",
      valor: <Valor centavos={fora} />,
      nota: "sem categoria e sem limite",
      situacao: undefined,
    },
  ];
  return (
    <div className="lanc-totais" data-compacto={compacto || undefined}>
      {cartoes.map((c) => (
        <section key={c.rotulo} className="lanc-total" aria-label={c.rotulo}>
          <span className="lanc-rot">{c.rotulo}</span>
          <span className="lanc-total-valor orc-total-valor" data-situacao={c.situacao}>
            {c.valor}
          </span>
          <span className="lanc-rot lanc-total-nota">{c.nota}</span>
        </section>
      ))}
    </div>
  );
}

interface PropsSugestao {
  sugestao: Sugestao;
  categorias: readonly Categoria[];
  /** O mesmo pedido nos dois lugares: a área abre o "Remanejar" com ele, o painel manda direto. */
  aoRemanejar: (pedido: PedidoRemanejar) => void;
  aoDeixar: () => void;
  ocupado?: boolean;
}

/**
 * A fala da Tula com o "Remanejar R$ 80" (OrcamentoEditar.dc.html, PainelFinancas.dc.html): o painel
 * e a área usam esta peça e o mesmo pedido (`sugestaoDeRemanejar`), que vai ao `pedirRemanejar`.
 */
export function SugestaoRemanejar({ sugestao, categorias, aoRemanejar, aoDeixar, ocupado }: PropsSugestao) {
  const { pedido } = sugestao;
  const para = nomeDaCategoria(categorias, pedido.paraCategoriaId) ?? "A categoria";
  const de = nomeDaCategoria(categorias, pedido.deCategoriaId) ?? "outra categoria";
  return (
    <div className="orc-sugestao">
      <FalaAgente
        agente="tula"
        estado="esperando"
        tamanho="faixa"
        acao={
          <>
            <Botao
              variante="primario"
              tamanho="pequeno"
              disabled={ocupado}
              onClick={() => aoRemanejar(pedido)}
            >
              Remanejar <Quantia centavos={pedido.valorCentavos} />
            </Botao>
            <Botao tamanho="pequeno" onClick={aoDeixar}>
              Deixar assim
            </Botao>
          </>
        }
      >
        {para} passou <Valor centavos={sugestao.passouCentavos} /> do limite de {nomeDoMes(pedido.mes)}. {de}{" "}
        tem <Valor centavos={sugestao.sobraCentavos} /> sobrando: dá para remanejar{" "}
        <Quantia centavos={pedido.valorCentavos} />.
      </FalaAgente>
    </div>
  );
}

/**
 * "R$ 80 de Lazer para Mercado, só em novembro." com o Desfazer, que devolve os dois limites ao que
 * eram (o serviço desfaz uma vez, por 24 horas).
 */
export function AvisoRemanejado({
  remanejado,
  categorias,
  aoAcabar,
}: {
  remanejado: Remanejado;
  categorias: readonly Categoria[];
  aoAcabar: () => void;
}) {
  const [erro, setErro] = useState<string | null>(null);
  const [desfazendo, setDesfazendo] = useState(false);
  const { pedido } = remanejado;
  const desfazer = () => {
    setDesfazendo(true);
    pedirDesfazerRemanejar(remanejado.id)
      .then(aoAcabar)
      .catch((e: unknown) => setErro(mensagemDaRecusa(e)))
      .finally(() => setDesfazendo(false));
  };
  return (
    <div className="dia-desfazer" role="status">
      <span className="dia-desfazer-texto">
        {erro ?? (
          <>
            <Quantia centavos={pedido.valorCentavos} /> de {nomeDaCategoria(categorias, pedido.deCategoriaId)}{" "}
            para {nomeDaCategoria(categorias, pedido.paraCategoriaId)}, só em {nomeDoMes(pedido.mes)}.
          </>
        )}
      </span>
      <button type="button" className="dia-link" onClick={desfazer} disabled={desfazendo || erro !== null}>
        Desfazer
      </button>
    </div>
  );
}

/** "passou R$ 80,00", "no limite", "91%, alerta em 90%", "sobram R$ 140,00". */
function TextoDoEstado({ estado }: { estado: EstadoDaLinha }) {
  switch (estado.tipo) {
    case "passou":
      return (
        <>
          passou <Valor centavos={estado.centavos} />
        </>
      );
    case "no-limite":
      return <>no limite</>;
    case "alerta":
      return <>{`${estado.percentual}%, alerta em ${estado.alerta}%`}</>;
    case "sobram":
      return (
        <>
          sobram <Valor centavos={estado.centavos} />
        </>
      );
  }
}

interface PropsTabela {
  linhas: readonly LinhaDaTela[];
  mes: string;
  comDetalhe: boolean;
  aberta: string | null;
  aoAbrir: (categoriaId: string) => void;
}

function Tabela({ linhas, mes, comDetalhe, aberta, aoAbrir }: PropsTabela) {
  return (
    <div className="orc-tabela" data-com-detalhe={comDetalhe || undefined}>
      <div className="orc-colunas" aria-hidden="true">
        <span>Categoria</span>
        <span>Já foi</span>
        <span className="orc-colunas-limite">Limite</span>
        {!comDetalhe && (
          <>
            <span>Vale</span>
            <span className="orc-colunas-alerta">Alerta</span>
          </>
        )}
      </div>
      <ul className="orc-linhas" aria-label={`Orçamento de ${nomeDoMes(mes)}`}>
        {linhas.map((l) => (
          <LinhaDoOrcamento
            key={`${l.categoriaId}-${l.linha ? "linha" : "soma"}`}
            linha={l}
            mes={mes}
            comDetalhe={comDetalhe}
            aberta={aberta === l.categoriaId && l.linha !== null}
            aoAbrir={() => aoAbrir(l.categoriaId)}
          />
        ))}
      </ul>
    </div>
  );
}

function LinhaDoOrcamento({
  linha: l,
  mes,
  comDetalhe,
  aberta,
  aoAbrir,
}: {
  linha: LinhaDaTela;
  mes: string;
  comDetalhe: boolean;
  aberta: boolean;
  aoAbrir: () => void;
}) {
  const tom = tomDoOrcamento(l.situacao, l.gastoCentavos, l.limiteCentavos);
  const cor = corDaCategoria(l.cor);
  const marca = (
    <span
      className="orc-cor"
      data-oculta={l.filha || undefined}
      data-sem-cor={cor ? undefined : true}
      style={cor ? { background: cor } : undefined}
      aria-hidden="true"
    />
  );
  return (
    <li className="orc-linha" data-aberta={aberta || undefined} data-soma={l.linha ? undefined : true}>
      <span className="orc-nome" data-filha={l.filha || undefined}>
        {marca}
        {l.linha ? (
          <button
            type="button"
            className="orc-abrir"
            aria-expanded={aberta}
            aria-label={`Mudar o limite de ${l.nomeCompleto}`}
            onClick={aoAbrir}
          >
            {l.nome}
          </button>
        ) : (
          <span className="orc-nome-mae">{l.nome}</span>
        )}
      </span>
      <span className="orc-foi">
        <span className="orc-foi-linha">
          <span className="orc-foi-numeros">
            <Valor centavos={l.gastoCentavos} /> de <Quantia centavos={l.limiteCentavos} />
          </span>
          <span className="orc-estado" data-tipo={l.estado.tipo}>
            <TextoDoEstado estado={l.estado} />
          </span>
        </span>
        <Progresso
          rotulo={`Orçamento de ${l.nomeCompleto}`}
          valor={Math.min(l.percentual, 100)}
          textoValor={`${l.percentual}%`}
          tom={tom}
        />
      </span>
      <span className="orc-limite">
        {l.linha ? (
          <LimiteNoLugar linha={l} mes={mes} />
        ) : (
          <span className="orc-soma">
            soma <Quantia centavos={l.limiteCentavos} />
          </span>
        )}
      </span>
      {!comDetalhe && (
        <>
          <span className="orc-vale" data-do-mes={l.linha?.doMes || undefined}>
            {l.linha ? (l.linha.doMes ? `só ${nomeDoMes(mes)}` : "todo mês") : ""}
          </span>
          <span className="orc-alerta">{l.linha ? `${l.linha.alertaPercentual}%` : ""}</span>
        </>
      )}
    </li>
  );
}

/**
 * O limite muda no lugar, para o que a linha já vale (todo mês ou só este mês): grava ao sair ou no
 * Enter; o Esc volta ao gravado. O que não dá para ler, ou o que o serviço recusou, volta também.
 * Com o modo privacidade, o limite aparece mascarado e não se edita aqui.
 */
function LimiteNoLugar({ linha: l, mes }: { linha: LinhaDaTela; mes: string }) {
  const mascarado = usePrivacidade();
  const campo = useRef<HTMLInputElement>(null);
  const [erro, setErro] = useState<string | null>(null);
  const escrito = formatarCentavos(l.limiteCentavos);
  useEffect(() => {
    const el = campo.current;
    if (el && el !== document.activeElement) el.value = escrito;
  }, [escrito]);
  if (!l.linha) return null;
  const linha = l.linha;
  if (mascarado) return <Valor className="orc-limite-fixo" centavos={l.limiteCentavos} />;
  const gravar = (texto: string) => {
    const novo = lerValor(texto);
    const el = campo.current;
    if (novo === null || novo < 0) {
      if (el) el.value = escrito;
      return;
    }
    if (el) el.value = formatarCentavos(novo);
    if (novo === l.limiteCentavos) return;
    setErro(null);
    servico
      .pedir("financas.definirOrcamento", {
        categoriaId: l.categoriaId,
        mes: linha.doMes ? mes : null,
        limiteCentavos: novo,
      })
      .catch((e: unknown) => {
        setErro(mensagemDaRecusa(e));
        if (campo.current && campo.current !== document.activeElement) campo.current.value = escrito;
      });
  };
  return (
    <>
      <input
        ref={campo}
        className="orc-limite-entrada"
        aria-label={`Limite de ${l.nomeCompleto}, ${linha.doMes ? `só ${nomeDoMes(mes)}` : "todo mês"}`}
        aria-invalid={erro !== null || undefined}
        title={erro ?? undefined}
        defaultValue={escrito}
        inputMode="decimal"
        autoComplete="off"
        onBlur={(e) => gravar(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === "Escape" && e.currentTarget.value !== escrito) {
            e.preventDefault();
            e.currentTarget.value = escrito;
          }
        }}
      />
      {erro && (
        <span className="so-leitor" role="alert">
          {erro}
        </span>
      )}
    </>
  );
}

/** "Sem limite: Educação, Presentes e Pets, R$ 121,00 no mês" e a nota da mãe que soma. */
function Rodape({ dados }: { dados: DadosOrcamento }) {
  const sem = semLimite(dados.orcamento, dados.categorias, dados.resumo);
  return (
    <div className="orc-rodape">
      <span className="lanc-rot">
        {sem.nomes.length > 0 && (
          <>
            Sem limite: {listaDeNomes(sem.nomes)}, <Valor centavos={sem.gastoCentavos} /> no mês
          </>
        )}
      </span>
      {dados.orcamento.linhas.length > 0 && <span className="lanc-rot">A categoria pai soma as filhas.</span>}
    </div>
  );
}

// ---------- Mudar um limite ----------

type Vale = "todos" | "so";

interface PropsMudarLimite {
  canal: EstadoConexao;
  dados: DadosOrcamento;
  /** A categoria da linha aberta; vazia no "Pôr limite numa categoria". */
  categoriaInicial: string | null;
  hoje: string;
  aoFechar: () => void;
}

/**
 * Mudar um limite (OrcamentoEditar.dc.html): o limite e o alerta, e se vale todo mês ou só este, com
 * o gasto dos três meses antes. "Todo mês" grava o limite de todo mês, que vale em qualquer mês sem
 * limite próprio (o serviço não tem "a partir de"); se este mês tinha o dele, tira esse depois, para
 * o novo valer já. Sem categoria, é o "Pôr limite numa categoria", com a escolha no alto.
 */
function MudarLimite({ canal, dados, categoriaInicial, hoje, aoFechar }: PropsMudarLimite) {
  const { orcamento, categorias, resumo } = dados;
  const mes = orcamento.mes;
  const mascarado = usePrivacidade();
  const gravacao = useGravacao();
  const [categoriaId, setCategoriaId] = useState(categoriaInicial ?? "");
  const atual = orcamento.linhas.find((l) => l.categoriaId === categoriaId) ?? null;
  const [limite, setLimite] = useState(atual ? formatarCentavos(atual.limiteCentavos) : "");
  const [alerta, setAlerta] = useState(String(atual?.alertaPercentual ?? ALERTA_INICIAL));
  const [vale, setVale] = useState<Vale>(atual?.doMes ? "so" : "todos");
  const [aviso, setAviso] = useState<string | null>(null);
  const contexto = useContextoDaCategoria(canal, categoriaId || null, mes);
  const foco = useRef<HTMLDivElement>(null);
  useEffect(() => {
    foco.current?.closest("aside")?.querySelector<HTMLElement>("select, input:not([disabled])")?.focus();
  }, []);

  const nome = categoriaId ? (nomeDaCategoria(categorias, categoriaId) ?? "") : "";
  const gasto =
    atual?.gastoCentavos ??
    resumo.porCategoria.find((g) => g.categoriaId === categoriaId)?.gastoCentavos ??
    0;
  const lido = lerValor(limite);
  const limiteLido = lido !== null && lido >= 0 ? lido : null;
  const alertaLido = /^\d{1,3}$/.test(alerta.trim()) ? Number(alerta.trim()) : null;
  const alertaValido = alertaLido !== null && alertaLido >= 1 && alertaLido <= 100 ? alertaLido : null;
  const proximo = mesVizinho(mes, 1);
  const noMes = mesDoDia(hoje) === mes;
  const opcoesNovas = opcoesDeCategoria(categorias, "gasto").filter(
    (o) => !orcamento.linhas.some((l) => l.categoriaId === o.valor),
  );

  const salvar = (e: FormEvent) => {
    e.preventDefault();
    if (!categoriaId) return setAviso("Escolha a categoria.");
    if (limiteLido === null) return setAviso("Escreva o limite, como 450,00.");
    if (alertaValido === null) return setAviso("O alerta vai de 1% a 100% do limite.");
    setAviso(null);
    const definicao = { categoriaId, limiteCentavos: limiteLido, alertaPercentual: alertaValido };
    gravacao.gravar(async () => {
      if (vale === "so") return servico.pedir("financas.definirOrcamento", { ...definicao, mes });
      await servico.pedir("financas.definirOrcamento", { ...definicao, mes: null });
      // A linha do mês venceria a de todo mês: sai, para o limite novo valer já neste mês. Só depois
      // de o de todo mês gravar; se só esta falhar, o aviso diz o que ficou.
      if (atual?.doMes) {
        try {
          await servico.pedir("financas.removerOrcamento", { id: atual.orcamentoId });
        } catch {
          throw new RecusaDoServico(
            `o limite de todo mês foi salvo, mas o só de ${nomeDoMes(mes)} continua valendo neste mês. Salve de novo para tirá-lo.`,
          );
        }
      }
    }, aoFechar);
  };

  const situacaoNova =
    limiteLido !== null && alertaValido !== null ? situacaoCom(gasto, limiteLido, alertaValido) : null;
  const mudanca = situacaoNova ? mudancaDaSituacao(atual?.situacao ?? "ok", situacaoNova) : null;
  const opcoesVale: { valor: Vale; nome: string; nota: ReactNode }[] = [
    {
      valor: "todos",
      nome: "Todo mês",
      nota: "vale em qualquer mês sem limite próprio",
    },
    {
      valor: "so",
      nome: `Só ${nomeDoMes(mes)}`,
      nota:
        contexto === null ? (
          `${nomeDoMes(proximo)} fica como está`
        ) : contexto.limiteDoProximo === null ? (
          `${nomeDoMes(proximo)} fica sem limite`
        ) : (
          <>
            em {nomeDoMes(proximo)} volta para <Valor centavos={contexto.limiteDoProximo} />
          </>
        ),
    },
  ];

  return (
    <PainelDetalhe rotulo="Mudar um limite" alto="Orçamento · mudar um limite" aoFechar={aoFechar}>
      <form className="orc-form" onSubmit={salvar} noValidate>
        <div ref={foco} className="orc-cabeca">
          {categoriaInicial === null ? (
            <>
              <h2 className="orc-titulo">Pôr limite numa categoria</h2>
              <ListaSuspensa
                rotulo="Categoria"
                valor={categoriaId}
                opcoes={[{ valor: "", rotulo: "Escolha a categoria" }, ...opcoesNovas]}
                aoMudar={setCategoriaId}
              />
            </>
          ) : (
            <h2 className="orc-titulo">{nome}</h2>
          )}
          {atual && (
            <>
              <p className="lanc-rot">
                <Valor centavos={atual.gastoCentavos} /> de <Valor centavos={atual.limiteCentavos} /> em{" "}
                {nomeDoMes(mes)}
                {noMes && ` · ${textoDosDias(diasQueFaltam(hoje))}`}
              </p>
              <Progresso
                rotulo={`Orçamento de ${nome}`}
                valor={Math.min(atual.percentual, 100)}
                textoValor={`${atual.percentual}%`}
                tom={tomDoOrcamento(atual.situacao, atual.gastoCentavos, atual.limiteCentavos)}
              />
            </>
          )}
        </div>
        <div className="tarefas-detalhe-grade lanc-detalhe-grade">
          {mascarado && atual ? (
            <div className="tarefas-detalhe-campo">
              <span className="tarefas-detalhe-rot">Limite</span>
              <span className="lanc-detalhe-fixo">
                <Valor centavos={atual.limiteCentavos} />
              </span>
            </div>
          ) : (
            <CampoDoForm rotulo="Limite" valor={limite} aoMudar={setLimite} modo="decimal" />
          )}
          <CampoDoForm rotulo="Alerta em" valor={alerta} aoMudar={setAlerta} modo="numeric" sufixo="%" />
        </div>
        {limiteLido !== null && alertaValido !== null && (
          <p className="lanc-rot orc-frase">
            Com <Quantia centavos={limiteLido} />, o alerta vem em{" "}
            <Valor centavos={valorDoAlerta(limiteLido, alertaValido)} />
            {mudanca && nome ? `, e ${nome} ${mudanca}` : ""}.
          </p>
        )}
        <OpcoesVale opcoes={opcoesVale} valor={vale} aoMudar={setVale} />
        {categoriaId && contexto && (
          <Historico
            nome={nome}
            historico={contexto.historico}
            limite={limiteLido ?? atual?.limiteCentavos ?? 0}
          />
        )}
        {(aviso ?? gravacao.erro) && (
          <p className="lanc-erro" role="alert">
            {aviso ?? gravacao.erro}
          </p>
        )}
        <div className="tarefas-detalhe-espaco" />
        <div className="lanc-novo-rodape">
          <Botao onClick={aoFechar}>Cancelar</Botao>
          <Botao type="submit" variante="primario" disabled={gravacao.gravando}>
            {limiteLido === null ? (
              "Salvar"
            ) : vale === "so" ? (
              <>
                Salvar <Quantia centavos={limiteLido} /> só em {nomeDoMes(mes)}
              </>
            ) : (
              <>
                Salvar <Quantia centavos={limiteLido} /> para todo mês
              </>
            )}
          </Botao>
        </div>
      </form>
    </PainelDetalhe>
  );
}

/** Campo do formulário que guarda o que se digita; o Enter salva. */
function CampoDoForm({
  rotulo,
  valor,
  aoMudar,
  modo,
  sufixo,
}: {
  rotulo: string;
  valor: string;
  aoMudar: (valor: string) => void;
  modo: "decimal" | "numeric";
  sufixo?: string;
}) {
  const id = useId();
  return (
    <div className="tarefas-detalhe-campo">
      <label htmlFor={id} className="tarefas-detalhe-rot">
        {rotulo}
      </label>
      <span className="orc-campo">
        <input
          id={id}
          className="tarefas-detalhe-entrada"
          value={valor}
          inputMode={modo}
          autoComplete="off"
          maxLength={modo === "numeric" ? 3 : 20}
          onChange={(e) => aoMudar(e.target.value)}
        />
        {sufixo && (
          <span className="orc-campo-sufixo" aria-hidden="true">
            {sufixo}
          </span>
        )}
      </span>
    </div>
  );
}

const PROXIMA = new Set(["ArrowRight", "ArrowDown"]);
const ANTERIOR = new Set(["ArrowLeft", "ArrowUp"]);

/** "Vale para": as duas opções com a nota embaixo, no padrão radiogroup (setas andam e escolhem). */
function OpcoesVale({
  opcoes,
  valor,
  aoMudar,
}: {
  opcoes: readonly { valor: Vale; nome: string; nota: ReactNode }[];
  valor: Vale;
  aoMudar: (v: Vale) => void;
}) {
  const idRotulo = useId();
  const botoes = useRef<(HTMLButtonElement | null)[]>([]);
  const aoTeclar = (e: KeyboardEvent, i: number) => {
    const n = opcoes.length;
    const alvo = PROXIMA.has(e.key) ? (i + 1) % n : ANTERIOR.has(e.key) ? (i - 1 + n) % n : null;
    if (alvo === null) return;
    e.preventDefault();
    const opcao = opcoes[alvo];
    if (!opcao) return;
    botoes.current[alvo]?.focus();
    aoMudar(opcao.valor);
  };
  return (
    <div className="orc-vale-grupo" role="radiogroup" aria-labelledby={idRotulo}>
      <span id={idRotulo} className="tarefas-detalhe-rot">
        Vale para
      </span>
      {opcoes.map((o, i) => (
        <button
          key={o.valor}
          ref={(el) => {
            botoes.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={o.valor === valor}
          tabIndex={o.valor === valor ? 0 : -1}
          className="orc-vale-opcao"
          onClick={() => aoMudar(o.valor)}
          onKeyDown={(e) => aoTeclar(e, i)}
        >
          <span className="orc-vale-bola" aria-hidden="true" />
          <span className="orc-vale-textos">
            <span>{o.nome}</span>
            <span className="lanc-rot">{o.nota}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** "Transporte nos últimos meses": os três meses antes deste, com a barra contra o limite, e a média. */
function Historico({
  nome,
  historico,
  limite,
}: {
  nome: string;
  historico: readonly { mes: string; gastoCentavos: number }[];
  limite: number;
}) {
  const maior = Math.max(limite, ...historico.map((h) => h.gastoCentavos), 1);
  const media = Math.round(
    historico.reduce((s, h) => s + h.gastoCentavos, 0) / Math.max(1, historico.length),
  );
  return (
    <section className="orc-historico" aria-label="Gasto dos últimos meses">
      <span className="lanc-rot">{nome} nos últimos meses</span>
      <ul className="orc-historico-lista">
        {historico.map((h) => (
          <li key={h.mes} className="orc-historico-linha">
            <span className="orc-historico-mes">{capitalizado(nomeDoMes(h.mes))}</span>
            <span className="orc-historico-barra">
              <Progresso
                rotulo={`Gasto de ${nome} em ${nomeDoMes(h.mes)}`}
                valor={Math.round((h.gastoCentavos * 100) / maior)}
                tom="neutro"
              />
            </span>
            <Valor className="orc-historico-valor" centavos={h.gastoCentavos} />
          </li>
        ))}
      </ul>
      <span className="lanc-rot">
        Média de <Valor centavos={media} /> nos {historico.length} meses.
      </span>
    </section>
  );
}

// ---------- Remanejar ----------

/**
 * Remanejar (OrcamentoEditar.dc.html): quanto, de onde sai e para onde vai, e como os dois ficam no
 * mês, só neste mês, com desfazer. É o mesmo pedido do "Remanejar R$ 80" do painel.
 */
function Remanejar({
  dados,
  inicial,
  aoFechar,
  aoRemanejar,
}: {
  dados: DadosOrcamento;
  inicial: PedidoRemanejar | null;
  aoFechar: () => void;
  aoRemanejar: (r: Remanejado) => void;
}) {
  const { orcamento, categorias } = dados;
  const mes = orcamento.mes;
  const gravacao = useGravacao();
  const mascarado = usePrivacidade();
  // Com o modo privacidade, o valor que já veio (da fala da Tula) fica trancado; o vazio se escreve.
  const valorTrancado = mascarado && inicial !== null;
  const [valor, setValor] = useState(
    inicial ? formatarCentavos(inicial.valorCentavos, { semSimbolo: true }) : "",
  );
  const [de, setDe] = useState(inicial?.deCategoriaId ?? "");
  const [para, setPara] = useState(inicial?.paraCategoriaId ?? "");
  const [aviso, setAviso] = useState<string | null>(null);

  const linhas = linhasDaTela(orcamento, categorias).filter((l) => l.linha !== null);
  const linhaDe = (id: string) => linhas.find((l) => l.categoriaId === id) ?? null;
  const lido = lerValor(valor);
  const quantia = lido !== null && lido > 0 ? lido : null;
  const opcoesDe = linhas.map((l) => ({ valor: l.categoriaId, rotulo: l.nomeCompleto }));
  const opcoesPara = opcoesDeCategoria(categorias, "gasto").filter((o) => o.valor !== de);
  const origem = linhaDe(de);
  const destino = linhaDe(para);
  const nomePara = nomeDaCategoria(categorias, para) ?? "";
  const previa =
    quantia !== null && origem && para && para !== de
      ? previaDoRemanejar(origem.limiteCentavos, destino?.limiteCentavos ?? null, quantia)
      : null;
  const proximo = nomeDoMes(mesVizinho(mes, 1));

  const remanejar = (e: FormEvent) => {
    e.preventDefault();
    if (quantia === null) return setAviso("Escreva quanto remanejar, como 80,00.");
    if (!de) return setAviso("Escolha de onde sai.");
    if (!para || para === de) return setAviso("Escolha para onde vai.");
    setAviso(null);
    const pedido: PedidoRemanejar = {
      deCategoriaId: de,
      paraCategoriaId: para,
      mes,
      valorCentavos: quantia,
    };
    gravacao.gravar(
      () => pedirRemanejar(pedido),
      (r) => aoRemanejar({ id: r.id, pedido }),
    );
  };

  return (
    <PainelDetalhe rotulo="Remanejar entre categorias" alto="Orçamento · remanejar" aoFechar={aoFechar}>
      <form className="orc-form" onSubmit={remanejar} noValidate>
        {valorTrancado && inicial ? (
          <div className="lanc-valor-campo">
            <span className="so-leitor">Valor</span>
            <Valor className="lanc-valor-grande" centavos={inicial.valorCentavos} />
          </div>
        ) : (
          <CampoValorNovo valor={valor} aoMudar={setValor} />
        )}
        <div className="orc-pontas">
          <ListaSuspensa
            rotulo="Tira de"
            valor={de}
            opcoes={[{ valor: "", rotulo: "Escolha a categoria" }, ...opcoesDe]}
            aoMudar={setDe}
          />
          {origem && (
            <span className="lanc-rot orc-ponta-estado" data-tipo={origem.estado.tipo}>
              <TextoDoEstado estado={origem.estado} />
            </span>
          )}
          <span className="orc-seta" aria-hidden="true">
            ↓
          </span>
          <ListaSuspensa
            rotulo="Põe em"
            valor={para}
            opcoes={[{ valor: "", rotulo: "Escolha a categoria" }, ...opcoesPara]}
            aoMudar={setPara}
          />
          {para && (
            <span className="lanc-rot orc-ponta-estado" data-tipo={destino?.estado.tipo}>
              {destino ? <TextoDoEstado estado={destino.estado} /> : `sem limite em ${nomeDoMes(mes)}`}
            </span>
          )}
        </div>
        {quantia !== null && origem && previa === null && para && para !== de && (
          <p className="lanc-rot orc-tira-ate">
            {origem.nomeCompleto} tem <Quantia centavos={origem.limiteCentavos} /> de limite em{" "}
            {nomeDoMes(mes)}: dá para tirar até isso.
          </p>
        )}
        {previa && origem && (
          <section className="orc-como-fica" aria-label="Como fica">
            <span className="lanc-rot">Como fica em {nomeDoMes(mes)}</span>
            <ul className="lanc-previa">
              <li className="lanc-previa-linha">
                <span>{origem.nomeCompleto}</span>
                <span>
                  <Quantia centavos={previa.deAntes} /> → <Quantia centavos={previa.deDepois} />
                </span>
              </li>
              <li className="lanc-previa-linha">
                <span>{nomePara}</span>
                <span>
                  {previa.paraAntes === null ? "sem limite" : <Quantia centavos={previa.paraAntes} />} →{" "}
                  <Quantia centavos={previa.paraDepois} />
                </span>
              </li>
            </ul>
            <span className="lanc-rot">
              {previa.paraAntes === null
                ? `Só ${nomeDoMes(mes)} muda. Em ${proximo}, ${origem.nomeCompleto} volta ao que valia e ${nomePara} fica sem limite de novo.`
                : `Só ${nomeDoMes(mes)} muda. Em ${proximo}, os dois voltam ao que valia antes.`}
            </span>
          </section>
        )}
        {(aviso ?? gravacao.erro) && (
          <p className="lanc-erro" role="alert">
            {aviso ?? gravacao.erro}
          </p>
        )}
        <div className="tarefas-detalhe-espaco" />
        <div className="lanc-novo-rodape">
          <Botao onClick={aoFechar}>Cancelar</Botao>
          <Botao type="submit" variante="primario" disabled={gravacao.gravando}>
            {quantia === null ? (
              "Remanejar"
            ) : (
              <>
                Remanejar <Quantia centavos={quantia} />
              </>
            )}
          </Botao>
        </div>
      </form>
    </PainelDetalhe>
  );
}
