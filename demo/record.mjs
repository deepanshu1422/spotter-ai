// Records every shot as a 60 fps CDP screencast (real GPU via headless Metal), paced to the narration.
//
//   node record.mjs                 # all shots
//   node record.mjs s03_trip s08    # only shots whose dir name contains one of these
//
// Output: work/shots/<scene>__<k>_<name>/{00000.jpg..., frames.json}
import { chromium } from "playwright";
import fs from "fs";
import path from "path";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const WORK = path.join(HERE, "work");
const APP = process.env.APP_URL || "http://localhost:5173/";
const VIEW = { width: 1920, height: 990 };
export const PRE = 0.35; // silence before each scene's narration
export const TAIL = 0.65; // and after it

const script = JSON.parse(fs.readFileSync(path.join(HERE, "script.json"), "utf8"));
const timeline = JSON.parse(fs.readFileSync(path.join(WORK, "timeline.json"), "utf8"));
globalThis.window = {};
eval(fs.readFileSync(path.join(HERE, "cards", "data.js"), "utf8"));
const CARDS = globalThis.window.CARDS;
const filters = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- narration cues
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
function findCue(words, phrase, from = 0) {
  const parts = phrase.split(/\s+/).map(norm).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    if (words[i][0] < from) continue;
    if (parts.every((p, k) => words[i + k] && norm(words[i + k][2]).startsWith(p))) return words[i][0];
  }
  return null;
}

// ---------------------------------------------------------------- cursor + helpers injected into app pages
const CURSOR = `(() => {
  const make = () => {
    if (document.getElementById('__cur')) return;
    const c = document.createElement('div'); c.id = '__cur';
    c.innerHTML = '<svg width="28" height="28" viewBox="0 0 24 24"><path d="M4.5 2.5l14.5 9.2-6.4 1.3 3.9 7.4-2.8 1.5-3.9-7.5-5.3 4.3z" fill="#1c1f23" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: 'fixed', left: '-60px', top: '-60px', zIndex: 2147483647, pointerEvents: 'none', transform: 'translate(-4px,-2px)', filter: 'drop-shadow(0 1px 2px rgb(0 0 0 / .3))' });
    document.documentElement.appendChild(c);
    addEventListener('mousemove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }, true);
    addEventListener('mousedown', (e) => {
      const r = document.createElement('div');
      Object.assign(r.style, { position: 'fixed', left: e.clientX - 20 + 'px', top: e.clientY - 20 + 'px', width: '40px', height: '40px', borderRadius: '50%',
        border: '2.5px solid #d9622b', zIndex: 2147483646, pointerEvents: 'none', transition: 'transform .5s ease-out, opacity .5s ease-out', transform: 'scale(.3)' });
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => { r.style.transform = 'scale(1.5)'; r.style.opacity = '0'; });
      setTimeout(() => r.remove(), 700);
    }, true);
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', make); else make();
})();`;

const FPS_METER = `(() => {
  const el = document.createElement('div'); el.id = '__fps';
  Object.assign(el.style, { position: 'fixed', left: '416px', top: '14px', zIndex: 2147483000, pointerEvents: 'none',
    font: '500 15px "IBM Plex Mono", ui-monospace, monospace', color: '#fff', background: 'rgb(28 31 35 / .88)', padding: '8px 12px',
    borderRadius: '7px', letterSpacing: '.02em', boxShadow: '0 4px 14px rgb(0 0 0 / .2)' });
  const mount = () => document.documentElement.appendChild(el);
  if (document.documentElement) mount(); else addEventListener('DOMContentLoaded', mount);
  let n = 0, t0 = performance.now(), worst = 0, last = t0;
  const tick = (now) => {
    n++; worst = Math.max(worst, now - last); last = now;
    if (now - t0 >= 500) {
      el.innerHTML = '<span style="color:#8fd19e">' + Math.round(n * 1000 / (now - t0)) + ' fps</span>  ·  worst frame ' + worst.toFixed(1) + ' ms  ·  measured live (rAF)';
      n = 0; t0 = now; worst = 0;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();`;

