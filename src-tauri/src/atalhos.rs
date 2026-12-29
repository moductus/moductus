//! Atalhos globais (PRODUCT §8): Ctrl+Alt+N abre o Sistema, Ctrl+Alt+D mostra o dock,
//! dá o foco a ele (modo teclado) e esconde, nessa ordem (dock::alternar_visivel),
//! Ctrl+Alt+Espaço abre a captura, Ctrl+Alt+P inicia ou pausa o foco (quem decide é o serviço,
//! pelo aviso `foco-alternar`) e Ctrl+Alt+H liga ou desliga o modo privacidade (também no serviço,
//! pelo aviso `privacidade-alternar`, ADR-0047). Configuráveis; um atalho em conflito devolve o
//! motivo e o anterior continua valendo. A combinação que o Windows recusa (outro programa já a
//! registrou) fica guardada com o motivo em `atalhos_falhas`, para Configurações › Atalhos mostrar.

use std::{collections::BTreeMap, str::FromStr, sync::Mutex};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Acao {
    Sistema,
    Dock,
    Captura,
    Foco,
    Privacidade,
}

impl Acao {
    fn nome(self) -> &'static str {
        match self {
            Acao::Sistema => "abrir o Sistema",
            Acao::Dock => "mostrar o dock",
            Acao::Captura => "abrir a captura",
            Acao::Foco => "iniciar ou pausar o foco",
            Acao::Privacidade => "ligar ou desligar o modo privacidade",
        }
    }
}

pub type Atalhos = BTreeMap<Acao, String>;

pub fn padrao() -> Atalhos {
    BTreeMap::from([
        (Acao::Sistema, "Ctrl+Alt+N".to_string()),
        (Acao::Dock, "Ctrl+Alt+D".to_string()),
        (Acao::Captura, "Ctrl+Alt+Space".to_string()),
        (Acao::Foco, "Ctrl+Alt+P".to_string()),
        (Acao::Privacidade, "Ctrl+Alt+H".to_string()),
    ])
}

/// Quem registra no Windows: o plugin no app, um Windows falso nos testes.
pub trait Registro {
    fn registrar(&self, atalho: Shortcut) -> Result<(), String>;
    fn soltar(&self, atalho: Shortcut);
}

impl Registro for AppHandle {
    fn registrar(&self, atalho: Shortcut) -> Result<(), String> {
        self.global_shortcut().register(atalho).map_err(|e| e.to_string())
    }

    fn soltar(&self, atalho: Shortcut) {
        let _ = self.global_shortcut().unregister(atalho);
    }
}

/// O motivo que Configurações › Atalhos mostra na linha do atalho recusado. O Windows só diz que
/// a combinação já está registrada: quem registrou foi outro programa, porque o Moductus não repete
/// combinação entre as próprias ações (`validar`).
fn recusado(combinacao: &str) -> String {
    let texto = match combinacao.strip_suffix("Space") {
        Some(resto) if resto.is_empty() || resto.ends_with('+') => format!("{resto}Espaço"),
        _ => combinacao.to_string(),
    };
    format!("O Windows não deixou registrar {texto}: outro programa já usa essa combinação")
}

/// Os atalhos pedidos e os que o Windows recusou, com o motivo. Um recusado continua pedido (é o
/// que a configuração guarda), mas não responde a tecla nenhuma até trocar por uma combinação livre.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Estado {
    atuais: Option<Atalhos>,
    falhas: BTreeMap<Acao, String>,
}

impl Estado {
    fn atuais(&self) -> Atalhos {
        self.atuais.clone().unwrap_or_else(padrao)
    }

    /// O atalho da ação que está registrado de fato: com combinação e sem recusa do Windows.
    fn valendo(&self, atalhos: &Atalhos, acao: Acao) -> Option<Shortcut> {
        if self.falhas.contains_key(&acao) {
            return None;
        }
        atalhos.get(&acao).and_then(|t| Shortcut::from_str(t).ok())
    }

    /// Registra os atalhos ao subir. O que o Windows recusa fica pedido, com o motivo; o vazio é
    /// ação sem atalho e não registra nada.
    fn iniciar(&mut self, registro: &impl Registro, atalhos: Atalhos) {
        for (acao, texto) in atalhos.iter().filter(|(_, t)| !t.is_empty()) {
            let resultado = Shortcut::from_str(texto).map_err(|e| e.to_string()).and_then(|s| registro.registrar(s));
            if let Err(e) = resultado {
                crate::registro::info(&format!("atalho {texto} ({}) não registrado: {e}", acao.nome()));
                self.falhas.insert(*acao, recusado(texto));
            }
        }
        self.atuais = Some(atalhos);
    }

