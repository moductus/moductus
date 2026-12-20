import type { Categoria, GastoCom, Lancamento, OrcamentoMes } from "@moductus/contrato";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { Cartao } from "../../componentes/Cartao.tsx";
import { FalaAgente } from "../../componentes/FalaAgente.tsx";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { Progresso } from "../../componentes/Progresso.tsx";
import { Seletor } from "../../componentes/Seletor.tsx";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { useServico } from "../../nativo/eventos.ts";
import { servico, useCanal } from "../../servico/conexao.ts";
import type { Destino } from "../areas.ts";
import { hojeNoFuso } from "../dia.ts";
import { LeituraPendente } from "../FaixaNuno.tsx";
import { Pagina } from "../Pagina.tsx";
import { ListaSuspensa, PainelDetalhe } from "../tarefas/PecasDetalhe.tsx";
import { useAgora } from "../tempo.ts";
import {
  diaEMes,
  ESPERA_BUSCA_MS,
  mesDoDia,
  mesVizinho,
  nomeDaCategoria,
  nomeDoMes,
  plural,
  tituloDoMes,
  useFuso,
} from "./lancamentos.ts";
import {
  ateODia,
  categoriaDaBusca,
  falaDoMes,
  lerPeriodo,
  linhasDaTabela,
  listaDeMeses,
  mediaDosAnteriores,
  mesAbreviado,
  mesesDoGrafico,
  ondeFoi,
  opcoesDePeriodo,
  pedidoDoGastoCom,
  semMesesAnteriores,
  somados,
  useGastoCom,
  useLancamentosDoPedido,
  useRelatorio,
  useVersaoDasFinancas,
  type DadosRelatorio,
  type LinhaDaTabela,
  type Periodo,
  type Procurar,
} from "./relatorios.ts";
import "./Relatorios.css";

type Ir = (destino: Destino) => void;
type Aberto = { tipo: "categoria"; id: string } | { tipo: "gasto" };

const PROCURAR: readonly { valor: Procurar; rotulo: string }[] = [
  { valor: "categoria", rotulo: "Categoria" },
  { valor: "texto", rotulo: "Texto" },
];

const maiuscula = (texto: string) => `${texto.charAt(0).toUpperCase()}${texto.slice(1)}`;

/** "em outubro" (com o ano, se não é o de hoje) ou "de ago a nov 2026". */
function noPeriodo(periodo: Periodo, hoje: string): string {
  if (periodo.mes === null) return `de ${periodo.rotulo.charAt(0).toLowerCase()}${periodo.rotulo.slice(1)}`;
  const ano = periodo.mes.slice(0, 4) === hoje.slice(0, 4) ? "" : ` de ${Number(periodo.mes.slice(0, 4))}`;
  return `em ${nomeDoMes(periodo.mes)}${ano}`;
}

/** A diferença contra a média com o sinal escrito ("+ R$ 255,62", "− R$ 54,21", "igual"). */
function Diferenca({ centavos }: { centavos: number }) {
  const mascarado = usePrivacidade();
  if (centavos === 0) return <span className="rel-num">igual</span>;
  // Com o modo privacidade, o sinal contaria se gastou mais ou menos.
  return (
    <span className="rel-num">
      {!mascarado && (centavos > 0 ? "+ " : "− ")}
      <Valor centavos={Math.abs(centavos)} />
    </span>
  );
}

/**
 * Finanças · Relatórios (RelatorioMes.dc.html): o "quanto gastei com" por categoria ou texto num
 * período, o mês por categoria contra a média dos três anteriores, as saídas e a sobra de cada mês e
 * a fala da Tula. Os números vêm do serviço, os mesmos da ferramenta da Tula; clicar numa categoria
 * abre os quatro meses dela, o limite e onde o dinheiro foi.
 */
