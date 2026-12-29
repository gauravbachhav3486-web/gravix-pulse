import { useEffect, useRef, useState } from 'react';
import { Camera, Code2, Send, Sparkles, Wifi, WifiOff, Zap } from 'lucide-react';
import type { AnswerCard, TranscriptEntry } from '../types/copilot';
import { MarkdownRenderer } from './MarkdownRenderer';

interface CompanionMobileViewProps {
  roomCode: string;
  roomToken: string;
  mode: 'phone' | 'mini-hud';
}

export function CompanionMobileView({ roomCode, roomToken, mode }: CompanionMobileViewProps) {
  const [connected, setConnected] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [desktopCount, setDesktopCount] = useState(0);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [answers, setAnswers] = useState<AnswerCard[]>([]);
  const [customPrompt, setCustomPrompt] = useState('');
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    document.title = mode === 'mini-hud' ? 'Gravix-Pulse Mini HUD' : `Gravix-Pulse Phone · ${roomCode}`;
    if (!roomToken || roomToken.length < 16) {
      setConnected(false);
      setAuthError('Missing or invalid room session token. Please scan the latest QR code from Settings -> Phone Sync.');
      return;
    }

    setAuthError(null);
    let reconnectTimer: number | null = null;
    let isUnmounted = false;

    const connect = () => {
      if (isUnmounted) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws?room=${encodeURIComponent(
        roomCode
      )}&token=${encodeURIComponent(roomToken)}&role=companion`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        setAuthError(null);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            type: string;
            transcript?: TranscriptEntry[];
            answers?: AnswerCard[];
            desktopCount?: number;
            entry?: TranscriptEntry;
            answer?: AnswerCard;
            answerId?: string;
            delta?: string;
            status?: AnswerCard['status'];
          };

          switch (msg.type) {
            case 'room:init': {
              if (msg.transcript) setTranscript(msg.transcript);
              if (msg.answers) setAnswers(msg.answers);
              if (typeof msg.desktopCount === 'number') setDesktopCount(msg.desktopCount);
              break;
            }
            case 'presence:update': {
              if (typeof msg.desktopCount === 'number') setDesktopCount(msg.desktopCount);
              break;
            }
            case 'transcript:add': {
              if (msg.entry) {
                setTranscript((prev) =>
                  prev.some((t) => t.id === msg.entry!.id) ? prev : [...prev, msg.entry!].slice(-100)
                );
              }
              break;
            }
            case 'transcript:clear': {
              setTranscript([]);
              break;
            }
            case 'answer:start': {
              if (msg.answer) {
                setAnswers((prev) =>
                  prev.some((a) => a.id === msg.answer!.id) ? prev : [msg.answer!, ...prev].slice(0, 30)
                );
              }
              break;
            }
            case 'answer:chunk': {
              if (msg.answerId && typeof msg.delta === 'string') {
                setAnswers((prev) =>
                  prev.map((a) =>
                    a.id === msg.answerId
                      ? { ...a, markdownContent: a.markdownContent + msg.delta }
                      : a
                  )
                );
              }
              break;
            }
            case 'answer:done': {
              if (msg.answerId) {
                setAnswers((prev) =>
                  prev.map((a) =>
                    a.id === msg.answerId ? { ...a, status: msg.status || 'complete' } : a
                  )
                );
              }
              break;
            }
          }
        } catch {
          // Ignore malformed message
        }
      };

      ws.onclose = (ev) => {
        setConnected(false);
        if (ev.code === 4401 || ev.code === 4403) {
          setAuthError('Room session token is invalid or expired. Please re-scan the QR code in Settings -> Phone Sync.');
          return;
        }
        if (!isUnmounted) {
          reconnectTimer = window.setTimeout(connect, 2000);
        }
      };
    };

    connect();

    return () => {
      isUnmounted = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [roomCode, roomToken, mode]);

  const sendCommand = (command: string, promptText?: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'companion:command',
          command,
          customPrompt: promptText,
        })
      );
      setStatusFeedback('Sent to desktop');
      setTimeout(() => setStatusFeedback(null), 1400);
    }
  };

  const handleSubmitPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPrompt.trim()) return;
    sendCommand('custom_prompt', customPrompt.trim());
    setCustomPrompt('');
  };

  const latestAnswer = answers[0];
  const recentTranscript = transcript.slice(-4);

  return (
    <div className="min-h-screen bg-[#0A0D12] text-slate-100 flex flex-col">
      {/* Compact Header */}
      <header className="px-4 py-3 border-b border-slate-800/90 bg-[#0D1118]/95 backdrop-blur-md flex items-center justify-between gap-3 sticky top-0 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="text-sm font-semibold text-white whitespace-nowrap">Gravix-Pulse</h1>
          <span className="text-xs text-slate-500 font-mono tabular-nums truncate">
            {roomCode.slice(0, 6)}… · {desktopCount > 0 ? 'Desktop Linked' : 'Waiting for Desktop'}
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs shrink-0">
          {statusFeedback && <span className="text-indigo-400">{statusFeedback}</span>}
          {connected ? (
            <span className="inline-flex items-center gap-1 text-emerald-400">
              <Wifi className="w-3.5 h-3.5" />
              <span>Live</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-amber-400">
              <WifiOff className="w-3.5 h-3.5" />
              <span>{authError ? 'Auth Error' : 'Syncing'}</span>
            </span>
          )}
        </div>
      </header>

      {authError && (
        <div role="alert" className="mx-4 mt-3 rounded-lg border border-red-500/35 bg-red-950/45 px-3 py-2 text-xs text-red-200">
          {authError}
        </div>
      )}

      {/* Remote Quick Triggers */}
      <div className="px-4 py-2.5 border-b border-slate-800/70 bg-[#0E131B] flex items-center gap-2 overflow-x-auto">
        <button
          type="button"
          onClick={() => sendCommand('answer_last')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Zap className="w-3.5 h-3.5" />
          <span>Answer Last</span>
        </button>
        <button
          type="button"
          onClick={() => sendCommand('snap_screen')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Camera className="w-3.5 h-3.5" />
          <span>Paste / Image</span>
        </button>
        <button
          type="button"
          onClick={() => sendCommand('shorter')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 border border-slate-700 hover:border-slate-500 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Shorter</span>
        </button>
        <button
          type="button"
          onClick={() => sendCommand('code_only')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 border border-slate-700 hover:border-slate-500 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Code2 className="w-3.5 h-3.5" />
          <span>Code Only</span>
        </button>
      </div>

      {/* Live Subtitle Strip for Mini-HUD Popup */}
      {mode === 'mini-hud' && recentTranscript.length > 0 && (
        <div className="px-3.5 py-2 border-b border-slate-800/80 bg-[#0D131D] flex items-center gap-2 text-xs">
          <span className="font-mono text-[10px] text-emerald-300 shrink-0 uppercase">
            {recentTranscript[recentTranscript.length - 1].speaker === 'interviewer' ? 'Heard' : 'You'}
          </span>
          <span className="text-slate-100 truncate">
            {recentTranscript[recentTranscript.length - 1].text}
          </span>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 p-4 space-y-4 overflow-y-auto">
        {latestAnswer ? (
          <div className="rounded-xl border border-slate-800 bg-[#111620] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-400 border-b border-slate-800/80 pb-2">
              <span className="truncate font-medium text-slate-200">{latestAnswer.prompt}</span>
              <span className="font-mono tabular-nums shrink-0">
                {latestAnswer.status === 'streaming' ? 'Streaming...' : latestAnswer.createdAt}
              </span>
            </div>
            <MarkdownRenderer content={latestAnswer.markdownContent} compact />
          </div>
        ) : (
          <div className="rounded-xl border border-slate-800/80 bg-[#111620]/70 p-6 text-center space-y-2">
            <div className="text-sm font-medium text-slate-200">
              Ready for Live Sync
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              When your desktop console listens or analyzes pasted text/images, live answers stream here automatically.
            </p>
          </div>
        )}

        {/* Recent Answers History */}
        {answers.length > 1 && (
          <div className="space-y-3">
            <div className="text-xs font-medium text-slate-400">Earlier Answers</div>
            {answers.slice(1, 5).map((card) => (
              <div key={card.id} className="rounded-lg border border-slate-800/70 bg-[#0E131B] p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="truncate font-medium text-slate-300">{card.prompt}</span>
                  <span className="font-mono tabular-nums shrink-0">{card.createdAt}</span>
                </div>
                <MarkdownRenderer content={card.markdownContent} compact />
              </div>
            ))}
          </div>
        )}

        {/* Recent Live Transcript */}
        {recentTranscript.length > 0 && (
          <div className="rounded-xl border border-slate-800/70 bg-[#0E131B] p-3.5 space-y-2">
            <div className="text-xs font-medium text-slate-400">Live Transcript Tail</div>
            <div className="space-y-2">
              {recentTranscript.map((entry) => (
                <div key={entry.id} className="text-xs leading-relaxed">
                  <span className="text-slate-500 font-mono tabular-nums mr-2">
                    {entry.speaker === 'interviewer' ? 'Interviewer' : 'You'} · {entry.timestamp}
                  </span>
                  <span className="text-slate-300">{entry.text}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* Bottom Prompt Input */}
      <form
        onSubmit={handleSubmitPrompt}
        className="p-3 border-t border-slate-800 bg-[#0A0D12] flex items-center gap-2 sticky bottom-0"
      >
        <input
          type="text"
          value={customPrompt}
          onChange={(e) => setCustomPrompt(e.target.value)}
          placeholder="Ask desktop copilot..."
          className="flex-1 px-3 py-2 text-sm rounded-lg bg-[#111620] border border-slate-800 text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
        />
        <button
          type="submit"
          aria-label="Send prompt"
          className="p-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white transition-colors cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