class Driver {
  constructor(page) { this.page = page; this.x = VIEW.width + 40; this.y = VIEW.height * 0.55; }
  async move(x, y, ms = 750) {
    const steps = Math.max(2, Math.round(ms / 16));
    const [x0, y0] = [this.x, this.y];
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      await this.page.mouse.move(x0 + (x - x0) * e, y0 + (y - y0) * e);
      await sleep(16);
    }
    [this.x, this.y] = [x, y];
  }
  async box(target) { return typeof target === "string" ? await this.page.locator(target).first().boundingBox() : await target.boundingBox(); }
  async to(target, ms = 750, dx = 0.5, dy = 0.5) {
    const b = await this.box(target);
    await this.move(b.x + b.width * dx, b.y + b.height * dy, ms);
  }
  async click(target, ms = 750, dx = 0.5, dy = 0.5) {
    await this.to(target, ms, dx, dy);
    await sleep(120);
    await this.page.mouse.down(); await sleep(70); await this.page.mouse.up();
  }
  async drag(fromXY, toX, ms) {
    await this.move(fromXY[0], fromXY[1], 500);
    await this.page.mouse.down();
    await this.move(toX, fromXY[1], ms);
    await this.page.mouse.up();
  }
  // Crisp zoom: scale <body> (the DOM re-rasterises), cursor lives outside it.
  async zoom(rect, ms = 900) {
    const s = rect ? Math.min(VIEW.width / rect.w, VIEW.height / rect.h) : 1;
    const tx = rect ? -rect.x * s + (VIEW.width - rect.w * s) / 2 : 0;
    const ty = rect ? -rect.y * s + (VIEW.height - rect.h * s) / 2 : 0;
    await this.page.evaluate(([s, tx, ty, ms]) => {
      const b = document.body;
      b.style.transformOrigin = "0 0";
      b.style.transition = `transform ${ms}ms cubic-bezier(.45,0,.2,1)`;
      b.style.transform = s === 1 ? "" : `translate(${tx}px, ${ty}px) scale(${s})`;
    }, [s, tx, ty, ms]);
  }
}

// ---------------------------------------------------------------- capture
async function capture(page, dir, dur, act) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames = [], writes = [];
  let n = 0;
  cdp.on("Page.screencastFrame", (f) => {
    const name = String(n++).padStart(5, "0") + ".jpg";
    writes.push(fs.promises.writeFile(path.join(dir, name), Buffer.from(f.data, "base64")));
    frames.push([name, f.metadata.timestamp]);
    cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: VIEW.width, maxHeight: VIEW.height, everyNthFrame: 1 });
  const start = Date.now() / 1000;
  const clock = {
    now: () => Date.now() / 1000 - start,
    until: async (t) => { const w = (t - clock.now()) * 1000; if (w > 0) await sleep(w); },
  };
  // Nudge one paint so a static page still yields a first frame at t=0.
  await page.evaluate(() => { document.documentElement.style.outline = "0px solid transparent"; });
  await act(clock);
  await clock.until(dur);
  await cdp.send("Page.stopScreencast");
  await sleep(150);
  await Promise.all(writes);
  await cdp.detach();
  fs.writeFileSync(path.join(dir, "frames.json"), JSON.stringify({ start, dur, frames }));
  const fps = frames.length / Math.max(0.1, frames.at(-1)[1] - frames[0][1]);
  console.log(`  ${path.basename(dir)}: ${dur.toFixed(1)}s, ${frames.length} frames (${fps.toFixed(0)} fps while changing)`);
}

// ---------------------------------------------------------------- app state
const ready = (page) =>
  page.waitForFunction(() => document.body.innerText.includes("Take Route") && !document.querySelector(".animate-spin"), null, { timeout: 180000 });
const heatReady = (page) =>
  page.waitForFunction(() => /Weather layer/.test(document.body.innerText) && !/retrying|unavailable/.test(document.body.innerText) && !document.querySelector(".animate-spin"), null, { timeout: 240000 });

