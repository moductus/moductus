import type {
  AutorizacaoArquivo,
  FimDoMes,
  OrcamentoMes,
  PedidoRemanejar,
  SituacaoOrcamento,
  Vencimentos,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useRef, useState } from "react";
import { EstadoDoArquivo, useArquivoDoUsuario } from "../../areas/financas/AlvoDeArquivo.tsx";
import { mandarExtratoAoSistema } from "../../areas/financas/extratoDoPainel.ts";
import { AvisoRemanejado, SugestaoRemanejar } from "../../areas/financas/FalaRemanejar.tsx";
import {
  DESFAZER_APAGAR_MS,
  nomeDaCategoria,
  nomeDoMes,
  origemDaLinha,
} from "../../areas/financas/lancamentos.ts";
import { pedirRemanejar, type Remanejado } from "../../areas/financas/orcamento.ts";
import { mensagemDaRecusa } from "../../areas/tarefas/tarefas.ts";
import { useAgora } from "../../areas/tempo.ts";
import { Botao } from "../../componentes/Botao.tsx";
import { FalaAgente } from "../../componentes/FalaAgente.tsx";
import { Lista } from "../../componentes/ItemLista.tsx";
import { LinhaLancamento } from "../../componentes/LinhaLancamento.tsx";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { Progresso, type TomProgresso } from "../../componentes/Progresso.tsx";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { CabecalhoPainel } from "./Cabecalho.tsx";
import { useFuso } from "./dados.ts";
import { diaNoFuso, fusoLocal } from "./dia.ts";
import {
  ateOFim,
  DIAS_NO_PAINEL,
  quandoNoPainel,
  semanaDoMes,
  temOutraMoeda,
  temReal,
  usePainelFinancas,
  vencePerto,
  type DadosPainelFinancas,
} from "./financas.ts";
import { abrirNoSistema } from "./PedidosSessoes.tsx";
import { LeituraVazia } from "./PainelHoje.tsx";
import "./PainelFinancas.css";

/** O alvo estável do foco quando a fala some (Deixar assim, Desfazer): o "Lançar gasto". */
const ACAO_ESTAVEL = "[data-acao-estavel]";

const focarEstavel = () => setTimeout(() => document.querySelector<HTMLElement>(ACAO_ESTAVEL)?.focus(), 0);

/**
 * O mês que fechou, na fala da Tula, quando não há o que remanejar ("Outubro fechou com R$ 3.214,00
 * de R$ 4.200,00 previstos."). O texto vem pronto do serviço, com e sem valor (ADR-0047).
 */
function FalaDoFimDoMes({ fim }: { fim: FimDoMes }) {
  const mascarado = usePrivacidade();
  return (
    <div className="pfin-fala pfin-fim-do-mes">
      <div className="orc-sugestao">
        <FalaAgente agente="tula" tamanho="faixa">
          {mascarado ? fim.privado : fim.texto}
        </FalaAgente>
      </div>
    </div>
  );
}

/** Perto do previsto (o alerta padrão) fica no tom de aviso; passou, de perigo. */
const TOM_DA_SEMANA: Readonly<Record<SituacaoOrcamento, TomProgresso>> = {
  ok: "sucesso",
  alerta: "aviso",
  estourado: "perigo",
};

/**
 * A semana contra o previsto (PainelFinancas.dc.html): "R$ 420 de R$ 600", a barra e "Sobram R$ 180
 * para 4 dias." O previsto é o limite do mês proporcional aos dias da semana dentro dele, do serviço.
 * Sem orçamento no mês não há previsto: o cartão diz isso e leva ao Orçamento.
 */
