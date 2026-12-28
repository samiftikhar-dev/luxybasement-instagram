/**
 * Turns a shop piece into a 9:16 Reel and, in post mode, publishes it.
 *
 * Reels are the one format Instagram shows to people who don't follow the
 * account, which is the point: a feed post reaches the handful of followers,
 * a Reel can reach anyone browsing luxury resale.
 *
 * The video is built from the listing's own photos (the same square crops the
 * feed posts use, so the photo rules in feed.mjs apply unchanged): each photo
 * drifts slowly in, they cross-fade, and an end card gives brand, price and the
 * offers line. Everything sits inside Instagram's Reels safe zone, clear of the
 * caption and buttons Instagram draws over the bottom and right edge.
 *
 * Posting hosts the video briefly on jsDelivr (see hostVideo).
 * Rendering needs ffmpeg; the workflow installs it on the GitHub runner. Fonts
 * are the site's own (Playfair Display, Space Grotesk; OFL, in fonts/).
 *
 * MODE=preview  render REEL_COUNT reels (or the pieces in HANDLES) to previews/.
 * MODE=post     render the next piece and publish it as a Reel; reels.json
 *               records what has gone out. Exit 75 = quota or posting-hours
 *               pause, 76 = blocked, as in publish.mjs.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadFeed, captionFor, photosFor, postTitle } from './feed.mjs';
import { REEL_GAP_MIN, minutesSinceLast } from './due.mjs';

/** A piece that is still in stock gets a new Reel once its last one is this many days old. */
const REFRESH_DAYS = 30;

const MODE = process.env.MODE || 'preview';
const API = 'https://graph.instagram.com/v23.0';
const TOKEN = process.env.IG_ACCESS_TOKEN;

const W = 1080, H = 1920, FPS = 30;
const PHOTO = 960;                 // square photo panel
const PHOTO_X = (W - PHOTO) / 2, PHOTO_Y = 300;
const SLIDE = 2.0, FADE = 0.45;    // seconds per photo, cross-fade length
const END = 2.8;                   // end card
const MAX_PHOTOS = 4;
// Where to find us, on the end card and in every Reel caption.
const FIND_US = ['luxybit.com   ·   luxybit.com/collections/outlet', 'eBay: luxybit   ·   Poshmark: @luxybit'];
const REEL_SHOP_LINE = 'Shop at luxybit.com (link in bio), or find us on eBay: luxybit and Poshmark: @luxybit.';

// Editorial Luxybit light luxury palette (matches luxybit.com Prestige theme).
const BG = '0xF7F5F0', ACCENT = '0x8A7960', TEXT = '0x1C1B1B', MUTED = '0x6A6A6A';
const SERIF = 'fonts/PlayfairDisplay.ttf', SANS = 'fonts/SpaceGrotesk.ttf';

const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 });

/** Greedy word wrap to at most `lines` lines, ending in an ellipsis if cut. */
function wrap(text, width, lines) {
  const out = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (!line) line = word;
    else if ((line + ' ' + word).length <= width) line += ' ' + word;
    else { out.push(line); line = word; }
  }
  if (line) out.push(line);
  if (out.length > lines) {
    out.length = lines;
    out[lines - 1] = out[lines - 1].replace(/\s*\S*$/, '') + '…';
  }
  return out;
}

/** The title without its leading brand name, which the brand line already shows. */
function shortTitle(item) {
  const t = postTitle(item.title);
  // Compare without accents: the shop may say "Hermes" where a title says "Hermès".
  const plain = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const brand = plain(item.brand || '');
  return brand && plain(t).startsWith(brand) ? t.slice(brand.length).trim() : t;
}

const spaced = (s) => s.toUpperCase().split('').join(' ').replace(/ {3}/g, '   ');

async function download(url, path) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`photo ${res.status}: ${url}`);
  writeFileSync(path, Buffer.from(await res.arrayBuffer()));
}

/**
 * drawtext from a file, so titles with quotes, colons or percent signs need no
 * escaping. Every drawn string goes through here.
 */
