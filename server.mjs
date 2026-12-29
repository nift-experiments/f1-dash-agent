// Zero-dependency fixture/replay server for the agent-optimised F1 Dash frontend.
// Protocol-compatible with the retained Rust f1-dash realtime/api services.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(process.cwd());
const ports = (process.env.FIXTURE_PORTS || "4000,4001").split(",").map(Number);
const fixture = JSON.parse(readFileSync(resolve(ROOT, "fixtures/session.json"), "utf8"));
const schedule = JSON.parse(readFileSync(resolve(ROOT, "fixtures/schedule.json"), "utf8"));
const drivers = JSON.parse(readFileSync(resolve(ROOT, "fixtures/drivers.json"), "utf8"));
const map = JSON.parse(readFileSync(resolve(ROOT, "fixtures/map.json"), "utf8"));
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "*" };
const clients = new Set();
let updateIndex = 0;

function makeServer(role) {
  return createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const json = (obj, status = 200) => { res.writeHead(status, { "Content-Type": "application/json", ...cors }); res.end(JSON.stringify(obj)); };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    if (url.pathname === "/api/health") return json({ success: true, role });
    if (url.pathname === "/api/drivers") return json(drivers);
    if (url.pathname === "/api/schedule") return json(schedule);
    if (url.pathname === "/api/schedule/next") return json(schedule.find((r) => !r.over) || schedule.at(-1));
    if (url.pathname === "/api/current") return json(fixture.initial);
    if (url.pathname === "/api/connections") return json({ connections: clients.size });
    if (url.pathname === "/api/map") return json(map);
    if (url.pathname === "/api/realtime") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", ...cors });
      res.write(`event: initial\ndata: ${JSON.stringify(fixture.initial)}\n\n`);
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    json({ error: "not found" }, 404);
  });
}
for (const port of ports) makeServer(port === 4000 ? "realtime-fixture" : "api-fixture").listen(port, "127.0.0.1", () => console.log(`f1-dash agent fixture server on :${port}`));
setInterval(() => {
  if (!clients.size) return;
  const update = fixture.updates[updateIndex++ % fixture.updates.length];
  const data = `event: update\ndata: ${JSON.stringify(update)}\n\n`;
  for (const c of clients) c.write(data);
}, Number(process.env.FIXTURE_INTERVAL_MS || 500));
