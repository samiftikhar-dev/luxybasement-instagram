/**
 * Optional zero-dependency YouTube Shorts auto-syndication for Luxybit Reels.
 *
 * Uses Google OAuth2 refresh token + YouTube Data API v3 resumable upload.
 * Silently skips if YT_CLIENT_ID / YT_CLIENT_SECRET / YT_REFRESH_TOKEN are not set,
 * and NEVER breaks Instagram Reel publishing if YouTube returns an error.
 */
import { readFileSync } from 'node:fs';

async function getAccessToken() {
  const { YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN } = process.env;
  if (!YT_CLIENT_ID || !YT_CLIENT_SECRET || !YT_REFRESH_TOKEN) return null;

  const body = new URLSearchParams({
    client_id: YT_CLIENT_ID,
    client_secret: YT_CLIENT_SECRET,
    refresh_token: YT_REFRESH_TOKEN,
    grant_type: 'refresh_token',
  });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`YouTube OAuth refresh failed (${res.status}): ${JSON.stringify(data).slice(0, 180)}`);
  }
  return data.access_token;
}

export async function maybeUploadYouTubeShort(videoPath, item) {
  const token = await getAccessToken();
  if (!token) return null;

  const price = item.price ? `$${Math.round(item.price).toLocaleString('en-US')}` : '';
  const title = `${item.title}${price ? ` (${price})` : ''} #Shorts`.slice(0, 100);
  const url = `https://www.luxybit.com/products/${item.handle}?utm_source=youtube&utm_medium=shorts&utm_campaign=reel_sync`;
  const description = [
    `Shop directly at Luxybit: ${url}`,
    '',
    `${item.title}${price ? ` — ${price}` : ''}`,
    'Every piece at Luxybit is inspected in-house (drawing on 30 years of luxury resale experience) and promised authentic, backed by our money-back guarantee. Complimentary insured U.S. shipping within 1–2 business days.',
    '',
    'Explore the full boutique & outlet: https://www.luxybit.com',
    `#${(item.brand || 'luxury').replace(/[^a-z0-9]/gi, '')} #PreOwnedLuxury #Luxybit #Shorts`,
  ].join('\n');

  const videoBytes = readFileSync(videoPath);

  // Step 1: Initiate resumable upload
  const initRes = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(videoBytes.length),
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify({
      snippet: {
        title,
        description,
        tags: [item.brand, 'pre-owned luxury', 'designer resale', 'luxybit', 'shorts'].filter(Boolean),
        categoryId: '26', // Howto & Style
      },
      status: {
        privacyStatus: 'public',
        selfDeclaredMadeForKids: false,
      },
    }),
  });

  if (!initRes.ok) {
    throw new Error(`YouTube upload init failed (${initRes.status}): ${(await initRes.text()).slice(0, 200)}`);
  }
  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) throw new Error('YouTube resumable upload missing Location header');

  // Step 2: Upload MP4 bytes
  const upRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Length': String(videoBytes.length),
    },
    body: videoBytes,
  });
  const uploaded = await upRes.json();
  if (!upRes.ok || !uploaded.id) {
    throw new Error(`YouTube upload PUT failed (${upRes.status}): ${JSON.stringify(uploaded).slice(0, 200)}`);
  }

  const privacy = uploaded.status?.privacyStatus || 'unknown';
  const uploadStatus = uploaded.status?.uploadStatus || 'unknown';
  console.log(`YouTube API status: id=${uploaded.id}, privacyStatus=${privacy}, uploadStatus=${uploadStatus}`);
  return `https://youtube.com/shorts/${uploaded.id}`;
}
