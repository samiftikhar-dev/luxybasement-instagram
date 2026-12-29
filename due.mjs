/**
 * Shared cadence & cooldown helpers for Luxybit Instagram workflows.
 *
 * Counts BOTH published posts AND recent failed attempts (cooldown window) so a
 * transient Meta API error (such as code 2 ghost-publish) can never cause a
 * back-to-back retry storm or duplicate post.
 */
import { readFileSync, existsSync } from 'node:fs';

export const REEL_GAP_MIN = 360;        // ~2 Reels/day
export const CAROUSEL_GAP_MIN = 1200;   // 1 Carousel/day
export const FAIL_COOLDOWN_MIN = 180;   // Never retry a failed format within 3h

const read = (f, empty) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : empty);

export function minutesSinceLast(records) {
  const pubTimes = records
    .filter((r) => r && r.status === 'published' && r.at)
    .map((r) => Date.parse(r.at))
    .filter(Number.isFinite);
  const sincePub = pubTimes.length ? (Date.now() - Math.max(...pubTimes)) / 60000 : Infinity;

  const failTimes = records
    .filter((r) => r && r.status === 'failed' && (r.lastTried || r.at))
    .map((r) => Date.parse(r.lastTried || r.at))
    .filter(Number.isFinite);
  const sinceFail = failTimes.length ? (Date.now() - Math.max(...failTimes)) / 60000 : Infinity;

  // If a failure happened within FAIL_COOLDOWN_MIN, return a small number so the caller waits.
  if (sinceFail < FAIL_COOLDOWN_MIN) return Math.min(sincePub, sinceFail);
  return sincePub;
}

/** Handles published in another format within `days` days (prevents Reel + Feed dupes). */
export function recentHandlesFrom(file, days = 30) {
  const cutoff = Date.now() - days * 86400000;
  const data = read(file, {});
  const out = new Set();
  for (const [k, v] of Object.entries(data)) {
    if (!v || v.status !== 'published') continue;
    const t = Date.parse(v.at || '');
    if (Number.isFinite(t) && t >= cutoff) {
      out.add(k.replace(/^shop:/, ''));
    }
  }
  return out;
}
