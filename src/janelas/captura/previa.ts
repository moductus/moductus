import {
  type CampoCaptura,
  type CamposCaptura,
  type Categoria,
  type Conta,
  formatarCentavos,
  lerValor,
  type Lista,
  type PreviaCaptura,
  type TipoCaptura,
  type TipoLancavel,
} from "@moductus/contrato";
import {
  diaDoCalendario,
  ehDiaDoCalendario,
  formatarAntes,
  formatarDia,
  formatarMinutos,
  formatarRepeticao,
  MESES,
  partesDoDia,
  somarDias,
} from "../../areas/dia.ts";

// O texto do dia, dos minutos, da repetição e do "criada" é comum às telas (`src/areas/dia.ts`).
export {
  desfeito,
  formatarDia,
  formatarMinutos,
  formatarRepeticao,
  hojeNoFuso,
  lancado,
  NOME_DO_TIPO,
} from "../../areas/dia.ts";

/**
 * A prévia da captura como a janela mostra (Captura.dc.html): o nome do tipo, quem entendeu, os
 * campos de cada tipo e o texto de cada campo. Quem entende a frase e quem confere o que dá para
 * lançar é o serviço (`captura.entender`, `captura.lancar`); aqui só o que vai na tela e a leitura
 * do que a pessoa digitou num campo depois do Tab, nos formatos que a própria tela mostra.
 */

/** A área que recebe cada tipo, o sujeito do "entendeu como" ("Finanças entendeu como Gasto"). */
export const AREA_DO_TIPO: Readonly<Record<TipoCaptura, string>> = {
  tarefa: "Tarefas",
  lembrete: "Tarefas",
  evento: "Agenda",
  nota: "Notas",
  gasto: "Finanças",
  memoria: "Memória",
};

const LANCAVEIS: readonly TipoCaptura[] = ["tarefa", "lembrete", "evento", "nota", "gasto"];

export function ehLancavel(tipo: TipoCaptura): tipo is TipoLancavel {
  return LANCAVEIS.includes(tipo);
}

/** "Tarefas entendeu como", "Alba entendeu como" quando foi o modelo, "Vai como" depois da troca. */
export function quemEntendeu(previa: PreviaCaptura, tipo: TipoCaptura): string {
  if (tipo !== previa.tipo) return "Vai como";
  const quem = previa.entendidoPor === "modelo" ? "Alba" : AREA_DO_TIPO[previa.tipo];
  return `${quem} entendeu como`;
}

/**
 * O "Na verdade é" depois de escolher outro tipo: o que o serviço ofereceu, com o tipo que ele
 * entendeu de volta no lugar do escolhido (se for lançável). Nada fora do que ele ofereceu entra:
 * o lembrete que ele tirou (o aviso cairia em outro dia) continua fora.
 */
export function alternativasPara(previa: PreviaCaptura, tipo: TipoCaptura): TipoLancavel[] {
  if (tipo === previa.tipo) return previa.alternativas;
  const outras = previa.alternativas.filter((t) => t !== tipo);
  return ehLancavel(previa.tipo) ? [previa.tipo, ...outras] : outras;
}

// ---------- Campos ----------

/** Os campos que a pessoa corrige com Tab. */
export type CampoEditavel = Exclude<CampoCaptura, "recorrencia">;

export interface CampoMostrado {
  campo: CampoCaptura;
  rotulo: string;
  /** A repetição só aparece: a frase é que a muda. */
  editavel: boolean;
}

const EDITAVEIS: readonly CampoCaptura[] = [
  "titulo",
  "dia",
  "hora",
  "duracaoMin",
  "lembreteMinutosAntes",
  "listaId",
  "valorCentavos",
  "contaId",
  "categoriaId",
];

export function ehEditavel(campo: CampoCaptura): campo is CampoEditavel {
  return EDITAVEIS.includes(campo);
}

const ROTULO: Readonly<Record<CampoCaptura, string>> = {
  titulo: "Título",
  dia: "Dia",
  hora: "Hora",
  duracaoMin: "Duração",
  recorrencia: "Repete",
  lembreteMinutosAntes: "Lembrete",
  listaId: "Lista",
  valorCentavos: "Valor",
  contaId: "Conta",
  categoriaId: "Categoria",
};

