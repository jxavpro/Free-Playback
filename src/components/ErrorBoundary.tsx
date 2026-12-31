import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "Unexpected rendering error",
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[Free-Playback ErrorBoundary]", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen bg-[#0d0f14] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#131823] border border-rose-500/40 rounded-xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-rose-500/15 border border-rose-500/40 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5 text-rose-400" />
              </div>
              <div>
                <h1 className="text-sm font-bold text-white">Display Engine Recovered from Error</h1>
                <p className="text-xs text-slate-400">Free-Playback caught an unexpected crash before exiting.</p>
              </div>
            </div>

            <pre className="text-[11px] font-mono text-rose-300 bg-[#090c12] border border-[#22293a] rounded p-3 overflow-auto max-h-32 whitespace-pre-wrap">
              {this.state.message}
            </pre>

            <div className="flex items-center gap-2">
              <button
                onClick={() => this.setState({ hasError: false, message: "" })}
                className="flex-1 py-2 rounded bg-cyan-500 hover:bg-cyan-400 text-[#05151a] text-xs font-bold flex items-center justify-center gap-1.5 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Resume Console
              </button>
              <button
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded bg-[#1d2536] hover:bg-[#27324a] text-slate-200 text-xs font-semibold transition"
              >
                Reload App
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
