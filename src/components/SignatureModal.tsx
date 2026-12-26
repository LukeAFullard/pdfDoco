import { useEffect, useMemo, useRef, useState } from "react";
import { Image as ImageIcon, PenTool, RotateCcw, Trash2, Type, Upload, X } from "lucide-react";
import { ingestImageFile } from "../pdf/imageInput";
import {
  inspectSignatureTransparency,
  processUploadedSignatureImage,
  renderTypedSignatureToPng,
  trimSignatureStrokes,
  typedSignatureFont,
  type TypedSignatureStyle,
} from "../pdf/signatureImage";
import { makeId } from "../state/workspaceReducer";
import type { SavedSignature } from "../state/signatureStore";
import type { InkColor, SignaturePoint, SignatureStroke } from "../state/types";
import { toExactArrayBuffer } from "../util/bytes";
import { useNativeDialog } from "./useNativeDialog";

export const INK_COLORS: Array<{ value: InkColor; label: string }> = [
  { value: "#111827", label: "Black" },
  { value: "#163E9C", label: "Signing blue" },
  { value: "#0F2942", label: "Deep navy" },
];

type Tab = "draw" | "image" | "type";

const PAD_W = 600;
const PAD_H = 220;

interface SignatureModalProps {
  slot: "signature" | "initials";
  defaultColor?: InkColor;
  onConfirm: (sig: SavedSignature, remember: boolean) => void;
  onCancel: () => void;
}

const CHECKER_STYLE: React.CSSProperties = {
  backgroundImage:
    "linear-gradient(45deg, #e5e7eb 25%, transparent 25%), linear-gradient(-45deg, #e5e7eb 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e5e7eb 75%), linear-gradient(-45deg, transparent 75%, #e5e7eb 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
  backgroundColor: "#ffffff",
};

function drawPadStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: SignatureStroke[],
  color: InkColor,
  width: number,
  height: number
) {
  ctx.clearRect(0, 0, width, height);
  // Subtle baseline guide
  ctx.save();
  ctx.strokeStyle = "rgba(15, 20, 26, 0.14)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  const baselineY = Math.round(height * 0.78) + 0.5;
  ctx.beginPath();
  ctx.moveTo(28, baselineY);
  ctx.lineTo(width - 28, baselineY);
  ctx.stroke();
  ctx.restore();

  const baseW = 4.2;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const stroke of strokes) {
    const pts = stroke.points;
    if (pts.length === 0) continue;
    if (pts.length === 1) {
      const r = baseW * (0.45 + pts[0].p * 0.9) * 0.5;
      ctx.beginPath();
      ctx.arc(pts[0].x * width, pts[0].y * height, r, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const avgP = (a.p + b.p) * 0.5;
      ctx.lineWidth = baseW * (0.45 + avgP * 0.9);
      ctx.beginPath();
      ctx.moveTo(a.x * width, a.y * height);
      ctx.lineTo(b.x * width, b.y * height);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function SignatureModal({
  slot,
  defaultColor = "#111827",
  onConfirm,
  onCancel,
}: SignatureModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeStrokeRef = useRef<SignatureStroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const activePointerTypeRef = useRef<string | null>(null);
  const lastPenTimeRef = useRef(0);
  const lastSampleRef = useRef<{ x: number; y: number; t: number } | null>(null);

  const [tab, setTab] = useState<Tab>("draw");
  const [inkColor, setInkColor] = useState<InkColor>(defaultColor);
  const [remember, setRemember] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Draw state
  const [strokes, setStrokes] = useState<SignatureStroke[]>([]);

  // Image state
  const [rawImage, setRawImage] = useState<{ bytes: Uint8Array; mime: string; name: string } | null>(null);
  const [removeBg, setRemoveBg] = useState(true);
  const [threshold, setThreshold] = useState(55);
  const [tintColor, setTintColor] = useState<InkColor | "original">("original");
  const [processedImg, setProcessedImg] = useState<{ pngBytes: Uint8Array; aspectRatio: number } | null>(
    null
  );
  const [imgDragOver, setImgDragOver] = useState(false);

  // Type state
  const [typedText, setTypedText] = useState("");
  const [typedStyle, setTypedStyle] = useState<TypedSignatureStyle>("script");

  useNativeDialog(dialogRef, onCancel);

  // Redraw Draw canvas whenever strokes or ink color changes
  useEffect(() => {
    if (tab !== "draw") return;
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    drawPadStrokes(ctx, strokes, inkColor, PAD_W, PAD_H);
  }, [tab, strokes, inkColor]);

  // Process uploaded image whenever options change
  useEffect(() => {
    if (!rawImage) {
      setProcessedImg(null);
      return;
    }
    let cancelled = false;
    void processUploadedSignatureImage(rawImage.bytes, rawImage.mime, {
      removeBackground: removeBg,
      threshold,
      tintColor,
    })
      .then((res) => {
        if (!cancelled) {
          setProcessedImg({ pngBytes: res.pngBytes, aspectRatio: res.aspectRatio });
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError((err as Error)?.message || "Could not process signature image.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rawImage, removeBg, threshold, tintColor]);

  const previewUrl = useMemo(() => {
    if (!processedImg) return null;
    return URL.createObjectURL(
      new Blob([toExactArrayBuffer(processedImg.pngBytes)], { type: "image/png" })
    );
  }, [processedImg]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const loadSignatureFile = async (file: File) => {
    setError(null);
    const res = await ingestImageFile(file);
    if (res.status !== "ok") {
      setError(res.message);
      return;
    }
    const mime = res.source.imageMime ?? "image/png";
    const hadAlpha = await inspectSignatureTransparency(res.source.bytes, mime).catch(() => false);
    setRemoveBg(!hadAlpha);
    setRawImage({ bytes: res.source.bytes, mime, name: file.name });
  };

  const toPadPoint = (clientX: number, clientY: number, pressure: number, pointerType: string): SignaturePoint => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
    const y = Math.max(0, Math.min(1, (clientY - r.top) / Math.max(1, r.height)));
    let p = 0.5;
    if (pointerType === "pen" && pressure > 0) {
      p = Math.max(0.08, Math.min(1, pressure));
    } else {
      const now = performance.now();
      const prev = lastSampleRef.current;
      if (prev) {
        const dt = Math.max(4, now - prev.t);
        const dist = Math.hypot(x - prev.x, y - prev.y);
        const speed = dist / dt; // normalized units per ms
        p = Math.max(0.22, Math.min(0.85, 0.85 - speed * 38));
      }
      lastSampleRef.current = { x, y, t: now };
    }
    return { x, y, p };
  };

  const handlePadPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    // Basic palm rejection: ignore touch events while a pen is active or right after pen lift.
    if (e.pointerType === "touch") {
      if (activePointerTypeRef.current === "pen") return;
      if (performance.now() - lastPenTimeRef.current < 500) return;
    }
    if (e.pointerType === "pen") {
      lastPenTimeRef.current = performance.now();
    }
    e.preventDefault();
    e.stopPropagation();
    const c = canvasRef.current;
    if (!c) return;
    try {
      c.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic PointerEvents or browsers without active capture throw NotFoundError.
    }
    activePointerIdRef.current = e.pointerId;
    activePointerTypeRef.current = e.pointerType;
    lastSampleRef.current = null;
    const pt = toPadPoint(e.clientX, e.clientY, e.pressure, e.pointerType);
    const stroke: SignatureStroke = { points: [pt] };
    activeStrokeRef.current = stroke;
    const next = [...strokes, stroke];
    const ctx = c.getContext("2d");
    if (ctx) drawPadStrokes(ctx, next, inkColor, PAD_W, PAD_H);
  };

  const handlePadPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId || !activeStrokeRef.current) return;
    if (e.pointerType === "pen") {
      lastPenTimeRef.current = performance.now();
    }
    e.preventDefault();
    const native = e.nativeEvent as PointerEvent;
    const coalesced =
      typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    const events = coalesced.length > 0 ? coalesced : [native];
    for (const ev of events) {
      const pt = toPadPoint(ev.clientX, ev.clientY, ev.pressure, ev.pointerType);
      const pts = activeStrokeRef.current.points;
      const prev = pts[pts.length - 1];
      if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.002) {
        pts.push(pt);
      }
    }
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (ctx) drawPadStrokes(ctx, [...strokes, activeStrokeRef.current], inkColor, PAD_W, PAD_H);
  };

  const finishPadStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    activePointerIdRef.current = null;
    activePointerTypeRef.current = null;
    lastSampleRef.current = null;
    if (e.pointerType === "pen") {
      lastPenTimeRef.current = performance.now();
    }
    if (finished && finished.points.length > 0) {
      setStrokes((prev) => [...prev, { points: [...finished.points] }]);
      setError(null);
    }
  };

  const canConfirm =
    (tab === "draw" && strokes.length > 0) ||
    (tab === "image" && processedImg !== null) ||
    (tab === "type" && typedText.trim().length > 0);

  const handleConfirm = async () => {
    if (!canConfirm || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      if (tab === "draw") {
        const trimmed = trimSignatureStrokes(strokes);
        if (!trimmed) {
          setError("Draw your signature first.");
          return;
        }
        onConfirm(
          {
            id: makeId("sig"),
            slot,
            kind: "vector",
            color: inkColor,
            strokes: trimmed.strokes,
            aspectRatio: trimmed.aspectRatio,
            createdAt: Date.now(),
          },
          remember
        );
      } else if (tab === "image" && processedImg) {
        onConfirm(
          {
            id: makeId("sig"),
            slot,
            kind: "image",
            pngBytes: processedImg.pngBytes,
            aspectRatio: processedImg.aspectRatio,
            createdAt: Date.now(),
          },
          remember
        );
      } else if (tab === "type") {
        const rendered = await renderTypedSignatureToPng(typedText, typedStyle, inkColor);
        onConfirm(
          {
            id: makeId("sig"),
            slot,
            kind: "image",
            pngBytes: rendered.pngBytes,
            aspectRatio: rendered.aspectRatio,
            createdAt: Date.now(),
          },
          remember
        );
      }
    } catch (err: unknown) {
      setError((err as Error)?.message || "Could not create signature.");
    } finally {
      setSubmitting(false);
    }
  };

  const noun = slot === "initials" ? "initials" : "signature";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="sig-dialog-title"
      className="m-auto w-[calc(100vw-16px)] max-w-xl rounded-panel bg-transparent p-0"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === dialogRef.current) onCancel();
      }}
    >
      <div
        className="max-h-[92vh] overflow-y-auto rounded-panel border border-line bg-sheet p-4 text-ink shadow-xl sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 id="sig-dialog-title" className="text-sm font-semibold text-ink">
              Add {noun}
            </h1>
            <p className="mt-0.5 text-xs text-ink-soft">
              Draw with a stylus, finger, or mouse, upload a photo, or type it.
            </p>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close"
            className="rounded-control p-1 text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode tabs */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Signature source"
            className="inline-flex rounded-control border border-line bg-page p-0.5 text-xs"
          >
            {(
              [
                { id: "draw", label: "Draw", Icon: PenTool },
                { id: "image", label: "Image", Icon: ImageIcon },
                { id: "type", label: "Type", Icon: Type },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => {
                  setTab(id);
                  setError(null);
                }}
                className={`inline-flex h-8 items-center gap-1.5 rounded-[3px] px-3 font-medium transition-colors ${
                  tab === id ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          {tab !== "image" && (
            <div className="flex items-center gap-1.5" role="group" aria-label="Ink color">
              {INK_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setInkColor(c.value)}
                  aria-label={c.label}
                  aria-pressed={inkColor === c.value}
                  title={c.label}
                  className={`h-6 w-6 rounded-full border-2 transition-transform ${
                    inkColor === c.value ? "scale-110 border-cobalt ring-2 ring-cobalt/30" : "border-white shadow-sm"
                  }`}
                  style={{ backgroundColor: c.value }}
                />
              ))}
            </div>
          )}
        </div>

        {/* Tab bodies */}
        <div className="mt-4">
          {tab === "draw" && (
            <div>
              <div className="overflow-hidden rounded-control border border-line bg-white shadow-inner">
                <canvas
                  ref={canvasRef}
                  width={PAD_W}
                  height={PAD_H}
                  aria-label={`Draw your ${noun}`}
                  onPointerDown={handlePadPointerDown}
                  onPointerMove={handlePadPointerMove}
                  onPointerUp={finishPadStroke}
                  onPointerCancel={finishPadStroke}
                  onLostPointerCapture={finishPadStroke}
                  style={{ WebkitUserSelect: "none", userSelect: "none" }}
                  className="block h-[180px] w-full cursor-crosshair touch-none bg-white sm:h-[220px]"
                />
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                <span className="text-ink-soft">
                  Stylus pressure supported. Exported as crisp vector strokes.
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={strokes.length === 0}
                    onClick={() => setStrokes((prev) => prev.slice(0, -1))}
                    className="inline-flex h-7 items-center gap-1 rounded-control border border-line px-2 text-ink hover:bg-cobalt-subtle disabled:opacity-40"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Undo
                  </button>
                  <button
                    type="button"
                    disabled={strokes.length === 0}
                    onClick={() => setStrokes([])}
                    className="inline-flex h-7 items-center gap-1 rounded-control border border-line px-2 text-ink hover:bg-over-bg hover:text-over disabled:opacity-40"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === "image" && (
            <div className="space-y-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,.heic,.heif"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void loadSignatureFile(f);
                  e.target.value = "";
                }}
              />
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setImgDragOver(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setImgDragOver(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setImgDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void loadSignatureFile(f);
                }}
                className={`flex min-h-[168px] flex-col items-center justify-center rounded-control border-2 border-dashed p-4 transition-colors ${
                  imgDragOver ? "border-cobalt bg-cobalt-subtle/40" : "border-line bg-page"
                }`}
              >
                {previewUrl ? (
                  <div className="flex w-full flex-col items-center gap-2">
                    <div
                      className="flex h-36 w-full items-center justify-center rounded-control border border-line p-3"
                      style={CHECKER_STYLE}
                    >
                      <img
                        src={previewUrl}
                        alt="Processed signature preview"
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                    <div className="flex items-center gap-2 text-xs text-ink-soft">
                      <span className="truncate">{rawImage?.name}</span>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="font-medium text-cobalt hover:underline"
                      >
                        Choose another
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="text-center">
                    <Upload className="mx-auto h-6 w-6 text-ink-soft" />
                    <p className="mt-2 text-xs font-medium text-ink">
                      Drop a photo of your {noun} on paper, or a transparent PNG
                    </p>
                    <p className="mt-1 text-[11px] text-ink-soft">
                      PNG, JPEG, WebP, or HEIC — metadata is stripped automatically in your browser.
                    </p>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="mt-3 h-8 rounded-control border border-line bg-sheet px-3 text-xs font-medium text-ink hover:border-cobalt hover:text-cobalt"
                    >
                      Choose image…
                    </button>
                  </div>
                )}
              </div>

              {rawImage && (
                <div className="space-y-2.5 rounded-control border border-line bg-page p-3 text-xs">
                  <label className="flex cursor-pointer items-center gap-2 font-medium text-ink">
                    <input
                      type="checkbox"
                      checked={removeBg}
                      onChange={(e) => setRemoveBg(e.target.checked)}
                      className="h-3.5 w-3.5 accent-cobalt"
                    />
                    Remove paper background
                  </label>
                  {removeBg && (
                    <label className="flex items-center gap-3 text-ink-soft">
                      <span className="shrink-0">Cleanup</span>
                      <input
                        type="range"
                        min={15}
                        max={90}
                        value={threshold}
                        onChange={(e) => setThreshold(Number(e.target.value))}
                        className="flex-1"
                      />
                      <span className="tabular w-7 text-right font-mono text-[11px]">{threshold}</span>
                    </label>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-ink-soft">Ink color</span>
                    <button
                      type="button"
                      onClick={() => setTintColor("original")}
                      aria-pressed={tintColor === "original"}
                      className={`h-6 rounded-control border px-2 text-[11px] font-medium ${
                        tintColor === "original"
                          ? "border-cobalt bg-cobalt-subtle text-cobalt"
                          : "border-line bg-sheet text-ink"
                      }`}
                    >
                      Original
                    </button>
                    {INK_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => setTintColor(c.value)}
                        aria-pressed={tintColor === c.value}
                        title={c.label}
                        aria-label={`Recolor ${c.label}`}
                        className={`h-6 w-6 rounded-full border-2 ${
                          tintColor === c.value
                            ? "border-cobalt ring-2 ring-cobalt/30"
                            : "border-white shadow-sm"
                        }`}
                        style={{ backgroundColor: c.value }}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "type" && (
            <div className="space-y-3">
              <div>
                <label htmlFor="typed-sig-input" className="block text-xs font-medium text-ink">
                  {slot === "initials" ? "Your initials" : "Full name"}
                </label>
                <input
                  id="typed-sig-input"
                  type="text"
                  autoFocus
                  value={typedText}
                  onChange={(e) => setTypedText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      e.preventDefault();
                      void handleConfirm();
                    }
                  }}
                  placeholder={slot === "initials" ? "J.D." : "Jane Doe"}
                  className="mt-1 h-9 w-full rounded-control border border-line bg-page px-3 text-sm text-ink outline-none focus:border-cobalt"
                />
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {(
                  [
                    { id: "script", label: "Script" },
                    { id: "serif", label: "Classic italic" },
                    { id: "sans", label: "Clean sans" },
                  ] as const
                ).map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={typedStyle === id}
                    onClick={() => setTypedStyle(id)}
                    className={`flex h-20 flex-col items-center justify-center rounded-control border px-2 transition-colors ${
                      typedStyle === id
                        ? "border-cobalt bg-cobalt-subtle/40 ring-1 ring-cobalt"
                        : "border-line bg-white hover:border-cobalt/60"
                    }`}
                  >
                    <span
                      className="max-w-full truncate px-1 text-2xl leading-none"
                      style={{
                        fontFamily: typedSignatureFont(id, 24).replace(/^(?:italic |600 )?\d+px /, ""),
                        fontStyle: id === "serif" ? "italic" : "normal",
                        fontWeight: id === "sans" ? 600 : 400,
                        color: inkColor,
                      }}
                    >
                      {typedText.trim() || (slot === "initials" ? "J.D." : "Jane Doe")}
                    </span>
                    <span className="mt-2 text-[10px] font-medium text-ink-soft">{label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {error && (
          <p className="mt-3 rounded-control bg-over-bg px-2.5 py-2 text-xs text-over">{error}</p>
        )}

        {/* Privacy toggle & actions */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-soft">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="h-3.5 w-3.5 accent-cobalt"
            />
            <span>Remember on this device</span>
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="h-8 rounded-control border border-line px-3 text-xs font-medium text-ink hover:bg-cobalt-subtle"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canConfirm || submitting}
              onClick={() => void handleConfirm()}
              className="h-8 rounded-control bg-cobalt px-3 text-xs font-medium text-white hover:bg-cobalt-hover disabled:opacity-45 dark:text-[#0F141A]"
            >
              {submitting ? "Preparing…" : `Use ${noun}`}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