export function Relatorios({ ir }: { ir: Ir }) {
  const canal = useCanal(useServico({ silencioso: true }));
  const agora = useAgora();
  const fuso = useFuso(canal);
  const hoje = hojeNoFuso(agora, fuso);
  const mesDeHoje = mesDoDia(hoje);
  const [mes, setMes] = useState<string | null>(null);
  const mesAtual = mes ?? mesDeHoje;
  const versao = useVersaoDasFinancas();
  const leitura = useRelatorio(canal, mesAtual, versao);
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const quemAbriu = useRef<HTMLElement | null>(null);
  const devolverFoco = useRef(false);

  // A pergunta fica na página: o período começa no mês de hoje e não segue as setas do relatório.
  const [procurar, setProcurar] = useState<Procurar>("categoria");
  const [texto, setTexto] = useState("");
  const [busca, setBusca] = useState("");
  const [periodoChave, setPeriodoChave] = useState(mesDeHoje);
  useEffect(() => {
    const relogio = setTimeout(() => setBusca(texto), ESPERA_BUSCA_MS);
    return () => clearTimeout(relogio);
  }, [texto]);

  useEffect(() => {
    if (aberto !== null || !devolverFoco.current) return;
    devolverFoco.current = false;
    if (quemAbriu.current?.isConnected) quemAbriu.current.focus();
    quemAbriu.current = null;
  }, [aberto]);

  const abrir = (a: Aberto) => {
    if (aberto === null && document.activeElement instanceof HTMLElement)
      quemAbriu.current = document.activeElement;
    setAberto(a);
  };
  const fechar = () => {
    devolverFoco.current = true;
    setAberto(null);
  };

  const dados = leitura.estado === "pronta" ? leitura.dados : leitura.ultimos;
  const categorias = dados?.categorias ?? [];
  const periodo = lerPeriodo(periodoChave);
  const categoria = procurar === "categoria" ? categoriaDaBusca(busca, categorias) : null;
  const pedido = pedidoDoGastoCom(procurar, busca, categoria, periodo);
  const mesAnterior = periodo.mes === null ? null : mesVizinho(periodo.mes, -1);
  const gasto = useGastoCom(canal, pedido, mesAnterior, versao);

  // A pergunta apagada (ou sem categoria que bata) fecha o painel da resposta, sem tirar o foco do campo.
  if (aberto?.tipo === "gasto" && pedido === null) setAberto(null);

  const trocarMes = (delta: number) => {
    const novo = mesVizinho(mesAtual, delta);
    setMes(novo === mesDeHoje ? null : novo);
    if (aberto?.tipo === "categoria") setAberto(null);
  };
  const acoes = (
    <div className="rel-acoes">
      <Botao tamanho="pequeno" aria-label="Mês anterior" onClick={() => trocarMes(-1)}>
        ‹
      </Botao>
      <span className="rel-mes" aria-live="polite">
        {tituloDoMes(mesAtual)}
      </span>
      <Botao
        tamanho="pequeno"
        aria-label="Próximo mês"
        disabled={mesAtual >= mesDeHoje}
        onClick={() => trocarMes(1)}
      >
        ›
      </Botao>
    </div>
  );

  const pergunta = {
    procurar,
    texto,
    busca,
    categoriaNome: categoria ? nomeDaCategoria(categorias, categoria.id) : null,
    periodo,
    opcoes: opcoesDePeriodo(mesDeHoje),
    resposta: gasto.resposta,
    esperando: pedido !== null && gasto.resposta === null && !gasto.erro,
    erro: gasto.erro,
    tentarDeNovo: gasto.tentarDeNovo,
  };

  let corpo: ReactNode;
  if (leitura.estado !== "pronta") {
    corpo = (
      <LeituraPendente
        agente="tula"
        oQue="os seus relatórios"
        tentarDeNovo={leitura.estado === "falhou" ? leitura.tentarDeNovo : undefined}
      />
    );
  } else if (semMesesAnteriores(leitura.dados.relatorio)) {
    corpo = <PrimeiroMes dados={leitura.dados} hoje={hoje} ir={ir} />;
  } else {
    corpo = (
      <div className="rel-colunas">
        <PorCategoria
          dados={leitura.dados}
          hoje={hoje}
          aberta={aberto?.tipo === "categoria" ? aberto.id : null}
          aoAbrir={(id) => abrir({ tipo: "categoria", id })}
        />
        <SaidasPorMes dados={leitura.dados} hoje={hoje} ir={ir} />
      </div>
    );
  }

  const linhaAberta =
    aberto?.tipo === "categoria" && leitura.estado === "pronta"
      ? leitura.dados.relatorio.linhas.find((l) => l.categoriaId === aberto.id)
      : undefined;

  return (
    <>
      <div className="rel-conteudo" data-com-detalhe={aberto !== null || undefined}>
        <Pagina titulo="Relatórios" rotulo="Finanças" acao={acoes}>
          <div className="rel-corpo">
            <QuantoGastei
              pergunta={pergunta}
              hoje={hoje}
              aoProcurar={setProcurar}
              aoEscrever={setTexto}
              aoPeriodo={setPeriodoChave}
              aoVer={() => abrir({ tipo: "gasto" })}
            />
            {corpo}
          </div>
        </Pagina>
      </div>
      {aberto?.tipo === "categoria" && linhaAberta && leitura.estado === "pronta" && (
        <DetalheCategoria
          key={`${aberto.id}-${mesAtual}`}
          dados={leitura.dados}
          categoriaId={aberto.id}
          hoje={hoje}
          versao={versao}
          ir={ir}
          aoFechar={fechar}
        />
      )}
      {aberto?.tipo === "gasto" && (
        <DetalheGasto
          pergunta={pergunta}
          resposta={gasto.resposta?.resposta ?? null}
          categorias={categorias}
          hoje={hoje}
          versao={versao}
          aoFechar={fechar}
        />
      )}
    </>
  );
}

