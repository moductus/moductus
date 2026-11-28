import type { Categoria, Conta, Lancamento } from "@moductus/contrato";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { Icone } from "../../componentes/Icone.tsx";
import { Personagem } from "../../componentes/personagem/Personagem.tsx";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { useServico } from "../../nativo/eventos.ts";
import { servico, useCanal } from "../../servico/conexao.ts";
import type { Destino } from "../areas.ts";
import { hojeNoFuso } from "../dia.ts";
import { LeituraPendente } from "../FaixaNuno.tsx";
import { EstadoVazio, Pagina } from "../Pagina.tsx";
import { mensagemDaRecusa } from "../tarefas/tarefas.ts";
import { useAgora } from "../tempo.ts";
import { DetalheLancamento } from "./DetalheLancamento.tsx";
import {
  DESFAZER_APAGAR_MS,
  ESPERA_BUSCA_MS,
  FILTRO_VAZIO,
  gruposPorDia,
  LIMITE_LISTA,
  mesDoDia,
  mesVizinho,
  nomeDaCategoria,
  nomeDoMes,
  opcoesDeCategoria,
  origemDaLinha,
  POR_PAGINA,
  temFiltro,
  tituloDoMes,
  useFuso,
  useLancamentos,
  type DadosLancamentos,
  type Filtro,
  type GrupoDoDia,
  type LinhaDaLista,
} from "./lancamentos.ts";
import { NovoLancamento } from "./NovoLancamento.tsx";
import "./Lancamentos.css";

type Aberto = { tipo: "lancamento"; id: string } | { tipo: "novo" };

/** O que foi para a Lixeira há pouco, com o id que o traz de volta. */
interface Apagado {
  id: string;
  texto: string;
}

/**
 * Finanças · Lançamentos (AreaLancamentos.dc.html): o mês com as setas, entradas, saídas e sobra,
 * os filtros por conta, categoria, texto e "sem categoria", e a lista por dia. O lançamento aberto
 * (ou o novo) vem numa coluna à direita (DetalheLancamento.dc.html); a lista fica sem a coluna da
 * conta. Apagar tem "Desfazer" por 10 s.
 */
