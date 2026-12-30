/**
 * Keeps the Luxybit Instagram queue in step with luxybit.com.
 *
 * Source: Shopify's public catalog JSON (https://www.luxybit.com/products.json).
 * Needs no credentials or external servers, and always reflects live inventory.
 * Excludes Outlet items (product_type === 'Outlet' or tag 'outlet-only') so
 * the Luxybit Instagram feed stays strictly curated with studio photography.
 *
 * Captions and hashtags follow Luxybit's editorial luxury rules:
 * - never "authenticated"; say "Promised authentic, backed by our
 *   money-back guarantee"
 * - a per-brand "not affiliated" Luxybit disclaimer on every post
 * - at most five hashtags, none of them brand names, rotated across posts
 */

export const STORE_URL = 'https://www.luxybit.com';

// Fewer in-stock flagship items than this means the feed failed, not that the
// shop sold out. Act on nothing rather than skip or re-queue the catalogue.
const MIN_PLAUSIBLE_ITEMS = 40;

const CONDITIONS = ['Pristine', 'Like New', 'Gently Used', 'Well Used'];

const stripHtml = (html = '') => html
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(p|li|div|h[1-6])>/gi, '\n')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'")
  .replace(/&nbsp;/g, ' ')
  .replace(/[ \t]+/g, ' ')
  .replace(/\n\s+/g, '\n')
  .trim();

function inferCategory(p) {
  const type = (p.product_type || '').trim();
  const tags = (p.tags || []).map((t) => String(t).toLowerCase());
  const title = (p.title || '').toLowerCase();
  if (/handbag|bag/i.test(type)) return 'Handbag';
  if (/shoe|boot|sandal|pump|sneaker|flat|loafer|mule|espadrille/i.test(type)) return 'Shoes';
  if (tags.includes('watches') || /\bwatch\b/.test(title)) return 'Watch';
  if (tags.includes('sunglasses') || /\bsunglasses\b/.test(title)) return 'Sunglasses';
  if (tags.includes('scarves') || /\b(scarf|twilly|shawl)\b/.test(title)) return 'Scarf';
  if (tags.includes('wallets') || /\b(wallet|card\s*holder)\b/.test(title)) return 'Wallet';
  if (/bracelet|necklace|earring|ring|jewelry|brooch|pendant/i.test(type)) return 'Jewelry';
  if (/outerwear|jacket|coat|clothing/i.test(type)) return 'Outerwear';
  return 'Accessories';
}

function inferCondition(tags = []) {
  for (const c of CONDITIONS) {
    if (tags.some((t) => String(t).toLowerCase() === c.toLowerCase())) return c;
  }
  return '';
}

/** The shop's current flagship stock, or null when Shopify JSON can't be trusted this run. */
export async function loadFeed() {
  try {
    const all = [];
    for (let page = 1; page <= 10; page++) {
      const res = await fetch(`${STORE_URL}/products.json?limit=250&page=${page}`, {
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} on page ${page}`);
      const data = await res.json();
      if (!data.products || data.products.length === 0) break;
      all.push(...data.products);
    }

    const items = [];
    for (const p of all) {
      const tags = p.tags || [];
      const isOutlet = p.product_type === 'Outlet' || tags.some((t) => String(t).toLowerCase() === 'outlet-only');
      if (isOutlet) continue;

      const variants = p.variants || [];
      const inStock = variants.some((v) => v.available);
      const price = parseFloat(variants[0]?.price) || 0;
      const images = (p.images || []).map((img) => img.src).filter(Boolean);

      items.push({
        handle: p.handle,
        title: p.title || '',
        description: stripHtml(p.body_html || ''),
        brand: (p.vendor || '').trim(),
        productType: inferCategory(p),
        rawType: (p.product_type || '').trim(),
        tags,
        condition: inferCondition(tags),
        price,
        images,
        inStock,
      });
    }

    const inStockCount = items.filter((i) => i.inStock).length;
    if (inStockCount < MIN_PLAUSIBLE_ITEMS) {
      throw new Error(`only ${inStockCount} in-stock flagship items`);
    }
    return items;
  } catch (err) {
    console.log(`Product feed unavailable (${err.message}); skipping sync this run.`);
    return null;
  }
}

/** The shop's current in-stock Outlet pieces (all with pure-#FFFFFF studio heroes) for the weekly Outlet Edit carousel. */
export async function loadOutletFeed() {
  try {
    const all = [];
    for (let page = 1; page <= 10; page++) {
      const res = await fetch(`${STORE_URL}/products.json?limit=250&page=${page}`, {
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} on page ${page}`);
      const data = await res.json();
      if (!data.products || data.products.length === 0) break;
      all.push(...data.products);
    }

    const items = [];
    for (const p of all) {
      const tags = p.tags || [];
      const isOutlet = p.product_type === 'Outlet' || tags.some((t) => String(t).toLowerCase() === 'outlet-only');
      if (!isOutlet) continue;

      const variants = p.variants || [];
      const inStock = variants.some((v) => v.available);
      if (!inStock) continue;
      const price = parseFloat(variants[0]?.price) || 0;
      const images = (p.images || []).map((img) => img.src).filter(Boolean);

      items.push({
        handle: p.handle,
        title: p.title || '',
        description: stripHtml(p.body_html || ''),
        brand: (p.vendor || '').trim(),
        productType: inferCategory(p),
        rawType: 'Outlet',
        tags,
        condition: inferCondition(tags),
        price,
        images,
        inStock: true,
        isOutlet: true,
      });
    }
    return items;
  } catch (err) {
    console.log(`Outlet feed unavailable (${err.message}); skipping.`);
    return [];
  }
}

