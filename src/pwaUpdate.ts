type ApplyUpdateFn = () => void;

let pendingApply: ApplyUpdateFn | null = null;
const listeners = new Set<(apply: ApplyUpdateFn) => void>();

export function notifySwUpdateReady(apply: ApplyUpdateFn): void {
  pendingApply = apply;
  for (const cb of listeners) cb(apply);
}

export function onSwUpdateReady(cb: (apply: ApplyUpdateFn) => void): () => void {
  listeners.add(cb);
  if (pendingApply) cb(pendingApply);
  return () => {
    listeners.delete(cb);
  };
}
