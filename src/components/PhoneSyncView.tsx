import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, RefreshCw, Smartphone } from 'lucide-react';
import type { RoomPresence } from '../types/copilot';

interface PhoneSyncViewProps {
  roomCode: string;
  presence: RoomPresence;
  onRegenerateRoom: () => void;
}

export function PhoneSyncView({ roomCode, presence, onRegenerateRoom }: PhoneSyncViewProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const companionUrl = `${window.location.origin}/?companion=${encodeURIComponent(roomCode)}`;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(companionUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: '#0A0D12',
        light: '#F8FAFC',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [companionUrl]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(companionUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-8">
      <div className="border-b border-slate-800/80 pb-6 space-y-1">
        <h1 className="text-2xl font-semibold text-white">Second-Device Phone Companion Sync</h1>
        <p className="text-sm text-slate-400">
          When an interview requires sharing your entire desktop screen, stream all live transcripts and AI answers
          directly to your phone—completely invisible on your shared computer display.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
        {/* Left: QR Pairing Card */}
        <div className="rounded-xl border border-slate-800 bg-[#111620] p-6 flex flex-col items-center justify-center space-y-5">
          {qrDataUrl ? (
            <div className="p-3 rounded-xl bg-slate-50">
              <img
                src={qrDataUrl}
                alt="Phone Companion QR Code"
                className="w-48 h-48 block"
              />
            </div>
          ) : (
            <div className="w-48 h-48 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center text-xs text-slate-500">
              Generating QR...
            </div>
          )}

          <div className="text-center space-y-1">
            <div className="text-xs text-slate-400">Session Room Code</div>
            <div className="text-2xl font-mono font-semibold tracking-widest text-white tabular-nums">
              {roomCode}
            </div>
          </div>

          <div className="flex items-center gap-3 w-full">
            <button
              type="button"
              onClick={handleCopy}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Link Copied' : 'Copy Phone URL'}</span>
            </button>

            <button
              type="button"
              onClick={onRegenerateRoom}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-300 border border-slate-700 hover:border-slate-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>New Code</span>
            </button>
          </div>
        </div>

        {/* Right: Live Sync Status & Instructions */}
        <div className="rounded-xl border border-slate-800 bg-[#111620] p-6 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-2.5 text-sm font-medium text-white">
                <Smartphone className="w-4 h-4 text-indigo-400" />
                <span>Real-Time Room Connection</span>
              </div>
              <span
                className={`text-xs font-mono tabular-nums ${
                  presence.connected ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {presence.connected ? 'WebSocket Active' : 'Connecting...'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4 py-2">
              <div className="space-y-1">
                <div className="text-xs text-slate-400">Desktop Consoles</div>
                <div className="text-xl font-mono font-semibold text-white tabular-nums">
                  {presence.desktopCount}
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-xs text-slate-400">Paired Phones</div>
                <div className="text-xl font-mono font-semibold text-indigo-400 tabular-nums">
                  {presence.companionCount}
                </div>
              </div>
            </div>

            <div className="space-y-2.5 pt-2 text-sm text-slate-300">
              <div className="font-medium text-slate-100">How to use during full-screen share:</div>
              <ol className="space-y-2 text-xs text-slate-400 leading-relaxed list-decimal list-inside">
                <li>Scan the QR code above with your phone camera (no login required).</li>
                <li>Keep this desktop tab minimized or switched to Panic Camouflage (<kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-200">Ctrl+Shift+H</kbd>).</li>
                <li>Audio capture continues silently in the background while live answers stream straight to your phone.</li>
                <li>Tap <strong className="text-slate-200">Answer Last</strong>, <strong className="text-slate-200">Shorter</strong>, or <strong className="text-slate-200">Code Only</strong> directly from your phone.</li>
              </ol>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-800/80 text-xs text-slate-500 break-all font-mono">
            {companionUrl}
          </div>
        </div>
      </div>
    </div>
  );
}
