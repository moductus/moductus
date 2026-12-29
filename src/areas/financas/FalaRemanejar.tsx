import type { Categoria, PedidoRemanejar } from "@moductus/contrato";
import { useState } from "react";
import { Botao } from "../../componentes/Botao.tsx";
import { FalaAgente } from "../../componentes/FalaAgente.tsx";
import { Valor } from "../../componentes/Valor.tsx";
import { mensagemDaRecusa } from "../tarefas/tarefas.ts";
import { nomeDaCategoria, nomeDoMes } from "./lancamentos.ts";
import { pedirDesfazerRemanejar, type Remanejado, type Sugestao } from "./orcamento.ts";
import "./FalaRemanejar.css";
import "../../janelas/painel/Dia.css";

/*
 * A fala da Tula com o "Remanejar" e a linha do "Desfazer" depois dele: a mesma peça na área
 * Orçamento e no painel Finanças do dock, fora da tela do orçamento para o painel não carregá-la.
 */

/** "R$ 80" quando é inteiro, "R$ 80,50" quando não: o arredondamento nunca muda o que se move. */
export function Quantia({ centavos }: { centavos: number }) {
  return <Valor centavos={centavos} semCentavos={centavos % 100 === 0} />;
}

interface PropsSugestao {
  sugestao: Sugestao;
  categorias: readonly Categoria[];
  /** O mesmo pedido nos dois lugares: a área abre o "Remanejar" com ele, o painel manda direto. */
  aoRemanejar: (pedido: PedidoRemanejar) => void;
  aoDeixar: () => void;
  ocupado?: boolean;
}

/**
 * A fala da Tula com o "Remanejar R$ 80" (OrcamentoEditar.dc.html, PainelFinancas.dc.html): o painel
 * e a área usam esta peça e o mesmo pedido, que o serviço sugere (`financas.sugestaoRemanejar`) e
 * vai ao `pedirRemanejar`.
 */
export function SugestaoRemanejar({ sugestao, categorias, aoRemanejar, aoDeixar, ocupado }: PropsSugestao) {
  const { pedido } = sugestao;
  const para = nomeDaCategoria(categorias, pedido.paraCategoriaId) ?? "A categoria";
  const de = nomeDaCategoria(categorias, pedido.deCategoriaId) ?? "outra categoria";
  return (
    <div className="orc-sugestao">
      <FalaAgente
        agente="tula"
        estado="esperando"
        tamanho="faixa"
        acao={
          <>
            <Botao
              variante="primario"
              tamanho="pequeno"
              disabled={ocupado}
              onClick={() => aoRemanejar(pedido)}
            >
              Remanejar <Quantia centavos={pedido.valorCentavos} />
            </Botao>
            <Botao tamanho="pequeno" onClick={aoDeixar}>
              Deixar assim
            </Botao>
          </>
        }
      >
        {para} passou <Valor centavos={sugestao.passouCentavos} /> do limite de {nomeDoMes(pedido.mes)}. {de}{" "}
        tem <Valor centavos={sugestao.sobraCentavos} /> sobrando: dá para remanejar{" "}
        <Quantia centavos={pedido.valorCentavos} />.
      </FalaAgente>
    </div>
  );
}

/**
 * "R$ 80 de Lazer para Mercado, só em novembro." com o Desfazer, que devolve os dois limites ao que
 * eram (o serviço desfaz uma vez, por 24 horas).
 */
export function AvisoRemanejado({
  remanejado,
  categorias,
  aoAcabar,
}: {
  remanejado: Remanejado;
  categorias: readonly Categoria[];
  aoAcabar: () => void;
}) {
  const [erro, setErro] = useState<string | null>(null);
  const [desfazendo, setDesfazendo] = useState(false);
  const { pedido } = remanejado;
  const desfazer = () => {
    setDesfazendo(true);
    pedirDesfazerRemanejar(remanejado.id)
      .then(aoAcabar)
      .catch((e: unknown) => setErro(mensagemDaRecusa(e)))
      .finally(() => setDesfazendo(false));
  };
  return (
    <div className="dia-desfazer" role="status">
      <span className="dia-desfazer-texto">
        {erro ?? (
          <>
            <Quantia centavos={pedido.valorCentavos} /> de {nomeDaCategoria(categorias, pedido.deCategoriaId)}{" "}
            para {nomeDaCategoria(categorias, pedido.paraCategoriaId)}, só em {nomeDoMes(pedido.mes)}.
          </>
        )}
      </span>
      <button type="button" className="dia-link" onClick={desfazer} disabled={desfazendo || erro !== null}>
        Desfazer
      </button>
    </div>
  );
}