    /// Troca o atalho de uma ação. Conflito com outra ação do Moductus devolve o motivo e nada
    /// muda. Se o Windows recusa e o anterior está valendo, devolve o motivo e o anterior continua;
    /// se o anterior não valia (recusado ou vazio) ou `aceitar_recusa` (a configuração salva, ao
    /// subir), a combinação fica pedida e recusada, com o motivo. Vazio tira o atalho da ação.
    fn definir(
        &mut self,
        registro: &impl Registro,
        acao: Acao,
        combinacao: &str,
        aceitar_recusa: bool,
    ) -> Result<Atalhos, String> {
        let mut atalhos = self.atuais();
        let anterior = self.valendo(&atalhos, acao);
        if combinacao.is_empty() {
            if let Some(a) = anterior {
                registro.soltar(a);
            }
            self.falhas.remove(&acao);
            let atalhos = sem_atalho(atalhos, acao);
            self.atuais = Some(atalhos.clone());
            return Ok(atalhos);
        }
        let novo = validar(&atalhos, acao, combinacao)?;
        if anterior.map(|a| a.id()) == Some(novo.id()) {
            return Ok(atalhos);
        }
        // A mesma combinação recusada, pedida de novo, tenta outra vez: o outro programa pode ter
        // fechado.
        match registro.registrar(novo) {
            Ok(()) => {
                if let Some(a) = anterior {
                    registro.soltar(a);
                }
                self.falhas.remove(&acao);
            }
            Err(e) => {
                let motivo = recusado(combinacao);
                if anterior.is_some() && !aceitar_recusa {
                    return Err(motivo);
                }
                crate::registro::info(&format!("atalho {combinacao} ({}) não registrado: {e}", acao.nome()));
                if let Some(a) = anterior {
                    registro.soltar(a);
                }
                self.falhas.insert(acao, motivo);
            }
        }
        atalhos.insert(acao, combinacao.to_string());
        self.atuais = Some(atalhos.clone());
        Ok(atalhos)
    }
}

static ESTADO: Mutex<Estado> = Mutex::new(Estado { atuais: None, falhas: BTreeMap::new() });

/// Muda o estado sem segurar a trava enquanto fala com o Windows: o plugin registra pela thread
/// principal, que também lê os atalhos quando uma tecla chega (`acao_do`). Depende de um escritor
/// só: o `iniciar` roda no setup, antes do serviço subir, e as trocas chegam uma de cada vez pelo
/// canal do serviço (`config_nativa::aplicar`). Dois escritores ao mesmo tempo perderiam a mudança
/// de um deles.
fn com_estado<T>(mudar: impl FnOnce(&mut Estado) -> T) -> T {
    let mut estado = ESTADO.lock().unwrap().clone();
    let resultado = mudar(&mut estado);
    *ESTADO.lock().unwrap() = estado;
    resultado
}

/// Confere a combinação antes de pedir ao Windows: formato válido e sem repetir a de
/// outra ação do próprio Moductus.
pub fn validar(atalhos: &Atalhos, acao: Acao, combinacao: &str) -> Result<Shortcut, String> {
    let novo = Shortcut::from_str(combinacao).map_err(|_| format!("\"{combinacao}\" não é um atalho válido"))?;
    if novo.mods.is_empty() {
        return Err("o atalho precisa de Ctrl, Alt, Shift ou Win".to_string());
    }
    for (outra, texto) in atalhos {
        if *outra != acao && Shortcut::from_str(texto).map(|s| s.id() == novo.id()).unwrap_or(false) {
            return Err(format!("{combinacao} já é o atalho para {}", outra.nome()));
        }
    }
    Ok(novo)
}

fn acao_do(atalho: &Shortcut) -> Option<Acao> {
    let guarda = ESTADO.lock().unwrap();
    guarda
        .atuais
        .as_ref()?
        .iter()
        .find(|(_, t)| Shortcut::from_str(t).map(|s| s.id() == atalho.id()).unwrap_or(false))
        .map(|(a, _)| *a)
}