function textFilter(dir, name, text, { font, size, color, y, x = '(w-text_w)/2', alpha }) {
  const file = join(dir, `${name}.txt`);
  writeFileSync(file, text);
  return `drawtext=fontfile=${font}:textfile=${file.replace(/\\/g, "/")}:fontsize=${size}:fontcolor=${color}:x=${x}:y=${y}:expansion=none` +
    (alpha ? `:alpha='${alpha}'` : '');
}

/**
 * Background music: royalty-free instrumentals from Pixabay Music (free for
 * commercial use, no credit needed), listed in music.json and rotated Reel by
 * Reel. Pixabay's licence doesn't allow re-sharing the raw files, so each one
 * is fetched when needed rather than kept in this public repo. If a download
 * fails, the Reel goes out with a silent track instead.
 */
const MUSIC = existsSync('music.json') ? JSON.parse(readFileSync('music.json', 'utf8')) : [];
// Skip the slow intro most tracks open with.
const MUSIC_START = 8;

async function musicFor(pick) {
  if (!MUSIC.length) return null;
  const track = MUSIC[pick % MUSIC.length];
  const file = join('work', `music-${pick % MUSIC.length}.mp3`);
  try {
    if (!existsSync(file)) {
      mkdirSync('work', { recursive: true });
      await download(track.mp3, file);
    }
    return { file, track };
  } catch (err) {
    console.log(`Music unavailable (${err.message}); using silence.`);
    return null;
  }
}