async function newAppPage(browser, { fps = false } = {}) {
  const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
  await ctx.addInitScript(CURSOR);
  if (fps) await ctx.addInitScript(FPS_METER);
  const page = await ctx.newPage();
  page.lastPlan = null;
  page.pendingTiles = 0;
  const isTile = (r) => /openfreemap|tiles|\.pbf|\.mvt|sprite|glyphs/.test(r.url());
  page.on("request", (r) => { if (isTile(r)) page.pendingTiles++; });
  for (const ev of ["requestfinished", "requestfailed"]) page.on(ev, (r) => { if (isTile(r)) page.pendingTiles = Math.max(0, page.pendingTiles - 1); });
  page.on("response", async (r) => { if (r.url().includes("/trips/plan") && r.ok()) page.lastPlan = await r.json().catch(() => page.lastPlan); });
  await page.goto(APP);
  await ready(page);
  return page;
}

async function planSeattleBillings(page) {
  await page.getByText("Seattle → Billings").click();
  await page.fill("#load", "45000");
  await page.getByRole("button", { name: "Compare routes" }).click();
  await sleep(600);
  await ready(page);
  await heatReady(page);
  await tilesIdle(page);
  await sleep(800);
}

async function tilesIdle(page, quietMs = 800, maxMs = 30000) {
  const t0 = Date.now(); let quietSince = null;
  while (Date.now() - t0 < maxMs) {
    if (page.pendingTiles === 0) { quietSince ??= Date.now(); if (Date.now() - quietSince >= quietMs) return; }
    else quietSince = null;
    await new Promise((r) => setTimeout(r, 100));
  }
  console.log("  warn: tiles still pending", page.pendingTiles);
}

const routeCard = (page, i) => page.locator("aside ul li button").nth(i);
const row = (page, mile) => page.locator("tbody tr").filter({ has: page.locator("td:first-child", { hasText: new RegExp(`^${mile}$`) }) }).first();
async function scrollRowIntoView(page, mile) {
  await row(page, mile).evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  await sleep(900);
}
function sliderX(box, hour) { return box.x + 7 + (box.width - 14) * (hour / 48); }

