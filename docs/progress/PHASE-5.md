# PHASE-5 — Hardening & Release

Goal: ship `v1.0.0` with confidence.
Refs: PRD §15.3 (P5), §10 NFR-1…15, §12.4, §12.5, §16. Gates: G5.1–G5.6.

## Task cards

- T-P5-01 — lane A: server perf verification — NFR-1, NFR-2, NFR-8, NFR-9,
  NFR-10, NFR-15, with a repeatable script and recorded numbers
- T-P5-02 — lane B: client perf + polish — NFR-3, NFR-4, NFR-5, NFR-6,
  error-state sweep (every screen), final a11y pass, device-testing checklist
- T-P5-03 — lane C: ops — restore drill (G5.2/NFR-12), backup wiring
  (NFR-11), README + operator guide (G5.5), env-var docs (§12.1)
- T-P5-04 — lane D: release notes — CHANGELOG, TODO sweep (G5.3),
  browser-support + device-test documentation (NFR-13, NFR-14)
- T-P5-05 — release (lanes C+D): merge P3+P4 to main, P5 PRs, CI green twice
  consecutively (G5.4), version bump, tag `v1.0.0` (G5.6), phase close

## Card details

### T-P5-01 — server perf (lane A)

Seed a database at the §10 scale (2,000 items / 500 list items / 2,000+
change_log rows), then measure with a repeatable script (`scripts/perf-*.ts`):
NFR-1 board p95 ≤50ms; NFR-2 any-API p95 ≤100ms; NFR-9 cold start ≤2s
(process start → first /healthz 200); NFR-10 RSS ≤256MB under that load;
NFR-8 projected size <50MB at 10 years (measured bytes/row × a stated
growth model — show the arithmetic); NFR-15 pino JSON + request id + no
PII (cite existing log shape, spot-check output). Numbers go in a table in
this file. If a number misses its budget, fix or file an ADR — no silent
misses.

### T-P5-02 — client perf + polish (lane B)

NFR-3 initial JS ≤250KB gzip (build + `gzip -c | wc -c` per initial chunk);
NFR-4 TTI ≤1.5s (Lighthouse, emulated mid-range Android on LAN — record the
number + configuration; real-device number is the manual pass in T-P5-04);
NFR-5 client search ≤30ms for 5,000 items (bench on the client index);
NFR-6 checkbox ≤16ms (optimistic update is a synchronous re-render — assert
by design + measure where honest). Error-state sweep: every screen has
empty/loading/error per AGENTS §13.6 — fix gaps. Final a11y pass (axe on
all screens, not just the G4.5 three). New UI strings go into §8.10.

### T-P5-03 — ops (lane C)

Restore drill per §12.5, executed and timed against a real backup: stop →
move DB aside → gunzip latest → start → /healthz + identical counts →
record elapsed (RTO ≤10 min, G5.2). `infra/backup.sh` reviewed + wired
(cron line in the operator guide; retention 14 daily + 8 weekly, NFR-11).
README rewritten so a stranger deploys from scratch in ≤15 minutes (G5.5):
compose file, env vars (§12.1 + the P4 test-only overrides), backup +
restore, passcode honesty (§11), reset-passcode path. No application code.

### T-P5-04 — release notes (lane D)

CHANGELOG.md — user-facing summary of P0→P5 (from the phase logs, not
invented). G5.3: grep every `src` tree for TODO/FIXME without an issue
reference — fix or reference. Document NFR-13 browser support (last 2
versions of iOS Safari, Chrome Android, Firefox, desktop Chrome/Safari) and
the manual device-test checklist (iOS Safari + Chrome Android) with what
was automated (Playwright webkit/chromium, emulated touch) vs what needs
real hardware.

### T-P5-05 — release (release lane)

Prerequisite fact: `main` currently tops out at P1.5 (Shop Mode); P3
(12 commits) and P4 (21 commits) are unmerged branches and CI has never run
on either. Release path: PR P3 → main, PR P4 → main (or one PR if P4
contains P3), then P5 work PRs; each green on CI. G5.4 = the full e2e suite
green on CI twice consecutively on the release state of main. Version bump
(root package.json → 1.0.0), annotated tag `v1.0.0` (G5.6), `phase-5-complete`
tag, STATUS.md + Handoff. Merge to main happens only with the product
owner's explicit go.

## Migration lock

None. 0004 applied; next free 0005 stays reserved for the alias soft-delete
backlog item (not P5 work).

## Open items carried in

- R-014 (lane A): import ensureCategory grocery-scope only — not a gate
  blocker; lands post-1.0 or as a drive-by if trivial.
- BACKLOG [P5] nightly backup — resolved by T-P5-03 (infra/backup.sh +
  operator guide). BACKLOG [P5?] ReorderList auto-scroll — stays optional;
  real-device pass will say if it hurts.
- Manual device testing (NFR-4/NFR-13) needs real hardware — the checklist
  is prepared here; the human pass is the product owner's.

## Gate evidence (running)

### G5.2 — restore drill (T-P5-03)

Executed 2026-11-17 against the live demo container per §12.5. Baseline
counts → WAL-safe `.backup` + gzip → `docker stop` → DB (+wal/shm) aside →
gunzip latest → `docker start` → `/healthz` 200 → counts identical
(51 items / 32 list rows / 5 stores / 252 change rows). **RTO 1.57s**
(gate: ≤10 min). Pre-drill DB kept at `data/kirana.db.pre-drill`.

### G5.1 — NFR numbers (T-P5-01 server half; T-P5-02 client half pending)

Machine: dev workstation (LAN, localhost HTTP), Node v22.23.2. NFR-1/2 have
two evidence sources: committed vitest perf tests (injected, run in CI) and
`tsx scripts/perf-nfr.ts` (real HTTP against the built server; R-015).

