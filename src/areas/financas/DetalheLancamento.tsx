import type {
  Categoria,
  Conta,
  Lancamento,
  LancamentoEditado,
  MudancaLancamento,
  PropostaRegra,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { Icone } from "../../componentes/Icone.tsx";
import { DADOS_AGENTES, eAgente } from "../../componentes/personagem/agentes.ts";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { servico } from "../../servico/conexao.ts";
import { noGenero } from "../agentes/nomes.ts";
import { relogioNoFuso } from "../dia.ts";
import { momentoCurto } from "../tarefas/detalhe.ts";
import {
  AreaDeTexto,
  Entrada,
  ListaSuspensa,
  PainelDetalhe,
  useGravacao,
  type Gravacao,
} from "../tarefas/PecasDetalhe.tsx";
import { haQuanto } from "../tempo.ts";
import { ValorEditavel } from "./CampoValor.tsx";
import {
  diaEMes,
  ehTransferencia,
  nomeDaCategoria,
  nomeDoMes,
  opcoesDeConta,
  opcoesDoLancamento,
  resumoDaCompra,
  textoDaFatura,
  tipoDoLancamento,
  useDetalhe,
  type DadosDetalhe,
} from "./lancamentos.ts";

/** O que foi para a Lixeira: o id que o traz de volta e o que o aviso diz dele. */
export interface LancamentoApagado {
  id: string;
  /** A descrição, que o aviso mostra pelo `TextoSensivel`; a transferência não tem. */
  descricao: string | null;
}

interface PropsDetalhe {
  canal: EstadoConexao;
  id: string;
  contas: readonly Conta[];
  categorias: readonly Categoria[];
  fuso: string | null;
  agora: Date;
  /** Abre outro lançamento no lugar deste (o outro lado da transferência). */
  aoAbrir: (id: string) => void;
  /** Foi para a Lixeira: a lista mostra o "Desfazer". */
  aoApagar: (apagado: LancamentoApagado) => void;
  aoFechar: () => void;
}

/**
 * O detalhe do lançamento (DetalheLancamento.dc.html): valor, descrição e a do extrato, de onde
 * veio, data, conta, categoria, fatura, as parcelas da compra, notas e apagar; a transferência
 * mostra os dois lados. Cada campo grava sozinho ao sair. Trocar a categoria de um importado traz a
 * regra que o serviço propõe (ADR-0045), para criar ou deixar para depois. Com o modo privacidade
 * ligado (ADR-0047), o que identifica o dinheiro aparece mascarado e só para ler.
 */
export function DetalheLancamento({
  canal,
  id,
  contas,
  categorias,
  fuso,
  agora,
  aoAbrir,
  aoApagar,
  aoFechar,
}: PropsDetalhe) {
  const { dados, saiu, receber } = useDetalhe(canal, id);
  useEffect(() => {
    if (saiu) aoFechar();
  }, [saiu, aoFechar]);
  if (!dados) {
    return (
      <PainelDetalhe rotulo="Detalhe do lançamento" alto="Lançamento" aoFechar={aoFechar}>
        <p className="lanc-rot" role="status">
          Abrindo o lançamento…
        </p>
      </PainelDetalhe>
    );
  }
  const props = { dados, contas, categorias, fuso, agora, receber, aoAbrir, aoApagar, aoFechar };
  return ehTransferencia(dados.detalhe.lancamento) ? <Transferencia {...props} /> : <Gasto {...props} />;
}

interface PropsCorpo {
  dados: DadosDetalhe;
  contas: readonly Conta[];
  categorias: readonly Categoria[];
  fuso: string | null;
  agora: Date;
  receber: (l: Lancamento) => void;
  aoAbrir: (id: string) => void;
  aoApagar: PropsDetalhe["aoApagar"];
  aoFechar: () => void;
}

/**
 * O foco vai ao primeiro campo do detalhe quando ele abre (ou troca de lançamento): o Esc fecha de
 * dentro dele, e quem usa o teclado já começa a editar.
 */
function useFocoInicial(): RefObject<HTMLDivElement | null> {
  const dentro = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const painel = dentro.current?.closest("aside");
    const primeiro = [
      ...(painel?.querySelectorAll<HTMLElement>(
        "input:not([disabled]), select:not([disabled]), textarea, button:not([disabled])",
      ) ?? []),
    ].find((el) => !el.closest(".tarefas-detalhe-alto"));
    primeiro?.focus();
  }, []);
  return dentro;
}

