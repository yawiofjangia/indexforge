# IndexForge — Build Notes

## 1. Design Decisions

- **Pure information primitive (strict compliance):** Zero value transfer, zero ERC-20/share token, zero trading/swap/order functions, no wallet-connect UI in the dashboard. All contracts are non-upgradeable and have no admin pause.
- **Permissionless index registry (`IndexRegistry`):** Any address can call `createIndex` (2–20 unique non-empty symbols, weights > 0 summing to 10,000 bps, `rebalanceInterval >= 60s`, `driftThresholdBps <= 5000`, `baseLevel > 0`).
- **Keeper wiring (`IndexCalculator` + `RebalanceKeeper`):** `IndexCalculator.rebalance(indexId)` is restricted to the authorized `RebalanceKeeper` so rebalance rules (schedule interval or drift breach) are always enforced on-chain, while `RebalanceKeeper.performUpkeep` is permissionless so anyone (or Chainlink Automation on mainnet) can execute due rebalances.
- **Schedule anchor on first rebalance:** When `lastRebalanceAt[indexId] == 0`, `RebalanceKeeper` anchors the schedule timer to `calculator.initializedAt(indexId)` so freshly initialized indexes are not immediately due.
- **Drift threshold = 0 semantics:** If an index sets `driftThresholdBps = 0`, drift-triggered rebalancing is treated as disabled (schedule-only) to prevent an infinite rebalance loop.
- **Zero-dependency static dashboard (`docs/`):** Plain HTML/CSS/JS with ethers v6 via jsDelivr CDN, inline SVG chart for the 180-day simulated methodology illustration, and an embedded snapshot fallback in `docs/config.js` when contracts are undeployed or Base Sepolia RPC is unreachable.

## 2. Scaling & Divisor Math Summary

- Prices (`IPriceFeed`): 8 decimals (`PRICE_SCALE = 1e8`).
- `baseLevel`, `shares[i]`, `divisor`, and computed `level`: 18 decimals (`WAD = 1e18`).
- Target weights: basis points (`BPS_DENOM = 10_000`).
- **Initialize:**
  - `divisor = 1e18`
  - `shares[i] = (baseLevel * weightBps[i] * 1e8) / (10_000 * price8[i])`
  - `level = (Σ (shares[i] * price8[i]) * 1e18) / (divisor * 1e8)`
- **Divisor-adjusted rebalance:**
  - Compute `levelBefore` at current prices.
  - Recompute `shares'[i]` anchored to `baseLevel` at current prices; let `newRawSum = Σ (shares'[i] * price8[i])`.
  - Solve `divisorAfter = (newRawSum * 1e18) / (levelBefore * 1e8)`.
  - Resulting `levelAfter = (newRawSum * 1e18) / (divisorAfter * 1e8) ≈ levelBefore`.
- **Invariants verified:**
  - `|initialLevel - baseLevel| <= 1e12` (actual error is `< 1e3` wei).
  - `|levelAfter - levelBefore| <= 1e12` across first and subsequent rebalances (actual error in `demo:local` is `512 wei`).
  - `currentWeights` uses floor division, so weights sum to `[10000 - n, 10000]` and snap back to within `±1 bps` of target after rebalance.

## 3. Verification Results

- **`npm run compile`:** PASS — 5 Solidity files (`0.8.24`, optimizer enabled, 200 runs) compiled with 0 errors and 0 warnings.
- **`npm test`:** PASS — **24 / 24 passing** (MockPriceFeed: 4, IndexRegistry: 8, IndexCalculator: 6, RebalanceKeeper: 5, End-to-End Lifecycle: 1).
- **`npm run demo:local`:** PASS
  - Initial level: `999.999999` (baseLevel `1000.00`), max drift `1 bps`
  - Price move (`NVDA -> $210.24`, `MSFT -> $363.89`): level `1082.502919`, max drift `956 bps` (threshold `300 bps`)
  - `checkUpkeep`: `upkeepNeeded = true`
  - `performUpkeep` (`Trigger.DRIFT`):
    - `levelBefore = 1082502919878533052376` (`1082.502919`)
    - `levelAfter  = 1082502919878533052888` (`1082.502919`)
    - `|levelAfter - levelBefore| = 512 wei` (`<= 1e12` invariant PASS)
    - `divisor: 1.000000 -> 0.923785`
    - Post-rebalance drift: `1 bps` (`<= 2 bps` invariant PASS)
