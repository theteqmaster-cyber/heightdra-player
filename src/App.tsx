import { useState, useEffect, useRef, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Play, Pause, SkipBack, SkipForward, Volume2, VolumeX, Search,
  FolderPlus, Music, Heart, LayoutGrid, ListMusic, User,
  Disc, Clock, MoreHorizontal, Shuffle, Repeat, Repeat1, History
} from "lucide-react";
import "./App.css";

interface Track {
  path: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
}

type RepeatMode = "none" | "all" | "one";

function fmt(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export default function App() {
  const [tracks,        setTracks]        = useState<Track[]>([]);
  const [current,       setCurrent]       = useState<Track | null>(null);
  const [isPlaying,     setIsPlaying]     = useState(false);
  const [position,      setPosition]      = useState(0);
  const [volume,        setVolume]        = useState(0.8);
  const [activeTab,     setActiveTab]     = useState("discover");
  const [search,        setSearch]        = useState("");
  const [isLoading,     setIsLoading]     = useState(false);
  const [isMuted,       setIsMuted]       = useState(false);
  const [repeatMode,    setRepeatMode]    = useState<RepeatMode>("none");
  const [shuffleOn,     setShuffleOn]     = useState(false);
  const [recentlyPlayed, setRecentlyPlayed] = useState<Track[]>([]);
  const prevVolRef = useRef(0.8);

  // ── Polling loop ──
  useEffect(() => {
    const id = setInterval(async () => {
      try {
        const [pos, playing] = await Promise.all([
          invoke<number>("get_playback_position"),
          invoke<boolean>("get_is_playing"),
        ]);
        setPosition(pos);

        // Auto-advance when track ends
        if (playing === false && isPlaying && current) {
          const dur = current.duration ?? 0;
          if (pos >= dur - 1 && dur > 0) {
            handleTrackEnd();
          }
        }
        setIsPlaying(playing);
      } catch { /* audio not started yet */ }
    }, 500);
    return () => clearInterval(id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, current, repeatMode, shuffleOn, tracks]);

  const addToRecent = useCallback((track: Track) => {
    setRecentlyPlayed(prev => {
      const filtered = prev.filter(t => t.path !== track.path);
      return [track, ...filtered].slice(0, 20); // keep last 20
    });
  }, []);

  const playTrack = useCallback(async (track: Track) => {
    try {
      await invoke("play_track", { path: track.path });
      setCurrent(track);
      setIsPlaying(true);
      setPosition(0);
      addToRecent(track);
    } catch (e) { console.error("Play error:", e); }
  }, [addToRecent]);

  const handleTrackEnd = useCallback(() => {
    if (!current || tracks.length === 0) return;
    if (repeatMode === "one") {
      // Replay same track
      playTrack(current);
      return;
    }
    // Pick next
    const currentIndex = tracks.findIndex(t => t.path === current.path);
    let nextIndex: number;
    if (shuffleOn) {
      do { nextIndex = Math.floor(Math.random() * tracks.length); }
      while (tracks.length > 1 && nextIndex === currentIndex);
    } else {
      nextIndex = (currentIndex + 1) % tracks.length;
      if (nextIndex === 0 && repeatMode === "none") return; // stop at end
    }
    playTrack(tracks[nextIndex]);
  }, [current, tracks, repeatMode, shuffleOn, playTrack]);

  const skip = useCallback((dir: 1 | -1) => {
    if (!current || tracks.length === 0) return;
    const i = tracks.findIndex(t => t.path === current.path);
    let next: number;
    if (shuffleOn && dir === 1) {
      do { next = Math.floor(Math.random() * tracks.length); }
      while (tracks.length > 1 && next === i);
    } else {
      next = (i + dir + tracks.length) % tracks.length;
    }
    playTrack(tracks[next]);
  }, [current, tracks, shuffleOn, playTrack]);

  const selectLibrary = async () => {
    try {
      const selected = await open({ directory: true, multiple: false });
      if (typeof selected === "string") {
        setIsLoading(true);
        const imported = await invoke<Track[]>("scan_library", { path: selected });
        setTracks(imported);
        setActiveTab("library");
        setIsLoading(false);
      }
    } catch (e) { console.error("Import error:", e); setIsLoading(false); }
  };

  // ... loadCoverArt removed ...

  const togglePlay = async () => {
    if (!current) return;
    try {
      const playing = await invoke<boolean>("toggle_playback");
      setIsPlaying(playing);
    } catch (e) { console.error("Toggle error:", e); }
  };

  const onVolumeChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = parseFloat(e.target.value);
    setVolume(v);
    setIsMuted(v === 0);
    await invoke("set_volume", { volume: v }).catch(console.error);
  };

  const toggleMute = async () => {
    if (isMuted) {
      const v = prevVolRef.current || 0.8;
      setVolume(v); setIsMuted(false);
      await invoke("set_volume", { volume: v }).catch(console.error);
    } else {
      prevVolRef.current = volume;
      setVolume(0); setIsMuted(true);
      await invoke("set_volume", { volume: 0 }).catch(console.error);
    }
  };

  const onProgressClick = async (e: React.MouseEvent<HTMLDivElement>) => {
    if (!current?.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pct  = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const secs = Math.floor(pct * current.duration);
    setPosition(secs);
    await invoke("seek", { seconds: secs }).catch(console.error);
  };

  const cycleRepeat = () => {
    setRepeatMode(r => r === "none" ? "all" : r === "all" ? "one" : "none");
  };

  const filtered = tracks.filter(t =>
    t.title?.toLowerCase().includes(search.toLowerCase()) ||
    t.artist?.toLowerCase().includes(search.toLowerCase())
  );

  const displayTracks = activeTab === "recent" ? recentlyPlayed : filtered;
  const progress = current?.duration ? (position / current.duration) * 100 : 0;

  return (
    <div className="app-container">
      {/* ── Sidebar ── */}
      <aside className="sidebar">
        <div className="logo"><span>Heightdra</span> Player</div>

        <nav className="nav-menu">
          {[
            { id: "discover",  icon: <LayoutGrid size={18} />, label: "Discover"  },
            { id: "library",   icon: <ListMusic  size={18} />, label: "Library"   },
            { id: "recent",    icon: <History    size={18} />, label: "Recently Played" },
            { id: "artists",   icon: <User       size={18} />, label: "Artists"   },
            { id: "albums",    icon: <Disc       size={18} />, label: "Albums"    },
            { id: "favorites", icon: <Heart      size={18} />, label: "Favourites"},
          ].map(item => (
            <div key={item.id}
              className={`nav-item ${activeTab === item.id ? "active" : ""}`}
              onClick={() => setActiveTab(item.id)}>
              {item.icon} {item.label}
            </div>
          ))}
        </nav>

        {/* Recently played mini-list in sidebar */}
        {recentlyPlayed.length > 0 && (
          <div className="sidebar-recent">
            <p className="sidebar-section-label">Recent</p>
            {recentlyPlayed.slice(0, 5).map(t => (
              <div key={t.path} className={`sidebar-recent-item ${current?.path === t.path ? "active" : ""}`}
                onClick={() => playTrack(t)}>
                <div className="sidebar-recent-art">
                  <Music size={12} color="#475569" />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="track-name" style={{ fontSize: "12px" }}>{t.title}</div>
                  <div className="track-artist" style={{ fontSize: "11px" }}>{t.artist ?? "Unknown"}</div>
                </div>
              </div>
            ))}
          </div>
        )}

        <button className="btn-primary" onClick={selectLibrary}
          style={{ marginTop: "auto", display: "flex", alignItems: "center", gap: "8px", justifyContent: "center" }}>
          <FolderPlus size={18} /> Import Music
        </button>
      </aside>

      {/* ── Main ── */}
      <main className="main-content">
        <header className="header">
          <div className="search-bar">
            <Search size={18} color="#94a3b8" />
            <input type="text" placeholder="Search your library…"
              value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        </header>

        {isLoading ? (
          <div className="import-hero">
            <div className="spinner" />
            <h2>Scanning Library…</h2>
            <p style={{ color: "#94a3b8" }}>This may take a moment for large collections.</p>
          </div>
        ) : displayTracks.length === 0 && activeTab !== "recent" ? (
          <div className="import-hero">
            <div style={{ background: "rgba(59,130,246,0.1)", padding: "40px", borderRadius: "50%", marginBottom: "20px" }}>
              <Music size={80} color="#3b82f6" />
            </div>
            <h1>Your Music, Your Way</h1>
            <p style={{ color: "#94a3b8", maxWidth: "400px" }}>
              Import your local music library to start listening.
            </p>
            <button className="btn-primary" onClick={selectLibrary} style={{ marginTop: "20px" }}>
              Choose Music Folder
            </button>
          </div>
        ) : activeTab === "recent" && recentlyPlayed.length === 0 ? (
          <div className="import-hero">
            <History size={64} color="#3b82f6" style={{ opacity: 0.5 }} />
            <h2 style={{ marginTop: "20px" }}>No recent plays yet</h2>
            <p style={{ color: "#94a3b8" }}>Songs you play will appear here.</p>
          </div>
        ) : (
          <div className="track-list">
            <div className="track-item track-header">
              <span>#</span><span>Title</span><span>Album</span>
              <span><Clock size={14} /></span><span />
            </div>
            {displayTracks.map((track, _i) => (
              <div key={track.path}
                className={`track-item ${current?.path === track.path ? "playing" : ""}`}
                onClick={() => playTrack(track)}>
                <div className="track-art">
                  <Music size={16} color="#475569" />
                </div>
                <div className="track-info-cell">
                  <span className="track-name">{track.title ?? track.path.split("/").pop()}</span>
                  <span className="track-artist">{track.artist ?? "Unknown Artist"}</span>
                </div>
                <span className="track-artist">{track.album ?? "—"}</span>
                <span className="track-artist">{track.duration ? fmt(track.duration) : "—"}</span>
                <button className="btn-icon" onClick={e => e.stopPropagation()}><MoreHorizontal size={18} /></button>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* ── Playback Bar ── */}
      <footer className="playback-bar">
        {/* Left */}
        <div className="current-track">
          <div className="current-art">
            <div style={{ background: "#1e293b", width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "12px" }}>
              <Music size={30} color="#3b82f6" />
            </div>
          </div>
          {current && (
            <div className="track-info-cell" style={{ flex: 1 }}>
              <span className="track-name" style={{ fontSize: "15px" }}>{current.title}</span>
              <span className="track-artist" style={{ fontSize: "13px" }}>{current.artist ?? "Unknown Artist"}</span>
            </div>
          )}
        </div>

        {/* Center */}
        <div className="controls">
          <div className="control-buttons">
            {/* Shuffle */}
            <button className="btn-icon" onClick={() => setShuffleOn(s => !s)}
              title="Shuffle" style={{ color: shuffleOn ? "var(--accent-blue)" : undefined }}>
              <Shuffle size={18} />
            </button>

            <button className="btn-icon" onClick={() => skip(-1)} title="Previous">
              <SkipBack fill="currentColor" size={22} />
            </button>

            <button className="btn-icon btn-play" onClick={togglePlay} title={isPlaying ? "Pause" : "Play"}>
              {isPlaying
                ? <Pause fill="currentColor" size={22} />
                : <Play  fill="currentColor" size={22} style={{ marginLeft: "3px" }} />}
            </button>

            <button className="btn-icon" onClick={() => skip(1)} title="Next">
              <SkipForward fill="currentColor" size={22} />
            </button>

            {/* Repeat */}
            <button className="btn-icon" onClick={cycleRepeat} title={`Repeat: ${repeatMode}`}
              style={{ color: repeatMode !== "none" ? "var(--accent-blue)" : undefined }}>
              {repeatMode === "one" ? <Repeat1 size={18} /> : <Repeat size={18} />}
            </button>
          </div>

          <div className="progress-container">
            <span>{fmt(position)}</span>
            <div className="progress-slider" onClick={onProgressClick}>
              <div className="progress-fill" style={{ width: `${progress}%` }} />
            </div>
            <span>{current?.duration ? fmt(current.duration) : "0:00"}</span>
          </div>
        </div>

        {/* Right */}
        <div className="volume-container">
          <button className="btn-icon" onClick={toggleMute}>
            {isMuted || volume === 0 ? <VolumeX size={20} color="#94a3b8" /> : <Volume2 size={20} color="#94a3b8" />}
          </button>
          <input type="range" min="0" max="1" step="0.02"
            value={volume} onChange={onVolumeChange} className="volume-slider" />
        </div>
      </footer>
    </div>
  );
}
