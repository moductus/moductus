import {
  formatarCentavos,
  lerValor,
  type Divida,
  type Lancamento,
  type MovimentoPlano,
  type PagamentoDivida,
  type Plano,
  type Simulacao,
  type TipoDivida,
} from "@moductus/contrato";
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { Cartao } from "../../componentes/Cartao.tsx";
import { FalaAgente } from "../../componentes/FalaAgente.tsx";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { Progresso } from "../../componentes/Progresso.tsx";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { chaveDoAviso, LinhaDesfazer, useAvisoDesfazer } from "../../janelas/painel/Dia.tsx";
import { useServico } from "../../nativo/eventos.ts";
import { servico, useCanal } from "../../servico/conexao.ts";
import { hojeNoFuso } from "../dia.ts";
import { LeituraPendente } from "../FaixaNuno.tsx";
import { EstadoVazio, Pagina } from "../Pagina.tsx";
import { ListaSuspensa, PainelDetalhe, useGravacao } from "../tarefas/PecasDetalhe.tsx";
import { useAgora } from "../tempo.ts";
import {
  candidatosDoPagamento,
  contasEmReal,
  diaBarraMes,
  diaMesAno,
  ESTRATEGIAS,
  estaQuitada,
  EXTRA_INICIAL_CENTAVOS,
  falaDaSimulacao,
  formatarJuros,
  haQueSimular,
  jurosAMenos,
  lerDiaDeVencimento,
  lerJuros,
  lerParcelas,
  linhaDoCredor,
  mesCurto,
  NOME_DA_ESTRATEGIA,
  notaDasDividas,
  notaDosPlanos,
  percentualDoPlano,
  terminaEm,
  TIPOS_DE_DIVIDA,
  totaisDasDividas,
  totaisDosPlanos,
  useDividas,
  useSimulacao,
  type DadosDividas,
  type EstadoSimulacao,
} from "./dividas.ts";
import { DESFAZER_APAGAR_MS, nomeDoMes, useFuso, type Opcao } from "./lancamentos.ts";
import { diaDaRecorrente } from "./recorrentes.ts";
import "./DividasPlanos.css";

type Aberto =
  | { tipo: "divida"; id: string }
  | { tipo: "plano"; id: string }
  | { tipo: "novaDivida" }
  | { tipo: "novoPlano" };

/** O que a Tula diz sobre a dívida sem taxa (o quadro, embaixo da nova dívida). */
const SEM_TAXA =
  "A taxa está no contrato ou na fatura. Sem ela, a dívida entra na lista, mas fica fora do custo total e da simulação.";
const NAO_MEXE = "Plano não mexe em dinheiro: a Tula acompanha o que você registra como guardado.";
const PAUSAR_NOTA = "Sai do briefing e dos avisos da Tula. O que já foi guardado continua no plano.";

/** Partes de uma linha separadas por " · ", como no quadro. */
function comPontos(partes: readonly ReactNode[]): ReactNode {
  return partes.map((parte, i) => (
    <Fragment key={i}>
      {i > 0 && " · "}
      {parte}
    </Fragment>
  ));
}

/** O foco vai ao primeiro campo do painel quando ele abre: o Esc fecha de dentro dele. */
function useFocoAoAbrir<T extends HTMLElement>() {
  const dentro = useRef<T>(null);
  useEffect(() => {
    dentro.current
      ?.querySelector<HTMLElement>(
        "input:not([disabled]), select:not([disabled]), textarea, button:not([disabled])",
      )
      ?.focus();
  }, []);
  return dentro;
}

/**
 * Depois de um "Desfazer", o botão some com o foco nele: o foco vai ao elemento `[data-estavel]` do
 * painel assim que ele existir (a dívida reaberta só volta à tela com a leitura nova).
 */
function useFocoDepoisDeDesfazer(dentro: RefObject<HTMLElement | null>) {
  const pendente = useRef(false);
  useEffect(() => {
    if (!pendente.current) return;
    const ativo = document.activeElement;
    if (ativo && ativo !== document.body && dentro.current?.contains(ativo)) {
      pendente.current = false;
      return;
    }
    const alvo = dentro.current?.querySelector<HTMLElement>("[data-estavel]");
    if (!alvo) return;
    pendente.current = false;
    alvo.focus();
  });
  return () => {
    pendente.current = true;
  };
}

const linhaDaDivida = (id: string) =>
  document.querySelector<HTMLElement>(`[data-divida="${CSS.escape(id)}"] .dvp-abrir`);
const acaoDoPlano = (id: string) =>
  document.querySelector<HTMLElement>(`[data-plano="${CSS.escape(id)}"] .dvp-plano-acao`);

/**
 * Finanças · Dívidas e planos (DividaPlano.dc.html): o que você deve, com o saldo, os juros que faltam e
 * o término; a simulação da quitação com o valor a mais por mês, as duas estratégias lado a lado e a
 * recomendada pela Tula; os planos com o guardado e o aporte sugerido. Ao lado, a nova dívida, o
 * pagamento da parcela (ligado ao extrato ou lançado), quitar, o novo plano e guardar, com pausar.
 * Toda conta vem do serviço; a Tula organiza e calcula, nunca paga nem move dinheiro.
 */
