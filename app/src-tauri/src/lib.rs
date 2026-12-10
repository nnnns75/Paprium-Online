//! Paprium Online : l'appli. Elle garde le nœud Tailscale (pap-tailnet) en vie, construit le jeu à partir de la ROM du joueur
//! (comme le launcher officiel de Paprium PC : pc_boot_image, traducteur Python, TinyCC) et lance pc_port, seul ou en ligne.
//! Le lobby lui-même (WebSocket ws://127.0.0.1:8775) est parlé par l'interface.

use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

const CONTROL: &str = "127.0.0.1:8774";
const EXE: &str = if cfg!(windows) { ".exe" } else { "" };
const GAME_LIB: &str = if cfg!(windows) { "pc_game.dll" } else { "pc_game.so" };

#[derive(Default)]
struct App {
    data: PathBuf,
    kit: Option<PathBuf>,
    tailnet: Mutex<Option<(Child, ChildStdin)>>,
    tailnet_found: Mutex<bool>,
    game: Arc<Mutex<Option<Child>>>,
    building: Mutex<bool>,
}

/// Le dossier du jeu livré avec l'appli (pc_port, outils de construction) : à côté du programme (Windows), dans l'AppImage
/// (usr/lib/Paprium Online/jeu) ou donné par PAPON_KIT.
fn find_kit() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("PAPON_KIT") {
        return Some(PathBuf::from(p));
    }
    let dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    [dir.join("jeu"), dir.join("../lib/Paprium Online/jeu")]
        .into_iter()
        .find(|p| p.join(format!("pc_port{EXE}")).is_file())
}

fn tailnet_program() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("PAPON_TAILNET") {
        return Some(PathBuf::from(p));
    }
    let name = format!("pap-tailnet{EXE}");
    let dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    [dir.join(&name), dir.join("../lib/Paprium Online").join(&name)].into_iter().find(|p| p.is_file())
}

/// Une commande pour un programme du jeu : sans fenêtre de console sous Windows ; sous Linux, sans l'environnement de
/// l'AppImage (ses bibliothèques GTK ne regardent ni Python, ni TinyCC, ni pc_port).
fn command(program: &Path) -> Command {
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    #[cfg(not(windows))]
    for k in ["LD_LIBRARY_PATH", "LD_PRELOAD", "GTK_PATH", "GTK_EXE_PREFIX", "GTK_DATA_PREFIX", "GTK_IM_MODULE_FILE", "GDK_PIXBUF_MODULE_FILE",
        "GIO_MODULE_DIR", "GSETTINGS_SCHEMA_DIR", "PYTHONHOME", "PYTHONPATH", "APPDIR", "APPIMAGE", "OWD", "ARGV0"] {
        c.env_remove(k);
    }
    c
}

fn tailnet_http(method: &str, path: &str, body: &str) -> std::io::Result<(u16, String)> {
    let mut s = TcpStream::connect_timeout(&CONTROL.parse().unwrap(), Duration::from_millis(500))?;
    s.set_read_timeout(Some(Duration::from_secs(2)))?;
    write!(s, "{method} {path} HTTP/1.0\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len())?;
    let mut out = String::new();
    s.read_to_string(&mut out)?;
    let code = out.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
    let body = out.split_once("\r\n\r\n").map(|x| x.1.to_string()).unwrap_or_default();
    Ok((code, body))
}

impl App {
    fn start_tailnet(&self) {
        let Some(exe) = tailnet_program() else { return };
        *self.tailnet_found.lock().unwrap() = true;
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0);
        let mut cmd = command(&exe);
        cmd.arg("--state")
            .arg(self.data.join("tailnet"))
            .arg("--hostname")
            .arg(format!("pap-{:06x}", (nanos ^ std::process::id()) & 0xffffff))
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        if let Ok(mut child) = cmd.spawn() {
            if let Some(stdin) = child.stdin.take() {
                *self.tailnet.lock().unwrap() = Some((child, stdin));
            }
        }
    }
    fn stop_tailnet(&self) {
        if let Some((mut child, stdin)) = self.tailnet.lock().unwrap().take() {
            drop(stdin);
            let _ = child.kill();
        }
    }
    fn rom(&self) -> PathBuf {
        self.data.join("rom").join("paprium.bin")
    }
    fn game_lib(&self) -> PathBuf {
        self.data.join("my_copy").join(GAME_LIB)
    }
    fn kit(&self) -> Result<&PathBuf, String> {
        self.kit.as_ref().ok_or_else(|| "Le dossier « jeu » livré avec l'appli est introuvable : réinstallez Paprium Online.".to_string())
    }
}

