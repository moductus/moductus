//! A parte nativa da configuração: o serviço guarda tudo no banco, mas dock, atalhos e
//! autostart só a casca sabe aplicar. O serviço pede `{"tipo":"aplicar","config",
//! "mudou"}` pelo canal do sidecar e só grava se a casca responder sem erro.

use std::{
    collections::BTreeMap,
    sync::atomic::{AtomicBool, Ordering},
};

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::AppHandle;

use crate::{
    atalhos::{self, Acao},
    dock, inicio,
};

#[derive(Debug, Deserialize)]
pub struct AtalhosConfig {
    pub sistema: String,
    pub dock: String,
    pub captura: String,
    pub foco: String,
    pub privacidade: String,
}

#[derive(Debug, Deserialize)]
pub struct ConfigNativa {
    pub dock: dock::Configuracao,
    pub atalhos: AtalhosConfig,
    pub autostart: bool,
}

#[derive(Debug, Deserialize)]
pub struct PedidoAplicar {
    pub config: ConfigNativa,
    #[serde(default)]
    pub mudou: Vec<String>,
}

/// Atalhos pedidos que diferem dos atuais, mais os que o Windows recusou (`falhas`: pedir de novo
/// tenta outra vez, o outro programa pode ter fechado), na ordem em que serão registrados: primeiro
/// os que ficam vazios, que soltam a combinação (o Ctrl+Alt+P do foco, o Ctrl+Alt+H da privacidade)
/// para o atalho salvo pelo usuário.
pub fn atalhos_mudados(
    atuais: &atalhos::Atalhos,
    falhas: &BTreeMap<Acao, String>,
    pedidos: &AtalhosConfig,
) -> Vec<(Acao, String)> {
    let mut mudados: Vec<(Acao, String)> = [
        (Acao::Sistema, &pedidos.sistema),
        (Acao::Dock, &pedidos.dock),
        (Acao::Captura, &pedidos.captura),
        (Acao::Foco, &pedidos.foco),
        (Acao::Privacidade, &pedidos.privacidade),
    ]
        .into_iter()
        .filter(|(acao, novo)| {
            falhas.contains_key(acao) || atuais.get(acao).map(|a| !a.eq_ignore_ascii_case(novo)).unwrap_or(true)
        })
        .map(|(acao, novo)| (acao, novo.clone()))
        .collect();
    mudados.sort_by_key(|(_, novo)| !novo.is_empty());
    mudados
}

/// Já chegou a configuração salva: o primeiro `aplicar` que leva os atalhos e termina é o do
/// serviço ao subir.
static APLICOU: AtomicBool = AtomicBool::new(false);

