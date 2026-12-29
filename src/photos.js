// All photos of one ad, for the arrows on the cards. Saved in listings.gallery the first time (by the background reader or on demand),
// so every later view is instant. On demand reads are gentle: one ad at a time per site, with a pause between them.
import { chromium } from "playwright";
import { pool, kvGet, kvSet } from "./db.js";
import { loadState } from "./auth.js";
import { pageGallery, UA, LOGIN } from "./gallery.js";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const PHOTO_OK = /^https:\/\/([a-z0-9-]+\.)*(spitogatos\.gr|xe\.gr|b-cdn\.net|greekexclusiveproperties\.com|realting\.com)\//i;
const keyOf = (u) => (String(u).match(/\/(\d{6,})_/) || String(u).match(/([0-9a-f]{8}-[0-9a-f-]{27})/i) || [])[1] || String(u).replace(/\?.*$/, "").replace(/-\d+x\d+(?=\.\w+$)/, "").split("/").pop();

// the photo already on the card always comes first
export function orderPhotos(photo, urls) {
  const list = [...new Set((urls || []).filter((u) => PHOTO_OK.test(u)))];
  if (!photo) return list;
  const i = list.findIndex((u) => keyOf(u) === keyOf(photo));
  if (i < 0) return [photo, ...list];
  return [list[i], ...list.slice(0, i), ...list.slice(i + 1)];
}

// The page is already on the ad: keep its photos (also remembers "looked, none found").
export async function saveGallery(page, key, id) {
  if (!pageGallery[key]) return [];
  let urls = await page.evaluate(pageGallery[key]).catch(() => []);
  urls = [...new Set((urls || []).filter((u) => /^https:\/\//.test(u)))].slice(0, 40);
  await pool.query("UPDATE listings SET gallery=COALESCE($2::jsonb, gallery), gallery_at=now() WHERE id=$1", [id, urls.length ? JSON.stringify(urls) : null]);
  return urls;
}

let browser = null, idle = null; const ctxs = {}, chains = {}, waiting = {}, inflight = new Map(), missed = new Map();
async function context(key) {
  clearTimeout(idle);
  if (!browser || !browser.isConnected()) { for (const k of Object.keys(ctxs)) delete ctxs[k]; browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-blink-features=AutomationControlled"] }); }
  if (!ctxs[key]) {
    ctxs[key] = await browser.newContext({ userAgent: UA, locale: "el-GR", timezoneId: "Europe/Athens", viewport: { width: 1280, height: 900 }, storageState: LOGIN[key] ? await loadState(key) : undefined });
    await ctxs[key].addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => undefined }));
    await ctxs[key].route("**/*", (r) => (["image", "media", "font"].includes(r.request().resourceType()) ? r.abort() : r.continue()));   // only the addresses are needed
  }
  return ctxs[key];
}
const rest = () => { clearTimeout(idle); idle = setTimeout(() => { if (inflight.size) return rest(); const b = browser; browser = null; b?.close().catch(() => {}); }, 3 * 60 * 1000); };

async function read(r) {
  const page = await (await context(r.source)).newPage();
  try {
    const resp = await page.goto(r.url, { waitUntil: "domcontentloaded", timeout: 25000 });
    const st = resp ? resp.status() : 0;
    if (st === 403 || st === 429 || /pardon our interruption|access denied|just a moment/i.test(await page.title().catch(() => ""))) {
      await kvSet("detailsPause:" + r.source, new Date(Date.now() + 3 * 36e5).toISOString());
      console.log(`[photos ${r.source}] blocked (${st}): pausing for 3 hours`); return null;
    }
    if (st !== 200) return null;
    for (let i = 0; i < 12; i++) { if ((await page.evaluate(pageGallery[r.source]).catch(() => [])).length > 1) break; await sleep(350); }
    return await saveGallery(page, r.source, r.id);
  } finally { await page.close().catch(() => {}); }
}

export async function photosOf(id) {
  const r = (await pool.query("SELECT id, source, url, photo, gallery FROM listings l WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM blocked b WHERE b.key = l.url OR b.key = l.phone)", [id])).rows[0];
  if (!r) return null;
  if (Array.isArray(r.gallery) && r.gallery.length) return { photos: orderPhotos(r.photo, r.gallery), done: true };
  const one = r.photo ? [r.photo] : [];
  if (!pageGallery[r.source] || Date.now() - (missed.get(id) || 0) < 30 * 60e3) return { photos: one, done: true };
  const till = await kvGet("detailsPause:" + r.source);
  if (till && Date.parse(till) > Date.now()) return { photos: one, done: false };
  if (!inflight.has(id)) {
    if ((waiting[r.source] || 0) >= 8) return { photos: one, done: false };
    waiting[r.source] = (waiting[r.source] || 0) + 1;
    const job = (chains[r.source] || Promise.resolve()).then(() => read(r)).catch((e) => { console.error("[photos]", id, String(e.message).slice(0, 120)); return null; });
    chains[r.source] = job.then(() => sleep(1500 + Math.random() * 1000));
    inflight.set(id, job.finally(() => { inflight.delete(id); waiting[r.source]--; rest(); }));
  }
  const urls = await Promise.race([inflight.get(id), sleep(45000).then(() => null)]);
  if (urls === null) return { photos: one, done: false };
  if (urls.length < 1) missed.set(id, Date.now());
  return { photos: urls.length ? orderPhotos(r.photo, urls) : one, done: true };
}
