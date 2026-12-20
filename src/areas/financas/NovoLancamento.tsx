import {
  lerValor,
  MOEDA_PADRAO,
  PARCELAS_MAXIMAS,
  type Categoria,
  type Conta,
  type Lancamento,
  type ParcelaPrevista,
  type PreviaOrcamento,
  type SituacaoOrcamento,
} from "@moductus/contrato";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { Interruptor } from "../../componentes/Interruptor.tsx";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { Progresso, type TomProgresso } from "../../componentes/Progresso.tsx";
import { Seletor } from "../../componentes/Seletor.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { servico } from "../../servico/conexao.ts";
import { ListaSuspensa, PainelDetalhe, useGravacao } from "../tarefas/PecasDetalhe.tsx";
import { CampoValorNovo } from "./CampoValor.tsx";
import { SoLeitura } from "./DetalheLancamento.tsx";
import {
  diaEMesCurto,
  mesDoDia,
  nomeDaCategoria,
  nomeDoMes,
  opcoesDeCategoria,
  opcoesDeConta,
  type Opcao,
} from "./lancamentos.ts";

type Tipo = "gasto" | "receita" | "transferencia";

const TIPOS = [
  { valor: "gasto", rotulo: "Gasto" },
  { valor: "receita", rotulo: "Receita" },
  { valor: "transferencia", rotulo: "Transferência" },
] as const;

/** A prévia vai ao serviço quando a pessoa para de mexer no valor, nas vezes ou na data. */
export const ESPERA_PREVIA_MS = 250;

const TOM: Record<SituacaoOrcamento, TomProgresso> = { ok: "sucesso", alerta: "aviso", estourado: "perigo" };

interface PropsNovo {
  contas: readonly Conta[];
  categorias: readonly Categoria[];
  hoje: string;
  /** A conta do filtro, quando há: o novo lançamento já vem nela. */
  contaPadrao: string | null;
  aoLancar: (primeiro: Lancamento) => void;
  aoFechar: () => void;
}

/**
 * O novo lançamento (DetalheLancamento.dc.html, "Novo lançamento"): gasto, receita ou
 * transferência; o gasto pode ser parcelado em N vezes, com a prévia de cada parcela e da fatura
 * dela, e mostra como fica o orçamento da categoria. Quem divide, escolhe a fatura e soma o
 * orçamento é o serviço. Enter lança, Esc fecha.
 */
