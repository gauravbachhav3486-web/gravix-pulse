import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { sessionStore } from '../core/sessionStore';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/**
 * Global React Error Boundary for Gravix-Pulse.
 * Catches unexpected UI exceptions and renders a sleek top-center recovery pill
 * instead of a blank screen.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Gravix-Pulse] Recovered from unexpected UI error:', error, info);
  }

  private handleReset = (): void => {
    sessionStore.reset();
    this.setState({ hasError: false });
  };

  public render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen w-full bg-[#07090D] flex items-start justify-center">
        <button
          type="button"
          onClick={this.handleReset}
          role="alert"
          className="fixed top-0 left-1/2 -translate-x-1/2 z-[10000] h-[42px] px-4 rounded-b-[20px] border-x border-b border-amber-400/35 bg-[#0A0E16]/95 shadow-[0_14px_38px_rgba(0,0,0,0.72)] inline-flex items-center gap-2.5 text-xs font-medium text-amber-200 hover:text-white hover:border-amber-300/60 transition-colors cursor-pointer whitespace-nowrap"
        >
          <span className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]" />
          <span>HUD Recovered — Click to Reset</span>
          <RotateCcw className="w-3.5 h-3.5 text-amber-300" />
        </button>
      </div>
    );
  }
}
