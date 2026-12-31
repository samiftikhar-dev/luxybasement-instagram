/**
 * Turns a Luxybit flagship piece into a top-tier editorial 9:16 luxury Reel.
 *
 * Design system (NET-A-PORTER / Fashionphile / Sotheby's print-editorial caliber):
 * - Full-RGB compositing (razor-sharp serifs & hairlines, seamless studio whites —
 *   converted to yuv420p only at the final encode step).
 * - Generous 1000x1040 gallery viewport on warm alabaster (#FAF8F5) with a pure
 *   white seamless studio stage and delicate 1px champagne hairline border (#E2DACD).
 * - Dynamic scroll-stopping hooks per slide ("DESIGNER STEAL · UNDER $250",
 *   "INVESTMENT PIECE · ONE OF ONE", "THE DETAILS", "CURATED IN-HOUSE",
 *   "ONLY ONE AVAILABLE") + smooth animated hairline progress bar.
 * - 4 varied slow cinema camera moves (pull-back reveal, gallery drifts, push-in)
 *   with silky 0.6s crossfades and graceful text fade-ins.
 * - Dramatic couture-black (#141312) luxury invitation end card with warm champagne
 *   gold (#CBB896) double hairline border, luminous LUXYBIT wordmark, tagline,
 *   piece recap, and crisp CTA pill ("SHOP AT LUXYBIT.COM").
 *
 * MODE=preview  render REEL_COUNT reels (or HANDLES) + frame/end stills to previews/.
 * MODE=post     render the next piece and publish as a Reel; records in reels.json.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadFeed, captionFor, photosFor, postTitle } from './feed.mjs';
import { REEL_GAP_MIN, minutesSinceLast, recentHandlesFrom } from './due.mjs';
import { maybeUploadYouTubeShort } from './youtube.mjs';

const REFRESH_DAYS = 30;
const MODE = process.env.MODE || 'preview';
const API = 'https://graph.instagram.com/v23.0';
const TOKEN = process.env.IG_ACCESS_TOKEN;

const W = 1080, H = 1920, FPS = 30;

// Generous gallery stage inside Instagram Reels safe zone (y=195..1235)
const STAGE_X = 40, STAGE_Y = 198, STAGE_W = 1000, STAGE_H = 1040;
const PHOTO_W = 960, PHOTO_H = 960;
const PHOTO_X = STAGE_X + Math.round((STAGE_W - PHOTO_W) / 2); // 60
const PHOTO_Y = STAGE_Y + Math.round((STAGE_H - PHOTO_H) / 2); // 238

const SLIDE = 2.4, FADE = 0.6;
const END = 3.2;
const MAX_PHOTOS = 4;

const REEL_SHOP_LINE = 'Shop at luxybit.com (link in bio), or find us on eBay: luxybit and Poshmark: @luxybit.';

// Editorial Luxybit Palette
const BG = '0xFAF8F5';          // Warm gallery alabaster
const WHITE = '0xFFFFFF';       // Seamless studio stage
const RULE = '0xE2DACD';        // Hairline champagne border
const INK = '0x181716';         // Deep obsidian ink
const BODY = '0x4D4842';        // Warm editorial charcoal
const ACCENT = '0x9A8466';      // Champagne taupe accent

// Couture Dark End-Card Palette (high-contrast luxury climax)
const DARK_BG = '0x141312';     // Couture obsidian
const GOLD = '0xCBB896';        // Champagne gold
const GOLD_SOFT = '0x4A4236';   // Subtle inset hairline on dark
const CREAM = '0xFAF8F5';       // Luminous alabaster ink on dark
const CREAM_MUTE = '0xA8A095';  // Warm stone secondary ink on dark

const SERIF = 'fonts/PlayfairDisplay.ttf';
const SANS = 'fonts/SpaceGrotesk.ttf';

const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 });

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

function shortTitle(item) {
  const t = postTitle(item.title);
  const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const brand = plain(item.brand || '');
  return brand && plain(t).startsWith(brand) ? t.slice(brand.length).trim() : t;
}

const spaced = (s) => s.toUpperCase().split('').join(' ').replace(/ {3}/g, '   ');

/** Dynamic scroll-stopping editorial eyebrow tailored to each piece. */
function heroEyebrow(item) {
  if (/vintage(?! alhambra)/i.test(item.title)) return 'Archival Vintage  ·  One of One';
  if (item.price >= 3500) return 'Investment Piece  ·  One of One';
  if (item.price > 0 && item.price <= 250) return 'Designer Steal  ·  Under $250';
  if (item.price > 250 && item.price <= 500) return 'Designer Steal  ·  Under $500';
  if (item.condition === 'Pristine') return 'Pristine Archive  ·  Unworn';
  return 'Just Arrived  ·  Only One Available';
}

