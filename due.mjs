/**
 * Shared cadence, cooldown, and single-scheduler helper for Luxybit Instagram.
 *
 * Counts BOTH published posts AND recent failed attempts (3h cooldown) so a
 * transient Meta API error never causes a retry storm or duplicate post.
 * Invoked as a CLI by publish.yml (the ONE sole scheduler for Reels and
 * Carousels) so schedules never depend on flaky GitHub cron delays AND never
 * double-trigger.
 */
import { readFileSync, existsSync } from 'node:fs';

export const REEL_GAP_MIN = 360;        // ~2 Reels/day (10am-8pm Pacific)
export const CAROUSEL_GAP_MIN = 1200;   // 1 Carousel/day (12pm-6pm Pacific)
export const FAIL_COOLDOWN_MIN = 180;   // Never retry a failed format within 3h

const REEL_HOURS = [10, 20];
const CAROUSEL_HOURS = [12, 18];

const pacificHour = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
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

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('due.mjs')) {
  const hour = pacificHour();
  const due = [];
  if (hour >= REEL_HOURS[0] && hour < REEL_HOURS[1]
    && minutesSinceLast(Object.values(read('reels.json', {}))) >= REEL_GAP_MIN) due.push('reel');
  if (hour >= CAROUSEL_HOURS[0] && hour < CAROUSEL_HOURS[1]
    && minutesSinceLast(read('carousels.json', [])) >= CAROUSEL_GAP_MIN) due.push('carousel');
  console.log(due.join('\n'));
}
