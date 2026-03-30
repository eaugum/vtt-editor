# VTT Editor

A lightweight, browser-based editor for WebVTT subtitle files. Edit cues in sync with video and a timeline. Includes AI-powered automatic transcription via a secure backend.

## Features

- **Load and edit WebVTT** – Open a VTT file and edit cue text, start and end times
- **Video preview** – Open a video file; playback stays in sync with the subtitle list
- **AI transcription** – Load a video and click **Transcribe with AI** to automatically generate timestamped subtitle cues. A preview modal shows the result before importing; approve to replace existing cues, or cancel to keep them unchanged. Estimated run cost in USD is shown after a successful run. Language defaults to auto-detect with optional manual override.
- **Timeline** – Waveform, cue blocks, zoom (1×–100×), horizontal scroll; resizable timeline height; cue text wraps to multiple lines when the bar is tall
- **Cue list** – Click a cue to seek; click start/end time (or the current time next to play) to set via prompt; duplicate or delete cues; list scrolls so the next cue stays visible below the active one
- **Undo** – Undo button in toolbar and **⌘Z** / **Ctrl+Z** shortcut; restores previous cue state for text edits, time changes, add/delete/duplicate/merge and timeline drags; history is capped at 50 steps and cleared on new file load
- **Save** – Save button with state (Save / Saved / Saving…); **⌘S** (Ctrl+S) also saves
- **Subtitle zoom** – Adjust preview font size (1–100%)
- **Welcome modal** – Brief intro on first load (shortcuts and usage). Click the **VTT Editor** title anytime to show it again.
- **Light / dark mode** – Follows system preference; toggle (☀/🌙) next to the title switches theme for the current session.
- **Desktop only** – On narrow viewports (e.g. mobile), only a message is shown asking to open the page on a computer.

## Getting started

Open `index.html` via a web server (required for AI transcription). Use a desktop browser; the editor is not intended for mobile.

1. Open a **video** file (toolbar or drag-and-drop).
2. Either open an existing **VTT** file, or click **Transcribe with AI** in the side panel to generate subtitles automatically.
3. Review the transcription preview and click **Approve & Import** to use the generated cues.
4. Click a cue in the side panel to jump to that time; edit text and times as needed.
5. Use the timeline to scroll and zoom, or drag cue block edges to adjust times.
6. Save when done (**Save** or **⌘S**).

## AI transcription setup

Transcription routes through a serverless backend (`/api/transcribe`) to keep the API key off the client. The backend uses **OpenAI Whisper** (`whisper-1`) which is purpose-built for audio transcription and returns accurate word-level timestamps.

1. Deploy to **Vercel** (or any platform that runs Node.js serverless functions).
2. Add the environment variable `OPENAI_API_KEY` in your deployment settings.
3. Add `TRANSCRIBE_USD_PER_MINUTE` to configure estimated transcription cost in USD per minute (example: `0.006`).
4. The frontend extracts audio from the video in-browser (16 kHz mono WAV via Web Audio API), uploads it to the backend, which forwards it to Whisper and returns validated timestamped cue segments.

> **Privacy:** When you click Transcribe, audio extracted from your video is sent to OpenAI's Whisper API. A consent notice is shown before each transcription.

## Keyboard shortcuts

| Key | Action |
|-----|--------|
| **Space** / **S** | Play / Pause |
| **A** / **←** | Previous frame |
| **D** / **→** | Next frame |
| **⌘S** / **Ctrl+S** | Save |
| **⌘Z** / **Ctrl+Z** | Undo |
| **Escape** | Close welcome modal (when open) |

## Save behavior

Opening a VTT file (via the file picker or drag-and-drop) does **not** immediately trigger a save prompt. The file is loaded in read-only view mode until the user actively saves.

| Scenario | First save trigger | Subsequent saves |
|----------|--------------------|-----------------|
| File opened via **Open VTT** button | User clicks **Save** / presses **⌘S** | Autosave (900 ms after each edit), or manual save |
| File loaded via **drag-and-drop** | User clicks **Save** / presses **⌘S** → `showSaveFilePicker` dialog appears | Autosave / manual save using the chosen file |

**Autosave** fires 900 ms after any cue edit, but only once write access has been granted by a prior manual save. Until then the save indicator stays "dirty" (red dot), reminding the user to save manually. Files opened via the picker already have a handle but write permission is still requested on the first explicit save; autosave then handles all subsequent changes silently.

## Development

Single static HTML file: HTML, CSS, and JavaScript in `index.html`. Backend: `api/transcribe.js` (Vercel serverless, requires `openai`).