export async function renderReel(item, outPath, pick = 0) {
  const photos = photosFor(item).slice(0, MAX_PHOTOS);
  if (photos.length < 2) throw new Error('needs at least two photos');

  const dir = join('work', item.handle);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const files = [];
  for (const [i, url] of photos.entries()) {
    const f = join(dir, `p${i}.jpg`);
    await download(url, f);
    files.push(f);
  }

  const n = files.length;
  // Opens on a collage of the piece's photos (2x2, or one tall plus two when there are three).
  const collage = n >= 3 ? files.slice(0, Math.min(n, 4)) : [];
  const segs = n + (collage.length ? 1 : 0);
  const slides = segs * SLIDE - (segs - 1) * FADE;
  const total = slides + END - FADE;
  const brand = (item.brand || 'Luxybit').trim();
  const title = wrap(shortTitle(item), 40, 2);
  const price = money(item.price);

  const photoIn = (f) => ['-loop', '1', '-framerate', String(FPS), '-t', String(SLIDE), '-i', f];
  const inputs = [...files, ...collage].flatMap(photoIn);
  const audioIdx = n + collage.length;
  const f = [];

  // Each photo: upscaled first so the slow zoom is smooth, then a gentle push-in.
  files.forEach((_, i) => {
    f.push(`[${i}:v]scale=1920:1920,setsar=1,zoompan=z='1+0.0015*on':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${PHOTO}x${PHOTO}:fps=${FPS},trim=duration=${SLIDE},setpts=PTS-STARTPTS,format=yuv420p[p${i}]`);
  });
  const labels = files.map((_, i) => `p${i}`);
  if (collage.length) {
    const CELL = (PHOTO - 12) / 2;
    const cells = collage.length === 4
      ? [[0, 0, CELL, CELL], [CELL + 12, 0, CELL, CELL], [0, CELL + 12, CELL, CELL], [CELL + 12, CELL + 12, CELL, CELL]]
      : [[0, 0, CELL, PHOTO], [CELL + 12, 0, CELL, CELL], [CELL + 12, CELL + 12, CELL, CELL]];
    cells.forEach(([, , w, h], i) => f.push(`[${n + i}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1[k${i}]`));
    f.push(`color=c=${BG}:s=${PHOTO}x${PHOTO}:d=${SLIDE}:r=${FPS},format=yuv420p[kb]`);
    let base = 'kb';
    cells.forEach(([x, y], i) => { f.push(`[${base}][k${i}]overlay=${x}:${y}[kc${i}]`); base = `kc${i}`; });
    f.push(`[${base}]format=yuv420p,trim=duration=${SLIDE},setpts=PTS-STARTPTS[pc]`);
    labels.unshift('pc');
  }
  let last = labels[0];
  for (let i = 1; i < labels.length; i++) {
    const out = i === labels.length - 1 ? 'slides' : `x${i}`;
    f.push(`[${last}][${labels[i]}]xfade=transition=fade:duration=${FADE}:offset=${(i * (SLIDE - FADE)).toFixed(3)}[${out}]`);
    last = out;
  }
  if (labels.length === 1) f.push('[p0]copy[slides]');

  // Main frame: photo panel with the piece's details beneath, inside the safe zone.
  const main = [
    textFilter(dir, 'm_head', spaced('Luxybit'), { font: SANS, size: 30, color: ACCENT, y: 190 }),
    textFilter(dir, 'm_brand', brand.toUpperCase(), { font: SERIF, size: 62, color: TEXT, y: PHOTO_Y + PHOTO + 50 }),
    ...title.map((line, i) => textFilter(dir, `m_t${i}`, line, { font: SANS, size: 36, color: TEXT, y: PHOTO_Y + PHOTO + 140 + i * 50 })),
    textFilter(dir, 'm_price', price, { font: SERIF, size: 50, color: TEXT, y: PHOTO_Y + PHOTO + 150 + title.length * 50 + 20 }),
  ];
  f.push(`color=c=${BG}:s=${W}x${H}:d=${slides}:r=${FPS},format=yuv420p[c0]`);
  f.push(`[c0][slides]overlay=${PHOTO_X}:${PHOTO_Y}:shortest=1,${main.join(',')}[main]`);

  // End card: editorial Luxybit closer.
  const endTitle = wrap(shortTitle(item), 34, 3);
  const top = 600;
  const end = [
    textFilter(dir, 'e_head', spaced('Luxybit'), { font: SANS, size: 30, color: ACCENT, y: top - 140 }),
    textFilter(dir, 'e_brand', brand.toUpperCase(), { font: SERIF, size: 84, color: TEXT, y: top }),
    ...endTitle.map((line, i) => textFilter(dir, `e_t${i}`, line, { font: SANS, size: 40, color: TEXT, y: top + 140 + i * 56 })),
    textFilter(dir, 'e_price', price, { font: SERIF, size: 72, color: TEXT, y: top + 170 + endTitle.length * 56 + 30 }),
    textFilter(dir, 'e_offer', 'Reuse. Relove. Authentic Luxury.', { font: SANS, size: 36, color: ACCENT, y: top + 320 + endTitle.length * 56 + 40 }),
    textFilter(dir, 'e_tap', 'Shop via the link in bio', { font: SANS, size: 32, color: MUTED, y: top + 380 + endTitle.length * 56 + 50 }),
    textFilter(dir, 'e_find', spaced('Find us'), { font: SANS, size: 26, color: ACCENT, y: top + 380 + endTitle.length * 56 + 150 }),
    ...FIND_US.map((line, i) => textFilter(dir, `e_f${i}`, line, { font: SANS, size: 34, color: TEXT, y: top + 380 + endTitle.length * 56 + 205 + i * 55 })),
  ];
  f.push(`color=c=${BG}:s=${W}x${H}:d=${END}:r=${FPS},format=yuv420p,${end.join(',')}[end]`);
  f.push(`[main][end]xfade=transition=fade:duration=${FADE}:offset=${(slides - FADE).toFixed(3)},format=yuv420p[v]`);

  // Music, faded in and out, or a silent track (players expect audio either way).
  const music = await musicFor(pick);
  const audio = music
    ? ['-ss', String(MUSIC_START), '-t', total.toFixed(3), '-i', music.file]
    : ['-f', 'lavfi', '-t', total.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000'];
  f.push(`[${audioIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,afade=t=in:d=0.4,afade=t=out:st=${(total - 1.2).toFixed(3)}:d=1.2,volume=0.85[a]`);

  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    ...inputs, ...audio,
    '-filter_complex', f.join(';'),
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'medium', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', String(FPS),
    '-b:v', '6M', '-maxrate', '8M', '-bufsize', '12M',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000',
    '-shortest', '-movflags', '+faststart',
    outPath,
  ], { stdio: 'inherit' });

  rmSync(dir, { recursive: true, force: true });
  return { seconds: total, photos: n, music: music ? `${music.track.title} by ${music.track.artist}` : 'silence' };
}

/* --------------------------------------------------------------- posting */

class ApiError extends Error {
  constructor(message, code, subcode) { super(message); this.code = code; this.subcode = subcode; }
}

