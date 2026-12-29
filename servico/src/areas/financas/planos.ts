import type { DatabaseSync } from "node:sqlite";
import {
  MOEDA_PADRAO,
  type Apagados,
  type EstadoPlano,
  type Lancamento,
  type MovimentoPlano,
  type MudancaFinancas,
  type MudancaPlano,
  type NovoPlano,
  type Origem,
  type PedidoMovimentarPlano,
  type PedidoPlano,
  type Plano,
  type PlanoMovimentado,
} from "@moductus/contrato";
import { colunasDeOrigem, DO_USUARIO, type Carimbo } from "../../banco/tabela.ts";
import { novoId } from "../../banco/ulid.ts";
import { RecusaDesfazer } from "../../ferramentas/ferramenta.ts";
import { diaNoFuso, diasNoMes } from "../dia/tempo.ts";
import { paraLancamento, SELECT_LANCAMENTO, type LinhaLancamento } from "./contas.ts";
import { dividirParaCima } from "./dinheiro.ts";

/**
 * Planos de economia da Tula (DATA.md §3, ADR-0046): cadastrar, editar, pausar, mandar à lixeira,
 * guardar e retirar. O guardado é a soma dos movimentos; o que falta e o aporte sugerido saem dele
 * na hora. Atingir o alvo conclui o plano uma vez: retirar depois não o reabre (o dinheiro foi
 * usado para o que era). A Tula organiza e calcula; nunca move dinheiro.
 */

export class ErroDosPlanos extends Error {}

export const MENSAGEM_PLANO_NAO_ENCONTRADO = "plano não encontrado";
export const MENSAGEM_CONTA_NAO_ENCONTRADA = "conta não encontrada";
export const MENSAGEM_CONTA_EM_REAL = "o plano é em real: o dinheiro dele fica numa conta em real";
export const MENSAGEM_RETIRADA_MAIOR = "a retirada passa do que está guardado no plano";
export const MENSAGEM_LANCAMENTO_NAO_ENCONTRADO = "lançamento não encontrado";
export const MENSAGEM_LANCAMENTO_JA_LIGADO = "o lançamento já está registrado num plano";
export const MENSAGEM_VALOR_DO_LANCAMENTO = "o valor do movimento é o do lançamento";
export const MENSAGEM_LANCAMENTO_EM_REAL = "o plano é em real: o lançamento precisa ser de uma conta em real";
export const MENSAGEM_VALOR_GRANDE_DEMAIS = "os valores passam do maior que dá para calcular";
export const MENSAGEM_DESFAZER_PLANO_SAIU = "o plano já foi apagado";
export const MENSAGEM_DESFAZER_PLANO_MUDOU = "o plano mudou depois";

/**
 * O que a ferramenta da Tula guarda para desfazer o "guardar" (F4-24): o movimento, a versão em que
 * ele deixou o plano, o estado de antes (o movimento que chega ao alvo conclui o plano) e o aporte
 * gravado antes, que volta como era, sem recalcular.
 */
export interface VoltaMovimento {
  planoId: string;
  movimentoId: string;
  versao: string;
  estadoAntes: EstadoPlano;
  aporteAntes: number | null;
}

// ---------- Contas do plano (testes de mesa) ----------

const doisDigitos = (n: number) => String(n).padStart(2, "0");

/**
 * Quantos meses inteiros vão de `de` até `ate`: o mesmo dia `n` meses depois ainda cabe até `ate`.
 * O mês curto usa o último dia (de 31/01, um mês é 28 ou 29/02). Zero quando não cabe nenhum.
 */
export function mesesInteiros(de: string, ate: string): number {
  if (ate <= de) return 0;
  const ano = Number(de.slice(0, 4));
  const mes = Number(de.slice(5, 7));
  const dia = Number(de.slice(8, 10));
  const depoisDe = (n: number) => {
    const indice = ano * 12 + mes - 1 + n;
    const a = Math.floor(indice / 12);
    const m = (indice % 12) + 1;
    return `${a}-${doisDigitos(m)}-${doisDigitos(Math.min(dia, diasNoMes(a, m)))}`;
  };
  let meses = (Number(ate.slice(0, 4)) - ano) * 12 + Number(ate.slice(5, 7)) - mes;
  while (meses > 0 && depoisDe(meses) > ate) meses -= 1;
  return meses;
}

