import { useState, useEffect, useRef, useCallback } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Play, Pause, SkipBack, SkipForward, Volume2, VolumeX, Search,
  FolderPlus, Music, Heart, LayoutGrid, ListMusic, User,
  Disc, Clock, Shuffle, Repeat, Repeat1, History, Plus, PlusCircle
} from "lucide-react";
import "./App.css";

interface Track {
  path: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  isFavorite?: boolean;
}

interface Playlist {
  id:     string;
  name:   string;
  tracks: string[]; // paths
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
  const [playlists,     setPlaylists]     = useState<Playlist[]>([]);
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [recentlyPlayed, setRecentlyPlayed] = useState<Track[]>([]);
  const [time,           setTime]           = useState(new Date());
  const [inspirationImages, setInspirationImages] = useState<string[]>([]);
  const [currentImageIndex, setCurrentImageIndex] = useState(0);
  const prevVolRef = useRef(0.8);
  const [isLoaded, setIsLoaded] = useState(false);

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

  // ── Persistence: Load ──
  useEffect(() => {
    const savedTracks = localStorage.getItem("heightdra_tracks");
    const savedPlaylists = localStorage.getItem("heightdra_playlists");
    const savedRecent = localStorage.getItem("heightdra_recent");
    const savedInspiration = localStorage.getItem("heightdra_inspiration");

    if (savedTracks) try { setTracks(JSON.parse(savedTracks)); } catch(e) { console.error(e); }
    if (savedPlaylists) try { setPlaylists(JSON.parse(savedPlaylists)); } catch(e) { console.error(e); }
    if (savedRecent) try { setRecentlyPlayed(JSON.parse(savedRecent)); } catch(e) { console.error(e); }
    if (savedInspiration) try { setInspirationImages(JSON.parse(savedInspiration)); } catch(e) { console.error(e); }
    
    setIsLoaded(true);
  }, []);

  // ── Persistence: Save ──
  useEffect(() => {
    if (!isLoaded) return;
    localStorage.setItem("heightdra_tracks", JSON.stringify(tracks));
    localStorage.setItem("heightdra_playlists", JSON.stringify(playlists));
    localStorage.setItem("heightdra_recent", JSON.stringify(recentlyPlayed));
    localStorage.setItem("heightdra_inspiration", JSON.stringify(inspirationImages));
  }, [tracks, playlists, recentlyPlayed, inspirationImages, isLoaded]);

  // ── Polling loop ──
  useEffect(() => {
    const id = setInterval(async () => {
      try {
        const [pos, playing] = await Promise.all([
          invoke<number>("get_playback_position"),
          invoke<boolean>("get_is_playing"),
        ]);
        
        // Only update if playing state changes or track is actually playing
        if (playing) setPosition(pos);
        setIsPlaying(prev => {
           // Detect track end: transition from playing to stopped
           if (prev === true && playing === false && current) {
              const dur = current.duration ?? 0;
              // If we're near the end or at 0 (rodio resets to 0 on end)
              if (dur > 0 && (pos >= dur - 2 || pos === 0)) {
                handleTrackEnd();
              }
           }
           return playing;
        });
      } catch { /* audio not started yet */ }
    }, 500);
    return () => clearInterval(id);
  }, [current, handleTrackEnd]);