/// Aplica dock e autostart primeiro (não falham por conflito) e os atalhos por último:
/// se um atalho é recusado, os já trocados nesta chamada voltam ao anterior. Ao subir, a
/// configuração salva vale sobre o padrão que a casca registrou: a combinação que o Windows
/// recusa fica recusada, com o motivo, em vez de derrubar a configuração inteira.
pub fn aplicar(app: &AppHandle, pedido: PedidoAplicar) -> Value {
    let ao_subir = !APLICOU.load(Ordering::SeqCst);
    let mudou = |chave: &str| pedido.mudou.iter().any(|m| m == chave);
    let c = pedido.config;

    if mudou("dock") && dock::configuracao() != c.dock {
        dock::aplicar(c.dock);
    }
    if mudou("autostart") && inicio::autostart_obter(app.clone()) != c.autostart {
        if let Err(e) = inicio::autostart_definir(app.clone(), c.autostart) {
            return json!({ "erro": e });
        }
    }
    if mudou("atalhos") {
        let anteriores = atalhos::atuais();
        let mut trocados: Vec<Acao> = Vec::new();
        for (acao, combinacao) in atalhos_mudados(&anteriores, &atalhos::atalhos_falhas(), &c.atalhos) {
            match atalhos::definir(app, acao, &combinacao, ao_subir) {
                Ok(_) => trocados.push(acao),
                Err(motivo) => {
                    // A volta aceita a recusa: o anterior que o Windows já recusava volta recusado.
                    for a in trocados {
                        if let Some(antigo) = anteriores.get(&a) {
                            let _ = atalhos::definir(app, a, antigo, true);
                        }
                    }
                    crate::registro::info(&format!("configuração recusada: {motivo}"));
                    return json!({ "erro": motivo });
                }
            }
        }
        APLICOU.store(true, Ordering::SeqCst);
    }
    json!({ "ok": true, "falhas_atalhos": atalhos::atalhos_falhas() })
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn le_o_pedido_do_servico() {
        let linha = r#"{"tipo":"aplicar","id":3,"mudou":["dock"],"config":{"tema":"papel",
            "dock":{"lado":"direita","modo":"esconder","forma":"flutuante"},
            "atalhos":{"sistema":"Ctrl+Alt+N","dock":"Ctrl+Alt+D","captura":"Ctrl+Alt+K","foco":"Ctrl+Alt+P",
            "privacidade":"Ctrl+Alt+H"},
            "autostart":true}}"#;
        let p: PedidoAplicar = serde_json::from_str(linha).unwrap();
        assert_eq!(p.mudou, vec!["dock"]);
        assert_eq!(p.config.dock.lado, crate::appbar::Lado::Direita);
        assert_eq!(p.config.dock.modo, dock::Modo::Esconder);
        assert!(p.config.autostart);
        assert_eq!(p.config.atalhos.foco, "Ctrl+Alt+P");
        assert_eq!(p.config.atalhos.privacidade, "Ctrl+Alt+H");
    }

    #[test]
    fn so_os_atalhos_diferentes_sao_trocados() {
        let atuais = atalhos::padrao();
        let pedidos = AtalhosConfig {
            sistema: "ctrl+alt+n".into(),
            dock: "Ctrl+Alt+D".into(),
            captura: "Ctrl+Alt+K".into(),
            foco: "Ctrl+Alt+P".into(),
            privacidade: "Ctrl+Alt+H".into(),
        };
        assert_eq!(atalhos_mudados(&atuais, &BTreeMap::new(), &pedidos), vec![(Acao::Captura, "Ctrl+Alt+K".to_string())]);
        let pedidos = AtalhosConfig { foco: "Ctrl+Alt+F".into(), captura: "Ctrl+Alt+Space".into(), ..pedidos };
        assert_eq!(atalhos_mudados(&atuais, &BTreeMap::new(), &pedidos), vec![(Acao::Foco, "Ctrl+Alt+F".to_string())]);
    }

    #[test]
    fn o_atalho_recusado_pedido_igual_e_trocado_de_novo() {
        let atuais = atalhos::padrao();
        let pedidos = AtalhosConfig {
            sistema: "Ctrl+Alt+N".into(),
            dock: "Ctrl+Alt+D".into(),
            captura: "Ctrl+Alt+Space".into(),
            foco: "Ctrl+Alt+P".into(),
            privacidade: "Ctrl+Alt+H".into(),
        };
        assert_eq!(atalhos_mudados(&atuais, &BTreeMap::new(), &pedidos), vec![]);
        let falhas = BTreeMap::from([(Acao::Captura, "recusado".to_string())]);
        assert_eq!(atalhos_mudados(&atuais, &falhas, &pedidos), vec![(Acao::Captura, "Ctrl+Alt+Space".to_string())]);
    }

    #[test]
    fn o_foco_vazio_solta_o_ctrl_alt_p_antes_do_atalho_salvo_que_o_usa() {
        let atuais = atalhos::padrao();
        let pedidos = AtalhosConfig {
            sistema: "Ctrl+Alt+P".into(),
            dock: "Ctrl+Alt+D".into(),
            captura: "Ctrl+Alt+Space".into(),
            foco: String::new(),
            privacidade: "Ctrl+Alt+H".into(),
        };
        assert_eq!(
            atalhos_mudados(&atuais, &BTreeMap::new(), &pedidos),
            vec![(Acao::Foco, String::new()), (Acao::Sistema, "Ctrl+Alt+P".to_string())]
        );
    }

    #[test]
    fn a_privacidade_vazia_solta_o_ctrl_alt_h_antes_do_atalho_salvo_que_o_usa() {
        let atuais = atalhos::padrao();
        let pedidos = AtalhosConfig {
            sistema: "Ctrl+Alt+N".into(),
            dock: "Ctrl+Alt+H".into(),
            captura: "Ctrl+Alt+Space".into(),
            foco: "Ctrl+Alt+P".into(),
            privacidade: String::new(),
        };
        assert_eq!(
            atalhos_mudados(&atuais, &BTreeMap::new(), &pedidos),
            vec![(Acao::Privacidade, String::new()), (Acao::Dock, "Ctrl+Alt+H".to_string())]
        );
    }
}