/* --------------------------------------------------------------- captions */

const OPENERS = {
  Handbag: ['Just arrived.', 'New at Luxybit.', 'Curated in-house.', 'A timeless addition.'],
  Shoes: ['Just arrived.', 'New arrival.', 'Curated in-house.', 'Freshly listed.'],
  Jewelry: ['Just arrived.', 'New in fine jewelry.', 'Curated in-house.', 'A timeless piece.'],
  Watch: ['Just arrived.', 'Curated in-house.', 'New arrival.'],
  Sunglasses: ['Just arrived.', 'New arrival.', 'Curated in-house.'],
  Scarf: ['Just arrived.', 'New arrival.', 'A timeless addition.'],
  Wallet: ['Just arrived.', 'New arrival.', 'Curated in-house.'],
  Outerwear: ['Just arrived.', 'New at Luxybit.', 'Curated in-house.'],
  Accessories: ['Just arrived.', 'New arrival.', 'Curated in-house.'],
};

const CONDITION_LINE = {
  Pristine: 'Pristine condition, shows as unworn.',
  'Like New': 'Like new condition.',
  'Gently Used': 'Gently used condition.',
  'Well Used': 'Well-loved vintage character.',
};

/** Stable pseudo-random pick, so a caption never changes between runs. */
function pick(list, seed) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return list[h % list.length];
}

const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 });

/**
 * One sentence from the listing's condition notes that actually assesses the
 * piece. Skips sales talk and authenticity claims.
 */
