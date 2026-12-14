import {
  formatarCentavos,
  type Categoria,
  type Conta,
  type Fatura,
  type Lancamento,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { FalaAgente } from "../../componentes/FalaAgente.tsx";
import { Icone } from "../../componentes/Icone.tsx";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { chaveDoAviso, LinhaDesfazer, useAvisoDesfazer } from "../../janelas/painel/Dia.tsx";
import { servico } from "../../servico/conexao.ts";
import type { Destino } from "../areas.ts";
import { diasEntre } from "../dia.ts";
import { Pagina } from "../Pagina.tsx";
import { ListaSuspensa, useGravacao } from "../tarefas/PecasDetalhe.tsx";
import type { Leitura } from "../leitura.ts";
import {
  cobra,
  diaComBarra,
  diaDaFatura,
  estadoNaTela,
  limiteDoCartao,
  NOME_DO_TIPO,
  podePagar,
  quantiaDaFatura,
  semanaDoDia,
  separarFaturas,
  useFatura,
  usePagamentos,
  type DadosFatura,
  type EstadoNaTela,
  type FaturasDoCartao,
  type PagamentoDaFatura,
} from "./contas.ts";
import {
  DESFAZER_APAGAR_MS,
  diaEMes,
  mesVizinho,
  nomeDaCategoria,
  nomeDoMes,
  plural,
} from "./lancamentos.ts";

interface PropsFatura {
  canal: EstadoConexao;
  cartao: Conta;
  /** As faturas do cartão, da mais nova para a mais antiga. */
  faturas: readonly Fatura[];
  contas: readonly Conta[];
  hoje: string;
  ir: (destino: Destino) => void;
  /** Volta à lista de contas e cartões (o "Contas e cartões" do alto, ou Esc). */
  aoVoltar: () => void;
  /** Volta à lista com o cartão aberto no detalhe. */
  aoEditar: () => void;
}

const capitalizar = (texto: string) => `${texto.charAt(0).toUpperCase()}${texto.slice(1)}`;

/** A fatura que abre: a mais antiga a pagar, a aberta, ou a mais nova da lista. */
const faturaInicial = (f: FaturasDoCartao) => f.aPagar[0] ?? f.aberta ?? f.lista[0] ?? null;

/**
 * A fatura do cartão (FaturaCartao.dc.html): o que está aberto, o limite disponível e a conta que
 * paga; a fatura escolhida com os lançamentos e o total; a coluna das faturas (a aberta, as a pagar,
 * as pagas) e o que já está marcado nas próximas. A fatura a pagar tem "Pagar fatura", que registra
 * o pagamento feito no banco como transferência da conta que paga (o Moductus nunca paga nada), com
 * "Desfazer".
 */
export function FaturaCartao({ canal, cartao, faturas, contas, hoje, ir, aoVoltar, aoEditar }: PropsFatura) {
  const separadas = separarFaturas(faturas);
  const [escolhida, setEscolhida] = useState<string | null>(() => faturaInicial(separadas)?.id ?? null);
  const fatura = separadas.lista.find((f) => f.id === escolhida) ?? faturaInicial(separadas);
  const leitura = useFatura(canal, fatura);
  const pagamentos = usePagamentos(canal, faturas);
  const [aviso, setAviso] = useAvisoDesfazer();
  // A fatura do último "Desfazer" do pagamento: a linha fica no pagamento dela.
  const [paga, setPaga] = useState<string | null>(null);
  const listaFaturas = useRef<HTMLDivElement>(null);

  // A fatura abre com o foco na escolhida, na coluna das faturas.
  useEffect(() => {
    listaFaturas.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  }, []);

  const aoTeclar = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();
    aoVoltar();
  };

  const pagadora = contas.find((c) => c.id === cartao.contaPagamentoId && podePagar(c, cartao)) ?? null;
  const limite = limiteDoCartao(cartao, separadas);
  const totais: { rotulo: string; valor: ReactNode; nota: ReactNode }[] = [
    {
      rotulo: "Fatura aberta",
      valor: (
        <Valor centavos={separadas.aberta ? quantiaDaFatura(separadas.aberta) : 0} moeda={cartao.moeda} />
      ),
      nota: separadas.aberta
        ? `${nomeDoMes(separadas.aberta.mesReferencia)} · fecha ${diaDaFatura(separadas.aberta.fechaEm)}`
        : "nenhuma compra no ciclo",
    },
  ];
  if (limite) {
    totais.push({
      rotulo: "Limite disponível",
      valor: <Valor centavos={limite.disponivelCentavos} moeda={cartao.moeda} />,
      nota: (
        <>
          de <Valor centavos={limite.limiteCentavos} moeda={cartao.moeda} />, com as parcelas futuras
        </>
      ),
    });
  }
  totais.push({
    rotulo: "Paga com",
    valor: pagadora ? <TextoSensivel>{pagadora.nome}</TextoSensivel> : "Escolher ao pagar",
    nota: pagadora ? (
      <>
        {NOME_DO_TIPO[pagadora.tipo].toLowerCase()} ·{" "}
        <Valor centavos={pagadora.saldoCentavos} moeda={pagadora.moeda} />
      </>
    ) : (
      "nenhuma conta escolhida no cartão"
    ),
  });

  return (
    <div className="lanc-conteudo" onKeyDown={aoTeclar}>
      <Pagina
        titulo={<TextoSensivel>{cartao.nome}</TextoSensivel>}
        rotulo={
          <>
            Finanças ·{" "}
            <button type="button" className="contas-voltar" aria-keyshortcuts="Escape" onClick={aoVoltar}>
              Contas e cartões
            </button>
          </>
        }
        acao={<Botao onClick={aoEditar}>Editar cartão</Botao>}
      >
        <div className="lanc-corpo">
          <div className="lanc-totais">
            {totais.map((t) => (
              <section key={t.rotulo} className="lanc-total" aria-label={t.rotulo}>
                <span className="lanc-rot">{t.rotulo}</span>
                <span className="lanc-total-valor">{t.valor}</span>
                <span className="lanc-rot lanc-total-nota">{t.nota}</span>
              </section>
            ))}
          </div>
          <div className="fatura-corpo">
            <div className="fatura-principal">
              {fatura ? (
                <FaturaEscolhida
                  key={fatura.id}
                  fatura={fatura}
                  cartao={cartao}
                  contas={contas}
                  hoje={hoje}
                  leitura={leitura}
                  pagamento={pagamentos.get(fatura.id) ?? null}
                  desfazer={
                    aviso && paga === fatura.id ? (
                      <LinhaDesfazer
                        key={chaveDoAviso(aviso)}
                        aviso={aviso}
                        aoAcabar={() => setAviso(null)}
                      />
                    ) : null
                  }
                  aoPagar={(f) => {
                    setPaga(f.id);
                    setAviso({
                      texto: `Fatura de ${nomeDoMes(f.mesReferencia)} paga.`,
                      desfazer: () => servico.pedir("financas.desfazerPagamento", { id: f.id }),
                      ate: Date.now() + DESFAZER_APAGAR_MS,
                    });
                  }}
                  aoLancamentos={() => ir({ area: "financas", secao: "lancamentos" })}
                />
              ) : (
                <p className="lanc-rot">Este cartão ainda não tem fatura: ela nasce com a primeira compra.</p>
              )}
            </div>
            <ColunaFaturas
              ref={listaFaturas}
              separadas={separadas}
              escolhida={fatura?.id ?? null}
              cartao={cartao}
              contas={contas}
              pagamentos={pagamentos}
              aoEscolher={setEscolhida}
            />
          </div>
        </div>
      </Pagina>
    </div>
  );
}