function Semana({ orcamento, hoje }: { orcamento: OrcamentoMes; hoje: string }) {
  const idTitulo = useId();
  const { semana } = orcamento;
  const cabeca = (
    <div className="pfin-rot">
      <h2 id={idTitulo} className="pfin-titulo">
        Esta semana
      </h2>
      {semana && <span>{ateOFim(semana.fim, hoje)}</span>}
    </div>
  );
  if (!semana || orcamento.linhas.length === 0) {
    return (
      <section className="pfin-semana" aria-labelledby={idTitulo}>
        {cabeca}
        <p className="pfin-texto">
          {`Sem limite em ${nomeDoMes(orcamento.mes)}: com um limite, a Tula mostra a semana contra o previsto.`}
        </p>
        <Botao tamanho="pequeno" onClick={() => abrirNoSistema("financas/orcamento")}>
          Pôr limite
        </Botao>
      </section>
    );
  }
  // As contas da semana são do serviço (ADR-0046): a tela só escolhe o texto e o tom.
  const {
    gastoCentavos: gasto,
    previstoCentavos: previsto,
    percentual,
    sobraCentavos,
    diasRestantes,
  } = semana;
  const passou = semana.situacao === "estourado";
  return (
    <section className="pfin-semana" aria-labelledby={idTitulo}>
      {cabeca}
      <div className="pfin-semana-numeros">
        <Valor className="pfin-semana-gasto" centavos={gasto} semCentavos />
        <span className="pfin-semana-previsto">
          de <Valor centavos={previsto} semCentavos />
        </span>
      </div>
      <Progresso
        rotulo="Gasto da semana contra o previsto"
        valor={Math.min(percentual, 100)}
        textoValor={`${percentual}% do previsto`}
        tom={TOM_DA_SEMANA[semana.situacao]}
      />
      <p className="pfin-rot pfin-semana-nota" data-passou={passou || undefined}>
        {passou ? (
          <>
            Passou <Valor centavos={-sobraCentavos} semCentavos /> do previsto da semana.
          </>
        ) : (
          <>
            Sobram <Valor centavos={sobraCentavos} semCentavos />{" "}
            {diasRestantes <= 1 ? "para hoje" : `para ${diasRestantes} dias`}.
          </>
        )}
      </p>
    </section>
  );
}

/**
 * O que vence na semana, do mais perto ao mais longe: o que vence em até 3 dias (o número do dock)
 * no tom de aviso. O total é o das saídas em real; com alguma em outra moeda, ele diz "em real" e
 * cada linha leva a própria moeda.
 */