/** O foco vai ao alto do painel quando ele abre (o título, que se lê primeiro): o Esc fecha de dentro. */
function useFocoAoAbrir<T extends HTMLElement = HTMLHeadingElement>() {
  const alvo = useRef<T>(null);
  useEffect(() => alvo.current?.focus(), []);
  return alvo;
}

/** O que não veio do serviço, com o "Tentar de novo" ao lado. */
function ErroComTentar({ texto, tentarDeNovo }: { texto: string; tentarDeNovo: () => void }) {
  return (
    <div className="rel-falha">
      <p className="rel-erro" role="alert">
        {texto}
      </p>
      <Botao tamanho="pequeno" onClick={tentarDeNovo}>
        Tentar de novo
      </Botao>
    </div>
  );
}

// ---------- Quanto gastei com ----------

interface Pergunta {
  procurar: Procurar;
  texto: string;
  busca: string;
  categoriaNome: string | null;
  periodo: Periodo;
  opcoes: Periodo[];
  resposta: { resposta: GastoCom; anterior: GastoCom | null } | null;
  esperando: boolean;
  erro: boolean;
  tentarDeNovo: () => void;
}

/** O que a resposta soma, em palavras: "com Casa › Mercado" ou "com "pizzaria" na descrição". */
function doQue(p: Pergunta): string {
  return p.procurar === "categoria" ? `com ${p.categoriaNome ?? ""}` : `com "${p.busca.trim()}" na descrição`;
}