export interface Aporte {
  /** (alvo − guardado) ÷ meses inteiros até o prazo, para cima no centavo; vazio sem prazo ou passado. */
  aporteCentavos: number | null;
  prazoPassou: boolean;
}

/**
 * O aporte mensal sugerido (ADR-0046): o que falta dividido pelos meses inteiros de hoje até o
 * prazo, arredondado para cima no centavo. Com o prazo a menos de um mês, é o que falta inteiro (um
 * mês). No próprio dia do prazo ainda vale; depois dele, passou: sem aporte e sem dividir por zero.
 */
export function aporteSugerido(faltaCentavos: number, prazo: string | null, hoje: string): Aporte {
  if (prazo === null) return { aporteCentavos: null, prazoPassou: false };
  if (prazo < hoje) return { aporteCentavos: null, prazoPassou: true };
  const meses = Math.max(1, mesesInteiros(hoje, prazo));
  const falta = Math.max(0, faltaCentavos);
  return { aporteCentavos: dividirParaCima(falta, meses), prazoPassou: false };
}

/** O plano concluído não cobra: sem aporte e sem prazo passado, mesmo depois de retirar. */
export function aporteDoPlano(
  estado: EstadoPlano,
  faltaCentavos: number,
  prazo: string | null,
  hoje: string,
): Aporte {
  if (estado === "concluido") return { aporteCentavos: null, prazoPassou: false };
  return aporteSugerido(faltaCentavos, prazo, hoje);
}

// ---------- Repositório ----------

interface LinhaPlano {
  id: string;
  nome: string;
  valor_alvo_centavos: number;
  prazo: string | null;
  conta_id: string | null;
  estado: EstadoPlano;
  guardado_centavos: number;
  origem: Origem;
  agente_id: string | null;
  execucao_id: string | null;
  criado_em: string;
  atualizado_em: string;
}

interface LinhaMovimento {
  id: string;
  plano_id: string;
  data: string;
  valor_centavos: number;
  lancamento_id: string | null;
  origem: Origem;
  agente_id: string | null;
  execucao_id: string | null;
  criado_em: string;
  atualizado_em: string;
}

/** O que o plano guarda e o serviço grava inteiro, na criação e em cada mudança. */
export interface CamposPlano {
  nome: string;
  valorAlvoCentavos: number;
  prazo: string | null;
  contaId: string | null;
  estado: EstadoPlano;
  /** O aporte da hora da gravação; quem lê recebe o de hoje, calculado de novo. */
  aporteCentavos: number | null;
}

const SELECT_PLANO = `
  SELECT p.id, p.nome, p.valor_alvo_centavos, p.prazo, p.conta_id, p.estado,
         ifnull((SELECT sum(m.valor_centavos) FROM plano_movimentos m WHERE m.plano_id = p.id), 0)
           AS guardado_centavos,
         p.origem, p.agente_id, p.execucao_id, p.criado_em, p.atualizado_em
    FROM planos p`;

const SELECT_MOVIMENTO = `
  SELECT id, plano_id, data, valor_centavos, lancamento_id, origem, agente_id, execucao_id, criado_em,
         atualizado_em
    FROM plano_movimentos`;

/** `planos` e `plano_movimentos` (migração 031). */
export class RepositorioPlanos {
  constructor(private readonly db: DatabaseSync) {}

  /** Os vivos: ativos, pausados e concluídos, nessa ordem; o prazo mais perto primeiro. */
  listar(): LinhaPlano[] {
    return this.db
      .prepare(
        `${SELECT_PLANO} WHERE p.apagado_em IS NULL
          ORDER BY CASE p.estado WHEN 'ativo' THEN 0 WHEN 'pausado' THEN 1 ELSE 2 END,
                   p.prazo IS NULL, p.prazo, p.nome, p.id`,
      )
      .all() as unknown as LinhaPlano[];
  }

  vivo(id: string): LinhaPlano | null {
    return (
      (this.db.prepare(`${SELECT_PLANO} WHERE p.id = ? AND p.apagado_em IS NULL`).get(id) as
        LinhaPlano | undefined) ?? null
    );
  }

