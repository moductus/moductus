import {
  formatarCentavos,
  lerValor,
  MOEDA_PADRAO,
  simboloDaMoeda,
  type Conta,
  type MudancaConta,
  type NovaConta as PedidoNovaConta,
  type TipoConta,
} from "@moductus/contrato";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { Progresso } from "../../componentes/Progresso.tsx";
import { Seletor } from "../../componentes/Seletor.tsx";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { servico } from "../../servico/conexao.ts";
import { relogioNoFuso } from "../dia.ts";
import {
  Entrada,
  ListaSuspensa,
  PainelDetalhe,
  useGravacao,
  type Gravacao,
} from "../tarefas/PecasDetalhe.tsx";
import { haQuanto } from "../tempo.ts";
import {
  bancosDosPerfis,
  diaDaFatura,
  limiteDoCartao,
  NOME_DO_TIPO,
  nomeCurtoDaMoeda,
  opcoesDeBanco,
  opcoesDeMoeda,
  podePagar,
  quantiaDaFatura,
  separarFaturas,
  TIPOS_DE_CONTA,
  type DadosContas,
} from "./contas.ts";
import { diaEMes, diaEMesCurto, LIMITE_LISTA, nomeDoMes, plural } from "./lancamentos.ts";

interface PropsDetalhe {
  conta: Conta;
  dados: DadosContas;
  hoje: string;
  fuso: string | null;
  agora: Date;
  /** O "Desfazer" do arquivar, quando foi esta conta que acabou de ser arquivada. */
  desfazer: ReactNode;
  aoArquivar: (conta: Conta) => void;
  aoDesarquivar: () => void;
  /** Troca a lista pela fatura do cartão. */
  aoVerFaturas: () => void;
  aoFechar: () => void;
}

/**
 * A conta aberta ao lado (ContaCartao.dc.html): o cartão com o limite usado, os dias, a conta que
 * paga e a fatura da vez; a conta comum com o saldo e o saldo inicial; a arquivada com o que ficou
 * dela e o "Desarquivar". Cada campo grava sozinho ao sair. Com o modo privacidade ligado
 * (ADR-0047), nome, limite, saldo e a conta que paga aparecem mascarados e só para ler.
 */
export function DetalheConta(props: PropsDetalhe) {
  if (!props.conta.ativa) return <Arquivada {...props} />;
  return props.conta.tipo === "cartao" ? <Cartao {...props} /> : <ContaComum {...props} />;
}

/** O foco vai ao primeiro campo quando o detalhe abre: o Esc fecha de dentro dele. */
function useFocoInicial(): RefObject<HTMLDivElement | null> {
  const dentro = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const painel = dentro.current?.closest("aside");
    const primeiro = [
      ...(painel?.querySelectorAll<HTMLElement>(
        "input:not([disabled]), select:not([disabled]), button:not([disabled])",
      ) ?? []),
    ].find((el) => !el.closest(".tarefas-detalhe-alto"));
    primeiro?.focus();
  }, []);
  return dentro;
}

/** O pedido de mudança da conta; o que volta chega à lista pelo `financas.mudou`. */
function useDefinir(conta: Conta) {
  const gravacao = useGravacao();
  const [recusa, setRecusa] = useState<string | null>(null);
  const definir = (mudanca: Omit<MudancaConta, "id">, aoVoltar?: (c: Conta) => void) => {
    setRecusa(null);
    gravacao.gravar(() => servico.pedir("financas.definirConta", { id: conta.id, ...mudanca }), aoVoltar);
  };
  return { gravacao, definir, recusa, recusar: setRecusa };
}

/**
 * Campo que grava ao sair, mas só o que dá para ler (o dia de 1 a 31, o valor "5.000,00"): o resto
 * volta ao valor gravado e a tela diz por quê.
 */