interface PropsEscolhida {
  fatura: Fatura;
  cartao: Conta;
  contas: readonly Conta[];
  hoje: string;
  leitura: Leitura<DadosFatura>;
  /** O pagamento da paga, quando chegou. */
  pagamento: PagamentoDaFatura | null;
  desfazer: ReactNode;
  aoPagar: (fatura: Fatura) => void;
  aoLancamentos: () => void;
}

/** A fatura escolhida: o estado, o pagamento (a pagar ou feito) e os lançamentos com o total. */
function FaturaEscolhida({
  fatura,
  cartao,
  contas,
  hoje,
  leitura,
  pagamento,
  desfazer,
  aoPagar,
  aoLancamentos,
}: PropsEscolhida) {
  const idTitulo = useId();
  const contaDoPagamento = pagamento?.saida
    ? contas.find((c) => c.id === pagamento.saida?.contaId)
    : undefined;
  const mes = nomeDoMes(fatura.mesReferencia);
  let datas: ReactNode;
  if (fatura.estado === "aberta") {
    datas = `fecha ${diaDaFatura(fatura.fechaEm)} · vence ${diaDaFatura(fatura.venceEm)}`;
  } else if (fatura.estado === "paga" && pagamento) {
    datas = (
      <>
        paga {pagamento.entrada.data === hoje ? "hoje" : `em ${diaComBarra(pagamento.entrada.data)}`}
        {contaDoPagamento && (
          <>
            , com a <TextoSensivel>{contaDoPagamento.nome}</TextoSensivel>
          </>
        )}{" "}
        · fechou {diaDaFatura(fatura.fechaEm)}
      </>
    );
  } else if (fatura.estado === "fechada" && !cobra(fatura)) {
    datas = `fechou ${diaDaFatura(fatura.fechaEm)} · nada a pagar`;
  } else {
    datas = `fechou ${diaDaFatura(fatura.fechaEm)} · vence ${diaDaFatura(fatura.venceEm)}`;
  }
  return (
    <section className="fatura-escolhida" aria-labelledby={idTitulo}>
      <div className="fatura-cabeca">
        <h2 id={idTitulo} className="fatura-titulo">
          Fatura de {mes}
        </h2>
        <EstadoDaFatura fatura={fatura} />
        <span className="lanc-rot fatura-datas">{datas}</span>
      </div>
      {cobra(fatura) && (
        <PagarFatura
          key={fatura.id}
          fatura={fatura}
          cartao={cartao}
          contas={contas}
          hoje={hoje}
          aoPagar={aoPagar}
        />
      )}
      {fatura.estado === "paga" && pagamento && (
        <Pagamento
          pagamento={pagamento}
          cartao={cartao}
          conta={contaDoPagamento ?? null}
          desfazer={desfazer}
          aoLancamentos={aoLancamentos}
        />
      )}
      <ListaDaFatura fatura={fatura} moeda={cartao.moeda} hoje={hoje} leitura={leitura} />
    </section>
  );
}

