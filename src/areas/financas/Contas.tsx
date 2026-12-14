import { MOEDA_PADRAO, type Conta } from "@moductus/contrato";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { Icone } from "../../componentes/Icone.tsx";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { chaveDoAviso, LinhaDesfazer, useAvisoDesfazer } from "../../janelas/painel/Dia.tsx";
import { useServico } from "../../nativo/eventos.ts";
import { servico, useCanal } from "../../servico/conexao.ts";
import type { Destino } from "../areas.ts";
import { hojeNoFuso, relogioNoFuso, somarDias } from "../dia.ts";
import { LeituraPendente } from "../FaixaNuno.tsx";
import { EstadoVazio, Pagina } from "../Pagina.tsx";
import { useAgora } from "../tempo.ts";
import {
  diaDoVencimento,
  iconeDaConta,
  NOME_DO_TIPO,
  nomeCurtoDaMoeda,
  quantiaDaFatura,
  separarFaturas,
  totalDasContas,
  useContas,
  type DadosContas,
} from "./contas.ts";
import { DetalheConta, NovaConta } from "./DetalheConta.tsx";
import { FaturaCartao } from "./FaturaCartao.tsx";
import { DESFAZER_APAGAR_MS, diaEMes, plural, useFuso } from "./lancamentos.ts";
import "./Lancamentos.css";
import "./Contas.css";

type Aberto = { tipo: "conta"; id: string } | { tipo: "nova" };

/**
 * Finanças · Contas e cartões (ContaCartao.dc.html): o total em real, as outras moedas à parte e o
 * que está nas faturas; as contas e os cartões com o saldo ou a fatura da vez; as arquivadas no fim.
 * A conta aberta (ou a nova) vem numa coluna à direita, como o lançamento. "Ver faturas" troca a
 * lista pela fatura do cartão (FaturaCartao.dc.html). Arquivar tem "Desfazer".
 */