/** No gasto, o título é a descrição e o dia é a data do lançamento (o quadro `Captura`). */
const ROTULO_NO_GASTO: Partial<Record<CampoCaptura, string>> = { titulo: "Descrição", dia: "Data" };

/**
 * Os campos de cada tipo, na ordem da tela: os que o tipo precisa sempre (o lembrete pede dia e
 * hora, então os dois aparecem vazios para o Tab) e os que a frase deu além deles. A memória ainda
 * não se lança: o campo só mostra o que foi entendido.
 */
export function camposDoTipo(tipo: TipoCaptura, campos: CamposCaptura): CampoMostrado[] {
  const lista: CampoCaptura[] = (() => {
    switch (tipo) {
      case "tarefa":
        return ["titulo", "dia", "hora", "listaId", "duracaoMin", "lembreteMinutosAntes", "recorrencia"];
      case "lembrete":
        return ["titulo", "dia", "hora", "lembreteMinutosAntes", "recorrencia"];
      case "evento":
        return ["titulo", "dia", "hora", "duracaoMin", "lembreteMinutosAntes", "recorrencia"];
      case "nota":
      case "memoria":
        return ["titulo"];
      case "gasto":
        return ["valorCentavos", "categoriaId", "contaId", "dia", "titulo"];
    }
  })();
  // Fora do essencial de cada tipo, o campo só aparece quando a frase disse alguma coisa.
  const opcionais: Partial<Record<TipoCaptura, readonly CampoCaptura[]>> = {
    tarefa: ["duracaoMin", "lembreteMinutosAntes", "recorrencia"],
    lembrete: ["lembreteMinutosAntes", "recorrencia"],
    evento: ["lembreteMinutosAntes", "recorrencia"],
  };
  const soComValor = opcionais[tipo] ?? [];
  const lancavel = ehLancavel(tipo);
  return lista
    .filter((c) => !soComValor.includes(c) || campos[c] !== null)
    .map((c) => ({
      campo: c,
      rotulo: (tipo === "gasto" ? ROTULO_NO_GASTO[c] : undefined) ?? ROTULO[c],
      editavel: lancavel && ehEditavel(c),
    }));
}

/** O que a tela precisa saber para escrever e ler um campo. */
export interface Contexto {
  /** Hoje no fuso do usuário, `AAAA-MM-DD`. */
  hoje: string;
  listas: readonly Pick<Lista, "id" | "nome">[];
  /** As contas ativas, onde o gasto pode cair. */
  contas: readonly Pick<Conta, "id" | "nome" | "moeda">[];
  /** As categorias de gasto que não estão arquivadas. */
  categorias: readonly Pick<Categoria, "id" | "nome">[];
}

/** O texto do campo na tela; vazio quando a frase não disse (o espaço mostra o "sem dia"). */
export function formatarCampo(campo: CampoCaptura, campos: CamposCaptura, contexto: Contexto): string {
  switch (campo) {
    case "titulo":
      return campos.titulo;
    case "dia":
      return campos.dia === null ? "" : formatarDia(campos.dia, contexto.hoje);
    case "hora":
      return campos.hora ?? "";
    case "duracaoMin":
      return campos.duracaoMin === null ? "" : formatarMinutos(campos.duracaoMin);
    case "lembreteMinutosAntes":
      return campos.lembreteMinutosAntes === null ? "" : formatarAntes(campos.lembreteMinutosAntes);
    case "recorrencia":
      return campos.recorrencia === null ? "" : formatarRepeticao(campos.recorrencia);
    case "listaId":
      if (campos.listaId === null) return "Entrada";
      return contexto.listas.find((l) => l.id === campos.listaId)?.nome ?? "Outra lista";
    case "valorCentavos":
      return campos.valorCentavos === null ? "" : formatarCentavos(campos.valorCentavos);
    case "contaId":
      if (campos.contaId === null) return "";
      return contexto.contas.find((c) => c.id === campos.contaId)?.nome ?? "Outra conta";
    case "categoriaId":
      if (campos.categoriaId === null) return "Sem categoria";
      return contexto.categorias.find((c) => c.id === campos.categoriaId)?.nome ?? "Outra categoria";
  }
}