- **`npm run verify:local`:** OVERALL PASS.
- **Dashboard (`docs/`):** Verified JS syntax via `node --check docs/config.js docs/app.js` and served locally via `python3 -m http.server 4173 --directory docs` (HTTP 200 for `index.html`, `style.css`, `config.js`, `app.js`). Verified snapshot fallback path in `docs/app.js` (triggers immediately when contract addresses are zero or when all configured RPC URLs fail/timeout, displaying the `Snapshot / RPC unreachable` badge and rendering `cfg.snapshot`).
- **Compliance grep:** Scanned `contracts/`, `docs/`, and `README.md` for `swap`, `buy(`, `sell(`, `transfer(`, `ERC20`, `investment advice`, `earn`, `yield`, `profit`, `returns`, `invest`. Zero hits outside Solidity `returns (` syntax and negated compliance disclaimers.

## 4. Known Limitations

- `MockPriceFeed` is owner-managed for Base Sepolia demos and does not enforce a staleness window; a mainnet `ChainlinkPriceFeedAdapter` should add a `maxStaleness` check on `updatedAt`.
- `RebalanceKeeper` event queries on public RPCs may be subject to block-range pruning if `deployBlock` is far behind head; `deploy.ts` records the exact `deployBlock` into `docs/config.js` to keep `queryFilter` bounded.
- `docs/index.html` loads `ethers` v6 from jsDelivr CDN; if offline, it gracefully degrades to the embedded snapshot dataset without throwing.

## 5. Exact Commands for Testnet Deployment & Live Demo

Fund a Base Sepolia wallet with test ETH, then run:

```bash
# 1. Deploy MockPriceFeed, IndexRegistry, IndexCalculator, RebalanceKeeper, IndexLevelConsumer;
#    seed mock prices; create & initialize FORGE-5 and FORGE-3; record initial checkpoint;
#    write deployments/base-sepolia.json; and update docs/config.js.
DEPLOYER_KEY_FILE=/path/to/deployer-key.json npm run deploy:sepolia
# (or: DEPLOYER_PRIVATE_KEY=0x... npm run deploy:sepolia)

# 2. Verify all 5 deployed contracts on Sourcify (keyless)
npm run verify:sourcify

# 3. Run the live rebalance-cycle & FORGE-3 isolation demo against Base Sepolia
#    (updates NVDA & MSFT mock prices, triggers drift rebalance, prints Basescan tx links).
DEPLOYER_KEY_FILE=/path/to/deployer-key.json npm run demo:sepolia
```

After deployment:
1. Update the contract address table and GitHub Pages URL in `README.md`.
2. Commit `deployments/base-sepolia.json`, `docs/config.js`, and `README.md`, then push to GitHub and enable GitHub Pages serving `/docs`.

## 6. Polish Pass 1 Changes & Verification

### Changes Implemented
1. **One-time immutable keeper wiring (`IndexCalculator.setKeeper`):** Added `error KeeperAlreadySet()` and guarded `setKeeper` with `if (keeper != address(0)) revert KeeperAlreadySet();`. Once wired at deployment, the rebalance rule enforcer can never be swapped.
2. **Composability interface & third-party consumer example:**
   - Added `contracts/IIndexCalculator.sol` exposing the read surface (`computeLevel`, `currentWeights`, `driftBps`, `getIndexState`, `isInitialized`, `initializedAt`, and `LevelComputed`) and made `IndexCalculator` implement it.
   - Added `contracts/examples/IndexLevelConsumer.sol` (permissionless `checkpoint(uint256)` + `latestCheckpoint(uint256)`, informational audit checkpointing only, zero value movement).
3. **Second demo index (`FORGE-3`) & isolation proof:**
   - Updated `scripts/deploy.ts` to create & initialize `FORGE-3` (`NVDA`/`MSFT`/`AAPL`, `4000`/`3500`/`2500` bps, `86400s`, `500 bps`, baseLevel `500`), deploy `IndexLevelConsumer`, record an initial `FORGE-5` checkpoint, save both indexes + consumer to `deployments/base-sepolia.json`, and update `docs/config.js`.
   - Updated `scripts/demo.ts` with a `FORGE-3` isolation proof verifying `rebalanceCount == 0` and unchanged level/divisor across a `FORGE-5` rebalance in both `--local` and `baseSepolia` modes.