async function api(path, { method = 'GET', params = {} } = {}) {
  const body = new URLSearchParams({ ...params, access_token: TOKEN });
  const url = method === 'GET' ? `${API}/${path}?${body}` : `${API}/${path}`;
  const res = await fetch(url, method === 'GET' ? {} : { method, body });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const e = json.error || {};
    throw new ApiError(`${method} ${path} failed: ${e.message || res.status} (code ${e.code ?? '?'}${e.error_subcode ? '/' + e.error_subcode : ''})`, e.code, e.error_subcode);
  }
  return json;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Instagram (with Instagram Login) only takes a Reel from a public URL. So the
 * video is pushed alone to a throwaway branch, reel-media, and served through
 * jsDelivr's free CDN, which sends the video/mp4 type Instagram wants. Each
 * Reel force-pushes over the last, so nothing piles up in the repository.
 */
async function hostVideo(file, name) {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN;
  if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GH_TOKEN are needed to host the video');
  const dir = join('work', 'media');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.mp4`), readFileSync(file));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();
  git('init', '-q', '-b', 'reel-media');
  git('-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', 'add', '.');
  git('-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', 'commit', '-q', '-m', `Reel: ${name}`);
  git('push', '-q', '-f', `https://x-access-token:${token}@github.com/${repo}.git`, 'HEAD:refs/heads/reel-media');
  const sha = git('rev-parse', 'HEAD');

  const candidates = [
    `https://cdn.jsdelivr.net/gh/${repo}@${sha}/${name}.mp4`,
    `https://raw.githubusercontent.com/${repo}/${sha}/${name}.mp4`,
  ];
  for (let i = 0; i < 12; i++) {
    for (const url of candidates) {
      const res = await fetch(url, { method: 'HEAD' }).catch(() => null);
      if (res?.ok) { console.log(`Video hosted at ${url} (${res.headers.get('content-type')})`); return url; }
    }
    await sleep(5000);
  }
  throw new Error('hosted video never became reachable');
}

async function publishReel(igId, videoUrl, caption) {
  const container = await api(`${igId}/media`, {
    method: 'POST',
    params: { media_type: 'REELS', video_url: videoUrl, caption, share_to_feed: 'true' },
  });
  for (let i = 0; i < 60; i++) {
    const { status_code: status, status: detail } = await api(container.id, { params: { fields: 'status_code,status' } });
    if (status === 'FINISHED') break;
    if (status === 'ERROR' || status === 'EXPIRED') throw new Error(`reel ${status}: ${detail || ''}`);
    await sleep(10000);
  }
  for (let i = 1; ; i++) {
    try {
      return (await api(`${igId}/media_publish`, { method: 'POST', params: { creation_id: container.id } })).id;
    } catch (err) {
      if (err.subcode !== 2207027 || i === 4) throw err;
      await sleep(20000);
    }
  }
}

/**
 * Next pieces to reel: in stock, at least two usable photos, not reeled yet.
 * More photos first (a better video), but never the same brand or category as
 * the last few Reels, so the feed doesn't run five pairs of boots in a row.
 */
function nextItems(feed, done, count) {
  // A failed reel gets one more try; after that it is "skipped".
  let pool = feed.filter((i) => i.inStock && (!done[i.handle] || done[i.handle].status === 'failed') && photosFor(i).length >= 2);
  pool.sort((a, b) => Math.min(photosFor(b).length, 4) - Math.min(photosFor(a).length, 4));
  if (!pool.length) {
    // Everything in stock has had a reel: freshen the pieces whose last reel is old, oldest first.
    const cutoff = Date.now() - REFRESH_DAYS * 86400000;
    pool = feed
      .filter((i) => i.inStock && done[i.handle]?.status === 'published' && Date.parse(done[i.handle].at) < cutoff && photosFor(i).length >= 2)
      .sort((a, b) => Date.parse(done[a.handle].at) - Date.parse(done[b.handle].at));
  }

  const byHandle = new Map(feed.map((i) => [i.handle, i]));
  const recent = Object.entries(done)
    .filter(([, r]) => r.status === 'published')
    .sort(([, a], [, b]) => String(b.at).localeCompare(String(a.at)))
    .map(([h]) => byHandle.get(h))
    .filter(Boolean);
  const picked = [];
  while (picked.length < count && pool.length) {
    const last = [...picked].reverse().concat(recent);
    const brands = new Set(last.slice(0, 3).map((i) => i.brand));
    const types = new Set(last.slice(0, 2).map((i) => i.productType));
    const i = Math.max(0, pool.findIndex((x) => !brands.has(x.brand) && !types.has(x.productType)));
    picked.push(...pool.splice(i, 1));
  }
  return picked;
}

