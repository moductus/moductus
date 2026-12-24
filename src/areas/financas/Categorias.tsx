import type {
  Categoria,
  MudancaCategoria,
  MudancaRegraCategoria,
  PropostaPendente,
  RegraCategoria,
  TipoCategoria,
  TipoPadrao,
} from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { Personagem } from "../../componentes/personagem/Personagem.tsx";
import { Seletor } from "../../componentes/Seletor.tsx";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { chaveDoAviso, LinhaDesfazer, useAvisoDesfazer } from "../../janelas/painel/Dia.tsx";
import { useServico } from "../../nativo/eventos.ts";
import { servico, useCanal } from "../../servico/conexao.ts";
import type { Destino } from "../areas.ts";
import { hojeNoFuso } from "../dia.ts";
import { LeituraPendente } from "../FaixaNuno.tsx";
import { EstadoVazio, Pagina } from "../Pagina.tsx";
import { Entrada, ListaSuspensa, PainelDetalhe, useGravacao } from "../tarefas/PecasDetalhe.tsx";
import { mensagemDaRecusa } from "../tarefas/tarefas.ts";
import { haQuanto, useAgora } from "../tempo.ts";
import {
  CORES_CATEGORIA,
  corDaCategoria,
  ehTransferenciaSemeada,
  gruposDeCategorias,
  lancamentosPorRegras,
  maesPossiveis,
  NOMES_TIPO,
  NOMES_TIPO_PADRAO,
  nomeDoDestino,
  origemDaRegra,
  quandoFoi,
  quemCriou,
  regrasDaCategoria,
  textoDasVezes,
  useCategorias,
  useExemplos,
  type DadosCategorias,
} from "./categorias.ts";
import {
  DESFAZER_APAGAR_MS,
  mesDoDia,
  nomeDaCategoria,
  nomeDoMes,
  opcoesDeCategoria,
  plural,
  useFuso,
  type Opcao,
} from "./lancamentos.ts";
import { listaDeNomes } from "./orcamento.ts";
import "./Lancamentos.css";
import "./Categorias.css";
import "../../janelas/painel/Dia.css";

/** O "Desfazer" da regra apagada, que recebe o foco quando a linha dela some. */
const DESFAZER = ".cat-coluna .dia-desfazer .dia-link";

type Aberto =
  | { tipo: "categoria"; id: string }
  | { tipo: "novaCategoria" }
  | { tipo: "regra"; id: string }
  | { tipo: "novaRegra" };

const OPCOES_PADRAO: readonly Opcao[] = (["contem", "comeca_com", "regex"] as const).map((t) => ({
  valor: t,
  rotulo: NOMES_TIPO_PADRAO[t],
}));

/** As categorias para onde uma regra manda: as de gasto e as de receita (nunca a de transferência). */
const opcoesDaRegra = (categorias: readonly Categoria[], atual: string | null = null): Opcao[] => [
  ...opcoesDeCategoria(categorias, "gasto", atual),
  ...opcoesDeCategoria(categorias, "receita", atual),
];

/**
 * Finanças · Categorias e regras (CategoriasRegras.dc.html): as categorias por tipo com a cor e quantos
 * lançamentos têm no mês, as arquivadas à parte; as regras aprendidas com o que comparam, quem criou e
 * quantas vezes valeram. Categoria e regra abrem ao lado para editar; apagar a regra tem "Desfazer".
 */