export const AVISO_CONTA_COM_TAB = "Qual conta? Escolha com Tab.";
export const AVISO_CONTA_COM_PRIVACIDADE =
  "Qual conta? Com o modo privacidade ligado, a conta não se escolhe aqui: diga-a na frase.";
export const AVISO_VALOR_COM_TAB = "O gasto precisa de um valor: preencha com Tab.";
export const AVISO_VALOR_COM_PRIVACIDADE =
  "O gasto precisa de um valor. Com o modo privacidade ligado, o valor não se edita aqui: escreva-o na frase.";

/**
 * O aviso do gasto nesta janela, pelos campos como estão agora: o do serviço não fala de Tab (vale
 * também no painel Hoje), e aqui a conta e o valor se corrigem com ele. Escolhida a conta e dito o
 * valor, sobra só o aviso da moeda da conta, enquanto a conta for a da prévia.
 */
export function avisoDoGastoNaJanela(
  previa: PreviaCaptura,
  campos: CamposCaptura,
  contexto: Contexto,
  mascarado: boolean,
): string | null {
  if (campos.contaId === null) {
    const doServico = previa.campos.contaId === null ? previa.aviso : null;
    // Sem conta cadastrada não há o que escolher: vale o "cadastre uma conta" do serviço.
    if (contexto.contas.length === 0) return doServico;
    // Com o modo privacidade a conta não se escolhe com Tab: só a frase a diz.
    if (mascarado) return doServico ?? AVISO_CONTA_COM_PRIVACIDADE;
    return doServico === null ? AVISO_CONTA_COM_TAB : `${doServico} Ou escolha com Tab.`;
  }
  if (campos.valorCentavos === null) return mascarado ? AVISO_VALOR_COM_PRIVACIDADE : AVISO_VALOR_COM_TAB;
  const daPrevia = previa.campos.contaId !== null && previa.campos.valorCentavos !== null;
  return daPrevia && campos.contaId === previa.campos.contaId ? previa.aviso : null;
}

const MESES_POR_EXTENSO = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
] as const;

/** "Outubro", o sujeito da linha do orçamento ("Outubro fica em R$ 1.285 de R$ 1.980"). */
export function mesPorExtenso(mes: string): string {
  return MESES_POR_EXTENSO[Number(mes.slice(5, 7)) - 1] ?? mes;
}

/** O que aparece no campo vazio, dizendo o que ele aceita. */
export function exemploDoCampo(campo: CampoCaptura, tipo: TipoCaptura): string {
  switch (campo) {
    case "dia":
      // A data do gasto que a frase não disse é hoje.
      return tipo === "gasto" ? "Hoje" : "sem dia";
    case "valorCentavos":
      return "R$ 0,00";
    case "hora":
      return tipo === "evento" ? "dia inteiro" : "sem hora";
    case "duracaoMin":
      return tipo === "evento" ? "1 h" : "sem duração";
    case "lembreteMinutosAntes":
      return "na hora";
    default:
      return "";
  }
}

/**
 * O que vale quando a frase não disse e aparece como valor, não como exemplo: a data do gasto é
 * hoje, e o quadro Captura mostra "Hoje" no corpo do valor. Apagado, o campo volta ao exemplo.
 */
export function valorImplicito(campo: CampoCaptura, tipo: TipoCaptura, contexto: Contexto): string {
  return campo === "dia" && tipo === "gasto" ? formatarDia(contexto.hoje, contexto.hoje) : "";
}

// ---------- Ler o que a pessoa digitou ----------

export type Leitura<T> = { ok: true; valor: T } | { ok: false; erro: string };

const sem = (texto: string) =>
  texto.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ");

