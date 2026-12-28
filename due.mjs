/**
 * Prints which scheduled formats are due now: "reel", "carousel", or nothing.
 *
 * Curated luxury cadence for Luxybit:
 * - Up to ~2 Reels per day (every 6 hours between 10am and 8pm Pacific)
 * - 1 themed Carousel per day (between 12pm and 6pm Pacific)
 */
import { readFileSync, existsSync } from 'node:fs';

export const REEL_GAP_MIN = 360;       // ~2 Reels/day
export const CAROUSEL_GAP_MIN = 1200;  // 1 Carousel/day
const REEL_HOURS = [10, 20];           // Pacific, start inclusive, end exclusive
const CAROUSEL_HOURS = [12, 18];

const pacificHour = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
const read = (f, empty) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : empty);

export function minutesSinceLast(records) {
  const times = records.filter((r) => r.status === 'published' && r.at).map((r) => Date.parse(r.at));
  return times.length ? (Date.now() - Math.max(...times)) / 60000 : Infinity;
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
