const CFG = window.F1DASH_CONFIG || {};
const LIVE_URL = (CFG.LIVE_URL || location.origin).replace(/\/$/, "");
const API_URL = (CFG.API_URL || LIVE_URL).replace(/\/$/, "");
const MAP_BASE = (CFG.MAP_API_BASE || `${LIVE_URL}/api/map`).replace(/\/$/, "");
const ROUTE = document.documentElement.dataset.route || location.pathname;

const $ = (s, root = document) => root.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const toArray = (v) => (Array.isArray(v) ? v : Object.values(v || {}));
const pad = (n, l) => String(n).padStart(l, "0");

const DEFAULT_SETTINGS = {
  delay: 0, speedUnit: "metric", showCornerNumbers: false, carMetrics: false, tableHeaders: false,
  showBestSectors: true, showMiniSectors: true, oledMode: false, useSafetyCarColors: true,
  favoriteDrivers: [], raceControlChime: false, raceControlChimeVolume: 50,
};
let settings = loadSettings();
function loadSettings() {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem("f1dash-agent-settings") || "{}") }; }
  catch { return { ...DEFAULT_SETTINGS }; }
}
function saveSettings() {
  localStorage.setItem("f1dash-agent-settings", JSON.stringify(settings));
  document.documentElement.classList.toggle("oled", settings.oledMode);
  if (ROUTE.startsWith("dashboard")) renderDashboardChrome();
}
document.documentElement.classList.toggle("oled", settings.oledMode);

function mergeDeep(a, b) {
  if (Array.isArray(b) || typeof b !== "object" || b === null) return b;
  const out = typeof a === "object" && a !== null && !Array.isArray(a) ? { ...a } : {};
  for (const [k, v] of Object.entries(b)) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) ? mergeDeep(out[k], v) : v;
  }
  return out;
}

const buffers = new Map();
function pushValue(key, value, t = Date.now()) {
  const prev = buffers.get(key)?.at(-1)?.val;
  const merged = key === "Cars" || key === "Positions" ? value : mergeDeep(prev, value);
  buffers.set(key, [{ t, val: merged }]);
}
let connected = false;
let initialised = false;
let delayTarget = 0;
let maxDelaySeen = 0;
let lastChimeCount = 0;
let audioCtx = null;

async function inflateRawBase64(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return JSON.parse(await new Response(stream).text());
}

async function handleInitial(data) {
  const { CarDataZ, PositionZ, ...rest } = data;
  const t = Date.now();
  for (const [k, v] of Object.entries(rest)) pushValue(k, v, t);
  if (CarDataZ) {
    const cd = await inflateRawBase64(CarDataZ);
    pushValue("Cars", cd.Entries[0].Cars, t);
  }
  if (PositionZ) {
    const pz = await inflateRawBase64(PositionZ);
    pushValue("Positions", pz.Position[pz.Position.length - 1].Entries, t);
  }
  initialised = true;
  maybeChime();
  renderAll();
}
async function handleUpdate(update) {
  const { CarDataZ, PositionZ, ...rest } = update;
  const t = Date.now();
  for (const [k, v] of Object.entries(rest)) pushValue(k, v, t);
  if (CarDataZ) {
    const cd = await inflateRawBase64(CarDataZ);
    pushValue("Cars", cd.Entries[cd.Entries.length - 1].Cars, t);
  }
  if (PositionZ) {
    const pz = await inflateRawBase64(PositionZ);
    pushValue("Positions", pz.Position[pz.Position.length - 1].Entries, t);
  }
  maybeChime();
  renderAll();
}
function effectiveState() {
  const cutoff = Date.now() - settings.delay * 1000;
  const out = {};
  for (const [k, list] of buffers) {
    let chosen;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].t <= cutoff) { chosen = list[i].val; break; }
    }
    if (chosen !== undefined) out[k === "Cars" ? "carsData" : k === "Positions" ? "positions" : k] = chosen;
  }
  return out;
}
function maybeChime() {
  if (!settings.raceControlChime) return;
  const msgs = toArray(effectiveState().RaceControlMessages?.Messages || []);
  if (msgs.length > lastChimeCount && lastChimeCount > 0) {
    try {
      audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
      const a = new Audio("/sounds/chime.mp3");
      a.volume = settings.raceControlChimeVolume / 100;
      a.play().catch(() => {});
    } catch {}
  }
  lastChimeCount = msgs.length;
}

function connectSSE() {
  if (!ROUTE.startsWith("dashboard")) return;
  const sse = new EventSource(`${LIVE_URL}/api/realtime`);
  let hadOpen = false;
  sse.onopen = () => { connected = true; if (hadOpen) location.reload(); hadOpen = true; renderAll(); };
  sse.onerror = () => { connected = false; renderAll(); };
  sse.addEventListener("initial", (e) => handleInitial(JSON.parse(e.data)));
  sse.addEventListener("update", (e) => handleUpdate(JSON.parse(e.data)));
  setInterval(() => {
    if (!ROUTE.startsWith("dashboard")) return;
    if (Date.now() < delayTarget) { renderDashboardChrome(); renderMain(); }
    else renderAll();
  }, 200);
}