/** O pedido de mudança e o que volta: o lançamento editado entra na hora; a proposta vai a quem pediu. */
function useDefinir(lancamento: Lancamento, receber: (l: Lancamento) => void) {
  const gravacao = useGravacao();
  const definir = (
    mudanca: Omit<MudancaLancamento, "id">,
    aoVoltar?: (e: LancamentoEditado) => void,
    aoFalhar?: () => void,
  ) =>
    gravacao.gravar(
      () =>
        servico.pedir("financas.definirLancamento", { id: lancamento.id, ...mudanca }).catch((e: unknown) => {
          aoFalhar?.();
          throw e;
        }),
      (editado) => {
        const proprio = editado.lancamentos.find((l) => l.id === lancamento.id);
        if (proprio) receber(proprio);
        aoVoltar?.(editado);
      },
    );
  return { gravacao, definir };
}

/** O campo que, com o modo privacidade ligado, vira texto mascarado só para ler. */
export function SoLeitura({
  rotulo,
  texto,
  className,
}: {
  rotulo: string;
  texto: string;
  className?: string;
}) {
  return (
    <div className={["tarefas-detalhe-campo", className].filter(Boolean).join(" ")}>
      <span className="tarefas-detalhe-rot">{rotulo}</span>
      <span className="lanc-detalhe-fixo">
        <TextoSensivel>{texto}</TextoSensivel>
      </span>
    </div>
  );
}

