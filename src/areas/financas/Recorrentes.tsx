import {
  lerValor,
  MOEDA_PADRAO,
  type MudancaRecorrente,
  type Recorrente,
  type SugestaoRecorrente,
} from "@moductus/contrato";
import { Fragment, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { Cartao } from "../../componentes/Cartao.tsx";
import { FalaAgente } from "../../componentes/FalaAgente.tsx";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { Seletor } from "../../componentes/Seletor.tsx";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { chaveDoAviso, LinhaDesfazer, useAvisoDesfazer } from "../../janelas/painel/Dia.tsx";
import { useServico } from "../../nativo/eventos.ts";
import { servico, useCanal } from "../../servico/conexao.ts";
import { hojeNoFuso } from "../dia.ts";
import { LeituraPendente } from "../FaixaNuno.tsx";
import { EstadoVazio, Pagina } from "../Pagina.tsx";
import { Entrada, LinhaOrigem, ListaSuspensa, PainelDetalhe, useGravacao } from "../tarefas/PecasDetalhe.tsx";
import { useAgora } from "../tempo.ts";
import { CampoValorNovo, ValorEditavel } from "./CampoValor.tsx";
import {
  DESFAZER_APAGAR_MS,
  nomeDaCategoria,
  opcoesDeCategoria,
  opcoesDeConta,
  plural,
  useFuso,
} from "./lancamentos.ts";
import {
  corDaRecorrente,
  diaDaRecorrente,
  formaDaRegra,
  gruposDasRecorrentes,
  lerDiaDoMes,
  moedaDaRecorrente,
  notaDaProxima,
  notaDoDia,
  numerosDasRecorrentes,
  partesDaLinha,
  proximasDatas,
  regraDoFormulario,
  repeticaoPorExtenso,
  useRecorrentes,
  vezesVistas,
  type DadosRecorrentes,
  type Repete,
} from "./recorrentes.ts";
import "./Recorrentes.css";

type Aberto = { tipo: "recorrente"; id: string } | { tipo: "sugestoes" } | { tipo: "nova" };

const REPETE: readonly { valor: Repete; rotulo: string }[] = [
  { valor: "mes", rotulo: "Todo mês" },
  { valor: "semana", rotulo: "Toda semana" },
  { valor: "ano", rotulo: "Todo ano" },
];

/** O aviso da Tula sobre a recorrente: ela não lança nada, só avisa. */
const NAO_LANCA = "A Tula avisa 3 dias antes; a recorrente não lança nada sozinha.";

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

const linhaDaRecorrente = (id: string) =>
  document.querySelector<HTMLElement>(`[data-recorrente="${CSS.escape(id)}"] .rec-abrir`);

/**
 * Finanças · Recorrentes (Recorrentes.dc.html): contas fixas e assinaturas pela próxima data, com o
 * estimado por mês, o que vence em 7 dias e o que a Tula achou; o detalhe edita, pausa e retoma; a
 * nova recorrente mostra as próximas datas na hora; as sugestões detectadas se criam ou se dispensam.
 * A recorrente não lança nada: o gasto chega pelo extrato, pela captura ou por você.
 */
export function Recorrentes() {
  const canal = useCanal(useServico({ silencioso: true }));
  const agora = useAgora();
  const fuso = useFuso(canal);
  const hoje = hojeNoFuso(agora, fuso);
  const leitura = useRecorrentes(canal);
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [semFaixa, setSemFaixa] = useState(false);
  const [aviso, setAviso] = useAvisoDesfazer();
  const quemAbriu = useRef<HTMLElement | null>(null);
  const devolverFoco = useRef(false);
  // A recorrente do último "Desfazer" e a linha que o foco procura quando ele sai da tela; desfeito,
  // o foco a segue até ela voltar às ativas.
  const pausada = useRef<string | null>(null);
  const focarLinha = useRef<{ id: string; ateAtiva: boolean } | null>(null);

  // Ao fechar, o foco volta a quem abriu; se ele saiu da tela (a linha mudou de grupo), à linha da
  // recorrente aberta por último, ou ao "Nova recorrente".
  const ultimaAberta = useRef<string | null>(null);
  useEffect(() => {
    if (aberto !== null || !devolverFoco.current) return;
    devolverFoco.current = false;
    const alvo = quemAbriu.current;
    const ultima = ultimaAberta.current;
    quemAbriu.current = null;
    ultimaAberta.current = null;
    if (alvo?.isConnected) return alvo.focus();
    (
      (ultima !== null ? linhaDaRecorrente(ultima) : null) ??
      document.querySelector<HTMLElement>(".rec-nova-botao")
    )?.focus();
  }, [aberto]);

  // O "Desfazer" sumiu (desfeito ou no fim do prazo) com o foco nele: o foco vai à linha da recorrente.
  const tinhaAviso = useRef(false);
  useEffect(() => {
    const id = pausada.current;
    if (!aviso && tinhaAviso.current && id !== null && document.activeElement === document.body)
      focarLinha.current ??= { id, ateAtiva: false };
    tinhaAviso.current = aviso !== null;
  }, [aviso]);

  // A linha muda de grupo quando a lista recarrega: o foco a segue até ela voltar às ativas.
  useEffect(() => {
    const alvo = focarLinha.current;
    if (alvo === null) return;
    const ativo = document.activeElement;
    const naLinha = ativo?.closest(`[data-recorrente="${CSS.escape(alvo.id)}"]`);
    if (ativo && ativo !== document.body && !naLinha) {
      focarLinha.current = null;
      return;
    }
    if (!naLinha) linhaDaRecorrente(alvo.id)?.focus();
    const r = (leitura.estado === "pronta" ? leitura.dados : leitura.ultimos)?.recorrentes.find(
      (x) => x.id === alvo.id,
    );
    if (!alvo.ateAtiva || !r || r.ativa) focarLinha.current = null;
  });

  const abrir = (a: Aberto) => {
    if (
      aberto === null &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
    )
      quemAbriu.current = document.activeElement;
    if (a.tipo === "recorrente") ultimaAberta.current = a.id;
    setAberto(a);
  };
  const fechar = () => {
    devolverFoco.current = true;
    setAberto(null);
  };

  const dados = leitura.estado === "pronta" ? leitura.dados : leitura.ultimos;
  const pausar = (r: Recorrente) =>
    servico.pedir("financas.definirRecorrente", { id: r.id, ativa: false }).then(() => {
      pausada.current = r.id;
      setAviso({
        sensivel: r.descricao,
        texto: " pausada. Saiu dos avisos e da previsão.",
        desfazer: () =>
          servico.pedir("financas.definirRecorrente", { id: r.id, ativa: true }).then(() => {
            focarLinha.current = { id: r.id, ateAtiva: true };
          }),
        ate: Date.now() + DESFAZER_APAGAR_MS,
      });
    });

  const comDetalhe = aberto !== null;
  const acoes = aberto?.tipo !== "nova" && (
    <Botao
      variante="primario"
      className="rec-nova-botao"
      onClick={() => abrir({ tipo: "nova" })}
      disabled={!dados}
    >
      Nova recorrente
    </Botao>
  );

  let corpo: ReactNode;
  if (leitura.estado !== "pronta") {
    corpo = (
      <LeituraPendente
        agente="tula"
        oQue="as suas recorrentes"
        tentarDeNovo={leitura.estado === "falhou" ? leitura.tentarDeNovo : undefined}
      />
    );
  } else {
    const { recorrentes, sugestoes } = leitura.dados;
    const faixa = !semFaixa && sugestoes !== null && sugestoes.length > 0 && aberto?.tipo !== "sugestoes" && (
      <FaixaDaTula
        sugestoes={sugestoes}
        aoRevisar={() => abrir({ tipo: "sugestoes" })}
        aoDispensar={() => setSemFaixa(true)}
      />
    );
    corpo =
      recorrentes.length === 0 ? (
        <>
          {faixa}
          <EstadoVazio
            agentes={["tula"]}
            titulo="Nenhuma recorrente ainda"
            texto={`Aluguel, internet e assinaturas entram aqui com a próxima data. ${NAO_LANCA}`}
            acoes={
              <Botao variante="primario" onClick={() => abrir({ tipo: "nova" })}>
                Nova recorrente
              </Botao>
            }
          />
        </>
      ) : (
        <>
          <Numeros dados={leitura.dados} hoje={hoje} />
          {faixa}
          {aviso && <LinhaDesfazer key={chaveDoAviso(aviso)} aviso={aviso} aoAcabar={() => setAviso(null)} />}
          <Lista
            dados={leitura.dados}
            hoje={hoje}
            aberto={aberto?.tipo === "recorrente" ? aberto.id : null}
            aoAbrir={(id) => abrir({ tipo: "recorrente", id })}
          />
        </>
      );
  }

  const aberta =
    aberto?.tipo === "recorrente" && dados ? dados.recorrentes.find((r) => r.id === aberto.id) : undefined;
  // A recorrente aberta saiu (apagada em outra janela): o detalhe fecha.
  if (aberto?.tipo === "recorrente" && leitura.estado === "pronta" && !aberta) setAberto(null);

  return (
    <>
      <div className="rec-conteudo" data-com-detalhe={comDetalhe || undefined}>
        <Pagina titulo="Recorrentes" rotulo="Finanças · contas fixas e assinaturas" acao={acoes}>
          <div className="rec-corpo">{corpo}</div>
        </Pagina>
      </div>
      {aberta && dados && (
        <DetalheRecorrente
          key={aberta.id}
          recorrente={aberta}
          dados={dados}
          hoje={hoje}
          fuso={fuso}
          agora={agora}
          aoPausar={pausar}
          aoFechar={fechar}
        />
      )}
      {aberto?.tipo === "sugestoes" && dados && <Sugestoes dados={dados} hoje={hoje} aoFechar={fechar} />}
      {aberto?.tipo === "nova" && dados && (
        <NovaRecorrente dados={dados} hoje={hoje} aoCriar={fechar} aoFechar={fechar} />
      )}
    </>
  );
}

// ---------- O alto ----------

function Numeros({ dados, hoje }: { dados: DadosRecorrentes; hoje: string }) {
  const n = numerosDasRecorrentes(dados.recorrentes, dados.sugestoes ?? [], dados.contas, hoje);
  const numeros: { rotulo: string; valor: ReactNode; nota: ReactNode }[] = [
    {
      rotulo: "Por mês, estimado",
      valor: <Valor centavos={n.porMesCentavos} />,
      nota: plural(n.ativas, "ativa", "ativas"),
    },
    {
      rotulo: "Nos próximos 7 dias",
      valor: <Valor centavos={n.proximasCentavos} />,
      nota: n.primeira?.proximaEm ? (
        <>
          <TextoSensivel>{n.primeira.descricao}</TextoSensivel>, {notaDaProxima(n.primeira.proximaEm, hoje)}
        </>
      ) : (
        "nada vence"
      ),
    },
  ];
  if (dados.sugestoes !== null) {
    numeros.push({
      rotulo: "Sugeridas pela Tula",
      valor: <Valor centavos={n.sugeridasCentavos} />,
      nota: n.sugestoes === 0 ? "nenhuma para revisar" : `${n.sugestoes} para revisar`,
    });
  }
  return (
    <div className="rec-numeros">
      {numeros.map((x) => (
        <section key={x.rotulo} className="rec-numero" aria-label={x.rotulo}>
          <span className="rec-rot">{x.rotulo}</span>
          <span className="rec-numero-valor">{x.valor}</span>
          <span className="rec-numero-nota">{x.nota}</span>
        </section>
      ))}
    </div>
  );
}

const quantasAchou = (n: number) =>
  n === 1 ? "Achei 1 gasto que se repete todo mês." : `Achei ${n} gastos que se repetem todo mês.`;

function FaixaDaTula({
  sugestoes,
  aoRevisar,
  aoDispensar,
}: {
  sugestoes: readonly SugestaoRecorrente[];
  aoRevisar: () => void;
  aoDispensar: () => void;
}) {
  return (
    <Cartao className="rec-faixa">
      <FalaAgente
        agente="tula"
        estado="esperando"
        tamanho="faixa"
        acao={
          <>
            <Botao variante="primario" tamanho="pequeno" onClick={aoRevisar}>
              {sugestoes.length === 1 ? "Revisar" : `Revisar as ${sugestoes.length}`}
            </Botao>
            <Botao tamanho="pequeno" onClick={aoDispensar}>
              Agora não
            </Botao>
          </>
        }
      >
        {quantasAchou(sugestoes.length)} Quer revisar?
      </FalaAgente>
    </Cartao>
  );
}

// ---------- A lista ----------

function Lista({
  dados,
  hoje,
  aberto,
  aoAbrir,
}: {
  dados: DadosRecorrentes;
  hoje: string;
  aberto: string | null;
  aoAbrir: (id: string) => void;
}) {
  const grupos = gruposDasRecorrentes(dados.recorrentes, dados.contas, hoje);
  const grupo = (nome: string, lista: readonly Recorrente[], total: number | null) =>
    lista.length > 0 && (
      <section className="rec-grupo" aria-label={nome}>
        <div className="rec-grupo-cabeca">
          <h2 className="rec-grupo-nome">{nome}</h2>
          {total !== null && <Valor className="rec-grupo-total" centavos={total} />}
        </div>
        <ul className="rec-linhas">
          {lista.map((r) => (
            <Linha
              key={r.id}
              recorrente={r}
              dados={dados}
              hoje={hoje}
              aberta={r.id === aberto}
              aoAbrir={aoAbrir}
            />
          ))}
        </ul>
      </section>
    );
  return (
    <div className="rec-lista">
      <div className="rec-colunas" aria-hidden="true">
        <span className="rec-colunas-nome">Pela próxima data</span>
        <span className="rec-col-proxima">Próxima</span>
        <span className="rec-col-valor">Valor</span>
      </div>
      {grupo("Nos próximos 7 dias", grupos.proximas, grupos.totalProximas)}
      {grupo("Depois", grupos.depois, grupos.totalDepois)}
      {grupo("Pausadas", grupos.pausadas, null)}
    </div>
  );
}

function Linha({
  recorrente: r,
  dados,
  hoje,
  aberta,
  aoAbrir,
}: {
  recorrente: Recorrente;
  dados: DadosRecorrentes;
  hoje: string;
  aberta: boolean;
  aoAbrir: (id: string) => void;
}) {
  const partes = partesDaLinha(r, dados.categorias, dados.contas);
  const cor = corDaRecorrente(dados.categorias, r.categoriaId);
  const meta: ReactNode[] = [];
  if (partes.categoria) meta.push(partes.categoria);
  if (partes.conta) meta.push(<TextoSensivel key="conta">{partes.conta}</TextoSensivel>);
  meta.push(partes.frequencia);
  return (
    <li
      className="rec-linha"
      data-recorrente={r.id}
      data-pausada={!r.ativa || undefined}
      data-aberta={aberta || undefined}
    >
      <button type="button" className="rec-abrir" aria-expanded={aberta} onClick={() => aoAbrir(r.id)}>
        <span className="rec-cor" style={cor ? { background: cor } : undefined} aria-hidden="true" />
        <span className="rec-nome">
          <TextoSensivel className="rec-descricao">{r.descricao}</TextoSensivel>
          <span className="rec-meta">{comPontos(meta)}</span>
        </span>
        <span className="rec-col-proxima">
          <span className="rec-proxima">
            {!r.ativa ? "pausada" : r.proximaEm ? diaDaRecorrente(r.proximaEm, hoje) : "sem data"}
          </span>
          {r.ativa && r.proximaEm && <span className="rec-nota">{notaDaProxima(r.proximaEm, hoje)}</span>}
        </span>
        <span className="rec-col-valor">
          <Valor
            className="rec-valor"
            centavos={r.valorCentavos}
            moeda={moedaDaRecorrente(r, dados.contas)}
            sinal={r.valorCentavos > 0}
          />
          <span className="rec-nota">fixo</span>
        </span>
      </button>
    </li>
  );
}

// ---------- O detalhe ----------

/** O "Repete" do detalhe: as três formas, e a regra de fora (de uma ferramenta) como ela veio. */
function opcoesDeRepete(regra: string, proxima: string | null) {
  const forma = formaDaRegra(regra, proxima);
  const opcoes: { valor: string; rotulo: string }[] = REPETE.map((o) => ({
    valor: o.valor,
    rotulo: o.rotulo,
  }));
  if (forma.repete === "outra") opcoes.push({ valor: "outra", rotulo: repeticaoPorExtenso(regra, proxima) });
  return { forma, opcoes };
}

function DetalheRecorrente({
  recorrente: r,
  dados,
  hoje,
  fuso,
  agora,
  aoPausar,
  aoFechar,
}: {
  recorrente: Recorrente;
  dados: DadosRecorrentes;
  hoje: string;
  fuso: string | null;
  agora: Date;
  aoPausar: (r: Recorrente) => Promise<unknown>;
  aoFechar: () => void;
}) {
  const gravacao = useGravacao();
  const mascarado = usePrivacidade();
  const dentro = useFocoAoAbrir<HTMLDivElement>();
  const moeda = moedaDaRecorrente(r, dados.contas);
  const conta = dados.contas.find((c) => c.id === r.contaId);
  const definir = (mudanca: Omit<MudancaRecorrente, "id">) =>
    gravacao.gravar(() => servico.pedir("financas.definirRecorrente", { id: r.id, ...mudanca }));
  const categoria = nomeDaCategoria(dados.categorias, r.categoriaId);
  const alto = comPontos(["Recorrente", ...(categoria ? [categoria] : [])]);

  // Pausar e Retomar trocam o painel: o foco vai ao botão que ficou no lugar.
  const alternou = useRef(false);
  const alternar = (fazer: () => Promise<unknown>) => {
    alternou.current = true;
    gravacao.gravar(fazer);
  };
  useEffect(() => {
    if (!alternou.current) return;
    alternou.current = false;
    dentro.current?.querySelector<HTMLElement>("[data-alternar]")?.focus();
  }, [r.ativa, dentro]);

  if (!r.ativa) {
    return (
      <PainelDetalhe rotulo="Recorrente pausada" alto={alto} aoFechar={aoFechar}>
        <div className="rec-detalhe" ref={dentro}>
          <div className="rec-pausada-cabeca">
            <TextoSensivel className="rec-pausada-nome">{r.descricao}</TextoSensivel>
            <span className="rec-estado">pausada</span>
          </div>
          <dl className="rec-dados">
            <div className="rec-dado">
              <dt>Valor</dt>
              <dd>
                <Valor centavos={r.valorCentavos} moeda={moeda} sinal={r.valorCentavos > 0} />, fixo
              </dd>
            </div>
            <div className="rec-dado">
              <dt>Conta</dt>
              <dd>{conta ? <TextoSensivel>{conta.nome}</TextoSensivel> : "sem conta"}</dd>
            </div>
            <div className="rec-dado">
              <dt>Repete</dt>
              <dd>{repeticaoPorExtenso(r.regra, r.proximaEm)}</dd>
            </div>
          </dl>
          <p className="rec-rot">
            Fora dos avisos e da previsão do mês. Os lançamentos de antes continuam no histórico e nos
            relatórios.
          </p>
          <div className="rec-retomar">
            <Botao
              variante="primario"
              data-alternar
              disabled={gravacao.gravando}
              onClick={() =>
                alternar(() => servico.pedir("financas.definirRecorrente", { id: r.id, ativa: true }))
              }
            >
              Retomar
            </Botao>
            {r.proximaEm && (
              <span className="rec-rot">
                volta em {diaDaRecorrente(r.proximaEm, hoje)},{" "}
                <Valor centavos={r.valorCentavos} moeda={moeda} />
              </span>
            )}
          </div>
          {gravacao.erro && (
            <p className="rec-erro" role="alert">
              {gravacao.erro}
            </p>
          )}
        </div>
      </PainelDetalhe>
    );
  }

  const { forma, opcoes } = opcoesDeRepete(r.regra, r.proximaEm);
  const base = r.proximaEm ?? hoje;
  return (
    <PainelDetalhe rotulo="Recorrente aberta" alto={alto} aoFechar={aoFechar}>
      <div className="rec-detalhe" ref={dentro}>
        {mascarado ? (
          <SoLeitura rotulo="Descrição" texto={r.descricao} />
        ) : (
          <Entrada
            rotulo="Descrição"
            valor={r.descricao}
            maxLength={500}
            obrigatoria
            aoGravar={(descricao) => definir({ descricao: descricao.trim() })}
          />
        )}
        <section className="rec-valor-estimado" aria-label="Valor estimado">
          <span className="rec-rot">Valor estimado</span>
          <ValorEditavel
            lancamento={{ valorCentavos: r.valorCentavos, moeda, transferenciaId: null }}
            aoGravar={(valorCentavos, voltar) =>
              gravacao.gravar(() =>
                servico
                  .pedir("financas.definirRecorrente", { id: r.id, valorCentavos })
                  .catch((e: unknown) => {
                    voltar();
                    throw e;
                  }),
              )
            }
          />
        </section>
        <div className="tarefas-detalhe-grade rec-grade">
          <ListaSuspensa
            rotulo="Categoria"
            valor={r.categoriaId ?? ""}
            opcoes={[
              { valor: "", rotulo: "Sem categoria" },
              ...opcoesDeCategoria(
                dados.categorias,
                r.valorCentavos < 0 ? "gasto" : "receita",
                r.categoriaId,
              ),
            ]}
            aoMudar={(v) => definir({ categoriaId: v === "" ? null : v })}
          />
          {mascarado ? (
            <SoLeitura rotulo="Conta" texto={conta?.nome ?? "Sem conta"} />
          ) : (
            <ListaSuspensa
              rotulo="Conta"
              valor={r.contaId ?? ""}
              opcoes={[{ valor: "", rotulo: "Sem conta" }, ...opcoesDeConta(dados.contas, r.contaId)]}
              aoMudar={(v) => definir({ contaId: v === "" ? null : v })}
            />
          )}
          <ListaSuspensa
            rotulo="Repete"
            valor={forma.repete}
            opcoes={opcoes}
            aoMudar={(v) => {
              if (v === "outra") return;
              const repete = v as Repete;
              definir({ regra: regraDoFormulario(repete, forma.dia ?? Number(base.slice(8, 10)), base) });
            }}
          />
          {forma.repete === "mes" && (
            <Entrada
              rotulo="No dia"
              valor={String(forma.dia)}
              maxLength={2}
              obrigatoria
              aoGravar={(texto) => {
                const dia = lerDiaDoMes(texto);
                if (dia !== null && dia !== forma.dia)
                  definir({ regra: regraDoFormulario("mes", dia, base) });
              }}
            />
          )}
        </div>
        <p className="rec-rot">
          {r.proximaEm
            ? `Próxima em ${diaDaRecorrente(r.proximaEm, hoje)}. ${NAO_LANCA}`
            : "A regra não tem mais datas."}
        </p>
        <LinhaOrigem item={r} genero="a" fuso={fuso} agora={agora} />
        {gravacao.erro && (
          <p className="rec-erro" role="alert">
            {gravacao.erro}
          </p>
        )}
        <div className="tarefas-detalhe-espaco" />
        <div className="rec-rodape">
          <div className="rec-rodape-linha">
            <Botao data-alternar disabled={gravacao.gravando} onClick={() => alternar(() => aoPausar(r))}>
              Pausar recorrente
            </Botao>
            <span className="rec-rot" role="status">
              {gravacao.gravando ? "salvando…" : ""}
            </span>
          </div>
          <p className="rec-rot">
            Sai dos avisos e da previsão do mês. Os lançamentos que já vieram ficam como estão.
          </p>
        </div>
      </div>
    </PainelDetalhe>
  );
}

// ---------- O que a Tula achou ----------

function Sugestoes({
  dados,
  hoje,
  aoFechar,
}: {
  dados: DadosRecorrentes;
  hoje: string;
  aoFechar: () => void;
}) {
  const gravacao = useGravacao();
  const mascarado = usePrivacidade();
  const dentro = useFocoAoAbrir<HTMLDivElement>();
  const sugestoes = dados.sugestoes ?? [];
  const soma = sugestoes
    .filter((s) => s.valorCentavos < 0 && moedaDaRecorrente(s, dados.contas) === MOEDA_PADRAO)
    .reduce((t, s) => t - s.valorCentavos, 0);

  // A última respondida fecha o painel: não sobra o que revisar.
  const respondeu = useRef(false);
  useEffect(() => {
    if (respondeu.current && sugestoes.length === 0) aoFechar();
  }, [sugestoes.length, aoFechar]);

  const aceitar = (s: SugestaoRecorrente) => {
    respondeu.current = true;
    gravacao.gravar(() => servico.pedir("financas.aceitarRecorrente", { chave: s.chave }));
  };
  const recusar = (s: SugestaoRecorrente) => {
    respondeu.current = true;
    gravacao.gravar(() => servico.pedir("financas.recusarRecorrente", { chave: s.chave }));
  };
  const aceitarTodas = () => {
    respondeu.current = true;
    gravacao.gravar(async () => {
      for (const s of sugestoes) await servico.pedir("financas.aceitarRecorrente", { chave: s.chave });
    });
  };

  return (
    <PainelDetalhe
      rotulo="Sugestões de recorrente"
      alto="Recorrentes · o que a Tula achou"
      aoFechar={aoFechar}
    >
      <div className="rec-detalhe" ref={dentro}>
        {sugestoes.length === 0 ? (
          <p className="rec-rot">Nada para revisar agora.</p>
        ) : (
          <>
            <FalaAgente agente="tula" tamanho="aviso">
              {quantasAchou(sugestoes.length)}
              {soma > 0 && (
                <>
                  {" "}
                  {sugestoes.length === 1 ? "Custa" : "Juntos, somam"} <Valor centavos={soma} />.
                </>
              )}
            </FalaAgente>
            {sugestoes.map((s, i) => {
              const conta = dados.contas.find((c) => c.id === s.contaId);
              const categoria = nomeDaCategoria(dados.categorias, s.categoriaId);
              const moeda = moedaDaRecorrente(s, dados.contas);
              return (
                <Cartao
                  key={s.chave}
                  como="section"
                  className="rec-sugestao"
                  // Com o modo privacidade, o leitor de tela não lê a descrição escondida.
                  aria-label={mascarado ? `Sugestão ${i + 1} de ${sugestoes.length}` : s.descricao}
                >
                  <div className="rec-sugestao-cabeca">
                    <TextoSensivel className="rec-sugestao-nome">{s.descricao}</TextoSensivel>
                    <Valor
                      className="rec-valor"
                      centavos={s.valorCentavos}
                      moeda={moeda}
                      sinal={s.valorCentavos > 0}
                    />
                  </div>
                  {conta && <TextoSensivel className="rec-rot">{conta.nome}</TextoSensivel>}
                  <span className="rec-sugestao-texto">Visto em {vezesVistas(s.ocorrencias)}.</span>
                  <span className="rec-sugestao-texto">
                    Vira:{" "}
                    {comPontos([
                      categoria ?? "sem categoria",
                      repeticaoPorExtenso(s.regra, s.proximaEm).toLowerCase(),
                      `próxima ${diaDaRecorrente(s.proximaEm, hoje)}`,
                    ])}
                    .
                  </span>
                  <div className="rec-sugestao-acoes">
                    <Botao
                      tamanho="pequeno"
                      variante="primario"
                      disabled={gravacao.gravando}
                      onClick={() => aceitar(s)}
                    >
                      Criar recorrente
                    </Botao>
                    <Botao tamanho="pequeno" disabled={gravacao.gravando} onClick={() => recusar(s)}>
                      Agora não
                    </Botao>
                  </div>
                </Cartao>
              );
            })}
          </>
        )}
        <p className="rec-rot">
          A Tula sugere quando a mesma descrição aparece em 3 meses seguidos, com valor a até 10% de diferença
          e 28 a 31 dias entre um e outro. A sugestão dispensada não volta.
        </p>
        {gravacao.erro && (
          <p className="rec-erro" role="alert">
            {gravacao.erro}
          </p>
        )}
        <div className="tarefas-detalhe-espaco" />
        <div className="rec-acoes-fim">
          <Botao onClick={aoFechar}>Agora não</Botao>
          {sugestoes.length > 1 && (
            <Botao variante="primario" disabled={gravacao.gravando} onClick={aceitarTodas}>
              Criar as {sugestoes.length} recorrentes
            </Botao>
          )}
        </div>
      </div>
    </PainelDetalhe>
  );
}

// ---------- Nova recorrente ----------

function NovaRecorrente({
  dados,
  hoje,
  aoCriar,
  aoFechar,
}: {
  dados: DadosRecorrentes;
  hoje: string;
  aoCriar: () => void;
  aoFechar: () => void;
}) {
  const gravacao = useGravacao();
  const dentro = useFocoAoAbrir<HTMLFormElement>();
  const contas = opcoesDeConta(dados.contas);
  const [descricao, setDescricao] = useState("");
  const [valor, setValor] = useState("");
  const [categoriaId, setCategoriaId] = useState("");
  const [contaId, setContaId] = useState(contas[0]?.valor ?? "");
  const [repete, setRepete] = useState<Repete>("mes");
  const [diaTexto, setDiaTexto] = useState(String(Number(hoje.slice(8, 10))));
  const [comeca, setComeca] = useState(hoje);
  const [aviso, setAviso] = useState<string | null>(null);

  const moeda = dados.contas.find((c) => c.id === contaId)?.moeda ?? MOEDA_PADRAO;
  const lido = lerValor(valor);
  const quantia = lido === null || lido === 0 ? null : Math.abs(lido);
  const dia = lerDiaDoMes(diaTexto);
  const datas =
    comeca !== "" && (repete !== "mes" || dia !== null) ? proximasDatas(repete, dia ?? 1, comeca) : [];
  const nota = repete === "mes" && dia !== null ? notaDoDia(dia) : null;

  const criar = (e: FormEvent) => {
    e.preventDefault();
    setAviso(null);
    if (descricao.trim() === "") return setAviso("Escreva a descrição.");
    if (quantia === null) return setAviso("Escreva o valor estimado, como 148,60.");
    if (comeca === "") return setAviso("Escolha quando começa.");
    if (repete === "mes" && dia === null) return setAviso("Escolha o dia do mês, de 1 a 31.");
    gravacao.gravar(
      () =>
        servico.pedir("financas.criarRecorrente", {
          descricao: descricao.trim(),
          valorCentavos: -quantia,
          categoriaId: categoriaId === "" ? null : categoriaId,
          contaId: contaId === "" ? null : contaId,
          regra: regraDoFormulario(repete, dia ?? 1, comeca),
          comecaEm: comeca,
        }),
      () => aoCriar(),
    );
  };

  return (
    <PainelDetalhe rotulo="Nova recorrente" alto="Nova recorrente" aoFechar={aoFechar}>
      <form className="rec-detalhe" ref={dentro} onSubmit={criar} noValidate>
        <CampoDoForm rotulo="Descrição" valor={descricao} maxLength={500} aoMudar={setDescricao} />
        <CampoValorNovo valor={valor} moeda={moeda} aoMudar={setValor} />
        <div className="tarefas-detalhe-grade rec-grade">
          <ListaSuspensa
            rotulo="Categoria"
            valor={categoriaId}
            opcoes={[{ valor: "", rotulo: "Sem categoria" }, ...opcoesDeCategoria(dados.categorias, "gasto")]}
            aoMudar={setCategoriaId}
          />
          <ListaSuspensa
            rotulo="Conta"
            valor={contaId}
            opcoes={[...contas, { valor: "", rotulo: "Sem conta" }]}
            aoMudar={setContaId}
          />
        </div>
        <div className="rec-repete">
          <span className="tarefas-detalhe-rot">Repete</span>
          <Seletor rotulo="Repete" opcoes={REPETE} valor={repete} aoMudar={setRepete} />
        </div>
        <div className="tarefas-detalhe-grade rec-grade">
          {repete === "mes" && (
            <CampoDoForm
              rotulo="No dia"
              valor={diaTexto}
              maxLength={2}
              aoMudar={(t) => setDiaTexto(t.replace(/\D/g, ""))}
            />
          )}
          <CampoDoForm rotulo="Começa em" tipo="date" valor={comeca} aoMudar={setComeca} />
        </div>
        {datas.length > 0 && (
          <section className="rec-previa" aria-label="Próximas datas">
            <span className="rec-rot">Próximas</span>
            <ul className="rec-previa-lista">
              {datas.map((d) => (
                <li key={d} className="rec-previa-linha">
                  <span>{diaDaRecorrente(d, hoje)}</span>
                  {quantia !== null && <Valor className="rec-valor" centavos={-quantia} moeda={moeda} />}
                </li>
              ))}
            </ul>
            {nota && <span className="rec-rot">{nota}</span>}
          </section>
        )}
        <p className="rec-rot">
          Entra na previsão do mês e a Tula avisa 3 dias antes. O gasto continua chegando pelo extrato, pela
          captura ou por você.
        </p>
        {(aviso ?? gravacao.erro) && (
          <p className="rec-erro" role="alert">
            {aviso ?? gravacao.erro}
          </p>
        )}
        <div className="tarefas-detalhe-espaco" />
        <div className="rec-acoes-fim">
          <Botao onClick={aoFechar}>Cancelar</Botao>
          <Botao type="submit" variante="primario" disabled={gravacao.gravando}>
            Criar recorrente
          </Botao>
        </div>
      </form>
    </PainelDetalhe>
  );
}

/** Campo do formulário novo: guarda o que se digita; o Enter cria. */
function CampoDoForm({
  rotulo,
  tipo = "text",
  valor,
  aoMudar,
  maxLength,
}: {
  rotulo: string;
  tipo?: "text" | "date";
  valor: string;
  aoMudar: (valor: string) => void;
  maxLength?: number;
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
        onChange={(e) => aoMudar(e.target.value)}
      />
    </div>
  );
}

/** O campo que, com o modo privacidade ligado, vira texto mascarado só para ler. */
function SoLeitura({ rotulo, texto }: { rotulo: string; texto: string }) {
  return (
    <div className="tarefas-detalhe-campo">
      <span className="tarefas-detalhe-rot">{rotulo}</span>
      <span className="rec-fixo">
        <TextoSensivel>{texto}</TextoSensivel>
      </span>
    </div>
  );
}