fn executar(app: &AppHandle, acao: Acao) {
    match acao {
        Acao::Sistema => crate::janelas::sistema_alternar(app.clone()),
        Acao::Captura => crate::janelas::captura_alternar(app.clone()),
        Acao::Dock => crate::dock::alternar_visivel(),
        // O foco é regra do serviço: a casca só avisa, e a janela fica sabendo pelo `foco.mudou`.
        Acao::Foco => crate::servico::avisar(aviso_do_foco()),
        // O modo privacidade é estado da configuração, que mora no serviço: a casca só avisa, e as
        // janelas ficam sabendo pelo `privacidade.mudou`.
        Acao::Privacidade => crate::servico::avisar(aviso_da_privacidade()),
    }
}

/// O aviso que leva o atalho do foco ao serviço (`servico/src/areas/foco/canal.ts`).
fn aviso_do_foco() -> serde_json::Value {
    serde_json::json!({ "tipo": "foco-alternar" })
}

/// O aviso que leva o atalho do modo privacidade ao serviço (`servico/src/config/privacidade.ts`).
fn aviso_da_privacidade() -> serde_json::Value {
    serde_json::json!({ "tipo": "privacidade-alternar" })
}

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, atalho, evento| {
            if evento.state() == ShortcutState::Pressed {
                if let Some(acao) = acao_do(atalho) {
                    executar(app, acao);
                }
            }
        })
        .build()
}

/// Registra os atalhos ao subir; o que o Windows recusa vai para o log e para `atalhos_falhas`.
pub fn iniciar(app: &AppHandle, atalhos: Atalhos) {
    com_estado(|estado| estado.iniciar(app, atalhos));
}

/// Os atalhos com a ação sem combinação: ela não responde a tecla nenhuma.
fn sem_atalho(mut atalhos: Atalhos, acao: Acao) -> Atalhos {
    atalhos.insert(acao, String::new());
    atalhos
}

pub fn atuais() -> Atalhos {
    ESTADO.lock().unwrap().atuais()
}

/// Troca o atalho de uma ação (ver `Estado::definir`). Vazio tira o atalho da ação (o do foco,
/// quando o padrão colidia com um atalho salvo pelo usuário).
pub fn definir(app: &AppHandle, acao: Acao, combinacao: &str, aceitar_recusa: bool) -> Result<Atalhos, String> {
    com_estado(|estado| estado.definir(app, acao, combinacao, aceitar_recusa))
}

#[tauri::command]
pub fn atalhos_obter() -> Atalhos {
    atuais()
}

#[tauri::command]
pub fn atalhos_falhas() -> BTreeMap<Acao, String> {
    ESTADO.lock().unwrap().falhas.clone()
}

/// Só no debug: o roteiro atalhos pede Ctrl+Alt+<tecla> para o Sistema. Roda fora da
/// thread da janela, porque o plugin registra o atalho pela thread principal.
#[cfg(debug_assertions)]
pub fn teste_definir_sistema(tecla: char) {
    std::thread::spawn(move || {
        if let Some(app) = crate::dock::app() {
            if let Err(motivo) = definir(&app, Acao::Sistema, &format!("Ctrl+Alt+{tecla}"), false) {
                crate::registro::info(&format!("atalho recusado: {motivo}"));
            }
        }
    });
}

#[cfg(test)]
mod testes {
    use super::*;
    use std::cell::RefCell;

    /// O Windows de mentira: as combinações `tomadas` são de outro programa e recusam o registro.
    struct WindowsFalso {
        tomadas: RefCell<Vec<u32>>,
        registrados: RefCell<Vec<u32>>,
    }

    fn id(combinacao: &str) -> u32 {
        Shortcut::from_str(combinacao).unwrap().id()
    }

    impl WindowsFalso {
        fn com_tomadas(tomadas: &[&str]) -> Self {
            WindowsFalso {
                tomadas: RefCell::new(tomadas.iter().map(|t| id(t)).collect()),
                registrados: RefCell::new(Vec::new()),
            }
        }

        fn registrado(&self, combinacao: &str) -> bool {
            self.registrados.borrow().contains(&id(combinacao))
        }
    }

    impl Registro for WindowsFalso {
        fn registrar(&self, atalho: Shortcut) -> Result<(), String> {
            if self.tomadas.borrow().contains(&atalho.id()) {
                return Err("HotKey already registered".to_string());
            }
            self.registrados.borrow_mut().push(atalho.id());
            Ok(())
        }