function flagClass(status) {
  if (!settings.useSafetyCarColors) return "";
  return ["", "green", "amber", "red", "amber", "red", "amber", "amber"][Number(status)] || "";
}
function trackStatusText(status) {
  const map = { "1": "All Clear", "2": "Yellow Flag", "4": "Safety Car", "5": "Red Flag", "6": "Virtual Safety Car", "7": "Virtual Safety Car Ending" };
  return map[String(status)] || "Unknown";
}
function formatClock(clock) {
  if (!clock?.Remaining) return "";
  if (!clock.Extrapolating) return clock.Remaining;
  const parse = (s) => { const p = String(s).split(":").map(Number); return ((p[0] || 0) * 3600 + (p[1] || 0) * 60 + (p[2] || 0)) * 1000; };
  let remain = parse(clock.Remaining);
  if (clock.Utc) remain -= Math.max(0, Date.now() - Date.parse(clock.Utc));
  remain = Math.max(0, remain + settings.delay * 1000);
  const s = Math.floor(remain / 1000);
  return `${pad(Math.floor(s / 3600), 2)}:${pad(Math.floor((s % 3600) / 60), 2)}:${pad(s % 60, 2)}`;
}
function speed(v) {
  if (v === undefined || v === null || v === "") return "—";
  const n = Number(v);
  return settings.speedUnit === "imperial" ? `${Math.round(n * 0.621371)} mph` : `${Math.round(n)} km/h`;
}
function compoundColor(c) { return { soft: "#ef4444", medium: "#fbbf24", hard: "#e4e4e7", intermediate: "#10b981", wet: "#3b82f6" }[String(c || "").toLowerCase()] || "#a1a1aa"; }
function segmentColor(s) { return { 2048: "#fbbf24", 2052: "#fbbf24", 2049: "#10b981", 2051: "#7c3aed", 2064: "#3b82f6", 0: "#3f3f46" }[Number(s)] || "#3f3f46"; }
function utcTime(utc) { return utc ? new Date(utc).toISOString().slice(11, 19) : ""; }

// ---------- Schedule ----------
async function renderSchedule() {
  const nextEl = $("#next-round");
  const listEl = $("#schedule-list");
  if (!nextEl || !listEl) return;
  try {
    const [nextRes, listRes] = await Promise.all([fetch(`${API_URL}/api/schedule/next`), fetch(`${API_URL}/api/schedule`)]);
    if (!nextRes.ok || !listRes.ok) throw new Error(`API ${nextRes.status}/${listRes.status}`);
    const next = await nextRes.json();
    const rounds = await listRes.json();
    const upcoming = toArray(next.sessions || []).filter((s) => new Date(s.start) > new Date());
    const nextRace = toArray(next.sessions || []).find((s) => String(s.kind).toLowerCase() === "race");
    const nextSession = upcoming.find((s) => String(s.kind).toLowerCase() !== "race") || nextRace;
    const countdown = (target) => {
      const diff = Math.max(0, new Date(target).getTime() - Date.now());
      const d = Math.floor(diff / 86400000), h = Math.floor((diff % 86400000) / 3600000), m = Math.floor((diff % 3600000) / 60000), s = Math.floor((diff % 60000) / 1000);
      return `${d} days ${h} hours ${m} minutes ${s} seconds`;
    };
    nextEl.innerHTML = `<div class="card"><div class="card-head">${esc(next.name)} · ${esc(next.countryName)}</div><div style="padding:12px">
      ${nextSession ? `<p class="muted">Next session in</p><p class="countdown">${countdown(nextSession.start)}</p><p>${esc(nextSession.kind)} · ${new Date(nextSession.start).toLocaleString()}</p>` : `<p class="muted">No upcoming sessions found</p>`}
      ${renderRound(next, next.name)}</div></div>`;
    listEl.innerHTML = toArray(rounds).map((r) => `<div class="card">${renderRound(r, next.name)}</div>`).join("");
  } catch (e) {
    nextEl.innerHTML = `<div class="empty">No upcoming weekend found<br><span class="small">${esc(e.message)}</span></div>`;
    listEl.innerHTML = `<div class="empty">Schedule not found — check the API service at ${esc(API_URL)}.</div>`;
  }
}
function renderRound(round, nextName) {
  const days = {};
  for (const s of toArray(round.sessions || [])) {
    const key = new Date(s.start).toDateString();
    (days[key] ||= []).push(s);
  }
  return `<section class="round ${round.over ? "over" : ""}" style="padding:12px 14px">
    <div class="round-head"><h2>${esc(round.countryName)}${round.name === nextName ? ' <span class="pill">Up next</span>' : ""}${round.over ? ' <span class="pill">Over</span>' : ""}</h2><span class="muted">${new Date(round.start).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span></div>
    <div class="round-days">${Object.entries(days).map(([day, sessions]) => `<div class="round-day"><strong>${new Date(day).toLocaleDateString(undefined, { weekday: "long" })}</strong>${sessions.map((s) => `<div class="session ${new Date(s.end) < new Date() && !round.over ? "done" : ""}"><span>${esc(s.kind)}</span><br><span class="muted">${new Date(s.start).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })} – ${new Date(s.end).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span></div>`).join("")}</div>`).join("")}</div>
  </section>`;
}