export function Categorias({ ir }: { ir: (destino: Destino) => void }) {
  const canal = useCanal(useServico({ silencioso: true }));
  const agora = useAgora();
  const fuso = useFuso(canal);
  const mes = mesDoDia(hojeNoFuso(agora, fuso));
  const leitura = useCategorias(canal, mes);
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [comArquivadas, setComArquivadas] = useState(false);
  const apagar = useApagarRegra(leitura.estado === "pronta" ? leitura.dados.regras : null);
  const quemAbriu = useRef<HTMLElement | null>(null);
  // A criada só abre quando chega na lista; até lá o "Nova" continua aberto, esperando.
  const [esperando, setEsperando] = useState<{ tipo: "categoria" | "regra"; id: string } | null>(null);

  const abrir = (a: Aberto) => {
    if (aberto === null && document.activeElement instanceof HTMLElement) {
      quemAbriu.current = document.activeElement;
    }
    setAberto(a);
  };
  const fechar = (foco?: string) => {
    setAberto(null);
    const alvo = quemAbriu.current;
    quemAbriu.current = null;
    setTimeout(() => {
      const outro = foco ? document.querySelector<HTMLElement>(foco) : null;
      if (outro) outro.focus();
      else if (alvo?.isConnected) alvo.focus();
    }, 0);
  };

  const dados = leitura.estado === "pronta" ? leitura.dados : null;
  const regras = dados ? dados.regras.filter((r) => !apagar.saindo.has(r.id)) : [];
  // A regra restaurada volta com a releitura: o foco vai ao "Editar" dela assim que aparece.
  const { focar, focou } = apagar;
  useEffect(() => {
    if (focar === null) return;
    const alvo = document.querySelector<HTMLElement>(`[data-regra="${CSS.escape(focar)}"] .cat-regra-editar`);
    if (!alvo) return;
    alvo.focus();
    focou();
  });
  const categoriaAberta =
    dados && aberto?.tipo === "categoria" ? dados.categorias.find((c) => c.id === aberto.id) : undefined;
  const regraAberta = dados && aberto?.tipo === "regra" ? regras.find((r) => r.id === aberto.id) : undefined;
  // A aberta sumiu (apagada pela lista, por outra janela): o detalhe fecha em vez de ficar sem nada.
  const sumiu =
    dados !== null &&
    ((aberto?.tipo === "categoria" && !categoriaAberta) || (aberto?.tipo === "regra" && !regraAberta));
  if (sumiu) setAberto(null);
  const chegou =
    dados !== null &&
    esperando !== null &&
    (esperando.tipo === "categoria"
      ? dados.categorias.some((c) => c.id === esperando.id)
      : dados.regras.some((r) => r.id === esperando.id));
  if (chegou) {
    setEsperando(null);
    setAberto(esperando);
  }

  const comDetalhe = aberto !== null && !sumiu;
  const acoes = !comDetalhe && (
    <div className="lanc-acoes">
      <Botao onClick={() => abrir({ tipo: "novaRegra" })}>Nova regra</Botao>
      <Botao variante="primario" onClick={() => abrir({ tipo: "novaCategoria" })}>
        Nova categoria
      </Botao>
    </div>
  );

  const abertaId = aberto?.tipo === "categoria" || aberto?.tipo === "regra" ? aberto.id : null;
  const corpo = dados ? (
    <div className="cat-colunas" data-com-detalhe={comDetalhe || undefined}>
      <ColunaCategorias
        dados={dados}
        mes={mes}
        comArquivadas={comArquivadas}
        aberta={aberto?.tipo === "categoria" ? abertaId : null}
        aoAbrir={(id) => abrir({ tipo: "categoria", id })}
        aoArquivadas={() => setComArquivadas((v) => !v)}
      />
      <ColunaRegras
        dados={dados}
        regras={regras}
        fuso={fuso}
        agora={agora}
        aberta={aberto?.tipo === "regra" ? abertaId : null}
        aviso={
          <>
            {apagar.aviso && (
              <LinhaDesfazer
                key={chaveDoAviso(apagar.aviso)}
                aviso={apagar.aviso}
                aoAcabar={apagar.fecharAviso}
              />
            )}
            {apagar.falha && (
              <p className="tarefas-erro" role="alert">
                A regra {apagar.falha.padrao} não saiu: {apagar.falha.mensagem}
              </p>
            )}
          </>
        }
        aoAbrir={(id) => abrir({ tipo: "regra", id })}
        aoApagar={apagar.apagar}
      />
    </div>
  ) : (
    <LeituraPendente
      agente="tula"
      oQue="as categorias e regras"
      tentarDeNovo={leitura.estado === "falhou" ? leitura.tentarDeNovo : undefined}
    />
  );

  return (
    <>
      <div className="lanc-conteudo" data-com-detalhe={comDetalhe || undefined}>
        <Pagina
          titulo="Categorias e regras"
          rotulo={comDetalhe ? "Finanças" : "Finanças · como a Tula separa o dinheiro"}
          acao={acoes}
        >
          {corpo}
        </Pagina>
      </div>
      {dados && categoriaAberta && (
        <EditarCategoria
          key={categoriaAberta.id}
          categoria={categoriaAberta}
          dados={dados}
          regras={regras}
          mes={mes}
          agora={agora}
          aoOrcamento={() => ir({ area: "financas", secao: "orcamento" })}
          aoVerRegras={(id) => fechar(`[data-regra="${CSS.escape(id)}"] .cat-regra-editar`)}
          aoFechar={() => fechar()}
        />
      )}
      {dados && aberto?.tipo === "novaCategoria" && (
        <NovaCategoria
          categorias={dados.categorias}
          esperando={esperando !== null}
          aoCriar={(c) => setEsperando({ tipo: "categoria", id: c.id })}
          aoFechar={() => fechar()}
        />
      )}
      {dados && regraAberta && (
        <EditarRegra
          key={regraAberta.id}
          canal={canal}
          regra={regraAberta}
          categorias={dados.categorias}
          fuso={fuso}
          agora={agora}
          aoApagar={() => {
            apagar.apagar(regraAberta);
            fechar();
          }}
          aoFechar={() => fechar()}
        />
      )}
      {dados && aberto?.tipo === "novaRegra" && (
        <NovaRegra
          categorias={dados.categorias}
          esperando={esperando !== null}
          aoCriar={(r) => setEsperando({ tipo: "regra", id: r.id })}
          aoFechar={() => fechar()}
        />
      )}
    </>
  );
}

/**
 * As que saem da tela contra a leitura nova: a que a leitura não traz já saiu; a que já tinha saído
 * e volta foi restaurada por outro caminho e não se esconde mais. A que ainda não saiu fica.
 */
function conferirSaindo(
  saindo: ReadonlyMap<string, boolean>,
  lidas: readonly RegraCategoria[],
): ReadonlyMap<string, boolean> {
  const ids = new Set(lidas.map((r) => r.id));
  const novo = new Map<string, boolean>();
  for (const [id, saiu] of saindo) {
    if (!ids.has(id)) novo.set(id, true);
    else if (!saiu) novo.set(id, false);
  }
  return novo;
}