// ---------------------------------------------------------------- app shots
const SHOTS = {
  async overview(browser, dur, cue) {
    const page = await newAppPage(browser);
    await planSeattleBillings(page);
    const d = new Driver(page);
    await capture(page, this.dir, dur, async (c) => {
      await c.until(0.8);
      for (const i of [1, 2, 0]) { await d.to(routeCard(page, i), 900, 0.35, 0.3); await sleep(1300); }
      await d.to("main", 900, 0.45, 0.4);
    });
    await page.context().close();
  },

  async plan(browser, dur, cue) {
    const page = await newAppPage(browser);
    await page.fill("#load", "38000");
    const d = new Driver(page);
    await capture(page, this.dir, dur, async (c) => {
      await c.until(Math.max(0.6, (cue("Seattle") ?? 1) - 0.5));
      await d.click(page.getByText("Seattle → Billings"), 800);
      await c.until((cue("forty-five") ?? 3) - 0.6);
      await d.click("#load", 600);
      await page.locator("#load").selectText();
      await page.keyboard.type("45000", { delay: 85 });
      await c.until((cue("checkpoint every") ?? 5) - 0.2);
      await d.to(page.getByRole("radio", { name: "25 mi" }), 600);
      await c.until((cue("Three") ?? 7) - 1.6);
      await d.click(page.getByRole("button", { name: "Compare routes" }), 600);
      await sleep(500); await ready(page);
      await c.until((cue("Each card") ?? 10) - 0.3);
      await d.zoom({ x: 0, y: 470, w: 900, h: 464 }, 1000);
      await d.to(routeCard(page, 0), 800, 0.3, 0.2);
      await c.until((cue("risk strip") ?? 14) - 0.2);
      await d.to(routeCard(page, 0), 1400, 0.85, 0.62);
      await c.until((cue("rest stops") ?? 17) - 0.2);
      await d.to(routeCard(page, 1), 900, 0.62, 0.6);
      await c.until((cue("recommendation") ?? 20) - 0.4);
      await d.zoom({ x: 0, y: 450, w: 820, h: 423 }, 900);
      await d.to(page.locator("aside p", { hasText: "Take Route" }), 800, 0.55, 0.5);
      await c.until((cue("mild") ?? 24) - 0.2);
      await d.zoom(null, 1100);
      await d.to(routeCard(page, 0), 900, 0.4, 0.32);
    });
    await page.context().close();
  },

  async hos(browser, dur, cue) {
    const page = await newAppPage(browser);
    await planSeattleBillings(page);
    const plan = page.lastPlan, route = plan.routes.find((r) => r.id === plan.recommended_id);
    const rest = route.stops.find((s) => s.kind === "rest");
    const restMile = Math.ceil(rest.mile / 25) * 25;
    await scrollRowIntoView(page, restMile);
    const d = new Driver(page);
    await capture(page, this.dir, dur, async (c) => {
      await c.until(0.3);
      const r = await row(page, restMile).boundingBox();
      await d.zoom({ x: 0, y: r.y - 210, w: 860, h: 443 }, 900);
      await d.to(row(page, restMile - 25), 800, 0.25, 0.5);
      await sleep(900);
      await d.to(row(page, restMile), 700, 0.25, 0.5);
      await c.until((cue("On the map") ?? 8) - 0.4);
      await d.zoom(null, 900);
      const sb = await page.locator('input[type="range"]').boundingBox();
      const restH = (new Date(rest.start) - new Date(plan.departure)) / 3600000;
      await d.drag([sliderX(sb, 0), sb.y + sb.height / 2], sliderX(sb, Math.min(47, restH + 2.5)), 3200);
      await d.move(VIEW.width * 0.62, VIEW.height * 0.4, 900);
    });
    await page.context().close();
  },

  async popup(browser, dur, cue) {
    const page = await newAppPage(browser);
    await planSeattleBillings(page);
    const plan = page.lastPlan, route = plan.routes.find((r) => r.id === plan.recommended_id);
    const cp = route.checkpoints.filter((c) => (c.level ?? 0) >= 1).sort((a, b) => b.level - a.level)[0] ?? route.checkpoints[10];
    await scrollRowIntoView(page, cp.mile === route.checkpoints.at(-1).mile ? Math.round(cp.mile) : cp.mile);
    const d = new Driver(page);
    await capture(page, this.dir, dur, async (c) => {
      await c.until(0.3);
      await d.click(row(page, Math.round(cp.mile)), 900, 0.3, 0.5);
      await sleep(1600);
      const pop = await page.locator(".maplibregl-popup-content").boundingBox();
      if (pop) {
        await d.move(pop.x + pop.width * 0.55, pop.y + pop.height * 0.85, 900);
        await d.zoom({ x: pop.x - 280, y: pop.y - 150, w: pop.width + 560, h: (pop.width + 560) * VIEW.height / VIEW.width }, 1000);
      }
    });
    await page.context().close();
  },

  async interval(browser, dur, cue) {
    const page = await newAppPage(browser);
    await planSeattleBillings(page);
    for (const mi of ["10 mi", "50 mi", "25 mi"]) { await page.getByRole("radio", { name: mi }).click(); await sleep(500); await ready(page); }
    await heatReady(page);
    await tilesIdle(page);
    const d = new Driver(page);
    await capture(page, this.dir, dur, async (c) => {
      await c.until(0.4);
      await d.to(routeCard(page, 1), 900, 0.35, 0.3); await sleep(1400);
      await d.to(routeCard(page, 2), 700, 0.35, 0.3); await sleep(1200);
      await c.until((cue("Route sets") ?? 6) - 0.3);
      for (const mi of ["10 mi", "50 mi", "25 mi"]) {
        await d.click(page.getByRole("radio", { name: mi }), 650);
        await sleep(400); await ready(page);
        await sleep(1100);
      }
      await d.to("main", 900, 0.5, 0.45);
    });
    await page.context().close();
  },

  async heatmap(browser, dur, cue) {
    const page = await newAppPage(browser, { fps: true });
    await planSeattleBillings(page);
    const d = new Driver(page);
    const play = page.locator('button[aria-label="Play forecast"], button[aria-label="Pause"]');
    await capture(page, this.dir, dur, async (c) => {
      await c.until(0.5);
      await d.click(play, 900);
      await c.until((cue("Moving the slider") ?? 9) - 0.2);
      const sb = await page.locator('input[type="range"]').boundingBox();
      const y = sb.y + sb.height / 2;
      const cur = await page.locator('input[type="range"]').evaluate((el) => Number(el.value));
      await d.move(sliderX(sb, cur), y, 600);
      await page.mouse.down();
      for (const h of [6, 30, 14, 40, 22]) await d.move(sliderX(sb, h), y, 1100);
      await page.mouse.up();
      await c.until((cue("soft disc") ?? 18) - 0.3);
      await d.move(VIEW.width * 0.66, VIEW.height * 0.42, 700);
      for (let i = 0; i < 18; i++) { await page.mouse.wheel(0, -42); await sleep(45); }
      await c.until((cue("counter") ?? 21) - 0.3);
      await d.click(play, 800);
      for (const [word, label] of [["Wind", "Wind"], ["rain", "Rain"], ["snow", "Snow"]]) {
        const t = cue(word);
        if (t != null) await c.until(t - 0.35);
        await d.click(page.getByRole("radio", { name: label, exact: true }), 450);
      }
      await sleep(1500);
      await d.click(page.getByRole("radio", { name: "Risk", exact: true }), 500);
    });
    await page.context().close();
  },
};