/** Per-slide micro story lines so viewers feel momentum as angles reveal. */
function slideKickers(item, count) {
  const base = [
    heroEyebrow(item),
    item.condition ? `The Details  ·  ${item.condition}` : 'The Details  ·  Curated In-House',
    'Promised Authentic  ·  Money-Back Guarantee',
    'Only One Available  ·  Shop Luxybit',
  ];
  return base.slice(0, count);
}

async function download(url, path) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`photo ${res.status}: ${url}`);
  writeFileSync(path, Buffer.from(await res.arrayBuffer()));
}

function textFilter(dir, name, text, { font, size, color, y, x = '(w-text_w)/2', alpha }) {
  const file = join(dir, `${name}.txt`);
  writeFileSync(file, text);
  return `drawtext=fontfile=${font}:textfile=${file.replace(/\\/g, '/')}:fontsize=${size}:fontcolor=${color}:x=${x}:y=${y}:expansion=none` +
    (alpha ? `:alpha='${alpha}'` : '');
}

const MUSIC = existsSync('music.json') ? JSON.parse(readFileSync('music.json', 'utf8')) : [];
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

/** Four varied, silky cinema moves in full RGB so white backgrounds stay pure white. */
function motionFilter(inputIdx, slideFrames, variant) {
  const s = `${PHOTO_W}x${PHOTO_H}`;
  const frac = `on/${Math.max(1, slideFrames - 1)}`;
  let zp;
  if (variant % 4 === 0) {
    // Luxury pull-back reveal (1.08 -> 1.00)
    zp = `z='1.08-0.08*(${frac})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
  } else if (variant % 4 === 1) {
    // Smooth horizontal drift left -> right
    zp = `z='1.07':x='(iw-iw/zoom)*0.22 + (iw-iw/zoom)*0.56*(${frac})':y='ih/2-(ih/zoom/2)'`;
  } else if (variant % 4 === 2) {
    // Smooth push-in (1.00 -> 1.07)
    zp = `z='1.00+0.07*(${frac})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
  } else {
    // Smooth horizontal drift right -> left
    zp = `z='1.07':x='(iw-iw/zoom)*0.78 - (iw-iw/zoom)*0.56*(${frac})':y='ih/2-(ih/zoom/2)'`;
  }
  return `[${inputIdx}:v]format=rgb24,scale=1920:1920,setsar=1,zoompan=${zp}:d=1:s=${s}:fps=${FPS},trim=duration=${SLIDE},setpts=PTS-STARTPTS,format=rgb24[p${inputIdx}]`;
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
  const slideFrames = Math.round(SLIDE * FPS);
  const slides = n * SLIDE - (n - 1) * FADE;
  const total = slides + END - FADE;
  const brand = (item.brand || 'Luxybit').trim();
  const title = wrap(shortTitle(item), 36, 2);
  const price = money(item.price);
  const priceLine = item.condition ? `${price}   ·   ${item.condition}` : price;
  const kickers = slideKickers(item, n);

  const photoIn = (f) => ['-loop', '1', '-framerate', String(FPS), '-t', String(SLIDE), '-i', f];
  const inputs = files.flatMap(photoIn);
  const audioIdx = n;
  const f = [];

  files.forEach((_, i) => f.push(motionFilter(i, slideFrames, i)));

  let last = 'p0';
  for (let i = 1; i < n; i++) {
    const out = i === n - 1 ? 'slides' : `x${i}`;
    f.push(`[${last}][p${i}]xfade=transition=fade:duration=${FADE}:offset=${(i * (SLIDE - FADE)).toFixed(3)}[${out}]`);
    last = out;
  }

  // Editorial main gallery layout (full RGB for razor-sharp serifs & pure seamless white stage)
  const kickerY = 1286;
  const brandY = 1332;
  const titleY = 1424; // generous breathing room below 68px Playfair serif brand
  const priceY = titleY + title.length * 46 + 26;
  const fadeIn = 'min(1,t/0.50)';

  // Dynamic per-slide kicker text that smoothly cross-fades on each slide beat
  const kickerFilters = kickers.map((kText, idx) => {
    const step = SLIDE - FADE;
    const tStart = idx * step;
    const tEnd = idx === n - 1 ? slides + 0.5 : (idx + 1) * step;
    const alphaExpr = idx === 0
      ? `if(lt(t,0.45),t/0.45,if(lt(t,${(tEnd - 0.35).toFixed(2)}),1,max(0,(${tEnd.toFixed(2)}-t)/0.35)))`
      : idx === n - 1
        ? `if(lt(t,${tStart.toFixed(2)}),0,min(1,(t-${tStart.toFixed(2)})/0.35))`
        : `if(lt(t,${tStart.toFixed(2)}),0,if(lt(t,${(tStart + 0.35).toFixed(2)}),(t-${tStart.toFixed(2)})/0.35,if(lt(t,${(tEnd - 0.35).toFixed(2)}),1,max(0,(${tEnd.toFixed(2)}-t)/0.35))))`;
    return textFilter(dir, `m_k${idx}`, spaced(kText), { font: SANS, size: 21, color: ACCENT, y: kickerY, alpha: alphaExpr });
  });

  // Animated progress bar across the gallery stage bottom edge (1000px wide, 3px tall)
  const progY = STAGE_Y + STAGE_H + 18;
  const mainOverlays = [
    // Seamless pure-white gallery stage + 1px architectural champagne border
    `drawbox=x=${STAGE_X}:y=${STAGE_Y}:w=${STAGE_W}:h=${STAGE_H}:color=${WHITE}:t=fill`,
    `drawbox=x=${STAGE_X}:y=${STAGE_Y}:w=${STAGE_W}:h=${STAGE_H}:color=${RULE}:t=2`,
    // Subtle header hairline under LUXYBIT
    `drawbox=x=495:y=168:w=90:h=1:color=${ACCENT}:t=fill`,
    // Progress track
    `drawbox=x=${STAGE_X}:y=${progY}:w=${STAGE_W}:h=2:color=${RULE}:t=fill`,
    textFilter(dir, 'm_head', spaced('Luxybit'), { font: SANS, size: 24, color: INK, y: 124 }),
    ...kickerFilters,
    textFilter(dir, 'm_brand', brand.toUpperCase(), { font: SERIF, size: 68, color: INK, y: brandY, alpha: fadeIn }),
    ...title.map((line, i) => textFilter(dir, `m_t${i}`, line, { font: SANS, size: 31, color: BODY, y: titleY + i * 46, alpha: fadeIn })),
    textFilter(dir, 'm_price', priceLine, { font: SERIF, size: 42, color: INK, y: priceY, alpha: fadeIn }),
  ];

  // Build main canvas in rgb24, overlay animated studio photos, then overlay smooth animated progress bar
  f.push(`color=c=${BG}:s=${W}x${H}:d=${slides}:r=${FPS},format=rgb24[c0]`);
  f.push(`[c0]${mainOverlays.join(',')}[c1]`);
  f.push(`[c1][slides]overlay=${PHOTO_X}:${PHOTO_Y}:shortest=1[c2]`);
  f.push(`color=c=${ACCENT}:s=${STAGE_W}x3:d=${slides}:r=${FPS},format=rgb24[bar]`);
  f.push(`[c2][bar]overlay=x='${STAGE_X - STAGE_W}+${STAGE_W}*min(1,t/${slides.toFixed(3)})':y=${progY}:shortest=1[c3]`);
  // Mask left overflow of sliding bar so it starts cleanly at STAGE_X
  f.push(`[c3]drawbox=x=0:y=${progY - 2}:w=${STAGE_X}:h=8:color=${BG}:t=fill:replace=1,format=yuv420p[main]`);

  // Couture Dark Obsidian End Card (high-contrast luxury finale)
  const endTitle = wrap(shortTitle(item), 32, 2);
  const endFade1 = 'min(1,t/0.45)';
  const endFade2 = 'if(lt(t,0.20),0,min(1,(t-0.20)/0.45))';
  const endFade3 = 'if(lt(t,0.40),0,min(1,(t-0.40)/0.45))';
  const endPriceY = 935 + endTitle.length * 56 + 18;
  const ctaY = 1230;
  const endDecor = [
    // Couture double champagne hairline border
    `drawbox=x=68:y=196:w=944:h=1468:color=${GOLD}:t=2`,
    `drawbox=x=86:y=214:w=908:h=1432:color=${GOLD_SOFT}:t=1`,
    // Center hairline divider below wordmark
    `drawbox=x=480:y=600:w=120:h=2:color=${GOLD}:t=fill`,
    // Sleek champagne-bordered CTA pill button ("SHOP AT LUXYBIT.COM")
    `drawbox=x=240:y=${ctaY}:w=600:h=84:color=${GOLD}:t=2`,
    textFilter(dir, 'e_head', spaced('Luxybit'), { font: SERIF, size: 70, color: CREAM, y: 486, alpha: endFade1 }),
    textFilter(dir, 'e_tag', 'Reuse. Relove. Authentic Luxury.', { font: SERIF, size: 34, color: GOLD, y: 636, alpha: endFade1 }),
    textFilter(dir, 'e_brand', spaced(brand), { font: SANS, size: 24, color: GOLD, y: 816, alpha: endFade2 }),
    ...endTitle.map((line, i) => textFilter(dir, `e_t${i}`, line, { font: SERIF, size: 42, color: CREAM, y: 874 + i * 56, alpha: endFade2 })),
    textFilter(dir, 'e_price', priceLine, { font: SANS, size: 34, color: CREAM_MUTE, y: endPriceY, alpha: endFade2 }),
    textFilter(dir, 'e_cta', spaced('Shop at luxybit.com'), { font: SANS, size: 24, color: CREAM, y: ctaY + 30, alpha: endFade3 }),
    textFilter(dir, 'e_sub', spaced('Link in bio  ·  Only one available'), { font: SANS, size: 20, color: GOLD, y: ctaY + 114, alpha: endFade3 }),
  ];
  f.push(`color=c=${DARK_BG}:s=${W}x${H}:d=${END}:r=${FPS},format=rgb24,${endDecor.join(',')},format=yuv420p[end]`);
  f.push(`[main][end]xfade=transition=fade:duration=${FADE}:offset=${(slides - FADE).toFixed(3)},format=yuv420p[v]`);

  const music = await musicFor(pick);
  const audio = music
    ? ['-ss', String(MUSIC_START), '-t', total.toFixed(3), '-i', music.file]
    : ['-f', 'lavfi', '-t', total.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000'];
  f.push(`[${audioIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,afade=t=in:d=0.6,afade=t=out:st=${(total - 1.4).toFixed(3)}:d=1.4,volume=0.80[a]`);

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

const norm = (s = '') => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

async function findLiveDuplicate(igId, title, limit = 50) {
  const { data = [] } = await api(`${igId}/media`, { params: { fields: 'id,caption,permalink,timestamp,media_type', limit: String(limit) } });
  const want = norm(postTitle(title));
  if (want.length < 12) return null;
  return data.find((m) => m.caption && norm(m.caption).includes(want)) || null;
}

function nextItems(feed, done, count) {
  const recentlyPosted = recentHandlesFrom('published.json', REFRESH_DAYS);
  let pool = feed.filter((i) =>
    i.inStock
    && (!done[i.handle] || done[i.handle].status === 'failed')
    && !recentlyPosted.has(i.handle)
    && photosFor(i).length >= 2
  );
  pool.sort((a, b) => Math.min(photosFor(b).length, 4) - Math.min(photosFor(a).length, 4));
  if (!pool.length) {
    const cutoff = Date.now() - REFRESH_DAYS * 86400000;
    pool = feed
      .filter((i) => i.inStock && !recentlyPosted.has(i.handle) && done[i.handle]?.status === 'published' && Date.parse(done[i.handle].at) < cutoff && photosFor(i).length >= 2)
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
      for (const [name, at] of [['frame', 1.2], ['mid', Math.min(seconds - END - 0.5, 3.2)], ['end', seconds - 0.8]]) {
        execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(at), '-i', out, '-frames:v', '1', '-vf', 'scale=540:-1', join('previews', `${item.handle}.${name}.jpg`)]);
      }
      writeFileSync(join('previews', `${item.handle}.txt`), captionFor(item, Object.keys(done).length).replace('Shop at luxybit.com via the link in bio.', REEL_SHOP_LINE));
      console.log(`Rendered ${out}: ${seconds.toFixed(1)}s from ${photos} photos, music: ${music}.`);
    }
    return;
  }

  if (MODE === 'youtube_test') {
    const wanted = (process.env.HANDLES || '').split(',').map((s) => s.trim()).filter(Boolean);
    const [item] = wanted.length
      ? wanted.map((h) => feed.find((i) => i.handle === h)).filter(Boolean)
      : [feed.find((i) => done[i.handle]?.status === 'published' && i.inStock) || nextItems(feed, done, 1)[0]];
    if (!item) { console.log('No piece found for youtube_test.'); return; }
    mkdirSync('work', { recursive: true });
    const file = join('work', `${item.handle}.mp4`);
    await renderReel(item, file, Object.keys(done).length);
    const ytUrl = await maybeUploadYouTubeShort(file, item);
    if (!ytUrl) throw new Error('YouTube credentials missing in youtube_test mode');
    console.log(`YouTube Short published (standalone test): ${ytUrl} (${item.title})`);
    if (done[item.handle]) {
      done[item.handle].youtubeShort = ytUrl;
      writeFileSync('reels.json', `${JSON.stringify(done, null, 2)}\n`);
    }
    return;
  }

  if (MODE === 'post') {
    if (!TOKEN) { console.log('IG_ACCESS_TOKEN is not set.'); return; }
    const force = process.env.FORCE_POST === 'true';
    const hour = pacificHour();
    if (!force && (hour < 9 || hour >= 21)) { console.log('Outside posting hours.'); process.exit(75); }
    const since = minutesSinceLast(Object.values(done));
    if (!force && since < REEL_GAP_MIN) { console.log(`Last reel was ${Math.round(since)} minutes ago; not posting another yet.`); process.exit(75); }
    const wanted = (process.env.HANDLES || '').split(',').map((s) => s.trim()).filter(Boolean);
    const [item] = wanted.length
      ? wanted.map((h) => feed.find((i) => i.handle === h && i.inStock)).filter(Boolean)
      : nextItems(feed, done, 1);
    if (!item) { console.log('Every piece in stock already has a reel.'); return; }

    const me = await api('me', { params: { fields: 'user_id,username' } });
    const igId = me.user_id || me.id;

    // Never duplicate something already live on @luxybit (as a Reel or Feed post).
    const existing = await findLiveDuplicate(igId, item.title, 50);
    if (existing) {
      done[item.handle] = { status: 'published', title: item.title, mediaId: existing.id, permalink: existing.permalink, at: existing.timestamp || new Date().toISOString(), note: 'found already on the account' };
      writeFileSync('reels.json', `${JSON.stringify(done, null, 2)}\n`);
      console.log(`Already on the account, skipping Reel: ${existing.permalink}`);
      return;
    }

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
      try {
        const ytUrl = await maybeUploadYouTubeShort(file, item);
        if (ytUrl) {
          done[item.handle].youtubeShort = ytUrl;
          console.log(`YouTube Short published: ${ytUrl}`);
        }
      } catch (ytErr) {
        console.warn(`YouTube Short syndication skipped (non-fatal): ${ytErr.message}`);
      }
    } catch (err) {
      if (err.code === 2 || !err.code) {
        console.log('Checking live account after transient Reel publish error...');
        await sleep(15000);
        const live = await findLiveDuplicate(igId, item.title, 15).catch(() => null);
        if (live) {
          done[item.handle] = { status: 'published', title: item.title, mediaId: live.id, permalink: live.permalink, at: live.timestamp || new Date().toISOString(), note: 'published despite Meta code 2 error' };
          console.log(`Confirmed Reel live despite API error: ${live.permalink}`);
          return;
        }
      }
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