function QuantoGastei({
  pergunta: p,
  hoje,
  aoProcurar,
  aoEscrever,
  aoPeriodo,
  aoVer,
}: {
  pergunta: Pergunta;
  hoje: string;
  aoProcurar: (p: Procurar) => void;
  aoEscrever: (texto: string) => void;
  aoPeriodo: (chave: string) => void;
  aoVer: () => void;
}) {
  const idBusca = useId();
  const busca = p.busca.trim();
  let resultado: ReactNode;
  if (busca === "") {
    resultado = (
      <p className="rel-rot">
        Escreva uma categoria, como mercado, ou um texto da descrição, como pizzaria. A Tula responde a mesma
        pergunta na conversa, com a mesma conta.
      </p>
    );
  } else if (p.procurar === "categoria" && p.categoriaNome === null) {
    resultado = (
      <p className="rel-rot">
        Nenhuma categoria de gasto com &quot;{busca}&quot;. Procure no texto da descrição.
      </p>
    );
  } else if (p.erro) {
    resultado = <ErroComTentar texto="Não consegui responder agora." tentarDeNovo={p.tentarDeNovo} />;
  } else if (p.resposta) {
    const { resposta, anterior } = p.resposta;
    resultado = (
      <div className="rel-resposta">
        <Valor className="rel-resposta-valor" centavos={resposta.gastoCentavos} />
        <span className="rel-resposta-texto">
          {doQue(p)} {noPeriodo(p.periodo, hoje)}
          {resposta.lancamentos > 0
            ? `, em ${plural(resposta.lancamentos, "lançamento", "lançamentos")}`
            : ""}
          .
          {anterior && p.periodo.mes && (
            <>
              {" "}
              Em {nomeDoMes(mesVizinho(p.periodo.mes, -1))}, <Valor centavos={anterior.gastoCentavos} />.
            </>
          )}
        </span>
        {resposta.lancamentos > 0 && (
          <Botao tamanho="pequeno" onClick={aoVer}>
            {resposta.lancamentos === 1 ? "Ver o lançamento" : `Ver os ${resposta.lancamentos}`}
          </Botao>
        )}
      </div>
    );
  } else {
    resultado = <p className="rel-rot">Somando…</p>;
  }

  return (
    <Cartao como="section" className="rel-pergunta" aria-label="Quanto gastei com">
      <div className="rel-pergunta-campos">
        <div className="tarefas-detalhe-campo rel-pergunta-busca">
          <label htmlFor={idBusca} className="tarefas-detalhe-rot">
            Quanto gastei com
          </label>
          <input
            id={idBusca}
            type="search"
            className="tarefas-detalhe-entrada"
            value={p.texto}
            maxLength={200}
            placeholder={p.procurar === "categoria" ? "mercado" : "pizzaria"}
            onChange={(e) => aoEscrever(e.target.value)}
          />
        </div>
        <div className="rel-pergunta-onde">
          <span className="tarefas-detalhe-rot">Procurar em</span>
          <Seletor rotulo="Procurar em" opcoes={PROCURAR} valor={p.procurar} aoMudar={aoProcurar} />
        </div>
        <ListaSuspensa
          rotulo="Período"
          className="rel-pergunta-periodo"
          valor={p.periodo.chave}
          opcoes={p.opcoes.map((o) => ({ valor: o.chave, rotulo: o.rotulo }))}
          aoMudar={aoPeriodo}
        />
      </div>
      <div aria-live="polite">{resultado}</div>
    </Cartao>
  );
}

// ---------- O mês por categoria ----------

function NomeDaLinha({ linha }: { linha: LinhaDaTabela }) {
  return (
    <>
      <span
        className="rel-cor"
        data-nivel={linha.nivel}
        style={linha.cor ? { background: linha.cor } : undefined}
        aria-hidden="true"
      />
      <span className="rel-nome" data-sem-categoria={linha.categoriaId === null || undefined}>
        {linha.nome ?? "sem categoria"}
      </span>
    </>
  );
}

