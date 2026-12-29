# Benchmark summary — F1 Dash agent-optimised

## Round two verification note

Round two re-verified the unchanged agent sibling on the same Linode g8-dedicated-16-4: complete publication 13.2 ms, no-op 13.4 ms, output 1.82 MB, 9 routes; axe 0, Lighthouse accessibility 100, browser checks 23/23 (faithful sibling now uses the esbuild fast pipeline at 0.856 s complete cold and also reaches axe 0 / accessibility 98). Evidence: `benchmarks/r2-f1dash.json`, `r2-a11y.json`, `r2-lighthouse.json`.


Linode g8-dedicated-16-4 (4 vCPU, 16 GiB, us-sea), Nift v4.24.0, Node 22.24.0.

- Zero runtime frontend dependencies, vanilla ES modules, no bundler/build step, native DecompressionStream, compact zero-dependency Node SSE/API replay server compatible with the retained Rust protocol.
- Complete cold publication (`nift build --all`, 9 routes): 13.7 ms median (20 runs), 1.56 MiB tree RSS, 8.94 MiB max process RSS.
- Nift-only render 13.7 ms; no-op 13.5 ms; targeted 13.4 ms; content edit 13.2 ms; component asset edit 13.1 ms; template edit 13.2 ms; batch 13.2 ms.
- Output: 76 files, 1,822,016 bytes; JS bundle 39,013 bytes vs faithful 1.84 MB minified.
- Browser fixture checks: 23/23 pass (live updates, delay/sync, settings, standings, track map, weather, reconnection, mobile overflow). Lighthouse dashboard: performance 87, accessibility 100, best-practices 100, SEO 100; axe 0 violations.
- Complete publication and Nift render beat 1.80 s; upstream Next clean build 14.43 s (warm 3.62 s, component edit 4.45 s).
- Infrastructure: shared campaign instance, total $0.79.
