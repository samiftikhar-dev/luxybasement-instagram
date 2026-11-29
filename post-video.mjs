/**
 * Publishes a hand-made video (a "sold" announcement, say) as a Reel.
 *
 * The workflow downloads the silent video, adds one of the music.json tracks and
 * passes the result here. CAPTION_FILE is a text file in this repo.
 *
 * MODE=check  verify the token, the video and that this caption isn't already
 *             on the account; posts nothing.
 * MODE=post   publish it once. A caption whose first line is already on the
 *             account is never posted again.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';

const MODE = process.env.MODE || 'check';
const FILE = process.env.VIDEO_FILE;
const CAPTION_FILE = process.env.CAPTION_FILE;
const API = 'https://graph.instagram.com/v23.0';
const TOKEN = process.env.IG_ACCESS_TOKEN;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, { method = 'GET', params = {} } = {}) {
  const body = new URLSearchParams({ ...params, access_token: TOKEN });
  const url = method === 'GET' ? `${API}/${path}?${body}` : `${API}/${path}`;
  const res = await fetch(url, method === 'GET' ? {} : { method, body });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const e = json.error || {};
    const err = new Error(`${method} ${path} failed: ${e.message || res.status} (code ${e.code ?? '?'}${e.error_subcode ? '/' + e.error_subcode : ''})`);
    err.subcode = e.error_subcode;
    throw err;
  }
  return json;
}

/** Same hosting as reel.mjs: the video alone on the throwaway reel-media branch. */
async function hostVideo(file, name) {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN;
  const dir = join('work', 'media');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.mp4`), readFileSync(file));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();
  const who = ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com'];
  git('init', '-q', '-b', 'reel-media');
  git(...who, 'add', '.');
  git(...who, 'commit', '-q', '-m', `Reel: ${name}`);
  git('push', '-q', '-f', `https://x-access-token:${token}@github.com/${repo}.git`, 'HEAD:refs/heads/reel-media');
  const sha = git('rev-parse', 'HEAD');
  const candidates = [
    `https://cdn.jsdelivr.net/gh/${repo}@${sha}/${name}.mp4`,
    `https://raw.githubusercontent.com/${repo}/${sha}/${name}.mp4`,
  ];
  for (let i = 0; i < 12; i++) {
    for (const url of candidates) {
      const res = await fetch(url, { method: 'HEAD' }).catch(() => null);
      if (res?.ok) return url;
    }
    await sleep(5000);
  }
  throw new Error('hosted video never became reachable');
}

async function main() {
  if (!TOKEN) throw new Error('IG_ACCESS_TOKEN is not set.');
  const caption = readFileSync(CAPTION_FILE, 'utf8').trim();
  const tags = caption.match(/#\w+/g) || [];
  if (caption.length > 2200 || tags.length > 5) throw new Error(`caption too long or too many hashtags (${caption.length} chars, ${tags.length} tags)`);

  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', FILE]).toString());
  const video = probe.streams.find((s) => s.codec_type === 'video');
  const hasAudio = probe.streams.some((s) => s.codec_type === 'audio');
  console.log(`Video: ${video.width}x${video.height}, ${Number(probe.format.duration).toFixed(1)}s, audio: ${hasAudio}`);

  const { id: igId, username } = await api('me', { params: { fields: 'id,username' } });
  const headline = caption.split('\n')[0];
  const { data = [] } = await api(`${igId}/media`, { params: { fields: 'caption,permalink', limit: '50' } });
  const live = data.find((m) => (m.caption || '').split('\n')[0] === headline);
  if (live) return console.log(`Already on @${username}, not posting again: ${live.permalink}`);
  if (MODE !== 'post') return console.log(`Check passed for @${username}. Nothing was posted.`);

  const url = await hostVideo(FILE, basename(CAPTION_FILE, '.txt'));
  console.log(`Video hosted at ${url}`);
  const container = await api(`${igId}/media`, { method: 'POST', params: { media_type: 'REELS', video_url: url, caption, share_to_feed: 'true' } });
  let status;
  for (let i = 0; i < 60 && status !== 'FINISHED'; i++) {
    const s = await api(container.id, { params: { fields: 'status_code,status' } });
    status = s.status_code;
    if (status === 'ERROR' || status === 'EXPIRED') throw new Error(`reel ${status}: ${s.status || ''}`);
    if (status !== 'FINISHED') await sleep(10000);
  }
  if (status !== 'FINISHED') throw new Error('Instagram did not finish processing the video');
  let mediaId;
  for (let i = 1; !mediaId; i++) {
    try {
      mediaId = (await api(`${igId}/media_publish`, { method: 'POST', params: { creation_id: container.id } })).id;
    } catch (err) {
      if (err.subcode !== 2207027 || i === 4) throw err;
      await sleep(20000);
    }
  }
  const { permalink } = await api(mediaId, { params: { fields: 'permalink' } }).catch(() => ({}));
  console.log(`Reel published: ${permalink || mediaId}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