function EntradaLida<T>({
  rotulo,
  valor,
  ler,
  mensagem,
  aoGravar,
  aoRecusar,
}: {
  rotulo: string;
  valor: string;
  /** `undefined` quando não dá para ler. */
  ler: (texto: string) => T | undefined;
  mensagem: string;
  aoGravar: (lido: T) => void;
  aoRecusar: (mensagem: string) => void;
}) {
  // Um campo novo no lugar do recusado: volta ao valor gravado sem mexer nos outros campos.
  const [voltas, setVoltas] = useState(0);
  return (
    <Entrada
      key={voltas}
      rotulo={rotulo}
      valor={valor}
      aoGravar={(texto) => {
        const lido = ler(texto);
        if (lido === undefined) {
          aoRecusar(mensagem);
          setVoltas((v) => v + 1);
          return;
        }
        aoGravar(lido);
      }}
    />
  );
}

/**
 * O valor que grava ao sair: só o número no campo, com o símbolo da moeda ao lado (como o valor do
 * lançamento), para que o que se digita numa conta em CHF ou JPY também se leia.
 */
function EntradaDeValor<T>({
  rotulo,
  centavos,
  moeda,
  ler,
  mensagem,
  aoGravar,
  aoRecusar,
}: {
  rotulo: string;
  /** `null` é o campo vazio (cartão sem limite). */
  centavos: number | null;
  moeda: string;
  ler: (texto: string) => T | undefined;
  mensagem: string;
  aoGravar: (lido: T) => void;
  aoRecusar: (mensagem: string) => void;
}) {
  const id = useId();
  const [voltas, setVoltas] = useState(0);
  const escrito = centavos === null ? "" : formatarCentavos(centavos, { moeda, semSimbolo: true });
  return (
    <div className="tarefas-detalhe-campo">
      <label htmlFor={id} className="tarefas-detalhe-rot">
        {rotulo}
      </label>
      <span className="contas-valor-campo">
        <span className="contas-valor-simbolo" aria-hidden="true">
          {simboloDaMoeda(moeda)}
        </span>
        <input
          key={`${voltas}:${escrito}`}
          id={id}
          className="tarefas-detalhe-entrada"
          defaultValue={escrito}
          inputMode="decimal"
          autoComplete="off"
          maxLength={30}
          onBlur={(e) => {
            const texto = e.currentTarget.value;
            if (texto === escrito) return;
            const lido = ler(texto);
            if (lido === undefined) {
              aoRecusar(mensagem);
              setVoltas((v) => v + 1);
              return;
            }
            aoGravar(lido);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
        />
      </span>
    </div>
  );
}

const lerDia = (texto: string): number | undefined => {
  const limpo = texto.trim();
  if (!/^\d{1,2}$/.test(limpo)) return undefined;
  const dia = Number(limpo);
  return dia >= 1 && dia <= 31 ? dia : undefined;
};

/** Limite: vazio tira o limite; o resto precisa ser um valor positivo. */
const lerLimite = (texto: string): number | null | undefined => {
  if (texto.trim() === "") return null;
  const lido = lerValor(texto);
  return lido !== null && lido > 0 ? lido : undefined;
};

const lerSaldo = (texto: string): number | undefined => {
  if (texto.trim() === "") return 0;
  return lerValor(texto) ?? undefined;
};

/** O que, com o modo privacidade ligado, vira texto mascarado só para ler. */
function Fixo({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="tarefas-detalhe-campo">
      <span className="tarefas-detalhe-rot">{rotulo}</span>
      <span className="lanc-detalhe-fixo">{children}</span>
    </div>
  );
}

/** O nome no alto do detalhe: campo que grava ao sair, ou só o nome mascarado. */
function Titulo({ conta, rotulo, definir }: { conta: Conta; rotulo: string; definir: (n: string) => void }) {
  const mascarado = usePrivacidade();
  return (
    <div className="tarefas-detalhe-titulo">
      {mascarado ? (
        <h2 className="contas-detalhe-nome">
          <TextoSensivel>{conta.nome}</TextoSensivel>
        </h2>
      ) : (
        <Entrada
          rotulo={rotulo}
          rotuloOculto
          className="tarefas-detalhe-titulo-campo"
          valor={conta.nome}
          maxLength={120}
          obrigatoria
          aoGravar={(nome) => definir(nome.trim())}
        />
      )}
    </div>
  );
}

/** "Cartão de crédito · Nubank": o tipo e o banco do extrato, quando há. */
const altoDa = (conta: Conta) =>
  conta.banco ? `${NOME_DO_TIPO[conta.tipo]} · ${conta.banco}` : NOME_DO_TIPO[conta.tipo];

function Cartao({ conta, dados, agora, aoArquivar, aoVerFaturas, aoFechar }: PropsDetalhe) {
  const mascarado = usePrivacidade();
  const foco = useFocoInicial();
  const { gravacao, definir, recusa, recusar } = useDefinir(conta);
  const faturas = separarFaturas(dados.faturas.get(conta.id) ?? []);
  const limite = limiteDoCartao(conta, faturas);
  const daVez = faturas.daVez;
  const pagadora = dados.contas.find((c) => c.id === conta.contaPagamentoId);
  const opcoesPagadora = [
    { valor: "", rotulo: "Escolher ao pagar" },
    ...dados.contas
      .filter((c) => podePagar(c, conta) || c.id === conta.contaPagamentoId)
      .map((c) => ({ valor: c.id, rotulo: `${c.nome} · ${NOME_DO_TIPO[c.tipo].toLowerCase()}` })),
  ];
  return (
    <PainelDetalhe rotulo="Detalhe do cartão" alto={altoDa(conta)} aoFechar={aoFechar}>
      <div ref={foco}>
        <Titulo conta={conta} rotulo="Nome do cartão" definir={(nome) => definir({ nome })} />
      </div>
      {limite && (
        <section className="contas-limite" aria-label="Limite do cartão">
          <div className="contas-limite-linha">
            <span className="contas-limite-titulo">Limite usado</span>
            <span className="contas-num">
              <Valor centavos={limite.usadoCentavos} moeda={conta.moeda} /> de{" "}
              <Valor centavos={limite.limiteCentavos} moeda={conta.moeda} />
            </span>
          </div>
          <Progresso
            rotulo="Limite usado"
            valor={limite.usadoCentavos}
            maximo={limite.limiteCentavos}
            textoValor={`${Math.round((Math.max(0, limite.usadoCentavos) * 100) / limite.limiteCentavos)}%`}
          />
          <span className="lanc-rot">
            <PartesDoLimite limite={limite} faturas={faturas.proximas.length} moeda={conta.moeda} />
          </span>
          <div className="contas-limite-linha">
            <span className="lanc-rot">Disponível</span>
            <Valor
              className={limite.disponivelCentavos < 0 ? "contas-excedido" : "contas-disponivel"}
              centavos={limite.disponivelCentavos}
              moeda={conta.moeda}
            />
          </div>
        </section>
      )}
      <div className="tarefas-detalhe-grade">
        <EntradaLida
          rotulo="Fecha no dia"
          valor={String(conta.diaFechamento ?? "")}
          ler={lerDia}
          mensagem="O fechamento é um dia de 1 a 31."
          aoRecusar={recusar}
          aoGravar={(diaFechamento) => definir({ diaFechamento })}
        />
        <EntradaLida
          rotulo="Vence no dia"
          valor={String(conta.diaVencimento ?? "")}
          ler={lerDia}
          mensagem="O vencimento é um dia de 1 a 31."
          aoRecusar={recusar}
          aoGravar={(diaVencimento) => definir({ diaVencimento })}
        />
        {mascarado ? (
          <Fixo rotulo="Limite">
            {conta.limiteCentavos === null ? (
              "Sem limite"
            ) : (
              <Valor centavos={conta.limiteCentavos} moeda={conta.moeda} />
            )}
          </Fixo>
        ) : (
          <EntradaDeValor
            rotulo="Limite"
            centavos={conta.limiteCentavos}
            moeda={conta.moeda}
            ler={lerLimite}
            mensagem="Escreva o limite como 5.000,00, ou deixe vazio."
            aoRecusar={recusar}
            aoGravar={(limiteCentavos) => definir({ limiteCentavos })}
          />
        )}
        <ListaSuspensa
          rotulo="Moeda"
          valor={conta.moeda}
          opcoes={opcoesDeMoeda(conta.moeda)}
          aoMudar={(moeda) => definir({ moeda })}
        />
        {mascarado ? (
          <Fixo rotulo="Paga a fatura com">
            {pagadora ? <TextoSensivel>{pagadora.nome}</TextoSensivel> : "Escolher ao pagar"}
          </Fixo>
        ) : (
          <ListaSuspensa
            rotulo="Paga a fatura com"
            valor={conta.contaPagamentoId ?? ""}
            opcoes={opcoesPagadora}
            aoMudar={(v) => definir({ contaPagamentoId: v === "" ? null : v })}
          />
        )}
        <ListaSuspensa
          rotulo="Banco do extrato"
          valor={conta.banco ?? ""}
          opcoes={opcoesDeBanco(dados.perfis, conta.banco)}
          aoMudar={(v) => definir({ banco: v === "" ? null : v })}
        />
      </div>
      <p className="lanc-rot">
        Compra feita no dia {conta.diaFechamento} já cai na fatura seguinte. Em mês sem o dia, vale o último.
      </p>
      <section className="contas-fatura" aria-label="Fatura da vez">
        <span className="contas-fatura-texto">
          {daVez ? (
            <>
              <span className="contas-fatura-titulo">
                Fatura de {nomeDoMes(daVez.mesReferencia)},{" "}
                {daVez.estado === "fechada" ? "a pagar" : "aberta"}
              </span>
              <span className="lanc-rot">
                {daVez.estado === "fechada"
                  ? `fechou ${diaDaFatura(daVez.fechaEm)}, vence ${diaDaFatura(daVez.venceEm)}`
                  : `fecha ${diaDaFatura(daVez.fechaEm)}, vence ${diaDaFatura(daVez.venceEm)}`}
              </span>
            </>
          ) : (
            <span className="lanc-rot">Nenhuma compra na fatura aberta.</span>
          )}
        </span>
        {daVez && (
          <Valor className="contas-fatura-valor" centavos={quantiaDaFatura(daVez)} moeda={conta.moeda} />
        )}
        {faturas.lista.length > 0 && (
          <Botao tamanho="pequeno" onClick={aoVerFaturas}>
            Ver faturas
          </Botao>
        )}
      </section>
      <div className="tarefas-detalhe-espaco" />
      <RodapeArquivar
        texto="Arquivar cartão"
        nota="Sai das listas, dos totais e da importação. Lançamentos e faturas ficam no histórico."
        recusa={recusa}
        gravacao={gravacao}
        atualizadoEm={conta.atualizadoEm}
        agora={agora}
        aoArquivar={() => definir({ ativa: false }, aoArquivar)}
      />
    </PainelDetalhe>
  );
}

/** "a pagar R$ 642,30, fatura aberta R$ 671,95 e 7 faturas seguintes R$ 2.029,30". */
function PartesDoLimite({
  limite,
  faturas,
  moeda,
}: {
  limite: NonNullable<ReturnType<typeof limiteDoCartao>>;
  faturas: number;
  moeda: string;
}) {
  const partes: ReactNode[] = [];
  if (limite.aPagarCentavos !== 0) {
    partes.push(
      <>
        a pagar <Valor centavos={limite.aPagarCentavos} moeda={moeda} />
      </>,
    );
  }
  partes.push(
    <>
      fatura aberta <Valor centavos={limite.abertaCentavos} moeda={moeda} />
    </>,
  );
  if (faturas > 0) {
    partes.push(
      <>
        {plural(faturas, "fatura seguinte", "faturas seguintes")}{" "}
        <Valor centavos={limite.proximasCentavos} moeda={moeda} />
      </>,
    );
  }
  return (
    <>
      {partes.map((p, i) => (
        <span key={i}>
          {i === 0 ? "" : i === partes.length - 1 ? " e " : ", "}
          {p}
        </span>
      ))}
    </>
  );
}

function ContaComum({ conta, dados, agora, aoArquivar, aoFechar }: PropsDetalhe) {
  const mascarado = usePrivacidade();
  const foco = useFocoInicial();
  const { gravacao, definir, recusa, recusar } = useDefinir(conta);
  const nomeTipo = NOME_DO_TIPO[conta.tipo];
  return (
    <PainelDetalhe rotulo="Detalhe da conta" alto={altoDa(conta)} aoFechar={aoFechar}>
      <div ref={foco}>
        <Titulo conta={conta} rotulo="Nome da conta" definir={(nome) => definir({ nome })} />
      </div>
      <section className="contas-limite" aria-label="Saldo">
        <div className="contas-limite-linha">
          <span className="contas-limite-titulo">Saldo de hoje</span>
          <Valor className="contas-saldo" centavos={conta.saldoCentavos} moeda={conta.moeda} />
        </div>
        <span className="lanc-rot">
          {conta.moeda === MOEDA_PADRAO
            ? `${nomeTipo}, em reais`
            : `${nomeTipo}, em ${nomeCurtoDaMoeda(conta.moeda, true)}: fora do total, sem conversão`}
        </span>
      </section>
      <div className="tarefas-detalhe-grade">
        {mascarado ? (
          <Fixo rotulo="Saldo inicial">
            <Valor centavos={conta.saldoInicialCentavos} moeda={conta.moeda} />
          </Fixo>
        ) : (
          <EntradaDeValor
            rotulo="Saldo inicial"
            centavos={conta.saldoInicialCentavos}
            moeda={conta.moeda}
            ler={lerSaldo}
            mensagem="Escreva o saldo como 1.250,00."
            aoRecusar={recusar}
            aoGravar={(saldoInicialCentavos) => definir({ saldoInicialCentavos })}
          />
        )}
        <Entrada
          rotulo="em"
          tipo="date"
          valor={conta.saldoInicialEm ?? ""}
          aoGravar={(dia) => definir({ saldoInicialEm: dia === "" ? null : dia })}
        />
        <ListaSuspensa
          rotulo="Moeda"
          valor={conta.moeda}
          opcoes={opcoesDeMoeda(conta.moeda)}
          aoMudar={(moeda) => definir({ moeda })}
        />
        <ListaSuspensa
          rotulo="Banco do extrato"
          valor={conta.banco ?? ""}
          opcoes={opcoesDeBanco(dados.perfis, conta.banco)}
          aoMudar={(v) => definir({ banco: v === "" ? null : v })}
        />
      </div>
      <TextoDoSaldoInicial dia={conta.saldoInicialEm} />
      <div className="tarefas-detalhe-espaco" />
      <RodapeArquivar
        texto="Arquivar conta"
        nota="Sai das listas, dos totais e da importação. Os lançamentos ficam no histórico."
        recusa={recusa}
        gravacao={gravacao}
        atualizadoEm={conta.atualizadoEm}
        agora={agora}
        aoArquivar={() => definir({ ativa: false }, aoArquivar)}
      />
    </PainelDetalhe>
  );
}

/** A frase do saldo inicial (ContaCartao.dc.html, "Nova conta"). */
function TextoDoSaldoInicial({ dia }: { dia: string | null }) {
  return (
    <p className="contas-dica">
      {dia
        ? `O saldo de hoje é esse valor mais os lançamentos a partir de ${diaEMesCurto(dia)}. O que for anterior fica no histórico e não mexe no saldo.`
        : "Sem data, o saldo de hoje é esse valor mais todos os lançamentos da conta."}
    </p>
  );
}

/** O fim da coluna: "Arquivar" e o "salvo agora" na linha, o que acontece embaixo, em frase. */
function RodapeArquivar({
  texto,
  nota,
  recusa,
  gravacao,
  atualizadoEm,
  agora,
  aoArquivar,
}: {
  texto: string;
  nota: string;
  recusa: string | null;
  gravacao: Gravacao;
  atualizadoEm: string;
  agora: Date;
  aoArquivar: () => void;
}) {
  const erro = recusa ?? gravacao.erro;
  return (
    <>
      {erro && (
        <p className="lanc-erro" role="alert">
          {erro}
        </p>
      )}
      <div className="lanc-rodape-detalhe">
        <div className="lanc-rodape-detalhe-linha">
          <Botao variante="fantasma" tamanho="pequeno" className="contas-arquivar" onClick={aoArquivar}>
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

/**
 * A conta arquivada (ContaCartao.dc.html, "Conta arquivada"): o saldo, o último lançamento, o tipo
 * e quantos lançamentos ficaram no histórico, com o "Desarquivar" e, logo depois de arquivar, o
 * "Desfazer".
 */
function Arquivada({ conta, hoje, fuso, desfazer, aoDesarquivar, aoFechar }: PropsDetalhe) {
  const foco = useFocoInicial();
  const gravacao = useGravacao();
  const [historico, setHistorico] = useState<{
    ultimo: string | null;
    quantos: number;
    mais: boolean;
  } | null>(null);
  useEffect(() => {
    let vivo = true;
    servico
      .pedir("financas.lancamentos", { contaId: conta.id, limite: LIMITE_LISTA })
      .then((pagina) => {
        if (vivo) {
          setHistorico({
            ultimo: pagina.itens[0]?.data ?? null,
            quantos: pagina.itens.length,
            mais: pagina.proximo !== null,
          });
        }
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [conta.id]);
  const arquivadaEm = relogioNoFuso(new Date(conta.atualizadoEm), fuso).dia;
  return (
    <PainelDetalhe
      rotulo="Detalhe da conta arquivada"
      alto={
        <>
          <TextoSensivel>{conta.nome}</TextoSensivel>
          <span>· arquivada</span>
        </>
      }
      aoFechar={aoFechar}
    >
      <h2 className="contas-detalhe-nome">
        <TextoSensivel>{conta.nome}</TextoSensivel>
      </h2>
      <span className="contas-arquivada-quando">
        <span className="contas-ponto-apagado" aria-hidden="true" />
        arquivada{" "}
        {arquivadaEm === hoje ? `hoje, ${diaEMesCurto(arquivadaEm)}` : `em ${diaEMesCurto(arquivadaEm)}`}
      </span>
      <dl className="contas-arquivada-dados">
        <div>
          <dt className="lanc-rot">Saldo</dt>
          <dd>
            <Valor centavos={conta.saldoCentavos} moeda={conta.moeda} />
          </dd>
        </div>
        <div>
          <dt className="lanc-rot">Último lançamento</dt>
          <dd>{historico ? (historico.ultimo ? diaEMes(historico.ultimo) : "nenhum") : "…"}</dd>
        </div>
        <div>
          <dt className="lanc-rot">Tipo</dt>
          <dd>{`${NOME_DO_TIPO[conta.tipo]}, em ${nomeCurtoDaMoeda(conta.moeda, true)}`}</dd>
        </div>
        <div>
          <dt className="lanc-rot">Lançamentos</dt>
          <dd>{historico ? `${historico.mais ? `${historico.quantos}+` : historico.quantos}` : "…"}</dd>
        </div>
      </dl>
      <p className="contas-dica">
        Fora dos totais, das listas de escolha e da importação.
        {historico && historico.quantos > 0 && ` ${frasesDoHistorico(historico)}`}
      </p>
      <div ref={foco}>
        <Botao
          disabled={gravacao.gravando}
          onClick={() =>
            gravacao.gravar(
              () => servico.pedir("financas.definirConta", { id: conta.id, ativa: true }),
              aoDesarquivar,
            )
          }
        >
          Desarquivar
        </Botao>
      </div>
      {gravacao.erro && (
        <p className="lanc-erro" role="alert">
          {gravacao.erro}
        </p>
      )}
      <div className="tarefas-detalhe-espaco" />
      {desfazer}
      <p className="lanc-rot">As arquivadas ficam no fim de Contas e cartões, em “Ver arquivadas”.</p>
    </PainelDetalhe>
  );
}

/** "Os 38 lançamentos continuam no histórico e nos relatórios." */
function frasesDoHistorico({ quantos, mais }: { quantos: number; mais: boolean }): string {
  if (quantos === 1 && !mais) return "O lançamento continua no histórico e nos relatórios.";
  return `Os ${mais ? "mais de " : ""}${plural(quantos, "lançamento", "lançamentos")} continuam no histórico e nos relatórios.`;
}

// ---------- Nova conta ----------

interface PropsNova {
  dados: DadosContas;
  hoje: string;
  aoCriar: (conta: Conta) => void;
  aoFechar: () => void;
}

/**
 * A nova conta (ContaCartao.dc.html, "Nova conta"): o tipo, o nome, o banco e a moeda; a conta
 * comum com o saldo inicial e o dia dele, o cartão com os dias, o limite e a conta que paga.
 * Enter cria, Esc fecha.
 */
export function NovaConta({ dados, hoje, aoCriar, aoFechar }: PropsNova) {
  const mascarado = usePrivacidade();
  const gravacao = useGravacao();
  const [tipo, setTipo] = useState<TipoConta>("corrente");
  const [nome, setNome] = useState("");
  const [banco, setBanco] = useState("");
  const [moeda, setMoeda] = useState<string>(MOEDA_PADRAO);
  const [saldo, setSaldo] = useState("");
  const [saldoEm, setSaldoEm] = useState(hoje);
  const [fecha, setFecha] = useState("");
  const [vence, setVence] = useState("");
  const [limite, setLimite] = useState("");
  const cartao = tipo === "cartao";
  const pagadoras = dados.contas.filter((c) => podePagar(c, { id: "", moeda }));
  const [pagaCom, setPagaCom] = useState("");
  // Com o modo privacidade, os nomes das contas não aparecem: a conta que paga fica para o pagamento.
  const pagaComValida = !mascarado && pagadoras.some((c) => c.id === pagaCom) ? pagaCom : "";
  const [aviso, setAviso] = useState<string | null>(null);
  const perfil = bancosDosPerfis(dados.perfis).find((b) => b.banco === banco);

  const criar = (e: FormEvent) => {
    e.preventDefault();
    setAviso(null);
    if (nome.trim() === "") return setAviso("Escreva o nome da conta.");
    const pedido: PedidoNovaConta = {
      nome: nome.trim(),
      tipo,
      moeda,
      ...(banco ? { banco } : {}),
    };
    if (cartao) {
      const diaFechamento = lerDia(fecha);
      const diaVencimento = lerDia(vence);
      if (diaFechamento === undefined || diaVencimento === undefined) {
        return setAviso("O fechamento e o vencimento são dias de 1 a 31.");
      }
      const limiteCentavos = lerLimite(limite);
      if (limiteCentavos === undefined) return setAviso("Escreva o limite como 5.000,00, ou deixe vazio.");
      Object.assign(pedido, {
        diaFechamento,
        diaVencimento,
        ...(limiteCentavos !== null ? { limiteCentavos } : {}),
        ...(pagaComValida ? { contaPagamentoId: pagaComValida } : {}),
      });
    } else if (saldo.trim() !== "") {
      const saldoInicialCentavos = lerValor(saldo);
      if (saldoInicialCentavos === null) return setAviso("Escreva o saldo como 1.250,00.");
      if (saldoEm === "") return setAviso("Escolha o dia do saldo inicial.");
      Object.assign(pedido, { saldoInicialCentavos, saldoInicialEm: saldoEm });
    }
    gravacao.gravar(() => servico.pedir("financas.criarConta", pedido), aoCriar);
  };

  return (
    <PainelDetalhe rotulo="Nova conta" alto="Nova conta" aoFechar={aoFechar}>
      <form className="lanc-novo" onSubmit={criar} noValidate>
        <Seletor
          rotulo="Tipo"
          opcoes={TIPOS_DE_CONTA}
          valor={tipo}
          aoMudar={(t) => {
            setTipo(t);
            setAviso(null);
          }}
        />
        <p className="lanc-rot">
          Cartão pede o dia de fechamento, o de vencimento, o limite e a conta que paga a fatura.
        </p>
        <div className="tarefas-detalhe-grade lanc-detalhe-grade">
          <CampoDaNova
            rotulo="Nome"
            className="lanc-campo-inteiro"
            valor={nome}
            maxLength={120}
            autoFocus
            aoMudar={setNome}
          />
          <ListaSuspensa
            rotulo="Banco"
            valor={banco}
            opcoes={opcoesDeBanco(dados.perfis, null)}
            aoMudar={setBanco}
          />
          <ListaSuspensa rotulo="Moeda" valor={moeda} opcoes={opcoesDeMoeda()} aoMudar={setMoeda} />
          {cartao ? (
            <>
              <CampoDaNova rotulo="Fecha no dia" valor={fecha} maxLength={2} numerico aoMudar={setFecha} />
              <CampoDaNova rotulo="Vence no dia" valor={vence} maxLength={2} numerico aoMudar={setVence} />
              <CampoDaNova rotulo="Limite" valor={limite} maxLength={30} moeda={moeda} aoMudar={setLimite} />
              {mascarado ? (
                <Fixo rotulo="Paga a fatura com">Escolher ao pagar</Fixo>
              ) : (
                <ListaSuspensa
                  rotulo="Paga a fatura com"
                  valor={pagaComValida}
                  opcoes={[
                    { valor: "", rotulo: "Escolher ao pagar" },
                    ...pagadoras.map((c) => ({ valor: c.id, rotulo: c.nome })),
                  ]}
                  aoMudar={setPagaCom}
                />
              )}
            </>
          ) : (
            <>
              <CampoDaNova
                rotulo="Saldo inicial"
                valor={saldo}
                maxLength={30}
                moeda={moeda}
                aoMudar={setSaldo}
              />
              <CampoDaNova rotulo="em" tipo="date" valor={saldoEm} aoMudar={setSaldoEm} />
            </>
          )}
        </div>
        {cartao ? (
          <p className="contas-dica">
            Compra feita no dia do fechamento já cai na fatura seguinte. Em mês sem o dia, vale o último.
          </p>
        ) : (
          <TextoDoSaldoInicial dia={saldo.trim() === "" ? null : saldoEm || null} />
        )}
        {banco && (
          <p className="lanc-rot">
            {perfil?.deFabrica
              ? `O banco diz como ler o extrato: ${banco} já tem o perfil de fábrica.`
              : "O banco diz como ler o extrato."}
          </p>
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
            Criar conta
          </Botao>
        </div>
      </form>
    </PainelDetalhe>
  );
}

/** Campo da nova conta: guarda o que se digita; o Enter cria. */
function CampoDaNova({
  rotulo,
  tipo = "text",
  valor,
  aoMudar,
  className,
  maxLength,
  autoFocus,
  numerico,
  moeda,
}: {
  rotulo: string;
  tipo?: "text" | "date";
  valor: string;
  aoMudar: (valor: string) => void;
  className?: string;
  maxLength?: number;
  autoFocus?: boolean;
  numerico?: boolean;
  /** Campo de valor: só o número, com o símbolo da moeda ao lado. */
  moeda?: string;
}) {
  const id = useId();
  const campo = (
    <input
      id={id}
      type={tipo}
      className="tarefas-detalhe-entrada"
      data-tipo={tipo}
      value={valor}
      maxLength={maxLength}
      autoFocus={autoFocus}
      autoComplete="off"
      inputMode={numerico ? "numeric" : moeda ? "decimal" : undefined}
      placeholder={moeda ? formatarCentavos(0, { moeda, semSimbolo: true }) : undefined}
      onChange={(e) => aoMudar(e.target.value)}
    />
  );
  return (
    <div className={["tarefas-detalhe-campo", className].filter(Boolean).join(" ")}>
      <label htmlFor={id} className="tarefas-detalhe-rot">
        {rotulo}
      </label>
      {moeda ? (
        <span className="contas-valor-campo">
          <span className="contas-valor-simbolo" aria-hidden="true">
            {simboloDaMoeda(moeda)}
          </span>
          {campo}
        </span>
      ) : (
        campo
      )}
    </div>
  );
}
