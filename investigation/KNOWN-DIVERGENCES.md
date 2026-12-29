# Known divergences

Agent-optimised experimental migration with a zero-dependency vanilla ES-module frontend, compact shared template, native DecompressionStream decoding and a zero-dependency Node replay server compatible with the retained protocol.

Documented divergences:
- Nift publishes static pages and shells; live data still requires an authorised data service (retained upstream backend or synthetic fixture server for testing).
- Upstream theme-specific JavaScript/CSS is replaced by a smaller shared Nift publication shell; article/documentation content, anchors, signatures, code examples and links are preserved and verified.
- Any additional divergence discovered during verification is recorded here with inherited/migration classification. Upstream inherited issues are not presented as migration-induced regressions.
