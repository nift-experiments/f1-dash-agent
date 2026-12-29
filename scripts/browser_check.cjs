const { chromium } = require("playwright-core");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.resolve(__dirname, "..");
const CHROMIUM = process.env.CHROMIUM_PATH || (fs.existsSync("/usr/bin/chromium-browser") ? "/usr/bin/chromium-browser" : "/root/.local/share/choreographer/deps/chrome-linux64/chrome");
const STATIC_PORT = Number(process.env.CHECK_STATIC_PORT || 18092);
const isAgent = fs.existsSync(path.join(ROOT, "server.mjs"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function startFixture() {
  if (isAgent) {
    return [spawn("node", ["server.mjs"], { cwd: ROOT, env: { ...process.env, FIXTURE_INTERVAL_MS: "250" }, stdio: "ignore" })];
  }
  const mk = (port) => spawn("node", ["scripts/fixture-server.mjs"], { cwd: ROOT, env: { ...process.env, FIXTURE_PORT: String(port), FIXTURE_INTERVAL_MS: "250" }, stdio: "ignore" });
  return [mk(4000), mk(4001)];
}
function startStatic() {
  const http = require("node:http");
  const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".mp3": "audio/mpeg", ".svg": "image/svg+xml", ".mjs": "text/javascript" };
  const srv = http.createServer((req, res) => {
    let u = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let f = path.join(ROOT, "public", u);
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { res.statusCode = 404; return res.end("not found"); }
    res.setHeader("Content-Type", mime[path.extname(f)] || "application/octet-stream");
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((resolve) => srv.listen(0, "127.0.0.1", () => resolve({ srv, port: srv.address().port, kill() { srv.close(); } })));
}
async function waitHttp(url, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.status < 500) return true; } catch {}
    await sleep(100);
  }
  return false;
}
(async () => {
  const report = { ok: false, variant: isAgent ? "agent" : "faithful", checks: {}, errors: [] };
  let staticServer = await startStatic();
  const BASE = `http://127.0.0.1:${staticServer.port}`;
  let fixtures = startFixture();
  const browser = await chromium.launch({ executablePath: CHROMIUM, headless: true, args: ["--no-sandbox"] });
  try {
    await waitHttp(`${BASE}/`);
    await waitHttp(`http://127.0.0.1:4000/api/health`);
    await waitHttp(`http://127.0.0.1:4001/api/health`);
    const mapJson = JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures/circuit-map.json"), "utf8"));
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_CONNECTION_REFUSED|WebSocket/.test(m.text())) errors.push("CONSOLE: " + m.text()); });
    await page.route("**/api.multiviewer.app/**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mapJson) }));
    // static routes
    await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
    let text = await page.locator("body").innerText();
    report.checks.home_content = text.includes("Real-time Formula 1") && text.includes("What's f1-dash");
    await page.goto(`${BASE}/help/`, { waitUntil: "networkidle" });
    text = await page.locator("body").innerText();
    report.checks.help_content = text.includes("Help Page") && text.includes("Delay Control");
    await page.goto(`${BASE}/schedule/`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("Fictional Grand Prix") || document.body.innerText.includes("Harbour Grand Prix"), null, { timeout: 8000 }).catch(() => {});
    text = await page.locator("body").innerText();
    report.checks.schedule_content = text.includes("Fictionalia") && text.includes("Qualifying") && text.includes("Up Next");
    // dashboard
    await page.goto(`${BASE}/dashboard/`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => /CONNECTED|Connected/i.test(document.body.innerText) || document.body.innerText.includes("Fictional Grand Prix"), null, { timeout: 15000 });
    await page.waitForTimeout(900);
    text = await page.locator("body").innerText();
    report.checks.connected = /CONNECTED|Connected/i.test(text) || text.includes("Fictional Grand Prix");
    report.checks.session = text.includes("Fictional Grand Prix") && text.includes("Race");
    report.checks.drivers_20 = new Set(text.match(/\bD\d\d\b/g) || []).size === 20;
    report.checks.race_control = text.includes("SESSION STARTED") && text.includes("DRS ENABLED");
    report.checks.weather = /24\.|TRC|AIR/i.test(text);
    report.checks.radio = (await page.locator("audio").count()) >= 2 || (await page.locator("[data-radio]").count()) >= 2;
    await page.waitForFunction(() => (document.body.innerText.includes("13 / 58") || document.body.innerText.includes("14 / 58")) && document.body.innerText.includes("YELLOW IN SECTOR 2"), null, { timeout: 9000 }).catch(() => {});
    text = await page.locator("body").innerText();
    report.checks.live_update_lap = /1[34]\s*\/\s*58/.test(text);
    report.checks.live_update_race_control = text.includes("YELLOW IN SECTOR 2");
    await page.waitForFunction(() => document.querySelector("svg path"), null, { timeout: 8000 }).catch(() => {});
    report.checks.map_svg = (await page.locator("svg path").count()) > 0;
    // delay control
    const delayVal = isAgent ? "2" : "4";
    const delayInput = isAgent ? page.locator('input[name="delayMs"]') : page.locator('input[type="number"]').first();
    await delayInput.fill(delayVal);
    await delayInput.press("Enter");
    if (!isAgent) await delayInput.blur();
    await page.waitForTimeout(450);
    let delayText = await page.locator("body").innerText();
    report.checks.delay_syncing = /Sync/i.test(delayText);
    await page.waitForTimeout(isAgent ? 2800 : 4800);
    report.checks.delay_resumed = (await page.locator("body").innerText()).includes("Fictional Grand Prix");
    // settings
    await page.goto(`${BASE}/dashboard/settings/`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(700);
    const settingsText = await page.locator("body").innerText();
    report.checks.settings_page = settingsText.includes("Settings");
    if (isAgent) {
      await page.locator("#reset-delay").click();
      await page.locator('[data-setting="oledMode"]').check();
      report.checks.settings_toggle = await page.evaluate(() => document.documentElement.classList.contains("oled"));
      await page.locator('[data-setting="oledMode"]').uncheck();
    } else {
      await page.getByRole("button", { name: /Reset delay/i }).click().catch(() => {});
      const sw = page.getByRole("switch").first();
      const before = await sw.getAttribute("aria-checked");
      await sw.click();
      const after = await sw.getAttribute("aria-checked");
      report.checks.settings_toggle = before !== after;
    }
    // standings / track-map / weather
    await page.goto(`${BASE}/dashboard/standings/`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1600);
    text = await page.locator("body").innerText();
    report.checks.standings = text.includes("Championship Standings") && (text.includes("Fictional") || text.includes("D01"));
    await page.goto(`${BASE}/dashboard/track-map/`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1800);
    text = await page.locator("body").innerText();
    report.checks.track_map_page = text.includes("Track Map") && (await page.locator("svg path").count()) > 0;
    await page.goto(`${BASE}/dashboard/weather/`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(700);
    text = await page.locator("body").innerText();
    report.checks.weather_page = /Weather|TRC|Track temperature/i.test(text);
    // reconnect test
    await page.goto(`${BASE}/dashboard/`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => /CONNECTED|Connected/i.test(document.body.innerText) || document.body.innerText.includes("Fictional Grand Prix"), null, { timeout: 10000 });
    for (const f of fixtures) f.kill("SIGKILL");
    fixtures = [];
    await page.waitForTimeout(2200);
    if (isAgent) {
      report.checks.no_connection_after_drop = /NO CONNECTION/i.test(await page.locator("body").innerText());
    } else {
      report.checks.no_connection_after_drop = (await page.locator(".bg-red-500").count()) > 0 || /NO CONNECTION/i.test(await page.locator("body").innerText());
    }
    fixtures = startFixture();
    await waitHttp(`http://127.0.0.1:4000/api/health`);
    await waitHttp(`http://127.0.0.1:4001/api/health`);
    await page.waitForFunction(() => /CONNECTED|Connected/i.test(document.body.innerText) || document.body.innerText.includes("Fictional Grand Prix"), null, { timeout: 9000 }).catch(() => {});
    if (isAgent) {
      report.checks.reconnected = /CONNECTED|Connected/i.test(await page.locator("body").innerText()) || (await page.locator("body").innerText()).includes("Fictional Grand Prix");
    } else {
      report.checks.reconnected = (await page.locator(".bg-emerald-500").count()) > 0 && (await page.locator("body").innerText()).includes("Fictional Grand Prix");
    }
    // mobile overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    report.mobile_overflow_px = overflow;
    report.checks.mobile_no_page_overflow = overflow <= 2;
    report.checks.no_console_pageerrors = errors.length === 0;
    if (errors.length) report.errors = errors.slice(0, 8);
    await page.screenshot({ path: path.join(ROOT, "verification", "f1dash-mobile.png") });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(ROOT, "verification", "f1dash-desktop.png") });
  } catch (e) {
    report.errors.push(String(e && e.stack || e));
  } finally {
    for (const f of fixtures) f.kill("SIGKILL");
    staticServer.kill();
    await browser.close();
  }
  report.ok = Object.values(report.checks).every(Boolean) && report.errors.length === 0;
  fs.mkdirSync(path.join(ROOT, "verification"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "verification/browser-report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
})();