const ROTULO_DO_ESTADO: Record<EstadoNaTela, string> = {
  aberta: "aberta",
  aPagar: "a pagar",
  fechada: "fechada",
  paga: "paga",
};

function EstadoDaFatura({ fatura }: { fatura: Fatura }) {
  const estado = estadoNaTela(fatura);
  return (
    <span className="fatura-estado" data-estado={estado}>
      <span className="fatura-ponto" aria-hidden="true" />
      {ROTULO_DO_ESTADO[estado]}
    </span>
  );
}

/** "vence quarta", "vence hoje", "venceu qui 10 dez": o vencimento na fala da Tula. */
function vencimento(venceEm: string, hoje: string): string {
  const dias = diasEntre(hoje, venceEm);
  if (dias === 0) return "vence hoje";
  if (dias < 0) return `venceu ${diaDaFatura(venceEm)}`;
  return dias < 7 ? `vence ${semanaDoDia(venceEm)}` : `vence ${diaDaFatura(venceEm)}`;
}

/**
 * A fatura a pagar: a Tula diz quanto, quando vence e como fica a conta que paga; "Pagar fatura"
 * abre o pagamento no lugar, com a conta de onde saiu e o dia, e registra a transferência.
 */
function PagarFatura({
  fatura,
  cartao,
  contas,
  hoje,
  aoPagar,
}: {
  fatura: Fatura;
  cartao: Conta;
  contas: readonly Conta[];
  hoje: string;
  aoPagar: (fatura: Fatura) => void;
}) {
  const mascarado = usePrivacidade();
  const gravacao = useGravacao();
  const pagadoras = contas.filter((c) => podePagar(c, cartao));
  const padrao = pagadoras.find((c) => c.id === cartao.contaPagamentoId) ?? pagadoras[0] ?? null;
  const [aberto, setAberto] = useState(false);
  const [contaId, setContaId] = useState(padrao?.id ?? "");
  const [data, setData] = useState(hoje);
  const [aviso, setAviso] = useState<string | null>(null);
  const idData = useId();
  const quantia = quantiaDaFatura(fatura);
  const conta = pagadoras.find((c) => c.id === contaId) ?? null;
  const quemPaga = conta ?? padrao;

  const pagar = (e: FormEvent) => {
    e.preventDefault();
    setAviso(null);
    if (conta === null) return setAviso("Escolha a conta de onde saiu o pagamento.");
    if (data === "") return setAviso("Escolha o dia do pagamento.");
    gravacao.gravar(
      () => servico.pedir("financas.pagarFatura", { id: fatura.id, contaPagamentoId: conta.id, data }),
      (f) => {
        setAberto(false);
        aoPagar(f);
      },
    );
  };

  const fala = (
    <>
      A fatura de <Valor centavos={quantia} moeda={cartao.moeda} /> {vencimento(fatura.venceEm, hoje)}.
      {quemPaga &&
        (quemPaga.saldoCentavos >= quantia ? (
          <>
            {" "}
            A <TextoSensivel>{quemPaga.nome}</TextoSensivel> cobre e fica com{" "}
            <Valor centavos={quemPaga.saldoCentavos - quantia} moeda={quemPaga.moeda} />.
          </>
        ) : (
          <>
            {" "}
            Na <TextoSensivel>{quemPaga.nome}</TextoSensivel> há{" "}
            <Valor centavos={quemPaga.saldoCentavos} moeda={quemPaga.moeda} />.
          </>
        ))}
    </>
  );

  if (!aberto) {
    return (
      <div className="fatura-pagar">
        <FalaAgente
          agente="tula"
          tamanho="aviso"
          acao={
            <Botao variante="primario" tamanho="pequeno" onClick={() => setAberto(true)}>
              Pagar fatura
            </Botao>
          }
        >
          {fala}
        </FalaAgente>
      </div>
    );
  }
  return (
    <form
      className="fatura-pagar fatura-pagar-aberto"
      aria-label="Pagar fatura"
      onSubmit={pagar}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          setAberto(false);
        }
      }}
      noValidate
    >
      <h3 className="fatura-pagar-titulo">
        Pagar <Valor centavos={quantia} moeda={cartao.moeda} /> da fatura de {nomeDoMes(fatura.mesReferencia)}
      </h3>
      {pagadoras.length === 0 ? (
        <p className="lanc-rot">
          Nenhuma conta em {cartao.moeda} para registrar o pagamento. Cadastre a conta em Contas e cartões.
        </p>
      ) : (
        <div className="tarefas-detalhe-grade">
          <ListaSuspensa
            rotulo="Sai de"
            valor={contaId}
            opcoes={pagadoras.map((c) => ({
              valor: c.id,
              rotulo: mascarado ? NOME_DO_TIPO[c.tipo] : `${c.nome} · saldo ${textoDoSaldo(c)}`,
            }))}
            aoMudar={setContaId}
          />
          <div className="tarefas-detalhe-campo">
            <label htmlFor={idData} className="tarefas-detalhe-rot">
              Data
            </label>
            <input
              id={idData}
              type="date"
              className="tarefas-detalhe-entrada"
              data-tipo="date"
              value={data}
              onChange={(e) => setData(e.target.value)}
            />
          </div>
        </div>
      )}
      {conta && (
        <p className="lanc-rot">
          Vira uma transferência da <TextoSensivel>{conta.nome}</TextoSensivel> para o cartão, fora das saídas
          do mês: cada compra já contou quando foi feita.
        </p>
      )}
      {(aviso ?? gravacao.erro) && (
        <p className="lanc-erro" role="alert">
          {aviso ?? gravacao.erro}
        </p>
      )}
      <div className="fatura-pagar-rodape">
        <span className="lanc-rot">Dá para desfazer.</span>
        <Botao tamanho="pequeno" onClick={() => setAberto(false)}>
          Agora não
        </Botao>
        <Botao
          type="submit"
          variante="primario"
          tamanho="pequeno"
          disabled={gravacao.gravando || pagadoras.length === 0}
        >
          Pagar <Valor centavos={quantia} moeda={cartao.moeda} />
        </Botao>
      </div>
    </form>
  );
}