fn sha256_file(p: &Path) -> Result<String, String> {
    let b = std::fs::read(p).map_err(|e| format!("{}: {e}", p.display()))?;
    Ok(Sha256::digest(&b).iter().map(|x| format!("{x:02x}")).collect())
}

fn read_json(p: &Path) -> Value {
    std::fs::read_to_string(p).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null)
}

// ---------------------------------------------------------------- commandes

#[tauri::command]
fn info(app: State<App>) -> Value {
    let rec = read_json(&app.data.join("my_copy").join("build.json"));
    json!({
        "data": app.data, "kit": app.kit, "os": std::env::consts::OS, "version": env!("CARGO_PKG_VERSION"),
        "rom": app.rom().is_file(), "built": app.game_lib().is_file() && rec.is_object(), "record": rec,
        "building": *app.building.lock().unwrap(), "playing": app.game.lock().unwrap().is_some(),
    })
}

#[tauri::command]
fn tailnet_status(app: State<App>) -> Value {
    match tailnet_http("GET", "/status", "") {
        Ok((200, body)) => serde_json::from_str(&body).unwrap_or_else(|_| json!({"state": "error", "error": "réponse illisible"})),
        Ok((code, _)) => json!({"state": "error", "error": format!("pap-tailnet a répondu {code}")}),
        Err(_) if !*app.tailnet_found.lock().unwrap() => json!({"state": "missing", "error": "pap-tailnet n'est pas livré avec l'appli"}),
        Err(_) => json!({"state": "starting"}),
    }
}

#[tauri::command]
fn set_peers(ips: Vec<String>) -> Result<(), String> {
    match tailnet_http("POST", "/peers", &json!({ "ips": ips }).to_string()) {
        Ok((204, _)) => Ok(()),
        Ok((code, body)) => Err(format!("pap-tailnet a refusé les joueurs ({code}) : {}", body.trim())),
        Err(e) => Err(format!("pap-tailnet injoignable : {e}")),
    }
}

/// Construit le jeu à partir de la ROM `path` (copiée dans le dossier de l'appli). Avance par l'évènement « build ».
#[tauri::command]
fn build_game(handle: AppHandle, app: State<App>, path: String) -> Result<(), String> {
    let kit = app.kit()?.clone();
    {
        let mut b = app.building.lock().unwrap();
        if *b {
            return Err("Une construction est déjà en cours".into());
        }
        *b = true;
    }
    let data = app.data.clone();
    std::thread::spawn(move || {
        let say = |step: &str, pct: u32, text: &str| {
            let _ = handle.emit("build", json!({ "step": step, "pct": pct, "text": text }));
        };
        let r = build(&kit, &data, Path::new(&path), &say);
        *handle.state::<App>().building.lock().unwrap() = false;
        match r {
            Ok(()) => say("done", 100, "Jeu construit"),
            Err(e) => say("error", 0, &e),
        }
    });
    Ok(())
}

fn run_logged(mut c: Command, log: &mut std::fs::File, what: &str, mut each: impl FnMut(&str)) -> Result<(), String> {
    c.stdout(Stdio::piped()).stderr(Stdio::piped()).stdin(Stdio::null());
    let mut child = c.spawn().map_err(|e| format!("{what} n'a pas pu démarrer : {e}"))?;
    let err = child.stderr.take().unwrap();
    let errt = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = BufReader::new(err).read_to_string(&mut s);
        s
    });
    let mut last = String::new();
    for line in BufReader::new(child.stdout.take().unwrap()).lines().map_while(Result::ok) {
        let _ = writeln!(log, "{line}");
        each(&line);
        last = line;
    }
    let st = child.wait().map_err(|e| e.to_string())?;
    let errs = errt.join().unwrap_or_default();
    let _ = write!(log, "{errs}");
    if !st.success() {
        let tail: Vec<&str> = errs.lines().rev().take(4).collect();
        let tail = if tail.is_empty() { last } else { tail.into_iter().rev().collect::<Vec<_>>().join(" / ") };
        return Err(format!("{what} a échoué ({st}) : {tail}"));
    }
    Ok(())
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let t = to.join(e.file_name());
        if e.file_type()?.is_dir() {
            copy_dir(&e.path(), &t)?;
        } else {
            std::fs::copy(e.path(), t)?;
        }
    }
    Ok(())
}

