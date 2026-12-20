import type { Categoria, Conta, Lista, OrcamentoDoGasto } from "@moductus/contrato";
import type { EstadoConexao } from "@moductus/contrato/cliente";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useConfig } from "../../areas/configuracoes/useConfig.ts";
import { Atalho } from "../../componentes/Atalho.tsx";
import { Botao } from "../../componentes/Botao.tsx";
import { textoDoAtalho } from "../../componentes/CampoAtalho.tsx";
import { Icone } from "../../componentes/Icone.tsx";
import { usePrivacidade } from "../../componentes/privacidade.ts";
import { TextoSensivel } from "../../componentes/TextoSensivel.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { useServico } from "../../nativo/eventos.ts";
import { atalhoQueVale } from "../../servico/atalhos.ts";
import { servico, useCanal } from "../../servico/conexao.ts";
import {
  alternativasPara,
  avisoDoGastoNaJanela,
  camposDoTipo,
  ehLancavel,
  exemploDoCampo,
  formatarCampo,
  hojeNoFuso,
  lancado,
  mesPorExtenso,
  NOME_DO_TIPO,
  quemEntendeu,
  valorImplicito,
  type CampoEditavel,
  type CampoMostrado,
  type Contexto,
} from "./previa.ts";
import { useCaptura, type EstadoCaptura } from "./useCaptura.ts";
import { BolhaTour } from "../tour/BolhaTour.tsx";
import { FRASE_TOUR, useTecladoTour, useTour } from "../tour/tour.ts";
import "./Captura.css";

/** As teclas do "Na verdade é", na ordem das alternativas (Alt, para o número ficar na frase). */
const TECLAS_ALTERNATIVAS = ["1", "2", "3"] as const;