  criar(id: string, c: CamposPlano, agora: string, carimbo: Carimbo): void {
    const o = colunasDeOrigem(carimbo);
    this.db
      .prepare(
        `INSERT INTO planos (id, nome, valor_alvo_centavos, prazo, conta_id,
           aporte_mensal_sugerido_centavos, estado, criado_em, atualizado_em, origem, agente_id,
           execucao_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        c.nome,
        c.valorAlvoCentavos,
        c.prazo,
        c.contaId,
        c.aporteCentavos,
        c.estado,
        agora,
        agora,
        o.origem,
        o.agente_id,
        o.execucao_id,
      );
  }

  gravar(id: string, c: CamposPlano, agora: string, carimbo: Carimbo): void {
    const o = colunasDeOrigem(carimbo);
    this.db
      .prepare(
        `UPDATE planos SET nome = ?, valor_alvo_centavos = ?, prazo = ?, conta_id = ?,
           aporte_mensal_sugerido_centavos = ?, estado = ?, atualizado_em = ?, origem = ?,
           agente_id = ?, execucao_id = ?
         WHERE id = ? AND apagado_em IS NULL`,
      )
      .run(
        c.nome,
        c.valorAlvoCentavos,
        c.prazo,
        c.contaId,
        c.aporteCentavos,
        c.estado,
        agora,
        o.origem,
        o.agente_id,
        o.execucao_id,
        id,
      );
  }

  apagar(id: string, agora: string, carimbo: Carimbo): void {
    const o = colunasDeOrigem(carimbo);
    this.db
      .prepare(
        `UPDATE planos SET apagado_em = ?, atualizado_em = ?, origem = ?, agente_id = ?, execucao_id = ?
          WHERE id = ? AND apagado_em IS NULL`,
      )
      .run(agora, agora, o.origem, o.agente_id, o.execucao_id, id);
  }

  /** Do mais recente ao mais antigo. */
  movimentos(planoId: string): LinhaMovimento[] {
    return this.db
      .prepare(`${SELECT_MOVIMENTO} WHERE plano_id = ? ORDER BY data DESC, id DESC`)
      .all(planoId) as unknown as LinhaMovimento[];
  }

  movimento(id: string): LinhaMovimento {
    return this.db.prepare(`${SELECT_MOVIMENTO} WHERE id = ?`).get(id) as unknown as LinhaMovimento;
  }

  /** O aporte como está gravado, não o de hoje: o que o desfazer do guardar devolve. */
  aporteGravado(id: string): number | null {
    const linha = this.db
      .prepare("SELECT aporte_mensal_sugerido_centavos AS aporte FROM planos WHERE id = ?")
      .get(id) as { aporte: number | null } | undefined;
    return linha?.aporte ?? null;
  }

  /** Sem lixeira (031): o movimento desfeito sai, e o guardado volta a ser a soma dos outros. */
  apagarMovimento(id: string, planoId: string): number {
    return Number(
      this.db.prepare("DELETE FROM plano_movimentos WHERE id = ? AND plano_id = ?").run(id, planoId).changes,
    );
  }

  movimentar(
    id: string,
    planoId: string,
    data: string,
    valorCentavos: number,
    lancamentoId: string | null,
    agora: string,
    carimbo: Carimbo,
  ): void {
    const o = colunasDeOrigem(carimbo);
    this.db
      .prepare(
        `INSERT INTO plano_movimentos (id, plano_id, data, valor_centavos, lancamento_id, criado_em,
           atualizado_em, origem, agente_id, execucao_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        planoId,
        data,
        valorCentavos,
        lancamentoId,
        agora,
        agora,
        o.origem,
        o.agente_id,
        o.execucao_id,
      );
  }

  /** O lançamento já move algum plano, mesmo um que está na lixeira: assim não conta duas vezes. */
  lancamentoLigado(lancamentoId: string): boolean {
    return (
      this.db.prepare("SELECT 1 FROM plano_movimentos WHERE lancamento_id = ?").get(lancamentoId) !==
      undefined
    );
  }

  /** O lançamento vivo, com a moeda da conta. */
  lancamento(id: string): Lancamento | null {
    const linha = this.db.prepare(`${SELECT_LANCAMENTO} WHERE l.id = ? AND l.apagado_em IS NULL`).get(id) as
      LinhaLancamento | undefined;
    return linha ? paraLancamento(linha) : null;
  }

  /** A moeda da conta viva, ou nada quando ela não existe. */
  moedaDaConta(id: string): string | null {
    const linha = this.db.prepare("SELECT moeda FROM contas WHERE id = ? AND apagado_em IS NULL").get(id) as
      { moeda: string } | undefined;
    return linha?.moeda ?? null;
  }

  /** Por `SAVEPOINT`, não `BEGIN`: a área pode ser chamada de dentro de outra transação. */
  transacao<T>(fazer: () => T): T {
    this.db.exec("SAVEPOINT planos");
    try {
      const resultado = fazer();
      this.db.exec("RELEASE planos");
      return resultado;
    } catch (erro) {
      this.db.exec("ROLLBACK TO planos");
      this.db.exec("RELEASE planos");
      throw erro;
    }
  }
}

// ---------- Serviço ----------

export interface DepsPlanos {
  /** O fuso de `config`, lido a cada pergunta: "hoje" muda quando o fuso muda. */
  lerFuso: () => string;
}

export interface AvisosPlanos {
  /** O que mudou no dinheiro, de qualquer janela ou ferramenta (`financas.mudou`). */
  mudou: (mudanca: MudancaFinancas) => void;
}

export interface OpcoesPlanos {
  agora?: () => Date;
  gerarId?: () => string;
}

export class ServicoPlanos {
  private readonly agora: () => Date;
  private readonly gerarId: () => string;