function PorCategoria({
  dados,
  hoje,
  aberta,
  aoAbrir,
}: {
  dados: DadosRelatorio;
  hoje: string;
  aberta: string | null;
  aoAbrir: (id: string) => void;
}) {
  const { relatorio } = dados;
  const linhas = linhasDaTabela(relatorio, dados.categorias);
  const dia = ateODia(relatorio.mes, hoje);
  const maior = Math.max(1, ...linhas.filter((l) => l.nivel === 0).map((l) => l.gastoCentavos));
  const titulo = `${maiuscula(nomeDoMes(relatorio.mes))} por categoria`;
  const meses = listaDeMeses(relatorio.anteriores);
  const mediaTotal = mediaDosAnteriores(relatorio.totaisAnteriores.map((t) => t.saidasCentavos));
  return (
    <Cartao como="section" className="rel-secao" aria-label={titulo}>
      <div className="rel-secao-cabeca">
        <h2 className="rel-secao-titulo">{titulo}</h2>
        <span className="rel-rot">
          {dia !== null
            ? `até o dia ${dia}, contra a média dos meses inteiros de ${meses}`
            : `contra a média de ${meses}`}
        </span>
      </div>
      {linhas.length === 0 ? (
        <p className="rel-rot">Nenhum gasto em {nomeDoMes(relatorio.mes)}.</p>
      ) : (
        <table className="rel-tabela">
          <thead>
            <tr>
              <th scope="col">Categoria</th>
              <th scope="col">Do mês</th>
              <th scope="col" className="rel-direita">
                {dia !== null ? `Até dia ${dia}` : "No mês"}
              </th>
              <th scope="col" className="rel-direita">
                Média
              </th>
              <th scope="col" className="rel-direita">
                Diferença
              </th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <tr
                key={l.categoriaId ?? "sem"}
                className="rel-linha"
                data-nivel={l.nivel}
                data-aberta={(l.categoriaId !== null && l.categoriaId === aberta) || undefined}
              >
                <th scope="row" className="rel-categoria">
                  {l.categoriaId === null ? (
                    <span className="rel-categoria-nome">
                      <NomeDaLinha linha={l} />
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="rel-categoria-nome rel-abrir"
                      aria-expanded={l.categoriaId === aberta}
                      onClick={() => aoAbrir(l.categoriaId!)}
                    >
                      <NomeDaLinha linha={l} />
                    </button>
                  )}
                </th>
                <td>
                  <span className="rel-parte">
                    <Progresso
                      rotulo={`${l.nome ?? "Sem categoria"} no mês`}
                      valor={l.gastoCentavos}
                      maximo={maior}
                      textoValor={`${l.percentual}% do mês`}
                      tom={l.nivel === 1 || l.categoriaId === null ? "neutro" : "destaque"}
                    />
                    <span className="rel-percentual">{l.percentual}%</span>
                  </span>
                </td>
                <td className="rel-direita">
                  <Valor className="rel-num" centavos={l.gastoCentavos} />
                </td>
                <td className="rel-direita">
                  <Valor className="rel-num" centavos={l.mediaCentavos} />
                </td>
                <td className="rel-direita">
                  <Diferenca centavos={l.diferencaCentavos} />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="rel-total">
              <th scope="row">Total</th>
              <td />
              <td className="rel-direita">
                <Valor className="rel-num" centavos={relatorio.totais.saidasCentavos} />
              </td>
              <td className="rel-direita">
                <Valor className="rel-num" centavos={mediaTotal} />
              </td>
              <td className="rel-direita">
                <Diferenca centavos={relatorio.totais.saidasCentavos - mediaTotal} />
              </td>
            </tr>
          </tfoot>
        </table>
      )}
      <p className="rel-rot">Transferências e pagamento de fatura ficam de fora.</p>
    </Cartao>
  );
}

// ---------- Saídas por mês ----------

function SaidasPorMes({ dados, hoje, ir }: { dados: DadosRelatorio; hoje: string; ir: Ir }) {
  const { relatorio } = dados;
  const meses = mesesDoGrafico(relatorio);
  const maior = Math.max(1, ...meses.map((m) => m.saidasCentavos));
  const dia = ateODia(relatorio.mes, hoje);
  const fala = falaDoMes(relatorio, hoje);
  const semCategoria = dados.resumo?.porCategoria.find((c) => c.categoriaId === null);
  const nome = maiuscula(nomeDoMes(relatorio.mes));
  return (
    <Cartao como="section" className="rel-secao" aria-label="Saídas por mês">
      <div className="rel-secao-cabeca">
        <h2 className="rel-secao-titulo">Saídas por mês</h2>
        <span className="rel-rot">meses inteiros</span>
      </div>
      <ul className="rel-grafico">
        {meses.map((m) => {
          const atual = m.mes === relatorio.mes;
          return (
            <li key={m.mes} className="rel-coluna" data-atual={atual || undefined}>
              <Valor className="rel-coluna-valor" centavos={m.saidasCentavos} semCentavos />
              <span className="rel-coluna-trilho" aria-hidden="true">
                <span
                  className="rel-coluna-barra"
                  style={{ height: `${(m.saidasCentavos / maior) * 100}%` }}
                />
              </span>
              <span className="rel-coluna-mes">
                {mesAbreviado(m.mes)}
                {atual && dia !== null ? `, até ${dia}` : ""}
              </span>
            </li>
          );
        })}
      </ul>
      <dl className="rel-sobras">
        {meses.map((m) => (
          <div key={m.mes} className="rel-sobra">
            <dt>
              Sobra em {nomeDoMes(m.mes)}
              {m.mes === relatorio.mes && dia !== null ? ", até hoje" : ""}
            </dt>
            <dd>
              <Valor className="rel-num" centavos={m.sobraCentavos} />
            </dd>
          </div>
        ))}
      </dl>
      {(fala || (semCategoria && semCategoria.lancamentos > 0)) && (
        <FalaAgente
          agente="tula"
          tamanho="aviso"
          acao={
            semCategoria &&
            semCategoria.lancamentos > 0 && (
              <Botao tamanho="pequeno" onClick={() => ir({ area: "financas", secao: "lancamentos" })}>
                {semCategoria.lancamentos === 1
                  ? "Revisar o lançamento"
                  : `Revisar os ${semCategoria.lancamentos}`}
              </Botao>
            )
          }
        >
          {fala && (
            <>
              {nome} {fala.emAndamento ? "já passou " : "ficou "}
              <Valor centavos={fala.diferencaCentavos} />{" "}
              {fala.emAndamento ? "da média" : fala.lado === "acima" ? "acima da média" : "abaixo da média"}{" "}
              dos 3 meses anteriores.
            </>
          )}
          {semCategoria && semCategoria.lancamentos > 0 && (
            <>
              {fala ? " " : ""}
              <Valor centavos={semCategoria.gastoCentavos} />{" "}
              {semCategoria.lancamentos === 1
                ? "do mês é 1 lançamento ainda sem categoria."
                : `do mês são ${semCategoria.lancamentos} lançamentos ainda sem categoria.`}
            </>
          )}
        </FalaAgente>
      )}
    </Cartao>
  );
}