        fn soltar(&self, atalho: Shortcut) {
            self.registrados.borrow_mut().retain(|r| *r != atalho.id());
        }
    }

    const ESPACO_TOMADO: &str = "O Windows não deixou registrar Ctrl+Alt+Espaço: outro programa já usa essa combinação";

    #[test]
    fn ao_subir_o_atalho_tomado_fica_recusado_com_o_motivo_e_os_outros_valem() {
        let windows = WindowsFalso::com_tomadas(&["Ctrl+Alt+Space"]);
        let mut estado = Estado::default();
        estado.iniciar(&windows, padrao());
        assert_eq!(estado.falhas, BTreeMap::from([(Acao::Captura, ESPACO_TOMADO.to_string())]));
        assert_eq!(estado.atuais()[&Acao::Captura], "Ctrl+Alt+Space");
        assert!(windows.registrado("Ctrl+Alt+N") && windows.registrado("Ctrl+Alt+H"));
        assert!(!windows.registrado("Ctrl+Alt+Space"));
    }

    #[test]
    fn o_recusado_trocado_por_combinacao_livre_registra_e_o_aviso_some() {
        let windows = WindowsFalso::com_tomadas(&["Ctrl+Alt+Space"]);
        let mut estado = Estado::default();
        estado.iniciar(&windows, padrao());
        let atalhos = estado.definir(&windows, Acao::Captura, "Ctrl+Alt+K", false).unwrap();
        assert_eq!(atalhos[&Acao::Captura], "Ctrl+Alt+K");
        assert!(estado.falhas.is_empty());
        assert!(windows.registrado("Ctrl+Alt+K"));
    }

    #[test]
    fn o_recusado_trocado_por_outra_tomada_fica_recusado_de_novo_com_a_nova() {
        let windows = WindowsFalso::com_tomadas(&["Ctrl+Alt+Space", "Ctrl+Alt+J"]);
        let mut estado = Estado::default();
        estado.iniciar(&windows, padrao());
        // Não havia atalho valendo para manter: a combinação nova fica pedida, e o aviso é dela.
        let atalhos = estado.definir(&windows, Acao::Captura, "Ctrl+Alt+J", false).unwrap();
        assert_eq!(atalhos[&Acao::Captura], "Ctrl+Alt+J");
        assert_eq!(
            estado.falhas[&Acao::Captura],
            "O Windows não deixou registrar Ctrl+Alt+J: outro programa já usa essa combinação"
        );
        // O outro programa fechou: pedir a mesma de novo tenta outra vez e o aviso some.
        windows.tomadas.borrow_mut().clear();
        estado.definir(&windows, Acao::Captura, "ctrl+alt+j", false).unwrap();
        assert!(estado.falhas.is_empty());
        assert!(windows.registrado("Ctrl+Alt+J"));
    }

    #[test]
    fn o_atalho_valendo_trocado_por_combinacao_tomada_continua_e_nada_fica_recusado() {
        let windows = WindowsFalso::com_tomadas(&["Ctrl+Alt+J"]);
        let mut estado = Estado::default();
        estado.iniciar(&windows, padrao());
        let antes = estado.clone();
        let erro = estado.definir(&windows, Acao::Privacidade, "Ctrl+Alt+J", false).unwrap_err();
        assert_eq!(erro, "O Windows não deixou registrar Ctrl+Alt+J: outro programa já usa essa combinação");
        assert_eq!(estado, antes);
        assert!(windows.registrado("Ctrl+Alt+H"));
    }

    #[test]
    fn ao_subir_a_combinacao_salva_tomada_vale_sobre_o_padrao_e_fica_recusada() {
        let windows = WindowsFalso::com_tomadas(&["Ctrl+Alt+J"]);
        let mut estado = Estado::default();
        estado.iniciar(&windows, padrao());
        estado.definir(&windows, Acao::Foco, "Ctrl+Alt+J", true).unwrap();
        assert_eq!(estado.atuais()[&Acao::Foco], "Ctrl+Alt+J");
        assert!(estado.falhas[&Acao::Foco].contains("Ctrl+Alt+J"));
        // O padrão solto não fica preso a uma ação que não o usa mais.
        assert!(!windows.registrado("Ctrl+Alt+P"));
    }

