# ⚡ Gravix-Pulse

### Real-Time Multilingual AI Meeting, Coding & Technical Prep Copilot

[![Live Demo](https://shields.io)](https://https://onrender.com)
[![License: MIT](https://shields.io)](LICENSE)
[![Docker Ready](https://shields.io)](Dockerfile)
[![Chrome Extension](https://shields.io)](chrome-extension/)

**Gravix-Pulse** is an open-source, low-latency AI copilot engineered for technical mock interviews, coding sessions, and multilingual meetings. It combines a **3-state Dynamic Island HUD**, **on-device Whisper voice detection**, **resume-grounded personalization**, and a **hybrid multi-provider AI router**.

---

## 🏗️ 4-Layer System Architecture

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ 1. PRESENTATION LAYER (src/components/)                                    │
│    DynamicIslandHUD (3-State Pill) · Auto-Scroll Teleprompter ·            │
│    ControlDrawer (Profile, Analyzer, Diagnostics) · Global ErrorBoundary   │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      │ Subscribes to Reactive State
┌─────────────────────────────────────▼──────────────────────────────────────┐
│ 2. DETERMINISTIC STATE LAYER (src/core/sessionStore.ts)                    │
│    Finite State Machine: IDLE → LISTENING → DETECTING → STREAMING → READY  │
│    AbortController Stream Manager (Zero Race Conditions / Stuck Spinners)  │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      │ Dispatches Clean Events
┌─────────────────────────────────────▼──────────────────────────────────────┐
│ 3. CLIENT ENGINE & HARDWARE LAYER (src/core/ & src/services/)              │
│    On-Device Whisper (WebGPU/WASM) · Smart VAD Silence Buffer (1.2s) ·     │
│    Hybrid AI Router (Gemini / Groq / OpenRouter / Local Ollama) ·          │
│    Platform Abstraction Bridge (Web · Chrome Extension · Electron Desktop) │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      │ Secure REST / SSE / WebSockets
┌─────────────────────────────────────▼──────────────────────────────────────┐
│ 4. MODULAR BACKEND & EDGE LAYER (server/)                                  │
│    Security Middleware (CSP, SSRF Allowlist) · Role & Round Prompt Compiler│
│    SSE Token Streamer · Token-Authenticated WebSocket Companion Hub        │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## ✨ Key Features & Engineering Highlights

### 🎯 Ergonomic & Distraction-Free Interface
* **3-State Apple Dynamic Island HUD (`top: 0px`):** Docks flush beneath your webcam to maintain natural eye gaze, smoothly transitioning from a compact **Idle Pill** → **Live Audio Waveform** → **Frosted-Glass Answer Card**.
* **Smooth Auto-Scroll Teleprompter:** Built-in teleprompter mode (`1x`, `1.5x`, `2x` speeds) for natural, conversational delivery without robotic reading.
* **Chrome Extension Side Panel (Manifest V3):** Dock Gravix-Pulse natively beside Google Meet, Zoom, LeetCode, or YouTube without tab switching.

### 🗣️ Zero-Quota Multilingual Speech Engine
* **On-Device Local Whisper (`@huggingface/transformers`):** Runs `Xenova/whisper-tiny` directly in the browser via WebGPU/WASM—delivering **zero-API-cost, offline-capable** speech-to-text after initial cache.
* **Smart Silence-Aware VAD:** Uses Web Audio API `AnalyserNode` RMS volume detection to buffer active speech and flush automatically on `1.2s` pauses.
* **True Indian Multilingual Support:** Accurately processes **English, Hindi, Marathi, Hinglish, and Menglish** while preserving clean English technical syntax (`Python`, `SQL`, `Django`, `React`, `Docker`) via a Wispr-style technical glossary.

### 🧠 Context-Aware & Resume-Grounded Intelligence
* **Candidate Resume Brain:** Upload your `.pdf` or `.txt` resume once to auto-extract projects, tech stack, and metrics so answers speak authentically in the first person.
* **1-Click Live Round Switcher (`HR` · `Tech` · `Managerial`):**
  * **`HR` Mode:** Strictly zero code blocks—delivers natural human storytelling (`Hook → Real Project Proof → Company Value`) with built-in safeguards for tricky HR questions.
  * **`Tech` Mode:** Deep architectural reasoning and clean code/SQL snippets only when explicitly asked.
  * **`Managerial` Mode:** Business impact, trade-offs, and concise STAR-format answers.
* **Pre-Call Resume vs. JD Gap Analyzer:** Scores role readiness (`0–100%`), identifies skill gaps, and generates shareable readiness scorecards.
* **Multi-Provider AI Router:** Supports **Google Gemini**, **Groq Cloud**, **OpenRouter**, and **Zero-Permission Local Ollama** with automatic fallback and multi-key rotation.

---

## 🛠️ Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend & UI** | React 19, TypeScript, Vite, Tailwind CSS, Lucide Icons |
| **On-Device AI & Audio** | `@huggingface/transformers` (Whisper WebGPU/WASM), Web Audio API VAD, `pdfjs-dist` |
| **Backend & Real-Time** | Node.js, Express, TypeScript, Server-Sent Events (SSE), `ws` (WebSockets) |
| **AI Providers** | Google Gemini SDK (`@google/genai`), Groq Cloud, OpenRouter, Local Ollama |
| **Desktop & Extension** | Electron (`setContentProtection` OS capture exclusion), Chrome Manifest V3 Side Panel |
| **DevOps & Quality** | Docker, Docker Compose, Vitest Automated Testing, GitHub Actions CI/CD |

---

## 🚀 Quick Start & Deployment

### 1. Run via Docker (1 Command)
```bash
docker-compose up --build
```

### 2. Run Locally from Source
```bash
git clone https://github.com/gauravbachhav3486-web/gravix-pulse.git
cd gravix-pulse
npm install --legacy-peer-deps
npm run dev
```
Open `http://localhost:3000` in your browser.

### 3. Chrome Extension Side Panel (Manifest V3)
1. Open `chrome://extensions` in Chrome/Edge and toggle **Developer mode** ON.
2. Click **Load unpacked** and select the `chrome-extension/` directory from this repository.
3. Click the **Gravix-Pulse** extension icon to open the copilot cleanly in your browser side panel.

### 4. Windows Desktop App (`.exe`)
* Download the latest installer from the [GitHub Releases](https://https://github.com/releases) page, or build locally using `npm run dist:win`.

---

## 🔒 Security & Privacy Architecture

* **Local-First BYOK (Bring Your Own Key):** All API keys, uploaded resumes, and session history remain stored strictly in your local browser/device (`localStorage`)—never persisted on an external server database.
* **Hardened Express Middleware:** Enforces strict Content Security Policy (`CSP`), SSRF host allowlisting on local Ollama endpoints (`127.0.0.1:11434`), sanitized JSON error responses, and cryptographically signed WebSocket companion sync tokens.

---

## 🤝 Contributing & Custom Personas

Community contributions are welcome! You can add new domain presets (e.g., *Product Management*, *System Design*, *Cloud DevOps*) inside `src/data/communityPresets.json`. See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

---

## 👨‍💻 Engineered By

**Gaurav Bachhav** — Full-Stack Python Developer & Data Analytics Builder  
* **Live App:** [https://https://onrender.com](https://https://onrender.com)
* **GitHub:** [@gauravbachhav3486-web](https://github.com/gauravbachhav3486-web)