export function Contas({ ir }: { ir: (destino: Destino) => void }) {
  const canal = useCanal(useServico({ silencioso: true }));
  const agora = useAgora();
  const fuso = useFuso(canal);
  const hoje = hojeNoFuso(agora, fuso);
  const leitura = useContas(canal);
  const [aberto, setAberto] = useState<Aberto | null>(null);
  // O cartão cuja fatura está na tela, no lugar da lista.
  const [faturaDe, setFaturaDe] = useState<string | null>(null);
  const [verArquivadas, setVerArquivadas] = useState(false);
  const [aviso, setAviso] = useAvisoDesfazer();
  // A conta do último "Desfazer" do arquivar: ele aparece no detalhe dela (o quadro), ou na lista.
  const [arquivada, setArquivada] = useState<string | null>(null);
  const quemAbriu = useRef<HTMLElement | null>(null);
  const ultimoAberto = useRef<Aberto | null>(null);
  const devolverFoco = useRef(false);
  // Voltou da fatura pelo "Contas e cartões" ou Esc: o foco vai à linha do cartão.
  const voltouDe = useRef<string | null>(null);
  useEffect(() => {
    if (faturaDe !== null || voltouDe.current === null) return;
    const id = voltouDe.current;
    voltouDe.current = null;
    document.querySelector<HTMLElement>(`[data-conta="${CSS.escape(id)}"] .contas-abrir`)?.focus();
  }, [faturaDe]);

  // Ao fechar, o foco volta a quem abriu; se ele saiu da tela, à linha da conta aberta por último.
  useEffect(() => {
    if (aberto !== null || !devolverFoco.current) return;
    devolverFoco.current = false;
    const alvo = quemAbriu.current;
    const ultimo = ultimoAberto.current;
    quemAbriu.current = null;
    ultimoAberto.current = null;
    if (alvo?.isConnected) return alvo.focus();
    const linha =
      ultimo?.tipo === "conta"
        ? document.querySelector<HTMLElement>(`[data-conta="${CSS.escape(ultimo.id)}"] .contas-abrir`)
        : null;
    (linha ?? document.querySelector<HTMLElement>(".contas-nova-botao"))?.focus();
  }, [aberto]);

  const abrir = (a: Aberto) => {
    if (
      aberto === null &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
    ) {
      quemAbriu.current = document.activeElement;
    }
    ultimoAberto.current = a;
    setAberto(a);
  };
  const fechar = () => {
    devolverFoco.current = true;
    setAberto(null);
  };

  /** Arquivou pelo detalhe: o detalhe segue aberto, já como arquivada, com o "Desfazer". */
  const arquivou = (conta: Conta) => {
    setArquivada(conta.id);
    setAviso({
      sensivel: conta.nome,
      texto: " arquivada.",
      desfazer: () => servico.pedir("financas.definirConta", { id: conta.id, ativa: true }),
      ate: Date.now() + DESFAZER_APAGAR_MS,
    });
  };

  const desfazer = aviso && (
    <LinhaDesfazer key={chaveDoAviso(aviso)} aviso={aviso} aoAcabar={() => setAviso(null)} />
  );

  if (leitura.estado !== "pronta") {
    return (
      <div className="lanc-conteudo">
        <Pagina titulo="Contas e cartões" rotulo="Finanças">
          <LeituraPendente
            agente="tula"
            oQue="as suas contas"
            tentarDeNovo={leitura.estado === "falhou" ? leitura.tentarDeNovo : undefined}
          />
        </Pagina>
      </div>
    );
  }
  const dados = leitura.dados;

  const cartaoDaFatura = faturaDe === null ? undefined : dados.contas.find((c) => c.id === faturaDe);
  if (cartaoDaFatura && cartaoDaFatura.ativa) {
    return (
      <FaturaCartao
        canal={canal}
        cartao={cartaoDaFatura}
        faturas={dados.faturas.get(cartaoDaFatura.id) ?? []}
        contas={dados.contas}
        hoje={hoje}
        ir={ir}
        aoVoltar={() => {
          voltouDe.current = cartaoDaFatura.id;
          setFaturaDe(null);
        }}
        aoEditar={() => {
          setFaturaDe(null);
          ultimoAberto.current = { tipo: "conta", id: cartaoDaFatura.id };
          setAberto({ tipo: "conta", id: cartaoDaFatura.id });
        }}
      />
    );
  }

  const contaAberta = aberto?.tipo === "conta" ? dados.contas.find((c) => c.id === aberto.id) : undefined;
  const comDetalhe = aberto !== null;
  return (
    <>
      <div className="lanc-conteudo" data-com-detalhe={comDetalhe || undefined}>
        <Pagina
          titulo="Contas e cartões"
          rotulo="Finanças"
          acao={
            <Botao variante="primario" className="contas-nova-botao" onClick={() => abrir({ tipo: "nova" })}>
              Nova conta
            </Botao>
          }
        >
          <div className="lanc-corpo">
            {dados.contas.length === 0 ? (
              <EstadoVazio
                agentes={["tula"]}
                titulo="Nenhuma conta ainda"
                texto="Cadastre a conta do banco, a carteira ou o cartão, com o saldo de hoje. Ou importe o extrato: a conta nasce junto."
                acoes={
                  <>
                    <Botao variante="primario" onClick={() => abrir({ tipo: "nova" })}>
                      Nova conta
                    </Botao>
                    <Botao onClick={() => ir({ area: "financas", secao: "importar" })}>
                      Importar extrato
                    </Botao>
                  </>
                }
              />
            ) : (
              <>
                <Totais dados={dados} compacto={comDetalhe} />
                {contaAberta?.id !== arquivada && desfazer}
                <Lista
                  dados={dados}
                  hoje={hoje}
                  fuso={fuso}
                  aberta={aberto?.tipo === "conta" ? aberto.id : null}
                  verArquivadas={verArquivadas}
                  aoVerArquivadas={() => setVerArquivadas((v) => !v)}
                  aoAbrir={(id) => abrir({ tipo: "conta", id })}
                />
              </>
            )}
          </div>
        </Pagina>
      </div>
      {contaAberta && (
        <DetalheConta
          key={contaAberta.id}
          conta={contaAberta}
          dados={dados}
          hoje={hoje}
          fuso={fuso}
          agora={agora}
          desfazer={contaAberta.id === arquivada ? desfazer : null}
          aoArquivar={arquivou}
          aoDesarquivar={() => setAviso(null)}
          aoVerFaturas={() => {
            fechar();
            setFaturaDe(contaAberta.id);
          }}
          aoFechar={fechar}
        />
      )}
      {aberto?.tipo === "nova" && (
        <NovaConta
          dados={dados}
          hoje={hoje}
          aoCriar={(conta) => abrir({ tipo: "conta", id: conta.id })}
          aoFechar={fechar}
        />
      )}
    </>
  );
}