export function DividasPlanos() {
  const canal = useCanal(useServico({ silencioso: true }));
  const agora = useAgora();
  const fuso = useFuso(canal);
  const hoje = hojeNoFuso(agora, fuso);
  const leitura = useDividas(canal);
  const dados = leitura.estado === "pronta" ? leitura.dados : leitura.ultimos;
  const [extra, setExtra] = useState(EXTRA_INICIAL_CENTAVOS);
  const simulacao = useSimulacao(canal, extra, dados ? haQueSimular(dados.dividas) : false, leitura.versao);
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const quemAbriu = useRef<HTMLElement | null>(null);
  const devolverFoco = useRef(false);
  const ultimoAberto = useRef<Aberto | null>(null);

  // Ao fechar, o foco volta a quem abriu; se ele saiu da tela, à linha da dívida ou ao plano aberto
  // por último, ou ao "Nova dívida".
  useEffect(() => {
    if (aberto !== null || !devolverFoco.current) return;
    devolverFoco.current = false;
    const alvo = quemAbriu.current;
    const ultimo = ultimoAberto.current;
    quemAbriu.current = null;
    ultimoAberto.current = null;
    if (alvo?.isConnected) return alvo.focus();
    (
      (ultimo?.tipo === "divida" ? linhaDaDivida(ultimo.id) : null) ??
      (ultimo?.tipo === "plano" ? acaoDoPlano(ultimo.id) : null) ??
      document.querySelector<HTMLElement>(".dvp-nova-divida")
    )?.focus();
  }, [aberto]);

  const abrir = (a: Aberto) => {
    if (
      aberto === null &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
    )
      quemAbriu.current = document.activeElement;
    ultimoAberto.current = a;
    setAberto(a);
  };
  const fechar = () => {
    devolverFoco.current = true;
    setAberto(null);
  };

  const ultimaSimulacao =
    simulacao.estado === "pronta"
      ? simulacao.simulacao
      : simulacao.estado === "esperando"
        ? simulacao.ultima
        : null;

  const acoes = (
    <div className="dvp-acoes">
      <Botao onClick={() => abrir({ tipo: "novoPlano" })} disabled={!dados}>
        Novo plano
      </Botao>
      <Botao
        variante="primario"
        className="dvp-nova-divida"
        onClick={() => abrir({ tipo: "novaDivida" })}
        disabled={!dados}
      >
        Nova dívida
      </Botao>
    </div>
  );

  let corpo: ReactNode;
  if (leitura.estado !== "pronta") {
    corpo = (
      <LeituraPendente
        agente="tula"
        oQue="as suas dívidas e planos"
        tentarDeNovo={leitura.estado === "falhou" ? leitura.tentarDeNovo : undefined}
      />
    );
  } else if (leitura.dados.dividas.length === 0 && leitura.dados.planos.length === 0) {
    corpo = (
      <EstadoVazio
        agentes={["tula"]}
        titulo="Nenhuma dívida nem plano ainda"
        texto="Cadastre o que você deve, com o saldo e os juros, para ver quando acaba e quanto custa; ou um plano, para acompanhar o que está juntando. A Tula organiza e calcula; nunca paga nada."
        acoes={
          <>
            <Botao variante="primario" onClick={() => abrir({ tipo: "novaDivida" })}>
              Nova dívida
            </Botao>
            <Botao onClick={() => abrir({ tipo: "novoPlano" })}>Novo plano</Botao>
          </>
        }
      />
    );
  } else {
    const { dividas, planos } = leitura.dados;
    corpo = (
      <>
        <Numeros dados={leitura.dados} simulacao={ultimaSimulacao} />
        <div className="dvp-colunas">
          <div className="dvp-principal">
            <ListaDividas
              dividas={dividas}
              simulacao={ultimaSimulacao}
              hoje={hoje}
              aberta={aberto?.tipo === "divida" ? aberto.id : null}
              aoAbrir={(id) => abrir({ tipo: "divida", id })}
            />
            {dividas.some((d) => !estaQuitada(d)) && (
              <SimularQuitacao dividas={dividas} simulacao={simulacao} extra={extra} aoSimular={setExtra} />
            )}
          </div>
          <ListaPlanos
            dados={leitura.dados}
            planos={planos}
            aberto={aberto?.tipo === "plano" ? aberto.id : null}
            aoAbrir={(id) => abrir({ tipo: "plano", id })}
          />
        </div>
      </>
    );
  }

  const divida =
    aberto?.tipo === "divida" && dados ? dados.dividas.find((d) => d.id === aberto.id) : undefined;
  const plano = aberto?.tipo === "plano" && dados ? dados.planos.find((p) => p.id === aberto.id) : undefined;
  // O que estava aberto saiu (apagado em outra janela): o detalhe fecha.
  if (leitura.estado === "pronta" && aberto?.tipo === "divida" && !divida) setAberto(null);
  if (leitura.estado === "pronta" && aberto?.tipo === "plano" && !plano) setAberto(null);

  return (
    <>
      <div className="dvp-conteudo" data-com-detalhe={aberto !== null || undefined}>
        <Pagina
          titulo="Dívidas e planos"
          rotulo="Finanças · o que você deve e o que está juntando"
          acao={acoes}
        >
          <div className="dvp-corpo">{corpo}</div>
        </Pagina>
      </div>
      {divida && dados && (
        <DetalheDivida
          key={divida.id}
          divida={divida}
          dados={dados}
          hoje={hoje}
          versao={leitura.versao}
          aoFechar={fechar}
        />
      )}
      {plano && dados && (
        <DetalhePlano
          key={plano.id}
          plano={plano}
          dados={dados}
          hoje={hoje}
          versao={leitura.versao}
          aoFechar={fechar}
        />
      )}
      {aberto?.tipo === "novaDivida" && <NovaDivida hoje={hoje} aoCriar={fechar} aoFechar={fechar} />}
      {aberto?.tipo === "novoPlano" && dados && (
        <NovoPlano dados={dados} hoje={hoje} aoCriar={fechar} aoFechar={fechar} />
      )}
    </>
  );
}

// ---------- O alto ----------

function Numeros({ dados, simulacao }: { dados: DadosDividas; simulacao: Simulacao | null }) {
  const dividas = totaisDasDividas(dados.dividas);
  const planos = totaisDosPlanos(dados.planos);
  const numeros: { rotulo: string; valor: ReactNode; nota: ReactNode }[] = [
    {
      rotulo: "Em dívidas",
      valor: <Valor centavos={dividas.saldoCentavos} />,
      nota: notaDasDividas(dividas),
    },
  ];
  if (simulacao) {
    numeros.push({
      rotulo: "Juros até quitar",
      valor: <Valor centavos={simulacao.semExtra.jurosPagosCentavos} />,
      nota: `só com as parcelas · até ${mesCurto(simulacao.semExtra.terminaEm)}`,
    });
  }
  numeros.push({
    rotulo: "Guardado nos planos",
    valor: <Valor centavos={planos.guardadoCentavos} />,
    nota: dados.planos.length === 0 ? "nenhum plano ainda" : notaDosPlanos(planos),
  });
  return (
    <div className="dvp-numeros">
      {numeros.map((n) => (
        <section key={n.rotulo} className="dvp-numero" aria-label={n.rotulo}>
          <span className="dvp-rot">{n.rotulo}</span>
          <span className="dvp-numero-valor">{n.valor}</span>
          <span className="dvp-numero-nota">{n.nota}</span>
        </section>
      ))}
    </div>
  );
}

// ---------- As dívidas ----------