fn build(kit: &Path, data: &Path, src: &Path, say: &dyn Fn(&str, u32, &str)) -> Result<(), String> {
    let tools = kit.join("tools");
    let rules = read_json(&tools.join("rules.json"));
    say("check", 2, "Vérification de la ROM");
    let sha = sha256_file(src)?;
    if let Some(want) = rules.get("rom_sha256").and_then(|v| v.as_str()) {
        if !sha.eq_ignore_ascii_case(want) {
            return Err("Ce fichier n'est pas la ROM de Paprium attendue par Paprium PC 0.1.0 (empreinte SHA-256 différente).".into());
        }
    }
    let rom_dir = data.join("rom");
    std::fs::create_dir_all(&rom_dir).map_err(|e| e.to_string())?;
    let rom = rom_dir.join("paprium.bin");
    if src.canonicalize().ok() != rom.canonicalize().ok() {
        std::fs::copy(src, &rom).map_err(|e| format!("copie de la ROM : {e}"))?;
    }
    let work = data.join("build");
    let _ = std::fs::remove_dir_all(&work);
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let mut log = std::fs::File::create(data.join("build.log")).map_err(|e| e.to_string())?;

    say("boot", 5, "Lecture du démarrage de la cartouche");
    let mut c = command(&tools.join(format!("pc_boot_image{EXE}")));
    c.current_dir(&work).arg(&rom).arg("boot_image.json");
    run_logged(c, &mut log, "pc_boot_image", |_| {})?;

    say("translate", 8, "Traduction du jeu (68000 → C)");
    let mut c = if cfg!(windows) { command(&tools.join("python").join("python.exe")) } else { command(Path::new("python3")) };
    c.current_dir(&work).args(["-I", "-B", "-X", "utf8"]).arg(tools.join("translator").join("pl_translate.py"))
        .arg("--rules").arg(tools.join("rules.json")).arg("--rom").arg(&rom).args(["--boot", "boot_image.json", "--out", "tr"]);
    run_logged(c, &mut log, "Le traducteur (Python)", |line| {
        if let Some(rest) = line.strip_prefix("PROGRESS ") {
            let mut it = rest.splitn(2, ' ');
            let p: u32 = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
            say("translate", 8 + p * 72 / 100, it.next().unwrap_or(""));
        }
    })
    .map_err(|e| if !cfg!(windows) && e.contains("démarrer") { "Python 3 est introuvable : installez python3 (SteamOS l'a déjà).".into() } else { e })?;

    say("compile", 82, "Compilation (TinyCC)");
    let gen = work.join("tr").join("gen");
    for f in std::fs::read_dir(tools.join("rt")).map_err(|e| e.to_string())? {
        let f = f.map_err(|e| e.to_string())?;
        std::fs::copy(f.path(), gen.join(f.file_name())).map_err(|e| e.to_string())?;
    }
    // TinyCC reçoit ses fichiers par un chemin relatif en ASCII : copiés dans le dossier de construction.
    copy_dir(&tools.join("tcc").join("include"), &work.join("tcc").join("include")).map_err(|e| e.to_string())?;
    copy_dir(&tools.join("tcc").join("lib"), &work.join("tcc").join("lib")).map_err(|e| e.to_string())?;
    let mut names: Vec<String> = std::fs::read_dir(&gen).map_err(|e| e.to_string())?
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| n.starts_with("gen_") && n.ends_with(".c"))
        .collect();
    names.sort();
    if names.is_empty() {
        return Err("La traduction n'a écrit aucun code.".into());
    }
    let sep = std::path::MAIN_SEPARATOR;
    let mut c = command(&tools.join("tcc").join(format!("tcc{EXE}")));
    c.current_dir(&gen).arg(format!("-B..{sep}..{sep}tcc")).args(["-shared", "-w", "-DPT_PC_BUILD", "-DPT_GAME_DLL", "-I."]);
    if cfg!(windows) {
        c.arg("-o").arg(format!("..{sep}..{sep}{GAME_LIB}")).args(&names).args(["pc_game_exports.c", "pc_port_import.def"]);
    } else {
        c.args(["-nostdlib", "-fPIC", "-D__declspec(x)=", "-I../../tcc/include", "-o", "../../pc_game.so"]).args(&names)
            .args(["pc_game_exports.c", "../../tcc/lib/libtcc1.a"]);
    }
    run_logged(c, &mut log, "TinyCC", |_| {})?;

    say("finish", 97, "Installation");
    let mine = data.join("my_copy");
    std::fs::create_dir_all(&mine).map_err(|e| e.to_string())?;
    std::fs::copy(work.join(GAME_LIB), mine.join(GAME_LIB)).map_err(|e| e.to_string())?;
    let rec = json!({ "rom_sha256": sha, "image": rules.get("image_check"), "game_sha256": sha256_file(&mine.join(GAME_LIB))?,
        "app": env!("CARGO_PKG_VERSION") });
    std::fs::write(mine.join("build.json"), serde_json::to_string_pretty(&rec).unwrap()).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_dir_all(&work);
    Ok(())
}