/** O saldo na opção da lista "Sai de": a lista nativa só mostra texto, pelo formatador do contrato. */
const textoDoSaldo = (c: Conta): string => formatarCentavos(c.saldoCentavos, { moeda: c.moeda });

/**
 * O pagamento feito: o lado que saiu da conta e o que entrou no cartão, o saldo da conta agora e,
 * logo depois de pagar, o "Desfazer".
 */
function Pagamento({
  pagamento,
  cartao,
  conta,
  desfazer,
  aoLancamentos,
}: {
  pagamento: PagamentoDaFatura;
  cartao: Conta;
  conta: Conta | null;
  desfazer: ReactNode;
  aoLancamentos: () => void;
}) {
  const lado = (rotulo: string, nome: string, item: Lancamento | null, entrada: boolean) => (
    <div className="lanc-lado">
      <span className="lanc-lado-texto">
        <span className="lanc-rot">{rotulo}</span>
        <TextoSensivel className="lanc-lado-conta">{nome}</TextoSensivel>
      </span>
      {item && <Valor centavos={item.valorCentavos} moeda={item.moeda} sinal={entrada} />}
    </div>
  );
  return (
    <section className="fatura-pagamento" aria-label="Pagamento da fatura">
      <div className="lanc-lados">
        {lado("Saiu de", conta?.nome ?? "Conta", pagamento.saida, false)}
        <span className="lanc-lados-seta" aria-hidden="true">
          <Icone nome="transferencia" tamanho={14} />
        </span>
        {lado("Entrou em", cartao.nome, pagamento.entrada, true)}
      </div>
      {conta && (
        <div className="fatura-pagamento-saldo">
          <span className="lanc-rot">
            Saldo da <TextoSensivel>{conta.nome}</TextoSensivel> agora
          </span>
          <Valor centavos={conta.saldoCentavos} moeda={conta.moeda} />
        </div>
      )}
      <div className="fatura-pagamento-acoes">
        <Botao tamanho="pequeno" onClick={aoLancamentos}>
          Ver em Lançamentos
        </Botao>
        <span className="lanc-rot">
          A transferência fica em Lançamentos, nas duas contas, fora das entradas e saídas do mês.
        </span>
      </div>
      {desfazer}
    </section>
  );
}

