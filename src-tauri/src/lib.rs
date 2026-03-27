use std::sync::{Arc, Mutex};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};
use std::io::{Cursor, Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use serde::{Serialize, Deserialize};
use walkdir::WalkDir;
use rodio::{Decoder, OutputStream, Sink};
use std::fs::File;
use lofty::prelude::*;
use lofty::probe::Probe;
// lofty::tag::ItemValue removed
// use id3 removed
// sha2 removed
// tauri::Manager removed

// ─── Types ────────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Track {
    pub path: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub duration: Option<u64>,
}

enum AudioCmd {
    Play(String),
    TogglePause,
    SetVolume(f32),
    Seek(u64),
}

// Represents whichever backend is currently active
enum ActivePlayer {
    // rodio Sink — for MP3, FLAC, WAV, OGG
    Sink(Sink),
    // cvlc child process — for M4A and anything symphonia can't handle
    Vlc {
        child:      Child,
        stdin:      ChildStdin,
        start_pos:  u64,
        started_at: Instant,
        paused_at:  Option<Instant>,
    },
}

// ─── App State ────────────────────────────────────────────────────────────────

pub struct AppState {
    sender:       Mutex<mpsc::Sender<AudioCmd>>,
    position_secs: Arc<Mutex<u64>>,
    is_playing:    Arc<Mutex<bool>>,
}