4. **Dashboard upgrades (`docs/`):**
   - Added `<select id="index-select">` index switcher backed by `cfg.indexes` and per-index snapshots (`FORGE-5` and `FORGE-3`).
   - Added live price age formatting (`updated Xs/m/h/d ago`) with an amber `stale mock price` badge when age `> 3600s` (snapshot mode renders `snapshot`).
   - Added live `LevelComputed` SVG sparkline (capped at latest 50 points, min/max labels, single-point note `"history builds as poke()/rebalances land on-chain"` when `< 2` points), kept separate from the `SIMULATED` 180-day chart.
   - Added `IndexLevelConsumer` composability proof strip in live mode (hidden in snapshot mode).
5. **Keyless Sourcify verification:** Enabled `sourcify: { enabled: true }` in `hardhat.config.ts` (keeping `etherscan` absent/keyless) and added `npm run verify:sourcify` (`scripts/verify-sourcify.ts`) verifying all 5 deployed contracts (`MockPriceFeed`, `IndexRegistry`, `IndexCalculator`, `RebalanceKeeper`, `IndexLevelConsumer`) without aborting on already-verified contracts.
6. **Demo script & README upgrades:** Added `DEMO-SCRIPT.md` (≤2 min 7-shot Loom script, fallbacks, 251/272-char X post draft, submission checklist) and upgraded `README.md` with the composability section, judging-fit scope table, updated contract table, and demo-indexes table.

### Pass-1 Verification Results
- **`npm run compile`:** PASS — 7 Solidity files compiled cleanly with 0 errors and 0 warnings.
- **`npm test`:** PASS — **29 / 29 passing** (+5 new tests: `KeeperAlreadySet`, `NotOwner` before keeper set, `IndexLevelConsumer` initial checkpoint, post-price-move checkpoint, and two-index isolation between `FORGE-5` and `FORGE-3`).
- **`npm run demo:local`:** PASS — `FORGE-5` rebalance continuity (`512 wei`, post-rebalance drift `1 bps`) + `FORGE-3` isolation proof (`level = 593.752043` unchanged, `divisor = 1.000000` unchanged, `rebalanceCount = 0`).
- **Dashboard (`docs/`):** `node --check docs/config.js docs/app.js` clean; local HTTP server (`python3 -m http.server 4173 --directory docs`) returned HTTP 200 for all 4 assets; exercised `docs/config.js` + `docs/app.js` in a Node VM with a mocked DOM to verify snapshot mode initial render (`FORGE-5`: level `1,082.50`, sparkline `<svg>`, hidden consumer strip, `snapshot` price age) and switcher transition to `FORGE-3` (level `593.75`, `rebalanceCount = 0`, single-point sparkline note, `NVDA`/`MSFT`/`AAPL` constituents).
- **Compliance grep:** Re-run across `contracts/`, `docs/`, `README.md`, `DEMO-SCRIPT.md`, and `BUILD-NOTES.md` — zero hits outside Solidity `returns (` syntax, test names, and negated compliance disclaimers.
- **Sourcify command (post-deploy):** `npm run verify:sourcify` (verifies the 5 deployed contracts; note `IPriceFeed` and `IIndexCalculator` are interfaces and need no on-chain verification).
- **Deviations from brief:** None. (Prompt parenthetical noted "all 6 contracts (feed, registry, calculator, keeper, consumer; note interface needs none)" — the 5 concrete deployed contracts are verified by `scripts/verify-sourcify.ts` while both interfaces are noted as requiring no verification.)

## 7. CRITERIA.md Items Deferred to Submission Phase

All code, testing, and compliance requirements in `CRITERIA.md` are satisfied locally. The following external contest steps were intentionally not executed in this build run per instructions:
- Live Base Sepolia deployment (awaiting funded testnet wallet).
- Pushing to GitHub and enabling GitHub Pages.
- Recording the public Loom demo video, posting on X tagging `@buildonbase`, and submitting the official form (`https://forms.gle/VRVdzrCpBsSBXHNQA`) before **Dec 12, 2026 23:59 UTC**.

## 8. Polish Pass 2 Changes & Verification (Post-Deployment Fixes)