export function NovoLancamento({ contas, categorias, hoje, contaPadrao, aoLancar, aoFechar }: PropsNovo) {
  const gravacao = useGravacao();
  const idVezes = useId();
  const ativas = opcoesDeConta(contas);
  const primeira =
    contaPadrao && ativas.some((c) => c.valor === contaPadrao) ? contaPadrao : (ativas[0]?.valor ?? "");
  const [tipo, setTipo] = useState<Tipo>("gasto");
  const [valor, setValor] = useState("");
  const [descricao, setDescricao] = useState("");
  const [data, setData] = useState(hoje);
  const [contaId, setContaId] = useState(primeira);
  const [paraContaId, setParaContaId] = useState(ativas.find((c) => c.valor !== primeira)?.valor ?? "");
  const [categoriaId, setCategoriaId] = useState("");
  const [parcelado, setParcelado] = useState(false);
  const [vezes, setVezes] = useState("2");
  const [aviso, setAviso] = useState<string | null>(null);
  const [previa, setPrevia] = useState<{ chave: string; parcelas: ParcelaPrevista[] } | null>(null);
  const [orcamento, setOrcamento] = useState<{ chave: string; previa: PreviaOrcamento } | null>(null);

  const centavos = lerValor(valor);
  const quantia = centavos === null || centavos === 0 ? null : Math.abs(centavos);
  const numeroVezes = Number(vezes);
  const vezesValidas = Number.isInteger(numeroVezes) && numeroVezes >= 2 && numeroVezes <= PARCELAS_MAXIMAS;
  const comParcelas = tipo === "gasto" && parcelado && vezesValidas;
  const conta = contas.find((c) => c.id === contaId);
  const cartao = conta?.tipo === "cartao";
  const moeda = conta?.moeda ?? MOEDA_PADRAO;

  // As parcelas como o serviço lançaria (valor, dia e fatura), sem gravar. A resposta vale só para
  // o pedido que a gerou: mudou o valor, as vezes, a conta ou a data, ela sai da tela.
  const chavePrevia =
    comParcelas && quantia !== null && contaId !== "" && data !== ""
      ? JSON.stringify([quantia, contaId, data, numeroVezes])
      : null;
  useEffect(() => {
    if (chavePrevia === null) return;
    let vivo = true;
    const relogio = setTimeout(() => {
      servico
        .pedir("financas.previaParcelas", {
          contaId,
          data,
          valorCentavos: -(quantia ?? 0),
          parcelas: numeroVezes,
        })
        .then((parcelas) => {
          if (vivo) setPrevia({ chave: chavePrevia, parcelas });
        })
        .catch(() => undefined);
    }, ESPERA_PREVIA_MS);
    return () => {
      vivo = false;
      clearTimeout(relogio);
    };
  }, [chavePrevia, quantia, contaId, data, numeroVezes]);
  const parcelas = previa !== null && previa.chave === chavePrevia ? previa.parcelas : null;

  // Como o orçamento da categoria fica com o gasto (ou com a 1ª parcela, no mês dela). O orçamento
  // é em real: o gasto de uma conta em outra moeda não entra nele (ADR-0046).
  const primeiraParcela = parcelas?.[0];
  const gastoDoMes = primeiraParcela ? Math.abs(primeiraParcela.valorCentavos) : comParcelas ? null : quantia;
  const mesDoGasto = primeiraParcela ? mesDoDia(primeiraParcela.data) : data ? mesDoDia(data) : null;
  const chaveOrcamento =
    tipo === "gasto" &&
    moeda === MOEDA_PADRAO &&
    categoriaId !== "" &&
    gastoDoMes !== null &&
    mesDoGasto !== null
      ? JSON.stringify([categoriaId, mesDoGasto, gastoDoMes])
      : null;
  useEffect(() => {
    if (chaveOrcamento === null || gastoDoMes === null || mesDoGasto === null) return;
    let vivo = true;
    const relogio = setTimeout(() => {
      servico
        .pedir("financas.previaOrcamento", { categoriaId, mes: mesDoGasto, gastoCentavos: gastoDoMes })
        .then((previaOrcamento) => {
          if (vivo) setOrcamento({ chave: chaveOrcamento, previa: previaOrcamento });
        })
        .catch(() => undefined);
    }, ESPERA_PREVIA_MS);
    return () => {
      vivo = false;
      clearTimeout(relogio);
    };
  }, [chaveOrcamento, categoriaId, mesDoGasto, gastoDoMes]);
  const previaOrcamento = orcamento !== null && orcamento.chave === chaveOrcamento ? orcamento.previa : null;

  const lancar = (e: FormEvent) => {
    e.preventDefault();
    setAviso(null);
    if (quantia === null) return setAviso("Escreva o valor, como 45,90.");
    if (contaId === "") return setAviso("Escolha a conta.");
    if (data === "") return setAviso("Escolha a data.");
    if (tipo === "transferencia") {
      if (paraContaId === "" || paraContaId === contaId) return setAviso("Escolha outra conta para receber.");
      gravacao.gravar(
        () =>
          servico.pedir("financas.transferir", {
            deContaId: contaId,
            paraContaId,
            data,
            valorCentavos: quantia,
            ...(descricao.trim() ? { descricao: descricao.trim() } : {}),
          }),
        ([saida]) => saida && aoLancar(saida),
      );
      return;
    }
    if (descricao.trim() === "") return setAviso("Escreva a descrição.");
    if (tipo === "gasto" && parcelado && !vezesValidas) {
      return setAviso(`Parcele de 2 a ${PARCELAS_MAXIMAS} vezes.`);
    }
    gravacao.gravar(
      () =>
        servico.pedir("financas.lancar", {
          contaId,
          data,
          descricao: descricao.trim(),
          valorCentavos: tipo === "gasto" ? -quantia : quantia,
          ...(categoriaId ? { categoriaId } : {}),
          ...(comParcelas ? { parcelas: numeroVezes } : {}),
        }),
      ([primeiro]) => primeiro && aoLancar(primeiro),
    );
  };

  const contasDe = opcoesDeConta(contas).filter(
    (c) => tipo !== "transferencia" || contaNaoCartao(contas, c.valor),
  );
  const textoBotao =
    tipo === "transferencia" ? "Transferir" : comParcelas ? `Lançar ${numeroVezes} parcelas` : "Lançar";

  return (
    <PainelDetalhe rotulo="Novo lançamento" alto="Novo lançamento" aoFechar={aoFechar}>
      <form className="lanc-novo" onSubmit={lancar} noValidate>
        <Seletor
          rotulo="Tipo"
          opcoes={TIPOS}
          valor={tipo}
          aoMudar={(t) => {
            setTipo(t);
            setCategoriaId("");
            setAviso(null);
            if (t === "transferencia") {
              // Transferência não sai nem entra no cartão: as duas pontas vão para contas comuns.
              const comuns = ativas.filter((c) => contaNaoCartao(contas, c.valor)).map((c) => c.valor);
              const de = comuns.includes(contaId) ? contaId : (comuns[0] ?? "");
              setContaId(de);
              if (!comuns.includes(paraContaId) || paraContaId === de) {
                setParaContaId(comuns.find((c) => c !== de) ?? "");
              }
            }
          }}
        />
        <CampoValorNovo valor={valor} moeda={moeda} aoMudar={setValor} />
        <div className="tarefas-detalhe-grade lanc-detalhe-grade">
          {tipo === "transferencia" ? (
            <>
              <ListaDeConta rotulo="Sai de" valor={contaId} opcoes={contasDe} aoMudar={setContaId} />
              <ListaDeConta
                rotulo="Entra em"
                valor={paraContaId}
                opcoes={contasDe}
                aoMudar={setParaContaId}
              />
              <CampoDoNovo rotulo="Data" tipo="date" valor={data} aoMudar={setData} />
              <CampoDoNovo rotulo="Descrição" valor={descricao} maxLength={500} aoMudar={setDescricao} />
            </>
          ) : (
            <>
              <CampoDoNovo
                rotulo="Descrição"
                className="lanc-campo-inteiro"
                valor={descricao}
                maxLength={500}
                aoMudar={setDescricao}
              />
              <CampoDoNovo rotulo="Data" tipo="date" valor={data} aoMudar={setData} />
              <ListaDeConta rotulo="Conta" valor={contaId} opcoes={contasDe} aoMudar={setContaId} />
              <ListaSuspensa
                rotulo="Categoria"
                className="lanc-campo-inteiro"
                valor={categoriaId}
                opcoes={[
                  { valor: "", rotulo: "Pela regra, se houver" },
                  ...opcoesDeCategoria(categorias, tipo),
                ]}
                aoMudar={setCategoriaId}
              />
            </>
          )}
        </div>
        {previaOrcamento && mesDoGasto && (
          <LinhaOrcamento
            previa={previaOrcamento}
            nome={nomeDaCategoria(categorias, previaOrcamento.categoriaId) ?? ""}
            mes={mesDoGasto}
            comParcela={comParcelas}
          />
        )}
        {tipo === "gasto" && (
          <section className="lanc-parcelado" aria-label="Parcelas">
            <div className="lanc-parcelado-linha">
              <Interruptor ligado={parcelado} aoMudar={setParcelado}>
                Parcelado
              </Interruptor>
              {parcelado && (
                <span className="lanc-vezes">
                  <label htmlFor={idVezes} className="lanc-rot">
                    em
                  </label>
                  <input
                    id={idVezes}
                    className="lanc-vezes-entrada"
                    inputMode="numeric"
                    value={vezes}
                    maxLength={3}
                    onChange={(e) => setVezes(e.target.value.replace(/\D/g, ""))}
                  />
                  <span className="lanc-rot">vezes</span>
                </span>
              )}
            </div>
            {parcelado && parcelas && (
              <ul className="lanc-previa">
                {parcelas.map((p) => (
                  <li key={p.numero} className="lanc-previa-linha">
                    <span>
                      {p.numero}ª parcela ·{" "}
                      {p.faturaMes ? `fatura de ${nomeDoMes(p.faturaMes)}` : diaEMesCurto(p.data)}
                    </span>
                    <Valor className="lanc-previa-valor" centavos={Math.abs(p.valorCentavos)} moeda={moeda} />
                  </li>
                ))}
              </ul>
            )}
            {parcelado && (
              <p className="lanc-rot">
                A diferença de centavos fica na primeira parcela.{" "}
                {cartao ? "Cada uma cai numa fatura." : "Uma por mês."}
              </p>
            )}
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
            {textoBotao}
          </Botao>
        </div>
      </form>
    </PainelDetalhe>
  );
}

/** Campo do novo lançamento: guarda o que se digita; o Enter lança o formulário. */
function CampoDoNovo({
  rotulo,
  tipo = "text",
  valor,
  aoMudar,
  className,
  maxLength,
}: {
  rotulo: string;
  tipo?: "text" | "date";
  valor: string;
  aoMudar: (valor: string) => void;
  className?: string;
  maxLength?: number;
}) {
  const id = useId();
  return (
    <div className={["tarefas-detalhe-campo", className].filter(Boolean).join(" ")}>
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

/**
 * A conta do novo lançamento. Com o modo privacidade ligado (ADR-0047), a lista aberta mostraria os
 * nomes das contas: fica a que veio escolhida, mascarada e só para ler, como no detalhe.
 */
function ListaDeConta(props: {
  rotulo: string;
  valor: string;
  opcoes: readonly Opcao[];
  aoMudar: (v: string) => void;
}) {
  const mascarado = usePrivacidade();
  if (!mascarado) return <ListaSuspensa {...props} />;
  return (
    <SoLeitura
      rotulo={props.rotulo}
      texto={props.opcoes.find((o) => o.valor === props.valor)?.rotulo ?? ""}
    />
  );
}

/** Transferência não sai nem entra no cartão (pagar o cartão é "Pagar fatura"). */
const contaNaoCartao = (contas: readonly Conta[], id: string) =>
  contas.find((c) => c.id === id)?.tipo !== "cartao";

/** "Casa › Móveis: R$ 120 de R$ 500 em novembro; com a 1ª parcela, R$ 453,34." */
function LinhaOrcamento({
  previa,
  nome,
  mes,
  comParcela,
}: {
  previa: NonNullable<PreviaOrcamento>;
  nome: string;
  mes: string;
  comParcela: boolean;
}) {
  return (
    <p className="lanc-orcamento">
      <span className="lanc-orcamento-trilho">
        <Progresso
          rotulo={`Orçamento de ${nome} com este gasto`}
          valor={Math.min(previa.percentualCom, 100)}
          textoValor={`${previa.percentualCom}%`}
          tom={TOM[previa.situacaoCom]}
        />
      </span>
      <span>
        {nome}: <Valor centavos={previa.gastoCentavos} semCentavos /> de{" "}
        <Valor centavos={previa.limiteCentavos} semCentavos /> em {nomeDoMes(mes)};{" "}
        {comParcela ? "com a 1ª parcela" : "com este gasto"}, <Valor centavos={previa.gastoComCentavos} />.
      </span>
    </p>
  );
}