function VenceEmBreve({ vencimentos, hoje }: { vencimentos: Vencimentos; hoje: string }) {
  const idTitulo = useId();
  const { itens, totalCentavos } = vencimentos;
  return (
    <section className="pfin-secao" aria-labelledby={idTitulo}>
      <div className="pfin-rot">
        <h2 id={idTitulo} className="pfin-titulo">
          Vence em breve
        </h2>
        {temReal(itens) && (
          <span className="pfin-total">
            <Valor centavos={totalCentavos} />
            {temOutraMoeda(itens) && " em real"}
          </span>
        )}
      </div>
      {itens.length === 0 ? (
        <p className="pfin-texto">{`Nada vence nos próximos ${DIAS_NO_PAINEL} dias.`}</p>
      ) : (
        <ul className="pfin-vence">
          {itens.map((v) => (
            <li
              key={`${v.tipo}:${v.itemId}:${v.venceEm}`}
              className="pfin-vence-linha"
              data-perto={vencePerto(v.venceEm, hoje) || undefined}
            >
              <span className="pfin-vence-quando">{quandoNoPainel(v.venceEm, hoje)}</span>
              <TextoSensivel className="pfin-vence-nome">{v.descricao}</TextoSensivel>
              <Valor className="pfin-vence-valor" centavos={v.valorCentavos} moeda={v.moeda} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Os últimos lançamentos até hoje, com a categoria e quem lançou, como na lista da área. */
function Ultimos({ dados, fuso, agora }: { dados: DadosPainelFinancas; fuso: string | null; agora: Date }) {
  const idTitulo = useId();
  return (
    <section className="pfin-secao" aria-labelledby={idTitulo}>
      <div className="pfin-rot">
        <h2 id={idTitulo} className="pfin-titulo">
          Últimos lançamentos
        </h2>
      </div>
      {dados.lancamentos.length === 0 ? (
        <p className="pfin-texto">Nenhum lançamento ainda. Lance um gasto ou importe um extrato.</p>
      ) : (
        <Lista className="pfin-lancamentos">
          {dados.lancamentos.map((l) => {
            const origem = origemDaLinha(l, fuso, agora);
            return (
              <LinhaLancamento
                key={l.id}
                lancamento={l}
                categoria={nomeDaCategoria(dados.categorias, l.categoriaId)}
                origem={origem.texto}
                agente={origem.agente ?? undefined}
              />
            );
          })}
        </Lista>
      )}
    </section>
  );
}

const MENSAGEM_DA_CAPTURA = "Não consegui abrir a captura agora. Tente de novo.";

/**
 * "Importar extrato" e "Lançar gasto" no pé do painel. O painel só escolhe pelo diálogo (plano B do
 * ADR-0044): o extrato escolhido vai ao Sistema, que abre a importação e o lê. Do diálogo aberto até
 * o arquivo conferido, `data-arquivo-a-caminho` segura o painel no clique fora.
 */
function Acoes() {
  const [comprovante, setComprovante] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const levar = (autorizacao: AutorizacaoArquivo) => {
    if (autorizacao.finalidade !== "extrato") {
      setComprovante(autorizacao.nome);
      return;
    }
    mandarExtratoAoSistema(autorizacao)
      .then(() => abrirNoSistema("financas/importar"))
      .catch(() => setErro("Não consegui levar o extrato ao Sistema. Tente de novo."));
  };
  const { estado, escolher, escolhendo } = useArquivoDoUsuario(levar);
  const importar = () => {
    setComprovante(null);
    setErro(null);
    void escolher();
  };
  const lancar = () => {
    setErro(null);
    invoke("captura_alternar").catch(() => setErro(MENSAGEM_DA_CAPTURA));
  };
  return (
    <section
      className="pfin-acoes"
      aria-label="Trazer dinheiro"
      data-arquivo-a-caminho={escolhendo || estado.fase === "conferindo" || undefined}
    >
      <div className="pfin-acoes-botoes">
        <Botao onClick={importar} disabled={estado.fase === "conferindo"}>
          Importar extrato
        </Botao>
        <Botao variante="primario" data-acao-estavel onClick={lancar}>
          Lançar gasto
        </Botao>
      </div>
      {comprovante ? (
        <p className="alvo-arquivo-estado alvo-arquivo-erro" role="alert">
          {`${comprovante} é um comprovante: leia em Finanças › Comprovante, no Sistema.`}
        </p>
      ) : (
        <EstadoDoArquivo estado={estado} />
      )}
      {erro && (
        <p className="dia-erro" role="alert">
          {erro}
        </p>
      )}
    </section>
  );
}

/**
 * O painel Finanças do dock (PainelFinancas.dc.html): a semana contra o previsto, a fala da Tula com
 * o "Remanejar" (o mesmo pedido que o serviço sugere à área Orçamento, aqui mandado direto, com o
 * Desfazer), o que vence, os últimos lançamentos, "Importar extrato" e "Lançar gasto". Tudo vem do
 * serviço e se refaz com o `financas.mudou`: o gasto lançado pela captura aparece aqui na hora.
 * Cada abertura começa limpa e põe o foco no título.
 */
export function PainelFinancas({ canal, abertura }: { canal: EstadoConexao; abertura: number }) {
  const agora = useAgora();
  const fusoLido = useFuso(canal);
  const hoje = diaNoFuso(agora, fusoLido ?? fusoLocal());
  const leitura = usePainelFinancas(canal, hoje, abertura);
  const titulo = useRef<HTMLHeadingElement>(null);
  // As sugestões deixadas como estão não voltam enquanto a janela vive.
  const [deixadas, setDeixadas] = useState<ReadonlySet<string>>(() => new Set());
  const [remanejado, setRemanejado] = useState<(Remanejado & { ate: number }) | null>(null);
  const [remanejando, setRemanejando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // Cada abertura começa limpa (ajuste no próprio render, sem efeito) e com o foco no título.
  const [vista, setVista] = useState(abertura);
  if (vista !== abertura) {
    setVista(abertura);
    setRemanejado(null);
    setErro(null);
  }
  useEffect(() => {
    titulo.current?.focus();
  }, [abertura]);

  useEffect(() => {
    if (!remanejado) return;
    const prazo = setTimeout(
      () => {
        // O Desfazer some com o prazo: se o teclado estava nele, segue no alvo estável.
        const comFoco = document.activeElement?.closest(".pfin-remanejado") != null;
        setRemanejado(null);
        if (comFoco) focarEstavel();
      },
      Math.max(0, remanejado.ate - Date.now()),
    );
    return () => clearTimeout(prazo);
  }, [remanejado]);

  const remanejar = (pedido: PedidoRemanejar) => {
    if (remanejando) return;
    setRemanejando(true);
    setErro(null);
    pedirRemanejar(pedido)
      .then((r) => {
        setRemanejado({ id: r.id, pedido, ate: Date.now() + DESFAZER_APAGAR_MS });
        // A fala sai da tela: o teclado segue no Desfazer.
        setTimeout(() => document.querySelector<HTMLElement>(".pfin-remanejado .dia-link")?.focus(), 0);
      })
      .catch((e: unknown) => setErro(mensagemDaRecusa(e)))
      .finally(() => setRemanejando(false));
  };

  const dados = leitura.estado === "pronta" ? leitura.dados : null;
  const sugestao = dados?.sugestao ?? null;
  const chave = sugestao ? JSON.stringify(sugestao.pedido) : null;
  const comSugestao = sugestao !== null && chave !== null && !deixadas.has(chave);

  return (
    <>
      <CabecalhoPainel
        titulo="Finanças"
        icone="financas"
        subtitulo={`Tula · ${nomeDoMes(hoje.slice(0, 7))}, semana ${semanaDoMes(hoje)}`}
        sistema="financas"
        refTitulo={titulo}
      />
      <div className="painel-corpo">
        <LeituraVazia
          leitura={leitura}
          lendo="Lendo as finanças."
          falhou="Não consegui ler as finanças agora."
        />
        {dados && (
          <>
            <Semana orcamento={dados.orcamento} hoje={hoje} />
            {comSugestao && !remanejado && (
              <div className="pfin-fala">
                <SugestaoRemanejar
                  sugestao={sugestao}
                  categorias={dados.categorias}
                  ocupado={remanejando}
                  aoRemanejar={remanejar}
                  aoDeixar={() => {
                    setDeixadas((d) => new Set(d).add(chave));
                    setErro(null);
                    focarEstavel();
                  }}
                />
                {erro && (
                  <p className="dia-erro" role="alert">
                    {erro}
                  </p>
                )}
              </div>
            )}
            {!comSugestao && !remanejado && dados.fimDoMes && <FalaDoFimDoMes fim={dados.fimDoMes} />}
            {remanejado && (
              <div className="pfin-remanejado">
                <AvisoRemanejado
                  key={remanejado.id}
                  remanejado={remanejado}
                  categorias={dados.categorias}
                  aoAcabar={() => {
                    setRemanejado(null);
                    focarEstavel();
                  }}
                />
              </div>
            )}
            <VenceEmBreve vencimentos={dados.vencimentos} hoje={hoje} />
            <Ultimos dados={dados} fuso={fusoLido} agora={agora} />
          </>
        )}
        <Acoes key={abertura} />
      </div>
    </>
  );
}
