import type { AutorizacaoArquivo, Conta, Divida, Plano } from "@moductus/contrato";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { BarraOrcamento } from "../../componentes/BarraOrcamento.tsx";
import { Botao } from "../../componentes/Botao.tsx";
import { Cartao } from "../../componentes/Cartao.tsx";
import { Personagem } from "../../componentes/personagem/Personagem.tsx";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { Progresso } from "../../componentes/Progresso.tsx";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { useServico } from "../../nativo/eventos.ts";
import { useCanal } from "../../servico/conexao.ts";
import type { Destino } from "../areas.ts";
import { hojeNoFuso } from "../dia.ts";
import { LeituraPendente } from "../FaixaNuno.tsx";
import { EstadoVazio, Pagina } from "../Pagina.tsx";
import { useAgora } from "../tempo.ts";
import { AlvoDeArquivo } from "./AlvoDeArquivo.tsx";
import { entregarExtrato } from "./importar.ts";
import {
  diaEMesCurto,
  mesDoDia,
  mesVizinho,
  nomeDaCategoria,
  nomeDoMes,
  plural,
  useFuso,
} from "./lancamentos.ts";
import { NovoLancamento } from "./NovoLancamento.tsx";
import {
  dicaDaQuitacao,
  jurosAoMes,
  mesCurto,
  planosDoMes,
  prazoDoPlano,
  quandoFoi,
  quandoVence,
  terminoDaDivida,
  tituloDaVisao,
  tomDoGasto,
  ultimoExtrato,
  useVisaoDoMes,
  type DadosVisao,
} from "./visao.ts";
import "./VisaoDoMes.css";

type Ir = (destino: Destino) => void;

const maiuscula = (texto: string) => `${texto.charAt(0).toUpperCase()}${texto.slice(1)}`;

/** Partes de uma linha separadas por " · ", como no quadro. */
function comPontos(partes: readonly ReactNode[]): ReactNode {
  return partes.map((parte, i) => (
    <Fragment key={i}>
      {i > 0 && " · "}
      {parte}
    </Fragment>
  ));
}

/**
 * Finanças · Visão do mês (AreaFinancas.dc.html): o mês com a troca para o anterior, o saldo das
 * contas, o gasto contra o orçamento, a fatura aberta e a sobra; o orçamento por categoria, as
 * dívidas com a próxima parcela e a dica da Tula, os planos e as contas com o saldo e o último
 * extrato. Sem conta, o vazio leva a cadastrar uma ou importar o extrato. O alvo de soltar o
 * extrato ou comprovante fica no fim, e vale em qualquer ponto da janela.
 */
