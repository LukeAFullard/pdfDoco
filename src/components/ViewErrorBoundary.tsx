import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCw } from "lucide-react";

interface ViewErrorBoundaryProps {
  label: string;
  onClose?: () => void;
  children: ReactNode;
}

interface ViewErrorBoundaryState {
  error: Error | null;
}

/**
 * Calm recovery boundary for lazily loaded views (Compare, Page Studio, Flipbook)
 * so a transient chunk fetch or runtime failure never blanks out the whole app.
 */
export class ViewErrorBoundary extends Component<ViewErrorBoundaryProps, ViewErrorBoundaryState> {
  state: ViewErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ViewErrorBoundaryState {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error is already captured in state for user-facing recovery UI.
  }

  private handleRetry = () => {
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div
        role="alert"
        className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-[1px]"
      >
        <div className="w-full max-w-sm rounded-panel border border-line bg-sheet p-5 text-ink shadow-xl">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-over" />
            <div>
              <h2 className="text-sm font-semibold text-ink">
                Couldn&apos;t open {this.props.label}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                This view failed to load — usually from a brief network or cache interruption. Your
                open documents are still safe.
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap justify-end gap-2">
            {this.props.onClose && (
              <button
                type="button"
                onClick={this.props.onClose}
                className="h-8 rounded-control border border-line px-3 text-xs font-medium text-ink hover:bg-cobalt-subtle"
              >
                Close
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="h-8 rounded-control border border-line px-3 text-xs font-medium text-ink hover:bg-cobalt-subtle"
            >
              Reload page
            </button>
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex h-8 items-center gap-1.5 rounded-control bg-cobalt px-3 text-xs font-medium text-white hover:bg-cobalt-hover dark:text-[#0F141A]"
            >
              <RotateCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }
}
