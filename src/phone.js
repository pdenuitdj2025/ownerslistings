// Reads the owner's phone number from an ad page, the way a visitor would: press "Εμφάνιση τηλεφώνου" and read what appears.
// Spitogatos and Spiti24 only (xe.gr has no reveal button).
import { pool, kvGet, kvSet } from "./db.js";
import { extractDetails } from "./details.js";
import { dismissConsent } from "./scrapers/xe.js";
import { saveGallery } from "./photos.js";
export const TO_READ = `((details_checked IS NULL AND (seller='owner' OR first_seen > now() - interval '3 days')) OR (seller='owner' AND category='home' AND gallery_at IS NULL AND source IN ('xe','spitogatos','spiti24')))`;   // details still unread, or an owner home whose photos are not saved yet
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GR = /(?:\+?30[\s.-]?)?(69\d[\s.-]?\d{3}[\s.-]?\d{4}|2\d{2,3}[\s.-]?\d{3}[\s.-]?\d{3,4})/;

export const cleanPhone = (s) => { const m = String(s || "").match(GR); return m ? m[1].replace(/\D/g, "") : null; };

// Page is already on the ad. Returns digits or null.
const BAD = new Set(["2109091300"]);   // xe.gr's own switchboard number (page footer) – never an owner's number
export async function revealPhone(page, key) {
  try {
    let base = new Set();   // numbers already on the page before pressing the button (footer, header…)
    const telList = async () => (await page.locator('a[href^="tel:"]').evaluateAll((els) => els.map((e) => e.getAttribute("href")))).map((t) => cleanPhone(decodeURIComponent(t.slice(4)))).filter(Boolean);
    const ok = (p) => p && !BAD.has(p) && !base.has(p);
    const grab = async () => {
      for (const p of await telList()) if (ok(p)) return p;
      if (key === "xe") {   // xe.gr shows the number in a pop-up
        const boxes = await page.locator('[role="dialog"], [class*="modal" i], [class*="popup" i], [class*="phone" i]').evaluateAll((els) => els.map((e) => e.innerText || "")).catch(() => []);
        for (const t of boxes) { const p = cleanPhone(t.replace(/\s+/g, " ")); if (ok(p)) return p; }
      }
      return null;
    };
    for (const css of [".fc-cta-do-not-consent", ".fc-cta-consent"]) {   // Google consent banner (Spiti24)
      const c = page.locator(css).first();
      if (await c.isVisible().catch(() => false)) { await c.click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(1000); break; }
    }
    for (const re of [/^\s*(ΔΙΑΦΩΝΩ|Διαφωνώ|Δεν συμφωνώ|Απόρριψη όλων|Απόρριψη|Reject all|Disagree)\s*$/i, /^\s*(ΣΥΜΦΩΝΩ|Συμφωνώ|Αποδοχή όλων|Αποδοχή|Accept|Agree)\s*$/i]) {   // a cookie banner can cover the button; decline first
      const c = page.locator(".qc-cmp2-summary-buttons button, .qc-cmp2-footer button, button").filter({ hasText: re }).first();
      if (await c.isVisible().catch(() => false)) { await c.click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(800); break; }
    }
    if (key === "xe") base = new Set(await telList());
    const already = key === "xe" ? null : await grab(); if (already) return already;
    const btns = page.getByText(/Εμφάνιση τηλεφώνου|Προβολή τηλεφώνου/);
    const n = await btns.count();
    for (let i = 0; i < n; i++) {
      const b = btns.nth(i);
      if (!(await b.isVisible().catch(() => false))) continue;
      await b.click({ timeout: 5000 }).catch(() => {});
      for (let k = 0; k < 6; k++) {
        await page.waitForTimeout(700);
        const p = await grab(); if (p) return p;
        const near = await b.locator("xpath=ancestor::*[self::li or self::div][1]").innerText({ timeout: 1500 }).catch(() => "");
        const q = cleanPhone(near); if (ok(q)) return q;
      }
    }
    const body = await page.locator("body").innerText().catch(() => "");
    const m = body.match(/(?:Τηλέφωνο|Κινητό|Τηλ\.?)\s*:?\s*([+\d][\d\s.-]{8,16})/);
    const f = m ? cleanPhone(m[1]) : null;
    return ok(f) ? f : null;
  } catch { return null; }
}

// Fill in numbers for listed ads that have none yet. Gentle: small pauses, capped per run.
export async function phoneSite(page, key, { limit = 60, maxMs = 0 } = {}) {
  const t0 = Date.now();
  const pausedTill = await kvGet("detailsPause:" + key);
  if (pausedTill && Date.parse(pausedTill) > Date.now()) { console.log(`[details ${key}] paused after a block until ${pausedTill}`); return { checked: 0, found: 0, paused: true }; }
  const pause = async (why) => { const till = new Date(Date.now() + 3 * 36e5).toISOString(); await kvSet("detailsPause:" + key, till); console.log(`[details ${key}] ${why}: pausing this site's detail reading for 3 hours`); };
  const { rows } = await pool.query(
    `SELECT id, url, phone FROM listings WHERE source=$1 AND gone_at IS NULL AND img IS NOT FALSE AND ${TO_READ}   -- agency ads: only freshly found ones (Spiti24 resurfaces old stock as 'last updated')
      ORDER BY (details_checked IS NULL) DESC, (seller='owner' AND category='home') DESC, first_seen DESC LIMIT $2`, [key, limit]);
  let found = 0, checked = 0, misses = 0, blocks = 0;
  for (const r of rows) {
    if (maxMs && Date.now() - t0 > maxMs) break;   // long backfills are done in slices so the scheduled runs are never blocked for long
    try {
      const resp = await page.goto(r.url, { waitUntil: "domcontentloaded", timeout: 30000 });
      const st = resp ? resp.status() : 0;
      if (st === 404 || st === 410) { checked++; await pool.query("UPDATE listings SET phone_checked=now(), details_checked=now(), gallery_at=now() WHERE id=$1", [r.id]); continue; }   // the ad is gone
      if (st === 403 || st === 429) { await pause(`blocked (${st})`); break; }   // the site is refusing us: stop at once and leave it alone for a while
      if (st !== 200) { if (++blocks >= 5) { await pause(`answered ${st} five times`); break; } await sleep(8000); continue; }   // blocked or temporary error: leave the ad unread so it is tried again
      await page.waitForTimeout(1500);
      if (/pardon our interruption|access denied|just a moment|blocked/i.test(await page.title().catch(() => ""))) { await pause("bot check page"); break; }
      blocks = 0;
      if (key === "xe") await dismissConsent(page).catch(() => {});
      const det = await extractDetails(page, key).catch(() => null);
      await saveGallery(page, key, r.id).catch(() => {});
      const fact = (k) => +((det?.facts || []).find((f) => f[0] === k) || [])[1] || null;
      const beds = fact("Υπνοδωμάτια");
      await pool.query("UPDATE listings SET details=COALESCE($2::jsonb, details), details_checked=now(), beds=COALESCE(beds,$3) WHERE id=$1", [r.id, det ? JSON.stringify(det) : null, beds && beds <= 100 ? beds : null]);
      if (det) found++;
      checked++;   // details only: phone numbers are no longer collected
    } catch { /* try again next run */ }
    await sleep(4000 + Math.random() * 4000);   // slow on purpose: one ad every 4-8 s
  }
  console.log(`[details ${key}] opened ${checked}, details read ${found}`);
  return { checked, found };
}