  constructor(
    private readonly repo: RepositorioPlanos,
    private readonly deps: DepsPlanos,
    private readonly avisos: AvisosPlanos,
    opcoes: OpcoesPlanos = {},
  ) {
    this.agora = opcoes.agora ?? (() => new Date());
    this.gerarId = opcoes.gerarId ?? novoId;
  }

  listar(): Plano[] {
    const hoje = this.hoje();
    return this.repo.listar().map((l) => paraPlano(l, hoje));
  }

  obter(pedido: PedidoPlano): Plano {
    return paraPlano(this.exigir(pedido.id), this.hoje());
  }

  /** Nasce ativo e sem nada guardado. */
  criar(novo: NovoPlano, carimbo: Carimbo = DO_USUARIO): Plano {
    const id = this.gerarId();
    const prazo = novo.prazo ?? null;
    this.repo.criar(
      id,
      {
        nome: novo.nome,
        valorAlvoCentavos: novo.valorAlvoCentavos,
        prazo,
        contaId: this.exigirConta(novo.contaId ?? null),
        estado: "ativo",
        aporteCentavos: aporteDoPlano("ativo", novo.valorAlvoCentavos, prazo, this.hoje()).aporteCentavos,
      },
      this.instante(),
      carimbo,
    );
    return this.avisar(this.exigir(id));
  }

  /**
   * Mudança parcial. `estado` pausa, retoma ou conclui à mão. Sem ele, o alvo baixado que cruza o
   * guardado (antes faltava, agora não falta) conclui o plano, como o movimento que o atinge;
   * reenviar o alvo já atingido não conclui, e subir o alvo não reabre o concluído (retomar é dizer
   * `ativo`). A conta é em real; o cartão e a arquivada valem, como nas dívidas.
   */
  definir(mudanca: MudancaPlano, carimbo: Carimbo = DO_USUARIO): Plano {
    const atual = this.exigir(mudanca.id);
    const alvo = mudanca.valorAlvoCentavos ?? atual.valor_alvo_centavos;
    const prazo = mudanca.prazo === undefined ? atual.prazo : mudanca.prazo;
    let estado = mudanca.estado ?? atual.estado;
    const faltava = atual.guardado_centavos < atual.valor_alvo_centavos;
    const cruzouOAlvo = faltava && atual.guardado_centavos >= alvo;
    if (mudanca.estado === undefined && estado !== "concluido" && cruzouOAlvo) {
      estado = "concluido";
    }
    this.repo.gravar(
      mudanca.id,
      {
        nome: mudanca.nome ?? atual.nome,
        valorAlvoCentavos: alvo,
        prazo,
        contaId: mudanca.contaId === undefined ? atual.conta_id : this.exigirConta(mudanca.contaId),
        estado,
        aporteCentavos: aporteDoPlano(estado, alvo - atual.guardado_centavos, prazo, this.hoje())
          .aporteCentavos,
      },
      this.instante(),
      carimbo,
    );
    return this.avisar(this.exigir(mudanca.id));
  }