### Root Causes & Fixes Implemented
1. **OOG root cause & 130% gas-buffer fix (`scripts/demo.ts`, `scripts/deploy.ts`):**
   - **Root cause:** After the live Base Sepolia `performUpkeep` rebalance succeeded (`FORGE-5` DRIFT rebalance, `512 wei` continuity diff, `rebalanceCount = 1`), the post-rebalance `calculator.poke(1)` transaction ran out of gas (`gasLimit == gasUsed == 114081`) because the public Base Sepolia RPC slightly underestimated gas on the state-write + event emission.
   - **Fix:** Added a `sendBuffered(estimateFn, sendFn)` helper that estimates gas via `contract.method.estimateGas(...)`, multiplies by **130%** (`(est * 130n + 99n) / 100n`), and passes it as `gasLimit`. Applied to every state-changing call in both `scripts/demo.ts` and `scripts/deploy.ts` (`setPrices`, `createIndex`, `initialize`, `setKeeper`, `checkpoint`, `poke`, `performUpkeep`).
   - **Resilience:** Wrapped both `poke` calls and `IndexLevelConsumer.checkpoint` in `sendResilient` (retries once with a fresh gas estimate; if still failing, logs `[WARN]` with tx hash and continues to the `FORGE-3` isolation proof and final summary instead of crashing). Core rebalance steps remain hard-fail.
2. **Idempotent demo design (`scripts/demo.ts`):**
   - Added an idempotent prologue (both `--local` and `baseSepolia`): resets mock prices to the seed set (`AAPL 232.50`, `MSFT 428.10`, `NVDA 131.40`, `AMZN 197.20`, `GOOGL 166.80`), pokes `FORGE-5`, and prints `[Baseline Restored]` level/divisor/weights/drift (noting when re-running after a prior rebalance with `divisor != 1.000000`).
   - Added `previewMaxDriftBps` against current on-chain shares so if the primary move (`NVDA $210.24`, `MSFT $363.89`) would not breach `driftThresholdBps` on a repeat run, it automatically selects an alternate move (`NVDA $85.41`, `MSFT $556.53`) so every re-run triggers a real drift rebalance and asserts continuity (`<= 1e12 wei`), restored drift (`<= 2 bps`), and `FORGE-3` isolation.
   - Added a copy-pasteable `BUILD-STATUS.md` summary block listing every tx hash + Basescan link and one-line `[PASS]`/`[FAIL]` per invariant.
3. **Sourcify API v2 direct migration (`scripts/verify-sourcify.ts`):**
   - Replaced the `hardhat-verify` Sourcify v1 invocation (which failed after Sourcify removed API v1) with a direct, keyless Node `fetch` client targeting `POST https://sourcify.dev/server/v2/verify/{chainId}/{address}` with `{ stdJsonInput, compilerVersion, contractIdentifier }` and a descriptive `User-Agent` header.
   - Resolves the exact build-info per contract via `.dbg.json` (with fallback scan of `artifacts/build-info/*.json`), polls `GET /server/v2/verify/{verificationId}` up to 120s per contract, treats `409` / `already_verified` as success, and prints match status, Sourcify repo URL (`full_match`/`partial_match`), and Basescan link.
4. **Dashboard continuity evidence (`docs/index.html`, `docs/app.js`, `docs/config.js`):**
   - Added a **Level continuity Δ** column to the On-Chain Rebalance History table displaying `|levelAfter - levelBefore|` in exact index points (e.g. `0.000000000000000512`, `title="512 wei"`).
   - Added a **Last rebalance** KPI sub-line (timestamp + trigger + Basescan tx link) when `rebalanceCount > 0` (hidden when `0`).
   - Verified `LevelComputed` event filter captures `initialize()`, `rebalance()`, and `poke()` emissions from `deployBlock`, added chronological sorting and `queryLogsSafe` chunked-range fallback for public RPC log limits.
   - Refreshed `docs/config.js` snapshot timestamps while preserving all deployed Base Sepolia contract addresses and `deployBlock: 69824124`.
5. **Docs populated with real addresses & URLs (`README.md`, `DEMO-SCRIPT.md`):**
   - Filled all 5 deployed Base Sepolia addresses with Basescan links, added the Live Demo Evidence mini-table (with `Rebalance tx: see BUILD-STATUS.md`), and set the real GitHub Pages (`https://yawiofjangia.github.io/indexforge/`) and repo (`https://github.com/yawiofjangia/indexforge`) URLs across `README.md` and `DEMO-SCRIPT.md` (X post draft updated to 272 weighted chars with `t.co`, ≤ 280).