/** As listas das Tarefas, para o campo Lista mostrar o nome e trocar de lista. */
function useListas(canal: EstadoConexao): Lista[] {
  const [listas, setListas] = useState<Lista[]>([]);
  useEffect(() => servico.ouvir("listas.mudou", setListas), []);
  useEffect(() => {
    if (canal !== "conectado") return;
    let vivo = true;
    servico
      .pedir("listas.listar")
      .then((lidas) => {
        if (vivo) setListas(lidas);
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [canal]);
  return listas;
}

/**
 * As contas ativas e as categorias de gasto (não arquivadas), para os campos Conta e Categoria do
 * gasto; voltam a ser lidas quando o dinheiro muda nelas.
 */
function useFinancas(canal: EstadoConexao): Pick<Contexto, "contas" | "categorias"> {
  const [contas, setContas] = useState<Conta[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [versao, setVersao] = useState(0);
  useEffect(
    () =>
      servico.ouvir("financas.mudou", (m) => {
        if (m.partes.includes("contas") || m.partes.includes("categorias")) setVersao((v) => v + 1);
      }),
    [],
  );
  useEffect(() => {
    if (canal !== "conectado") return;
    let vivo = true;
    servico
      .pedir("financas.contas", {})
      .then((lidas) => {
        if (vivo) setContas(lidas);
      })
      .catch(() => undefined);
    servico
      .pedir("financas.categorias")
      .then((lidas) => {
        if (vivo) setCategorias(lidas.filter((c) => c.tipo === "gasto" && !c.arquivada));
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [canal, versao]);
  return { contas, categorias };
}

/**
 * Captura rápida (Captura.dc.html; PRODUCT.md §3): a frase, o "entendeu como" com os campos, o "Na
 * verdade é" e o Lançar. Enter lança, Tab corrige um campo, Esc fecha, e o lançado dá para desfazer
 * por 10 s. A janela tem a altura do cartão: cresce quando a prévia chega.
 */
export function Captura() {
  const canal = useCanal(useServico({ silencioso: true }));
  const { estado: config } = useConfig();
  const listas = useListas(canal);
  const { contas, categorias } = useFinancas(canal);
  const fuso = config?.config.dia.fuso ?? null;
  const hoje = hojeNoFuso(new Date(), fuso);
  const contexto = useMemo<Contexto>(
    () => ({ hoje, listas: listas.filter((l) => !l.arquivada), contas, categorias }),
    [hoje, listas, contas, categorias],
  );
  const c = useCaptura(canal, contexto);
  // A combinação recusada pelo Windows não aparece; até a configuração chegar, vale a padrão.
  const atalhoDaCaptura = config ? atalhoQueVale(config, "captura") : undefined;
  const atalho = textoDoAtalho(atalhoDaCaptura ?? "Ctrl+Alt+Space");

  const janela = useRef<HTMLDivElement>(null);
  const frase = useRef<HTMLInputElement>(null);
  const idDicas = useId();

  const lancavel = c.tipo !== null && ehLancavel(c.tipo);
  const alternativas = c.previa && c.tipo ? alternativasPara(c.previa, c.tipo) : [];
  const errosCampos = Object.values(c.errosCampos);
  // O gasto sem conta ou sem valor ainda não se lança: o aviso da prévia diz o que falta.
  const faltaNoGasto =
    c.tipo === "gasto" && c.campos !== null && (c.campos.contaId === null || c.campos.valorCentavos === null);
  const pronto = c.atual && lancavel && !faltaNoGasto && errosCampos.length === 0 && !c.lancando;
  const mascarado = usePrivacidade();

  // A parada 4 do tour: a frase de exemplo já entendida, só para ver; nada se lança.
  const tour = useTour();
  const naParada = tour.parada === 4;
  // O teclado do tour só vale aqui na parada da captura: nas outras ela está fechada, e um Esc
  // nela (aberta pelo atalho no meio do tour) é o Esc dela.
  useTecladoTour({ parada: naParada ? 4 : null, ir: tour.ir });
  const { mostrarExemplo, limpar } = c;
  useEffect(() => {
    if (!naParada) return;
    mostrarExemplo(FRASE_TOUR);
    return limpar;
  }, [naParada, mostrarExemplo, limpar]);
  // A captura some ao perder o foco (a casca a esconde): sem a bolha, o tour acaba ali.
  const { ir: andar, navegando } = tour;
  useEffect(() => {
    if (!naParada) return;
    const aoSair = () => {
      if (!navegando.current) andar(null);
    };
    window.addEventListener("blur", aoSair);
    return () => window.removeEventListener("blur", aoSair);
  }, [naParada, andar, navegando]);

  // A janela acompanha a altura do cartão (e da bolha do tour, embaixo dele).
  useEffect(() => {
    const el = janela.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const observador = new ResizeObserver(() => {
      void invoke("captura_altura", { altura: Math.ceil(el.getBoundingClientRect().height) }).catch(
        () => undefined,
      );
    });
    observador.observe(el);
    return () => observador.disconnect();
  }, []);

  // Teclado da janela: Esc fecha, Alt+1..3 troca o tipo, Ctrl+Z desfaz com a frase vazia.
  const teclado = useRef({ c, alternativas });
  useEffect(() => {
    teclado.current = { c, alternativas };
  });
  useEffect(() => {
    const aoFocar = () => frase.current?.focus();
    const aoTeclar = (e: KeyboardEvent) => {
      const { c: agora, alternativas: opcoes } = teclado.current;
      if (e.key === "Escape") {
        e.preventDefault();
        agora.limpar();
        void invoke("captura_fechar");
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const indice = TECLAS_ALTERNATIVAS.indexOf(e.key as (typeof TECLAS_ALTERNATIVAS)[number]);
        const escolhida = opcoes[indice];
        if (indice >= 0 && escolhida) {
          e.preventDefault();
          agora.escolherTipo(escolhida);
        }
        return;
      }
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === "z" && agora.texto === "" && agora.lancamento) {
        e.preventDefault();
        void agora.desfazer();
      }
    };
    window.addEventListener("focus", aoFocar);
    window.addEventListener("keydown", aoTeclar);
    frase.current?.focus();
    return () => {
      window.removeEventListener("focus", aoFocar);
      window.removeEventListener("keydown", aoTeclar);
    };
  }, []);

  const aoEnviar = (e: FormEvent) => {
    e.preventDefault();
    if (naParada) return;
    void c.lancar().then((lancou) => {
      if (lancou) frase.current?.focus();
    });
  };

  // O aviso do tipo (gasto, memória, lembrete que vira tarefa) vale para o tipo que o serviço deu.
  // O do gasto segue os campos como estão, com o Tab que só esta janela tem.
  const aviso =
    !c.previa || c.tipo !== c.previa.tipo
      ? null
      : c.tipo === "gasto" && c.campos
        ? avisoDoGastoNaJanela(c.previa, c.campos, contexto, mascarado)
        : c.previa.aviso;
  // O que o leitor de tela ouve quando muda: a região fica sempre montada, para o anúncio sair.
  const anuncio =
    c.previa && c.tipo
      ? `${quemEntendeu(c.previa, c.tipo)} ${NOME_DO_TIPO[c.tipo]}.${aviso ? ` ${aviso}` : ""}`
      : c.lancamento
        ? `${lancado(c.lancamento.lancamento.tipo)}: ${c.lancamento.titulo}. Dá para desfazer com Ctrl+Z.`
        : (c.aviso ?? "");

  return (
    <div ref={janela} className="captura-janela">
      <main className="captura" aria-label="Captura" data-tour={naParada ? "parada" : undefined}>
        <form
          className="captura-formulario"
          onSubmit={aoEnviar}
          aria-describedby={idDicas}
          inert={naParada || undefined}
        >
          <div className="captura-cabecalho">
            <Icone nome="mais" tamanho={18} className="captura-icone" />
            <input
              ref={frase}
              className="captura-frase"
              aria-label="Captura rápida"
              placeholder="Capture uma tarefa, gasto ou nota"
              autoComplete="off"
              spellCheck={false}
              maxLength={1000}
              value={c.texto}
              onChange={(e) => c.mudarTexto(e.target.value)}
            />
            {atalho && <Atalho teclas={atalho} />}
          </div>

          {c.previa && c.tipo && c.campos && (
            <div className="captura-corpo">
              <p className="captura-entendeu">
                <span>{quemEntendeu(c.previa, c.tipo)}</span>
                <span className="captura-tipo">{NOME_DO_TIPO[c.tipo]}</span>
              </p>
              <Campos estado={c} contexto={contexto} />
              {c.tipo === "gasto" && c.orcamento && <LinhaDoOrcamento orcamento={c.orcamento} />}
              {c.erro ? (
                <p className="captura-linha captura-linha--erro" role="alert">
                  {c.erro}
                </p>
              ) : (
                aviso && <p className="captura-linha">{aviso}</p>
              )}
              {errosCampos.length > 0 && (
                <p className="captura-linha captura-linha--erro" role="alert">
                  {errosCampos.join(" ")}
                </p>
              )}
            </div>
          )}

          {!c.previa && (c.erro || c.aviso || c.lancamento) && (
            <div className="captura-corpo captura-corpo--estado">
              {c.lancamento && (
                <p className="captura-lancado">
                  <span className="captura-lancado-texto">
                    {lancado(c.lancamento.lancamento.tipo)}: {c.lancamento.titulo}
                  </span>
                  <Botao tamanho="pequeno" aria-keyshortcuts="Control+Z" onClick={() => void c.desfazer()}>
                    Desfazer
                    <span aria-hidden="true">
                      <Atalho teclas="Ctrl+Z" />
                    </span>
                  </Botao>
                </p>
              )}
              {c.aviso && <p className="captura-linha">{c.aviso}</p>}
              {c.erro && (
                <p className="captura-linha captura-linha--erro" role="alert">
                  {c.erro}
                </p>
              )}
            </div>
          )}

          {c.previa && c.tipo && (
            <div className="captura-rodape">
              {alternativas.length > 0 && (
                <>
                  <span className="captura-na-verdade" id={`${idDicas}-alt`}>
                    Na verdade é
                  </span>
                  <div className="captura-alternativas" role="group" aria-labelledby={`${idDicas}-alt`}>
                    {alternativas.map((tipo, i) => (
                      <Botao
                        key={tipo}
                        tamanho="pequeno"
                        aria-keyshortcuts={`Alt+${TECLAS_ALTERNATIVAS[i]}`}
                        onClick={() => c.escolherTipo(tipo)}
                      >
                        {NOME_DO_TIPO[tipo]}
                        <span aria-hidden="true">
                          <Atalho teclas={`Alt+${TECLAS_ALTERNATIVAS[i]}`} />
                        </span>
                      </Botao>
                    ))}
                  </div>
                </>
              )}
              <span className="captura-espaco" />
              <Botao
                type="submit"
                variante="primario"
                className="captura-lancar"
                aria-disabled={!pronto}
                aria-keyshortcuts="Enter"
              >
                Lançar
                <span className="captura-lancar-tecla" aria-hidden="true">
                  Enter
                </span>
              </Botao>
            </div>
          )}

          <p className="so-leitor" aria-live="polite">
            {anuncio}
          </p>

          <p className="captura-dicas" id={idDicas}>
            <span>Esc fecha</span>
            <span aria-hidden="true">·</span>
            <span>Tab edita um campo</span>
            <span aria-hidden="true">·</span>
            <span>dá para desfazer por 10 s depois de lançar</span>
          </p>
        </form>
      </main>
      {naParada && (
        <BolhaTour parada={4} ir={tour.ir} atalho={atalhoDaCaptura} className="captura-bolha-tour" />
      )}
    </div>
  );
}

/**
 * A linha do orçamento do gasto, do quadro `Captura`: "Outubro fica em R$ 1.285 de R$ 1.980 ·
 * Mercado chega a 93% do orçamento". Os valores passam pela máscara do modo privacidade.
 */
function LinhaDoOrcamento({ orcamento: o }: { orcamento: OrcamentoDoGasto }) {
  return (
    <p className="captura-linha">
      {mesPorExtenso(o.mes)} fica em <Valor centavos={o.gastoCentavos} semCentavos /> de{" "}
      <Valor centavos={o.limiteCentavos} semCentavos />
      {o.categoria && ` · ${o.categoria.nome} chega a ${o.categoria.percentual}% do orçamento`}
    </p>
  );
}

/** Os campos que se escolhem numa lista suspensa, com o que vale o vazio e o id que sumiu. */
const LISTAS_DO_CAMPO: Partial<
  Record<
    CampoEditavel,
    {
      campo: "listaId" | "contaId" | "categoriaId";
      vazio: string;
      outra: string;
      opcoes: (contexto: Contexto) => readonly { id: string; nome: string }[];
    }
  >
> = {
  listaId: { campo: "listaId", vazio: "Entrada", outra: "Outra lista", opcoes: (x) => x.listas },
  contaId: { campo: "contaId", vazio: "Escolha a conta", outra: "Outra conta", opcoes: (x) => x.contas },
  categoriaId: {
    campo: "categoriaId",
    vazio: "Sem categoria",
    outra: "Outra categoria",
    opcoes: (x) => x.categorias,
  },
};

/** Os campos da prévia: Tab entra em cada um, e o que se digita corrige o que vai no Enter. */
function Campos({ estado: c, contexto }: { estado: EstadoCaptura; contexto: Contexto }) {
  const id = useId();
  if (!c.tipo || !c.previa) return null;
  // Pela prévia, não pelo corrigido: apagar o lembrete no campo não some com o campo.
  const mostrados = camposDoTipo(c.tipo, c.previa.campos);
  // Com poucos campos, o título ocupa o que sobra da linha de quatro; no gasto, a descrição fica na
  // linha de baixo, inteira, debaixo de valor, categoria, conta e data.
  const larguraTitulo = c.tipo === "gasto" ? 4 : mostrados.length < 4 ? 5 - mostrados.length : 1;
  return (
    <div className={c.tipo === "gasto" ? "captura-campos captura-campos--gasto" : "captura-campos"}>
      {mostrados.map((m) => (
        <Campo
          key={m.campo}
          id={`${id}-${m.campo}`}
          mostrado={m}
          estado={c}
          contexto={contexto}
          largura={m.campo === "titulo" ? larguraTitulo : 1}
        />
      ))}
    </div>
  );
}

function Campo({
  id,
  mostrado,
  estado: c,
  contexto,
  largura,
}: {
  id: string;
  mostrado: CampoMostrado;
  estado: EstadoCaptura;
  contexto: Contexto;
  largura: number;
}) {
  const { campo, rotulo, editavel } = mostrado;
  const tipo = c.tipo!;
  const mascarado = usePrivacidade();
  const classe = `captura-campo captura-campo--${largura}`;
  const mono = campo === "valorCentavos" || campo === "hora";
  const classeValor = mono ? "captura-campo-valor captura-campo-valor--mono" : "captura-campo-valor";
  const daPrevia = formatarCampo(campo, c.previa!.campos, contexto) || valorImplicito(campo, tipo, contexto);

  if (!editavel) {
    return (
      <div className={classe}>
        <span className="captura-campo-rotulo">{rotulo}</span>
        <span className={classeValor}>{formatarCampo(campo, c.campos!, contexto) || "—"}</span>
      </div>
    );
  }

  const editado = campo as CampoEditavel;
  const erro = c.errosCampos[editado];

  // Com o modo privacidade, o valor do gasto aparece mascarado e não se edita: o que se digitasse
  // ficaria à vista.
  if (editado === "valorCentavos" && mascarado) {
    return (
      <div className={classe}>
        <span className="captura-campo-rotulo">{rotulo}</span>
        {c.campos!.valorCentavos === null ? (
          <span className={classeValor}>—</span>
        ) : (
          <Valor centavos={c.campos!.valorCentavos} className={classeValor} />
        )}
      </div>
    );
  }

  // Com o modo privacidade, a conta aparece mascarada e não se escolhe: a lista aberta mostraria os
  // nomes das contas (ADR-0047). A conta se diz na frase.
  if (editado === "contaId" && mascarado) {
    const conta = formatarCampo(campo, c.campos!, contexto);
    return (
      <div className={classe}>
        <span className="captura-campo-rotulo">{rotulo}</span>
        {conta === "" ? (
          <span className={classeValor}>—</span>
        ) : (
          <TextoSensivel className={classeValor}>{conta}</TextoSensivel>
        )}
      </div>
    );
  }

  const lista = LISTAS_DO_CAMPO[editado];
  if (lista) {
    const opcoes = lista.opcoes(contexto);
    const valor = c.edicoes[editado] ?? c.previa!.campos[lista.campo] ?? "";
    return (
      <div className={classe}>
        <label className="captura-campo-rotulo" htmlFor={id}>
          {rotulo}
        </label>
        <span className="captura-lista">
          <select
            id={id}
            className={classeValor}
            value={valor}
            onChange={(e) => c.editar(editado, e.target.value)}
          >
            <option value="">{lista.vazio}</option>
            {opcoes.map((o) => (
              <option key={o.id} value={o.id}>
                {o.nome}
              </option>
            ))}
            {valor !== "" && !opcoes.some((o) => o.id === valor) && (
              <option value={valor}>{lista.outra}</option>
            )}
          </select>
          <Icone nome="abrirLista" tamanho={12} />
        </span>
      </div>
    );
  }

  return (
    <div className={classe} data-erro={erro ? true : undefined}>
      <label className="captura-campo-rotulo" htmlFor={id}>
        {rotulo}
      </label>
      <input
        id={id}
        className={classeValor}
        autoComplete="off"
        spellCheck={false}
        maxLength={editado === "titulo" ? 500 : 40}
        placeholder={exemploDoCampo(campo, tipo)}
        aria-invalid={erro ? true : undefined}
        value={c.edicoes[editado] ?? daPrevia}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => c.editar(editado, e.target.value)}
      />
    </div>
  );
}