/** Em real (as contas comuns), cada outra moeda à parte, sem conversão, e o que está nas faturas. */
function Totais({ dados, compacto }: { dados: DadosContas; compacto: boolean }) {
  const ativas = dados.contas.filter((c) => c.ativa);
  const real = totalDasContas(ativas);
  const outras = [...new Set(ativas.filter((c) => c.tipo !== "cartao").map((c) => c.moeda))]
    .filter((m) => m !== MOEDA_PADRAO)
    .sort();
  const daVez = faturasDaVez(dados);
  const cartoes: { rotulo: string; valor: ReactNode; nota: string }[] = [
    {
      rotulo: "Em reais",
      valor: <Valor centavos={real.centavos} />,
      nota: plural(real.contas, "conta", "contas"),
    },
    ...outras.map((moeda) => {
      const total = totalDasContas(ativas, moeda);
      return {
        rotulo: `Em ${nomeCurtoDaMoeda(moeda)}`,
        valor: <Valor centavos={total.centavos} moeda={moeda} />,
        nota: `${plural(total.contas, "conta", "contas")}, fora do total`,
      };
    }),
  ];
  if (daVez.cartoes > 0) {
    cartoes.push({
      rotulo: "Em faturas",
      valor: <Valor centavos={daVez.centavos} />,
      nota: plural(daVez.cartoes, "cartão", "cartões"),
    });
  }
  return (
    <div className="lanc-totais" data-compacto={compacto || undefined}>
      {cartoes.map((c) => (
        <section key={c.rotulo} className="lanc-total" aria-label={c.rotulo}>
          <span className="lanc-rot">{c.rotulo}</span>
          <span className="lanc-total-valor">{c.valor}</span>
          <span className="lanc-rot lanc-total-nota">{c.nota}</span>
        </section>
      ))}
    </div>
  );
}

/** A fatura da vez de cada cartão ativo em real, somada: o "Em faturas" e o total do grupo. */
function faturasDaVez(dados: DadosContas): { centavos: number; cartoes: number } {
  let centavos = 0;
  let cartoes = 0;
  for (const c of dados.contas) {
    if (c.tipo !== "cartao" || !c.ativa || c.moeda !== MOEDA_PADRAO) continue;
    cartoes += 1;
    const daVez = separarFaturas(dados.faturas.get(c.id) ?? []).daVez;
    if (daVez) centavos += quantiaDaFatura(daVez);
  }
  return { centavos, cartoes };
}

interface PropsLista {
  dados: DadosContas;
  hoje: string;
  fuso: string | null;
  aberta: string | null;
  verArquivadas: boolean;
  aoVerArquivadas: () => void;
  aoAbrir: (id: string) => void;
}