function ListaDividas({
  dividas,
  simulacao,
  hoje,
  aberta,
  aoAbrir,
}: {
  dividas: readonly Divida[];
  simulacao: Simulacao | null;
  hoje: string;
  aberta: string | null;
  aoAbrir: (id: string) => void;
}) {
  return (
    <section className="dvp-dividas" aria-label="Dívidas">
      <div className="dvp-cabeca">
        <h2 className="dvp-cabeca-nome">Dívidas</h2>
        <span className="dvp-col-saldo" aria-hidden="true">
          Saldo
        </span>
        <span className="dvp-col-juros" aria-hidden="true">
          Juros
        </span>
      </div>
      {dividas.length === 0 ? (
        <p className="dvp-rot dvp-vazio">Nenhuma dívida cadastrada.</p>
      ) : (
        <ul className="dvp-linhas">
          {dividas.map((d) => (
            <LinhaDivida
              key={d.id}
              divida={d}
              simulacao={simulacao}
              hoje={hoje}
              aberta={d.id === aberta}
              aoAbrir={aoAbrir}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** "2,1% ao mês · faltam 16 de R$ 452,10 · termina mar 2028". */
function detalheDaDivida(d: Divida, simulacao: Simulacao | null, hoje: string): ReactNode {
  if (d.quitadaEm !== null) return `quitada em ${diaDaRecorrente(d.quitadaEm, hoje)}`;
  const partes: ReactNode[] = [d.jurosMensalBp > 0 ? `${formatarJuros(d.jurosMensalBp)} ao mês` : "sem taxa"];
  if (d.parcelaCentavos !== null) {
    partes.push(
      d.parcelasRestantes !== null ? (
        <>
          faltam {d.parcelasRestantes} de <Valor centavos={d.parcelaCentavos} />
        </>
      ) : (
        <>
          parcela de <Valor centavos={d.parcelaCentavos} />
        </>
      ),
    );
  }
  const termina = terminaEm(simulacao, d.id);
  if (termina) partes.push(`termina ${mesCurto(termina)}`);
  return comPontos(partes);
}

function LinhaDivida({
  divida: d,
  simulacao,
  hoje,
  aberta,
  aoAbrir,
}: {
  divida: Divida;
  simulacao: Simulacao | null;
  hoje: string;
  aberta: boolean;
  aoAbrir: (id: string) => void;
}) {
  const quitada = estaQuitada(d);
  return (
    <li
      className="dvp-linha"
      data-divida={d.id}
      data-quitada={quitada || undefined}
      data-aberta={aberta || undefined}
    >
      <button type="button" className="dvp-abrir" aria-expanded={aberta} onClick={() => aoAbrir(d.id)}>
        <span className="dvp-nome">
          <span className="dvp-nome-linha">
            <span className="dvp-nome-texto">{d.nome}</span>
            {quitada && <span className="dvp-selo">quitada</span>}
          </span>
          <span className="dvp-meta">{linhaDoCredor(d)}</span>
          <span className="dvp-meta">{detalheDaDivida(d, simulacao, hoje)}</span>
        </span>
        <span className="dvp-col-saldo">
          <Valor className="dvp-valor" centavos={d.saldoCentavos} />
          <span className="dvp-nota">
            {quitada ? `desde ${diaBarraMes(d.saldoEm)}` : `em ${diaBarraMes(d.saldoEm)}`}
          </span>
        </span>
        <span className="dvp-col-juros">
          {quitada ? null : d.custoTotalCentavos !== null ? (
            <>
              <Valor className="dvp-valor" centavos={d.custoTotalCentavos} />
              <span className="dvp-nota">que faltam</span>
            </>
          ) : (
            <span className="dvp-nota">
              {d.jurosMensalBp === 0 ? "sem taxa" : d.parcelaCentavos === null ? "sem parcela" : "não acaba"}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

// ---------- A simulação ----------

function SimularQuitacao({
  dividas,
  simulacao,
  extra,
  aoSimular,
}: {
  dividas: readonly Divida[];
  simulacao: EstadoSimulacao;
  extra: number;
  aoSimular: (centavos: number) => void;
}) {
  const id = useId();
  const mascarado = usePrivacidade();
  const [texto, setTexto] = useState(formatarCentavos(extra, { semSimbolo: true }));
  const [aviso, setAviso] = useState<string | null>(null);
  const simular = (e: FormEvent) => {
    e.preventDefault();
    const lido = lerValor(texto);
    if (lido === null || lido < 0) return setAviso("Escreva o valor a mais por mês, como 200,00.");
    setAviso(null);
    setTexto(formatarCentavos(lido, { semSimbolo: true }));
    aoSimular(lido);
  };
  const atual =
    simulacao.estado === "pronta"
      ? simulacao.simulacao
      : simulacao.estado === "esperando"
        ? simulacao.ultima
        : null;

  let resultado: ReactNode;
  if (simulacao.estado === "fora") {
    resultado = (
      <p className="dvp-rot">Cadastre a taxa ao mês e a parcela de uma dívida para simular a quitação.</p>
    );
  } else if (simulacao.estado === "falhou") {
    resultado = (
      <div className="dvp-falhou" role="alert">
        <p className="dvp-erro">{simulacao.erro}</p>
        <Botao tamanho="pequeno" onClick={simulacao.tentarDeNovo}>
          Tentar de novo
        </Botao>
      </div>
    );
  } else if (!atual) {
    resultado = (
      <p className="dvp-rot" role="status">
        Simulando…
      </p>
    );
  } else {
    resultado = <ResultadoSimulacao simulacao={atual} dividas={dividas} />;
  }

  return (
    <Cartao como="section" className="dvp-simular" aria-label="Simular a quitação">
      <form className="dvp-simular-cabeca" onSubmit={simular} noValidate>
        <h3 className="dvp-simular-titulo">Simular a quitação</h3>
        {mascarado ? (
          <span className="dvp-extra-fixo">
            <span className="dvp-rot">A mais por mês</span>
            <Valor className="dvp-valor" centavos={extra} />
          </span>
        ) : (
          <>
            <label htmlFor={id} className="dvp-rot">
              A mais por mês
            </label>
            <input
              id={id}
              className="dvp-extra"
              value={texto}
              inputMode="decimal"
              autoComplete="off"
              onChange={(e) => setTexto(e.target.value)}
            />
            <Botao type="submit" tamanho="pequeno">
              Simular outro valor
            </Botao>
          </>
        )}
      </form>
      {aviso && (
        <p className="dvp-erro" role="alert">
          {aviso}
        </p>
      )}
      {resultado}
    </Cartao>
  );
}

function ResultadoSimulacao({ simulacao, dividas }: { simulacao: Simulacao; dividas: readonly Divida[] }) {
  const nome = (id: string) => dividas.find((d) => d.id === id)?.nome ?? "";
  const fala = falaDaSimulacao(simulacao, dividas);
  return (
    <>
      <div className="dvp-estrategias">
        {ESTRATEGIAS.map((e) => {
          const r = simulacao[e];
          return (
            <section
              key={e}
              className="dvp-estrategia"
              aria-label={NOME_DA_ESTRATEGIA[e]}
              data-recomendada={simulacao.recomendacao.estrategia === e || undefined}
            >
              <span className="dvp-estrategia-cabeca">
                <span className="dvp-estrategia-nome">{NOME_DA_ESTRATEGIA[e]}</span>
                <span className="dvp-estrategia-fim">{mesCurto(r.terminaEm)}</span>
              </span>
              <span className="dvp-estrategia-juros">
                <Valor className="dvp-valor" centavos={r.jurosPagosCentavos} />
                <span className="dvp-rot">
                  {" "}
                  de juros · <Valor centavos={jurosAMenos(simulacao, e)} /> a menos
                </span>
              </span>
              <ol className="dvp-fila">
                {r.quitacoes.map((q, i) => (
                  <li key={q.id} className="dvp-fila-item">
                    <span className="dvp-fila-n">{i + 1}</span>
                    <span className="dvp-fila-nome">{nome(q.id)}</span>
                    <span className="dvp-rot">{mesCurto(q.mes)}</span>
                  </li>
                ))}
              </ol>
            </section>
          );
        })}
      </div>
      <p className="dvp-rot">
        O extra vai para a primeira da fila; quando uma quita, a parcela dela passa para a próxima. Só com as
        parcelas: {mesCurto(simulacao.semExtra.terminaEm)} e{" "}
        <Valor centavos={simulacao.semExtra.jurosPagosCentavos} /> de juros.
      </p>
      <FalaAgente agente="tula" tamanho="aviso">
        {fala.fim}{" "}
        {fala.economiaCentavos > 0 ? (
          <>
            {NOME_DA_ESTRATEGIA[fala.recomendada]} paga <Valor centavos={fala.economiaCentavos} /> a menos de
            juros
          </>
        ) : (
          "As duas pagam os mesmos juros"
        )}
        {fala.antes ? (
          <>
            ; {NOME_DA_ESTRATEGIA[fala.antes.estrategia].toLowerCase()} quita {fala.antes.nome} antes, em{" "}
            {mesCurto(fala.antes.mes)}.
          </>
        ) : (
          "."
        )}
      </FalaAgente>
    </>
  );
}

// ---------- Os planos ----------

function ListaPlanos({
  dados,
  planos,
  aberto,
  aoAbrir,
}: {
  dados: DadosDividas;
  planos: readonly Plano[];
  aberto: string | null;
  aoAbrir: (id: string) => void;
}) {
  const gravacao = useGravacao();
  // O Retomar dá lugar ao Guardar quando o plano volta ativo: o foco segue para ele.
  const retomado = useRef<string | null>(null);
  useEffect(() => {
    const id = retomado.current;
    if (id === null || planos.find((p) => p.id === id)?.estado !== "ativo") return;
    retomado.current = null;
    acaoDoPlano(id)?.focus();
  });
  return (
    <section className="dvp-planos" aria-label="Planos">
      <div className="dvp-planos-cabeca">
        <h2 className="dvp-cabeca-nome">Planos</h2>
        <span className="dvp-rot">guardado e alvo</span>
      </div>
      {planos.length === 0 && <p className="dvp-rot dvp-vazio">Nenhum plano ainda.</p>}
      {planos.map((p) => (
        <Cartao
          key={p.id}
          className="dvp-plano"
          data-plano={p.id}
          data-estado={p.estado}
          data-aberto={p.id === aberto || undefined}
        >
          <div className="dvp-plano-cabeca">
            <span className="dvp-plano-nome">{p.nome}</span>
            {p.estado === "ativo" && (
              <Botao tamanho="pequeno" className="dvp-plano-acao" onClick={() => aoAbrir(p.id)}>
                Guardar
              </Botao>
            )}
            {p.estado === "pausado" && (
              <Botao
                tamanho="pequeno"
                className="dvp-plano-acao"
                disabled={gravacao.gravando}
                onClick={() =>
                  gravacao.gravar(
                    () => servico.pedir("planos.definir", { id: p.id, estado: "ativo" }),
                    () => {
                      retomado.current = p.id;
                    },
                  )
                }
              >
                Retomar
              </Botao>
            )}
          </div>
          <Progresso
            rotulo={`Guardado em ${p.nome}`}
            valor={Math.min(percentualDoPlano(p), 100)}
            textoValor={`${percentualDoPlano(p)}%`}
            tom={p.estado === "concluido" ? "sucesso" : p.estado === "pausado" ? "neutro" : "destaque"}
          />
          <div className="dvp-plano-linha">
            <span className="dvp-plano-estado">{NOME_DO_ESTADO[p.estado]}</span>
            <span className="dvp-valor">
              <Valor centavos={p.guardadoCentavos} semCentavos /> de{" "}
              <Valor centavos={p.valorAlvoCentavos} semCentavos />
            </span>
          </div>
          <span className="dvp-rot">{notaDoPlano(p, dados)}</span>
        </Cartao>
      ))}
      {gravacao.erro && (
        <p className="dvp-erro" role="alert">
          {gravacao.erro}
        </p>
      )}
      <span className="dvp-rot">{NAO_MEXE}</span>
    </section>
  );
}

const NOME_DO_ESTADO: Readonly<Record<Plano["estado"], string>> = {
  ativo: "ativo",
  pausado: "pausado",
  concluido: "concluído",
};

/** "R$ 414,29 por mês até jan 2028 · na Poupança", o que o plano pede agora. */
function notaDoPlano(p: Plano, dados: DadosDividas): ReactNode {
  if (p.estado === "concluido") return "Chegou ao alvo.";
  if (p.estado === "pausado") return "Fora do briefing e dos avisos até você retomar.";
  const conta = dados.contas.find((c) => c.id === p.contaId);
  const partes: ReactNode[] = [];
  if (p.aporteMensalSugeridoCentavos !== null && p.prazo !== null) {
    partes.push(
      <>
        <Valor centavos={p.aporteMensalSugeridoCentavos} /> por mês até {mesCurto(p.prazo.slice(0, 7))}
      </>,
    );
  } else if (p.prazoPassou && p.prazo !== null) {
    partes.push(`o prazo de ${diaMesAno(p.prazo)} passou`);
  } else {
    partes.push("sem prazo");
  }
  if (conta)
    partes.push(
      <>
        na <TextoSensivel>{conta.nome}</TextoSensivel>
      </>,
    );
  return comPontos(partes);
}

// ---------- A dívida aberta ----------

type OrigemPagamento = { tipo: "lancamento"; id: string } | { tipo: "nova" } | { tipo: "nenhuma" };

function DetalheDivida({
  divida: d,
  dados,
  hoje,
  versao,
  aoFechar,
}: {
  divida: Divida;
  dados: DadosDividas;
  hoje: string;
  versao: number;
  aoFechar: () => void;
}) {
  const gravacao = useGravacao();
  const dentro = useRef<HTMLDivElement>(null);
  const [aviso, setAviso] = useAvisoDesfazer();
  const [registrado, setRegistrado] = useState<string | null>(null);
  const focarDepois = useFocoDepoisDeDesfazer(dentro);
  const quitada = estaQuitada(d);
  const alto = comPontos([d.nome, ...(d.credor ? [d.credor] : [])]);

  // Ao abrir a quitada, o foco vai ao fechar; a em aberto foca a origem do pagamento quando ela chega,
  // só na abertura (a dívida reaberta pelo "Desfazer" fica com o foco no registrar).
  const [focarOrigem, setFocarOrigem] = useState(!quitada);
  useEffect(() => {
    if (estaQuitada(d)) dentro.current?.closest("aside")?.querySelector<HTMLElement>("button")?.focus();
    // Só na abertura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Quitar troca o painel: o foco vai ao "Desfazer", que é o que sobra para fazer.
  const quitou = useRef(false);
  useEffect(() => {
    if (!quitou.current || !quitada) return;
    quitou.current = false;
    dentro.current?.querySelector<HTMLElement>(".dia-desfazer button")?.focus();
  }, [quitada, dentro]);

  const antes = {
    saldoCentavos: d.saldoCentavos,
    saldoEm: d.saldoEm,
    parcelasRestantes: d.parcelasRestantes,
  };
  const voltarDivida = () => servico.pedir("dividas.definir", { id: d.id, ...antes });

  const quitar = () => {
    quitou.current = true;
    gravacao.gravar(
      () => servico.pedir("dividas.quitar", { id: d.id }),
      () =>
        setAviso({
          texto: `${d.nome} quitada. Saiu da simulação.`,
          desfazer: () => voltarDivida().then(focarDepois),
          ate: Date.now() + DESFAZER_APAGAR_MS,
        }),
    );
  };

  const aoRegistrar = (r: PagamentoDivida, ligado: boolean) => {
    const mes = nomeDoMes((d.proximaParcelaEm ?? hoje).slice(0, 7));
    const tirou = d.parcelasRestantes !== null && r.divida.parcelasRestantes !== d.parcelasRestantes;
    const texto = estaQuitada(r.divida)
      ? `${d.nome} quitada.`
      : tirou
        ? `Parcela de ${mes} registrada. Faltam ${r.divida.parcelasRestantes}.`
        : "Pagamento registrado.";
    // O lançamento do extrato ligado não tem como ser solto aqui: sem desfazer.
    if (ligado) {
      setAviso(null);
      setRegistrado(`${texto} Ligado ao lançamento do extrato.`);
      return;
    }
    setRegistrado(null);
    // Primeiro a dívida volta, depois o lançamento criado vai à Lixeira; o que já foi feito não se
    // repete quando o "Desfazer" falha no meio e é tentado de novo.
    let voltou = false;
    let apagou = r.lancamento === null;
    setAviso({
      texto,
      desfazer: async () => {
        if (!voltou) {
          await voltarDivida();
          voltou = true;
        }
        if (!apagou && r.lancamento) {
          await servico.pedir("financas.apagarLancamento", { id: r.lancamento.id });
          apagou = true;
        }
        focarDepois();
      },
      ate: Date.now() + DESFAZER_APAGAR_MS,
    });
  };

  return (
    <PainelDetalhe
      rotulo={quitada ? "Dívida quitada" : "Registrar a parcela"}
      alto={alto}
      aoFechar={aoFechar}
    >
      <div className="dvp-detalhe" ref={dentro}>
        <div className="dvp-resumo">
          <Valor className="dvp-resumo-valor" centavos={d.saldoCentavos} />
          <span className="dvp-rot">
            {quitada && d.quitadaEm !== null ? (
              `quitada em ${diaDaRecorrente(d.quitadaEm, hoje)}`
            ) : (
              <>
                saldo em {diaDaRecorrente(d.saldoEm, hoje)}
                {d.parcelaCentavos !== null && d.parcelasRestantes !== null && (
                  <>
                    {" "}
                    · faltam {d.parcelasRestantes} de <Valor centavos={d.parcelaCentavos} />
                  </>
                )}
                {d.jurosMensalBp > 0 && ` · ${formatarJuros(d.jurosMensalBp)} ao mês`}
              </>
            )}
          </span>
        </div>
        {!quitada && (
          <RegistrarPagamento
            focarOrigem={focarOrigem}
            aoFocarOrigem={() => setFocarOrigem(false)}
            divida={d}
            dados={dados}
            hoje={hoje}
            versao={versao}
            aoRegistrar={aoRegistrar}
            aoFechar={aoFechar}
          />
        )}
        {aviso && <LinhaDesfazer key={chaveDoAviso(aviso)} aviso={aviso} aoAcabar={() => setAviso(null)} />}
        {registrado && (
          <p className="dvp-rot" role="status">
            {registrado}
          </p>
        )}
        {gravacao.erro && (
          <p className="dvp-erro" role="alert">
            {gravacao.erro}
          </p>
        )}
        <div className="tarefas-detalhe-espaco" />
        {quitada ? (
          <p className="dvp-rot">Quitada, fica fora da simulação e dos juros que faltam.</p>
        ) : (
          <div className="dvp-rodape">
            <div className="dvp-rodape-linha">
              <Botao data-quitar disabled={gravacao.gravando} onClick={quitar}>
                Marcar como quitada
              </Botao>
              <span className="dvp-rot" role="status">
                {gravacao.gravando ? "salvando…" : ""}
              </span>
            </div>
            <p className="dvp-rot">O saldo vai a zero e a dívida sai da simulação. A Tula nunca paga nada.</p>
          </div>
        )}
      </div>
    </PainelDetalhe>
  );
}

const valorEscrito = (centavos: number | null) =>
  centavos === null ? "" : formatarCentavos(centavos, { semSimbolo: true });

function RegistrarPagamento({
  focarOrigem,
  aoFocarOrigem,
  divida: d,
  dados,
  hoje,
  versao,
  aoRegistrar,
  aoFechar,
}: {
  focarOrigem: boolean;
  aoFocarOrigem: () => void;
  divida: Divida;
  dados: DadosDividas;
  hoje: string;
  versao: number;
  aoRegistrar: (r: PagamentoDivida, ligado: boolean) => void;
  aoFechar: () => void;
}) {
  const gravacao = useGravacao();
  const mascarado = usePrivacidade();
  const contas = contasEmReal(dados.contas);
  // O lançamento ligado agora sai da lista na hora; a leitura nova (`versao`) confirma.
  const [ligados, setLigados] = useState<readonly string[]>([]);
  const lidos = useCandidatos(d, hoje, versao);
  const candidatos = lidos.candidatos.filter((l) => !ligados.includes(l.id));
  const carregado = lidos.carregado;
  const origens = useRef<HTMLFieldSetElement>(null);
  // O foco vai à origem marcada quando os lançamentos do extrato chegam: antes, ela ainda pode mudar.
  useEffect(() => {
    if (!carregado || !focarOrigem) return;
    aoFocarOrigem();
    origens.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
  }, [carregado, focarOrigem, aoFocarOrigem]);
  const [origem, setOrigem] = useState<OrigemPagamento | null>(null);
  const [contaId, setContaId] = useState(contas[0]?.id ?? "");
  const [valor, setValor] = useState(valorEscrito(d.parcelaCentavos));
  const [data, setData] = useState(hoje);
  const [aviso, setAviso] = useState<string | null>(null);
  const nome = useId();

  // Sem escolha, o primeiro lançamento do extrato que casa; sem ele, lançar na conta (ou só na dívida).
  const escolhida: OrigemPagamento =
    origem ??
    (candidatos[0]
      ? { tipo: "lancamento", id: candidatos[0].id }
      : contas[0]
        ? { tipo: "nova" }
        : { tipo: "nenhuma" });
  const ligado = escolhida.tipo === "lancamento" ? candidatos.find((l) => l.id === escolhida.id) : undefined;
  // O valor da parcela já vem escrito: com o modo privacidade, fica mascarado e não se edita.
  const trancado = mascarado && valor === valorEscrito(d.parcelaCentavos) && d.parcelaCentavos !== null;

  const opcoes: { chave: string; origem: OrigemPagamento; nome: string; nota: ReactNode }[] = [
    ...candidatos.map((l) => ({
      chave: `lancamento:${l.id}`,
      origem: { tipo: "lancamento", id: l.id } as const,
      nome: "Ligar ao lançamento do extrato",
      nota: comPontos([
        <TextoSensivel key="d">{l.descricao}</TextoSensivel>,
        diaDaRecorrente(l.data, hoje),
        <Valor key="v" centavos={-l.valorCentavos} />,
      ]),
    })),
    ...(contas.length > 0
      ? [
          {
            chave: "nova",
            origem: { tipo: "nova" } as const,
            nome: "Lançar um pagamento novo",
            nota: "sai da conta que você escolher",
          },
        ]
      : []),
    {
      chave: "nenhuma",
      origem: { tipo: "nenhuma" } as const,
      nome: "Só na dívida",
      nota: "o pagamento já está nas contas de outro jeito",
    },
  ];
  const chaveDe = (o: OrigemPagamento) => (o.tipo === "lancamento" ? `lancamento:${o.id}` : o.tipo);

  const registrar = (e: FormEvent) => {
    e.preventDefault();
    setAviso(null);
    const centavos = ligado ? -ligado.valorCentavos : lerValor(valor);
    if (centavos === null || centavos <= 0) return setAviso("Escreva o valor pago, como 452,10.");
    const dia = ligado ? ligado.data : data;
    if (dia === "") return setAviso("Escolha a data do pagamento.");
    gravacao.gravar(
      () =>
        servico.pedir("dividas.registrarPagamento", {
          id: d.id,
          valorCentavos: centavos,
          data: dia,
          ...(ligado ? { lancamentoId: ligado.id } : {}),
          ...(escolhida.tipo === "nova" && contaId !== "" ? { contaId } : {}),
        }),
      (r) => {
        setOrigem(null);
        setValor(valorEscrito(d.parcelaCentavos));
        if (ligado) setLigados((l) => [...l, ligado.id]);
        aoRegistrar(r, ligado !== undefined);
      },
    );
  };

  const mes = nomeDoMes((d.proximaParcelaEm ?? hoje).slice(0, 7));
  return (
    <form className="dvp-pagamento" aria-label="Registrar o pagamento" onSubmit={registrar} noValidate>
      <span className="dvp-secao-titulo">Registrar a parcela de {mes}</span>
      <fieldset className="dvp-origens" ref={origens}>
        <legend className="so-leitor">De onde vem o pagamento</legend>
        {opcoes.map((o) => (
          <label
            key={o.chave}
            className="dvp-origem"
            data-marcada={chaveDe(escolhida) === o.chave || undefined}
          >
            <input
              type="radio"
              name={nome}
              className="dvp-origem-radio"
              checked={chaveDe(escolhida) === o.chave}
              onChange={() => setOrigem(o.origem)}
            />
            <span className="dvp-origem-textos">
              <span className="dvp-origem-nome">{o.nome}</span>
              <span className="dvp-rot">{o.nota}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {escolhida.tipo === "nova" && (
        <ListaDeConta
          rotulo="Conta"
          valor={contaId}
          opcoes={contas.map((c) => ({ valor: c.id, rotulo: c.nome }))}
          aoMudar={setContaId}
        />
      )}
      {ligado ? (
        <div className="tarefas-detalhe-grade dvp-grade">
          <SoLeitura rotulo="Valor">
            <Valor centavos={-ligado.valorCentavos} />
          </SoLeitura>
          <SoLeitura rotulo="Data">{diaDaRecorrente(ligado.data, hoje)}</SoLeitura>
        </div>
      ) : (
        <div className="tarefas-detalhe-grade dvp-grade">
          {trancado ? (
            <SoLeitura rotulo="Valor">
              <Valor centavos={d.parcelaCentavos ?? 0} />
            </SoLeitura>
          ) : (
            <CampoDoForm rotulo="Valor" valor={valor} decimal aoMudar={setValor} />
          )}
          <CampoDoForm rotulo="Data" tipo="date" valor={data} aoMudar={setData} />
        </div>
      )}
      <p className="dvp-rot">
        Primeiro os juros do mês, depois o resto abate o saldo.
        {ligado ? " Ligado ao lançamento do extrato, não conta duas vezes." : ""}
      </p>
      {(aviso ?? gravacao.erro) && (
        <p className="dvp-erro" role="alert">
          {aviso ?? gravacao.erro}
        </p>
      )}
      <div className="dvp-acoes-fim">
        <Botao onClick={aoFechar}>Agora não</Botao>
        <Botao type="submit" variante="primario" data-estavel disabled={gravacao.gravando}>
          Registrar a parcela
        </Botao>
      </div>
    </form>
  );
}

/**
 * Os lançamentos do extrato desde a data do saldo que podem ser o pagamento da parcela, lidos de
 * novo quando o dinheiro muda (o ligado em outro pagamento sai). Sem resposta do serviço, nenhum: o
 * pagamento ainda pode ser lançado.
 */
function useCandidatos(
  d: Divida,
  hoje: string,
  versao: number,
): { candidatos: Lancamento[]; carregado: boolean } {
  const parcela = d.parcelaCentavos;
  const procura = parcela !== null && d.saldoEm <= hoje;
  const [lido, setLido] = useState<Lancamento[] | null>(null);
  useEffect(() => {
    if (!procura) return;
    let vivo = true;
    servico
      .pedir("financas.lancamentos", { inicio: d.saldoEm, fim: hoje, limite: 500 })
      .then((pagina) => {
        if (vivo) setLido(pagina.itens);
      })
      .catch(() => {
        if (vivo) setLido([]);
      });
    return () => {
      vivo = false;
    };
  }, [procura, d.saldoEm, hoje, versao]);
  return { candidatos: candidatosDoPagamento(lido ?? [], parcela), carregado: !procura || lido !== null };
}

// ---------- O plano aberto ----------

function DetalhePlano({
  plano: p,
  dados,
  hoje,
  versao,
  aoFechar,
}: {
  plano: Plano;
  dados: DadosDividas;
  hoje: string;
  versao: number;
  aoFechar: () => void;
}) {
  const gravacao = useGravacao();
  const mascarado = usePrivacidade();
  const dentro = useFocoAoAbrir<HTMLDivElement>();
  const [aviso, setAviso] = useAvisoDesfazer();
  const focarDepois = useFocoDepoisDeDesfazer(dentro);
  const movimentos = useMovimentos(p.id, versao);
  const [valor, setValor] = useState(valorEscrito(p.aporteMensalSugeridoCentavos));
  const [data, setData] = useState(hoje);
  const [erro, setErro] = useState<string | null>(null);
  const [concluiu, setConcluiu] = useState(false);
  const conta = dados.contas.find((c) => c.id === p.contaId);
  const trancado =
    mascarado &&
    p.aporteMensalSugeridoCentavos !== null &&
    valor === valorEscrito(p.aporteMensalSugeridoCentavos);

  // Pausar e Retomar trocam o botão: o foco fica no que ficou no lugar.
  const alternou = useRef(false);
  useEffect(() => {
    if (!alternou.current) return;
    alternou.current = false;
    dentro.current?.querySelector<HTMLElement>("[data-estavel]")?.focus();
  }, [p.estado, dentro]);

  const pausar = () => {
    alternou.current = true;
    gravacao.gravar(
      () => servico.pedir("planos.definir", { id: p.id, estado: "pausado" }),
      () =>
        setAviso({
          texto: `${p.nome} pausado. Saiu do briefing e dos avisos.`,
          desfazer: () => servico.pedir("planos.definir", { id: p.id, estado: "ativo" }).then(focarDepois),
          ate: Date.now() + DESFAZER_APAGAR_MS,
        }),
    );
  };
  const retomar = () => {
    alternou.current = true;
    setAviso(null);
    gravacao.gravar(() => servico.pedir("planos.definir", { id: p.id, estado: "ativo" }));
  };

  const guardar = (e: FormEvent) => {
    e.preventDefault();
    setErro(null);
    const centavos = trancado ? p.aporteMensalSugeridoCentavos : lerValor(valor);
    if (centavos === null || centavos <= 0) return setErro("Escreva quanto guardou, como 414,29.");
    if (data === "") return setErro("Escolha a data.");
    gravacao.gravar(
      () => servico.pedir("planos.movimentar", { id: p.id, valorCentavos: centavos, data }),
      (r) => {
        setConcluiu(r.concluiuAgora);
        setValor(valorEscrito(r.plano.aporteMensalSugeridoCentavos));
      },
    );
  };

  const lido = lerValor(valor);
  return (
    <PainelDetalhe rotulo="Guardar num plano" alto={comPontos(["Plano", p.nome])} aoFechar={aoFechar}>
      <div className="dvp-detalhe" ref={dentro}>
        <div className="dvp-resumo">
          <span className="dvp-resumo-linha">
            <Valor className="dvp-resumo-valor" centavos={p.guardadoCentavos} />
            <span className="dvp-rot">
              de <Valor centavos={p.valorAlvoCentavos} />
            </span>
          </span>
          <span className="dvp-rot">
            {comPontos([
              p.prazo ? `prazo ${diaMesAno(p.prazo)}` : "sem prazo",
              ...(conta
                ? [
                    <Fragment key="c">
                      na <TextoSensivel>{conta.nome}</TextoSensivel>
                    </Fragment>,
                  ]
                : []),
              NOME_DO_ESTADO[p.estado],
            ])}
          </span>
        </div>
        <Progresso
          rotulo={`Guardado em ${p.nome}`}
          valor={Math.min(percentualDoPlano(p), 100)}
          textoValor={`${percentualDoPlano(p)}%`}
          tom={p.estado === "concluido" ? "sucesso" : p.estado === "pausado" ? "neutro" : "destaque"}
        />
        {(concluiu || p.estado === "concluido") && (
          <FalaAgente agente="tula" tamanho="aviso">
            {p.nome} chegou ao alvo. Retirar depois não reabre o plano.
          </FalaAgente>
        )}
        {p.estado === "ativo" && p.aporteMensalSugeridoCentavos !== null && p.prazo !== null && (
          <FalaAgente agente="tula" tamanho="aviso">
            Para chegar em {mesCurto(p.prazo.slice(0, 7))}, o aporte sugerido é{" "}
            <Valor centavos={p.aporteMensalSugeridoCentavos} /> por mês.
          </FalaAgente>
        )}
        {p.estado === "ativo" && p.prazoPassou && p.prazo !== null && (
          <FalaAgente agente="tula" tamanho="aviso">
            O prazo de {diaMesAno(p.prazo)} passou. O que você guardar continua contando.
          </FalaAgente>
        )}
        {p.estado === "ativo" && (
          <form className="dvp-guardar" aria-label="Guardar no plano" onSubmit={guardar} noValidate>
            <div className="tarefas-detalhe-grade dvp-grade">
              {trancado ? (
                <SoLeitura rotulo="Valor">
                  <Valor centavos={p.aporteMensalSugeridoCentavos ?? 0} />
                </SoLeitura>
              ) : (
                <CampoDoForm rotulo="Valor" valor={valor} decimal aoMudar={setValor} />
              )}
              <CampoDoForm rotulo="Data" tipo="date" valor={data} aoMudar={setData} />
            </div>
            <p className="dvp-rot">Você move o dinheiro no banco; aqui fica o registro.</p>
            {(erro ?? gravacao.erro) && (
              <p className="dvp-erro" role="alert">
                {erro ?? gravacao.erro}
              </p>
            )}
            <div className="dvp-acoes-fim">
              <Botao onClick={aoFechar}>Agora não</Botao>
              <Botao type="submit" variante="primario" disabled={gravacao.gravando}>
                {trancado || (lido !== null && lido > 0) ? (
                  <>
                    Guardar{" "}
                    <Valor centavos={trancado ? (p.aporteMensalSugeridoCentavos ?? 0) : (lido ?? 0)} />
                  </>
                ) : (
                  "Guardar"
                )}
              </Botao>
            </div>
          </form>
        )}
        {p.estado !== "ativo" && gravacao.erro && (
          <p className="dvp-erro" role="alert">
            {gravacao.erro}
          </p>
        )}
        <Movimentos movimentos={movimentos} hoje={hoje} />
        {aviso && <LinhaDesfazer key={chaveDoAviso(aviso)} aviso={aviso} aoAcabar={() => setAviso(null)} />}
        <div className="tarefas-detalhe-espaco" />
        {p.estado !== "concluido" && (
          <div className="dvp-rodape">
            <div className="dvp-rodape-linha">
              {p.estado === "ativo" ? (
                <Botao data-estavel disabled={gravacao.gravando} onClick={pausar}>
                  Pausar plano
                </Botao>
              ) : (
                <Botao data-estavel variante="primario" disabled={gravacao.gravando} onClick={retomar}>
                  Retomar plano
                </Botao>
              )}
              <span className="dvp-rot" role="status">
                {gravacao.gravando ? "salvando…" : ""}
              </span>
            </div>
            <p className="dvp-rot">{PAUSAR_NOTA}</p>
          </div>
        )}
      </div>
    </PainelDetalhe>
  );
}

/** O que entrou e saiu do plano, do mais novo ao mais antigo; recarrega quando o dinheiro muda. */
function useMovimentos(id: string, versao: number): MovimentoPlano[] | null {
  const [movimentos, setMovimentos] = useState<MovimentoPlano[] | null>(null);
  useEffect(() => {
    let vivo = true;
    servico
      .pedir("planos.movimentos", { id })
      .then((lista) => {
        if (vivo) setMovimentos(lista);
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [id, versao]);
  return movimentos;
}

function Movimentos({ movimentos, hoje }: { movimentos: MovimentoPlano[] | null; hoje: string }) {
  if (!movimentos || movimentos.length === 0) return null;
  const ordem = [...movimentos].sort(
    (a, b) => b.data.localeCompare(a.data) || b.criadoEm.localeCompare(a.criadoEm),
  );
  return (
    <section className="dvp-movimentos" aria-label="Guardado">
      <span className="dvp-rot">Guardado</span>
      <ul className="dvp-movimentos-lista">
        {ordem.map((m) => (
          <li key={m.id} className="dvp-movimento">
            <span>
              {comPontos([diaDaRecorrente(m.data, hoje), m.origem === "usuario" ? "você" : "Tula"])}
            </span>
            <Valor className="dvp-valor" centavos={m.valorCentavos} sinal />
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- Nova dívida ----------

function NovaDivida({
  hoje,
  aoCriar,
  aoFechar,
}: {
  hoje: string;
  aoCriar: () => void;
  aoFechar: () => void;
}) {
  const gravacao = useGravacao();
  const dentro = useFocoAoAbrir<HTMLFormElement>();
  const [nome, setNome] = useState("");
  const [credor, setCredor] = useState("");
  const [tipo, setTipo] = useState<TipoDivida>("emprestimo");
  const [saldo, setSaldo] = useState("");
  const [saldoEm, setSaldoEm] = useState(hoje);
  const [juros, setJuros] = useState("");
  const [parcela, setParcela] = useState("");
  const [faltam, setFaltam] = useState("");
  const [vence, setVence] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);

  const criar = (e: FormEvent) => {
    e.preventDefault();
    setAviso(null);
    if (nome.trim() === "") return setAviso("Escreva o nome da dívida.");
    const saldoCentavos = lerValor(saldo);
    if (saldoCentavos === null || saldoCentavos <= 0)
      return setAviso("Escreva o saldo devedor, como 1.800,00.");
    if (saldoEm === "") return setAviso("Escolha a data do saldo.");
    const jurosBp = juros.trim() === "" ? 0 : lerJuros(juros);
    if (jurosBp === null) return setAviso("Escreva os juros ao mês, como 3,99.");
    const parcelaCentavos = parcela.trim() === "" ? null : lerValor(parcela);
    if (parcelaCentavos !== null && parcelaCentavos <= 0) return setAviso("Escreva a parcela, como 191,70.");
    if (parcela.trim() !== "" && parcelaCentavos === null) return setAviso("Escreva a parcela, como 191,70.");
    const restantes = lerParcelas(faltam);
    if (restantes === undefined) return setAviso("Escreva quantas parcelas faltam, como 12.");
    const dia = lerDiaDeVencimento(vence);
    if (dia === undefined) return setAviso("Escolha o dia do vencimento, de 1 a 31.");
    gravacao.gravar(
      () =>
        servico.pedir("dividas.criar", {
          nome: nome.trim(),
          credor: credor.trim() === "" ? null : credor.trim(),
          tipo,
          saldoCentavos,
          saldoEm,
          jurosMensalBp: jurosBp,
          parcelaCentavos,
          parcelasRestantes: restantes,
          diaVencimento: dia,
        }),
      () => aoCriar(),
    );
  };

  return (
    <PainelDetalhe rotulo="Nova dívida" alto="Nova dívida" aoFechar={aoFechar}>
      <form className="dvp-detalhe" ref={dentro} onSubmit={criar} noValidate>
        <div className="tarefas-detalhe-grade dvp-grade">
          <CampoDoForm rotulo="Nome" valor={nome} maxLength={120} aoMudar={setNome} />
          <CampoDoForm rotulo="Credor" valor={credor} maxLength={120} aoMudar={setCredor} />
          <ListaSuspensa
            rotulo="Tipo"
            valor={tipo}
            opcoes={TIPOS_DE_DIVIDA}
            aoMudar={(v) => setTipo(v as TipoDivida)}
          />
          <CampoDoForm rotulo="Saldo devedor" valor={saldo} decimal aoMudar={setSaldo} />
          <CampoDoForm rotulo="em" tipo="date" valor={saldoEm} aoMudar={setSaldoEm} />
          <CampoDoForm rotulo="Juros ao mês" valor={juros} decimal aoMudar={setJuros} />
          <CampoDoForm rotulo="Parcela" valor={parcela} decimal aoMudar={setParcela} />
          <CampoDoForm
            rotulo="Parcelas que faltam"
            valor={faltam}
            maxLength={4}
            aoMudar={(t) => setFaltam(t.replace(/\D/g, ""))}
          />
          <CampoDoForm
            rotulo="Vence no dia"
            valor={vence}
            maxLength={2}
            aoMudar={(t) => setVence(t.replace(/\D/g, ""))}
          />
        </div>
        <p className="dvp-rot">
          O custo total e o término saem das contas do serviço, com a dívida cadastrada: todo mês, os juros
          entram sobre o saldo e depois sai a parcela.
        </p>
        <p className="dvp-rot">{SEM_TAXA}</p>
        {(aviso ?? gravacao.erro) && (
          <p className="dvp-erro" role="alert">
            {aviso ?? gravacao.erro}
          </p>
        )}
        <div className="tarefas-detalhe-espaco" />
        <div className="dvp-acoes-fim">
          <Botao onClick={aoFechar}>Cancelar</Botao>
          <Botao type="submit" variante="primario" disabled={gravacao.gravando}>
            Cadastrar dívida
          </Botao>
        </div>
      </form>
    </PainelDetalhe>
  );
}

// ---------- Novo plano ----------

function NovoPlano({
  dados,
  hoje,
  aoCriar,
  aoFechar,
}: {
  dados: DadosDividas;
  hoje: string;
  aoCriar: () => void;
  aoFechar: () => void;
}) {
  const gravacao = useGravacao();
  const dentro = useFocoAoAbrir<HTMLFormElement>();
  const contas = contasEmReal(dados.contas);
  const [nome, setNome] = useState("");
  const [alvo, setAlvo] = useState("");
  const [prazo, setPrazo] = useState("");
  const [contaId, setContaId] = useState("");
  const [ja, setJa] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  // O plano já criado quando o "já guardado" falhou: tentar de novo só guarda, não cria outro.
  const criado = useRef<string | null>(null);

  const criar = (e: FormEvent) => {
    e.preventDefault();
    setAviso(null);
    if (nome.trim() === "") return setAviso("Escreva o nome do plano.");
    const alvoCentavos = lerValor(alvo);
    if (alvoCentavos === null || alvoCentavos <= 0) return setAviso("Escreva o alvo, como 2.400,00.");
    if (prazo !== "" && prazo < hoje) return setAviso("Escolha um prazo de hoje em diante.");
    const guardado = ja.trim() === "" ? 0 : lerValor(ja);
    if (guardado === null || guardado < 0) return setAviso("Escreva o que já está guardado, como 300,00.");
    gravacao.gravar(async () => {
      if (criado.current === null) {
        const plano = await servico.pedir("planos.criar", {
          nome: nome.trim(),
          valorAlvoCentavos: alvoCentavos,
          prazo: prazo === "" ? null : prazo,
          contaId: contaId === "" ? null : contaId,
        });
        criado.current = plano.id;
      }
      if (guardado > 0)
        await servico.pedir("planos.movimentar", { id: criado.current, valorCentavos: guardado });
    }, aoCriar);
  };

  return (
    <PainelDetalhe rotulo="Novo plano" alto="Novo plano" aoFechar={aoFechar}>
      <form className="dvp-detalhe" ref={dentro} onSubmit={criar} noValidate>
        <CampoDoForm rotulo="Nome do plano" valor={nome} maxLength={120} aoMudar={setNome} />
        <div className="tarefas-detalhe-grade dvp-grade">
          <CampoDoForm rotulo="Alvo" valor={alvo} decimal aoMudar={setAlvo} />
          <CampoDoForm rotulo="Prazo" tipo="date" valor={prazo} aoMudar={setPrazo} />
          <ListaDeConta
            rotulo="Onde fica o dinheiro"
            valor={contaId}
            opcoes={[
              { valor: "", rotulo: "Sem conta" },
              ...contas.map((c) => ({ valor: c.id, rotulo: c.nome })),
            ]}
            aoMudar={setContaId}
          />
          <CampoDoForm rotulo="Já guardado" valor={ja} decimal aoMudar={setJa} />
        </div>
        <p className="dvp-rot">
          O aporte sugerido divide o que falta pelos meses inteiros até o prazo; a Tula mostra com o plano
          criado.
        </p>
        <p className="dvp-rot">
          A conta é opcional: sem ela, o plano soma só o que você registrar como guardado.
        </p>
        {(aviso ?? gravacao.erro) && (
          <p className="dvp-erro" role="alert">
            {aviso ?? gravacao.erro}
          </p>
        )}
        <div className="tarefas-detalhe-espaco" />
        <div className="dvp-acoes-fim">
          <Botao onClick={aoFechar}>Cancelar</Botao>
          <Botao type="submit" variante="primario" disabled={gravacao.gravando}>
            Criar plano
          </Botao>
        </div>
      </form>
    </PainelDetalhe>
  );
}

// ---------- Campos ----------

/** Campo do formulário: guarda o que se digita; o Enter envia. */
function CampoDoForm({
  rotulo,
  tipo = "text",
  valor,
  aoMudar,
  maxLength,
  decimal,
}: {
  rotulo: string;
  tipo?: "text" | "date";
  valor: string;
  aoMudar: (valor: string) => void;
  maxLength?: number;
  /** Dinheiro ou taxa: o teclado numérico com a vírgula. */
  decimal?: boolean;
}) {
  const id = useId();
  return (
    <div className="tarefas-detalhe-campo">
      <label htmlFor={id} className="tarefas-detalhe-rot">
        {rotulo}
      </label>
      <input
        id={id}
        type={tipo}
        className="tarefas-detalhe-entrada"
        data-tipo={tipo}
        value={valor}
        maxLength={maxLength}
        inputMode={decimal ? "decimal" : undefined}
        autoComplete="off"
        onChange={(e) => aoMudar(e.target.value)}
      />
    </div>
  );
}

/** O campo só para ler: o que veio do extrato, ou o que o modo privacidade mascara. */
function SoLeitura({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="tarefas-detalhe-campo">
      <span className="tarefas-detalhe-rot">{rotulo}</span>
      <span className="dvp-fixo">{children}</span>
    </div>
  );
}

/**
 * A conta do pagamento ou do plano. Com o modo privacidade ligado (ADR-0047), a lista aberta mostraria
 * os nomes das contas: fica a escolhida, mascarada e só para ler.
 */
function ListaDeConta(props: {
  rotulo: string;
  valor: string;
  opcoes: readonly Opcao[];
  aoMudar: (v: string) => void;
}) {
  const mascarado = usePrivacidade();
  if (!mascarado) return <ListaSuspensa {...props} />;
  const escolhida = props.opcoes.find((o) => o.valor === props.valor);
  return (
    <SoLeitura rotulo={props.rotulo}>
      {/* "Sem conta" não é nome de conta: fica à vista. */}
      {escolhida && escolhida.valor !== "" ? (
        <TextoSensivel>{escolhida.rotulo}</TextoSensivel>
      ) : (
        escolhida?.rotulo
      )}
    </SoLeitura>
  );
}