  /** Manda à lixeira; os movimentos saem junto quando ela esvaziar. */
  apagar(pedido: PedidoPlano, carimbo: Carimbo = DO_USUARIO): Apagados {
    const atual = this.exigir(pedido.id);
    this.repo.apagar(atual.id, this.instante(), carimbo);
    this.avisos.mudou({ partes: ["planos"], lancamentos: [], apagados: [] });
    return { ids: [atual.id] };
  }

  movimentos(pedido: PedidoPlano): MovimentoPlano[] {
    return this.repo.movimentos(this.exigir(pedido.id).id).map(paraMovimento);
  }

  /**
   * Guardar (positivo) ou retirar (negativo); a retirada não passa do guardado. Com `lancamentoId`,
   * liga o lançamento que moveu o dinheiro (em real, do mesmo valor sem o sinal, que pode ser a saída
   * da corrente ou a entrada na poupança, e ainda não ligado a plano nenhum), e o dia dele é o do
   * movimento; sem nenhum dos dois, hoje. O movimento que leva o guardado ao alvo conclui o plano,
   * ativo ou pausado: `concluiuAgora` só nessa vez.
   */
  /**
   * O `movimentar` com o que o desfaz: a ferramenta da Tula guarda a volta no histórico, com o estado
   * e o aporte gravado de antes.
   */
  movimentarComVolta(
    pedido: PedidoMovimentarPlano,
    carimbo: Carimbo = DO_USUARIO,
  ): { movimentado: PlanoMovimentado; volta: VoltaMovimento } {
    const antes = this.exigir(pedido.id);
    const aporteAntes = this.repo.aporteGravado(antes.id);
    const movimentado = this.movimentar(pedido, carimbo);
    return {
      movimentado,
      volta: {
        planoId: antes.id,
        movimentoId: movimentado.movimento.id,
        versao: movimentado.plano.atualizadoEm,
        estadoAntes: antes.estado,
        aporteAntes,
      },
    };
  }

  movimentar(pedido: PedidoMovimentarPlano, carimbo: Carimbo = DO_USUARIO): PlanoMovimentado {
    const atual = this.exigir(pedido.id);
    const ligado =
      pedido.lancamentoId === undefined
        ? null
        : this.exigirLancamento(pedido.lancamentoId, pedido.valorCentavos);
    const data = ligado?.data ?? pedido.data ?? this.hoje();
    const guardado = atual.guardado_centavos + pedido.valorCentavos;
    if (!Number.isSafeInteger(guardado)) throw new ErroDosPlanos(MENSAGEM_VALOR_GRANDE_DEMAIS);
    if (guardado < 0) throw new ErroDosPlanos(MENSAGEM_RETIRADA_MAIOR);
    const concluiuAgora = atual.estado !== "concluido" && guardado >= atual.valor_alvo_centavos;
    const id = this.gerarId();
    const agora = this.instante();
    this.repo.transacao(() => {
      this.repo.movimentar(id, atual.id, data, pedido.valorCentavos, ligado?.id ?? null, agora, carimbo);
      this.repo.gravar(
        atual.id,
        {
          nome: atual.nome,
          valorAlvoCentavos: atual.valor_alvo_centavos,
          prazo: atual.prazo,
          contaId: atual.conta_id,
          estado: concluiuAgora ? "concluido" : atual.estado,
          aporteCentavos: aporteDoPlano(
            concluiuAgora ? "concluido" : atual.estado,
            atual.valor_alvo_centavos - guardado,
            atual.prazo,
            this.hoje(),
          ).aporteCentavos,
        },
        agora,
        carimbo,
      );
    });
    return {
      plano: this.avisar(this.exigir(atual.id)),
      movimento: paraMovimento(this.repo.movimento(id)),
      concluiuAgora,
    };
  }