/**
 * Apagar a regra com "Desfazer", como as outras lixeiras: ela vai à Lixeira na hora e some da lista
 * sem esperar a releitura; o "Desfazer" (com o foco) a restaura pelo canal, com quem criou e as
 * vezes, e o foco volta ao "Editar" dela quando ela reaparece. Se o serviço recusar, a regra volta à
 * lista (no serviço ela nunca saiu) e a recusa aparece.
 */
function useApagarRegra(lidas: readonly RegraCategoria[] | null) {
  const [aviso, setAviso] = useAvisoDesfazer();
  // As que saem da tela, e se a releitura já veio sem elas: a que já saiu e volta numa releitura
  // (restaurada por outro caminho) aparece de novo; acabado o aviso, as que já saíram se esquecem.
  const [saindo, setSaindo] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [falha, setFalha] = useState<{ padrao: string; mensagem: string } | null>(null);
  const [focar, setFocar] = useState<string | null>(null);
  const mudar = (id: string, sai: boolean) =>
    setSaindo((atual) => {
      const novo = new Map(atual);
      if (sai) novo.set(id, false);
      else novo.delete(id);
      return novo;
    });
  // Ajustado no render, quando chega outra leitura ou o aviso muda (como o `sumiu` da área).
  const [vistas, setVistas] = useState(lidas);
  if (lidas !== vistas) {
    setVistas(lidas);
    if (lidas) setSaindo((atual) => conferirSaindo(atual, lidas));
  }
  const [avisoVisto, setAvisoVisto] = useState(aviso);
  if (aviso !== avisoVisto) {
    setAvisoVisto(aviso);
    if (!aviso) setSaindo((atual) => new Map([...atual].filter(([, saiu]) => !saiu)));
  }
  return {
    aviso,
    falha,
    saindo,
    focar,
    focou: () => setFocar(null),
    fecharAviso: () => setAviso(null),
    apagar: (regra: RegraCategoria) => {
      setFalha(null);
      mudar(regra.id, true);
      servico
        .pedir("financas.apagarRegra", { id: regra.id })
        .then(() => {
          setAviso({
            texto: `A regra ${regra.padrao} saiu. Os lançamentos continuam onde estão.`,
            desfazer: () =>
              servico.pedir("financas.restaurarRegra", { id: regra.id }).then(() => {
                mudar(regra.id, false);
                setFocar(regra.id);
              }),
            ate: Date.now() + DESFAZER_APAGAR_MS,
          });
          // A linha sumiu: o foco vai ao "Desfazer", que aparece no lugar.
          setTimeout(() => document.querySelector<HTMLElement>(DESFAZER)?.focus(), 0);
        })
        .catch((e: unknown) => {
          mudar(regra.id, false);
          setFalha({ padrao: regra.padrao, mensagem: mensagemDaRecusa(e) });
        });
    },
  };
}

// ---------- Categorias ----------

