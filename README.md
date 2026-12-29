# ⚡ Gravix Pulse

### Real-Time Multilingual AI Meeting, Coding & Technical Assessment Copilot

Built with a builder's obsession for zero-latency execution, natural eye-contact ergonomics, and universal IT role adaptability.

---

## 🧠 Why Gravix Pulse?

Most meeting and interview assistants fail in real-world scenarios—they either force unnatural eye movement across the screen, break on mixed Indian languages (Menglish, Hinglish, Marathi, Hindi), require clunky manual triggers, or clutter the display during live screen shares.

Gravix Pulse was engineered from the ground up to solve every single one of those bottlenecks:
- **Webcam-Aligned Floating HUD:** Docks cleanly at the exact top-center of your screen (right beneath your webcam) so your eye gaze remains naturally aligned with the camera.
- **True Multilingual Audio Intelligence:** Captures microphone speech in the browser and silent system audio loopback in the desktop app to understand English, Hindi, Marathi, Hinglish, and Menglish seamlessly—keeping technical syntax, SQL queries, and code in crisp English.
- **Hands-Free Voice Activity Detection:** Automatically detects when a speaker finishes a question and streams concise, speakable bullet points without requiring constant mouse clicks.
- **Zero Screen-Recording Input (Ctrl + V):** Analyzes pasted text, code, or copied images directly with zero screen-recording permissions, and the desktop app uses OS-level content protection so it stays excluded from screen shares and screenshots.
- **Mobile Companion QR Sync:** Syncs live answers over WebSockets to a secondary mobile screen via QR code for a completely distraction-free primary display.

---

## 🎯 Universal IT Role Engine

Gravix Pulse dynamically adapts its reasoning and output format to match any technical or analytical domain based on the user's configured profile:

| Role Preset | Core Focus & Output Optimization |
| :--- | :--- |
| **Python Full-Stack Developer** | Python, Django, FastAPI, REST APIs, React/JS, SQL schemas, and system trade-offs |
| **Software Engineer (SDE / DSA)** | Optimal algorithms, clean modular code, Time/Space Big-O complexity, and edge cases |
| **Data Analyst (BI, SQL & Excel)** | Ready-to-paste XLOOKUP / INDEX-MATCH formulas, SQL window functions, joins, and KPI insights |
| **Data Scientist / ML Engineer** | Pandas/NumPy pipelines, EDA, feature engineering, statistical reasoning, and model metrics |
| **Cloud, DevOps & General IT** | Architecture flows, scalability bottlenecks, security safeguards, and STAR-method behavioral stories |

---

## ✨ Key Features

- **Adaptive Answer Formatting:** Automatically classifies incoming prompts into Coding/SQL, System Architecture, Conceptual ("X vs Y"), or Behavioral (STAR) and responds with scannable, non-robotic talking points.
- **Next-Question Anticipator (⚡ Watch Out For):** Predicts the most likely technical follow-up question after every answer so you stay one step ahead.
- **Reference Knowledge Base + Live Grounding:** Prioritizes your personal resume, project metrics, and notes first, backed by real-time Google Search grounding for up-to-date frameworks and market benchmarks.
- **Smart Compensation Estimator:** Dynamically calculates realistic Indian and global salary/stipend bands based on company tier and role scope.
- **Built-In Diagnostics & Accuracy Benchmark:** Includes a self-audit tab to test first-token latency (ms) and word-match speech recognition accuracy before going live.
- **1-Click Panic Camouflage (Ctrl + Shift + H):** Instantly toggles the HUD into a clean reference view or hides it completely.

---

## ⌨️ Essential Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| **Ctrl + Enter** (or **Alt + A**) | Force-trigger instant AI answer from the latest transcript |
| **Ctrl + V** | Instant clipboard image, text, or code analysis |
| **Ctrl + Shift + H** | Toggle HUD visibility / Panic Camouflage mode |

---

## 🛠️ Tech Stack

- **Frontend:** React, TypeScript, Tailwind CSS, Vite
- **Backend:** Node.js, Express, WebSockets (`ws`)
- **AI & Multimodal Engine:** Google Gemini (`@google/genai` SDK) with Google Search Grounding
- **Desktop Wrapper:** Electron (`electron-builder` with automated GitHub Actions Windows `.exe` releases)

---

## 🚀 Quick Start

### Option 1: Download Ready-Made Windows Installer (No Coding Required)
1. Go to the Releases section on GitHub.
2. Download the latest `Gravix-Pulse-Setup-*.exe` installer.
3. Install the app, open Settings (`⚙️`), paste your free Google AI Studio Gemini API Key, configure your role/language, and start.

### Option 2: Run Locally from Source
```bash
# 1. Clone the repository
git clone https://github.com/gauravbachhav3486-web/gravix-pulse.git
cd gravix-pulse

# 2. Install dependencies
npm install --legacy-peer-deps

# 3. Configure environment variables
cp .env.example .env
# Add your GEMINI_API_KEY inside .env

# 4. Start the development server
npm run dev
```

### Option 3: Chrome Side Panel Extension (No Tab Switching)
Use Gravix-Pulse directly beside Google Meet, Zoom, LeetCode, or YouTube inside Chrome's native Side Panel:
1. Open Chrome and navigate to `chrome://extensions`, then toggle **Developer mode** ON in the top-right corner.
2. Click **Load unpacked** and select the `chrome-extension/` folder from this repository.
3. Click the **Gravix-Pulse** icon in your Chrome toolbar (pin it for quick access) to launch the live copilot side panel instantly.

---

## 🔒 Privacy & Security First

- **Bring Your Own Key (BYOK):** API keys are stored locally in your browser/environment and never hardcoded into the repository.
- **Local-First Profile:** Your resume context, reference notes, and session history remain under your control.

---

## 👨‍💻 Built By

**Gaurav Bachhav** — Full-Stack Python Developer & Data Analytics Builder  
*Focused on building practical, high-impact software tools that solve real workflow problems.*