### Pass-2 Verification Results
- **`npm run compile`:** PASS (clean, no contract changes; addresses unchanged).
- **`npm test`:** PASS — **29 / 29 passing**.
- **`npm run demo:local` (back-to-back x2):** PASS on both consecutive runs (diff `512 wei`, post-rebalance drift `1 bps`, `FORGE-3` isolation PASS, copy-paste summary printed).
- **Dashboard (`docs/`):** `node --check docs/app.js docs/config.js` clean; local HTTP serve returned HTTP 200 for all assets; Node VM render check confirmed `0.000000000000000512` (`512 wei`) continuity delta and `Last rebalance` KPI visibility for `FORGE-5` (hidden for `FORGE-3`).
- **Compliance grep:** Clean — zero hits outside Solidity `returns (` / NatSpec and negated compliance disclaimers.

## 9. Polish Pass 3 Changes & Verification (Live Dashboard Data Fixes)

### Root Causes Diagnosed
1. **Empty Rebalance History & LevelComputed History (Defect 1):**
   - `docs/config.js` listed `https://sepolia.base.org` first in `rpcUrls`, so live loads hit `sepolia.base.org` by default.
   - `sepolia.base.org` enforces a ~200-block limit on `eth_getLogs` and returned `413 Payload Too Large` on both the full-range query (`fromBlock: 69824124` to head, >20,500 blocks) and `queryLogsSafe`'s `step = 9000` fallback chunks.
   - `fetchLiveFromRpc` wrapped both `Rebalanced` and `LevelComputed` queries in silent `catch (_)` blocks, swallowing the `413` errors and returning `[]` without any error state, causing the UI to misrender RPC failures as `"No on-chain rebalance events recorded yet."` and `"0 on-chain points"`. (Event ABI signatures matched `artifacts/` exactly; the sole failure was RPC chunking + silent error swallowing.)
2. **Missing "Last rebalance" KPI Line for FORGE-5 (Defect 3):**
   - `renderDashboard` hid `#kpi-last-reb-wrap` whenever `data.rebalances.length === 0`, even when `rebalanceCount > 0`. Because Defect 1 emptied `data.rebalances`, the KPI line disappeared for FORGE-5 despite `rebalanceCount == 2`.
3. **FORGE-3 Live Switcher Race & State Isolation (Defect 2):**
   - `loadChainData(indexId)` lacked an async request-sequence guard (`loadSeq`), so switching from FORGE-5 to FORGE-3 while an in-flight RPC call (or 8s timeout) was still resolving could overwrite or mix stale state into the active view; switching also left prior index values visible without a loading transition.