export function VisaoDoMes({ ir }: { ir: Ir }) {
  const canal = useCanal(useServico({ silencioso: true }));
  const agora = useAgora();
  const fuso = useFuso(canal);
  const hoje = hojeNoFuso(agora, fuso);
  const mesDeHoje = mesDoDia(hoje);
  const [mes, setMes] = useState<string | null>(null);
  const mesAtual = mes ?? mesDeHoje;
  const leitura = useVisaoDoMes(canal, mesAtual);
  const [novo, setNovo] = useState(false);
  const botaoNovo = useRef<HTMLButtonElement>(null);
  const devolverFoco = useRef(false);

  useEffect(() => {
    if (novo || !devolverFoco.current) return;
    devolverFoco.current = false;
    botaoNovo.current?.focus();
  }, [novo]);

  // O extrato solto ou escolhido aqui segue para a importação, que o lê ao abrir.
  const levarExtrato = (autorizacao: AutorizacaoArquivo) => {
    if (autorizacao.finalidade !== "extrato") return;
    entregarExtrato(autorizacao);
    ir({ area: "financas", secao: "importar" });
  };

  const dados = leitura.estado === "pronta" ? leitura.dados : leitura.ultimos;
  const semConta = dados !== null && !dados.contas.some((c) => c.ativa);
  const vazio = leitura.estado === "pronta" && semConta;

  // A última conta saiu com o novo lançamento aberto: no vazio não há onde lançar, e ele não volta
  // aberto quando uma conta chegar (ajuste de estado no próprio render, sem efeito).
  if (vazio && novo) setNovo(false);

  if (vazio) {
    return (
      <div className="financas-conteudo">
        <Pagina titulo="Finanças">
          <EstadoVazio
            agentes={["tula"]}
            titulo="Comece por uma conta"
            texto="A visão do mês junta o saldo, o gasto e o orçamento das suas contas. Cadastre a conta ou o cartão por onde o dinheiro passa, ou importe o extrato do banco."
            acoes={
              <>
                <Botao variante="primario" onClick={() => ir({ area: "financas", secao: "contas" })}>
                  Nova conta
                </Botao>
                <Botao onClick={() => ir({ area: "financas", secao: "importar" })}>Importar extrato</Botao>
              </>
            }
          />
          <AlvoDeArquivo aoAutorizar={levarExtrato} />
        </Pagina>
      </div>
    );
  }

  const anterior = mesVizinho(mesAtual, -1);
  const seguinte = mesVizinho(mesAtual, 1);
  const acoes = (
    <div className="visao-acoes">
      <Botao
        variante="fantasma"
        aria-label={`${maiuscula(nomeDoMes(anterior))}, o mês anterior`}
        onClick={() => setMes(anterior)}
      >
        ‹ {maiuscula(nomeDoMes(anterior))}
      </Botao>
      {mesAtual < mesDeHoje && (
        <Botao
          variante="fantasma"
          aria-label={`${maiuscula(nomeDoMes(seguinte))}, o mês seguinte`}
          onClick={() => setMes(seguinte === mesDeHoje ? null : seguinte)}
        >
          {maiuscula(nomeDoMes(seguinte))} ›
        </Botao>
      )}
      <Botao onClick={() => ir({ area: "financas", secao: "importar" })}>Importar extrato</Botao>
      {!novo && (
        <Botao ref={botaoNovo} variante="primario" onClick={() => setNovo(true)}>
          Novo lançamento
        </Botao>
      )}
    </div>
  );

  return (
    <>
      <div className="financas-conteudo visao" data-com-detalhe={novo || undefined}>
        <Pagina titulo={tituloDaVisao(mesAtual, hoje)} rotulo="Finanças" acao={acoes}>
          {leitura.estado === "pronta" ? (
            <div className="visao-corpo">
              <Numeros dados={leitura.dados} mes={mesAtual} hoje={hoje} />
              <div className="visao-colunas">
                <Orcamento dados={leitura.dados} mes={mesAtual} ir={ir} />
                <DividasEPlanos dados={leitura.dados} hoje={hoje} ir={ir} />
                <Contas dados={leitura.dados} fuso={fuso} hoje={hoje} ir={ir} />
              </div>
              <AlvoDeArquivo aoAutorizar={levarExtrato} />
            </div>
          ) : (
            <LeituraPendente
              agente="tula"
              oQue="o seu mês"
              tentarDeNovo={leitura.estado === "falhou" ? leitura.tentarDeNovo : undefined}
            />
          )}
        </Pagina>
      </div>
      {novo && dados && (
        <NovoLancamento
          contas={dados.contas}
          categorias={dados.categorias}
          hoje={hoje}
          contaPadrao={null}
          aoLancar={(l) => {
            // O lançamento de outro mês leva a visão para o mês dele, onde ele conta.
            if (mesDoDia(l.data) !== mesAtual)
              setMes(mesDoDia(l.data) === mesDeHoje ? null : mesDoDia(l.data));
            devolverFoco.current = true;
            setNovo(false);
          }}
          aoFechar={() => {
            devolverFoco.current = true;
            setNovo(false);
          }}
        />
      )}
    </>
  );
}

// ---------- Os quatro números ----------

