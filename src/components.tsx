import { useRef, type ReactNode, type CSSProperties } from "react";

export const buzz = () => {
  try {
    navigator.vibrate?.(8);
  } catch {}
};

interface KeyProps {
  onFire: () => void;
  /** hold to repeat */
  repeat?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  label?: string;
}

/** A remote key. Fires on press; optionally repeats while held. */
export function Key({ onFire, repeat, className = "", style, children, label }: KeyProps) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const down = () => {
    buzz();
    onFire();
    if (repeat) {
      const loop = () => {
        onFire();
        timer.current = setTimeout(loop, 120);
      };
      timer.current = setTimeout(loop, 400);
    }
  };

  return (
    <button
      className={`k ${className}`}
      style={style}
      aria-label={label}
      onPointerDown={down}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}
