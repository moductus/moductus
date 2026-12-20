import { Botao } from "../../componentes/Botao.tsx";
import type { Destino } from "../areas.ts";
import { ListaNavegacao } from "../ListaNavegacao.tsx";
import { EstadoVazio, Pagina } from "../Pagina.tsx";
import { Categorias } from "./Categorias.tsx";
import { Comprovante } from "./Comprovante.tsx";
import { Contas } from "./Contas.tsx";
import { ImportarExtrato } from "./ImportarExtrato.tsx";
import { Lancamentos } from "./Lancamentos.tsx";
import { Orcamento } from "./Orcamento.tsx";
import { Recorrentes } from "./Recorrentes.tsx";
import { Relatorios } from "./Relatorios.tsx";
import {
  eIdSecaoFinancas,
  nomeDaSecao,
  SECAO_INICIAL_FINANCAS,
  SECOES_MES,
  SECOES_TRAZER,
  type IdSecaoFinancas,
} from "./secoes.ts";
import { VisaoDoMes } from "./VisaoDoMes.tsx";
import "./Financas.css";

interface PropsFinancas {
  /** A seção pedida ("lancamentos"); desconhecida ou ausente abre a Visão do mês. */
  secao?: string;
  ir: (destino: Destino) => void;
}

/**
 * Finanças no Sistema (AreaLancamentos.dc.html): a sub-navegação com as seções do mês e o que
 * traz dinheiro de fora, e a seção escolhida ao lado. As seções que ainda não chegaram mostram o
 * vazio que leva aos Lançamentos; a Visão do mês guarda o alvo de soltar o extrato ou comprovante:
 * o arquivo solto na janela, ou escolhido no diálogo, vira a autorização de uso único. O
 * Comprovante lê a imagem e lança o que foi conferido.
 */
export function Financas({ secao, ir }: PropsFinancas) {
  const ativa: IdSecaoFinancas = eIdSecaoFinancas(secao) ? secao : SECAO_INICIAL_FINANCAS;
  const escolher = (id: IdSecaoFinancas) => ir({ area: "financas", secao: id });
  return (
    <div className="financas">
      <aside className="financas-lateral" aria-label="Seções das Finanças">
        <h2 className="financas-lateral-titulo">Finanças</h2>
        <ListaNavegacao rotulo="Finanças do mês" itens={SECOES_MES} ativo={ativa} aoEscolher={escolher} />
        <span className="financas-lateral-grupo" aria-hidden="true">
          Trazer
        </span>
        <ListaNavegacao rotulo="Trazer" itens={SECOES_TRAZER} ativo={ativa} aoEscolher={escolher} />
      </aside>
      {ativa === "lancamentos" ? (
        <Lancamentos ir={ir} />
      ) : ativa === "visao" ? (
        <VisaoDoMes ir={ir} />
      ) : ativa === "orcamento" ? (
        <Orcamento />
      ) : ativa === "categorias" ? (
        <Categorias ir={ir} />
      ) : ativa === "contas" ? (
        <Contas ir={ir} />
      ) : ativa === "comprovante" ? (
        <Comprovante />
      ) : ativa === "recorrentes" ? (
        <Recorrentes />
      ) : ativa === "relatorios" ? (
        <Relatorios ir={ir} />
      ) : ativa === "importar" ? (
        <ImportarExtrato ir={ir} />
      ) : (
        <div className="financas-conteudo">
          <Pagina titulo={nomeDaSecao(ativa)} rotulo="Finanças">
            <EstadoVazio
              agentes={["tula"]}
              titulo={`${nomeDaSecao(ativa)} chega em seguida`}
              texto="Esta parte das Finanças ainda está sendo feita. Os lançamentos já funcionam: lance, edite e categorize por lá."
              quando="Fase 4"
              acoes={
                <Botao variante="primario" onClick={() => escolher("lancamentos")}>
                  Abrir Lançamentos
                </Botao>
              }
            />
          </Pagina>
        </div>
      )}
    </div>
  );
}