#[derive(Deserialize)]
struct Net {
    mode: String, // host | join
    slot: u32,
    players: u32,
    delay: u32,
    #[serde(rename = "match")]
    match_id: u64,
    names: Vec<String>,
    gamemode: String,
}

/// Lance le jeu (seul si `net` est absent). Lignes de sortie : évènement « game » ; fin : « game_exit » { code }.
#[tauri::command]
fn launch(handle: AppHandle, app: State<App>, net: Option<Net>) -> Result<(), String> {
    let kit = app.kit()?.clone();
    if !app.game_lib().is_file() {
        return Err("Le jeu n'est pas encore construit : importez votre ROM d'abord.".into());
    }
    if app.game.lock().unwrap().is_some() {
        return Err("Le jeu est déjà lancé".into());
    }
    let cfg = app.data.join("paprium_pc.cfg");
    if !cfg.is_file() {
        std::fs::write(&cfg, "").map_err(|e| e.to_string())?;
    }
    // Sur Linux (Steam Deck), Steam envoie aussi Échap quand on appuie sur ≡ : sans touche « quitter », ≡ reste le Start du jeu.
    // (La fenêtre se ferme toujours par sa croix ; l'écran des commandes, F4, permet de choisir une autre touche.)
    if cfg!(target_os = "linux") {
        let text = std::fs::read_to_string(&cfg).unwrap_or_default();
        if !text.lines().any(|l| l.trim_start().starts_with("key_quit=")) {
            let sep = if text.is_empty() || text.ends_with('\n') { "" } else { "\n" };
            std::fs::write(&cfg, format!("{text}{sep}key_quit=\n")).map_err(|e| e.to_string())?;
        }
    }
    let mut env: Vec<(String, String)> = vec![];
    if let Some(n) = &net {
        if !(n.mode == "host" || n.mode == "join") || !(2..=3).contains(&n.players) || n.slot >= n.players {
            return Err("Paramètres de partie invalides".into());
        }
        let clean: Vec<String> = n.names.iter().map(|s| s.chars().filter(|c| *c != ',').take(24).collect()).collect();
        env.extend([
            ("PAPNET_MODE".into(), n.mode.clone()),
            ("PAPNET_PLAYERS".into(), n.players.to_string()),
            ("PAPNET_SLOT".into(), n.slot.to_string()),
            ("PAPNET_DELAY".into(), n.delay.clamp(1, 15).to_string()),
            ("PAPNET_MATCH".into(), (n.match_id & 0xffff_ffff).to_string()),
            ("PAPNET_NAMES".into(), clean.join(",")),
            ("PAPNET_PORT".into(), "7210".into()),
            ("PAPNET_GAMEMODE".into(), n.gamemode.clone()),
        ]);
        if n.mode == "join" {
            env.push(("PAPNET_HOST".into(), "127.0.0.1:7211".into()));
        }
    }
    let solo = net.is_none();
    let (rom, lib, data, slot) = (app.rom(), app.game_lib(), app.data.clone(), app.game.clone());
    let start = move |interp: bool| -> Result<Child, String> {
        let mut c = command(&kit.join(format!("pc_port{EXE}")));
        c.current_dir(&data).arg("--rom").arg(&rom).arg("--config").arg(data.join("paprium_pc.cfg")).arg("--from-launcher");
        if interp {
            c.arg("--interpreter");
        } else {
            c.arg("--game-dll").arg(&lib);
        }
        c.envs(env.iter().cloned()).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        c.spawn().map_err(|e| format!("pc_port n'a pas pu démarrer : {e}"))
    };
    let child = start(false)?;
    *slot.lock().unwrap() = Some(child);
    std::thread::spawn(move || {
        let mut interp = false;
        loop {
            let (out, err) = {
                let mut g = slot.lock().unwrap();
                let c = g.as_mut().unwrap();
                (c.stdout.take(), c.stderr.take())
            };
            let h2 = handle.clone();
            let et = err.map(|e| std::thread::spawn(move || {
                for l in BufReader::new(e).lines().map_while(Result::ok) {
                    let _ = h2.emit("game", json!({ "line": l, "err": true }));
                }
            }));
            if let Some(o) = out {
                for l in BufReader::new(o).lines().map_while(Result::ok) {
                    let _ = handle.emit("game", json!({ "line": l }));
                }
            }
            if let Some(t) = et {
                let _ = t.join();
            }
            let code = loop {
                let mut g = slot.lock().unwrap();
                match g.as_mut().map(|c| c.try_wait()) {
                    Some(Ok(Some(st))) => break st.code().unwrap_or(-1),
                    Some(Ok(None)) => {}
                    _ => break -1,
                }
                drop(g);
                std::thread::sleep(Duration::from_millis(50));
            };
            // 6 : la bibliothèque du jeu n'a pas pu être chargée → l'interpréteur ; 8 : Soft Reset (seul)
            let again = (code == 6 && !interp) || (code == 8 && solo);
            if code == 6 {
                interp = true;
                let _ = handle.emit("game", json!({ "line": "[papon] la bibliothèque du jeu n'a pas pu être chargée : jeu par l'interpréteur" }));
            }
            if again {
                match start(interp) {
                    Ok(c) => {
                        *slot.lock().unwrap() = Some(c);
                        continue;
                    }
                    Err(e) => {
                        let _ = handle.emit("game", json!({ "line": e, "err": true }));
                    }
                }
            }
            *slot.lock().unwrap() = None;
            let _ = handle.emit("game_exit", json!({ "code": code }));
            break;
        }
    });
    Ok(())
}

