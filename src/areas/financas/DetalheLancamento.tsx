import type {
  Categoria,
  Conta,
  Lancamento,
  LancamentoEditado,
  MudancaLancamento,
  PropostaRegra,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { useEffect, useState } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { Icone } from "../../componentes/Icone.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { servico } from "../../servico/conexao.ts";
import {
  AreaDeTexto,
  Entrada,
  ListaSuspensa,
  PainelDetalhe,
  RodapeDetalhe,
  useGravacao,
} from "../tarefas/PecasDetalhe.tsx";
import { momentoCurto } from "../tarefas/detalhe.ts";
import { DADOS_AGENTES, eAgente } from "../../componentes/personagem/agentes.ts";
import { noGenero } from "../agentes/nomes.ts";
import { relogioNoFuso } from "../dia.ts";
import { ValorEditavel } from "./CampoValor.tsx";
import {
  diaEMes,
  ehTransferencia,
  nomeDaCategoria,
  nomeDoMes,
  opcoesDeCategoria,
  opcoesDeConta,
  resumoDaCompra,
  textoDaFatura,
  tipoDoLancamento,
  useDetalhe,
  type DadosDetalhe,
} from "./lancamentos.ts";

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
  aoApagar: (apagado: { id: string; texto: string }) => void;
  aoFechar: () => void;
}

/**
 * O detalhe do lançamento (DetalheLancamento.dc.html): valor, descrição e a do extrato, de onde
 * veio, data, conta, categoria, fatura, as parcelas da compra, notas e apagar; a transferência
 * mostra os dois lados. Cada campo grava sozinho ao sair. Trocar a categoria de um importado traz a
 * regra que o serviço propõe (ADR-0045), para criar ou deixar para depois.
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

/** O pedido de mudança e o que volta: o lançamento editado entra na hora; a proposta vai a quem pediu. */
function useDefinir(lancamento: Lancamento, receber: (l: Lancamento) => void) {
  const gravacao = useGravacao();
  const definir = (mudanca: Omit<MudancaLancamento, "id">, aoVoltar?: (e: LancamentoEditado) => void) =>
    gravacao.gravar(
      () => servico.pedir("financas.definirLancamento", { id: lancamento.id, ...mudanca }),
      (editado) => {
        const proprio = editado.lancamentos.find((l) => l.id === lancamento.id);
        if (proprio) receber(proprio);
        aoVoltar?.(editado);
      },
    );
  return { gravacao, definir };
}