function Numeros({ dados, mes, hoje }: { dados: DadosVisao; mes: string; hoje: string }) {
  const { totais, orcamento, faturas, sobraPrevista } = dados.resumo;
  const deHoje = mesDoDia(hoje) === mes;
  // Com o modo privacidade, a cor da sobra contaria se ela é positiva ou negativa.
  const mascarado = usePrivacidade();
  const emReal = faturas.filter((f) => f.moeda === totais.moeda);
  const proxima = emReal[0] ?? null;
  const aPagar = emReal.some((f) => f.fatura.estado === "fechada");
  const nomeDoCartao = (id: string) => dados.contas.find((c) => c.id === id)?.nome ?? "Cartão";

  let notaFatura: ReactNode;
  if (dados.resumo.cartoes === 0) notaFatura = "nenhum cartão";
  else if (!proxima) notaFatura = "nenhuma fatura em aberto";
  else if (emReal.length === 1)
    notaFatura = comPontos([
      <TextoSensivel key="cartao">{nomeDoCartao(proxima.contaId)}</TextoSensivel>,
      `vence ${quandoVence(proxima.fatura.venceEm, hoje)}`,
    ]);
  else
    notaFatura = comPontos([
      plural(emReal.length, "cartão", "cartões"),
      `a primeira vence ${quandoVence(proxima.fatura.venceEm, hoje)}`,
    ]);

  // No mês de hoje, a sobra é a prevista: o que ainda entra e vence até o fim do mês; num mês que
  // passou, é a que ficou.
  const sobra = deHoje ? sobraPrevista.sobraCentavos : totais.sobraCentavos;
  const numeros: { rotulo: string; valor: ReactNode; nota: ReactNode; tom?: string | null }[] = [
    {
      rotulo: "Saldo nas contas",
      valor: <Valor centavos={dados.resumo.saldoCentavos} />,
      // Saldo é o de hoje; num mês que já passou, a nota diz isso.
      nota: `${plural(dados.resumo.contasNoSaldo, "conta", "contas")}${deHoje ? "" : ", hoje"}`,
    },
    {
      rotulo: "Gasto no mês",
      valor: <Valor centavos={totais.saidasCentavos} moeda={totais.moeda} />,
      nota:
        orcamento === null
          ? `${plural(totais.lancamentosSaida, "lançamento", "lançamentos")}, sem transferências`
          : orcamento.percentualDoMes === null
            ? `${orcamento.percentual}% do orçamento`
            : `${orcamento.percentual}% do orçamento, com ${orcamento.percentualDoMes}% do mês`,
      tom: tomDoGasto(orcamento?.situacao ?? null),
    },
    {
      // A da vez pode ser a fechada que ainda não foi paga: aí o número diz "a pagar".
      rotulo: aPagar ? "Fatura a pagar" : "Fatura aberta",
      valor: <Valor centavos={dados.resumo.faturaCentavos} />,
      nota: notaFatura,
    },
    {
      rotulo: deHoje ? "Sobra prevista" : "Sobra",
      valor: <Valor centavos={sobra} moeda={totais.moeda} />,
      nota: deHoje ? (
        "depois das contas fixas"
      ) : (
        <>
          <Valor centavos={totais.entradasCentavos} moeda={totais.moeda} /> de entradas
        </>
      ),
      tom: mascarado ? null : sobra > 0 ? "sucesso" : sobra < 0 ? "perigo" : null,
    },
  ];

  return (
    <div className="visao-numeros">
      {numeros.map((n) => (
        <section key={n.rotulo} className="visao-numero" aria-label={n.rotulo}>
          <span className="visao-rot">{n.rotulo}</span>
          <span className="visao-numero-valor">{n.valor}</span>
          <span className="visao-numero-nota" data-tom={n.tom ?? undefined}>
            {n.nota}
          </span>
        </section>
      ))}
    </div>
  );
}

// ---------- Seções ----------

function Secao({ titulo, meta, children }: { titulo: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <Cartao como="section" className="visao-secao" aria-label={titulo}>
      <div className="visao-secao-cabeca">
        <h2 className="visao-secao-titulo">{titulo}</h2>
        {meta && <span className="visao-rot">{meta}</span>}
      </div>
      {children}
    </Cartao>
  );
}

/** Seção sem nada ainda: uma linha que diz isso e o caminho para começar. */
function Vazio({ texto, acao, aoAgir }: { texto: string; acao: string; aoAgir: () => void }) {
  return (
    <div className="visao-vazio">
      <p className="visao-rot">{texto}</p>
      <Botao tamanho="pequeno" onClick={aoAgir}>
        {acao}
      </Botao>
    </div>
  );
}

function Orcamento({ dados, mes, ir }: { dados: DadosVisao; mes: string; ir: Ir }) {
  const { orcamento } = dados;
  return (
    <Secao
      titulo="Orçamento por categoria"
      meta={
        orcamento.linhas.length > 0 && (
          <span className="visao-de">
            <Valor centavos={orcamento.gastoCentavos} semCentavos /> de{" "}
            <Valor centavos={orcamento.limiteCentavos} semCentavos />
          </span>
        )
      }
    >
      {orcamento.linhas.length === 0 ? (
        <Vazio
          texto={`Nenhum limite em ${nomeDoMes(mes)}.`}
          acao="Definir orçamento"
          aoAgir={() => ir({ area: "financas", secao: "orcamento" })}
        />
      ) : (
        orcamento.linhas.map((linha) => (
          <BarraOrcamento
            key={linha.orcamentoId}
            nome={nomeDaCategoria(dados.categorias, linha.categoriaId) ?? "Categoria"}
            linha={linha}
          />
        ))
      )}
    </Secao>
  );
}