| NFR | Budget | Measured | Evidence |
| --- | --- | --- | --- |
| NFR-1 board p95 | ≤50ms @ 2k items/500 rows | 14.4ms injected; 11.8ms real HTTP (p50 9.5, p99 14.8, 120 samples) | `server/__tests__/board.perf.test.ts` (G1.2); scripts/perf-nfr.ts |
| NFR-2 any API p95 | ≤100ms | worst endpoint 30.7ms real HTTP (export 29.4, merge 30.7); 37.2ms injected; all 7 sampled endpoints under budget | `server/__tests__/nfr2.perf.test.ts` (new); scripts/perf-nfr.ts |
| NFR-3 initial JS | ≤250KB gzip | 202.03 kB gzip (702.56 kB raw; CSS 5.79 kB gzip) | web build output (vite gzip sizes) |
| NFR-4 TTI | ≤1.5s mid-range Android, LAN | 410–510ms warm at 4× CPU throttle (proxy; committed); cold no-cache 436–480ms | `e2e/specs/nfr-perf.spec.ts` (committed) |
| NFR-5 client search | ≤30ms @ 5,000 items | 1.0–2.2ms mean per query; resolveLocal 1.21ms mean | `web/src/lib/searchIndex.test.ts` (new bench) |
| NFR-6 checkbox feedback | ≤16ms | 3.8–4.3ms mean, max 12ms over 10 in-page toggles | `e2e/specs/nfr-perf.spec.ts` (committed) |
| NFR-7 SSE propagation | ≤1s | 333ms (P4 smoke); committed e2e asserts <1s | `e2e/specs/live-sync.spec.ts` |
| NFR-8 DB size | <50MB @ 10y | fixture 1.60MB/4,561 rows (367 B/row); model: items 10k, aliases 15k, stats 10k, list 1.5k (§6.7 purge), change_log 90k → projected 45.7MB | scripts/perf-nfr.ts (model printed; change_log dominates) |
| NFR-9 cold start | ≤2s | 803ms spawn → first /healthz 200 | scripts/perf-nfr.ts |
| NFR-10 RSS | ≤256MB | 152.8MB after the load run | scripts/perf-nfr.ts (/proc VmRSS) |
| NFR-15 logging | pino JSON, reqId, no PII beyond display names | 548/548 lines JSON, 543 carry reqId, zero passcode/sid/set-cookie occurrences (canary passcode planted) | scripts/perf-nfr.ts; `server/__tests__/app.test.ts` x-request-id cases |

NFR-8 sensitivity note: the projection's dominant term is change_log
(90k rows modeled). The model assumes the §6.7 purge runs nightly (P6
backlog — the P0 jobs stub only logs). If the purge never lands, change_log
grows unbounded and the 50MB budget is a when, not an if. Recorded as a
BACKLOG note, not a P5 blocker.

## Session log

## 2026-11-17 — lane A — T-P5-01 (server perf verification)

Built:      server/__tests__/nfr2.perf.test.ts — NFR-2 any-API p95 at the
            §10 scale (2k items/500 rows; 7-endpoint mix incl. the ADR-0007
            merge path with a fixed clientId so runs 2+ are replays). New
            scripts/perf-nfr.ts — standalone harness: seeds the temp DB at
            §10 scale, spawns server/dist/index.js, measures NFR-1/2 over
            real HTTP, cold start (NFR-9), /proc RSS (NFR-10), DB size +
            stated 10-year model (NFR-8), log shape with a canary passcode
            (NFR-15). Numbers table added to this file under G5.1.
Tests:      nfr2.perf.test.ts green (1/1); scripts/perf-nfr.ts exit 0 —
            every budget met (see G5.1 table). Existing suite untouched.
Decisions:  (1) Perf evidence lives in two forms: committed vitest tests
            (board.perf.test.ts for NFR-1 already existed; nfr2.perf.test.ts
            new) + the standalone script for what doesn't belong in unit
            tests (cold start, RSS, DB projection, live log capture).
            (2) No root package.json "perf" script — root package.json is
            contract territory; the command is documented here instead.
            (3) NFR-2 mix has no GET /stores — stores are embedded in
            /board by design (§7.2); /auth/me stands in as the small-
            endpoint sample. (4) The 10-year DB model is stated explicitly
            (see sensitivity note) — a projection, not a promise.