// ---------------------------------------------------------------- card shots
async function cardShot(browser, name, dir, dur, sceneWords, shotStart) {
  const card = CARDS[name];
  const rel = (t) => (t == null ? null : Math.max(0.4, t - shotStart));
  let cueTimes = [];
  if (card.kind === "arch") {
    let from = shotStart;
    cueTimes = card.cues.map((c) => { const t = findCue(sceneWords, c.cue, from); if (t != null) from = t; return rel(t); });
  } else if (card.kind === "code") {
    cueTimes = card.panes.flatMap((p) => p.hl).map((h) => (h.cue ? rel(findCue(sceneWords, h.cue, shotStart)) : null));
  } else if (card.kind === "phone") {
    cueTimes = card.cues.map((c) => rel(findCue(sceneWords, c.cue, shotStart)));
  }
  const ctx = await browser.newContext({ viewport: VIEW });
  const page = await ctx.newPage();
  const url = `file://${HERE}/cards/card.html?id=${name}&app=${encodeURIComponent(APP)}`;
  // Load paused (fonts, highlight.js and any iframe ready), then start the card's clock on the first frame.
  await page.goto(`${url}#wait=1&cues=${encodeURIComponent(JSON.stringify(cueTimes))}&dur=${dur}`);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  let frame = null;
  if (card.kind === "phone") {
    frame = await (await page.waitForSelector("#phone")).contentFrame();
    await frame.waitForFunction(() => document.body.innerText.includes("Take Route") && !document.querySelector(".animate-spin"), null, { timeout: 120000 });
    await sleep(2500);
  }
  await capture(page, dir, dur, async (c) => {
    await page.evaluate(() => window.go());
    if (card.kind === "phone") {
      const scrollTo = (y) => frame.evaluate((y) => window.scrollTo({ top: y, behavior: "smooth" }), y);
      const t = (i, d) => cueTimes[i] ?? d;
      await c.until(t(2, 6)); await scrollTo(330);
      await c.until(t(3, 8)); await scrollTo(440);
      await c.until(t(4, 10)); await scrollTo(620);
    }
  });
  await ctx.close();
}

// ---------------------------------------------------------------- main
const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const plan = [];
for (const sc of script.scenes) {
  const tl = timeline[sc.id];
  const sceneDur = PRE + tl.duration + TAIL;
  const words = tl.words.map(([s, e, w]) => [s + PRE, e + PRE, w]);
  let t = 0;
  sc.shots.forEach(([spec, weight], k) => {
    const dur = sceneDur * weight;
    const [kind, name] = spec.split(":");
    const dir = path.join(WORK, "shots", `${sc.id}__${k}_${name}`);
    plan.push({ scene: sc.id, kind, name, dir, dur, start: t, words });
    t += dur;
  });
}
fs.writeFileSync(path.join(WORK, "shots.json"), JSON.stringify(plan.map(({ words, ...p }) => p), null, 1));

for (const s of plan) {
  if (filters.length && !filters.some((f) => path.basename(s.dir).includes(f))) continue;
  console.log(`${s.scene} · ${s.kind}:${s.name}`);
  const cue = (phrase) => { const at = findCue(s.words, phrase, s.start); return at == null ? null : at - s.start; };
  if (s.kind === "card") await cardShot(browser, s.name, s.dir, s.dur, s.words, s.start);
  else await SHOTS[s.name].call({ dir: s.dir }, browser, s.dur, cue);
}
await browser.close();
