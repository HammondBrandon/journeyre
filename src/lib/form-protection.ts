/**
 * Spam protection shared by the contact and CMA API routes.
 *
 * Layers (none need a third-party account):
 *  1. Origin check   - browsers posting from another site are rejected.
 *  2. Rate limit     - per-IP sliding window. In-memory, so it is per
 *                      serverless instance: it blunts floods but is not a hard
 *                      global cap. Swap in Upstash/Vercel KV if that matters.
 *  3. Honeypot       - a hidden field humans never fill in.
 *  4. Time trap      - humans take more than a few seconds to fill a form.
 *  5. Link stuffing  - messages packed with URLs are almost always spam.
 *
 * Layers 3-5 "silently succeed": the bot gets a 200 and never learns it was
 * caught, so it doesn't adapt. Nothing is emailed.
 */

import type { NextRequest } from "next/server";

export type SpamVerdict =
  | { ok: true }
  | { ok: false; reason: "origin" }
  | { ok: false; reason: "rate-limit" }
  | { ok: false; reason: "bot"; detail: string };

/** Fields the client adds; routes should not forward them anywhere. */
export interface SpamFields {
  /**
   * Honeypot. Must be empty. Deliberately not named "website"/"url"/"email":
   * browsers and password managers autofill those for real visitors.
   */
  hp?: unknown;
  /** Epoch ms when the form was rendered in the visitor's browser. */
  startedAt?: unknown;
}

const MIN_FILL_MS = 3_000;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_LINKS = 2;

const RATE_LIMIT = 5; // submissions...
const RATE_WINDOW_MS = 10 * 60 * 1000; // ...per 10 minutes, per IP

const hits = new Map<string, number[]>();

function clientIp(request: NextRequest): string {
  // On Vercel x-forwarded-for is "client, proxy1, ..."; the first is the client.
  const fwd = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || request.headers.get("x-real-ip") || "unknown";
}

function rateLimited(ip: string, now = Date.now()): boolean {
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);

  // Keep the map from growing forever on a long-lived instance.
  if (hits.size > 5_000) {
    for (const [key, times] of hits) {
      if (times.every((t) => now - t >= RATE_WINDOW_MS)) hits.delete(key);
    }
  }
  return false;
}

function sameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  // Non-browser clients send no Origin; the other layers deal with those.
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}

function countLinks(text: string): number {
  return (text.match(/https?:\/\/|www\./gi) ?? []).length;
}

/**
 * @param body        the parsed JSON body (untyped, straight from the client)
 * @param freeText    the visitor-written fields to scan for link stuffing
 */
export function checkSpam(
  request: NextRequest,
  body: SpamFields,
  freeText: Array<string | undefined>,
): SpamVerdict {
  if (!sameOrigin(request)) return { ok: false, reason: "origin" };

  if (typeof body.hp === "string" && body.hp.trim() !== "") {
    return { ok: false, reason: "bot", detail: "honeypot filled" };
  }

  const started = Number(body.startedAt);
  if (!Number.isFinite(started)) {
    return { ok: false, reason: "bot", detail: "missing timestamp" };
  }
  const age = Date.now() - started;
  if (age < MIN_FILL_MS || age > MAX_AGE_MS) {
    return { ok: false, reason: "bot", detail: `fill time ${age}ms` };
  }

  if (freeText.reduce((n, t) => n + countLinks(t ?? ""), 0) > MAX_LINKS) {
    return { ok: false, reason: "bot", detail: "too many links" };
  }

  // Last, so rejected spam doesn't use up a real visitor's allowance.
  if (rateLimited(clientIp(request))) return { ok: false, reason: "rate-limit" };

  return { ok: true };
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escape visitor input before interpolating it into the notification email. */
export function escapeHtml(value: string | undefined | null): string {
  return (value ?? "").replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

/** Collapse newlines so visitor input can't inject lines into an email subject. */
export function singleLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}
