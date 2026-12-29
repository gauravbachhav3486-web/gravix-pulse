# Contributing to Gravix-Pulse

Thank you for helping make **Gravix-Pulse** better! Contributions of all sizes — bug fixes, new role personas, multilingual prompt improvements, documentation, and tests — are warmly welcome.

## Local Setup

1. **Fork & clone** the repository:
   ```bash
   git clone https://github.com/<your-username>/gravix-pulse.git
   cd gravix-pulse
   ```
2. **Install dependencies**:
   ```bash
   npm install
   ```
3. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Add your free Google AI Studio key as `GEMINI_API_KEY` (or leave it blank if using Local Ollama).
4. **Start the dev server**:
   ```bash
   npm run dev
   ```
   The app will run at `http://localhost:3000`.

### Run with Docker

```bash
docker-compose up --build
```

## Running Tests & Checks

Before opening a pull request, please make sure all checks pass:

```bash
npm run lint    # TypeScript check
npm test        # Vitest unit & security tests
npm run build   # Production Vite build
```

## Adding a Community Role Persona

You can add new interview role personas **without touching any React code**:

1. Open `src/data/communityPresets.json`.
2. Append a new entry following the schema:
   ```json
   {
     "value": "custom",
     "id": "devops-sre",
     "label": "DevOps / SRE Engineer",
     "focusSummary": "Kubernetes · Terraform · CI/CD · Observability · Incident Response",
     "defaultRole": "DevOps / SRE Engineer",
     "defaultLanguage": "Python",
     "defaultStyle": "deep-technical",
     "sampleResume": "Managed Kubernetes clusters, Terraform IaC pipelines, and Prometheus/Grafana observability stacks with 99.95% uptime.",
     "contributor": "Your Name"
   }
   ```
3. Run `npm test && npm run build` and open a PR!

## Coding Guidelines

- Keep TypeScript types strict and avoid `any` where possible.
- Never commit secrets, API keys, or personal resumes.
- Keep Electron and browser code free of `getDisplayMedia` screen-recording prompts.
- All Ollama base URLs must remain strictly allowlisted to `http://localhost:11434` or `http://127.0.0.1:11434`.

## Pull Request Checklist

- [ ] Focused, clear commit message and PR description.
- [ ] New logic is covered by Vitest tests in `tests/`.
- [ ] `npm run lint`, `npm test`, and `npm run build` pass locally.