// ---------- Dashboard ----------
const NAV_ITEMS = [
  ["/dashboard/", "Dashboard"], ["/dashboard/track-map/", "Track Map"], ["/dashboard/standings/", "Standings"], ["/dashboard/weather/", "Weather"],
];
function renderSidebar() {
  const el = $("#sidebar");
  if (!el) return;
  const path = location.pathname.replace(/\/?$/, "/");
  el.innerHTML = `<div class="status-row"><span class="dot ${connected ? "on" : ""}"></span><span class="small">${connected ? "Connected" : "Reconnecting…"}</span></div>
    <div><div class="group-title">Live Timing</div>${NAV_ITEMS.map(([href, label]) => `<a href="${href}" class="${path === href ? "active" : ""}">${label}</a>`).join("")}</div>
    <div><div class="group-title">General</div><a href="/dashboard/settings/" class="${path === "/dashboard/settings/" ? "active" : ""}">Settings</a><a href="/schedule/">Schedule</a><a href="/help/">Help</a><a href="/">Home</a></div>
    <div><div class="group-title">Links</div><a href="https://github.com/slowlydev/f1-dash" target="_blank" rel="noreferrer">Github</a><a href="https://discord.gg/unJwu66NuB" target="_blank" rel="noreferrer">Discord</a><a href="https://buymeacoffee.com/slowlydev" target="_blank" rel="noreferrer">Buy me a coffee</a></div>`;
}
function renderDelayForm() {
  const form = $("#delay-form");
  if (!form) return;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = Number(new FormData(form).get("delayMs"));
    settings.delay = Number.isFinite(v) && v >= 0 ? v : 0;
    delayTarget = Date.now() + settings.delay * 1000;
    saveSettings();
    renderAll();
  });
}
function renderDashboardChrome(state = effectiveState()) {
  renderSidebar();
  const top = $("#dash-top");
  if (!top) return;
  if (!top.dataset.built) {
    top.innerHTML = `<div style="display:flex;align-items:center;gap:12px"><div id="session-info"></div></div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <div id="weather-mini"></div>
        <form id="delay-form" style="display:flex;align-items:center;gap:6px"><label for="delay-ms">Delay</label><input id="delay-ms" name="delayMs" type="number" min="0" value="${settings.delay}" style="width:76px"><span>s</span></form>
        <div id="track-info"></div>
      </div>`;
    top.dataset.built = "1";
    renderDelayForm();
  }
  if (Date.now() < delayTarget) { $("#session-info").innerHTML = `<div class="muted">Syncing…</div>`; return; }
  const info = state.SessionInfo;
  const clock = state.ExtrapolatedClock;
  const timing = state.TimingData;
  const remaining = formatClock(clock);
  const sessionPart = timing?.SessionPart;
  const prefix = info?.Name === "Qualifying" ? "Q" : info?.Name === "Sprint Qualifying" ? "SQ" : "";
  $("#session-info").innerHTML = info ? `<h1 class="session-title" style="margin:0">${esc(info.Meeting.Name)}: ${esc(info.Name)}${sessionPart ? ` ${prefix}${sessionPart}` : ""}</h1><div class="clock">${esc(remaining || "—")}</div>` : `<div class="clock muted">—</div>`;
  const w = state.WeatherData;
  $("#weather-mini").innerHTML = w ? `<div class="small">TRC <b style="display:inline">${esc(Math.round(parseFloat(w.TrackTemp)))}°</b> · AIR <b style="display:inline">${esc(Math.round(parseFloat(w.AirTemp)))}°</b> · HUM ${esc(w.Humidity)}% · ${w.Rainfall === "1" ? "RAIN" : "DRY"} · WIND ${esc(w.WindSpeed)} m/s</div>` : `<div class="small muted">Weather loading…</div>`;
  const lap = state.LapCount;
  const status = state.TrackStatus;
  $("#track-info").innerHTML = `<div style="display:flex;align-items:center;gap:8px">${lap ? `<span class="clock" style="font-size:22px">${esc(lap.CurrentLap)} / ${esc(lap.TotalLaps)}</span>` : ""}${status ? `<span class="pill ${flagClass(status.Status)}">${esc(status.Message || trackStatusText(status.Status))}</span>` : ""}</div>`;
  const main = $("#live-main");
  if (main && Date.now() >= delayTarget) renderDashboardBody(state);
}