  // ── Clock loop ──
  useEffect(() => {
    const id = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  // ── Slideshow loop ──
  useEffect(() => {
    if (inspirationImages.length === 0) return;
    const id = setInterval(() => {
      setCurrentImageIndex(prev => (prev + 1) % inspirationImages.length);
    }, 60000); // Change every 60 seconds (1 minute)
    return () => clearInterval(id);
  }, [inspirationImages]);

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
 
  const selectInspirationFolder = async () => {
    try {
      const selected = await open({ directory: true, multiple: false });
      if (typeof selected === "string") {
        const images = await invoke<string[]>("scan_images", { path: selected });
        if (images.length > 0) {
          setInspirationImages(images.map(p => convertFileSrc(p)));
          setCurrentImageIndex(0);
        } else {
          alert("No images found in the selected folder.");
        }
      }
    } catch (e) { console.error("Inspiration select error:", e); }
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
    // Use a small delay or immediate invoke to ensure backend sync
    await invoke("seek", { seconds: secs }).catch(console.error);
    // Force a position refresh in next tick if needed, but setPosition handles UI
  };

  const cycleRepeat = () => {
    setRepeatMode(r => r === "none" ? "all" : r === "all" ? "one" : "none");
  };

  const toggleFavorite = (e: React.MouseEvent, track: Track) => {
    e.stopPropagation();
    setTracks(prev => prev.map(t =>
      t.path === track.path ? { ...t, isFavorite: !t.isFavorite } : t
    ));
    setRecentlyPlayed(prev => prev.map(t =>
      t.path === track.path ? { ...t, isFavorite: !t.isFavorite } : t
    ));
  };

  const filtered = tracks.filter(t =>
    t.title?.toLowerCase().includes(search.toLowerCase()) ||
    t.artist?.toLowerCase().includes(search.toLowerCase())
  );

  const displayTracks = activeTab === "recent"
    ? recentlyPlayed
    : activeTab === "favorites"
      ? tracks.filter(t => t.isFavorite)
      : activeTab === "playlist-detail" && activePlaylistId
        ? tracks.filter(t => playlists.find(p => p.id === activePlaylistId)?.tracks.includes(t.path))
        : filtered;
  const progress = current?.duration ? (position / current.duration) * 100 : 0;

  const createPlaylist = () => {
    const name = prompt("Enter playlist name:");
    if (!name) return;
    const newPl: Playlist = {
      id: Math.random().toString(36).substr(2, 9),
      name,
      tracks: []
    };
    setPlaylists([...playlists, newPl]);
  };

  const addToPlaylist = (playlistId: string, trackPath: string) => {
    setPlaylists(prev => prev.map(p => 
      p.id === playlistId ? { ...p, tracks: [...new Set([...p.tracks, trackPath])] } : p
    ));
  };

  const selectPlaylist = (id: string) => {
    setActivePlaylistId(id);
    setActiveTab("playlist-detail");
  };

  return (
    <div className="app-container">
      {/* ── Sidebar ── */}
      <aside className="sidebar">
        <div className="logo"><span>Heightdra</span> Player</div>

        <nav className="nav-menu">
          {[
            { id: "discover",  icon: <LayoutGrid size={18} />, label: time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })  },
            { id: "library",   icon: <ListMusic  size={18} />, label: "Library"   },
            { id: "recent",    icon: <History    size={18} />, label: "Recently Played" },
            { id: "artists",   icon: <User       size={18} />, label: "Artists"   },
            { id: "albums",    icon: <Disc       size={18} />, label: "Albums"    },
            { id: "favorites", icon: <Heart      size={18} />, label: "Favourites"},
            { id: "playlists", icon: <ListMusic  size={18} />, label: "Playlists" },
          ].map(item => (
            <div key={item.id}
              className={`nav-item ${activeTab === item.id ? "active" : ""}`}
              onClick={() => setActiveTab(item.id)}>
              {item.icon} {item.label}
            </div>
          ))}
        </nav>

        {/* Playlists subsection in sidebar */}
        {playlists.length > 0 && (
          <div className="sidebar-recent">
            <p className="sidebar-section-label">Your Playlists</p>
            {playlists.map(p => (
              <div key={p.id} className={`sidebar-recent-item ${activePlaylistId === p.id && activeTab === 'playlist-detail' ? "active" : ""}`}
                onClick={() => selectPlaylist(p.id)}>
                <div className="sidebar-recent-art">
                  <ListMusic size={12} color="#3b82f6" />
                </div>
                <div className="track-name" style={{ fontSize: "12px" }}>{p.name}</div>
              </div>
            ))}
          </div>
        )}

        <button className="btn-primary" onClick={createPlaylist}
          style={{ marginTop: "12px", display: "flex", alignItems: "center", gap: "8px", justifyContent: "center", background: "rgba(59,130,246,0.1)", color: "#3b82f6", boxShadow: "none" }}>
          <FolderPlus size={18} /> New Playlist
        </button>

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
        {activeTab === 'discover' && (
          <div className="discover-relax-background">
            {inspirationImages.length > 0 ? (
              <div className="slideshow-bg">
                {inspirationImages.map((src, i) => (
                  <div key={src} 
                    className={`slideshow-image ${i === currentImageIndex ? 'active' : ''}`}
                    style={{ backgroundImage: `url(${src})` }} />
                ))}
                <div className="slideshow-overlay"></div>
              </div>
            ) : (
              <div className="aurora-bg">
                <div className="aurora-layer aurora-1"></div>
                <div className="aurora-layer aurora-2"></div>
                <div className="aurora-layer aurora-3"></div>
              </div>
            )}
            <div className="floating-particles">
              {[...Array(12)].map((_, i) => (
                <div key={i} className={`particle p${i}`}></div>
              ))}
            </div>
          </div>
        )}

        <header className={`header ${activeTab === 'discover' ? 'header-relax' : ''}`}>
          {activeTab !== 'discover' && (
            <div className="search-bar">
              <Search size={18} color="#94a3b8" />
              <input type="text" placeholder="Search your library…"
                value={search} onChange={e => setSearch(e.target.value)} />
            </div>
          )}
          <div className="header-info">
            {activeTab === 'discover' && (
              <button className="btn-inspiration" onClick={selectInspirationFolder}>
                Import Inspiration
              </button>
            )}
            <span className="track-count">
              {activeTab === 'discover' ? 'Relaxing Mode' : `${displayTracks.length} ${displayTracks.length === 1 ? 'Song' : 'Songs'}`}
            </span>
          </div>
        </header>

        {isLoading ? (
          <div className="import-hero">
            <div className="spinner" />
            <h2>Scanning Library…</h2>
            <p style={{ color: "#94a3b8" }}>This may take a moment for large collections.</p>
          </div>
        ) : activeTab === "discover" ? (
          <div className="discover-relax-content">
            <div className="relax-content">
              <div className="relax-clock">
                <span className="time-display">
                  {time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
                <span className="date-display">
                  {time.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
                </span>
                
                {isPlaying && (
                  <div className="relax-now-playing">
                    <div className="visualizer-mini">
                      <div className="bar"></div>
                      <div className="bar"></div>
                      <div className="bar"></div>
                    </div>
                    <span>{current?.title || "Peaceful Silence"}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : activeTab === "recent" && recentlyPlayed.length === 0 ? (
          <div className="import-hero">
            <History size={64} color="#3b82f6" style={{ opacity: 0.5 }} />
            <h2 style={{ marginTop: "20px" }}>No recent plays yet</h2>
            <p style={{ color: "#94a3b8" }}>Songs you play will appear here.</p>
          </div>
        ) : activeTab === "favorites" && tracks.filter(t => t.isFavorite).length === 0 ? (
          <div className="import-hero">
            <Heart size={64} color="#3b82f6" style={{ opacity: 0.5 }} />
            <h2 style={{ marginTop: "20px" }}>No favorites yet</h2>
            <p style={{ color: "#94a3b8" }}>Click the heart icon next to a song to add it to your favorites.</p>
          </div>
        ) : displayTracks.length === 0 && activeTab !== "playlist-detail" ? (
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
        ) : activeTab === "playlists" ? (
          <div className="playlists-grid">
            <div className="playlist-card create-card" onClick={createPlaylist}>
              <Plus size={32} />
              <span>Create Playlist</span>
            </div>
            {playlists.map(p => (
              <div key={p.id} className="playlist-card" onClick={() => selectPlaylist(p.id)}>
                <div className="playlist-icon">
                  <ListMusic size={32} color="#3b82f6" />
                </div>
                <h3>{p.name}</h3>
                <span>{p.tracks.length} {p.tracks.length === 1 ? 'Song' : 'Songs'}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="track-list">
            <div className="track-item track-header">
              <span>#</span>
              <span>Title</span>
              <span>Album</span>
              <Clock size={16} />
              <span></span>
            </div>
            {displayTracks.length === 0 && activeTab === "playlist-detail" ? (
              <div className="import-hero">
                <Music size={64} color="#3b82f6" style={{ opacity: 0.5 }} />
                <h2 style={{ marginTop: "20px" }}>Empty Playlist</h2>
                <p style={{ color: "#94a3b8" }}>Add some songs to get the party started!</p>
              </div>
            ) : displayTracks.map((track, _i) => (
              <div key={track.path}
                className={`track-item ${current?.path === track.path ? "playing" : ""}`}
                onClick={() => playTrack(track)}>
                <div className="track-art">
                  <Music size={16} color="#475569" />
                </div>
                <div className="track-info-cell">
                  <span className="track-name">{track.title || "Unknown Track"}</span>
                  <span className="track-artist">{track.artist || "Unknown Artist"}</span>
                </div>
                <span className="track-artist">{track.album || "—"}</span>
                <span className="track-artist">{track.duration ? fmt(track.duration) : "—"}</span>
                <button
                  className={`btn-icon heart-btn ${track.isFavorite ? 'active' : ''}`}
                  onClick={(e) => toggleFavorite(e, track)}
                >
                  <Heart size={18} fill={track.isFavorite ? "#ef4444" : "none"} strokeWidth={track.isFavorite ? 0 : 2} />
                </button>
                <button 
                  className="btn-icon"
                  style={{ marginLeft: '4px' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    const plName = prompt(`Add to playlist (existing: ${playlists.map(p => p.name).join(", ")})`);
                    if (plName) {
                      const pl = playlists.find(p => p.name.toLowerCase() === plName.toLowerCase());
                      if (pl) addToPlaylist(pl.id, track.path);
                      else alert("Playlist not found!");
                    }
                  }}
                >
                  <PlusCircle size={18} />
                </button>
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