function DividasEPlanos({ dados, hoje, ir }: { dados: DadosVisao; hoje: string; ir: Ir }) {
  // A parte que o serviço não respondeu fica fora: "nenhuma dívida" seria mentira.
  if (dados.dividas === null && dados.planos === null) return <div />;
  const irDividas = () => ir({ area: "financas", secao: "dividas" });
  return (
    <div className="visao-pilha">
      {dados.dividas !== null && <Dividas dividas={dados.dividas} dados={dados} aoAbrir={irDividas} />}
      {dados.planos !== null && <Planos planos={planosDoMes(dados.planos)} hoje={hoje} aoAbrir={irDividas} />}
    </div>
  );
}

/**
 * Quem termina na dica: a simulação deixa fora a dívida sem juros ou sem parcela, então "as
 * dívidas" só quando todas entraram; uma só é dita pelo nome, se houver outras na lista.
 */
function quemTermina(simuladas: readonly string[], dividas: readonly Divida[]): string {
  if (simuladas.length === dividas.length) return dividas.length === 1 ? "termina" : "as dívidas terminam";
  if (simuladas.length === 1) {
    const nome = dividas.find((d) => d.id === simuladas[0])?.nome;
    return nome ? `${nome} termina` : "termina";
  }
  return `as ${simuladas.length} dívidas com juros e parcela terminam`;
}

function Dividas({ dividas, dados, aoAbrir }: { dividas: Divida[]; dados: DadosVisao; aoAbrir: () => void }) {
  const dica = dicaDaQuitacao(dados.simulacao);
  return (
    <Secao titulo="Dívidas" meta={dividas.length > 0 && plural(dividas.length, "ativa", "ativas")}>
      {dividas.length === 0 ? (
        <Vazio texto="Nenhuma dívida em aberto." acao="Cadastrar dívida" aoAgir={aoAbrir} />
      ) : (
        <>
          {dividas.map((d) => {
            const termina = terminoDaDivida(dados.simulacao, d.id);
            const partes: ReactNode[] = [
              d.jurosMensalBp > 0 ? `${jurosAoMes(d.jurosMensalBp)} ao mês` : "sem juros",
            ];
            if (d.parcelaCentavos !== null) {
              partes.push(
                <Fragment key="parcela">
                  {d.parcelasRestantes !== null
                    ? `${plural(d.parcelasRestantes, "parcela", "parcelas")} de `
                    : "parcela de "}
                  <Valor centavos={d.parcelaCentavos} />
                </Fragment>,
              );
            }
            if (d.proximaParcelaEm !== null) partes.push(`a próxima em ${diaEMesCurto(d.proximaParcelaEm)}`);
            if (termina !== null) partes.push(`termina em ${mesCurto(termina)}`);
            return (
              <article key={d.id} className="visao-item" aria-label={d.nome}>
                <div className="visao-item-cabeca">
                  <span className="visao-item-nome visao-forte">{d.nome}</span>
                  <Valor className="visao-num" centavos={d.saldoCentavos} />
                </div>
                <span className="visao-rot">{comPontos(partes)}</span>
              </article>
            );
          })}
          {dica && (
            <div className="visao-dica">
              <Personagem agente="tula" modo="cabeca" tamanho="aviso" estado="ocioso" />
              <p className="visao-dica-texto">
                Com <Valor centavos={dica.extraCentavos} semCentavos /> a mais por mês,{" "}
                {quemTermina(dica.dividas, dividas)} em {mesCurto(dica.terminaEm)}
                {dica.economiaCentavos > 0 && (
                  <>
                    {" "}
                    e você paga <Valor centavos={dica.economiaCentavos} /> a menos de juros
                  </>
                )}
                .
              </p>
            </div>
          )}
          <div className="visao-rodape visao-rodape--fim">
            <Botao tamanho="pequeno" onClick={aoAbrir}>
              Simular outro valor
            </Botao>
          </div>
        </>
      )}
    </Secao>
  );
}