const pacificHour = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));

async function main() {
  const feed = await loadFeed();
  if (!feed) process.exit(75);
  const done = existsSync('reels.json') ? JSON.parse(readFileSync('reels.json', 'utf8')) : {};

  if (MODE === 'preview') {
    const wanted = (process.env.HANDLES || '').split(',').map((s) => s.trim()).filter(Boolean);
    const items = wanted.length
      ? wanted.map((h) => feed.find((i) => i.handle === h)).filter(Boolean)
      : nextItems(feed, done, Number(process.env.REEL_COUNT || 2));
    mkdirSync('previews', { recursive: true });
    for (const item of items) {
      const out = join('previews', `${item.handle}.mp4`);
      const pick = Object.keys(done).length + items.indexOf(item);
      const { seconds, photos, music } = await renderReel(item, out, pick);
      // Stills of the photo frame and the end card, for a quick look at layout.
      for (const [name, at] of [['frame', 1.5], ['end', seconds - 0.8]]) {
        execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(at), '-i', out, '-frames:v', '1', '-vf', 'scale=540:-1', join('previews', `${item.handle}.${name}.jpg`)]);
      }
      writeFileSync(join('previews', `${item.handle}.txt`), captionFor(item, Object.keys(done).length).replace('Shop at luxybit.com via the link in bio.', REEL_SHOP_LINE));
      console.log(`Rendered ${out}: ${seconds.toFixed(1)}s from ${photos} photos, music: ${music}.`);
    }
    return;
  }

  if (MODE === 'post') {
    if (!TOKEN) { console.log('IG_ACCESS_TOKEN is not set.'); return; }
    const hour = pacificHour();
    if (hour < 8 || hour >= 23) { console.log('Outside posting hours.'); process.exit(75); }
    const since = minutesSinceLast(Object.values(done));
    if (since < REEL_GAP_MIN) { console.log(`Last reel was ${Math.round(since)} minutes ago; not posting another yet.`); process.exit(75); }
    const [item] = nextItems(feed, done, 1);
    if (!item) { console.log('Every piece in stock already has a reel.'); return; }

    const { id: igId } = await api('me', { params: { fields: 'id' } });
    mkdirSync('work', { recursive: true });
    const file = join('work', `${item.handle}.mp4`);
    const { music } = await renderReel(item, file, Object.keys(done).length);
    console.log(`Music: ${music}`);
    const caption = captionFor(item, Object.keys(done).length)
      .replace('Shop at luxybit.com via the link in bio.', REEL_SHOP_LINE);
    try {
      const videoUrl = await hostVideo(file, item.handle.slice(0, 80));
      const mediaId = await publishReel(igId, videoUrl, caption);
      const { permalink } = await api(mediaId, { params: { fields: 'permalink' } }).catch(() => ({}));
      const earlier = done[item.handle]?.status === 'published'
        ? [...(done[item.handle].earlier || []), { mediaId: done[item.handle].mediaId, permalink: done[item.handle].permalink, at: done[item.handle].at }]
        : undefined;
      done[item.handle] = { status: 'published', title: item.title, mediaId, permalink, at: new Date().toISOString(), ...(earlier && { earlier }) };
      console.log(`Reel published: ${permalink || mediaId}`);
    } catch (err) {
      if ([4, 9, 17, 32, 613].includes(err.code)) { console.error(err.message); process.exit(75); }
      if ([368, 190, 10, 200].includes(err.code)) { console.error(err.message); process.exit(76); }
      const prior = done[item.handle];
      done[item.handle] = { status: prior?.status === 'failed' ? 'skipped' : 'failed', title: item.title, error: err.message, at: new Date().toISOString() };
      console.error(`Reel failed for ${item.title}: ${err.message}`);
    } finally {
      writeFileSync('reels.json', `${JSON.stringify(done, null, 2)}\n`);
    }
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