Deviations: Cross-lane touch — scripts/** is lane C territory; filed R-015
            (same-operator note) rather than a blocking round-trip. The
            script imports db/dist + shared/dist directly (tsx does not
            resolve @kirana/db from the root tsconfig paths).
Learned:    (a) addListItemRequestSchema requires clientId — the merge-path
            sample needs a fixed v7 UUID, which also makes runs 2+ replay
            deterministically. (b) GET /stores does not exist; /board
            carries the stores array. (c) tsx applies tsconfig paths for
            @kirana/shared but not @kirana/db — relative dist imports are
            the robust root-level route. (d) Export is the slowest read
            (29–37ms p95 at 2k rows) — still 3× under budget.
Next:       T-P5-02 — lane B: client perf (NFR-3/4/5/6), error-state sweep,
            final a11y pass, device-testing checklist.

## 2026-11-17 — lane B — T-P5-02 (client perf + polish)

Built:      NFR-3: web build measured — 202.03 kB gzip initial JS (budget
            250KB). NFR-5: web/src/lib/searchIndex.test.ts — 5,000-item
            bench for searchCatalog + resolveLocal; the first run FAILED
            (30.24ms mean > 30ms): searchCatalog rebuilt each item's search
            candidate on every query. Fix: buildIndex precomputes the
            §8.6 candidate once per item (behaviour-preserving — the
            candidate depends only on item fields); search now runs 1.0–2.2ms
            mean at 5k items. NFR-6: e2e/specs/nfr-perf.spec.ts — an in-page
            probe (synthetic click + MutationObserver on aria-checked) so
            the number is the app's optimistic path, not Playwright
            overhead: 3.8–4.3ms mean, max 12ms (budget 16ms). NFR-4:
            same spec, 4× CPU throttle (CDP) warm reload → Home content:
            410–510ms (budget 1.5s); cold no-cache recorded ungated.
            Error-state sweep: all 11 routes checked for loading + error +
            empty (Home/Catalog/Categories/Stores/ItemDetail/ShopMode/
            Settings via isPending·isError·length===0; Login/Welcome/
            Data via per-action pending + inline deck-copy errors + 321
            board.isError; ShopMode's §8.7 empty state is e2e-verified) —
            no gaps found. Final a11y pass: a11y.spec.ts extended from 3 to
            9 screens (Stores, Categories, Item detail, Data, Settings,
            Login unauthed) — zero critical AND serious everywhere.
Tests:      `pnpm verify` 437 green (shared 104, db 45, web 66 (+3 bench),
            server 222 (+1 NFR-2)); a11y + nfr-perf specs 12/12 on
            mobile-chrome (375×667); pixel-7 runs in the full suite.
Decisions:  (1) The searchIndex precompute is a code fix, not a fixture
            fudge — the bench failed honestly first (30.24ms), the fix
            landed, the bench passes with 15× headroom. (2) NFR-4's
            committed number is a documented proxy (4× CPU throttle,
            localhost ≈ LAN); the real mid-range Android number belongs to
            the manual device pass. (3) NFR-6 asserted on the MEAN of 10
            in-page toggles (max recorded, not gated) — a single GC pause
            is not a product defect. (4) Lane note: nfr-perf.spec.ts and
            the a11y extension live in e2e/** (lane D territory) —
            cross-lane touch logged here per §10.2; lane D reviews at
            T-P5-04.
Deviations: None to the PRD. No new dependency. No contract change; no
            migration.
Learned:    (a) noUncheckedIndexedAccess applies to test fixtures too —
            indexed picks need helpers, `!` is banned. (b) The single
            biggest perf lever in the client index was O(n) candidate
            rebuilds per keystroke; measure before assuming the linear
            scan is fine. (c) An in-page MutationObserver probe cleanly
            separates app latency from test-harness latency.
Next:       T-P5-03 — lane C: restore drill (G5.2), backup wiring, README
            + operator guide (G5.5), env-var docs.

## 2026-11-17 — lane C — T-P5-03 (restore drill + README/operator guide)

Built:      Restore drill executed per §12.5 against the live demo
            container (kirana:local-node, ./data mounted): baseline DB
            counts → host-side WAL-safe .backup (the same SQLite API the
            server's POST /admin/backup uses) + gzip → docker stop → DB
            (+wal/shm) moved aside → gunzip latest → docker start →
            /healthz 200 → counts compared. RTO **1.57s** (gate ≤10 min);
            counts identical (51 items / 32 list rows / 5 stores / 252
            change rows). Container healthy after; the pre-drill copy is
            kept at data/kirana.db.pre-drill until the owner deletes it.
            README rewritten as the operator guide (G5.5): ~10-minute
            deploy from scratch (compose + .env + openssl secret), HTTPS/
            APP_ORIGIN note, full env table (§12.1 incl. the P4 harness
            overrides marked as such), update flow, backups (cron line +
            infra/backup.sh + Settings→Data on-demand; retention 14+8),
            the restore drill steps with the measured RTO, lockout reset
            (verified against the runtime image layout:
            /app/node_modules/@kirana/db/dist/cli.js), privacy + browser
            support (NFR-13).
Tests:      Drill evidence above; `docker exec` verified the runtime
            layout used by the lockout instructions; container healthy
            post-restore (only logged error is the drill's own 401 probe —
            no secrets in logs, corroboration for NFR-15 in prod shape).
Decisions:  (1) The drill ran host-side (same SQLite backup API as the
            server) because the running board's passcode is the owner's —
            no auth-free assumptions were made about their data. (2)
            infra/backup.sh requires the sqlite3 CLI — NOT present on this
            host; documented as a stated prerequisite in the README rather
            than adding a db-CLI backup command (scope). (3) The pre-drill
            DB copy is left in place — data-preservation over tidiness.
Deviations: None to the PRD. No application code touched (lane C clean).
Learned:    (a) The container's restart policy (unless-stopped) makes
            docker stop/start the right drill primitive — the phase-log
            warning about the demo server respawning applies to killing
            the process inside, not stopping the container. (b) Move the
            -wal/-shm files aside with the db or the restored snapshot can
            be corrupted by a stale WAL. (c) A restore drill that has
            never been run is a backup strategy that has never been tested.
Next:       T-P5-04 — lane D: CHANGELOG, TODO sweep (G5.3), device/browser
            checklist (NFR-13/14).

## 2026-11-17 — lane D — T-P5-04 (CHANGELOG + TODO sweep + device checklist)

Built:      CHANGELOG.md — user-facing P0→P5 summary drawn from the phase
            logs (board, sync/households/PWA, data, platform; notes on the
            passcode model and R-014). G5.3 sweep: grep for
            TODO/FIXME/XXX/HACK across server, web/src, shared/src, db/src
            + migrations, e2e, scripts, infra — zero markers (the only
            'hacker' hits are unknown-key-stripping test fixtures).
            docs/DEVICE-CHECKLIST.md — the manual iOS Safari + Chrome
            Android pass (install, sync, offline queue, add flow, shop
            mode, keyboard, safe areas, update) with slots for the
            real-device NFR-4 numbers. README already carries the
            browser-support (NFR-13) and privacy/uptime stance (NFR-14).
Tests:      Sweep evidence above (grep exit with only fixture matches).
Decisions:  (1) The device checklist is a docs file, not an issue — the
            owner runs it and records one line per device in the phase
            log. (2) CHANGELOG notes R-014 openly rather than burying it.
Deviations: None. No code touched (lane D clean).
Learned:    G5.3 was already satisfied by discipline — zero TODO markers
            after five phases; the sweep took one grep.
Next:       T-P5-05 — release: merge P3+P4 to main (owner's go), P5 PR,
            CI green twice (G5.4), version bump, tag v1.0.0 (G5.6).

## 2026-11-17 — release — T-P5-05 (merge to main, CI ×2, v1.0.0)

Built:      Owner-approved release path executed. P5 work committed on
            chore/p5/hardening (5 commits: T-P5-01 harness, T-P5-02 client
            perf + a11y, T-P5-03 operator guide, T-P5-04 docs close,
            version bump). PR #3 (feat/p4/contract-v14 → main) — CI green
            (verify + e2e + docker; first CI contact with the P3/P4 code)
            — fast-forward-merged (SHAs preserved, tags stay on main's
            history). PR #4 (chore/p5/hardening → main) — CI green, then
            the workflow re-run green again = **two consecutive green
            runs on the release state (G5.4)** — ff-merged. Tags
            `phase-5-complete` + `v1.0.0` (annotated) on 03fc830, pushed.
Tests:      Local before push: `pnpm verify` 437 green; `pnpm e2e` 140/140
            (124 + 16 new) across both viewports. CI: PR #3 all green;
            PR #4 run 1 green + rerun green (G5.4 evidence:
            actions/runs/44131094670 + its rerun).
Decisions:  (1) Fast-forward merges over squash — preserves the 33+5
            commit narrative on main and keeps phase tags meaningful
            (owner-selected). (2) G5.4's "twice consecutively" = the PR
            run + `gh run rerun` of the same workflow (independent
            runners, fresh environments) on the exact release SHA.
            (3) Version bump is its own `chore(release)` commit; root
            package.json is contract territory (§17.5) — bump only, no
            dependency change, noted in the commit.
Deviations: None. (CI annotation: actions now warn they target Node 20 —
            cosmetic, runner forces Node 24; noted for a future chore.)
Learned:    A manual ff-push after a green PR keeps both the PR record
            (GitHub auto-marks it merged when main contains the head) and
            the SHA-exact history — no rebase, no force.
Next:       Owner: run docs/DEVICE-CHECKLIST.md on real hardware and
            record one line per device in PHASE-5.md. Post-1.0: P6 per
            §13, only after the checklist.

## Handoff (P5 complete — v1.0.0 shipped)

Done:        T-P5-01…T-P5-05. Gates: G5.1 numbers table (this file); G5.2
             drill RTO 1.57s; G5.3 zero TODO markers; G5.4 CI green twice
             on the release state; G5.5 README operator guide; G5.6 tags
             phase-5-complete + v1.0.0 pushed to origin.
Tests:       437 unit/integration (`pnpm verify`) + 140 e2e (`pnpm e2e`)
             green locally; CI verify + e2e + docker green ×2.
Contract:    shared/contracts.ts @ v1.4; openapi.json current; schema hash
             0003; migrations 0001–0004 applied.
Branch/tag:  main @ 03fc830 (release); tags phase-5-complete, v1.0.0.
Owner items: run docs/DEVICE-CHECKLIST.md (real-device NFR-4/13 numbers →
             PHASE-5.md); delete data/kirana.db.pre-drill when satisfied;
             the demo container was restore-drilled and is healthy.
Open items:  R-014 (import grocery-scope categories); BACKLOG (alias
             soft-delete needs migration 0005, §6.7 nightly purge is a P6
             job, JSON import loses row status, code-split when bundle
             matters, CI actions Node-20 deprecation warning).
Next:        P6 — Intelligence per §13, only after the device checklist
             and only as five independent increments.

## 2026-11-26 — lane B — post-1.0 device bugfix (no task card)

Built:      Add-item pane no longer repositions when the iOS keyboard
            opens. `repositionInputs={false}` on the vaul Drawer.Root
            (web/src/components/AddItemSheet.tsx) + `touch-none` on the
            Drawer.Overlay. Report: iPhone 18 Pro, Chrome iOS — the Item
            name field vanished off the top of the screen when the
            keyboard opened, and ~an inch of downward drag dismissed the
            sheet. Android/Pixel unaffected (owner-confirmed).
Root cause: vaul 1.1.2 defaults `repositionInputs=true`; on iPhone UAs
            (vaul's isIOS() is navigator.platform-based → true on Chrome
            iOS too) it (a) runs the preventScrollMobileSafari focus hack
            — translateY(-2000px) on the focused input so Safari computes
            scroll-into-view for an element far above the page — which is
            what landed the Item field off-screen; (b) rewrites the
            drawer's inline height/bottom on visualViewport resize, so
            CLOSE_THRESHOLD=0.25 lands at ~1 inch of the shrunken pane →
            the dismiss-on-drag report. isSafari() is UA-based (false on
            Chrome iOS), so usePositionFixed never locked the body there —
            preventScrollMobileSafari was that browser's ONLY scroll
            guard, which is why the fix also needs `touch-none` on the
            overlay (restores background-scroll protection on iOS Chrome;
            no-op elsewhere; iOS Safari keeps its body lock).
Tests:      pnpm verify green: 333 unit/integration (shared 45, web 66,
            server 222) + typecheck + lint. pnpm e2e green: 142/142 (was
            140) incl. new regression spec "keyboard opening never
            repositions the add pane" ×2 viewports — fakes a 300px
            visualViewport shrink while the autofocused name field holds
            focus and asserts the pane's inline height/bottom stay empty;
            verified as a true canary (fails with repositionInputs
            enabled).
Decisions:  (1) User chose "fix cause only" — the pane's p-4 padding is
            kept: it predates the bug and does not affect vaul's math
            (all positioning derives from the pane's border box). (2) The
            Item field sits at the top of the pane, so it never needed
            vaul's keyboard repositioning; inputs near a pane bottom are
            the case it exists for — none here (name input is topmost;
            Enter submits via enterKeyHint="done" while the Add button is
            keyboard-covered).
Deviations: None from the PRD — bugfix to the §8.4 flow. NOT yet verified
            on the real device: desktop e2e cannot emulate the iOS
            keyboard; owner confirmation pending (see Next).
Learned:    Never remove `repositionInputs={false}` from AddItemSheet —
            it is load-bearing on iOS. vaul's two iOS code paths differ in
            detection: isIOS() = platform (all iOS browsers), isSafari()
            = UA (Safari only) — any vaul change must be checked on BOTH
            iOS Safari and iOS Chrome. Also: this host's default node is
            v18 (verify fails in rolldown: no styleText); use
            ~/.nvm/versions/node/v22.23.2/bin on PATH.
Next:       Owner: re-check the add pane on iPhone 18 Pro Chrome iOS +
            iOS Safari, then record both lines in the device checklist.
            Then P6 per §13.

## 2026-11-26 — lane C — LXC docker build fix (pnpm deploy EPERM)

Built:      Deploy to the owner's LXC blocked twice. (1) ENOSPC during
            pnpm install — LXC rootfs too small; owner cleared docker
            build cache. (2) pnpm deploy died in 'copy project files'
            with 'Operation not permitted (os error 1)'.
Root cause: pnpm#14722 (12.3.4): in user-namespace containers
            (unprivileged LXC / idmapped mounts) the kernel rejects
            FICLONE with EPERM by design; pnpm 12's importer falls back
            only on ENOTSUP/EXDEV, so EPERM is fatal. Dev hosts see
            EOPNOTSUPP → graceful fallback → 'works locally'. Verified
            locally via strace: deploy's project-file import tries
            FICLONE then copy_file_range; also verified
            --config.package-import-method=copy does NOT affect that
            path (matches upstream). Fixed upstream in 12.4.x by
            pnpm#14771 (EPERM downgrades the tier).
Fix:        packageManager pin bumped 12.3.4 → 12.23.0 (the version the
            LXC's own pnpm advertised as current). Lockfile diff is
            pnpm's self-managed packageManagerDependencies entries only.
Tests:      pnpm verify green (437 unit/integration, same as P5
            baseline); docker build + container healthz smoke green on
            the dev host. NOT reproducible on dev (EPERM is
            userns-specific) — the LXC rebuild is the proof; owner to
            run it.
Decisions:  Bump the pin rather than work around in the Dockerfile: no
            12.3.4-only workaround exists (issue confirms --legacy and
            package-import-method both fail). Root package.json is
            contract territory — this is a toolchain pin bump with the
            justification recorded here and in the commit, per §4.
Deviations: None.
Learned:    'Works on my machine' for docker builds can mean 'my
            filesystem answers EOPNOTSUPP where the LXC's answers
            EPERM'. When a build tool fails at an arbitrary file with
            os error 1 inside an LXC, suspect clone/hardlink fallback
            gaps. pnpm self-manages its version in pnpm-lock.yaml
            (packageManagerDependencies) — a packageManager bump also
            rewrites the lockfile; frozen-lockfile installs fail unless
            both move together.
Next:       Owner: on the LXC — git pull && docker compose up --build -d
            && curl -s localhost:8080/healthz; then the device re-check
            from the previous entry.

## 2026-12-09 — lane C — reviewer gate scaffold (no task card)
Built:      Read-only `reviewer` subagent (.opencode/agents/reviewer.md,
            pinned to spark-c081-vllm GLM-5.3 Flash — the model the Recall
            project's review gate has proven) + .opencode/opencode.jsonc
            delegation grant; .review/ queue (open/resolved/ignored + README
            protocol: severity policy, move-only lifecycle, checkpoint
            delegation with range metadata); AGENTS §11 wired — gate sweep
            at session start, review checkpoint before the log/STATUS writes.
            Adapted from Recall's arrangement — process only, nothing
            project-specific copied. Owner-requested. First live run (the
            review of this scaffold itself, report
            .review/open/2026-12-09_fce2e10.md) found 2 MUST-FIX in the
            initial permission set: grep/glob left default-allow (the grep
            tool's permission resource is the regex, not the search path, so
            no path rule can deny it) and shell redirects / `--no-index`
            escaping the allowlist — both proven by probes run from inside
            the scaffold's own config. Fixed on this branch: grep/glob denied
            wholesale (search restored via `git grep` — tracked files only,
            and household data was verified never committed), argument-level
            denies for redirects/`--no-index`/`--output`/`--ext-diff`/
            `--untracked`, plus read/execute/subagent/question/skill/
            webfetch/websearch/external_directory denials. Claims now match
            probe-demonstrated strength; residual risk (e.g. a textconv
            driver in the trusted repo's own git config) is named in
            reviewer.md.
Tests:      pnpm verify green ×3 (437 unit/integration each — the repo
            baseline; the scaffold is docs/config, which verify does not
            exercise). Launch smoke test: "reviewer agent OK" (config
            hot-reload + pinned endpoint answering). Round-1 review:
            REQUEST_CHANGES (2 MUST-FIX, 1 SHOULD-FIX, 2 NIT) via probes run
            from inside the scaffold's own config. Round-2 re-delegation (the
            one allowed): APPROVE — probe ledger P1–P11 all as claimed
            (redirects/--no-index/--output/--ext-diff/--untracked denied;
            git grep + plain git show work; report write works; `git -c`
            injection closed by construction; .env history claim verified).
            Round-2 F4 (directory-node listings) fixed by default: node-level
            read denies, probe-verified 6/6 (denies + both positive controls).
Decisions:  Reviewer model pinned to the same local GLM endpoint Recall uses
            (deeper than the worker; local-only per §8). grep→git-grep
            trade-off: deny the grep tool wholesale because its permission
            resource cannot be path-scoped; search over tracked files is the
            audit surface anyway (§8.5 decides — household data never
            committed, verified `git log --all` over data/, db/data/, *.db,
            .env*: only .env.example ever tracked). Glob denied wholesale for
            the same reason; discovery goes through read-on-directory. N2:
            severity/lifecycle policy single-sourced to .review/README.md;
            reviewer.md keeps classification only. `review-status` script
            deferred — review sequence lives in the STATUS review-gate line,
            which this gate run seeds.
Deviations: None. (AGENTS §11 amended as part of the scaffold — owner
            requested the review-gate adoption.)
Learned:    Permissions enforce only what they name: unnamed actions stay
            default-allow, and the shell scanner extracts subcommands while
            redirect targets escape allowlist matching. The grep tool's
            permission resource is the requested regex, not the search path.
            The same class recurred at the read layer (round-2 F4): an `X/**`
            deny matches depth ≥ 1, never the bare node `X` — every directory
            deny needs a sibling node deny, and every deny needs its own
            empirical probe. Doc-reading alone did not catch these; the
            reviewer's probes did. A "config, not prompt discipline" claim
            needs probe-level evidence before it is written down.
Next:       Owner: review + merge the `chore/reviewer-gate` PR; then open
            the first task card of the post-1.0 batch (BACKLOG top section —
            drag item-move needs the `contract:` PR first). The next
            checkpoint's review range starts at 90b5fbe — the resolution
            commit rides in it.

## 2026-12-09 — lane A — post-1.0 batch item 1: contract v1.5 (ADR-0008)
Built:      `contract:` PR content: ADR-0008 — optional `storeId` on
            PATCH /list-items/:id (contract #13 amended; v1.4 → v1.5; no
            response-shape / migration / schema-hash / error-code changes);
            simple cross-store move = row update + two store-scoped
            change_log events (old delete / new update) composing with the
            §7.5 consumer rule and the changedStoreIdsSince delta self-heal;
            merge path inherits ADR-0007's rules verbatim (incoming = the
            source row; request-explicit fields override), source
            hard-deleted, one transaction, response carries the surviving
            row; done/archived targets → 403 (INV-9); the offline replay
            policy already converges retried moves. Schema + first-ever
            patch-schema tests (4) + openapi regen (summary +
            documentedErrors) + INV-9 add-path laxness filed in BACKLOG.
            Schema+docs only — the lane-A server branch and lane-B drag UI
            follow the merge (§4.1).
Tests:      pnpm verify green ×2 (437 → 441: shared 108 incl. 4 new, db 45,
            web 66, server 222); contracts:check green. Gate: round 1
            REQUEST_CHANGES (F1 STATUS line, F2 retry story, Q1/Q2
            decision-needed, N1 commit type) → fixes in e19b46d + reword
            d676de4 → round 2 APPROVE 0/0/0/0. Reports:
            .review/resolved/2026-12-09_88d450b.md + _e19b46d.md.
Decisions:  Merge path = ADR-0007 add-merge with the source row as
            incoming (consistent, no new concepts). Q2 pinned: explicit-null
            categoryId clears (matches listItems.ts), absent carries. Q1
            (merge hard-delete: §8.1 confirm/undo vs silent-merge precedent)
            recorded as DECISION NEEDED in the ADR; default-if-unanswered =
            silent merge (§21); owner answer outstanding via the PR — lane B
            blocked on the gesture's undo affordance until then.
Deviations: None. (ADR-0008 stays Proposed until the PR merges — §4.4
            acceptance = merge.)
Learned:    The gate caught real doc drift again (the STATUS version line;
            the retry-story overgeneralization — both facts the worker
            believed). Rewording an unpushed commit to fix the commit type
            is clean (`git diff old..new` empty) but orphans the shas review
            reports cite — record the mapping in the resolution log.
Next:       Owner: answer ADR-0008 Q1; merge the gate PR then the contract
            PR. Then the lane-A card — patchListItem move branch — carrying
            the round-2 residual observations: simple-move retry asserts
            converged-not-dropped; `storeId == current` exempt from the
            decision-2 status check; merge-path × request-explicit qty/unit
            pinned in tests.

## 2026-12-09 — lane A — post-1.0 batch item 1: server move branch (ADR-0008)
Built:      patchListItem move branch (feat 134c099 + fix 8873087):
            cross-store moves validate the target store (404
            unknown/cross-household/deleted; 403 done/archived "reopen
            first"), then take the simple path (row lands as-is, sort
            defaults to the target end, one transaction emitting
            delete@old-store + update@new-store) or the merge path (ADR-0007
            rules delegated to the shared mergeAddIntoRow — incoming = the
            source row, request-explicit overrides; source hard-deleted;
            response carries the survivor). storeId == current stays on the
            untouched intra-store path, exempt from target checks, so
            retried moves converge with a 200. 18 integration tests. PR #8
            awaits merge; lane B (drag UI) follows per §10 order.
Tests:      pnpm verify green at commit (459: server 240 incl. 18 move
            tests, shared 108, db 45, web 66). Two catches en route — a
            typecheck-only error in the first batch and a parse error in the
            fix batch (escaped apostrophe) — both fixed before commit and
            recorded in the commit messages (§9.1). Gate: round 1
            REQUEST_CHANGES (F1 MUST-FIX — move+reopen onto an occupied
            target minted a second active row; the ADR self-contradicted on
            source- vs landing-keyed merge eligibility; F2 matrix gaps; Q1)
            → ADR amendment + one-line fix + 5 tests → round 2 APPROVE
            0/0/0/1-NIT (NIT: stale decision-4 phrasing — reworded in the
            resolution commit). Reports:
            .review/resolved/2026-12-09_134c099.md + _8873087.md.
Decisions:  Landing status governs merge eligibility (ADR-0008 Amendments —
            owner-visible consequence: a reopened bought/cleared source folds
            into the survivor instead of duplicating). Q1 (owner): silent
            merge — no confirm/undo affordance for the drag gesture.
            Explicit-null qty/unit on the merge path follow mergeAddIntoRow
            semantics (pinned in Amendments). The pre-existing intra-store
            reopen duplicate → BACKLOG (frozen by decision 3; needs its own
            decision).
Deviations: None. (ADR-0008 amended within its acceptance session — the
            amendment history is recorded in its Amendments section.)
Learned:    An ADR can contradict itself: decision 5 (source status) and
            decision 6 (landing status) each read fine alone; the gate's
            invariant trace (one active row per (store, item)) caught the
            composition hole. When a rule is stated twice, check both
            phrasings against the same invariant. Also: delegation-message
            claims are reviewable evidence — round 2 caught an inaccurate
            checked_at claim about a test helper (immaterial, but recorded).
Next:       Owner: merge PR #8 (feat/list-move). Then lane B: the drag UI on
            Home (long-press drag, cross-category + cross-store drop targets,
            keyboard path, §8.10 copy-deck entries, applyListItemPatch
            cross-store support, e2e specs). Then item 2: Shop Mode
            de-restriction ADR (§8.5 deviation).

## Handoff — lane B (drag UI) design notes (written 2026-12-09 at the lane-A session's end)

PR #8 MERGED (0e15860) — §10 order satisfied, the frontend is unblocked. Lane
B is the next card: the owner-facing gesture that started this batch ("long
hold drag items to move across categories and stores, from list"). Decisions
already made — do not re-litigate; cite ADR-0008 (incl. Amendments):

- **Q1 (owner): SILENT merge.** No confirm/undo affordance on drop, merge
  folds included. Do not build an undo toast for moves.
- **Server semantics the optimistic UI must mirror:** landing status governs
  merge eligibility; a merged move's response carries the SURVIVOR row
  (response `id` ≠ path `id`); retry convergence — a repeated PATCH whose
  `storeId == current` is a 200 intra-store no-op; the offline replay policy
  already drops 400/404/409/410 ("server value wins", web/src/lib/offline.ts)
  — do NOT add clientId dedupe for moves (ADR-0008 decision 8).
- **Cache work:** `applyListItemPatch` (web/src/api/cache.ts:43-67) cannot
  express cross-store moves, sortOrder changes, or id-changing merges (the
  lane-A gate carried this as a lane-B work item). The optimistic update must
  remove the row from the source store's `items`, insert the response row
  into the target store's `items` (handling the survivor-id change on merge),
  and fix `counts` on BOTH stores. Board shape: items are nested per store
  (listItemDto has no storeId) — key cache ops by store.
- **Gesture:** the owner asked for LONG-HOLD drag on rows (not a handle):
  rows are dense, so a ~300-500ms hold before drag-start keeps scroll/tap
  intact; pointer capture on the stable container per the ReorderList
  precedent (components/ReorderList.tsx + lib/reorder.ts midpoint helpers);
  the keyboard path (Space grab / arrows / Space drop / Escape + polite
  live-region announcements) remains the §8.8 accessible equivalent.
  ReorderList's known missing edge auto-scroll (BACKLOG) matters MORE here —
  cross-store drags on a phone span more than one screen; consider solving
  auto-scroll for both lists.
- **Drop targets:** category headers within a store card (intra-store: move
  to another category + position) and OTHER store cards/headers (cross-store;
  Home stacks store cards vertically, so dropping on a collapsed sibling card
  is the gesture). Position on drop = request `sortOrder` (float midpoint per
  §6.8; the server accepts any number).
- **Copy:** new strings go to the PRD §8.10 deck IN THE SAME PR (AGENTS §5) —
  expect drag-announce/live-region copy at minimum; reuse the reorder-copy
  pattern (PRD ~:1157-1163).
- **Tests:** cache-logic unit tests (merge fold, survivor-id change, counts
  on both stores) + an e2e spec in the check-item.spec.ts structure (pointer-
  event drag like the aisle-order spec; 375×667 + 390×844; keyboard-only
  path; SSE two-context follow like live-sync.spec.ts). `pnpm verify` +
  `pnpm e2e` green before commit; gate review per §11 (range = the branch).
- **Item 2 after lane B:** Shop Mode de-restriction (§8.5 deviation ADR
  first — peek ahead + not-purchasable escape; the old [P1.5?] BACKLOG peek
  item is superseded by the owner-requested entry at BACKLOG top).

## 2026-12-09 — lane B — post-1.0 batch item 1: drag UI (ADR-0008)
Built:      Long-press drag-move on Home: rows pick up after a 350ms hold
            (scroll/tap stay intact: 10px slop cancels drag-start), drop
            targets are category sections and sibling store cards
            (nearest-zone hit-test on data-dnd attrs, highlighted via
            data-dnd-hover), viewport-edge auto-scroll spans the fold,
            ghost chip + polite live region. The drop PATCHes
            {storeId, categoryId, sortOrder} through the existing
            usePatchListItem; the optimistic cache (applyListItemPatch)
            mirrors the server's move branch exactly — landing-status
            merge eligibility, mergeAddIntoRow delegation with the same
            confined cast, survivor keeps id/position, source removed,
            counts on both stores, group-end insertion. storeId == current
            falls through to intra-store (retry convergence). "Move to…"
            menu = the keyboard-operable equivalent (categories present in
            the row's store + Uncategorized + other active stores). No
            confirm/undo on merge-drops (owner Q1, silent). Gate round 1
            resolved 2026-12-10 (e2945c6): F1 time-boxed the post-drop
            click suppression (the sticky flag stranded after every drag
            under the documentElement capture and ate the next keyboard
            activation), F2 added the slop-cancel e2e, N1 gated the drop
            zones on active stores. Gate round 2 (2224fb8): the time box
            alone swallowed real taps within 500ms of a drop — a fresh
            pointerdown now closes the prior window (canary verified
            failing on e2945c6 before the fix). R-016 filed: the root
            eslint ignores miss nested playwright-report/test-results
            (lane C; artifact removed, verify green).
Tests:      pnpm verify green (488 unit: shared 108, db 45, web 95 incl.
            +29 new — itemDrag zone/patch logic + cache move paths;
            server 240). Full e2e 160 green = 142 baseline + move-item
            9 tests x 2 viewports (intra-store drag + highlight
            assertion, cross-store onto card keeps category, cross-store
            onto category sets it, silent merge qty-sums with no dialog,
            no-op drop byte-identical + the F1 keyboard regression,
            slop-cancel (F2), tap-window canary (gate round 2), 
            keyboard-only menu path category→store, SSE two-context
            follow). N2 mapping (gate): the feat commit's "8 tests x 2"
            claim was 7 at that commit — the 8th (slop-cancel) landed
            with gate fix e2945c6, the 9th (tap-window canary) with
            2224fb8. clear-bought spec's toast locator scoped — Home now
            carries two role=status regions (UndoToast + the drag live
            region).
Decisions:  (1) Drop positioning = END of the target category group, not a
            §6.8 midpoint: listItemDto carries no sortOrder, so the client
            cannot compute midpoints. Cross-store drops omit sortOrder
            (server end-of-store default, decision 4); intra-store category
            moves send best-effort items.length+1 (worst case: elsewhere in
            the SAME category — never the wrong store/category). Contract
            v1.6 addition filed in BACKLOG. (2) Keyboard path = "Move to…"
            menu, not Space-grab/arrows-on-row: the row body is the §8.8
            checkbox which owns Space/Enter, so a grab gesture cannot hang
            off the row; BACKLOG records the alternative (separate grab
            key). (3) Pointer capture on documentElement at ACTIVATION, not
            at press: a plain tap keeps its click; a refetch re-keying the
            row mid-drag cannot strand the pointerup (the row can move to
            another store's card); a release outside the window resolves at
            the exit point instead of the next click's position.
            (4) The move sheet lists only the categories present in the
            row's own store (+ Uncategorized + stores) — mirrors drag
            reachability and keeps the sheet short; store+category change
            is two menu steps. Gate Q1 (owner, 2026-12-10) confirmed the
            mirror: a move to a category absent from the store has no
            direct UI path (add-merge workaround) — BACKLOG.
Deviations: None vs ADR-0008. The handoff's "float midpoint" positioning
            is not implementable without a contract change (Decisions 1) —
            the handoff's own drop-target spec (category headers + store
            cards, not rows) already implied group-end drops; BACKLOG +
            commit message flag the gap.
Learned:    (a) e2e drag tests must keep the pointer out of the
            controller's auto-scroll band (~56px viewport edge) or the drop
            chases scrolling content — dragRowTo now scrolls the target
            zone's top into the safe area, clamps the drop point, and fails
            loudly when the endpoints cannot both fit. (b) Playwright
            positional file filters misbehaved without --project in this
            setup (they matched the whole suite); always pass --project.
            (c) role=status is a suite-wide locator namespace: adding a
            second status region to Home broke clear-bought's toast
            locator — scope by content when a screen grows one. (d) Gate
            F1: state that spans a gesture boundary (a "was dragging" flag)
            strands when the platform retargets the trailing click —
            time-box suppressions and give cancel/suppression lifecycles
            their own tests (the suite had zero coverage of slop-cancel).
            Round 2's lesson: a remedy must cover BOTH lifecycle ends —
            the time box alone traded an unbounded keyboard hole for a
            bounded tap hole; scoping the window to "the drag's own
            pointer sequence" (a fresh pointerdown closes it) is what
            makes both canaries hold.
Next:       Owner: PR + merge of `feat/board-move-ui` (67e24c0 + 60c82a7
            + e2945c6 + 2224fb8 + this session-close; gate range
            cac8575..2224fb8 CLEARED — round 3 APPROVE, reports in
            .review/resolved/). Then batch item 2: Shop Mode
            de-restriction — §8.5 deviation ADR first (peek-ahead +
            not-purchasable escape; BACKLOG top).

## 2026-12-10 — lane B — branding: brand splash + regenerated icons (owner request)
Built:      Static brand splash in index.html (brand-dark #0b101c sampled
            from the artwork's corner, wordmark image) covers the pre-JS
            paint on every full load; main.tsx fades + removes it ~0.8s
            after the bundle runs; an inline 4s fallback removes it if the
            bundle never runs; pointer-events: none — a decorative curtain
            must never intercept input. Icons (favicon 32/192, manifest
            any + maskable 192/512, apple-touch) regenerated from the
            TEXT-FREE brand artwork via a one-off headless-canvas script
            (no image tooling on the host, no new dependency — the e2e
            playwright dep drove a canvas); manifest background_color =
            brand dark; SW cache v1 -> v2 so installed clients
            re-precache the new shell + brand assets. CHANGELOG gained an
            Unreleased section (drag UI + branding).
Tests:      pnpm verify green (488 unit); full e2e green incl. branding
            spec 2 x 2 viewports (splash shows-on-load/clears; favicon
            links). The splash FIRST broke the G15.4 scroll-restoration
            spec — bisected (stash/variant runs) to the blocking overlay;
            fixed with pointer-events: none, mechanism documented in the
            CSS comment.
Decisions:  Owner waived the reviewer gate for this card ("skip review as
            the change would be minimal", 2026-12-10) — tests are the
            gate. Favicon/apple-touch = text-free stall artwork; the
            wordmark image stays splash-only (landing brand moment).
Deviations: None.
Learned:    A fixed full-viewport overlay that intercepts pointer events
            is an input hazard: an automated click stalls in the
            actionability loop and its scrollIntoViewIfNeeded retries move
            the page (observed oscillation 0 -> 212 -> 524), destroying
            scroll position (G15.4). Decorative overlays: pointer-events
            none. Also: the host has no ImageMagick/PIL; headless canvas
            via the e2e playwright dependency regenerates an icon set
            without a new dependency (dev-time script, PNGs committed).
Next:       Owner: UAT the splash on :8080 (refresh), then the LXC deploy
            + device re-check. Next card: Shop Mode de-restriction — §8.5
            deviation ADR first (peek-ahead + not-purchasable escape;
            BACKLOG top). Not started.
