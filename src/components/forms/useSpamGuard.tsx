"use client";

import { useCallback, useEffect, useRef } from "react";

/**
 * Client half of the form spam protection (server half: lib/form-protection).
 *
 *  - `fields()` returns the honeypot value and the time the form was shown,
 *    to be merged into the request body.
 *  - `<Honeypot />` renders an input that is invisible to people but gets
 *    filled in by bots that fill every field.
 */
export function useSpamGuard() {
  const honeypotRef = useRef<HTMLInputElement>(null);
  const startedAt = useRef(0);

  useEffect(() => {
    startedAt.current = Date.now();
  }, []);

  const fields = useCallback(
    () => ({ hp: honeypotRef.current?.value ?? "", startedAt: startedAt.current }),
    [],
  );

  /** Restart the clock (e.g. after a successful submit resets the form). */
  const restart = useCallback(() => {
    startedAt.current = Date.now();
  }, []);

  return { honeypotRef, fields, restart };
}

export function Honeypot({ inputRef }: { inputRef: React.Ref<HTMLInputElement> }) {
  return (
    // Off-screen rather than display:none, which simple bots check for.
    <div
      aria-hidden="true"
      style={{ position: "absolute", left: "-9999px", width: 1, height: 1, overflow: "hidden" }}
    >
      <label>
        Leave this field empty
        <input ref={inputRef} type="text" name="hp" tabIndex={-1} autoComplete="off" />
      </label>
    </div>
  );
}