function Gasto({ dados, contas, categorias, fuso, agora, receber, aoApagar, aoFechar }: PropsCorpo) {
  const { detalhe, fatura, faturas } = dados;
  const l = detalhe.lancamento;
  const mascarado = usePrivacidade();
  const foco = useFocoInicial();
  const { gravacao, definir } = useDefinir(l, receber);
  const [proposta, setProposta] = useState<PropostaRegra | null>(null);
  const [regraCriada, setRegraCriada] = useState<PropostaRegra | null>(null);
  const conta = contas.find((c) => c.id === l.contaId);
  const importado = l.importacaoId !== null;
  const parcelada = l.compraId !== null;
  const opcoesCategoria = [{ valor: "", rotulo: "Sem categoria" }, ...opcoesDoLancamento(categorias, l)];

  const criarRegra = (p: PropostaRegra) =>
    gravacao.gravar(
      () => servico.pedir("financas.criarRegra", p),
      (regra) => {
        setProposta(null);
        setRegraCriada(regra);
      },
    );

  return (
    <PainelDetalhe
      rotulo="Detalhe do lançamento"
      alto={
        <>
          <TextoSensivel>{conta?.nome ?? "Conta"}</TextoSensivel>
          <span>· {tipoDoLancamento(l)}</span>
        </>
      }
      aoFechar={aoFechar}
    >
      <ValorEditavel
        lancamento={l}
        aoGravar={(valorCentavos, voltar) => definir({ valorCentavos }, undefined, voltar)}
      />
      <div className="lanc-detalhe-descricao" ref={foco}>
        {mascarado ? (
          <SoLeitura rotulo="Descrição" texto={l.descricao} />
        ) : (
          <Entrada
            rotulo="Descrição"
            valor={l.descricao}
            maxLength={500}
            obrigatoria
            aoGravar={(descricao) => definir({ descricao: descricao.trim() })}
          />
        )}
        {l.descricaoOriginal && l.descricaoOriginal !== l.descricao && (
          <span className="lanc-rot lanc-no-extrato">
            No extrato:{" "}
            <code className="lanc-codigo">
              <TextoSensivel>{l.descricaoOriginal}</TextoSensivel>
            </code>
          </span>
        )}
      </div>
      <OrigemDoDetalhe dados={dados} fuso={fuso} agora={agora} />
      <div className="tarefas-detalhe-grade lanc-detalhe-grade">
        <Entrada
          rotulo="Data"
          tipo="date"
          valor={l.data}
          obrigatoria
          aoGravar={(data) => definir({ data })}
        />
        {mascarado ? (
          <SoLeitura rotulo="Conta" texto={conta?.nome ?? ""} />
        ) : (
          <ListaSuspensa
            rotulo="Conta"
            valor={l.contaId}
            opcoes={opcoesDeConta(contas, l.contaId)}
            desativada={parcelada}
            aoMudar={(contaId) => definir({ contaId })}
          />
        )}
        <ListaSuspensa
          rotulo="Categoria"
          valor={l.categoriaId ?? ""}
          opcoes={opcoesCategoria}
          aoMudar={(valor) => {
            setRegraCriada(null);
            definir({ categoriaId: valor === "" ? null : valor }, (e) => setProposta(e.propostaRegra));
          }}
        />
        {fatura && (
          <div className="tarefas-detalhe-campo">
            <span className="tarefas-detalhe-rot">Fatura</span>
            <span className="lanc-detalhe-fixo">{textoDaFatura(fatura)}</span>
          </div>
        )}
      </div>
      {parcelada && (
        <Parcelas
          lancamento={l}
          outras={detalhe.parcelas}
          faturas={faturas}
          fatura={fatura?.mesReferencia ?? null}
        />
      )}
      {proposta && (
        <PropostaDeRegra
          proposta={proposta}
          categoria={nomeDaCategoria(categorias, proposta.categoriaId) ?? "essa categoria"}
          criando={gravacao.gravando}
          aoCriar={() => criarRegra(proposta)}
          aoRecusar={() => setProposta(null)}
        />
      )}
      {regraCriada && (
        <p className="lanc-rot" role="status">
          Regra criada: o que tiver “<TextoSensivel>{regraCriada.padrao}</TextoSensivel>” vai para{" "}
          {nomeDaCategoria(categorias, regraCriada.categoriaId) ?? "essa categoria"}.
        </p>
      )}
      {mascarado ? (
        <SoLeitura rotulo="Notas" texto={l.notas ?? ""} className="lanc-notas-fixas" />
      ) : (
        <AreaDeTexto
          rotulo="Notas"
          valor={l.notas ?? ""}
          maxLength={10_000}
          aoGravar={(notas) => definir({ notas: notas.trim() === "" ? null : notas })}
        />
      )}
      <div className="tarefas-detalhe-espaco" />
      <Rodape
        texto="Apagar lançamento"
        nota={importado ? "Vai para a Lixeira e não volta no próximo extrato." : "Fica 30 dias na Lixeira."}
        aoApagar={() =>
          gravacao.gravar(
            () => servico.pedir("financas.apagarLancamento", { id: l.id }),
            () => aoApagar({ id: l.id, descricao: l.descricao }),
          )
        }
        gravacao={gravacao}
        atualizadoEm={l.atualizadoEm}
        agora={agora}
      />
    </PainelDetalhe>
  );
}