  /**
   * A inversa do `planos.guardar` da Tula (F4-24, ADR-0029): o movimento sai e o plano volta ao
   * estado e ao aporte gravado de antes (o concluído por ele volta a ativo ou pausado). Só se o plano
   * continua como o movimento deixou.
   */
  desfazerMovimento(volta: VoltaMovimento, carimbo: Carimbo): void {
    const atual = this.repo.vivo(volta.planoId);
    if (!atual) throw new RecusaDesfazer(MENSAGEM_DESFAZER_PLANO_SAIU);
    if (atual.atualizado_em !== volta.versao) throw new RecusaDesfazer(MENSAGEM_DESFAZER_PLANO_MUDOU);
    this.repo.transacao(() => {
      if (this.repo.apagarMovimento(volta.movimentoId, atual.id) !== 1) {
        throw new RecusaDesfazer(MENSAGEM_DESFAZER_PLANO_MUDOU);
      }
      this.repo.gravar(
        atual.id,
        {
          nome: atual.nome,
          valorAlvoCentavos: atual.valor_alvo_centavos,
          prazo: atual.prazo,
          contaId: atual.conta_id,
          estado: volta.estadoAntes,
          aporteCentavos: volta.aporteAntes,
        },
        this.instante(),
        carimbo,
      );
    });
    this.avisar(this.exigir(atual.id));
  }

  // ----- Apoio -----

  private exigir(id: string): LinhaPlano {
    const linha = this.repo.vivo(id);
    if (!linha) throw new ErroDosPlanos(MENSAGEM_PLANO_NAO_ENCONTRADO);
    return linha;
  }

  private exigirConta(id: string | null): string | null {
    if (id === null) return null;
    const moeda = this.repo.moedaDaConta(id);
    if (moeda === null) throw new ErroDosPlanos(MENSAGEM_CONTA_NAO_ENCONTRADA);
    if (moeda !== MOEDA_PADRAO) throw new ErroDosPlanos(MENSAGEM_CONTA_EM_REAL);
    return id;
  }

  private exigirLancamento(id: string, valorCentavos: number): Lancamento {
    const lancamento = this.repo.lancamento(id);
    if (!lancamento) throw new ErroDosPlanos(MENSAGEM_LANCAMENTO_NAO_ENCONTRADO);
    if (lancamento.moeda !== MOEDA_PADRAO) throw new ErroDosPlanos(MENSAGEM_LANCAMENTO_EM_REAL);
    if (Math.abs(lancamento.valorCentavos) !== Math.abs(valorCentavos)) {
      throw new ErroDosPlanos(MENSAGEM_VALOR_DO_LANCAMENTO);
    }
    if (this.repo.lancamentoLigado(id)) throw new ErroDosPlanos(MENSAGEM_LANCAMENTO_JA_LIGADO);
    return lancamento;
  }

  private avisar(linha: LinhaPlano): Plano {
    this.avisos.mudou({ partes: ["planos"], lancamentos: [], apagados: [] });
    return paraPlano(linha, this.hoje());
  }

  private hoje(): string {
    return diaNoFuso(this.agora(), this.deps.lerFuso());
  }

  private instante(): string {
    return this.agora().toISOString();
  }
}

/** O que falta e o aporte saem do guardado e de hoje, na hora; o guardado a mais não falta nada. */
function paraPlano(l: LinhaPlano, hoje: string): Plano {
  const falta = Math.max(0, l.valor_alvo_centavos - l.guardado_centavos);
  const aporte = aporteDoPlano(l.estado, falta, l.prazo, hoje);
  return {
    id: l.id,
    nome: l.nome,
    valorAlvoCentavos: l.valor_alvo_centavos,
    prazo: l.prazo,
    contaId: l.conta_id,
    estado: l.estado,
    guardadoCentavos: l.guardado_centavos,
    faltaCentavos: falta,
    aporteMensalSugeridoCentavos: aporte.aporteCentavos,
    prazoPassou: aporte.prazoPassou,
    origem: l.origem,
    agenteId: l.agente_id,
    execucaoId: l.execucao_id,
    criadoEm: l.criado_em,
    atualizadoEm: l.atualizado_em,
  };
}

function paraMovimento(l: LinhaMovimento): MovimentoPlano {
  return {
    id: l.id,
    planoId: l.plano_id,
    data: l.data,
    valorCentavos: l.valor_centavos,
    lancamentoId: l.lancamento_id,
    origem: l.origem,
    agenteId: l.agente_id,
    execucaoId: l.execucao_id,
    criadoEm: l.criado_em,
    atualizadoEm: l.atualizado_em,
  };
}