function ColunaCategorias({
  dados,
  mes,
  comArquivadas,
  aberta,
  aoAbrir,
  aoArquivadas,
}: {
  dados: DadosCategorias;
  mes: string;
  comArquivadas: boolean;
  aberta: string | null;
  aoAbrir: (id: string) => void;
  aoArquivadas: () => void;
}) {
  const idTitulo = useId();
  const grupos = gruposDeCategorias(dados.categorias, comArquivadas);
  const arquivadas = dados.categorias.filter((c) => c.arquivada);
  return (
    <section className="cat-coluna" aria-labelledby={idTitulo}>
      <div className="cat-coluna-cabeca">
        <h2 id={idTitulo} className="cat-coluna-titulo">
          Categorias
        </h2>
        {dados.contagens && <span className="lanc-rot">lançamentos em {nomeDoMes(mes)}</span>}
      </div>
      {grupos.length === 0 && (
        <EstadoVazio
          nivel={3}
          agentes={["tula"]}
          titulo="Nenhuma categoria ainda"
          texto="Crie a primeira em Nova categoria: a Tula usa as categorias para separar o dinheiro."
        />
      )}
      {grupos.map((g) => (
        <div key={g.tipo} className="cat-grupo">
          <div className="cat-grupo-cabeca">
            <h3 className="cat-grupo-nome">{g.nome}</h3>
            <span className="lanc-rot">{g.nota}</span>
          </div>
          <ul className="cat-lista">
            {g.itens.map(({ categoria: c, filha }) => {
              const cor = corDaCategoria(c.cor);
              const n = dados.contagens?.get(c.id) ?? 0;
              return (
                <li key={c.id} data-aberta={aberta === c.id || undefined}>
                  <button
                    type="button"
                    className="cat-linha"
                    data-filha={filha || undefined}
                    data-mae={
                      (!filha && dados.categorias.some((f) => f.categoriaPaiId === c.id)) || undefined
                    }
                    aria-expanded={aberta === c.id}
                    onClick={() => aoAbrir(c.id)}
                  >
                    <span
                      className="cat-cor"
                      data-sem-cor={cor ? undefined : true}
                      style={cor ? { background: cor } : undefined}
                      aria-hidden="true"
                    />
                    <span className="cat-linha-nome">{c.nome}</span>
                    {c.arquivada && <span className="cat-arquivada">arquivada</span>}
                    {dados.contagens && (
                      <span className="cat-contagem" aria-label={plural(n, "lançamento", "lançamentos")}>
                        {n}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {arquivadas.length > 0 && (
        <div className="cat-arquivadas">
          <span className="lanc-rot">
            {arquivadas.length === 1 ? "1 arquivada" : `${arquivadas.length} arquivadas`}:{" "}
            {listaDeNomes(arquivadas.map((c) => c.nome))}
          </span>
          <button type="button" className="dia-link" aria-pressed={comArquivadas} onClick={aoArquivadas}>
            {comArquivadas ? "Esconder arquivadas" : "Ver arquivadas"}
          </button>
        </div>
      )}
    </section>
  );
}

/** As oito cores no padrão radiogroup: setas andam e escolhem; o nome da cor é o nome acessível. */
function EscolherCor({ cor, aoMudar }: { cor: string | null; aoMudar: (chave: string) => void }) {
  const idRotulo = useId();
  const botoes = useRef<(HTMLButtonElement | null)[]>([]);
  const atual = CORES_CATEGORIA.findIndex((c) => c.chave === cor);
  const aoTeclar = (e: KeyboardEvent, i: number) => {
    const n = CORES_CATEGORIA.length;
    const passo =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (passo === 0) return;
    e.preventDefault();
    const alvo = (i + passo + n) % n;
    botoes.current[alvo]?.focus();
    const escolhida = CORES_CATEGORIA[alvo];
    if (escolhida) aoMudar(escolhida.chave);
  };
  return (
    <div className="tarefas-detalhe-campo">
      <span id={idRotulo} className="tarefas-detalhe-rot">
        Cor
      </span>
      <div className="cat-cores" role="radiogroup" aria-labelledby={idRotulo}>
        {CORES_CATEGORIA.map((c, i) => (
          <button
            key={c.chave}
            ref={(el) => {
              botoes.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={c.chave === cor}
            aria-label={c.nome}
            tabIndex={i === (atual >= 0 ? atual : 0) ? 0 : -1}
            className="cat-amostra"
            style={{ background: corDaCategoria(c.chave) }}
            onClick={() => c.chave !== cor && aoMudar(c.chave)}
            onKeyDown={(e) => aoTeclar(e, i)}
          />
        ))}
      </div>
    </div>
  );
}

const TIPOS: readonly { valor: TipoCategoria; rotulo: string }[] = (
  ["gasto", "receita", "transferencia"] as const
).map((t) => ({ valor: t, rotulo: NOMES_TIPO[t] }));

/** "18 lançamentos em novembro · limite de R$ 600 por mês", embaixo do nome. */
function ResumoDaCategoria({
  categoria: c,
  dados,
  mes,
}: {
  categoria: Categoria;
  dados: DadosCategorias;
  mes: string;
}) {
  const partes: ReactNode[] = [];
  const nome = nomeDaCategoria(dados.categorias, c.id);
  if (nome && c.categoriaPaiId) partes.push(nome);
  const n = dados.contagens?.get(c.id);
  if (n !== undefined) partes.push(`${plural(n, "lançamento", "lançamentos")} em ${nomeDoMes(mes)}`);
  else if (dados.contagens) partes.push(`nenhum lançamento em ${nomeDoMes(mes)}`);
  const linha = dados.orcamento.linhas.find((l) => l.categoriaId === c.id);
  if (linha) {
    partes.push(
      <>
        limite de <Valor centavos={linha.limiteCentavos} semCentavos={linha.limiteCentavos % 100 === 0} />{" "}
        {linha.doMes ? `em ${nomeDoMes(mes)}` : "por mês"}
      </>,
    );
  }
  if (partes.length === 0) return null;
  return (
    <p className="lanc-rot">
      {partes.map((p, i) => (
        <span key={i}>
          {i > 0 && " · "}
          {p}
        </span>
      ))}
    </p>
  );
}

function EditarCategoria({
  categoria: c,
  dados,
  regras: regrasVivas,
  mes,
  agora,
  aoOrcamento,
  aoVerRegras,
  aoFechar,
}: {
  categoria: Categoria;
  dados: DadosCategorias;
  /** As regras sem a que está para sair (a do "Desfazer"). */
  regras: readonly RegraCategoria[];
  mes: string;
  agora: Date;
  aoOrcamento: () => void;
  aoVerRegras: (primeira: string) => void;
  aoFechar: () => void;
}) {
  const gravacao = useGravacao();
  const definir = (mudanca: Omit<MudancaCategoria, "id">) =>
    gravacao.gravar(() => servico.pedir("financas.definirCategoria", { id: c.id, ...mudanca }));
  const temFilhas = dados.categorias.some((f) => f.categoriaPaiId === c.id);
  const semeada = ehTransferenciaSemeada(c);
  const regras = regrasDaCategoria(regrasVivas, dados.categorias, c.id);
  const linha = dados.orcamento.linhas.find((l) => l.categoriaId === c.id);
  const maes: Opcao[] = maesPossiveis(dados.categorias, c.tipo, c.id).map((m) => ({
    valor: m.id,
    rotulo: m.nome,
  }));
  // A mãe atual aparece mesmo arquivada, para a lista não mentir "nenhuma".
  const maeAtual = c.categoriaPaiId ? dados.categorias.find((m) => m.id === c.categoriaPaiId) : undefined;
  if (maeAtual && !maes.some((m) => m.valor === maeAtual.id))
    maes.unshift({ valor: maeAtual.id, rotulo: maeAtual.nome });
  const n = dados.contagens?.get(c.id);
  const idOrcamento = useId();

  return (
    <PainelDetalhe
      rotulo="Editar a categoria"
      alto={`Categoria · ${NOMES_TIPO[c.tipo].toLowerCase()}`}
      aoFechar={aoFechar}
    >
      <div className="cat-detalhe-cabeca">
        <Entrada
          rotulo="Nome da categoria"
          rotuloOculto
          className="cat-detalhe-nome"
          valor={c.nome}
          maxLength={80}
          obrigatoria
          autoFocus
          aoGravar={(nome) => definir({ nome: nome.trim() })}
        />
        <ResumoDaCategoria categoria={c} dados={dados} mes={mes} />
      </div>
      <div className="tarefas-detalhe-grade lanc-detalhe-grade">
        <ListaSuspensa
          rotulo="Dentro de"
          valor={c.categoriaPaiId ?? ""}
          opcoes={[{ valor: "", rotulo: "Nenhuma: é principal" }, ...maes]}
          desativada={temFilhas || semeada}
          aoMudar={(v) => definir({ categoriaPaiId: v === "" ? null : v })}
        />
        {c.tipo === "gasto" && (
          <div className="tarefas-detalhe-campo">
            <span id={idOrcamento} className="tarefas-detalhe-rot">
              Orçamento
            </span>
            <Botao className="cat-orcamento" aria-describedby={idOrcamento} onClick={aoOrcamento}>
              {linha ? (
                <>
                  <Valor centavos={linha.limiteCentavos} semCentavos={linha.limiteCentavos % 100 === 0} />{" "}
                  {linha.doMes ? `em ${nomeDoMes(mes)}` : "por mês"}
                </>
              ) : (
                "Sem limite"
              )}
            </Botao>
          </div>
        )}
      </div>
      <p className="lanc-rot">
        Um nível só: Casa › Mercado. Uma categoria que tem filhas não entra em outra.
      </p>
      <div className="tarefas-detalhe-campo">
        <span className="tarefas-detalhe-rot">Tipo</span>
        <Seletor
          rotulo="Tipo"
          opcoes={TIPOS.map((t) => ({ ...t, desativada: t.valor !== c.tipo }))}
          valor={c.tipo}
          aoMudar={() => undefined}
        />
        <span className="lanc-rot">Transferência fica fora de gasto e de receita.</span>
      </div>
      <EscolherCor cor={c.cor} aoMudar={(cor) => definir({ cor })} />
      {regras.length > 0 && (
        <div className="cat-regras-daqui">
          <span className="cat-regras-daqui-texto">
            <span>
              {regras.length === 1 ? "1 regra manda para cá" : `${regras.length} regras mandam para cá`}
            </span>
            <span className="lanc-rot">{listaDeNomes(regras.map((r) => r.padrao))}</span>
          </span>
          <Botao tamanho="pequeno" onClick={() => regras[0] && aoVerRegras(regras[0].id)}>
            Ver regras
          </Botao>
        </div>
      )}
      {gravacao.erro && (
        <p className="tarefas-erro" role="alert">
          {gravacao.erro}
        </p>
      )}
      <div className="tarefas-detalhe-espaco" />
      <div className="lanc-rodape-detalhe">
        <div className="lanc-rodape-detalhe-linha">
          {!semeada && (
            <Botao
              variante="fantasma"
              tamanho="pequeno"
              className="cat-arquivar"
              onClick={() => definir({ arquivada: !c.arquivada })}
            >
              {c.arquivada ? "Desarquivar categoria" : "Arquivar categoria"}
            </Botao>
          )}
          <span className="tarefas-detalhe-salvo" role="status">
            {gravacao.gravando ? "salvando…" : `salvo ${haQuanto(c.atualizadoEm, agora)}`}
          </span>
        </div>
        {!semeada && (
          <p className="lanc-rot lanc-rodape-detalhe-nota">
            {c.arquivada
              ? "Volta às listas de escolha, ao orçamento e às sugestões da Tula."
              : `Sai das listas de escolha, do orçamento e das sugestões da Tula. ${
                  n === 1
                    ? "O lançamento fica com ela no histórico."
                    : n
                      ? `Os ${n} lançamentos ficam com ela no histórico.`
                      : "O histórico fica com ela."
                }`}
          </p>
        )}
      </div>
    </PainelDetalhe>
  );
}

/** Campo de formulário que guarda o que se digita; o Enter manda o formulário. */
function CampoDoForm({
  rotulo,
  valor,
  aoMudar,
  maxLength,
  className,
}: {
  rotulo: string;
  valor: string;
  aoMudar: (valor: string) => void;
  maxLength: number;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={["tarefas-detalhe-campo", className].filter(Boolean).join(" ")}>
      <label htmlFor={id} className="tarefas-detalhe-rot">
        {rotulo}
      </label>
      <input
        id={id}
        className="tarefas-detalhe-entrada"
        value={valor}
        maxLength={maxLength}
        autoComplete="off"
        onChange={(e) => aoMudar(e.target.value)}
      />
    </div>
  );
}

/** O foco vai ao primeiro campo do painel quando ele abre. */
function useFocoNoPrimeiro() {
  const dentro = useRef<HTMLFormElement>(null);
  useEffect(() => {
    dentro.current?.querySelector<HTMLElement>("input, select")?.focus();
  }, []);
  return dentro;
}

function NovaCategoria({
  categorias,
  esperando,
  aoCriar,
  aoFechar,
}: {
  categorias: readonly Categoria[];
  /** A criada ainda não chegou na lista: o "Criar" espera. */
  esperando: boolean;
  aoCriar: (c: Categoria) => void;
  aoFechar: () => void;
}) {
  const gravacao = useGravacao();
  const [nome, setNome] = useState("");
  const [tipo, setTipo] = useState<TipoCategoria>("gasto");
  const [mae, setMae] = useState("");
  const [cor, setCor] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const form = useFocoNoPrimeiro();
  const criar = (e: FormEvent) => {
    e.preventDefault();
    if (nome.trim() === "") return setAviso("Escreva o nome da categoria.");
    setAviso(null);
    gravacao.gravar(
      () =>
        servico.pedir("financas.criarCategoria", {
          nome: nome.trim(),
          tipo,
          categoriaPaiId: mae || null,
          cor,
        }),
      aoCriar,
    );
  };
  return (
    <PainelDetalhe rotulo="Nova categoria" alto="Categoria · nova" aoFechar={aoFechar}>
      <form ref={form} className="cat-form" onSubmit={criar} noValidate>
        <CampoDoForm rotulo="Nome da categoria" valor={nome} aoMudar={setNome} maxLength={80} />
        <div className="tarefas-detalhe-campo">
          <span className="tarefas-detalhe-rot">Tipo</span>
          <Seletor
            rotulo="Tipo"
            opcoes={TIPOS}
            valor={tipo}
            aoMudar={(t) => {
              setTipo(t);
              setMae("");
            }}
          />
          <span className="lanc-rot">Transferência fica fora de gasto e de receita.</span>
        </div>
        <ListaSuspensa
          rotulo="Dentro de"
          valor={mae}
          opcoes={[
            { valor: "", rotulo: "Nenhuma: é principal" },
            ...maesPossiveis(categorias, tipo, null).map((m) => ({ valor: m.id, rotulo: m.nome })),
          ]}
          aoMudar={setMae}
        />
        <p className="lanc-rot">Um nível só: Casa › Mercado.</p>
        <EscolherCor cor={cor} aoMudar={setCor} />
        {(aviso ?? gravacao.erro) && (
          <p className="lanc-erro" role="alert">
            {aviso ?? gravacao.erro}
          </p>
        )}
        <div className="tarefas-detalhe-espaco" />
        <div className="lanc-novo-rodape">
          <Botao onClick={aoFechar}>Cancelar</Botao>
          <Botao type="submit" variante="primario" disabled={gravacao.gravando || esperando}>
            Criar categoria
          </Botao>
        </div>
      </form>
    </PainelDetalhe>
  );
}

// ---------- Regras ----------

function ColunaRegras({
  dados,
  regras,
  fuso,
  agora,
  aberta,
  aviso,
  aoAbrir,
  aoApagar,
}: {
  dados: DadosCategorias;
  regras: readonly RegraCategoria[];
  fuso: string | null;
  agora: Date;
  aberta: string | null;
  aviso: ReactNode;
  aoAbrir: (id: string) => void;
  aoApagar: (regra: RegraCategoria) => void;
}) {
  const idTitulo = useId();
  const total = lancamentosPorRegras(regras);
  return (
    <section className="cat-coluna" aria-labelledby={idTitulo}>
      <div className="cat-coluna-cabeca">
        <h2 id={idTitulo} className="cat-coluna-titulo">
          Regras aprendidas
        </h2>
        {regras.length > 0 && (
          <span className="lanc-rot">
            {plural(regras.length, "regra", "regras")} ·{" "}
            {plural(total, "lançamento categorizado", "lançamentos categorizados")} por{" "}
            {regras.length === 1 ? "ela" : "elas"}
          </span>
        )}
      </div>
      {aviso}
      <PropostasDeRegra propostas={dados.propostas} categorias={dados.categorias} />
      {regras.length === 0 ? (
        <EstadoVazio
          nivel={3}
          agentes={["tula"]}
          titulo="Nenhuma regra ainda"
          texto="Quando você troca a categoria de um lançamento importado, a Tula propõe a regra. Dá para criar uma em Nova regra."
        />
      ) : (
        <ul className="cat-regras">
          {regras.map((r) => {
            const { agente } = quemCriou(r);
            return (
              <li
                key={r.id}
                className="cat-regra"
                data-regra={r.id}
                data-aberta={aberta === r.id || undefined}
              >
                <span className="cat-regra-texto">
                  <span className="cat-regra-principal">
                    <span className="cat-regra-tipo">{NOMES_TIPO_PADRAO[r.tipoPadrao]}</span>
                    <code className="lanc-codigo">{r.padrao}</code>
                    <span aria-hidden="true">→</span>
                    <span className="so-leitor">vai para</span>
                    <span className="cat-regra-destino">
                      {nomeDoDestino(dados.categorias, r.categoriaId)}
                    </span>
                  </span>
                  <span className="cat-regra-origem">
                    {agente && (
                      <span className="lanc-agente" aria-hidden="true">
                        <Personagem agente={agente} modo="cabeca" tamanho="mini" />
                      </span>
                    )}
                    {origemDaRegra(r, fuso, agora)}
                  </span>
                </span>
                <span className="cat-regra-vezes" data-nunca={r.vezesAplicada === 0 || undefined}>
                  {textoDasVezes(r.vezesAplicada)}
                </span>
                <span className="cat-regra-botoes">
                  <Botao
                    variante="fantasma"
                    tamanho="pequeno"
                    icone="editar"
                    className="cat-regra-editar"
                    aria-label={`Editar a regra ${r.padrao}`}
                    aria-expanded={aberta === r.id}
                    onClick={() => aoAbrir(r.id)}
                  />
                  <Botao
                    variante="fantasma"
                    tamanho="pequeno"
                    icone="apagar"
                    aria-label={`Apagar a regra ${r.padrao}`}
                    onClick={() => aoApagar(r)}
                  />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="lanc-rot cat-nota">
        Quando duas regras valem, vence a sua; entre duas suas, a de padrão mais longo. O que nenhuma pega vai
        para a Tula sugerir.
      </p>
    </section>
  );
}

const chaveDaProposta = (p: PropostaPendente) => `${p.tipoPadrao}|${p.padrao}|${p.categoriaId}|${p.ultimaEm}`;

/**
 * As propostas de regra que esperam resposta, das trocas de categoria (CategoriasRegras.dc.html):
 * "Criar a regra" manda a proposta como veio; "Agora não" a tira da lista. A respondida some na hora
 * e o foco vai à próxima proposta ou, sem ela, ao "Nova regra".
 */
function PropostasDeRegra({
  propostas,
  categorias,
}: {
  propostas: readonly PropostaPendente[];
  categorias: readonly Categoria[];
}) {
  const [respondidas, setRespondidas] = useState<ReadonlySet<string>>(new Set());
  const [ocupada, setOcupada] = useState<string | null>(null);
  const [falha, setFalha] = useState<{ chave: string; mensagem: string } | null>(null);
  const visiveis = propostas.filter((p) => !respondidas.has(chaveDaProposta(p)));
  if (visiveis.length === 0) return null;

  const responder = (p: PropostaPendente, pedido: Promise<unknown>) => {
    const chave = chaveDaProposta(p);
    setOcupada(chave);
    setFalha(null);
    pedido
      .then(() => {
        setRespondidas((atual) => new Set(atual).add(chave));
        setTimeout(() => {
          const proxima = document.querySelector<HTMLElement>(".cat-proposta .botao--primario");
          (proxima ?? document.querySelector<HTMLElement>(".lanc-acoes .botao"))?.focus();
        }, 0);
      })
      .catch((e: unknown) => setFalha({ chave, mensagem: mensagemDaRecusa(e) }))
      .finally(() => setOcupada(null));
  };

  return (
    <>
      {visiveis.map((p) => {
        const chave = chaveDaProposta(p);
        const destino = nomeDoDestino(categorias, p.categoriaId);
        return (
          <div key={chave} className="cat-proposta">
            <p className="cat-proposta-texto">
              Você trocou <code className="lanc-codigo">{p.padrao}</code> para {destino}{" "}
              {plural(p.vezes, "vez", "vezes")}. Daqui em diante, ela é sempre {destino}?
            </p>
            <div className="cat-proposta-acoes">
              <span className="lanc-rot cat-proposta-nota">
                Vale para os próximos lançamentos e extratos.
              </span>
              <Botao
                disabled={ocupada !== null}
                onClick={() =>
                  responder(
                    p,
                    servico.pedir("financas.recusarPropostaRegra", {
                      padrao: p.padrao,
                      categoriaId: p.categoriaId,
                    }),
                  )
                }
              >
                Agora não
              </Botao>
              <Botao
                variante="primario"
                disabled={ocupada !== null}
                onClick={() =>
                  responder(
                    p,
                    servico.pedir("financas.criarRegra", {
                      padrao: p.padrao,
                      tipoPadrao: p.tipoPadrao,
                      categoriaId: p.categoriaId,
                    }),
                  )
                }
              >
                Criar a regra
              </Botao>
            </div>
            {falha?.chave === chave && (
              <p className="tarefas-erro" role="alert">
                {falha.mensagem}
              </p>
            )}
          </div>
        );
      })}
    </>
  );
}

function EditarRegra({
  canal,
  regra: r,
  categorias,
  fuso,
  agora,
  aoApagar,
  aoFechar,
}: {
  canal: EstadoConexao;
  regra: RegraCategoria;
  categorias: readonly Categoria[];
  fuso: string | null;
  agora: Date;
  aoApagar: () => void;
  aoFechar: () => void;
}) {
  const gravacao = useGravacao();
  const exemplos = useExemplos(canal, r);
  const { agente, nome } = quemCriou(r);
  const definir = (mudanca: Omit<MudancaRegraCategoria, "id">) =>
    gravacao.gravar(() => servico.pedir("financas.definirRegra", { id: r.id, ...mudanca }));
  const vezes = textoDasVezes(r.vezesAplicada);
  return (
    <PainelDetalhe
      rotulo="Editar a regra"
      alto={agente ? `Regra · criada pela ${nome}` : "Regra · criada por você"}
      aoFechar={aoFechar}
    >
      <span className="tarefas-detalhe-rot">Quando a descrição</span>
      <div className="tarefas-detalhe-grade lanc-detalhe-grade">
        <ListaSuspensa
          rotulo="Como compara"
          valor={r.tipoPadrao}
          opcoes={OPCOES_PADRAO}
          aoMudar={(t) => definir({ tipoPadrao: t as TipoPadrao })}
        />
        <Entrada
          rotulo="Padrão"
          valor={r.padrao}
          maxLength={200}
          obrigatoria
          autoFocus
          aoGravar={(padrao) => definir({ padrao: padrao.trim() })}
        />
        <ListaSuspensa
          rotulo="o lançamento vai para"
          className="lanc-campo-inteiro"
          valor={r.categoriaId}
          opcoes={opcoesDaRegra(categorias, r.categoriaId)}
          aoMudar={(categoriaId) => definir({ categoriaId })}
        />
      </div>
      <section className="cat-onde" aria-label="Onde a regra vale">
        <span className="cat-onde-titulo">{`${vezes.charAt(0).toUpperCase()}${vezes.slice(1)}`}</span>
        {exemplos && exemplos.length > 0 && (
          <ul className="lanc-previa">
            {exemplos.map((l) => (
              <li key={l.id} className="lanc-previa-linha">
                <TextoSensivel className="cat-onde-descricao">
                  {l.descricaoOriginal ?? l.descricao}
                </TextoSensivel>
                <Valor className="lanc-previa-valor" centavos={Math.abs(l.valorCentavos)} moeda={l.moeda} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="lanc-detalhe-origem">
        {agente && <Personagem agente={agente} modo="cabeca" tamanho="mini" />}
        <span>
          {agente ? `A ${nome}` : "Você"} criou {quandoFoi(r.criadoEm, fuso, agora, true)}.
        </span>
      </p>
      <p className="lanc-rot">
        Mudar a regra vale para o que vier daqui em diante.
        {r.vezesAplicada > 0 &&
          ` ${r.vezesAplicada === 1 ? "O lançamento já categorizado fica como está." : `Os ${r.vezesAplicada} lançamentos já categorizados ficam como estão.`}`}
      </p>
      {gravacao.erro && (
        <p className="tarefas-erro" role="alert">
          {gravacao.erro}
        </p>
      )}
      <div className="tarefas-detalhe-espaco" />
      <div className="lanc-rodape-detalhe">
        <div className="lanc-rodape-detalhe-linha">
          <Botao variante="fantasma" tamanho="pequeno" className="lanc-apagar" onClick={aoApagar}>
            Apagar regra
          </Botao>
          <span className="tarefas-detalhe-salvo" role="status">
            {gravacao.gravando ? "salvando…" : `salvo ${haQuanto(r.atualizadoEm, agora)}`}
          </span>
        </div>
        <p className="lanc-rot lanc-rodape-detalhe-nota">
          Dá para desfazer logo depois. Os lançamentos que ela categorizou continuam onde estão.
        </p>
      </div>
    </PainelDetalhe>
  );
}

function NovaRegra({
  categorias,
  esperando,
  aoCriar,
  aoFechar,
}: {
  categorias: readonly Categoria[];
  /** A criada ainda não chegou na lista: o "Criar" espera. */
  esperando: boolean;
  aoCriar: (r: RegraCategoria) => void;
  aoFechar: () => void;
}) {
  const gravacao = useGravacao();
  const [tipoPadrao, setTipoPadrao] = useState<TipoPadrao>("contem");
  const [padrao, setPadrao] = useState("");
  const [categoriaId, setCategoriaId] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const form = useFocoNoPrimeiro();
  const criar = (e: FormEvent) => {
    e.preventDefault();
    if (padrao.trim() === "") return setAviso("Escreva o padrão, como IFOOD.");
    if (!categoriaId) return setAviso("Escolha para onde o lançamento vai.");
    setAviso(null);
    gravacao.gravar(
      () => servico.pedir("financas.criarRegra", { padrao: padrao.trim(), tipoPadrao, categoriaId }),
      aoCriar,
    );
  };
  return (
    <PainelDetalhe rotulo="Nova regra" alto="Regra · nova" aoFechar={aoFechar}>
      <form ref={form} className="cat-form" onSubmit={criar} noValidate>
        <span className="tarefas-detalhe-rot">Quando a descrição</span>
        <div className="tarefas-detalhe-grade lanc-detalhe-grade">
          <ListaSuspensa
            rotulo="Como compara"
            valor={tipoPadrao}
            opcoes={OPCOES_PADRAO}
            aoMudar={(t) => setTipoPadrao(t as TipoPadrao)}
          />
          <CampoDoForm rotulo="Padrão" valor={padrao} aoMudar={setPadrao} maxLength={200} />
          <ListaSuspensa
            rotulo="o lançamento vai para"
            className="lanc-campo-inteiro"
            valor={categoriaId}
            opcoes={[{ valor: "", rotulo: "Escolha a categoria" }, ...opcoesDaRegra(categorias)]}
            aoMudar={setCategoriaId}
          />
        </div>
        <p className="lanc-rot">
          Vale para os próximos lançamentos e extratos. Os que já estão categorizados ficam como estão.
        </p>
        {(aviso ?? gravacao.erro) && (
          <p className="lanc-erro" role="alert">
            {aviso ?? gravacao.erro}
          </p>
        )}
        <div className="tarefas-detalhe-espaco" />
        <div className="lanc-novo-rodape">
          <Botao onClick={aoFechar}>Cancelar</Botao>
          <Botao type="submit" variante="primario" disabled={gravacao.gravando || esperando}>
            Criar regra
          </Botao>
        </div>
      </form>
    </PainelDetalhe>
  );
}