// ---------- Sem meses para comparar ----------

function PrimeiroMes({ dados, hoje, ir }: { dados: DadosRelatorio; hoje: string; ir: Ir }) {
  const { relatorio } = dados;
  const linhas = linhasDaTabela(relatorio, dados.categorias).filter((l) => l.nivel === 0);
  const maior = Math.max(1, ...linhas.map((l) => l.gastoCentavos));
  const dia = ateODia(relatorio.mes, hoje);
  const titulo = `${maiuscula(nomeDoMes(relatorio.mes))} por categoria`;
  return (
    <div className="rel-colunas">
      <Cartao como="section" className="rel-secao" aria-label={titulo}>
        <div className="rel-secao-cabeca">
          <h2 className="rel-secao-titulo">{titulo}</h2>
          {dia !== null && <span className="rel-rot">até o dia {dia}</span>}
        </div>
        {linhas.length === 0 ? (
          <p className="rel-rot">Nenhum gasto em {nomeDoMes(relatorio.mes)}.</p>
        ) : (
          <ul className="rel-simples">
            {linhas.map((l) => (
              <li key={l.categoriaId ?? "sem"} className="rel-simples-linha">
                <span className="rel-categoria-nome">
                  <NomeDaLinha linha={l} />
                </span>
                <Progresso
                  rotulo={`${l.nome ?? "Sem categoria"} no mês`}
                  valor={l.gastoCentavos}
                  maximo={maior}
                  textoValor={`${l.percentual}% do mês`}
                  tom={l.categoriaId === null ? "neutro" : "destaque"}
                />
                <Valor className="rel-num" centavos={l.gastoCentavos} />
              </li>
            ))}
          </ul>
        )}
      </Cartao>
      <Cartao como="section" className="rel-secao" aria-label="Comparação com os meses anteriores">
        <h2 className="rel-secao-titulo">Comparação com os meses anteriores</h2>
        <p className="rel-rot">
          Aparece quando houver lançamentos de {listaDeMeses(relatorio.anteriores)}. Com o extrato desses
          meses, a comparação aparece na hora.
        </p>
        <div>
          <Botao onClick={() => ir({ area: "financas", secao: "importar" })}>Importar extratos antigos</Botao>
        </div>
      </Cartao>
    </div>
  );
}

// ---------- Uma categoria em quatro meses ----------