export const ERRO_DIA = "Dia: use dd/mm, hoje ou amanhã.";
export const ERRO_HORA = "Hora: use HH:MM, como 15:00.";
export const ERRO_DURACAO = "Duração: use minutos ou horas, como 30 min ou 1 h.";
export const ERRO_LEMBRETE = "Lembrete: diga quanto antes, como 15 min ou 1 h.";
export const ERRO_TITULO = "O título não pode ficar vazio.";
export const ERRO_VALOR = "Valor: use reais, como 45 ou 45,90.";

/**
 * O dia digitado: vazio, "hoje", "amanhã", "ontem", "dd/mm[/aaaa]" ou o próprio texto da tela
 * ("sex, 9 out", "9 out 2027"). Sem ano, vale o próximo dia com essa data a partir de hoje; com
 * `passado` (a data de um gasto), a última até hoje.
 */
export function lerDia(texto: string, hoje: string, passado = false): Leitura<string | null> {
  const t = sem(texto);
  if (t === "") return { ok: true, valor: null };
  if (t === "hoje") return { ok: true, valor: hoje };
  if (t === "amanha") return { ok: true, valor: somarDias(hoje, 1) };
  if (t === "ontem") return { ok: true, valor: somarDias(hoje, -1) };
  let dia: number;
  let mes: number;
  let ano: number | null = null;
  const numerico = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(t);
  const porNome = /^(?:[a-z]{3},? )?(\d{1,2}) (?:de )?([a-z]{3})[a-z]*\.?(?:,? (?:de )?(\d{4}))?$/.exec(t);
  if (numerico) {
    dia = Number(numerico[1]);
    mes = Number(numerico[2]);
    if (numerico[3]) ano = numerico[3].length === 2 ? 2000 + Number(numerico[3]) : Number(numerico[3]);
  } else if (porNome) {
    const indice = (MESES as readonly string[]).indexOf(porNome[2]!);
    if (indice < 0) return { ok: false, erro: ERRO_DIA };
    dia = Number(porNome[1]);
    mes = indice + 1;
    if (porNome[3]) ano = Number(porNome[3]);
  } else {
    return { ok: false, erro: ERRO_DIA };
  }
  const deHoje = partesDoDia(hoje);
  if (ano === null) {
    ano = deHoje.ano;
    // "05/01" em outubro é o de janeiro que vem, não o que já passou; no gasto, "20/12" em outubro
    // é o de dezembro passado.
    const valido = ehDiaDoCalendario(ano, mes, dia);
    if (valido && !passado && diaDoCalendario(ano, mes, dia) < hoje) ano += 1;
    if (valido && passado && diaDoCalendario(ano, mes, dia) > hoje) ano -= 1;
  }
  if (!ehDiaDoCalendario(ano, mes, dia)) return { ok: false, erro: ERRO_DIA };
  return { ok: true, valor: diaDoCalendario(ano, mes, dia) };
}

/** A hora digitada: vazio, "15", "15h", "15:00", "15h30", "9:05". */
export function lerHora(texto: string): Leitura<string | null> {
  const t = sem(texto).replace(/ /g, "");
  if (t === "") return { ok: true, valor: null };
  const m = /^(\d{1,2})(?:(?::|h)(\d{2}))?h?$/.exec(t);
  if (!m) return { ok: false, erro: ERRO_HORA };
  const h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  if (h > 23 || min > 59) return { ok: false, erro: ERRO_HORA };
  return { ok: true, valor: `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}` };
}

/** Minutos digitados: "30", "30 min", "1 h", "1 h 30", "1h30", "2 dias"; "antes" no fim vale. */
function lerMinutos(texto: string): number | null | undefined {
  const t = sem(texto).replace(/ antes$/, "");
  if (t === "") return null;
  const horasEMin = /^(\d+) ?h(?:oras?)? ?(\d+) ?(?:min)?$/.exec(t);
  if (horasEMin) return Number(horasEMin[1]) * 60 + Number(horasEMin[2]);
  const um = /^(\d+) ?(min|minutos?|m|h|horas?|dias?|d)?$/.exec(t);
  if (!um) return undefined;
  const n = Number(um[1]);
  const unidade = um[2] ?? "min";
  if (unidade.startsWith("d")) return n * 1440;
  if (unidade.startsWith("h")) return n * 60;
  return n;
}