/** Os lançamentos da fatura, do mais novo para o mais antigo, com o total dela. */
function ListaDaFatura({
  fatura,
  moeda,
  hoje,
  leitura,
}: {
  fatura: Fatura;
  moeda: string;
  hoje: string;
  leitura: Leitura<DadosFatura>;
}) {
  if (leitura.estado === "esperando") {
    return (
      <p className="lanc-rot" role="status">
        Abrindo a fatura…
      </p>
    );
  }
  if (leitura.estado === "falhou") {
    return (
      <div className="fatura-falhou" role="alert">
        <span className="lanc-rot">Não consegui abrir os lançamentos da fatura. Nada foi perdido.</span>
        <Botao tamanho="pequeno" onClick={leitura.tentarDeNovo}>
          Tentar de novo
        </Botao>
      </div>
    );
  }
  const { lancamentos, categorias } = leitura.dados;
  const faltam = diasEntre(hoje, fatura.fechaEm);
  const contagem =
    fatura.estado === "aberta"
      ? `${plural(lancamentos.length, "lançamento", "lançamentos")} até agora${faltam > 0 ? ` · fecha em ${plural(faltam, "dia", "dias")}` : ""}`
      : plural(lancamentos.length, "lançamento", "lançamentos");
  return (
    <>
      {lancamentos.length === 0 ? (
        <p className="lanc-rot">Nenhuma compra nesta fatura.</p>
      ) : (
        <ul className="fatura-linhas">
          {lancamentos.map((l) => (
            <LinhaDaFatura key={l.id} lancamento={l} categorias={categorias} />
          ))}
        </ul>
      )}
      <div className="fatura-rodape">
        <span className="lanc-rot">{contagem}</span>
        <span className="fatura-total">
          <span className="lanc-rot">Total</span>
          <Valor className="fatura-total-valor" centavos={quantiaDaFatura(fatura)} moeda={moeda} />
        </span>
      </div>
      {fatura.estado === "aberta" && (
        <p className="lanc-rot">
          Compra a partir de {diaDaFatura(fatura.fechaEm)} já cai na fatura de{" "}
          {nomeDoMes(mesVizinho(fatura.mesReferencia, 1))}.
        </p>
      )}
    </>
  );
}

function LinhaDaFatura({
  lancamento: l,
  categorias,
}: {
  lancamento: Lancamento;
  categorias: readonly Categoria[];
}) {
  const categoria = nomeDaCategoria(categorias, l.categoriaId);
  return (
    <li className="fatura-linha">
      <span className="fatura-dia">{diaEMes(l.data)}</span>
      <span className="fatura-texto">
        <span className="fatura-descricao">
          <TextoSensivel>{l.descricao}</TextoSensivel>
          {l.parcelaNumero !== null && l.parcelaTotal !== null && (
            <span className="lanc-parcela">
              <span aria-hidden="true">{`${l.parcelaNumero}/${l.parcelaTotal}`}</span>
              <span className="so-leitor">{`parcela ${l.parcelaNumero} de ${l.parcelaTotal}`}</span>
            </span>
          )}
        </span>
      </span>
      <span className="fatura-categoria">
        {categoria !== null ? (
          <span className="lanc-categoria-nome">{categoria}</span>
        ) : (
          <span className="lanc-sem-categoria">sem categoria</span>
        )}
      </span>
      <Valor className="fatura-valor" centavos={-l.valorCentavos} moeda={l.moeda} />
    </li>
  );
}