function DetalheCategoria({
  dados,
  categoriaId,
  hoje,
  versao,
  ir,
  aoFechar,
}: {
  dados: DadosRelatorio;
  categoriaId: string;
  hoje: string;
  versao: number;
  ir: Ir;
  aoFechar: () => void;
}) {
  const canal = useCanal(useServico({ silencioso: true }));
  const { relatorio } = dados;
  const linha = relatorio.linhas.find((l) => l.categoriaId === categoriaId);
  const nome = nomeDaCategoria(dados.categorias, categoriaId) ?? "Categoria";
  const titulo = useFocoAoAbrir();
  // Sem o orçamento (o serviço não respondeu), a frase do limite fica de fora em vez de dizer "sem limite".
  const [orcamento, setOrcamento] = useState<OrcamentoMes | "falhou" | null>(null);
  useEffect(() => {
    if (canal !== "conectado") return;
    let vivo = true;
    servico
      .pedir("financas.orcamento", { mes: relatorio.mes })
      .then((o) => {
        if (vivo) setOrcamento(o);
      })
      .catch(() => {
        if (vivo) setOrcamento("falhou");
      });
    return () => {
      vivo = false;
    };
  }, [canal, relatorio.mes, versao]);
  const lancamentos = useLancamentosDoPedido(canal, { mes: relatorio.mes, categoriaId, limite: 500 }, versao);
  if (!linha) return null;

  const porMes = [
    ...relatorio.anteriores.map((mes, i) => ({ mes, gasto: linha.anterioresCentavos[i] ?? 0 })),
    { mes: relatorio.mes, gasto: linha.gastoCentavos },
  ].sort((a, b) => a.mes.localeCompare(b.mes));
  const maior = Math.max(1, ...porMes.map((m) => m.gasto));
  const dia = ateODia(relatorio.mes, hoje);
  const media = mediaDosAnteriores(linha.anterioresCentavos);
  const limite =
    orcamento && orcamento !== "falhou"
      ? (orcamento.linhas.find((l) => l.categoriaId === categoriaId) ?? null)
      : null;
  const onde = lancamentos.itens ? ondeFoi(lancamentos.itens, dados.categorias).slice(0, 5) : null;

  return (
    <PainelDetalhe rotulo="Uma categoria" alto={`Relatórios · ${nome}`} aoFechar={aoFechar}>
      <div className="rel-detalhe">
        <div className="rel-detalhe-cabeca">
          <h2 className="rel-detalhe-titulo" ref={titulo} tabIndex={-1}>
            {nome}
          </h2>
          <span className="rel-rot">
            meses inteiros{dia !== null ? ` · ${nomeDoMes(relatorio.mes)} até o dia ${dia}` : ""}
          </span>
        </div>
        <section className="rel-por-mes" aria-label={`${nome} por mês`}>
          <ul className="rel-barras">
            {porMes.map((m) => (
              <li key={m.mes} className="rel-barra-linha">
                <span>{maiuscula(nomeDoMes(m.mes))}</span>
                <Progresso
                  rotulo={`${nome} em ${nomeDoMes(m.mes)}`}
                  valor={m.gasto}
                  maximo={maior}
                  tom={m.mes === relatorio.mes ? "destaque" : "neutro"}
                />
                <Valor className="rel-num" centavos={m.gasto} />
              </li>
            ))}
          </ul>
          <p className="rel-rot">
            {limite ? (
              <>
                Limite de <Valor centavos={limite.limiteCentavos} /> por mês.{" "}
              </>
            ) : orcamento !== null && orcamento !== "falhou" ? (
              "Sem limite no orçamento. "
            ) : null}
            Média de <Valor centavos={media} /> em {listaDeMeses(relatorio.anteriores)}.
          </p>
        </section>
        <section className="rel-onde" aria-label={`Onde, em ${nomeDoMes(relatorio.mes)}`}>
          <span className="rel-rot">Onde, em {nomeDoMes(relatorio.mes)}</span>
          {lancamentos.erro ? (
            <ErroComTentar
              texto="Não consegui ler os lançamentos agora."
              tentarDeNovo={lancamentos.tentarDeNovo}
            />
          ) : onde === null ? (
            <p className="rel-rot">Lendo…</p>
          ) : onde.length === 0 ? (
            <p className="rel-rot">Nenhum gasto em {nomeDoMes(relatorio.mes)}.</p>
          ) : (
            <ul className="rel-onde-lista">
              {onde.map((o) => (
                <li key={o.descricao} className="rel-onde-linha">
                  <TextoSensivel className="rel-onde-nome">{o.descricao}</TextoSensivel>
                  <span className="rel-rot">{plural(o.vezes, "vez", "vezes")}</span>
                  <Valor className="rel-num" centavos={o.gastoCentavos} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="tarefas-detalhe-espaco" />
        <div className="rel-acoes-fim">
          <Botao onClick={() => ir({ area: "financas", secao: "orcamento" })}>Mudar o limite</Botao>
          <Botao onClick={() => ir({ area: "financas", secao: "lancamentos" })}>Ver os lançamentos</Botao>
        </div>
      </div>
    </PainelDetalhe>
  );
}

// ---------- A resposta, mês a mês e linha a linha ----------

/**
 * A resposta mês a mês e linha a linha. O painel fica aberto enquanto a pergunta muda: com a resposta
 * nova a caminho, "Somando…" no lugar, e o foco continua onde a pessoa está escrevendo.
 */
function DetalheGasto({
  pergunta: p,
  resposta,
  categorias,
  hoje,
  versao,
  aoFechar,
}: {
  pergunta: Pergunta;
  resposta: GastoCom | null;
  categorias: readonly Categoria[];
  hoje: string;
  versao: number;
  aoFechar: () => void;
}) {
  const canal = useCanal(useServico({ silencioso: true }));
  const filtro =
    resposta === null
      ? null
      : resposta.categoriaId !== null
        ? { categoriaId: resposta.categoriaId }
        : { texto: resposta.texto ?? "" };
  const lancamentos = useLancamentosDoPedido(
    canal,
    resposta && filtro ? { inicio: resposta.inicio, fim: resposta.fim, ...filtro, limite: 500 } : null,
    versao,
  );
  const lista = lancamentos.itens ? somados(lancamentos.itens, categorias) : null;
  const alto = useFocoAoAbrir<HTMLDivElement>();
  return (
    <PainelDetalhe rotulo="Quanto gastei com" alto="Relatórios · quanto gastei com" aoFechar={aoFechar}>
      <div className="rel-detalhe">
        <div className="rel-resposta" ref={alto} tabIndex={-1} aria-live="polite">
          {resposta === null ? (
            p.erro ? (
              <ErroComTentar texto="Não consegui responder agora." tentarDeNovo={p.tentarDeNovo} />
            ) : (
              <span className="rel-rot">Somando…</span>
            )
          ) : (
            <>
              <Valor className="rel-resposta-valor" centavos={resposta.gastoCentavos} />
              <span className="rel-resposta-texto">
                {doQue(p)} {noPeriodo(p.periodo, hoje)}, em{" "}
                {plural(resposta.lancamentos, "lançamento", "lançamentos")}.
              </span>
            </>
          )}
        </div>
        {resposta !== null && (
          <RespostaPorLinha resposta={resposta} lista={lista} lancamentos={lancamentos} />
        )}
        <p className="rel-rot">A Tula responde a mesma pergunta na conversa, com a mesma conta.</p>
      </div>
    </PainelDetalhe>
  );
}

function RespostaPorLinha({
  resposta,
  lista,
  lancamentos,
}: {
  resposta: GastoCom;
  lista: Lancamento[] | null;
  lancamentos: { erro: boolean; tentarDeNovo: () => void };
}) {
  const maior = Math.max(1, ...resposta.porMes.map((m) => m.gastoCentavos));
  return (
    <>
      <section className="rel-por-mes" aria-label="Por mês">
        <span className="rel-rot">Por mês</span>
        <ul className="rel-barras">
          {resposta.porMes.map((m) => (
            <li key={m.mes} className="rel-barra-linha">
              <span>{maiuscula(nomeDoMes(m.mes))}</span>
              <Progresso rotulo={`Em ${nomeDoMes(m.mes)}`} valor={m.gastoCentavos} maximo={maior} />
              <Valor className="rel-num" centavos={m.gastoCentavos} />
            </li>
          ))}
        </ul>
      </section>
      <section className="rel-onde" aria-label="Lançamentos">
        <span className="rel-rot">Lançamentos</span>
        {lancamentos.erro ? (
          <ErroComTentar
            texto="Não consegui ler os lançamentos agora."
            tentarDeNovo={lancamentos.tentarDeNovo}
          />
        ) : lista === null ? (
          <p className="rel-rot">Lendo…</p>
        ) : (
          <ul className="rel-onde-lista">
            {lista.map((l) => (
              <li key={l.id} className="rel-onde-linha">
                <span className="rel-num">{diaEMes(l.data)}</span>
                <TextoSensivel className="rel-onde-nome">{l.descricao}</TextoSensivel>
                <Valor className="rel-num" centavos={-l.valorCentavos} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