const percentualGuardado = (p: Plano) =>
  Math.round((Math.max(0, p.guardadoCentavos) / p.valorAlvoCentavos) * 100);

function notaDoPlano(p: Plano, hoje: string): ReactNode {
  if (p.estado === "pausado") return "pausado";
  if (p.prazo === null) return "sem prazo";
  if (p.prazoPassou) return `o prazo era ${diaEMesCurto(p.prazo)}`;
  if (p.aporteMensalSugeridoCentavos === null) return `até ${prazoDoPlano(p.prazo, hoje)}`;
  return (
    <>
      <Valor centavos={p.aporteMensalSugeridoCentavos} semCentavos /> por mês até{" "}
      {prazoDoPlano(p.prazo, hoje)}
    </>
  );
}

function Planos({ planos, hoje, aoAbrir }: { planos: Plano[]; hoje: string; aoAbrir: () => void }) {
  return (
    <Secao titulo="Planos">
      {planos.length === 0 ? (
        <Vazio texto="Nenhum plano em andamento." acao="Criar plano" aoAgir={aoAbrir} />
      ) : (
        planos.map((p) => (
          <article key={p.id} className="visao-item" aria-label={p.nome}>
            <div className="visao-item-cabeca">
              <span className="visao-item-nome">{p.nome}</span>
              <span className="visao-num visao-de">
                <Valor centavos={p.guardadoCentavos} semCentavos /> de{" "}
                <Valor centavos={p.valorAlvoCentavos} semCentavos />
              </span>
            </div>
            <Progresso
              rotulo={`Plano ${p.nome}`}
              valor={percentualGuardado(p)}
              textoValor={`${percentualGuardado(p)}% guardado`}
            />
            <span className="visao-rot">{notaDoPlano(p, hoje)}</span>
          </article>
        ))
      )}
    </Secao>
  );
}

const TIPO_DA_CONTA: Record<Exclude<Conta["tipo"], "cartao">, string> = {
  corrente: "Conta corrente",
  poupanca: "Poupança",
  carteira: "Carteira",
  investimento: "Investimento",
};

function tipoDaConta(c: Conta): ReactNode {
  if (c.tipo !== "cartao") return TIPO_DA_CONTA[c.tipo];
  const fecha = c.diaFechamento !== null ? `fecha dia ${c.diaFechamento}` : null;
  if (c.limiteCentavos === null) return comPontos(["Cartão", ...(fecha ? [fecha] : [])]);
  return comPontos([
    <Fragment key="limite">
      Limite <Valor centavos={c.limiteCentavos} moeda={c.moeda} semCentavos />
    </Fragment>,
    ...(fecha ? [fecha] : []),
  ]);
}

function Contas({ dados, fuso, hoje, ir }: { dados: DadosVisao; fuso: string | null; hoje: string; ir: Ir }) {
  const ativas = dados.contas.filter((c) => c.ativa);
  const extrato = dados.importacoes && ultimoExtrato(dados.importacoes);
  const contaDoExtrato = extrato && dados.contas.find((c) => c.id === extrato.contaId);
  return (
    <Secao titulo="Contas e cartões" meta="saldo">
      <ul className="visao-contas">
        {ativas.map((c) => (
          <li key={c.id} className="visao-conta">
            <div className="visao-conta-nome">
              <TextoSensivel>{c.nome}</TextoSensivel>
              <span className="visao-rot">{tipoDaConta(c)}</span>
            </div>
            <Valor className="visao-num" centavos={c.saldoCentavos} moeda={c.moeda} />
          </li>
        ))}
      </ul>
      <div className="visao-rodape">
        <span className="visao-rot">
          {dados.importacoes === null ? null : extrato ? (
            <>
              Último extrato:{" "}
              <TextoSensivel>{contaDoExtrato ? contaDoExtrato.nome : extrato.arquivoNome}</TextoSensivel>,{" "}
              {quandoFoi(extrato.criadoEm, fuso, hoje)}
            </>
          ) : (
            "Nenhum extrato importado ainda."
          )}
        </span>
        <Botao tamanho="pequeno" onClick={() => ir({ area: "financas", secao: "contas" })}>
          Nova conta
        </Botao>
      </div>
    </Secao>
  );
}