function Transferencia({ dados, contas, fuso, agora, receber, aoAbrir, aoApagar, aoFechar }: PropsCorpo) {
  const { detalhe } = dados;
  const l = detalhe.lancamento;
  const outro = detalhe.outroLado;
  const mascarado = usePrivacidade();
  const foco = useFocoInicial();
  const { gravacao, definir } = useDefinir(l, receber);
  const sai = l.valorCentavos < 0 ? l : outro;
  const entra = l.valorCentavos < 0 ? outro : l;
  const nomeDa = (lado: Lancamento | null) =>
    lado ? (contas.find((c) => c.id === lado.contaId)?.nome ?? "Conta") : "Conta";
  const lado = (rotulo: string, item: Lancamento | null, entrada: boolean) => (
    <div className="lanc-lado">
      <span className="lanc-lado-texto">
        <span className="lanc-rot">{rotulo}</span>
        <TextoSensivel className="lanc-lado-conta">{nomeDa(item)}</TextoSensivel>
      </span>
      {item && <Valor centavos={item.valorCentavos} moeda={item.moeda} sinal={entrada} />}
      {item && outro && item.id === outro.id && (
        <Botao tamanho="pequeno" onClick={() => aoAbrir(outro.id)}>
          Abrir o outro lado
        </Botao>
      )}
    </div>
  );
  return (
    <PainelDetalhe
      rotulo="Detalhe da transferência"
      alto="Transferência entre contas suas"
      aoFechar={aoFechar}
    >
      <ValorEditavel
        lancamento={l}
        aoGravar={(valorCentavos, voltar) => definir({ valorCentavos }, undefined, voltar)}
      />
      <div className="lanc-lados" ref={foco}>
        {lado("Sai de", sai, false)}
        <span className="lanc-lados-seta" aria-hidden="true">
          <Icone nome="transferencia" tamanho={14} />
        </span>
        {lado("Entra em", entra, true)}
      </div>
      <p className="lanc-rot lanc-detalhe-nota">
        Fica fora das entradas e saídas do mês. Mudar o valor ou a data muda os dois lados.
      </p>
      <div className="tarefas-detalhe-grade lanc-detalhe-grade">
        <Entrada
          rotulo="Data"
          tipo="date"
          valor={l.data}
          obrigatoria
          aoGravar={(data) => definir({ data })}
        />
        {mascarado ? (
          <SoLeitura rotulo="Descrição" texto={l.descricao} />
        ) : (
          <Entrada
            rotulo="Descrição"
            valor={l.descricao}
            maxLength={500}
            obrigatoria
            aoGravar={(descricao) => definir({ descricao: descricao.trim() })}
          />
        )}
      </div>
      <OrigemDoDetalhe dados={dados} fuso={fuso} agora={agora} />
      <div className="tarefas-detalhe-espaco" />
      <Rodape
        texto="Apagar transferência"
        nota="Os dois lados vão para a Lixeira."
        aoApagar={() =>
          gravacao.gravar(
            () => servico.pedir("financas.apagarLancamento", { id: l.id }),
            () => aoApagar({ id: l.id, descricao: null }),
          )
        }
        gravacao={gravacao}
        atualizadoEm={l.atualizadoEm}
        agora={agora}
      />
    </PainelDetalhe>
  );
}

/**
 * De onde veio: o arquivo da importação, o agente ou você, e a compra lançada à mão com que o
 * extrato foi conciliado ("Importado do arquivo em 12/11 e conciliado com a compra que você lançou
 * em 12/09").
 */
function OrigemDoDetalhe({ dados, fuso, agora }: { dados: DadosDetalhe; fuso: string | null; agora: Date }) {
  const { lancamento: l, importacao } = dados.detalhe;
  const dia = (instante: string) => diaEMes(relogioNoFuso(new Date(instante), fuso).dia);
  let texto: ReactNode;
  if (importacao) {
    texto = (
      <>
        Importado de <TextoSensivel>{importacao.arquivoNome}</TextoSensivel> em {dia(importacao.criadoEm)}
        {l.conciliado && (
          <>
            {" "}
            e <span className="lanc-detalhe-conciliado">conciliado</span> com a compra que você lançou em{" "}
            {dia(l.criadoEm)}
          </>
        )}
        .
      </>
    );
  } else {
    const quem =
      l.origem === "agente"
        ? `Lançado ${eAgente(l.agenteId) ? `${noGenero(l.agenteId, "pela", "pelo")} ${DADOS_AGENTES[l.agenteId].nome}` : "por um agente"}`
        : l.origem === "conexao"
          ? "Lançado por uma conexão"
          : "Você · lançado à mão";
    texto = (
      <>
        {quem}, {momentoCurto(l.criadoEm, fuso, agora)}
        {l.conciliado && (
          <>
            {" "}
            e <span className="lanc-detalhe-conciliado">conciliado</span> com o extrato
          </>
        )}
        .
      </>
    );
  }
  return (
    <p className="lanc-detalhe-origem">
      <Icone nome="notas" tamanho={14} />
      <span>{texto}</span>
    </p>
  );
}