impl AppState {
    fn new() -> Self {
        let (tx, rx) = mpsc::channel::<AudioCmd>();
        let position_secs = Arc::new(Mutex::new(0u64));
        let is_playing    = Arc::new(Mutex::new(false));

        let pos_clone     = Arc::clone(&position_secs);
        let playing_clone = Arc::clone(&is_playing);

        thread::spawn(move || {
            // rodio output — owned here, never crosses threads
            let (_stream, stream_handle) = match OutputStream::try_default() {
                Ok(p) => p,
                Err(e) => { eprintln!("Audio init failed: {}", e); return; }
            };

            let mut player: Option<ActivePlayer> = None;
            let mut current_volume: f32 = 0.8;

            loop {
                match rx.recv_timeout(Duration::from_millis(200)) {

                    // ── Play ─────────────────────────────────────────────────
                    Ok(AudioCmd::Play(path)) => {
                        // Tear down whatever was playing
                        stop_player(player.take(), &playing_clone, &pos_clone);

                        let ext = std::path::Path::new(&path)
                            .extension()
                            .and_then(|e| e.to_str())
                            .unwrap_or("")
                            .to_lowercase();

                        // Try rodio for non-M4A formats first
                        let use_vlc = ext == "m4a";

                        if !use_vlc {
                            // Load file into memory so symphonia can seek freely
                            let bytes = match File::open(&path).and_then(|mut f| {
                                let mut b = Vec::new();
                                f.read_to_end(&mut b)?;
                                Ok(b)
                            }) {
                                Ok(b)  => b,
                                Err(e) => { eprintln!("Read error: {}", e); continue; }
                            };

                            let decode_result = std::panic::catch_unwind(
                                std::panic::AssertUnwindSafe(|| Decoder::new(Cursor::new(bytes)))
                            );

                            match decode_result {
                                Ok(Ok(source)) => {
                                    match Sink::try_new(&stream_handle) {
                                        Ok(sink) => {
                                            sink.set_volume(current_volume);
                                            sink.append(source);
                                            sink.play();
                                            *pos_clone.lock().unwrap()     = 0;
                                            *playing_clone.lock().unwrap() = true;
                                            player = Some(ActivePlayer::Sink(sink));
                                            continue;
                                        }
                                        Err(e) => eprintln!("Sink error: {}", e),
                                    }
                                }
                                Ok(Err(e)) => eprintln!("Decode error {}: {}", path, e),
                                Err(_)     => eprintln!("Rodio panic on {}, trying cvlc…", path),
                            }
                        }

                        // Fall back to cvlc
                        match spawn_vlc(&path, 0, current_volume) {
                            Ok((child, stdin)) => {
                                *pos_clone.lock().unwrap()     = 0;
                                *playing_clone.lock().unwrap() = true;
                                player = Some(ActivePlayer::Vlc {
                                    child,
                                    stdin,
                                    start_pos:  0,
                                    started_at: Instant::now(),
                                    paused_at:  None,
                                });
                            }
                            Err(e) => {
                                eprintln!("cvlc spawn failed: {}", e);
                                *playing_clone.lock().unwrap() = false;
                            }
                        }
                    }

                    // ── Toggle Pause ──────────────────────────────────────────
                    Ok(AudioCmd::TogglePause) => {
                        match player.as_mut() {
                            Some(ActivePlayer::Sink(s)) => {
                                if s.is_paused() {
                                    s.play();
                                    *playing_clone.lock().unwrap() = true;
                                } else {
                                    s.pause();
                                    *playing_clone.lock().unwrap() = false;
                                }
                            }
                            Some(ActivePlayer::Vlc { stdin, started_at, paused_at, .. }) => {
                                let _ = writeln!(stdin, "pause");
                                let _ = stdin.flush();

                                if paused_at.is_some() {
                                    let elapsed = paused_at.unwrap().elapsed();
                                    *started_at = *started_at + elapsed;
                                    *paused_at  = None;
                                    *playing_clone.lock().unwrap() = true;
                                } else {
                                    *paused_at = Some(Instant::now());
                                    *playing_clone.lock().unwrap() = false;
                                }
                            }
                            None => {}
                        }
                    }

                    // ── Volume ────────────────────────────────────────────────
                    Ok(AudioCmd::SetVolume(v)) => {
                        current_volume = v;
                        if let Some(ActivePlayer::Sink(s)) = player.as_ref() {
                            s.set_volume(v);
                        } else if let Some(ActivePlayer::Vlc { stdin, .. }) = player.as_mut() {
                            // VLC volume is 0-512, where 256 is 100%
                            let vlc_vol = (v * 256.0) as i32;
                            let _ = writeln!(stdin, "volume {}", vlc_vol);
                            let _ = stdin.flush();
                        }
                    }

                    // ── Seek ──────────────────────────────────────────────────
                    Ok(AudioCmd::Seek(secs)) => {
                        match player.as_mut() {
                            Some(ActivePlayer::Sink(s)) => {
                                match s.try_seek(Duration::from_secs(secs)) {
                                    Ok(_)  => println!("Rodio seek to {}s successful", secs),
                                    Err(e) => eprintln!("Rodio seek to {}s failed: {:?}", secs, e),
                                }
                                *pos_clone.lock().unwrap() = secs;
                            }
                            Some(ActivePlayer::Vlc { stdin, start_pos, started_at, paused_at, .. }) => {
                                let _ = writeln!(stdin, "seek {}", secs);
                                let _ = stdin.flush();

                                *start_pos  = secs;
                                *started_at = Instant::now();
                                if paused_at.is_some() {
                                    // If we are paused, the new "started_at" should be now, 
                                    // and we stay paused at now.
                                    *paused_at = Some(Instant::now());
                                }
                                *pos_clone.lock().unwrap() = secs;
                            }
                            None => {}
                        }
                    }

                    // ── Timeout — update position ─────────────────────────────
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        match player.as_mut() {
                            Some(ActivePlayer::Sink(s)) => {
                                if s.empty() {
                                    *playing_clone.lock().unwrap() = false;
                                    *pos_clone.lock().unwrap()     = 0;
                                } else {
                                    *pos_clone.lock().unwrap()     = s.get_pos().as_secs();
                                    *playing_clone.lock().unwrap() = !s.is_paused();
                                }
                            }
                            Some(ActivePlayer::Vlc { child, start_pos, started_at, paused_at, .. }) => {
                                // Update position estimate
                                if paused_at.is_none() {
                                    *pos_clone.lock().unwrap() =
                                        *start_pos + started_at.elapsed().as_secs();
                                }
                                // Check if process exited
                                if let Ok(Some(_)) = child.try_wait() {
                                    *playing_clone.lock().unwrap() = false;
                                    *pos_clone.lock().unwrap()     = 0;
                                    player = None;
                                }
                            }
                            None => {}
                        }
                    }

                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
        });

        AppState {
            sender: Mutex::new(tx),
            position_secs,
            is_playing,
        }
    }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

fn spawn_vlc(path: &str, start_secs: u64, volume: f32) -> Result<(Child, ChildStdin), std::io::Error> {
    // VLC volume is 0-512, where 256 is 100%
    let vlc_vol = (volume * 256.0) as i32;

    let mut child = Command::new("cvlc")
        .args([
            "--no-video",
            "--play-and-exit",
            "--intf", "dummy",
            "--extraintf", "rc", // enable remote control via stdin
            &format!("--start-time={}", start_secs),
            path,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;

    let mut stdin = child.stdin.take().ok_or_else(|| std::io::Error::new(std::io::ErrorKind::Other, "Failed to open stdin"))?;

    // Set initial volume
    let _ = writeln!(stdin, "volume {}", vlc_vol);
    let _ = stdin.flush();

    Ok((child, stdin))
}

fn stop_player(
    player: Option<ActivePlayer>,
    playing: &Arc<Mutex<bool>>,
    pos:     &Arc<Mutex<u64>>,
) {
    if let Some(ActivePlayer::Vlc { mut child, .. }) = player {
        let _ = child.kill();
        let _ = child.wait();
    }
    // Sink is dropped automatically which stops playback
    *playing.lock().unwrap() = false;
    *pos.lock().unwrap()     = 0;
}

// ─── Tauri Commands ───────────────────────────────────────────────────────────

fn send(state: &AppState, cmd: AudioCmd) -> Result<(), String> {
    state.sender.lock().map_err(|_| "lock error".to_string())?
        .send(cmd).map_err(|e| e.to_string())
}

#[tauri::command]
fn scan_library(path: String) -> Vec<Track> {
    let mut tracks = Vec::new();
    for entry in WalkDir::new(&path).into_iter().filter_map(|e| e.ok()) {
        let p = entry.path();
        if !p.is_file() { continue; }
        let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
        if !matches!(ext.as_str(), "mp3" | "m4a" | "flac" | "wav" | "ogg") { continue; }

        let mut track = Track {
            path: p.to_string_lossy().to_string(),
            title: None, artist: None, album: None,
            duration: None,
        };

        // --- Robust Metadata Extraction ---
        if let Ok(probe) = Probe::open(p) {
            match probe.read() {
                Ok(tagged) => {
                    track.duration = Some(tagged.properties().duration().as_secs());
                    for tag in tagged.tags() {
                        if track.title.is_none()  { if let Some(v) = tag.title()  { track.title  = Some(v.to_string()); } }
                        if track.artist.is_none() { if let Some(v) = tag.artist() { track.artist = Some(v.to_string()); } }
                        if track.album.is_none()  { if let Some(v) = tag.album()  { track.album  = Some(v.to_string()); } }
                    }
                }
                Err(e) => {
                    eprintln!("[SCAN] lofty read error for {}: {}. Trying ffprobe fallback...", p.display(), e);
                    // Fallback: Use ffprobe if lofty fails (extremely robust for messy M4A)
                    if let Some(d) = get_duration_ffprobe(p.to_str().unwrap_or("")) {
                        track.duration = Some(d);
                        eprintln!("[SCAN] ffprobe fallback success for {}: {}s", p.display(), d);
                    }
                }
            }
        }

        if track.title.is_none() {
            track.title = p.file_stem().and_then(|s| s.to_str()).map(|s| s.to_string());
        }
        tracks.push(track);
    }
    tracks
}

#[tauri::command]
fn scan_images(path: String) -> Vec<String> {
    let mut images = Vec::new();
    for entry in WalkDir::new(&path).into_iter().filter_map(|e| e.ok()) {
        let p = entry.path();
        if !p.is_file() { continue; }
        let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
        if !matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp") { continue; }
        images.push(p.to_string_lossy().to_string());
    }
    images
}

// ... cover art logic removed as per user request ...

#[tauri::command]
fn play_track(state: tauri::State<'_, AppState>, path: String) -> Result<(), String> {
    send(&state, AudioCmd::Play(path))
}

#[tauri::command]
fn toggle_playback(state: tauri::State<'_, AppState>) -> Result<bool, String> {
    send(&state, AudioCmd::TogglePause)?;
    thread::sleep(Duration::from_millis(60));
    Ok(*state.is_playing.lock().map_err(|_| "lock".to_string())?)
}

#[tauri::command]
fn set_volume(state: tauri::State<'_, AppState>, volume: f32) -> Result<(), String> {
    send(&state, AudioCmd::SetVolume(volume))
}

#[tauri::command]
fn get_playback_position(state: tauri::State<'_, AppState>) -> Result<u64, String> {
    Ok(*state.position_secs.lock().map_err(|_| "lock".to_string())?)
}

#[tauri::command]
fn get_is_playing(state: tauri::State<'_, AppState>) -> Result<bool, String> {
    Ok(*state.is_playing.lock().map_err(|_| "lock".to_string())?)
}

#[tauri::command]
fn seek(state: tauri::State<'_, AppState>, seconds: u64) -> Result<(), String> {
    send(&state, AudioCmd::Seek(seconds))
}

fn get_duration_ffprobe(path: &str) -> Option<u64> {
    let output = Command::new("ffprobe")
        .args([
            "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            path,
        ])
        .output()
        .ok()?;

    if output.status.success() {
        let s = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if let Ok(f) = s.parse::<f64>() {
            return Some(f as u64);
        }
    }
    None
}

// ─── Entry ────────────────────────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::new())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            scan_library,
            play_track,
            toggle_playback,
            set_volume,
            get_playback_position,
            get_is_playing,
            seek,
            scan_images
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
