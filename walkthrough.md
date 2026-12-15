# Security Summary

**Reviewed Files**: 14  
**Issues Resolved**: 5  

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Arbitrary Host Proxy Fetch | `server.ts`, `src/utils/aiStream.ts` | 68, 652 / 14 | The Ollama tag lookup endpoint accepted arbitrary `baseUrl` values from query parameters and forwarded server-side HTTP requests to them. | High | Fixed | Strictly allowlisted only `http://localhost:11434` and `http://127.0.0.1:11434` in `parseSafeOllamaBaseUrl` (returning HTTP 400 for any other host/URL), and moved browser Ollama `/api/tags` and `/api/chat` requests directly to localhost in `src/utils/aiStream.ts`. |
| Unauthenticated Companion Room Codes | `server.ts`, `src/utils/storage.ts`, `src/App.tsx`, `src/components/PhoneSyncView.tsx`, `src/components/CompanionMobileView.tsx` | 1363 / 27 / 214 | Room IDs were short 6-character strings generated with `Math.random()`, and WebSocket connections required no session secret, making rooms predictable or joinable by guessing codes. | High | Fixed | Switched room generation to `crypto.getRandomValues` (12+ alphanumeric room IDs paired with a 32-character secret session token), hashed room tokens with SHA-256 on the server, verified tokens via constant-time `crypto.timingSafeEqual` on `/ws`, and enforced a 256 KB WebSocket message cap. |
| Missing HTTP Security Headers | `server.ts` | 373 | HTTP responses lacked standard browser hardening headers (`Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Strict-Transport-Security`). | Medium | Fixed | Added Express response header middleware setting `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security`, and a strict CSP limiting scripts to `'self'` and connections to `'self'`, Gemini, and local Ollama. |
| Premature SSE 200 & Malformed JSON HTML Errors | `server.ts`, `src/utils/aiStream.ts`, `src/components/StealthHudWorkspace.tsx` | 406, 728 / 92 / 518 | SSE headers were flushed before upstream API key validation, malformed JSON payloads returned Express HTML error pages, and aborted client streams swallowed cancellation errors—leaving loading spinners stuck. | Medium | Fixed | Added JSON body-parser error middleware returning HTTP 400/413 JSON, awaited the first Gemini stream step (or Ollama handshake) before flushing HTTP 200 SSE headers so bad keys return HTTP 401 JSON, and handled `AbortError` / HTTP failures via `onCancel` and `onError` with an explicit **Stop** button. |
| Duplicate Speech Auto-Triggers | `src/components/StealthHudWorkspace.tsx` | 440 | Rapid speech chunks could queue duplicate `/api/ai/answer` requests or trigger mid-thought while the user was typing. | Low | Fixed | Consolidated the 1.5s debounce onto a single timer, updated `lastAutoTriggeredTextRef` immediately upon queuing, required a question mark, interrogative starter, or 6+ words, and paused triggers while the user types. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Gemini API Keys | `server.ts` | Server-configured `GEMINI_API_KEY` stays strictly server-side; optional browser custom keys are passed per-request over HTTPS/local headers and validated before starting SSE streams. |
| Local Rating Validation | `server.ts` | `/api/ratings` enforces integer 1–5 stars, fixed role tags, control-character stripping, and a 240-character limit before persisting JSON. |
| Safe Markdown Rendering | `src/components/MarkdownRenderer.tsx` | Renders formatted notes and code blocks using React elements without raw HTML injection. |
| Dependency Audit (`bun audit`) | `package.json`, `bun.lock` | Audited lockfile dependencies: 25 advisories (21 high, 4 moderate) exist solely inside build-time `electron-builder` packaging dependencies (`tar`, `glob`, `minimatch` via `app-builder-lib` / `dmg-builder`), not in the runtime Express/Vite server or browser bundle. |

---

## PoC Verification

### Arbitrary URL Fetch on Ollama Proxy

#### Summary
| Field | Value |
|---|---|
| Issue Type | Server-Side Request Forgery on Proxy Parameter |
| Impact | High |
| Affected File | `server.ts:68`, `server.ts:652` |
| Test Scenario | `GET /api/ollama/tags?baseUrl=http://169.254.169.254/latest/meta-data/` |

#### How It Was Fixed
`parseSafeOllamaBaseUrl` parses the input using `URL`, rejects any URL containing credentials, paths, query strings, or fragments, and strictly allowlists only `http://localhost:11434` and `http://127.0.0.1:11434`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `GET /api/ollama/tags` reads `req.query.baseUrl` (`http://169.254.169.254/latest/meta-data/`) and passes it to `parseSafeOllamaBaseUrl` (`server.ts:657`). | Passed to validator before any `fetch` call. |
| 2 | `parseSafeOllamaBaseUrl` detects non-empty pathname and non-localhost origin (`server.ts:76-88`) and throws an error. | Execution aborts before `fetch`. |
| 3 | The catch block responds with HTTP `400` JSON: `{"error":"Invalid Ollama Base URL. Only http://localhost:11434 or http://127.0.0.1:11434 is allowed."}` (`server.ts:659`). | Blocked safely (verified live via `curl`). |

### Unauthenticated WebSocket Room Access

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Session Token Authorization on WebSocket Rooms |
| Impact | High |
| Affected File | `server.ts:1364`, `src/utils/storage.ts:27` |
| Test Scenario | Connecting to `ws://127.0.0.1:3000/ws?room=123456&role=companion` (missing token) and `?room=AbCdEfGh1234&token=WrongToken...` |

#### How It Was Fixed
Rooms now require a 12–64 character alphanumeric ID generated via `crypto.getRandomValues` plus a 16–128 character session token hashed with SHA-256 and checked via `crypto.timingSafeEqual`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Client opens `/ws` without a valid room length or token (`server.ts:1373`). | Immediately fails validation. |
| 2 | Server calls `ws.close(4401, 'Valid room ID and session token required.')` and returns before registering message handlers or sending `room:init`. | Connection closed with `4401` and `0` messages received (verified via Node `ws` client). |
| 3 | A companion connecting to an active room with an incorrect token fails `crypto.timingSafeEqual` (`server.ts:1390`) and receives close code `4403` with `0` messages. | Room hijacking prevented. |

### Invalid API Key & Malformed JSON Response Handling

#### Summary
| Field | Value |
|---|---|
| Issue Type | Premature SSE 200 Headers & Unhandled Body-Parser HTML Errors |
| Impact | Medium |
| Affected File | `server.ts:399`, `server.ts:728` |
| Test Scenario | `POST /api/ai/answer` with malformed JSON `{bad-json` and with header `x-gemini-api-key: invalid-key-test-123` |

#### How It Was Fixed
Added JSON `SyntaxError` middleware returning HTTP `400` JSON, and updated `streamWithSearchGroundingFallback` to await the first Gemini response step before calling `startSseStream(res)`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Malformed `{bad-json` triggers `express.json` `SyntaxError` and enters the error middleware (`server.ts:406`). | Returns HTTP `400` `{"error":"Invalid JSON payload"}` instead of HTML. |
| 2 | A valid JSON request with an invalid API key calls `iterator.next()` (`server.ts:728`) prior to `startSseStream(res)`. | Gemini rejects the key before SSE headers are sent. |
| 3 | Catch block sees `!res.headersSent` (`server.ts:850`) and returns HTTP `401` JSON `{"error":"Invalid Gemini API Key. Please check your key in Settings (⚙️)."}`. | Frontend displays the exact error and clears the spinner (verified via `curl`). |
