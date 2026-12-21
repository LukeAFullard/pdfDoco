import { useState } from "react";
import { Lock, X } from "lucide-react";

interface PasswordModalProps {
  fileName: string;
  wrongPassword: boolean;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}

export function PasswordModal({
  fileName,
  wrongPassword,
  onSubmit,
  onCancel,
}: PasswordModalProps) {
  const [password, setPassword] = useState("");

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Unlock encrypted PDF"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[1px]"
    >
      <div className="w-full max-w-sm rounded-panel border border-line bg-sheet p-5 shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-semibold text-ink">Password required</h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="rounded-control p-0.5 text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-2 text-xs text-ink-soft">
          <span className="font-medium text-ink">{fileName}</span> is encrypted. The password stays
          strictly in memory and is never saved.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(password);
          }}
          className="mt-4 space-y-3"
        >
          <div>
            <input
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter PDF password"
              className="h-9 w-full rounded-control border border-line bg-page px-3 text-sm text-ink outline-none focus:border-cobalt"
            />
            {wrongPassword && (
              <p className="mt-1.5 text-xs text-over">Incorrect password. Please try again.</p>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="h-8 rounded-control border border-line px-3 text-xs font-medium text-ink hover:bg-cobalt-subtle"
            >
              Skip file
            </button>
            <button
              type="submit"
              className="h-8 rounded-control bg-cobalt px-3 text-xs font-medium text-white hover:bg-cobalt-hover dark:text-[#0F141A]"
            >
              Unlock
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