export function Lancamentos({ ir }: { ir: (destino: Destino) => void }) {
  const canal = useCanal(useServico({ silencioso: true }));
  const agora = useAgora();
  const [mes, setMes] = useState<string | null>(null);
  const [filtro, setFiltro] = useState(FILTRO_VAZIO);
  // O texto do campo vai ao filtro quando a pessoa para de digitar.
  const [busca, setBusca] = useState("");
  const [paginas, setPaginas] = useState(1);
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [apagado, setApagado] = useState<Apagado | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const quemAbriu = useRef<HTMLElement | null>(null);
  const devolverFoco = useRef(false);

  const fuso = useFuso(canal);
  const hoje = hojeNoFuso(agora, fuso);
  // Sem mês escolhido pelas setas, o de hoje no fuso da configuração.
  const mesAtual = mes ?? mesDoDia(hoje);
  const filtroCompleto: Filtro = { ...filtro, mes: mesAtual };
  const limite = Math.min(paginas * POR_PAGINA, LIMITE_LISTA);
  const leitura = useLancamentos(canal, filtroCompleto, limite);

  useEffect(() => {
    const relogio = setTimeout(() => {
      setFiltro((f) => (f.texto === busca ? f : { ...f, texto: busca }));
      setPaginas(1);
    }, ESPERA_BUSCA_MS);
    return () => clearTimeout(relogio);
  }, [busca]);

  useEffect(() => {
    if (!apagado) return;
    const relogio = setTimeout(() => setApagado(null), DESFAZER_APAGAR_MS);
    return () => clearTimeout(relogio);
  }, [apagado]);

  useEffect(() => {
    if (aberto !== null || !devolverFoco.current) return;
    devolverFoco.current = false;
    const alvo = quemAbriu.current;
    quemAbriu.current = null;
    if (alvo?.isConnected) alvo.focus();
  }, [aberto]);

  const abrir = (a: Aberto) => {
    if (aberto === null && document.activeElement instanceof HTMLElement) {
      quemAbriu.current = document.activeElement;
    }
    setAberto(a);
  };
  const fechar = () => {
    devolverFoco.current = true;
    setAberto(null);
  };
  const mudarFiltro = (parte: Partial<typeof filtro>) => {
    setFiltro((f) => ({ ...f, ...parte }));
    setPaginas(1);
  };
  const trocarMes = (delta: number) => {
    setMes(mesVizinho(mesAtual, delta));
    setPaginas(1);
  };

  const desfazer = async (a: Apagado) => {
    setApagado(null);
    try {
      await servico.pedir("financas.restaurarLancamento", { id: a.id });
    } catch (e) {
      setErro(mensagemDaRecusa(e));
    }
  };

  const comDetalhe = aberto !== null;
  const acoes = (
    <div className="lanc-acoes">
      <Botao tamanho="pequeno" aria-label="Mês anterior" onClick={() => trocarMes(-1)}>
        ‹
      </Botao>
      <span className="lanc-mes" aria-live="polite">
        {tituloDoMes(mesAtual)}
      </span>
      <Botao tamanho="pequeno" aria-label="Próximo mês" onClick={() => trocarMes(1)}>
        ›
      </Botao>
      {!comDetalhe && (
        <>
          <Botao className="lanc-importar" onClick={() => ir({ area: "financas", secao: "importar" })}>
            Importar extrato
          </Botao>
          <Botao variante="primario" onClick={() => abrir({ tipo: "novo" })}>
            Novo lançamento
          </Botao>
        </>
      )}
    </div>
  );

  let corpo: ReactNode;
  if (leitura.estado !== "pronta") {
    corpo = (
      <LeituraPendente
        agente="tula"
        oQue="os seus lançamentos"
        tentarDeNovo={leitura.estado === "falhou" ? leitura.tentarDeNovo : undefined}
      />
    );
  } else {
    const { dados } = leitura;
    corpo = (
      <>
        <Totais dados={dados} mes={mesAtual} hoje={hoje} compacto={comDetalhe} />
        <Filtros dados={dados} filtro={filtro} busca={busca} aoBuscar={setBusca} aoMudar={mudarFiltro} />
        {erro && (
          <p className="lanc-erro" role="alert">
            {erro}
          </p>
        )}
        {/* A região de status fica montada, para o leitor de tela ouvir o "apagado" quando ele chega. */}
        <div role="status">
          {apagado && (
            <p className="lanc-apagado">
              <span>{apagado.texto}</span>
              <Botao variante="fantasma" tamanho="pequeno" onClick={() => void desfazer(apagado)}>
                Desfazer
              </Botao>
            </p>
          )}
        </div>
        <Lista
          dados={dados}
          filtro={filtroCompleto}
          hoje={hoje}
          fuso={fuso}
          agora={agora}
          comDetalhe={comDetalhe}
          aberto={aberto?.tipo === "lancamento" ? aberto.id : null}
          limite={limite}
          aoAbrir={(id) => abrir({ tipo: "lancamento", id })}
          aoNovo={() => abrir({ tipo: "novo" })}
          aoLimpar={() => {
            setBusca("");
            mudarFiltro({ ...FILTRO_VAZIO });
          }}
          aoMais={() => setPaginas((p) => p + 1)}
          aoContas={() => ir({ area: "financas", secao: "contas" })}
        />
      </>
    );
  }

  const dados = leitura.estado === "pronta" ? leitura.dados : null;
  return (
    <>
      <div className="lanc-conteudo" data-com-detalhe={comDetalhe || undefined}>
        <Pagina
          titulo="Lançamentos"
          rotulo={comDetalhe ? "Finanças" : "Finanças · a Tula organiza, a decisão é sua"}
          acao={acoes}
        >
          <div className="lanc-corpo">{corpo}</div>
        </Pagina>
      </div>
      {aberto?.tipo === "lancamento" && dados && (
        <DetalheLancamento
          key={aberto.id}
          canal={canal}
          id={aberto.id}
          contas={dados.contas}
          categorias={dados.categorias}
          fuso={fuso}
          agora={agora}
          aoAbrir={(id) => setAberto({ tipo: "lancamento", id })}
          aoApagar={(a) => {
            setErro(null);
            setApagado(a);
            fechar();
          }}
          aoFechar={fechar}
        />
      )}
      {aberto?.tipo === "novo" && dados && (
        <NovoLancamento
          contas={dados.contas}
          categorias={dados.categorias}
          hoje={hoje}
          contaPadrao={filtro.contaId}
          aoLancar={(l) => {
            if (mesDoDia(l.data) !== mesAtual) setMes(mesDoDia(l.data));
            setAberto({ tipo: "lancamento", id: l.id });
          }}
          aoFechar={fechar}
        />
      )}
    </>
  );
}