export function lerDuracao(texto: string): Leitura<number | null> {
  const minutos = lerMinutos(texto);
  if (minutos === undefined || (minutos !== null && (minutos < 1 || minutos > 1440))) {
    return { ok: false, erro: ERRO_DURACAO };
  }
  return { ok: true, valor: minutos };
}

/** A antecedência do lembrete; "na hora" é zero. Até 28 dias, como nas Tarefas. */
export function lerAntecedencia(texto: string): Leitura<number | null> {
  if (sem(texto) === "na hora") return { ok: true, valor: 0 };
  const minutos = lerMinutos(texto);
  if (minutos === undefined || (minutos !== null && minutos > 40320)) {
    return { ok: false, erro: ERRO_LEMBRETE };
  }
  return { ok: true, valor: minutos };
}

/** O que a pessoa digitou em cada campo, como digitou (a lista guarda o id; "" é a Entrada). */
export type Edicoes = Partial<Record<CampoEditavel, string>>;

/** O valor digitado do gasto: "45", "45,90", "R$ 1.234,56"; precisa ser mais que zero. */
export function lerValorDoGasto(texto: string): Leitura<number> {
  const centavos = lerValor(texto);
  return centavos !== null && centavos > 0 ? { ok: true, valor: centavos } : { ok: false, erro: ERRO_VALOR };
}

/**
 * Os campos que vão para o `captura.lancar`: os da prévia com o que a pessoa corrigiu por cima, e
 * o erro de cada campo que não deu para ler. Campo com erro fica como a prévia mandou. No gasto, a
 * data sem ano conta para trás.
 */
export function aplicarEdicoes(
  campos: CamposCaptura,
  edicoes: Edicoes,
  contexto: Contexto,
  tipo?: TipoCaptura,
): { campos: CamposCaptura; erros: Partial<Record<CampoEditavel, string>> } {
  const final: CamposCaptura = { ...campos };
  const erros: Partial<Record<CampoEditavel, string>> = {};
  for (const [campo, texto] of Object.entries(edicoes) as [CampoEditavel, string][]) {
    switch (campo) {
      case "titulo": {
        const titulo = texto.trim();
        if (titulo === "") erros.titulo = ERRO_TITULO;
        else final.titulo = titulo.slice(0, 500);
        break;
      }
      case "listaId":
        final.listaId = texto === "" ? null : texto;
        break;
      case "contaId":
        final.contaId = texto === "" ? null : texto;
        break;
      case "categoriaId":
        final.categoriaId = texto === "" ? null : texto;
        break;
      case "valorCentavos":
        aplicar(campo, lerValorDoGasto(texto), (v) => (final.valorCentavos = v));
        break;
      case "dia":
        aplicar(campo, lerDia(texto, contexto.hoje, tipo === "gasto"), (v) => (final.dia = v));
        break;
      case "hora":
        aplicar(campo, lerHora(texto), (v) => (final.hora = v));
        break;
      case "duracaoMin":
        aplicar(campo, lerDuracao(texto), (v) => (final.duracaoMin = v));
        break;
      case "lembreteMinutosAntes":
        aplicar(campo, lerAntecedencia(texto), (v) => (final.lembreteMinutosAntes = v));
        break;
    }
  }
  return { campos: final, erros };

  function aplicar<T>(campo: CampoEditavel, leitura: Leitura<T>, guardar: (valor: T) => void) {
    if (leitura.ok) guardar(leitura.valor);
    else erros[campo] = leitura.erro;
  }
}

/**
 * Só as correções dos campos que o tipo mostra: trocar de tarefa para nota esconde a hora, e a
 * hora corrigida (ou o erro dela) não pode valer nem bloquear o que não está na tela.
 */
export function edicoesDoTipo(tipo: TipoCaptura, campos: CamposCaptura, edicoes: Edicoes): Edicoes {
  const visiveis = new Set(
    camposDoTipo(tipo, campos)
      .filter((c) => c.editavel)
      .map((c) => c.campo),
  );
  return Object.fromEntries(
    Object.entries(edicoes).filter(([campo]) => visiveis.has(campo as CampoCaptura)),
  ) as Edicoes;
}
