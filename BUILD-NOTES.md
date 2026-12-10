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