#[tauri::command]
fn stop_game(app: State<App>) {
    if let Some(c) = app.game.lock().unwrap().as_mut() {
        let _ = c.kill();
    }
}

#[tauri::command]
fn build_log(app: State<App>) -> String {
    std::fs::read_to_string(app.data.join("build.log")).unwrap_or_default()
}

/// Le dossier de l'appli sans Tauri (celui de app_local_data_dir) : pour la ligne de commande.
fn data_dir_cli() -> PathBuf {
    let base = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
    };
    base.unwrap_or_else(|| PathBuf::from(".")).join("io.github.paprium-online")
}

pub fn run() {
    // paprium-online --build-rom ROM : construit le jeu sans fenêtre (comme le bouton « Importer ma ROM »).
    let args: Vec<String> = std::env::args().collect();
    if args.len() == 3 && args[1] == "--build-rom" {
        let Some(kit) = find_kit() else {
            eprintln!("dossier « jeu » introuvable");
            std::process::exit(2)
        };
        let data = data_dir_cli();
        let _ = std::fs::create_dir_all(&data);
        let r = build(&kit, &data, Path::new(&args[2]), &|step, pct, text| println!("{pct:3}% {step} {text}"));
        match r {
            Ok(()) => println!("jeu construit : {}", data.join("my_copy").join(GAME_LIB).display()),
            Err(e) => {
                eprintln!("échec : {e}");
                std::process::exit(1)
            }
        }
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|a| {
            let data = a.path().app_local_data_dir().unwrap_or_else(|_| PathBuf::from("."));
            let _ = std::fs::create_dir_all(&data);
            let app = App { data, kit: find_kit(), ..Default::default() };
            app.start_tailnet();
            a.manage(app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![info, tailnet_status, set_peers, build_game, launch, stop_game, build_log])
        .build(tauri::generate_context!())
        .expect("Paprium Online n'a pas pu démarrer")
        .run(|h, e| {
            if let tauri::RunEvent::Exit = e {
                let app = h.state::<App>();
                app.stop_tailnet();
                let mut g = app.game.lock().unwrap();
                if let Some(c) = g.as_mut() {
                    let _ = c.kill();
                }
            }
        });
}