    #[test]
    fn o_recusado_sem_atalho_tira_o_aviso() {
        let windows = WindowsFalso::com_tomadas(&["Ctrl+Alt+H"]);
        let mut estado = Estado::default();
        estado.iniciar(&windows, padrao());
        assert!(estado.falhas.contains_key(&Acao::Privacidade));
        let atalhos = estado.definir(&windows, Acao::Privacidade, "", false).unwrap();
        assert_eq!(atalhos[&Acao::Privacidade], "");
        assert!(estado.falhas.is_empty());
    }

    #[test]
    fn o_motivo_diz_espaco_em_portugues_so_na_tecla_espaco() {
        assert_eq!(recusado("Ctrl+Alt+Space"), ESPACO_TOMADO);
        assert!(recusado("Ctrl+Alt+Backspace").contains("Ctrl+Alt+Backspace:"));
    }

    #[test]
    fn padrao_tem_os_cinco_atalhos_do_produto() {
        let p = padrao();
        assert_eq!(p.len(), 5);
        assert_eq!(p[&Acao::Sistema], "Ctrl+Alt+N");
        assert_eq!(p[&Acao::Dock], "Ctrl+Alt+D");
        assert_eq!(p[&Acao::Captura], "Ctrl+Alt+Space");
        assert_eq!(p[&Acao::Foco], "Ctrl+Alt+P");
        assert_eq!(p[&Acao::Privacidade], "Ctrl+Alt+H");
        for (acao, texto) in &p {
            assert!(validar(&p, *acao, texto).is_ok(), "{texto}");
        }
    }

    #[test]
    fn conflito_com_outra_acao_diz_qual() {
        let erro = validar(&padrao(), Acao::Captura, "ctrl+alt+n").unwrap_err();
        assert_eq!(erro, "ctrl+alt+n já é o atalho para abrir o Sistema");
    }

    #[test]
    fn recusa_combinacao_invalida_ou_sem_modificador() {
        assert!(validar(&padrao(), Acao::Dock, "Ctrl+Alt+Nada").unwrap_err().contains("não é um atalho válido"));
        assert!(validar(&padrao(), Acao::Dock, "F5").unwrap_err().contains("precisa de Ctrl"));
    }

    #[test]
    fn o_foco_conflita_com_os_outros_e_avisa_o_servico() {
        let erro = validar(&padrao(), Acao::Foco, "Ctrl+Alt+D").unwrap_err();
        assert_eq!(erro, "Ctrl+Alt+D já é o atalho para mostrar o dock");
        let erro = validar(&padrao(), Acao::Sistema, "ctrl+alt+p").unwrap_err();
        assert_eq!(erro, "ctrl+alt+p já é o atalho para iniciar ou pausar o foco");
        assert_eq!(serde_json::to_value(Acao::Foco).unwrap(), "foco");
        assert_eq!(aviso_do_foco(), serde_json::json!({ "tipo": "foco-alternar" }));
    }

    #[test]
    fn a_privacidade_conflita_com_os_outros_e_avisa_o_servico() {
        let erro = validar(&padrao(), Acao::Privacidade, "Ctrl+Alt+N").unwrap_err();
        assert_eq!(erro, "Ctrl+Alt+N já é o atalho para abrir o Sistema");
        let erro = validar(&padrao(), Acao::Dock, "ctrl+alt+h").unwrap_err();
        assert_eq!(erro, "ctrl+alt+h já é o atalho para ligar ou desligar o modo privacidade");
        assert_eq!(serde_json::to_value(Acao::Privacidade).unwrap(), "privacidade");
        assert_eq!(aviso_da_privacidade(), serde_json::json!({ "tipo": "privacidade-alternar" }));
        let atalhos = sem_atalho(padrao(), Acao::Privacidade);
        assert!(validar(&atalhos, Acao::Sistema, "Ctrl+Alt+H").is_ok());
    }

    #[test]
    fn foco_sem_atalho_libera_a_combinacao_para_os_outros() {
        let atalhos = sem_atalho(padrao(), Acao::Foco);
        assert_eq!(atalhos[&Acao::Foco], "");
        assert!(validar(&atalhos, Acao::Sistema, "Ctrl+Alt+P").is_ok());
        // O vazio não é uma combinação que outro atalho possa repetir.
        assert!(validar(&atalhos, Acao::Dock, "").is_err());
    }
}