/** Entradas, saídas e sobra do mês, sem transferências, como o serviço soma (ADR-0046). */
function Totais({
  dados,
  mes,
  hoje,
  compacto,
}: {
  dados: DadosLancamentos;
  mes: string;
  hoje: string;
  compacto: boolean;
}) {
  const { totais } = dados.resumo;
  const noMes = mesDoDia(hoje) === mes;
  const cartoes = [
    {
      rotulo: "Entradas",
      valor: <Valor centavos={totais.entradasCentavos} moeda={totais.moeda} sinal />,
      nota: `em ${nomeDoMes(mes)}`,
    },
    {
      rotulo: "Saídas",
      valor: <Valor centavos={-totais.saidasCentavos} moeda={totais.moeda} />,
      nota: "sem transferências",
    },
    {
      rotulo: "Sobra",
      valor: <Valor centavos={totais.sobraCentavos} moeda={totais.moeda} />,
      nota: noMes ? `até hoje, dia ${Number(hoje.slice(8, 10))}` : `em ${nomeDoMes(mes)}`,
    },
  ];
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

interface PropsFiltros {
  dados: DadosLancamentos;
  filtro: Omit<Filtro, "mes">;
  busca: string;
  aoBuscar: (texto: string) => void;
  aoMudar: (parte: Partial<Omit<Filtro, "mes">>) => void;
}

/** Conta, categoria, a busca na descrição e o "Sem categoria" com quantos são. */
function Filtros({ dados, filtro, busca, aoBuscar, aoMudar }: PropsFiltros) {
  const idBusca = useId();
  const categorias = [
    ...opcoesDeCategoria(dados.categorias, "gasto", filtro.categoriaId),
    ...opcoesDeCategoria(dados.categorias, "receita", filtro.categoriaId),
  ];
  return (
    <div className="lanc-filtros">
      <FiltroLista
        rotulo="Conta"
        valor={filtro.contaId ?? ""}
        opcoes={[
          { valor: "", rotulo: "Todas as contas" },
          ...dados.contas.map((c) => ({ valor: c.id, rotulo: c.nome })),
        ]}
        aoMudar={(v) => aoMudar({ contaId: v === "" ? null : v })}
      />
      <FiltroLista
        rotulo="Categoria"
        valor={filtro.categoriaId ?? ""}
        opcoes={[{ valor: "", rotulo: "Todas as categorias" }, ...categorias]}
        aoMudar={(v) => aoMudar({ categoriaId: v === "" ? null : v, semCategoria: false })}
      />
      <div className="lanc-busca">
        <Icone nome="busca" tamanho={14} />
        <label htmlFor={idBusca} className="so-leitor">
          Buscar na descrição
        </label>
        <input
          id={idBusca}
          className="lanc-busca-entrada"
          type="search"
          placeholder="Buscar na descrição"
          maxLength={200}
          value={busca}
          onChange={(e) => aoBuscar(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && busca !== "") {
              e.preventDefault();
              aoBuscar("");
            }
          }}
        />
      </div>
      <button
        type="button"
        className="lanc-sem-categoria-filtro"
        aria-pressed={filtro.semCategoria}
        aria-label={`Sem categoria: ${dados.semCategoria} ${dados.semCategoria === 1 ? "lançamento" : "lançamentos"}`}
        onClick={() => aoMudar({ semCategoria: !filtro.semCategoria, categoriaId: null })}
      >
        <span className="lanc-ponto-aviso" aria-hidden="true" />
        Sem categoria
        <span className="lanc-contagem">{dados.semCategoria}</span>
      </button>
    </div>
  );
}