/** As contas e os cartões ativos em grupos; ↑ e ↓ andam entre as linhas, Enter abre o detalhe. */
function Lista({ dados, hoje, fuso, aberta, verArquivadas, aoVerArquivadas, aoAbrir }: PropsLista) {
  const raiz = useRef<HTMLDivElement>(null);
  const ativas = dados.contas.filter((c) => c.ativa);
  const comuns = ativas.filter((c) => c.tipo !== "cartao");
  const cartoes = ativas.filter((c) => c.tipo === "cartao");
  const arquivadas = dados.contas.filter((c) => !c.ativa);
  const daVez = faturasDaVez(dados);

  const aoTeclar = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const botoes = [...(raiz.current?.querySelectorAll<HTMLButtonElement>(".contas-abrir") ?? [])];
    const atual = botoes.indexOf(document.activeElement as HTMLButtonElement);
    if (atual < 0) return;
    e.preventDefault();
    botoes[Math.min(botoes.length - 1, Math.max(0, atual + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  const linha = (c: Conta) => (
    <LinhaConta
      key={c.id}
      conta={c}
      dados={dados}
      hoje={hoje}
      fuso={fuso}
      aberta={aberta === c.id}
      aoAbrir={() => aoAbrir(c.id)}
    />
  );
  return (
    <div className="contas-lista" ref={raiz} onKeyDown={aoTeclar}>
      {comuns.length > 0 && (
        <Grupo nome="Contas" total={<Valor centavos={totalDasContas(comuns).centavos} />}>
          {comuns.map(linha)}
        </Grupo>
      )}
      {cartoes.length > 0 && (
        <Grupo
          nome="Cartões"
          total={
            <>
              <Valor centavos={daVez.centavos} /> em fatura
            </>
          }
        >
          {cartoes.map(linha)}
        </Grupo>
      )}
      {verArquivadas && arquivadas.length > 0 && <Grupo nome="Arquivadas">{arquivadas.map(linha)}</Grupo>}
      {arquivadas.length > 0 && (
        <div className="contas-rodape">
          <span className="lanc-rot contas-rodape-texto">
            {plural(arquivadas.length, "arquivada", "arquivadas")}:{" "}
            {arquivadas.map((c, i) => (
              <span key={c.id}>
                {i > 0 && ", "}
                <TextoSensivel>{c.nome}</TextoSensivel>
              </span>
            ))}
          </span>
          <Botao
            variante="fantasma"
            tamanho="pequeno"
            aria-expanded={verArquivadas}
            onClick={aoVerArquivadas}
          >
            {verArquivadas ? "Esconder arquivadas" : "Ver arquivadas"}
          </Botao>
        </div>
      )}
    </div>
  );
}

function Grupo({ nome, total, children }: { nome: string; total?: ReactNode; children: ReactNode }) {
  const idTitulo = useId();
  return (
    <section className="contas-grupo" aria-labelledby={idTitulo}>
      <div className="contas-grupo-cabeca">
        <h2 id={idTitulo} className="contas-grupo-nome">
          {nome}
        </h2>
        {total && <span className="contas-grupo-total">{total}</span>}
      </div>
      <ul className="contas-linhas">{children}</ul>
    </section>
  );
}

interface PropsLinha {
  conta: Conta;
  dados: DadosContas;
  hoje: string;
  fuso: string | null;
  aberta: boolean;
  aoAbrir: () => void;
}

/** Uma conta: o ícone do tipo, o nome, o que diz dela e o saldo; o cartão mostra a fatura da vez. */
function LinhaConta({ conta, dados, hoje, fuso, aberta, aoAbrir }: PropsLinha) {
  const cartao = conta.tipo === "cartao";
  const daVez = cartao && conta.ativa ? separarFaturas(dados.faturas.get(conta.id) ?? []).daVez : null;
  const aPagar = daVez?.estado === "fechada";
  let meta: ReactNode;
  let valor: ReactNode;
  let nota: string | null = null;
  if (!conta.ativa) {
    meta = `${NOME_DO_TIPO[conta.tipo]} · arquivada`;
    valor = <Valor centavos={conta.saldoCentavos} moeda={conta.moeda} />;
  } else if (cartao) {
    meta = aPagar
      ? `a pagar, vence ${diaDoVencimento(daVez.venceEm)}`
      : `fecha dia ${conta.diaFechamento}, vence dia ${conta.diaVencimento}`;
    valor = <Valor centavos={daVez ? quantiaDaFatura(daVez) : 0} moeda={conta.moeda} />;
    nota = daVez === null ? "sem fatura aberta" : aPagar ? "fatura fechada" : "fatura aberta";
  } else {
    meta = (
      <>
        {NOME_DO_TIPO[conta.tipo]}
        {metaDaConta(conta, dados, hoje, fuso)}
      </>
    );
    valor = <Valor centavos={conta.saldoCentavos} moeda={conta.moeda} />;
  }
  return (
    <li className="contas-linha" data-conta={conta.id} data-aberta={aberta || undefined}>
      <button type="button" className="contas-abrir" aria-expanded={aberta} onClick={aoAbrir}>
        <span className="contas-icone">
          <Icone nome={iconeDaConta(conta.tipo)} tamanho={16} />
        </span>
        <span className="contas-texto">
          <TextoSensivel className="contas-nome">{conta.nome}</TextoSensivel>
          <span className="contas-meta" data-aviso={aPagar || undefined}>
            {aPagar && <span className="contas-ponto-aviso" aria-hidden="true" />}
            {meta}
          </span>
        </span>
        <span className="contas-valor" data-apagado={(!cartao && conta.saldoCentavos === 0) || undefined}>
          {valor}
          {nota && <span className="contas-nota">{nota}</span>}
        </span>
      </button>
    </li>
  );
}

/** O que diz da conta comum depois do tipo: fora do total, o último extrato, o cartão que paga, o banco. */
function metaDaConta(conta: Conta, dados: DadosContas, hoje: string, fuso: string | null): ReactNode {
  if (conta.moeda !== MOEDA_PADRAO) return " · fora do total, sem conversão";
  const extrato = dados.extratos.get(conta.id);
  if (extrato !== undefined) {
    const dia = relogioNoFuso(new Date(extrato), fuso).dia;
    const quando = dia === hoje ? "hoje" : dia === somarDias(hoje, -1) ? "ontem" : `em ${diaEMes(dia)}`;
    return ` · último extrato ${quando}`;
  }
  const paga = dados.contas.filter((c) => c.ativa && c.tipo === "cartao" && c.contaPagamentoId === conta.id);
  if (paga.length === 1 && paga[0]) {
    return (
      <>
        {" · paga o "}
        <TextoSensivel>{paga[0].nome}</TextoSensivel>
      </>
    );
  }
  if (paga.length > 1) return ` · paga ${paga.length} cartões`;
  return conta.banco ? ` · ${conta.banco}` : "";
}
