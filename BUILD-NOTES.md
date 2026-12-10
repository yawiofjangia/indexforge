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
# 1. Deploy MockPriceFeed, IndexRegistry, IndexCalculator, RebalanceKeeper;
#    seed mock prices; create & initialize FORGE-5; write deployments/base-sepolia.json;
#    and update docs/config.js with the live Base Sepolia addresses + deployBlock.
DEPLOYER_KEY_FILE=/path/to/deployer-key.json npm run deploy:sepolia
# (or: DEPLOYER_PRIVATE_KEY=0x... npm run deploy:sepolia)

# 2. Run the live rebalance-cycle demonstration against Base Sepolia
#    (updates NVDA & MSFT mock prices, triggers drift rebalance, prints Basescan tx links).
DEPLOYER_KEY_FILE=/path/to/deployer-key.json npm run demo:sepolia
```

After deployment:
1. Update the contract address table and GitHub Pages URL in `README.md`.
2. Commit `deployments/base-sepolia.json`, `docs/config.js`, and `README.md`, then push to GitHub and enable GitHub Pages serving `/docs`.

## 6. CRITERIA.md Items Deferred to Submission Phase

All code, testing, and compliance requirements in `CRITERIA.md` are satisfied locally. The following external contest steps were intentionally not executed in this build run per instructions:
- Live Base Sepolia deployment (awaiting funded testnet wallet).
- Pushing to GitHub and enabling GitHub Pages.
- Recording the public Loom demo video, posting on X tagging `@buildonbase`, and submitting the official form (`https://forms.gle/VRVdzrCpBsSBXHNQA`) before **Dec 12, 2026 23:59 UTC**.
