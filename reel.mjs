/**
 * Turns a Luxybit flagship piece into an editorial 9:16 luxury Reel.
 *
 * Aesthetic: warm museum-paper alabaster canvas (#FAF8F5), crisp white gallery
 * mat with architectural champagne-stone hairline framing (#DDD6CA), varied slow
 * cinema camera moves (pull-back, drift, push-in), Playfair Display serif
 * designer headlines, and a minimalist luxury boutique invitation end card.
 *
 * MODE=preview  render REEL_COUNT reels (or HANDLES) + frame/end stills to previews/.
 * MODE=post     render the next piece and publish as a Reel; records in reels.json.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadFeed, captionFor, photosFor, postTitle } from './feed.mjs';
import { REEL_GAP_MIN, minutesSinceLast } from './due.mjs';

const REFRESH_DAYS = 30;
const MODE = process.env.MODE || 'preview';
const API = 'https://graph.instagram.com/v23.0';
const TOKEN = process.env.IG_ACCESS_TOKEN;

const W = 1080, H = 1920, FPS = 30;
// Framed gallery mat inside Instagram Reels safe zone
const MAT_X = 70, MAT_Y = 265, MAT_SIZE = 940;
const PHOTO_PAD = 20;
const PHOTO = MAT_SIZE - PHOTO_PAD * 2; // 900x900 uncropped inside white mat
const PHOTO_X = MAT_X + PHOTO_PAD, PHOTO_Y = MAT_Y + PHOTO_PAD;

const SLIDE = 2.4, FADE = 0.6;
const END = 3.0;
const MAX_PHOTOS = 4;

const REEL_SHOP_LINE = 'Shop at luxybit.com (link in bio), or find us on eBay: luxybit and Poshmark: @luxybit.';

// Editorial Luxybit palette (matches luxybit.com Prestige luxury aesthetic)
const BG = '0xFAF8F5';       // Warm gallery alabaster
const MAT_BG = '0xFFFFFF';   // Crisp gallery print mat
const RULE = '0xDDD6CA';     // Architectural champagne hairline
const RULE_INNER = '0xEAE4DA';
const INK = '0x1A1918';      // Deep obsidian editorial ink
const BODY = '0x4A4641';     // Soft charcoal body ink
const TAUPE = '0x8C7B65';    // Luxury taupe accent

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

/** Four varied, silky cinema camera moves so slides feel curated, never robotic. */
function motionFilter(inputIdx, slideFrames, variant) {
  const s = `${PHOTO}x${PHOTO}`;
  const frac = `on/${Math.max(1, slideFrames - 1)}`;
  let zp;
  if (variant % 4 === 0) {
    // Gentle luxury pull-back reveal (1.07 -> 1.00)
    zp = `z='1.07-0.07*(${frac})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
  } else if (variant % 4 === 1) {
    // Subtle gallery drift left -> right at 1.06x
    zp = `z='1.06':x='(iw-iw/zoom)*0.25 + (iw-iw/zoom)*0.50*(${frac})':y='ih/2-(ih/zoom/2)'`;
  } else if (variant % 4 === 2) {
    // Gentle push-in (1.00 -> 1.06)
    zp = `z='1.00+0.06*(${frac})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
  } else {
    // Subtle gallery drift right -> left at 1.06x
    zp = `z='1.06':x='(iw-iw/zoom)*0.75 - (iw-iw/zoom)*0.50*(${frac})':y='ih/2-(ih/zoom/2)'`;
  }
  return `[${inputIdx}:v]scale=1800:1800,setsar=1,zoompan=${zp}:d=1:s=${s}:fps=${FPS},trim=duration=${SLIDE},setpts=PTS-STARTPTS,format=yuv420p[p${inputIdx}]`;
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
  const title = wrap(shortTitle(item), 38, 2);
  const price = money(item.price);
  const kicker = item.condition ? spaced(`${item.condition}  ·  One of One`) : spaced('Curated In-House  ·  One of One');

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

  // Editorial main gallery canvas: alabaster bg, crisp white mat, architectural 2px border, refined typography
  const titleY = MAT_Y + MAT_SIZE + 132;
  const priceY = titleY + title.length * 46 + 18;
  const fadeIn = 'min(1,t/0.55)';
  const mainOverlays = [
    // White gallery print mat + delicate champagne-stone frame
    `drawbox=x=${MAT_X}:y=${MAT_Y}:w=${MAT_SIZE}:h=${MAT_SIZE}:color=${MAT_BG}:t=fill`,
    `drawbox=x=${MAT_X}:y=${MAT_Y}:w=${MAT_SIZE}:h=${MAT_SIZE}:color=${RULE}:t=2`,
    // Subtle header hairline divider under LUXYBIT
    `drawbox=x=495:y=222:w=90:h=2:color=${RULE}:t=fill`,
    // Subtle footer hairline divider between photo mat and typography
    `drawbox=x=160:y=${MAT_Y + MAT_SIZE + 28}:w=760:h=1:color=${RULE}:t=fill`,
    textFilter(dir, 'm_head', spaced('Luxybit'), { font: SANS, size: 26, color: TAUPE, y: 174 }),
    textFilter(dir, 'm_kicker', kicker, { font: SANS, size: 20, color: TAUPE, y: MAT_Y + MAT_SIZE + 48, alpha: fadeIn }),
    textFilter(dir, 'm_brand', brand.toUpperCase(), { font: SERIF, size: 58, color: INK, y: MAT_Y + MAT_SIZE + 82, alpha: fadeIn }),
    ...title.map((line, i) => textFilter(dir, `m_t${i}`, line, { font: SANS, size: 30, color: BODY, y: titleY + i * 44, alpha: fadeIn })),
    textFilter(dir, 'm_price', price, { font: SERIF, size: 44, color: INK, y: priceY, alpha: fadeIn }),
  ];

  f.push(`color=c=${BG}:s=${W}x${H}:d=${slides}:r=${FPS},format=yuv420p[c0]`);
  // Draw mat + border + text onto canvas, then overlay animated photo cleanly inside the white mat
  f.push(`[c0]${mainOverlays.join(',')}[c1]`);
  f.push(`[c1][slides]overlay=${PHOTO_X}:${PHOTO_Y}:shortest=1[main]`);

  // Minimalist luxury boutique invitation end card
  const endTitle = wrap(shortTitle(item), 34, 2);
  const endFade = 'min(1,t/0.50)';
  const endDecor = [
    // Double architectural border
    `drawbox=x=76:y=220:w=928:h=1420:color=${RULE}:t=2`,
    `drawbox=x=92:y=236:w=896:h=1388:color=${RULE_INNER}:t=1`,
    // Centered editorial rule below LUXYBIT
    `drawbox=x=485:y=638:w=110:h=2:color=${TAUPE}:t=fill`,
    // Subtle lower rule before URL
    `drawbox=x=495:y=1185:w=90:h=1:color=${RULE}:t=fill`,
    textFilter(dir, 'e_head', spaced('Luxybit'), { font: SERIF, size: 64, color: INK, y: 530, alpha: endFade }),
    textFilter(dir, 'e_tag', 'Reuse. Relove. Authentic Luxury.', { font: SERIF, size: 34, color: TAUPE, y: 672, alpha: endFade }),
    textFilter(dir, 'e_brand', spaced(brand), { font: SANS, size: 24, color: TAUPE, y: 830, alpha: endFade }),
    ...endTitle.map((line, i) => textFilter(dir, `e_t${i}`, line, { font: SERIF, size: 40, color: INK, y: 882 + i * 54, alpha: endFade })),
    textFilter(dir, 'e_price', price, { font: SANS, size: 36, color: BODY, y: 904 + endTitle.length * 54 + 14, alpha: endFade }),
    textFilter(dir, 'e_url', 'luxybit.com', { font: SERIF, size: 42, color: INK, y: 1235, alpha: endFade }),
    textFilter(dir, 'e_sub', spaced('Shop via link in bio  ·  One of one'), { font: SANS, size: 20, color: TAUPE, y: 1308, alpha: endFade }),
  ];
  f.push(`color=c=${BG}:s=${W}x${H}:d=${END}:r=${FPS},format=yuv420p,${endDecor.join(',')}[end]`);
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

function nextItems(feed, done, count) {
  let pool = feed.filter((i) => i.inStock && (!done[i.handle] || done[i.handle].status === 'failed') && photosFor(i).length >= 2);
  pool.sort((a, b) => Math.min(photosFor(b).length, 4) - Math.min(photosFor(a).length, 4));
  if (!pool.length) {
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
      for (const [name, at] of [['frame', 1.2], ['end', seconds - 0.8]]) {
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
    if (hour < 9 || hour >= 21) { console.log('Outside posting hours.'); process.exit(75); }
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