function statusScreen(title, detail, reload = false) {
  return `<div class="center-screen"><h2>${esc(title)}</h2>${detail ? `<p class="muted">${esc(detail)}</p>` : ""}${reload ? `<button onclick="location.reload()">RELOAD</button>` : ""}</div>`;
}
function renderDashboardBody(state) {
  const main = $("#live-main");
  if (!main) return;
  if (Date.now() < delayTarget) {
    main.innerHTML = statusScreen("Syncing...", `Please wait ${Math.max(0, Math.ceil((delayTarget - Date.now()) / 1000))} seconds.`);
    return;
  }
  if (!connected) { main.innerHTML = statusScreen("NO CONNECTION", "", true); return; }
  if (!initialised || !state.Heartbeat) { main.innerHTML = statusScreen("NO SESSION", "Come back later when there is a live session"); return; }
  const timing = state.TimingData;
  const drivers = state.DriverList;
  if (!timing?.Lines || !drivers) {
    main.innerHTML = `<div class="card"><div class="card-head">LIVE TIMING DATA</div><div class="empty">Waiting for timing data…</div></div><div class="dash-grid"><div class="card"><div class="card-head">TRACK</div><div class="empty">No data yet</div></div><div class="card"><div class="card-head">RACE CONTROL MESSAGES</div><div class="empty">No data yet</div></div></div>`;
    return;
  }
  main.innerHTML = `
    <div class="card"><div class="card-head">LIVE TIMING DATA</div><div class="timing-wrap" tabindex="0" role="region" aria-label="Live timing"><div class="timing-col">${renderTimingTables(state, 0, 10)}</div><div class="timing-col">${renderTimingTables(state, 10, 20)}</div></div></div>
    <div class="dash-grid">
      <div class="card"><div class="card-head">TRACK</div><div id="map-container"><div class="empty">Loading track map…</div></div></div>
      <div class="card"><div class="card-head">RACE CONTROL MESSAGES</div>${renderRaceControl(state)}</div>
    </div>
    <div class="dash-grid">
      <div class="card"><div class="card-head">TEAM RADIO</div>${renderRadio(state)}</div>
      <div class="card"><div class="card-head">TRACK LIMITS</div>${renderViolations(state)}</div>
    </div>`;
  renderMap(state, $("#map-container"));
  bindRadio();
}
function renderTimingTables(state, from, to) {
  const drivers = state.DriverList || {};
  const lines = Object.entries(state.TimingData?.Lines || {}).sort((a, b) => Number(a[1].Position) - Number(b[1].Position)).slice(from, to);
  const head = settings.tableHeaders ? `<div class="drow head"><span>Position</span><span>DRS</span><span>Tire</span><span>Info</span><span>Gap</span><span>LapTime</span><span>Sectors</span>${settings.carMetrics ? "<span>Car Metrics</span>" : ""}</div>` : "";
  return head + lines.map(([nr, line], i) => driverRow(nr, line, drivers, state, from + i + 1)).join("");
}
function driverRow(nr, line, drivers, state, position) {
  const driver = drivers[nr] || {};
  const car = state.carsData?.[nr]?.Channels;
  const app = state.TimingAppData?.Lines?.[nr];
  const stats = state.TimingStats?.Lines?.[nr];
  const stint = app?.Stints?.at(-1);
  const hasFastest = stats?.PersonalBestLapTime?.Position === 1;
  const favorite = settings.favoriteDrivers.includes(nr);
  const sessionPart = state.TimingData?.SessionPart;
  const danger = (sessionPart === 1 && position > 15) || (sessionPart === 2 && position > 10);
  const cls = [line.Retired || line.KnockedOut || line.Stopped ? "retired" : "", favorite ? "fav" : "", hasFastest ? "fastest" : "", danger ? "danger" : ""].join(" ");
  const team = driver.TeamColour ? `#${driver.TeamColour}` : "#3f3f46";
  const drsOn = car && Number(car[45]) > 9;
  const drsPossible = car && Number(car[45]) === 8;
  const status = line.KnockedOut ? "OUT" : line.Cutoff ? "CUTOFF" : line.Retired ? "RETIRED" : line.Stopped ? "STOPPED" : line.InPit ? "PIT" : line.PitOut ? "PIT OUT" : "-";
  const gridPos = app ? parseInt(app.GridPos) : 0;
  const change = gridPos ? gridPos - Number(line.Position) : 0;
  const gap = line.IntervalToPositionAhead?.Value || line.Stats?.[sessionPart ? sessionPart - 1 : 0]?.TimeDifftoPositionAhead || line.TimeDiffToPositionAhead || "";
  const leader = line.GapToLeader || line.Stats?.[sessionPart ? sessionPart - 1 : 0]?.TimeDiffToFastest || line.TimeDiffToFastest || "";
  const sectors = toArray(line.Sectors || []).map((sector, si) => `<span class="sector"><span class="segs">${toArray(sector.Segments || []).filter(() => settings.showMiniSectors).map((seg) => `<span class="seg" style="background:${segmentColor(seg.Status)}"></span>`).join("")}</span><span class="small ${sector.OverallFastest ? "purple" : sector.PersonalFastest ? "green" : sector.Value ? "amber" : "grey"}">${esc(sector.Value || sector.PreviousValue || "-- ---")}</span>${settings.showBestSectors ? `<span class="small grey" style="font-size:10px">${esc(stats?.BestSectors?.[si]?.Value || "-- ---")}</span>` : ""}</span>`).join("");
  const tireColor = compoundColor(stint?.Compound);
  const carMetrics = settings.carMetrics && car ? `<span class="stack"><span class="small">G ${esc(car[3])} · ${esc(car[0])} RPM</span><span class="bar"><span style="width:${Math.min(100, Number(car[0]) / 15000 * 100)}%;background:#22d3ee"></span></span><span class="bar"><span style="width:${Math.min(100, Number(car[4]))}%;background:#10b981"></span></span><span class="bar"><span style="width:${Number(car[5]) > 0 ? 100 : 0}%;background:#ef4444"></span></span></span>` : "";
  return `<div class="drow ${cls}" data-driver="${esc(nr)}">
    <span class="driver-tag" style="background:${team}30;color:#fff;border-left:3px solid ${team}">P${esc(line.Position)} ${esc(driver.Tla || nr)}</span>
    <span class="drs ${drsOn ? "green" : drsPossible ? "amber" : "grey"}">${line.InPit || line.PitOut ? "PIT" : drsOn ? "DRS" : drsPossible ? "POSS" : "---"}</span>
    <span><span style="color:${tireColor};font-weight:700">${esc(stint?.Compound?.[0] || "—")}</span> <span class="small">L ${esc(stint?.TotalLaps ?? 0)}</span><br><span class="small muted">PIT ${Math.max(0, (app?.Stints?.length || 1) - 1)}</span></span>
    <span><span class="small ${change > 0 ? "green" : change < 0 ? "red" : "grey"}">${change > 0 ? `+${change}` : change < 0 ? change : "-"}</span><br><span class="small muted">${esc(status)}</span></span>
    <span><span class="lap ${line.IntervalToPositionAhead?.Catching ? "green" : ""}">${esc(gap || "-- ---")}</span><br><span class="small muted">${esc(leader || "-- ---")}</span></span>
    <span><span class="lap ${line.LastLapTime?.OverallFastest ? "purple" : line.LastLapTime?.PersonalFastest ? "green" : ""}">${esc(line.LastLapTime?.Value || "-- -- ---")}</span><br><span class="small ${hasFastest ? "purple" : "grey"}">${esc(line.BestLapTime?.Value || "-- -- ---")}</span></span>
    <span style="display:flex">${sectors}</span>
    ${carMetrics}
  </div>`;
}
function renderRaceControl(state) {
  const msgs = toArray(state.RaceControlMessages?.Messages || []);
  if (!msgs.length) return `<div class="empty">No race control messages</div>`;
  return `<ul class="list" tabindex="0">${[...msgs].sort((a, b) => Date.parse(b.Utc) - Date.parse(a.Utc)).filter((m) => !m.Flag || String(m.Flag).toLowerCase() !== "blue").map((m) => {
    const color = String(m.Flag || "").toLowerCase();
    const bg = color.includes("yellow") ? "#fbbf24" : color === "green" ? "#10b981" : color === "red" ? "#ef4444" : color === "blue" ? "#3b82f6" : "transparent";
    const fg = ["yellow", "green"].some((c) => color.includes(c)) ? "#000" : "#fff";
    return `<li><span class="muted mono" style="white-space:nowrap">${esc(utcTime(m.Utc))}${m.Lap ? ` / L${esc(m.Lap)}` : ""}</span>${m.Flag ? `<span class="flagbadge" style="background:${bg};color:${fg}">${esc(m.Flag)}</span>` : ""}<span>${esc(String(m.Message || "").trim())}</span></li>`;
  }).join("")}</ul>`;
}
function renderRadio(state) {
  const caps = toArray(state.TeamRadio?.Captures || []).sort((a, b) => Date.parse(b.Utc) - Date.parse(a.Utc)).slice(0, 20);
  if (!caps.length) return `<div class="empty">No team radio captures</div>`;
  const path = state.SessionInfo?.Path || "";
  return `<ul class="list" tabindex="0">${caps.map((r, i) => {
    const d = state.DriverList?.[r.RacingNumber] || {};
    const src = `https://livetiming.formula1.com/static/${path}${r.Path || ""}`;
    return `<li><span class="muted mono">${esc(utcTime(r.Utc))}</span><span style="color:#e4e4e7;min-width:52px;text-align:right">${esc(r.RacingNumber)} ${esc(d.Tla || "")}</span><button class="radio-btn" data-radio="${i}" data-src="${esc(src)}">00:00 / 00:00</button></li>`;
  }).join("")}</ul>`;
}
function bindRadio() {
  for (const btn of document.querySelectorAll("[data-radio]")) {
    btn.onclick = () => {
      let audio = btn._audio;
      if (!audio) {
        audio = new Audio(btn.dataset.src);
        btn._audio = audio;
        audio.addEventListener("timeupdate", () => {
          const fmt = (s) => Number.isFinite(s) ? `${pad(Math.floor(s / 60), 2)}:${pad(Math.floor(s % 60), 2)}` : "00:00";
          btn.textContent = `${fmt(audio.currentTime)} / ${fmt(audio.duration)}`;
        });
        audio.addEventListener("ended", () => { btn.textContent = "00:00 / 00:00"; btn._playing = false; });
      }
      if (btn._playing) { audio.pause(); btn._playing = false; } else { audio.play().catch(() => {}); btn._playing = true; }
    };
  }
}
function renderViolations(state) {
  const msgs = toArray(state.RaceControlMessages?.Messages || []).filter((m) => m.Category === "Other" && String(m.Message || "").includes("TRACK LIMITS"));
  const counts = {};
  for (const m of msgs) {
    const nr = (String(m.Message).match(/CAR (\d+)/) || [])[1];
    if (nr) counts[nr] = (counts[nr] || 0) + 1;
  }
  const drivers = state.DriverList || {};
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return `<div class="empty">No violations yet</div>`;
  return `<ul class="list">${rows.map(([nr, n]) => `<li><span class="driver-tag" style="background:#${esc(drivers[nr]?.TeamColour || "3f3f46")}30;color:#fff;border-left:3px solid #${esc(drivers[nr]?.TeamColour || "a1a1aa")}">${esc(drivers[nr]?.Tla || nr)}</span><span>${n} track limit violation${n === 1 ? "" : "s"}</span></li>`).join("")}</ul>`;
}

// ---------- Map ----------
const mapCache = new Map();
function mapUrl(key) { return `${MAP_BASE}?circuit=${encodeURIComponent(key)}&year=${new Date().getFullYear()}`; }
async function renderMap(state, container) {
  if (!container) return;
  const info = state.SessionInfo;
  const key = info?.Meeting?.Circuit?.Key;
  if (!key) { container.innerHTML = `<div class="empty">No data yet</div>`; return; }
  let geo = mapCache.get(key);
  if (!geo) {
    try {
      const res = await fetch(mapUrl(key));
      if (!res.ok) throw new Error(`map HTTP ${res.status}`);
      const raw = await res.json();
      const cx = (Math.max(...raw.x) - Math.min(...raw.x)) / 2, cy = (Math.max(...raw.y) - Math.min(...raw.y)) / 2;
      const rad = (d) => d * Math.PI / 180;
      const rot = (x, y, a) => { const c = Math.cos(rad(a)), s = Math.sin(rad(a)); const px = x - cx, py = y - cy; return [px * c - py * s + cx, -(py * c + px * s + cy)]; };
      const rot2 = (x, y, a) => { const c = Math.cos(rad(a)), s = Math.sin(rad(a)); const px = x - cx, py = y - cy; return [px * c - py * s + cx, py * c + px * s + cy]; };
      const pts = raw.x.map((x, i) => rot2(x, raw.y[i], raw.rotation + 90));
      const minX = Math.min(...pts.map((p) => p[0])) - 400, maxX = Math.max(...pts.map((p) => p[0])) + 400;
      const minY = Math.min(...pts.map((p) => p[1])) - 400, maxY = Math.max(...pts.map((p) => p[1])) + 400;
      const corners = toArray(raw.corners || []).map((c) => ({ number: c.number, letter: c.letter, pos: rot2(c.trackPosition.x, c.trackPosition.y, raw.rotation + 90) }));
      geo = { raw, pts, minX, maxX, minY, maxY, corners, cx, cy, rot2 };
      mapCache.set(key, geo);
    } catch (e) {
      container.innerHTML = `<div class="empty">Track map unavailable<br><span class="small">${esc(e.message)}</span></div>`;
      return;
    }
  }
  const { pts, minX, maxX, minY, maxY, corners, raw, rot2 } = geo;
  const stroke = (maxX - minX + maxY - minY) / 240;
  const positions = state.positions || {};
  const drivers = state.DriverList || {};
  const timing = state.TimingData?.Lines || {};
  const status = state.TrackStatus;
  const color = status && ["2", "4", "6", "7"].includes(String(status.Status)) ? "#fbbf24" : String(status?.Status) === "5" ? "#ef4444" : "#e4e4e7";
  const dots = Object.entries(positions).map(([nr, pos]) => {
    const d = drivers[nr], line = timing[nr];
    if (!d || line?.Retired || line?.KnockedOut || line?.Stopped) return "";
    const [x, y] = rot2(pos.X, pos.Y, raw.rotation + 90);
    const fill = `#${d.TeamColour || "fff"}`;
    return `<g opacity="${line?.InPit ? 0.4 : 1}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(stroke * 1.1).toFixed(1)}" fill="${fill}" stroke="#000" stroke-width="${(stroke * 0.2).toFixed(1)}"/><text x="${(x + stroke * 1.4).toFixed(1)}" y="${(y + stroke).toFixed(1)}" fill="${fill}" font-size="${(stroke * 2.5).toFixed(1)}" font-weight="700" stroke="#000" stroke-width="${(stroke * 0.25).toFixed(1)}">${esc(d.Tla || nr)}</text></g>`;
  }).join("");
  const cornerMarks = settings.showCornerNumbers ? corners.map((c) => `<text x="${c.pos[0].toFixed(1)}" y="${c.pos[1].toFixed(1)}" fill="#52525b" font-size="${(stroke * 3).toFixed(1)}" font-weight="600">${esc(c.number)}${esc(c.letter || "")}</text>`).join("") : "";
  container.innerHTML = `<div class="map-wrap"><div class="map-meta"><span class="${flagClass(status?.Status)}">${esc(status?.Message || trackStatusText(status?.Status))}</span><span>${raw.x.length} track points</span></div>
    <svg viewBox="${minX.toFixed(0)} ${minY.toFixed(0)} ${(maxX - minX).toFixed(0)} ${(maxY - minY).toFixed(0)}" role="img" aria-label="Live track map">
      <path d="M${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" L")}" fill="none" stroke="${color}" stroke-width="${stroke.toFixed(1)}" stroke-linejoin="round"/>
      <circle cx="${pts[0][0].toFixed(1)}" cy="${pts[0][1].toFixed(1)}" r="${(stroke * 1.3).toFixed(1)}" fill="#ef4444"/>
      ${cornerMarks}${dots}
    </svg></div>`;
}

