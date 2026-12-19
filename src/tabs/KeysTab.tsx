import { useEffect, useRef } from "react";
import { Key } from "../components";
import type { Tv } from "../tv/useTv";

/**
 * The box mirrors what you type. On every change we diff it against the previous
 * value and send only the delta to the TV (N deletes + the new characters).
 */
export function KeysTab({ tv }: { tv: Tv }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const prev = useRef("");

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, []);

  const sync = () => {
    const v = inputRef.current!.value;
    const p0 = prev.current;
    let p = 0;
    while (p < p0.length && p < v.length && p0[p] === v[p]) p++;
    const del = p0.length - p;
    const ins = v.slice(p);
    if (del) tv.deleteChars(del);
    if (ins) tv.insertText(ins);
    prev.current = v;
  };

  const setValue = (v: string) => {
    inputRef.current!.value = v;
    sync();
  };

  const backspace = () => {
    if (prev.current.length) setValue(prev.current.slice(0, -1));
    else tv.deleteChars(1); // box empty: still delete what is already in the TV's field
  };
  const enter = () => {
    tv.enter();
    inputRef.current!.value = "";
    prev.current = "";
  };
  const clear = () => {
    if (prev.current.length) tv.deleteChars(prev.current.length);
    inputRef.current!.value = "";
    prev.current = "";
  };

  return (
    <>
      <p className="hint">
        Open a search box on the TV and type here. What you type shows below and goes straight to the TV.
        Enter submits and clears the box.
      </p>
      <input
        id="kb"
        ref={inputRef}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="Type here…"
        onInput={sync}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            enter();
          }
        }}
      />
      <div className="row c4" style={{ marginTop: 10 }}>
        <Key repeat onFire={backspace} label="Backspace">⌫</Key>
        <Key onFire={() => { setValue(prev.current + " "); inputRef.current?.focus(); }}>Space</Key>
        <Key onFire={clear}>Clear</Key>
        <Key className="red" onFire={enter} label="Enter">⏎</Key>
      </div>
    </>
  );
}
