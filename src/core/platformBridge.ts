export type RuntimeEnvironment = 'electron' | 'chrome-extension' | 'web';

function detectEnvironment(): RuntimeEnvironment {
  if (typeof window === 'undefined') return 'web';

  if (window.gravixElectron?.isElectron) {
    return 'electron';
  }

  try {
    if (window.location.protocol === 'chrome-extension:') {
      return 'chrome-extension';
    }
    const ancestorOrigins = window.location.ancestorOrigins;
    if (
      ancestorOrigins &&
      ancestorOrigins.length > 0 &&
      Array.from(ancestorOrigins).some((origin) => origin.startsWith('chrome-extension://'))
    ) {
      return 'chrome-extension';
    }
    if (typeof document !== 'undefined' && document.referrer.startsWith('chrome-extension://')) {
      return 'chrome-extension';
    }
  } catch {
    // Ignore cross-origin access errors
  }

  return 'web';
}

let captureProtectionState = true;

async function copyTextFallback(text: string): Promise<boolean> {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const platformBridge = {
  getEnvironment(): RuntimeEnvironment {
    return detectEnvironment();
  },

  isDesktop(): boolean {
    return detectEnvironment() === 'electron';
  },

  isChromeExtension(): boolean {
    return detectEnvironment() === 'chrome-extension';
  },

  isWeb(): boolean {
    return detectEnvironment() === 'web';
  },

  isCaptureProtectionEnabled(): boolean {
    return this.isDesktop() && captureProtectionState;
  },

  async toggleCaptureProtection(enabled?: boolean): Promise<boolean> {
    if (!this.isDesktop()) return false;
    const target = typeof enabled === 'boolean' ? enabled : !captureProtectionState;
    captureProtectionState = target;

    const electron = window.gravixElectron;
    if (electron?.toggleCaptureProtection) {
      try {
        const result = await electron.toggleCaptureProtection(target);
        if (typeof result === 'boolean') {
          captureProtectionState = result;
        }
      } catch {
        // Keep requested state if IPC fails transiently
      }
    }
    return captureProtectionState;
  },

  setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): void {
    if (!this.isDesktop()) return;
    window.gravixElectron?.setIgnoreMouseEvents(ignore, options);
  },

  hideWindow(): void {
    if (!this.isDesktop()) return;
    window.gravixElectron?.hideWindow();
  },

  showWindow(): void {
    if (!this.isDesktop()) return;
    window.gravixElectron?.showWindow();
  },

  async copyToClipboard(text: string): Promise<boolean> {
    if (!text) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to legacy execCommand copy for restricted iframe/extension contexts
    }
    return copyTextFallback(text);
  },
};