interface PropsColuna {
  ref: Ref<HTMLDivElement>;
  separadas: FaturasDoCartao;
  escolhida: string | null;
  cartao: Conta;
  contas: readonly Conta[];
  pagamentos: ReadonlyMap<string, PagamentoDaFatura>;
  aoEscolher: (id: string) => void;
}

/** A coluna "Faturas": a aberta, as a pagar e as pagas; ↑ e ↓ andam, Enter mostra a escolhida. */
function ColunaFaturas({ ref, separadas, escolhida, cartao, contas, pagamentos, aoEscolher }: PropsColuna) {
  const idTitulo = useId();
  const aoTeclar = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const botoes = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(".fatura-item")];
    const atual = botoes.indexOf(document.activeElement as HTMLButtonElement);
    if (atual < 0) return;
    e.preventDefault();
    botoes[Math.min(botoes.length - 1, Math.max(0, atual + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };
  const primeira = separadas.proximas[0];
  const ultima = separadas.proximas.at(-1);
  const proximasCentavos = separadas.proximas.reduce((soma, f) => soma + quantiaDaFatura(f), 0);
  return (
    <aside className="fatura-coluna" aria-labelledby={idTitulo}>
      <h2 id={idTitulo} className="fatura-coluna-titulo">
        Faturas
      </h2>
      <div className="fatura-itens" ref={ref} onKeyDown={aoTeclar}>
        {separadas.lista.map((f) => (
          <ItemFatura
            key={f.id}
            fatura={f}
            escolhida={f.id === escolhida}
            cartao={cartao}
            contas={contas}
            pagamento={pagamentos.get(f.id) ?? null}
            aoEscolher={() => aoEscolher(f.id)}
          />
        ))}
      </div>
      {primeira && ultima && (
        <section className="fatura-proximas" aria-label="Já marcado nas próximas">
          <span className="fatura-proximas-titulo">Já marcado nas próximas</span>
          <span className="lanc-rot">
            {plural(separadas.proximas.length, "fatura", "faturas")}
            {primeira === ultima
              ? `, ${nomeDoMes(primeira.mesReferencia)}`
              : `, de ${nomeDoMes(primeira.mesReferencia)} a ${nomeDoMes(ultima.mesReferencia)}`}
            : <Valor centavos={proximasCentavos} moeda={cartao.moeda} /> em parcelas e compras já lançadas.
          </span>
        </section>
      )}
    </aside>
  );
}

function ItemFatura({
  fatura,
  escolhida,
  cartao,
  contas,
  pagamento,
  aoEscolher,
}: {
  fatura: Fatura;
  escolhida: boolean;
  cartao: Conta;
  contas: readonly Conta[];
  pagamento: PagamentoDaFatura | null;
  aoEscolher: () => void;
}) {
  let nota: ReactNode;
  if (fatura.estado === "aberta") nota = `fecha ${diaDaFatura(fatura.fechaEm)}`;
  else if (fatura.estado === "fechada") {
    nota = cobra(fatura) ? `vence ${diaDaFatura(fatura.venceEm)}` : `fechou ${diaDaFatura(fatura.fechaEm)}`;
  } else {
    const conta = pagamento?.saida ? contas.find((c) => c.id === pagamento.saida?.contaId) : undefined;
    nota = pagamento ? (
      <>
        em {diaComBarra(pagamento.entrada.data)}
        {conta && (
          <>
            , com a <TextoSensivel>{conta.nome}</TextoSensivel>
          </>
        )}
      </>
    ) : null;
  }
  return (
    <button type="button" className="fatura-item" aria-pressed={escolhida} onClick={aoEscolher}>
      <span className="fatura-item-linha">
        <span className="fatura-item-mes">{capitalizar(nomeDoMes(fatura.mesReferencia))}</span>
        <Valor className="fatura-item-valor" centavos={quantiaDaFatura(fatura)} moeda={cartao.moeda} />
      </span>
      <span className="fatura-item-linha">
        <EstadoDaFatura fatura={fatura} />
        {nota && <span className="fatura-item-nota">{nota}</span>}
      </span>
    </button>
  );
}
