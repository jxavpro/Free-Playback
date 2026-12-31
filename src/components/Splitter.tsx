import React, { useCallback, useEffect, useRef, useState } from "react";

/**
 * Persisted, clamped panel size (px) stored in localStorage.
 */
export function usePersistentSize(
  key: string,
  initial: number,
  min: number,
  max: () => number
): [number, (v: number) => void] {
  const [size, setSizeRaw] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem(key));
      if (Number.isFinite(v) && v > 0) return v;
    } catch {
      /* ignore */
    }
    return initial;
  });

  const setSize = useCallback(
    (v: number) => {
      const clamped = Math.round(Math.max(min, Math.min(max(), v)));
      setSizeRaw(clamped);
      try {
        localStorage.setItem(key, String(clamped));
      } catch {
        /* ignore */
      }
    },
    [key, min, max]
  );

  // Re-clamp on window resize so panels never overflow the app window
  useEffect(() => {
    const onResize = () => setSizeRaw((s) => Math.max(min, Math.min(max(), s)));
    window.addEventListener("resize", onResize);
    onResize();
    return () => window.removeEventListener("resize", onResize);
  }, [min, max]);

  return [size, setSize];
}

interface SplitterProps {
  /** "row" = horizontal bar dragged up/down, "col" = vertical bar dragged left/right */
  direction: "row" | "col";
  /** Called with the pointer delta (px) since drag start, plus the size at drag start */
  onDrag: (deltaPx: number, startSize: number) => void;
  getStartSize: () => number;
  onReset?: () => void;
  title?: string;
}

/**
 * Thin draggable divider bar. Double-click resets to default size.
 */
export const Splitter: React.FC<SplitterProps> = ({ direction, onDrag, getStartSize, onReset, title }) => {
  const dragRef = useRef<{ start: number; size: number } | null>(null);
  const [active, setActive] = useState(false);
  const isRow = direction === "row";

  return (
    <div
      role="separator"
      aria-orientation={isRow ? "horizontal" : "vertical"}
      title={title ?? "Drag to resize • Double-click to reset"}
      onPointerDown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        dragRef.current = { start: isRow ? e.clientY : e.clientX, size: getStartSize() };
        setActive(true);
        document.body.style.cursor = isRow ? "row-resize" : "col-resize";
      }}
      onPointerMove={(e) => {
        const d = dragRef.current;
        if (!d) return;
        onDrag((isRow ? e.clientY : e.clientX) - d.start, d.size);
      }}
      onPointerUp={() => {
        dragRef.current = null;
        setActive(false);
        document.body.style.cursor = "";
      }}
      onPointerCancel={() => {
        dragRef.current = null;
        setActive(false);
        document.body.style.cursor = "";
      }}
      onDoubleClick={onReset}
      className={`group relative shrink-0 z-20 select-none touch-none ${
        isRow ? "h-1.5 w-full cursor-row-resize" : "w-1.5 h-full cursor-col-resize"
      } ${active ? "bg-cyan-500/70" : "bg-[#151a26] hover:bg-cyan-500/40"} transition-colors`}
    >
      <div
        className={`absolute rounded-full ${active ? "bg-white/80" : "bg-slate-500/60 group-hover:bg-white/70"} ${
          isRow
            ? "left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-0.5 w-10"
            : "left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-0.5 h-10"
        }`}
      />
    </div>
  );
};