// ---------- Other dashboard pages ----------
function renderAll() {
  if (ROUTE === "schedule/" || location.pathname === "/schedule/") return;
  if (!ROUTE.startsWith("dashboard")) return;
  const state = effectiveState();
  renderDashboardChrome(state);
  const path = (ROUTE.endsWith("/") ? ROUTE : ROUTE + "/").replace(/^\/?/, "/");
  if (path === "/dashboard/") renderDashboardBody(state);
  else if (path === "/dashboard/standings/") renderStandingsPage(state);
  else if (path === "/dashboard/track-map/") renderTrackMapPage(state);
  else if (path === "/dashboard/weather/") renderWeatherPage(state);
  else if (path === "/dashboard/settings/") { const m = $("#page-main"); if (m && !m.dataset.built) { m.dataset.built = "1"; renderSettingsPage(); } }
  else if (path === "/dashboard/driver/") { const m = $("#page-main"); if (m) m.innerHTML = `<div class="card"><div class="card-head">DRIVER</div><div class="empty">coming soon</div></div>`; }
}
function renderMain() {
  const state = effectiveState();
  const main = $("#page-main");
  if (!main) return;
  if (Date.now() < delayTarget) { main.innerHTML = statusScreen("Syncing...", "Delay buffer active"); return; }
  if (!connected) { main.innerHTML = statusScreen("NO CONNECTION", "", true); return; }
  renderAll();
}
function renderStandingsPage(state) {
  const main = $("#page-main");
  if (!main) return;
  const pred = state.ChampionshipPrediction;
  const drivers = state.DriverList || {};
  if (!connected) { main.innerHTML = statusScreen("NO CONNECTION", "", true); return; }
  if (state.SessionInfo?.Type !== "Race") { main.innerHTML = `<div class="center-screen"><p>Championship standings unavailable</p><p class="muted">Currently only available during a race</p></div>`; return; }
  const dRows = toArray(pred?.Drivers || {}).sort((a, b) => a.PredictedPosition - b.PredictedPosition);
  const tRows = toArray(pred?.Teams || {}).sort((a, b) => a.PredictedPosition - b.PredictedPosition);
  const diff = (old, cur) => old === cur ? "" : old > cur ? `<span class="green">▲${old - cur}</span>` : `<span class="red">▼${cur - old}</span>`;
  main.innerHTML = `<h1>Championship Standings</h1><div class="dash-grid">
    <div class="card"><div class="card-head">Driver Championship Standings</div><div class="list">${dRows.length ? dRows.map((r) => { const d = drivers[r.RacingNumber] || {}; return `<li><span style="width:28px">${diff(r.CurrentPosition, r.PredictedPosition)}</span><span class="pos">${r.PredictedPosition}</span><span style="flex:1">${esc(d.FirstName)} ${esc(d.LastName)}</span><span>${r.PredictedPoints}</span><span class="muted">${r.CurrentPoints}</span></li>`; }).join("") : `<div class="empty">Waiting for championship prediction data…</div>`}</div></div>
    <div class="card"><div class="card-head">Team Championship Standings</div><div class="list">${tRows.length ? tRows.map((r) => `<li><span style="width:28px">${diff(r.CurrentPosition, r.PredictedPosition)}</span><span class="pos">${r.PredictedPosition}</span><span style="flex:1">${esc(r.TeamName)}</span><span>${r.PredictedPoints}</span><span class="muted">${r.CurrentPoints}</span></li>`).join("") : `<div class="empty">Waiting for team prediction data…</div>`}</div></div>
  </div>`;
}
function renderTrackMapPage(state) {
  const main = $("#page-main");
  if (!main) return;
  if (!connected) { main.innerHTML = statusScreen("NO CONNECTION", "", true); return; }
  const drivers = state.DriverList || {};
  const timing = state.TimingData?.Lines;
  if (!drivers || !timing) { main.innerHTML = `<div class="card"><div class="card-head">TRACK MAP</div><div class="empty">Waiting for timing data…</div></div>`; return; }
  const entries = Object.entries(timing).sort((a, b) => Number(a[1].Position) - Number(b[1].Position));
  main.innerHTML = `<h1>Track Map</h1><div class="dash-grid"><div class="card"><div class="list" style="max-height:none">${entries.map(([nr, line]) => {
    const d = drivers[nr] || {}; const team = `#${d.TeamColour || "3f3f46"}`;
    return `<li><span class="driver-tag" style="background:${team}30;color:#fff;border-left:3px solid ${team}">P${esc(line.Position)} ${esc(d.Tla || nr)}</span><span style="flex:1">${esc(d.FirstName)} ${esc(d.LastName)} <span class="muted small">${line.Retired ? "RETIRED" : line.InPit ? "PIT" : ""}</span></span><span class="small">${esc(line.LastLapTime?.Value || "—")}</span></li>`;
  }).join("")}</div></div><div class="card"><div class="card-head">LIVE TRACK MAP</div><div id="map-container"><div class="empty">Loading map…</div></div></div></div>`;
  renderMap(state, $("#map-container"));
}
const weatherHistory = [];
function renderWeatherPage(state) {
  const main = $("#page-main");
  if (!main) return;
  if (!connected) { main.innerHTML = statusScreen("NO CONNECTION", "", true); return; }
  const w = state.WeatherData;
  if (!w) { main.innerHTML = `<div class="card"><div class="card-head">WEATHER</div><div class="empty">Waiting for weather data…</div></div>`; return; }
  const sample = { t: Date.now(), air: Number(w.AirTemp), track: Number(w.TrackTemp), hum: Number(w.Humidity), wind: Number(w.WindSpeed) };
  const last = weatherHistory[weatherHistory.length - 1];
  if (!last || Date.now() - last.t > 2000) weatherHistory.push(sample);
  if (weatherHistory.length > 60) weatherHistory.shift();
  const spark = (key, label, unit) => {
    const vals = weatherHistory.map((x) => x[key]);
    if (vals.length < 2) return `<div class="card"><div class="card-head">${label}</div><div class="empty">Collecting history…</div></div>`;
    const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
    const pts = vals.map((v, i) => `${(i / (vals.length - 1) * 300).toFixed(1)},${(90 - (v - min) / span * 70).toFixed(1)}`).join(" ");
    return `<div class="card"><div class="card-head">${label}</div><div style="padding:10px"><svg viewBox="0 0 300 100" width="100%" height="100" role="img" aria-label="${label} history"><polyline points="${pts}" fill="none" stroke="#60a5fa" stroke-width="2"/></svg><p class="small muted">Now ${vals.at(-1).toFixed(1)} ${unit} · min ${min.toFixed(1)} · max ${max.toFixed(1)}</p></div></div>`;
  };
  main.innerHTML = `<h1>Weather</h1><div class="weather-row" style="padding:14px;margin-bottom:12px">
    <div class="complication"><div class="ring">${Math.round(parseFloat(w.TrackTemp))}</div><div><b>TRC</b><span class="small muted">Track temperature</span></div></div>
    <div class="complication"><div class="ring">${Math.round(parseFloat(w.AirTemp))}</div><div><b>AIR</b><span class="small muted">Air temperature</span></div></div>
    <div class="complication"><div class="ring">${esc(w.Humidity)}</div><div><b>HUM</b><span class="small muted">Humidity</span></div></div>
    <div class="complication"><div class="ring">${w.Rainfall === "1" ? "RAIN" : "DRY"}</div><div><b>RAIN</b><span class="small muted">Rainfall</span></div></div>
    <div class="complication"><div class="ring">${esc(w.WindSpeed)}</div><div><b>${esc(Math.round(Number(w.WindDirection)))}°</b><span class="small muted">Wind m/s</span></div></div>
  </div>
  <div class="dash-grid">${spark("air", "Air temperature", "°C")}${spark("track", "Track temperature", "°C")}${spark("hum", "Humidity", "%")}${spark("wind", "Wind speed", "m/s")}</div>
  <p class="note">The upstream weather map uses MapLibre and external radar tiles. This agent-optimised implementation shows live weather readings and an offline-first history chart instead; see KNOWN-DIVERGENCES.md.</p>`;
}
function renderSettingsPage() {
  const main = $("#page-main");
  if (!main) return;
  main.dataset.built = "1";
  const toggles = [["carMetrics", "Show Car Metrics (RPM, Gear, Speed)"], ["showCornerNumbers", "Show Corner Numbers on Track Map"], ["tableHeaders", "Show Driver Table Header"], ["showBestSectors", "Show Drivers Best Sectors"], ["showMiniSectors", "Show Drivers Mini Sectors"], ["oledMode", "OLED Mode (Pure Black Background)"], ["useSafetyCarColors", "Use Safety Car Colors"], ["raceControlChime", "Play Chime on new Race Control Message"]];
  main.innerHTML = `<h1>Settings</h1><div class="settings-grid">
    <div class="card"><div class="card-head">Visual &amp; Race Control</div><div class="toggles">${toggles.map(([key, label]) => `<label class="setting" style="padding:8px"><input type="checkbox" data-setting="${key}" ${settings[key] ? "checked" : ""}><span>${label}</span></label>`).join("")}</div></div>
    <div class="card"><div class="card-head">Speed Metric</div><div style="padding:12px"><label>Unit <select id="speed-unit"><option value="metric" ${settings.speedUnit === "metric" ? "selected" : ""}>km/h</option><option value="imperial" ${settings.speedUnit === "imperial" ? "selected" : ""}>mp/h</option></select></label></div></div>
    <div class="card"><div class="card-head">Delay</div><div style="padding:12px"><p class="muted">Display data later than the live edge. The same control is available on the dashboard.</p><form id="settings-delay" style="display:flex;gap:8px;align-items:center"><input type="number" min="0" name="delayMs" value="${settings.delay}" aria-label="Delay in seconds" style="width:100px"><span>s</span><button type="submit">Apply</button><button type="button" id="reset-delay">Reset delay</button></form></div></div>
    <div class="card"><div class="card-head">Favorite Drivers</div><div style="padding:12px" id="favorite-list"><p class="muted">Loading drivers…</p></div></div>
  </div>`;
  for (const box of main.querySelectorAll("[data-setting]")) {
    box.onchange = () => { settings[box.dataset.setting] = box.checked; saveSettings(); };
  }
  $("#speed-unit").onchange = (e) => { settings.speedUnit = e.target.value; saveSettings(); };
  $("#settings-delay").onsubmit = (e) => { e.preventDefault(); settings.delay = Math.max(0, Number(new FormData(e.target).get("delayMs")) || 0); delayTarget = Date.now() + settings.delay * 1000; saveSettings(); };
  $("#reset-delay").onclick = () => { settings.delay = 0; delayTarget = 0; saveSettings(); renderSettingsPage(); };
  fetch(`${LIVE_URL}/api/drivers`).then((r) => r.json()).then((drivers) => {
    const el = $("#favorite-list");
    if (!el) return;
    el.innerHTML = `<div style="display:flex;flex-wrap:wrap;gap:8px">${drivers.map((d) => `<label class="pill" style="display:inline-flex;gap:6px;align-items:center;padding:6px 10px"><input type="checkbox" data-fav="${esc(d.RacingNumber)}" ${settings.favoriteDrivers.includes(d.RacingNumber) ? "checked" : ""}>${esc(d.FullName)}</label>`).join("")}</div>`;
    for (const cb of el.querySelectorAll("[data-fav]")) cb.onchange = () => {
      const nr = cb.dataset.fav;
      settings.favoriteDrivers = cb.checked ? [...new Set([...settings.favoriteDrivers, nr])] : settings.favoriteDrivers.filter((x) => x !== nr);
      saveSettings();
    };
  }).catch(() => { const el = $("#favorite-list"); if (el) el.innerHTML = `<p class="muted">Drivers unavailable from ${esc(LIVE_URL)}</p>`; });
}

// ---------- Boot ----------
if (ROUTE === "schedule/" || location.pathname === "/schedule/") {
  renderSchedule();
  setInterval(renderSchedule, 30000);
} else if (ROUTE.startsWith("dashboard")) {
  connectSSE();
  renderAll();
}
