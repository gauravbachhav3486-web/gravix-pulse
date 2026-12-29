import { env, pipeline, type AutomaticSpeechRecognitionPipeline, type ProgressInfo } from '@huggingface/transformers';

const WHISPER_MODEL_ID = 'Xenova/whisper-tiny';
const IDB_NAME = 'gravix-whisper-cache';
const IDB_STORE = 'model-files';
const IDB_VERSION = 1;

interface CachedRecord {
  url: string;
  buffer: ArrayBuffer;
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  cachedAt: number;
}

function openWhisperDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'url' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function createIndexedDbCache() {
  let dbPromise: Promise<IDBDatabase | null> | null = null;
  const getDb = () => {
    if (!dbPromise) dbPromise = openWhisperDb();
    return dbPromise;
  };

  return {
    async match(request: string): Promise<Response | undefined> {
      const db = await getDb();
      if (!db) return undefined;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const store = tx.objectStore(IDB_STORE);
          const req = store.get(request);
          req.onsuccess = () => {
            const rec = req.result as CachedRecord | undefined;
            if (!rec?.buffer) {
              resolve(undefined);
              return;
            }
            resolve(
              new Response(rec.buffer, {
                status: rec.status || 200,
                statusText: rec.statusText || 'OK',
                headers: rec.headers || [],
              })
            );
          };
          req.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      });
    },

    async put(request: string, response: Response): Promise<void> {
      const db = await getDb();
      if (!db) return;
      try {
        const cloned = response.clone();
        const buffer = await cloned.arrayBuffer();
        const headers: Array<[string, string]> = [];
        cloned.headers.forEach((value, key) => headers.push([key, value]));
        const record: CachedRecord = {
          url: request,
          buffer,
          status: cloned.status,
          statusText: cloned.statusText,
          headers,
          cachedAt: Date.now(),
        };
        await new Promise<void>((resolve) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } catch {
        // Ignore IndexedDB quota errors gracefully
      }
    },
  };
}

env.allowLocalModels = false;
env.allowRemoteModels = true;
env.useBrowserCache = true;
env.useWasmCache = true;
env.useCustomCache = true;
env.customCache = createIndexedDbCache();

let transcriberPromise: Promise<{
  pipe: AutomaticSpeechRecognitionPipeline;
  backend: 'webgpu' | 'wasm';
}> | null = null;

async function detectWebGpuAvailable(): Promise<boolean> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    if (!gpu?.requestAdapter) return false;
    const adapter = await gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

function postStatus(payload: Record<string, unknown>) {
  self.postMessage(payload);
}

async function getOrInitTranscriber(): Promise<{
  pipe: AutomaticSpeechRecognitionPipeline;
  backend: 'webgpu' | 'wasm';
}> {
  if (transcriberPromise) return transcriberPromise;

  const pending = (async (): Promise<{
    pipe: AutomaticSpeechRecognitionPipeline;
    backend: 'webgpu' | 'wasm';
  }> => {
    const fileBytes = new Map<string, { loaded: number; total: number }>();
    let lastProgressEmitAt = 0;

    const handleProgress = (info: ProgressInfo) => {
      if (info.status === 'initiate' || info.status === 'download') {
        postStatus({
          type: 'progress',
          status: 'downloading',
          progress: 0,
          file: info.file,
        });
        return;
      }

      if (info.status === 'progress_total') {
        const pct = Math.max(0, Math.min(100, Math.round(info.progress)));
        postStatus({
          type: 'progress',
          status: 'downloading',
          progress: pct,
          loadedBytes: info.loaded,
          totalBytes: info.total,
        });
        return;
      }

      if (info.status === 'progress') {
        fileBytes.set(info.file, { loaded: info.loaded, total: info.total || 0 });
        const now = Date.now();
        if (now - lastProgressEmitAt < 120 && info.progress < 100) return;
        lastProgressEmitAt = now;

        let loadedSum = 0;
        let totalSum = 0;
        for (const entry of fileBytes.values()) {
          loadedSum += entry.loaded;
          totalSum += entry.total;
        }
        const pct =
          totalSum > 0
            ? Math.min(100, Math.round((loadedSum / totalSum) * 100))
            : Math.round(info.progress);
        postStatus({
          type: 'progress',
          status: 'downloading',
          progress: pct,
          loadedBytes: loadedSum,
          totalBytes: totalSum,
          file: info.file,
        });
      }
    };

    const canUseWebGpu = await detectWebGpuAvailable();

    if (canUseWebGpu) {
      try {
        postStatus({ type: 'progress', status: 'loading', progress: 0, backend: 'webgpu' });
        const pipe = await pipeline('automatic-speech-recognition', WHISPER_MODEL_ID, {
          device: 'webgpu',
          dtype: 'q8',
          progress_callback: handleProgress,
        });
        postStatus({ type: 'ready', backend: 'webgpu' });
        return { pipe, backend: 'webgpu' };
      } catch {
        // Fall through cleanly to WASM backend
      }
    }

    postStatus({ type: 'progress', status: 'loading', progress: 0, backend: 'wasm' });
    const pipe = await pipeline('automatic-speech-recognition', WHISPER_MODEL_ID, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: handleProgress,
    });
    postStatus({ type: 'ready', backend: 'wasm' });
    return { pipe, backend: 'wasm' };
  })().catch((err) => {
    transcriberPromise = null;
    throw err;
  });

  transcriberPromise = pending;
  return pending;
}

self.onmessage = async (event: MessageEvent) => {
  const data = event.data as
    | { type: 'preload'; requestId?: string }
    | {
        type: 'transcribe';
        requestId: string;
        audio: Float32Array;
        language?: string | null;
      };

  if (data.type === 'preload') {
    try {
      const { backend } = await getOrInitTranscriber();
      self.postMessage({ type: 'preloaded', requestId: data.requestId, backend });
    } catch (err) {
      self.postMessage({
        type: 'error',
        requestId: data.requestId,
        error: err instanceof Error ? err.message : 'Failed to load offline Whisper model.',
      });
    }
    return;
  }

  if (data.type === 'transcribe') {
    try {
      const { pipe, backend } = await getOrInitTranscriber();
      const options: Record<string, unknown> = {
        task: 'transcribe',
        chunk_length_s: 20,
        stride_length_s: 4,
      };
      if (data.language) {
        options.language = data.language;
      }

      const result = (await pipe(data.audio, options)) as { text?: string };
      self.postMessage({
        type: 'result',
        requestId: data.requestId,
        text: (result?.text ?? '').trim(),
        backend,
      });
    } catch (err) {
      self.postMessage({
        type: 'error',
        requestId: data.requestId,
        error: err instanceof Error ? err.message : 'Local Whisper transcription failed.',
      });
    }
  }
};