function conditionDetail(description) {
  const at = description.lastIndexOf('Condition:');
  if (at < 0) return '';
  const sentences = description.slice(at + 10).split(/(?<=\.)\s+/).map((s) => s.trim()).filter(Boolean);
  const salesTalk = (s) => /^(otherwise|however|additionally|also|but|and)\b/i.test(s) || /!/.test(s)
    || /\b(you|your|you're|step up|perfect for|ideal for|head over heels)\b/i.test(s)
    || /:/.test(s) || /authentic/i.test(s);
  const assesses = (s) => /\b(clean|pristine|unworn|excellent|scuff|scratch|creas|mark|stain|tarnish|wear|flaw|corner|hardware|interior|exterior|sole|lens|link|strap)\w*/i.test(s);
  return sentences.find((s) => assesses(s) && !salesTalk(s) && s.length > 20 && s.length < 160) || '';
}

function disclaimer(name) {
  const brand = (name || 'this designer').replace(/\.$/, '');
  return `Disclaimer: Luxybit is an independent reseller and is not affiliated with ${brand}. `
    + `${brand} is not responsible for this product and does not guarantee its authenticity. `
    + `${brand} is a registered trademark of ${brand}.`;
}

export const postTitle = (title) => title.replace(/#(\d)/g, 'No. $1').replace(/\s+Auth(entic)?\.?$/i, '').trim();

const RESALE = ['prelovedluxury', 'luxuryresale', 'preownedluxury', 'secondhandluxury', 'designerresale', 'preloveddesigner', 'luxuryconsignment'];
const WIDE = ['sustainablefashion', 'circularfashion', 'designerfinds', 'luxuryfinds', 'investmentpiece', 'reuseandrelove', 'curatedluxury'];
const JEWELRY = ['finejewelry', 'prelovedjewelry', 'luxuryjewelry', 'designerjewelry', 'jewelrycollector', 'jewelrylover'];
const CATEGORY = {
  Handbag: ['designerbags', 'handbagcollector', 'bagsofinstagram', 'luxurybags', 'designerhandbags', 'handbagaddict'],
  Shoes: ['designershoes', 'prelovedshoes', 'luxuryshoes', 'shoecollection', 'shoelover'],
  Jewelry: JEWELRY,
  Watch: ['luxurywatches', 'watchcollector', 'watchesofinstagram', 'preownedwatches'],
  Sunglasses: ['designersunglasses', 'luxuryeyewear', 'eyewearstyle'],
  Scarf: ['silkscarf', 'designerscarf', 'scarfstyle', 'luxuryscarf'],
  Wallet: ['designerwallet', 'smallleathergoods', 'luxuryaccessories'],
  Outerwear: ['designerfashion', 'luxuryfashion', 'prelovedfashion', 'designerouterwear'],
  Accessories: ['designeraccessories', 'luxuryaccessories', 'prelovedfashion', 'fashionaccessories'],
};

/** Five tags: shop, resale, two category, one broad. `n` rotates them. */
export function hashtags(item, n) {
  const type = CATEGORY[item.productType] ? item.productType : 'Accessories';
  const pool = CATEGORY[type].filter((t) => !(/silk/.test(t) && /cashmere|wool/i.test(item.title)));
  const cat = [pool[(n * 2) % pool.length], pool[(n * 2 + 1) % pool.length]];
  const wide = /vintage(?! alhambra)/i.test(item.title) && n % 2 === 0 ? 'vintagedesigner' : WIDE[n % WIDE.length];
  return ['luxybit', RESALE[n % RESALE.length], ...cat, wide].map((t) => '#' + t);
}

function editorialHook(item) {
  const brand = (item.brand || 'Designer').trim();
  if (/vintage(?! alhambra)/i.test(item.title)) {
    return pick([
      `Archival ${brand} — and there is only one.`,
      `Rare vintage ${brand}, curated in-house.`,
      `A true collector’s ${brand} piece.`,
    ], item.handle);
  }
  if (item.price >= 3500) {
    return pick([
      `An heirloom-caliber ${brand} investment piece.`,
      `Rarely available — ${brand} at Luxybit.`,
      `One of one. ${brand}, curated in-house.`,
    ], item.handle);
  }
  if (item.price > 0 && item.price <= 250) {
    return pick([
      `${brand} under $250 — and it won’t stay long.`,
      `Quiet luxury steal: ${brand} at ${money(item.price)}.`,
      `Only one in stock — ${brand} for ${money(item.price)}.`,
    ], item.handle);
  }
  if (item.price > 250 && item.price <= 500) {
    return pick([
      `${brand} under $500 — only one available.`,
      `Effortless ${brand}, curated for under $500.`,
      `A standout ${brand} find at ${money(item.price)}.`,
    ], item.handle);
  }
  return pick(OPENERS[item.productType] || OPENERS.Accessories, item.handle);
}

export function captionFor(item, n) {
  const hook = editorialHook(item);
  const condition = [CONDITION_LINE[item.condition] || '', conditionDetail(item.description)].filter(Boolean).join(' ');
  return [
    hook,
    postTitle(item.title),
    '',
    condition,
    '',
    `${money(item.price)} · Promised authentic, backed by our money-back guarantee.`,
    '',
    'Shop at luxybit.com via the link in bio. Every piece is one of one, so it may have sold by the time you see this.',
    '',
    disclaimer(item.brand),
    '',
    hashtags(item, n).join(' '),
  ].join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/* ----------------------------------------------------------------- photos */

const fileOf = (u) => u.split('?')[0].split('/').pop();
const unusable = (u) => /gemini|generated|dall-?e|midjourney|openai/i.test(u)
  || /\.heic$/i.test(fileOf(u))
  || /^(SB\d+|Image-?\d+|Screenshot_[\d_-]+)[._]/i.test(fileOf(u));
const square = (u) => `${u}${u.includes('?') ? '&' : '?'}width=1080&height=1080&crop=center&format=pjpg`;

export const photosFor = (item) => item.images.filter((u) => !unusable(u)).slice(0, 5).map(square);