function Gasto({ dados, contas, categorias, fuso, agora, receber, aoApagar, aoFechar }: PropsCorpo) {
  const { detalhe, fatura } = dados;
  const l = detalhe.lancamento;
  const { gravacao, definir } = useDefinir(l, receber);
  const [proposta, setProposta] = useState<PropostaRegra | null>(null);
  const [regraCriada, setRegraCriada] = useState<string | null>(null);
  const conta = contas.find((c) => c.id === l.contaId);
  const importado = l.importacaoId !== null;
  const tipo = l.valorCentavos < 0 ? "gasto" : "receita";
  const opcoesCategoria = [
    { valor: "", rotulo: "Sem categoria" },
    ...opcoesDeCategoria(categorias, tipo, l.categoriaId),
  ];
  const parcelada = l.compraId !== null;

  const criarRegra = (p: PropostaRegra) =>
    gravacao.gravar(
      () => servico.pedir("financas.criarRegra", p),
      (regra) => {
        setProposta(null);
        setRegraCriada(
          `Regra criada: o que tiver “${regra.padrao}” vai para ${nomeDaCategoria(categorias, regra.categoriaId) ?? "essa categoria"}.`,
        );
      },
    );

  return (
    <PainelDetalhe
      rotulo="Detalhe do lançamento"
      alto={`${conta?.nome ?? "Conta"} · ${tipoDoLancamento(l)}`}
      aoFechar={aoFechar}
    >
      <ValorEditavel lancamento={l} aoGravar={(valorCentavos) => definir({ valorCentavos })} />
      <div className="lanc-detalhe-descricao">
        <Entrada
          rotulo="Descrição"
          valor={l.descricao}
          maxLength={500}
          obrigatoria
          aoGravar={(descricao) => definir({ descricao: descricao.trim() })}
        />
        {l.descricaoOriginal && l.descricaoOriginal !== l.descricao && (
          <span className="lanc-rot">
            No extrato: <code className="lanc-codigo">{l.descricaoOriginal}</code>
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
        <ListaSuspensa
          rotulo="Conta"
          valor={l.contaId}
          opcoes={opcoesDeConta(contas, l.contaId)}
          desativada={parcelada}
          aoMudar={(contaId) => definir({ contaId })}
        />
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
        <Parcelas lancamento={l} outras={detalhe.parcelas} fatura={fatura?.mesReferencia ?? null} />
      )}
      {proposta && (
        <PropostaDeRegra
          proposta={proposta}
          categoria={nomeDaCategoria(categorias, proposta.categoriaId) ?? "essa categoria"}
          aoCriar={() => criarRegra(proposta)}
          aoRecusar={() => setProposta(null)}
        />
      )}
      {regraCriada && (
        <p className="lanc-rot" role="status">
          {regraCriada}
        </p>
      )}
      <AreaDeTexto
        rotulo="Notas"
        valor={l.notas ?? ""}
        maxLength={10_000}
        aoGravar={(notas) => definir({ notas: notas.trim() === "" ? null : notas })}
      />
      <div className="tarefas-detalhe-espaco" />
      <RodapeDetalhe
        apagar={{
          texto: "Apagar lançamento",
          aoApagar: () =>
            gravacao.gravar(
              () => servico.pedir("financas.apagarLancamento", { id: l.id }),
              () => aoApagar({ id: l.id, texto: `${l.descricao} foi para a Lixeira.` }),
            ),
        }}
        nota={importado ? "vai para a Lixeira e não volta no próximo extrato" : "fica 30 dias na Lixeira"}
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
  const { gravacao, definir } = useDefinir(l, receber);
  const sai = l.valorCentavos < 0 ? l : outro;
  const entra = l.valorCentavos < 0 ? outro : l;
  const nomeDa = (lado: Lancamento | null) =>
    lado ? (contas.find((c) => c.id === lado.contaId)?.nome ?? "Conta") : "Conta";
  const lado = (rotulo: string, item: Lancamento | null, entrada: boolean) => (
    <div className="lanc-lado">
      <span className="lanc-lado-texto">
        <span className="lanc-rot">{rotulo}</span>
        <span className="lanc-lado-conta">{nomeDa(item)}</span>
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
      <ValorEditavel lancamento={l} aoGravar={(valorCentavos) => definir({ valorCentavos })} />
      <div className="lanc-lados">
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
        <Entrada
          rotulo="Descrição"
          valor={l.descricao}
          maxLength={500}
          obrigatoria
          aoGravar={(descricao) => definir({ descricao: descricao.trim() })}
        />
      </div>
      <OrigemDoDetalhe dados={dados} fuso={fuso} agora={agora} />
      <div className="tarefas-detalhe-espaco" />
      <RodapeDetalhe
        apagar={{
          texto: "Apagar transferência",
          aoApagar: () =>
            gravacao.gravar(
              () => servico.pedir("financas.apagarLancamento", { id: l.id }),
              () => aoApagar({ id: l.id, texto: "A transferência foi para a Lixeira, com os dois lados." }),
            ),
        }}
        nota="os dois lados vão para a Lixeira"
        gravacao={gravacao}
        atualizadoEm={l.atualizadoEm}
        agora={agora}
      />
    </PainelDetalhe>
  );
}

/** De onde veio: o arquivo da importação, o agente ou você, e se foi conciliado com o extrato. */
function OrigemDoDetalhe({ dados, fuso, agora }: { dados: DadosDetalhe; fuso: string | null; agora: Date }) {
  const { lancamento: l, importacao } = dados.detalhe;
  const conciliado = l.conciliado && (
    <>
      {" "}
      e <span className="lanc-detalhe-conciliado">conciliado</span> com o extrato
    </>
  );
  let texto;
  if (importacao) {
    texto = (
      <>
        Importado de {importacao.arquivoNome} em{" "}
        {diaEMes(relogioNoFuso(new Date(importacao.criadoEm), fuso).dia)}
        {conciliado}.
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
        {conciliado}.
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

/** "Parcela 3 de 10", a compra, a barra das parcelas e o que falta depois desta. */
function Parcelas({
  lancamento,
  outras,
  fatura,
}: {
  lancamento: Lancamento;
  outras: readonly Lancamento[];
  fatura: string | null;
}) {
  const r = resumoDaCompra(lancamento, outras);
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
          {r.antes === 0 ? "a primeira" : `${r.antes} antes desta`}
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
  aoCriar,
  aoRecusar,
}: {
  proposta: PropostaRegra;
  categoria: string;
  aoCriar: () => void;
  aoRecusar: () => void;
}) {
  return (
    <section className="lanc-proposta" aria-label="Regra proposta">
      <p className="lanc-proposta-texto">
        Daqui em diante, <code className="lanc-codigo">{proposta.padrao}</code> é sempre {categoria}?
      </p>
      <div className="lanc-proposta-acoes">
        <span className="lanc-rot">Vale para os próximos lançamentos e extratos.</span>
        <Botao tamanho="pequeno" onClick={aoRecusar}>
          Agora não
        </Botao>
        <Botao tamanho="pequeno" variante="primario" onClick={aoCriar}>
          Criar a regra
        </Botao>
      </div>
    </section>
  );
}
