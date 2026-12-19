import { useEffect, useRef } from "react";
import { Key, buzz } from "../components";
import type { Tv } from "../tv/useTv";
import { VolCh } from "./RemoteTab";

/** Touch trackpad: 1 finger = move, tap = click, 2 fingers = scroll. */
export function PadTab({ tv, sens }: { tv: Tv; sens: number }) {
  const padRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const pad = padRef.current!;
    let last = { x: 0, y: 0 };
    const acc = { x: 0, y: 0, s: 0 };
    let t0 = 0;
    let moved = 0;
    let timer: ReturnType<typeof setInterval> | null = null;

    const flush = () => {
      const dx = Math.round(acc.x);
      const dy = Math.round(acc.y);
      if (dx || dy) {
        tv.move(dx, dy);
        acc.x -= dx;
        acc.y -= dy;
      }
      const sy = Math.round(acc.s);
      if (sy) {
        tv.scroll(0, sy);
        acc.s -= sy;
      }
    };

    const start = (e: TouchEvent) => {
      e.preventDefault();
      const t = e.touches[0];
      last = { x: t.clientX, y: t.clientY };
      if (e.touches.length === 1) {
        t0 = Date.now();
        moved = 0;
      }
      if (!timer) timer = setInterval(flush, 16);
    };
    const move = (e: TouchEvent) => {
      e.preventDefault();
      const t = e.touches[0];
      const dx = t.clientX - last.x;
      const dy = t.clientY - last.y;
      last = { x: t.clientX, y: t.clientY };
      moved += Math.abs(dx) + Math.abs(dy);
      if (e.touches.length >= 2) acc.s += dy;
      else {
        acc.x += dx * sens;
        acc.y += dy * sens;
      }
    };
    const end = (e: TouchEvent) => {
      e.preventDefault();
      if (e.touches.length === 0) {
        if (Date.now() - t0 < 250 && moved < 8) {
          buzz();
          tv.click();
        }
        flush();
        if (timer) clearInterval(timer);
        timer = null;
      }
    };

    // passive:false is required so preventDefault stops the page from scrolling/zooming
    pad.addEventListener("touchstart", start, { passive: false });
    pad.addEventListener("touchmove", move, { passive: false });
    pad.addEventListener("touchend", end, { passive: false });
    pad.addEventListener("touchcancel", end, { passive: false });
    return () => {
      pad.removeEventListener("touchstart", start);
      pad.removeEventListener("touchmove", move);
      pad.removeEventListener("touchend", end);
      pad.removeEventListener("touchcancel", end);
      if (timer) clearInterval(timer);
    };
  }, [tv, sens]);

  return (
    <>
      <div id="pad" ref={padRef}>
        <span>
          Trackpad
          <br />
          drag = move · tap = click
          <br />
          two-finger drag = scroll
        </span>
      </div>
      <div className="row c3">
        <Key onFire={() => tv.button("BACK")}>⮌ Back</Key>
        <Key onFire={() => tv.button("HOME")}>⌂ Home</Key>
        <Key onFire={() => tv.click()}>Click</Key>
      </div>
      <VolCh tv={tv} />
    </>
  );
}
