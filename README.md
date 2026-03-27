# Heightdra Player

Heightdra is a premium, glassmorphic music player designed for focus and relaxation. It features a "Hands-off" Relaxing Mode with live clock and customizable inspiration slideshows.

## Features

- **Premium Aesthetics**: Deep glassmorphism and smooth animations.
- **Relaxing Mode**: A dedicated "Discover" section with a live clock and Aurora background.
- **Import Inspiration**: Personalize your relax sessions with HD image slideshows from your own folders.
- **Hybrid Audio Engine**: Powerful playback for all formats (MP3, WAV, FLAC, M4A).
- **Persistent Library**: Automatically scans and updates your music collection.

## Installation

To bundle the application for production, follow these steps:

1. **Prerequisites**: Ensure you have `npm` and `rust` (cargo) installed.
2. **Build**: Run the following command in the project root:
   ```bash
   npm run tauri build
   ```
3. **Locate Installers**: Once complete, find the installers in:
   - `src-tauri/target/release/bundle/deb/` (.deb for Debian/Ubuntu)
   - `src-tauri/target/release/bundle/appimage/` (.AppImage for other Linux)

## How to Use

### Relaxing Mode
- Click the **Discover** tab in the sidebar.
- Sit back and enjoy the live clock and Aurora background.
- Click **Import Inspiration** in the header to select a folder of images for a custom slideshow.

### Library management
- Click **Import Music** at the bottom of the sidebar to scan your music folders.
- Use the **Heart** icon to add songs to your Favourites.
- Create new playlists with the **New Playlist** button.