### Fixes Implemented
- **`docs/config.js`:** Prioritized `https://base-sepolia-rpc.publicnode.com` ahead of `https://sepolia.base.org` in `rpcUrls` (full-range `eth_getLogs` succeeds in a single call on `publicnode`, with `sepolia.base.org` retained as fallback). Preserved all contract addresses, `deployBlock: 69824124`, and embedded snapshots.
- **`docs/app.js`:**
  - Lowered `queryLogsSafe` chunk size to `LOG_CHUNK_SIZE = 190` blocks (`<= 190`, within `sepolia.base.org`'s 200-block cap) with bounded concurrency (`LOG_CHUNK_CONCURRENCY = 5`), 1 retry per failed chunk, `console.warn`/`console.error` surfacing per failed chunk, and explicit `{ ok, logs, error }` return shape.
  - Propagated `rebalancesError` and `levelHistoryError` into `renderDashboard` so RPC log failures render a distinct `"History unavailable (RPC)"` state instead of the empty-history message; empty states only appear when queries succeed (`error === null`) with zero events.
  - Updated `loadChainData` to prefer an RPC whose state **and** log queries both succeed, fall back to the next RPC if logs fail, and guard every `await` with a monotonic `loadSeq` token so out-of-order responses from prior index selections are discarded. Live mode never reads from `cfg.snapshots`.
  - Updated the **Last rebalance** KPI line so it hides **only** when `rebalanceCount == 0`; when `rebalanceCount > 0` it renders timestamp, trigger (`DRIFT`/`SCHEDULE`), and Basescan tx link from the latest `Rebalanced` event (or `"history unavailable (RPC)"` if logs failed).
  - Exposed `window.INDEXFORGE_INTERNALS` so `scripts/check-dashboard-data.ts` executes the exact same ABI strings, RPC list, `LOG_CHUNK_SIZE`, `queryLogsSafe`, and `fetchLiveFromRpc` directly from `docs/config.js` + `docs/app.js`.
- **`scripts/check-dashboard-data.ts` + `package.json` (`npm run check:dashboard`):**
  - Imports `docs/config.js` + `docs/app.js` directly via Node VM (no duplicated constants), fetches live FORGE-5 and FORGE-3 via the dashboard code path, compares every field against independent direct contract reads using compiled `artifacts/` ABIs, and exits non-zero on any mismatch.

### Pass-3 Verification Results

#### `npm run check:dashboard` (live Base Sepolia)
```text
> indexforge@1.0.0 check:dashboard
> ts-node scripts/check-dashboard-data.ts

=== IndexForge Dashboard Live Data Verification ===
Source         : imported directly from docs/config.js + docs/app.js via Node VM
RPC list       : https://base-sepolia-rpc.publicnode.com, https://sepolia.base.org
Deploy block   : 69824124
Log chunk size : 190 blocks (must be <= 190)

--- FORGE-5 (indexId = 1) via https://base-sepolia-rpc.publicnode.com ---
Name           : FORGE-5
Level          : 1097.222456287864098948 (direct: 1097.222456287864098948)
Base level     : 1000.0
Divisor        : 0.911392210639956955 (direct: 0.911392210639956955)
Max drift (bps): 1 (direct: 1)
Rebalance count: 2 (direct: 2)
Upkeep due     : false (direct: false)
Rebalanced logs: 2 (error: null)
LevelComputed  : 5 points (error: null)
Consumer proof : checkpoint #2, level=1097.222456287864098948, tx=0x7028e80053d3b8f21c2a1103c0ffe2924e19498fc9195690625a6256e7b715ae
  Rebalance #1: trigger=DRIFT diffWei=512 block=69824207 tx=0xeeb3c93300a54e812333ab986e7c123cf16f7fca330973602556cb152ef6c739
  Rebalance #2: trigger=SCHEDULE diffWei=1193 block=69842749 tx=0x4da64c5871f9663ffcdbcef669ef683ab06ddedfbad683e6eb6d2f3dd62fe80c
[PASS] FORGE-5 dashboard path matches on-chain truth & direct contract reads

--- FORGE-3 (indexId = 2) via https://base-sepolia-rpc.publicnode.com ---
Name           : FORGE-3
Base level     : 500.0 (direct: 500.0)
Level          : 482.499999999999999733 (direct: 482.499999999999999733)
Divisor        : 1.0 (direct: 1.0)
Threshold (bps): 500 (direct: 500)
Max drift (bps): 1306 (direct: 1306)
Rebalance count: 0 (direct: 0)
Upkeep due     : true (direct: true)
Symbols        : NVDA/MSFT/AAPL (direct: NVDA/MSFT/AAPL)
Target weights : 4000/3500/2500 (direct: 4000/3500/2500)
Current weights: 2694/4715/2590 (direct: 2694/4715/2590)
Rebalanced logs: 0 (error: null)
LevelComputed  : 1 points (error: null)
[PASS] FORGE-3 dashboard path matches on-chain truth & direct contract reads

ALL DASHBOARD LIVE-DATA CHECKS PASSED.
```

- **Syntax check:** `node --check docs/app.js docs/config.js` — PASS.
- **Node VM DOM checks:**
  - Live FORGE-5 render: `Live · Base Sepolia`, `rebalanceCount = 2`, `Last rebalance` KPI visible (`SCHEDULE` + `0x4da64c58…`), `5 LevelComputed events` SVG sparkline, rebalance rows with `512 wei` and `1193 wei`.
  - Live FORGE-3 switch render: `Base 500.00`, `Divisor 1.000000`, `Threshold 500 bps`, `rebalanceCount = 0`, `Last rebalance` hidden, `UPKEEP DUE`, `NVDA 40.00% / MSFT 35.00% / AAPL 25.00%`, empty rebalance table message.
  - RPC log error state: renders `"History unavailable (RPC)"` in both sparkline and rebalance table and `"history unavailable (RPC)"` in `Last rebalance` KPI (distinct from empty state).
  - Snapshot fallback mode (no `ethers`): renders `Snapshot / RPC unreachable`, FORGE-5 (`1,082.50`, consumer strip hidden) and switches cleanly to FORGE-3 (`500.00` base, `593.75` level, `Last rebalance` hidden).
- **Local HTTP serve:** `index.html`, `style.css`, `config.js`, `app.js` all returned HTTP 200.
- **Compliance grep:** Clean — zero hits in `docs/` outside Solidity ABI `returns (` syntax and negated compliance disclaimers.

## 10. Polish Pass 4 Changes & Verification (Dashboard History Resilience)

### Context & Honest Diagnostic Note
- Node-side verification (`npm run check:dashboard`, `ethers` 6.13.4 full-range `queryFilter`, browser-header `curl` to `publicnode`) all returned the expected on-chain logs (`2` `Rebalanced` and `5` `LevelComputed` for FORGE-5; `0` / `1` for FORGE-3).
- However, in real Chromium browser checks (3 separate runs, waits up to 90s), live KPIs and constituents rendered correctly while Rebalance History showed the empty state and Level History showed 0 points. Because console access was unavailable in the verification browser, the exact browser-side RPC failure mode could not be observed directly. Rather than guessing, Pass 4 resolves this architecturally via progressive loading, a dual-source Blockscout v2 fallback, and visible per-panel diagnostics.

### Architectural Changes
1. **Progressive history loading (`docs/app.js`):**
   - Split `fetchLiveFromRpc` into `fetchCoreFromRpc` (pure `eth_calls` only — config, level, weights, drift, state, counts, prices, consumer `latestCheckpoint`, rendered immediately under the 20s `RPC_TIMEOUT_MS` race) and `fetchHistoryWithFallback` (runs after core render under its own 60s `HISTORY_TIMEOUT_MS` budget, updating only the history panels, Last-rebalance KPI, and consumer checkpoint tx link).
   - While history loads, panels display `"Loading history…"` (distinct from empty and error states). History failures never block, delay, or overwrite core rendering, and index switching cancels/ignores stale history loads via `loadSeq`.
2. **Blockscout v2 fallback source (`docs/app.js`):**
   - If RPC log queries error, time out, or return `0` `Rebalanced` logs while `rebalanceCount > 0` (or `0` `LevelComputed` while `initialized == true`, or missing consumer checkpoint tx when `checkpointCount > 0`), the dashboard fetches `https://base-sepolia.blockscout.com/api/v2/addresses/{address}/logs` (following `next_page_params`, capped at `BLOCKSCOUT_MAX_PAGES = 5`).
   - Filters by `topic0` + `indexId` topic, decodes raw `topics` + `data` via `ethers.Interface.parseLog` (cross-checking `levelBefore`/`levelAfter` against Blockscout's decoded params rather than trusting them blindly), merges with any RPC logs, dedupes by `txHash:logIndex`, and sorts chronologically.
3. **Visible diagnostics & strict empty-state gating (`docs/index.html`, `docs/style.css`, `docs/app.js`):**
   - Added muted `.history-diag` lines (`#sparkline-diag`, `#rebalances-diag`) beneath both history panels reporting source (`RPC`, `Blockscout fallback`, `RPC + Blockscout`, `snapshot`, or `none`), event count, and error summaries when any source fails.
   - `"No on-chain rebalance events recorded yet."` now renders **only** when at least one source completed successfully with zero events **and** `rebalanceCount == 0`. When `rebalanceCount > 0` and no source returns events, the table renders `"History unavailable — on-chain count is N but event sources returned none (see diagnostics)."`
4. **Cache-busting (`docs/index.html`):**
   - Updated script tags to `./config.js?v=4` and `./app.js?v=4` to bypass GitHub Pages' `max-age=600` cache. **Convention:** bump `?v=N` in `docs/index.html` on every future edit to `docs/config.js` or `docs/app.js`.
5. **Extended `check:dashboard` (`scripts/check-dashboard-data.ts`):**
   - Added assertions covering (a) RPC path, (b) live Blockscout fallback parser parity, (c) simulated RPC-empty stub recovering full history via Blockscout fallback, and (d) progressive render ordering (`fetchCoreFromRpc` resolving without log queries or history keys).

### Pass-4 Verification Results

#### `npm run check:dashboard` (live Base Sepolia + Blockscout v2)
```text
> indexforge@1.0.0 check:dashboard
> ts-node scripts/check-dashboard-data.ts

=== IndexForge Dashboard Live Data Verification ===
Source         : imported directly from docs/config.js + docs/app.js via Node VM
RPC list       : https://base-sepolia-rpc.publicnode.com, https://sepolia.base.org
Deploy block   : 69824124
Log chunk size : 190 blocks (must be <= 190)

--- FORGE-5 (indexId = 1) via https://base-sepolia-rpc.publicnode.com ---
Name           : FORGE-5
Level          : 1097.222456287864098948 (direct: 1097.222456287864098948)
Base level     : 1000.0
Divisor        : 0.911392210639956955 (direct: 0.911392210639956955)
Max drift (bps): 1 (direct: 1)
Rebalance count: 2 (direct: 2)
Upkeep due     : false (direct: false)
Rebalanced logs: 2 (error: null)
LevelComputed  : 5 points (error: null)
Consumer proof : checkpoint #2, level=1097.222456287864098948, tx=0x7028e80053d3b8f21c2a1103c0ffe2924e19498fc9195690625a6256e7b715ae
  Rebalance #1: trigger=DRIFT diffWei=512 block=69824207 tx=0xeeb3c93300a54e812333ab986e7c123cf16f7fca330973602556cb152ef6c739
  Rebalance #2: trigger=SCHEDULE diffWei=1193 block=69842749 tx=0x4da64c5871f9663ffcdbcef669ef683ab06ddedfbad683e6eb6d2f3dd62fe80c
[PASS] FORGE-5 dashboard path matches on-chain truth & direct contract reads

--- FORGE-3 (indexId = 2) via https://base-sepolia-rpc.publicnode.com ---
Name           : FORGE-3
Base level     : 500.0 (direct: 500.0)
Level          : 482.499999999999999733 (direct: 482.499999999999999733)
Divisor        : 1.0 (direct: 1.0)
Threshold (bps): 500 (direct: 500)
Max drift (bps): 1306 (direct: 1306)
Rebalance count: 0 (direct: 0)
Upkeep due     : true (direct: true)
Symbols        : NVDA/MSFT/AAPL (direct: NVDA/MSFT/AAPL)
Target weights : 4000/3500/2500 (direct: 4000/3500/2500)
Current weights: 2694/4715/2590 (direct: 2694/4715/2590)
Rebalanced logs: 0 (error: null)
LevelComputed  : 1 points (error: null)
[PASS] (a) RPC path: FORGE-5 & FORGE-3 match on-chain truth & direct contract reads

--- (b) Blockscout fallback parser (live fetch) ---
Blockscout FORGE-5 Rebalanced   : 2 events (pages: 1)
Blockscout FORGE-5 LevelComputed: 5 points (pages: 1)
Blockscout FORGE-3 Rebalanced   : 0 events
Blockscout FORGE-3 LevelComputed: 1 points
[PASS] (b) Blockscout fallback parser matches RPC Rebalanced set & LevelComputed counts

--- (c) Simulated RPC-empty case (stub RPC logs -> []) ---
Fallback Rebalanced   : 2 (source: Blockscout fallback, diag: Source: Blockscout fallback · 2 events · RPC: 0 logs returned; Blockscout: ok)
Fallback LevelComputed: 5 (source: Blockscout fallback, diag: Source: Blockscout fallback · 5 events · RPC: 0 logs returned; Blockscout: ok)
Fallback Consumer tx  : 0x7028e80053d3b8f21c2a1103c0ffe2924e19498fc9195690625a6256e7b715ae
[PASS] (c) Simulated RPC-empty case recovers full history via Blockscout fallback

--- (d) Progressive render ordering (fetchCoreFromRpc) ---
Core fields verified: name=FORGE-5, rebalanceCount=2, initialized=true, no rebalances/levelHistory keys, consumerProof.txHash=null
[PASS] (d) Progressive render ordering verified (core resolves without log queries)

ALL DASHBOARD LIVE-DATA CHECKS PASSED.
```

- **`npm test`:** PASS — **29 / 29 passing**.
- **Syntax check:** `node --check docs/app.js docs/config.js` — PASS.
- **Local HTTP serve:** `/`, `/style.css`, `/config.js?v=4`, `/app.js?v=4` all returned HTTP 200.
- **Node VM DOM checks:** Snapshot fallback renders snapshot rows + SVG sparkline + `"Source: snapshot"` diagnostics; progressive loading state renders `"Loading history…"`; `rebalanceCount > 0` with zero events renders `"History unavailable — on-chain count is 2..."` instead of empty state; `rebalanceCount == 0` with ok source renders `"No on-chain rebalance events recorded yet."`.
- **Compliance grep:** Clean — zero hits outside JS `return`, Solidity ABI `returns (`, and negated compliance disclaimers.