function FiltroLista({
  rotulo,
  valor,
  opcoes,
  aoMudar,
}: {
  rotulo: string;
  valor: string;
  opcoes: readonly { valor: string; rotulo: string }[];
  aoMudar: (valor: string) => void;
}) {
  const id = useId();
  return (
    <span className="lanc-filtro">
      <label htmlFor={id} className="so-leitor">
        {rotulo}
      </label>
      <select id={id} value={valor} onChange={(e) => aoMudar(e.target.value)}>
        {opcoes.map((o) => (
          <option key={o.valor} value={o.valor}>
            {o.rotulo}
          </option>
        ))}
      </select>
      <Icone nome="abrirLista" tamanho={12} />
    </span>
  );
}

interface PropsLista {
  dados: DadosLancamentos;
  filtro: Filtro;
  hoje: string;
  fuso: string | null;
  agora: Date;
  comDetalhe: boolean;
  aberto: string | null;
  limite: number;
  aoAbrir: (id: string) => void;
  aoNovo: () => void;
  aoLimpar: () => void;
  aoMais: () => void;
  aoContas: () => void;
}

/** A lista do mês por dia; ↑ e ↓ andam entre as linhas, Enter abre o detalhe. */
function Lista({
  dados,
  filtro,
  hoje,
  fuso,
  agora,
  comDetalhe,
  aberto,
  limite,
  aoAbrir,
  aoNovo,
  aoLimpar,
  aoMais,
  aoContas,
}: PropsLista) {
  const raiz = useRef<HTMLDivElement>(null);
  const grupos = gruposPorDia(dados.pagina.itens, hoje);

  if (grupos.length === 0) {
    if (dados.contas.length === 0) {
      return (
        <EstadoVazio
          agentes={["tula"]}
          titulo="Nenhuma conta ainda"
          texto="Os lançamentos ficam numa conta ou num cartão. Cadastre a primeira em Contas e cartões, ou importe o extrato do banco."
          acoes={<Botao onClick={aoContas}>Abrir Contas e cartões</Botao>}
        />
      );
    }
    if (temFiltro(filtro)) {
      return (
        <EstadoVazio
          agentes={["tula"]}
          titulo="Nada com esse filtro"
          texto={`Nenhum lançamento de ${nomeDoMes(filtro.mes)} combina com a conta, a categoria ou o texto escolhidos.`}
          acoes={<Botao onClick={aoLimpar}>Limpar os filtros</Botao>}
        />
      );
    }
    return (
      <EstadoVazio
        agentes={["tula"]}
        titulo={`Nenhum lançamento em ${nomeDoMes(filtro.mes)}`}
        texto="Lance um gasto ou uma receita aqui, escreva na captura (“gastei 45 no mercado”) ou importe o extrato do banco."
        acoes={
          <Botao variante="primario" onClick={aoNovo}>
            Novo lançamento
          </Botao>
        }
      />
    );
  }

  const aoTeclar = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const botoes = [...(raiz.current?.querySelectorAll<HTMLButtonElement>(".lanc-abrir") ?? [])];
    const atual = botoes.indexOf(document.activeElement as HTMLButtonElement);
    if (atual < 0) return;
    e.preventDefault();
    botoes[Math.min(botoes.length - 1, Math.max(0, atual + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  const contaDe = (id: string) => dados.contas.find((c) => c.id === id);
  return (
    <div className="lanc-lista" ref={raiz} data-com-detalhe={comDetalhe || undefined} onKeyDown={aoTeclar}>
      {!comDetalhe && (
        <div className="lanc-colunas" aria-hidden="true">
          <span>Descrição e origem</span>
          <span>Categoria</span>
          <span>Conta</span>
          <span className="lanc-colunas-valor">Valor</span>
        </div>
      )}
      {grupos.map((g) => (
        <GrupoDia key={g.dia} grupo={g}>
          {g.linhas.map((linha) => (
            <LinhaDaTabela
              key={linha.lancamento.id}
              linha={linha}
              categorias={dados.categorias}
              contaDe={contaDe}
              fuso={fuso}
              agora={agora}
              comDetalhe={comDetalhe}
              aberta={aberto === linha.lancamento.id || aberto === linha.outroLado?.id}
              aoAbrir={() => aoAbrir(linha.lancamento.id)}
            />
          ))}
        </GrupoDia>
      ))}
      {dados.pagina.proximo !== null && (
        <div className="lanc-rodape">
          {limite < LIMITE_LISTA ? (
            <Botao tamanho="pequeno" onClick={aoMais}>
              Carregar mais
            </Botao>
          ) : (
            <span className="lanc-rot">
              Mostrando os {LIMITE_LISTA} mais recentes do mês. Use a busca para achar os outros.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function GrupoDia({ grupo, children }: { grupo: GrupoDoDia; children: ReactNode }) {
  const idTitulo = useId();
  return (
    <section className="lanc-grupo" aria-labelledby={idTitulo}>
      <div className="lanc-grupo-cabeca">
        <h2 id={idTitulo} className="lanc-grupo-nome">
          {grupo.nome}
        </h2>
        {grupo.totalCentavos !== null && (
          <Valor className="lanc-grupo-total" centavos={grupo.totalCentavos} sinal />
        )}
      </div>
      <ul className="lanc-linhas">{children}</ul>
    </section>
  );
}

interface PropsLinha {
  linha: LinhaDaLista;
  categorias: readonly Categoria[];
  contaDe: (id: string) => Conta | undefined;
  fuso: string | null;
  agora: Date;
  comDetalhe: boolean;
  aberta: boolean;
  aoAbrir: () => void;
}

/** Uma linha: descrição, parcela e origem; categoria; conta; valor. A linha inteira abre o detalhe. */
function LinhaDaTabela({ linha, categorias, contaDe, fuso, agora, comDetalhe, aberta, aoAbrir }: PropsLinha) {
  const { lancamento: l, outroLado } = linha;
  const transferencia = l.transferenciaId !== null;
  const conta = contaDe(l.contaId)?.nome ?? "";
  const outra = outroLado ? (contaDe(outroLado.contaId)?.nome ?? "") : null;
  const descricao = transferencia && outra !== null ? `${conta} → ${outra}` : l.descricao;
  const nomeConta = transferencia && outra !== null ? `${conta} e ${outra}` : conta;
  const categoria = nomeDaCategoria(categorias, l.categoriaId);
  const origem = origemDaLinha(l, fuso, agora);
  return (
    <li className="lanc" data-aberta={aberta || undefined}>
      <button type="button" className="lanc-abrir" aria-expanded={aberta} onClick={aoAbrir}>
        <span className="lanc-texto">
          <span className="lanc-principal">
            {transferencia && <Icone nome="transferencia" tamanho={14} rotulo="Transferência" />}
            <TextoSensivel className="lanc-descricao">{descricao}</TextoSensivel>
            <Parcela lancamento={l} />
          </span>
          <span className="lanc-origem">
            {origem.agente && (
              <span className="lanc-agente" aria-hidden="true">
                <Personagem agente={origem.agente} modo="cabeca" tamanho="mini" />
              </span>
            )}
            <span className="lanc-origem-texto">{origem.texto}</span>
            {l.conciliado && (
              <span className="lanc-conciliado">
                <Icone nome="visto" tamanho={12} />
                conciliado
              </span>
            )}
          </span>
        </span>
        <span className="lanc-categoria">
          {categoria !== null ? (
            <span className="lanc-categoria-nome">{categoria}</span>
          ) : (
            <span className="lanc-sem-categoria">sem categoria</span>
          )}
        </span>
        {!comDetalhe && <TextoSensivel className="lanc-conta">{nomeConta}</TextoSensivel>}
        <Valor
          className="lanc-valor"
          centavos={l.valorCentavos}
          moeda={l.moeda}
          sinal
          transferencia={transferencia}
        />
      </button>
    </li>
  );
}

function Parcela({ lancamento: l }: { lancamento: Pick<Lancamento, "parcelaNumero" | "parcelaTotal"> }) {
  if (l.parcelaNumero === null || l.parcelaTotal === null) return null;
  return (
    <span className="lanc-parcela">
      <span aria-hidden="true">{`${l.parcelaNumero}/${l.parcelaTotal}`}</span>
      <span className="so-leitor">{`parcela ${l.parcelaNumero} de ${l.parcelaTotal}`}</span>
    </span>
  );
}