/** "Parcela 3 de 10", a compra, a barra das parcelas, quantas pagas e o que falta depois desta. */
function Parcelas({
  lancamento,
  outras,
  faturas,
  fatura,
}: {
  lancamento: Lancamento;
  outras: readonly Lancamento[];
  faturas: DadosDetalhe["faturas"];
  fatura: string | null;
}) {
  const r = resumoDaCompra(lancamento, outras, faturas);
  const feitas =
    r.pagas !== null
      ? `${r.pagas} ${r.pagas === 1 ? "paga" : "pagas"}`
      : r.antes === 0
        ? "a primeira"
        : `${r.antes} antes desta`;
  return (
    <section className="lanc-parcelas" aria-label="Parcelas da compra">
      <div className="lanc-parcelas-linha">
        <span className="lanc-parcelas-titulo">
          Parcela {r.numero} de {r.total}
        </span>
        <span className="lanc-parcelas-num">
          compra de <Valor centavos={Math.abs(r.compraCentavos)} moeda={lancamento.moeda} /> em{" "}
          {diaEMes(r.compraEm)}
        </span>
      </div>
      <div className="lanc-parcelas-barra" aria-hidden="true">
        {Array.from({ length: r.total }, (_, i) => (
          <span
            key={i}
            className="lanc-parcelas-segmento"
            data-estado={i + 1 < r.numero ? "antes" : i + 1 === r.numero ? "esta" : "depois"}
          />
        ))}
      </div>
      <div className="lanc-parcelas-linha lanc-rot">
        <span>
          {feitas}
          {fatura && ` · esta na fatura de ${nomeDoMes(fatura)}`}
        </span>
        {r.faltam > 0 && (
          <span className="lanc-parcelas-num">
            faltam {r.faltam}: <Valor centavos={Math.abs(r.faltamCentavos)} moeda={lancamento.moeda} />
          </span>
        )}
      </div>
    </section>
  );
}

/** A regra que o serviço propõe ao trocar a categoria de um importado (CategoriasRegras.dc.html). */
function PropostaDeRegra({
  proposta,
  categoria,
  criando,
  aoCriar,
  aoRecusar,
}: {
  proposta: PropostaRegra;
  categoria: string;
  criando: boolean;
  aoCriar: () => void;
  aoRecusar: () => void;
}) {
  return (
    <section className="lanc-proposta" aria-label="Regra proposta">
      <p className="lanc-proposta-texto">
        Daqui em diante,{" "}
        <code className="lanc-codigo">
          <TextoSensivel>{proposta.padrao}</TextoSensivel>
        </code>{" "}
        é sempre {categoria}?
      </p>
      <div className="lanc-proposta-acoes">
        <span className="lanc-rot">Vale para os próximos lançamentos e extratos.</span>
        <Botao tamanho="pequeno" onClick={aoRecusar}>
          Agora não
        </Botao>
        <Botao tamanho="pequeno" variante="primario" disabled={criando} onClick={aoCriar}>
          Criar a regra
        </Botao>
      </div>
    </section>
  );
}

/**
 * O fim da coluna, como no quadro: "Apagar" e o "salvo agora" na linha, e embaixo, em frase, o que
 * acontece com o que vai para a Lixeira.
 */
function Rodape({
  texto,
  nota,
  aoApagar,
  gravacao,
  atualizadoEm,
  agora,
}: {
  texto: string;
  nota: string;
  aoApagar: () => void;
  gravacao: Gravacao;
  atualizadoEm: string;
  agora: Date;
}) {
  return (
    <>
      {gravacao.erro && (
        <p className="lanc-erro" role="alert">
          {gravacao.erro}
        </p>
      )}
      <div className="lanc-rodape-detalhe">
        <div className="lanc-rodape-detalhe-linha">
          <Botao variante="fantasma" tamanho="pequeno" className="lanc-apagar" onClick={aoApagar}>
            {texto}
          </Botao>
          <span className="tarefas-detalhe-salvo" role="status">
            {gravacao.gravando ? "salvando…" : `salvo ${haQuanto(atualizadoEm, agora)}`}
          </span>
        </div>
        <p className="lanc-rot lanc-rodape-detalhe-nota">{nota}</p>
      </div>
    </>
  );
}
