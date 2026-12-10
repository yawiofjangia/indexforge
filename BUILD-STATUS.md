# IndexForge — Build Status (2026-12-10)

Base Stocks Maxxing Season, Programmable Stock Markets track. Build run complete; submission (Loom demo on X + official form) is scheduled for the Dec 12 session, before the Dec 12, 2026 23:59 UTC deadline.

## Links

- Repo: https://github.com/yawiofjangia/indexforge (public)
- Dashboard (GitHub Pages): https://yawiofjangia.github.io/indexforge/
- Official Rules: https://www.base.org/stocksmaxxing/rules · Quest Page: https://www.base.org/stocksmaxxing
- Submission form (Dec 12): https://forms.gle/VRVdzrCpBsSBXHNQA
- Demo presenter script: DEMO-SCRIPT.md · Executable demo: scripts/demo.ts (`npm run demo:sepolia`, idempotent)

## Deployed contracts — Base Sepolia (chainId 84532)

Deployer: `0xE3145a1c882F6c203C02376d9808f3862795046b` (testnet-only wallet; funded via Google Cloud Sepolia faucet 0.05 ETH → official L1StandardBridge `0xfd0Bf71F60660E2f608ed56e1659C450eB113120`, bridge tx `0xe1a6bbc8d39abd2696d6163822108d92d12faeda58de691bd900f439d055e8cd`; 0.04 ETH credited, ~0.03996 remaining after all runs).

| Contract | Address | Source |
|---|---|---|
| MockPriceFeed | `0x8DC746Ac4A835A54281Df24804350d559baA97b0` | Sourcify full_match |
| IndexRegistry | `0x587007e86F3D8568919A0294233846FA55DC01eb` | Sourcify full_match |
| IndexCalculator | `0xc13019455F15ce36ca22927527cc339Ca33caA95` | Sourcify full_match |
| RebalanceKeeper | `0x23953f3ccbf08102192Edd5F3eD8e7A8CDf78509` | Sourcify full_match |
| IndexLevelConsumer (example) | `0x8E16212ceE775289BE9f1b6ED799D316a1F922B3` | Sourcify full_match |

Sourcify repo pattern: https://repo.sourcify.dev/contracts/full_match/84532/<address>/ — all 5 verified via Sourcify API v2 (`npm run verify:sourcify`, exit 0, "All 5 deployed contracts verified").

Demo indexes: FORGE-5 = indexId 1 (AAPL/MSFT/NVDA/AMZN/GOOGL, 3000/2500/2000/1500/1000 bps, interval 3600s, drift threshold 300 bps, baseLevel 1000); FORGE-3 = indexId 2 (NVDA/MSFT/AAPL, 4000/3500/2500, 86400s, 500 bps, base 500). Create txs: FORGE-5 `0x4d95d2ec2039c145a5e1c45c6892fbf6ea07ac26c9ac55c3df2bc4aaa74b43bb`, FORGE-3 `0x7c9e9e4bb756984048878b93adf19eddf1748b44eca1a52e71f296b21f4626ed`, initial consumer checkpoint `0x6e948461ad98c0364e37894bfec63c9aa0ed9db57c7154acc6b7ad363e4fdecd`.

## Verification outputs (all independently re-run by the orchestrator, not only builder-reported)

- `npm run compile`: clean, 0 errors / 0 warnings (Solidity 0.8.24, optimizer 200 runs).
- `npm test`: **29/29 passing** (MockPriceFeed 4, IndexRegistry 8, IndexCalculator 6, RebalanceKeeper 5, End-to-End 1, Consumer & multi-index isolation 3, keeper-lock 2).
- `npm run demo:local` ×2 back-to-back: PASS both (idempotent); continuity diff 512 wei, post-rebalance drift 1 bps, FORGE-3 isolation PASS.
- `npm run demo:sepolia` run 2 (full cycle on live testnet, exit 0): baseline restored → price move → max drift 1272 bps → checkUpkeep true → rebalance → continuity diff **1193 wei** (≤1e12 PASS) → restored weights (drift 1 bps) → poke → consumer checkpoint → FORGE-3 isolation PASS. Run 1 had already completed a DRIFT-triggered rebalance on-chain (diff 512 wei) before a post-rebalance poke ran out of gas due to public-RPC gas underestimation; fixed with 130% buffered estimates + resilient retries, proven by run 2.
- On-chain Rebalanced events (independent RPC read): #1 trigger=DRIFT diffWei=512 tx `0xeeb3c93300a54e812333ab986e7c123cf16f7fca330973602556cb152ef6c739`; #2 trigger=SCHEDULE diffWei=1193 tx `0x4da64c5871f9663ffcdbcef669ef683ab06ddedfbad683e6eb6d2f3dd62fe80c`. Both keeper triggers demonstrated live.
- Live state at verification: FORGE-5 level 1097.222456, drift 1 bps, rebalanceCount 2, divisor 0.911392; FORGE-3 level 482.500000, rebalanceCount 0 (drift 1306 bps from shared mock-price moves — its own rebalance is due, correctly untouched by FORGE-5's cycle); consumer latestCheckpoint matches live level.
- Run-2 txs: seed reset `0x963eeb2ffd85f3497990a95fbb3cb61becfb09b1bf99bf21c899c20173d249ba`; baseline poke `0xe62fab2e54954a78fab47aaecee67d143cf279fdd01f75c435a99b43e195b5ca`; price move `0x4061743138c3261d308e9a27e0aa1b49976b9e5fa7d7d26d04076a92ddea198d`; rebalance `0x4da64c5871f9663ffcdbcef669ef683ab06ddedfbad683e6eb6d2f3dd62fe80c`; post-rebalance poke `0xd20cbf4d792a900d46994f3e15e00bd09d26b08073f803e6923e523a26b91809`; checkpoint `0x7028e80053d3b8f21c2a1103c0ffe2924e19498fc9195690625a6256e7b715ae`.
- Compliance grep over contracts/docs/README/DEMO-SCRIPT: no trading/token/advice hits outside Solidity `returns (` syntax and negated disclaimers. No ERC-20, no value-transfer functions, no wallet-connect trading UI.
- Local evidence files (not in public repo): demo-sepolia-run2.log, sourcify-run2.log, CRITERIA.md, CURSOR-BRIEF.md, POLISH-1.md, POLISH-2.md, cursor-*.log in the work dir.

## Rules surprises found while re-reading the Official Rules + Quest Page (2026-12-10)

1. **Judging criteria are referenced but not published.** Rules §7 says judges score against "the criteria included on the Quest Page, weighted equally unless the Quest Page sets different weights" — the Quest Page lists no criteria or weights (only a footer change-notice mentioning them). We built to maximize visible Base integration, track fit, working-demo quality, and compliance clarity; re-check the page on Dec 12 before submitting.
2. **Winner counts / prize splits unpublished** despite Rules §3/§10 saying track sections set them out. Programmable Base pool is $20,000 (headline $23,000 incl. partner rewards).
3. Page arithmetic inconsistency: track headlines sum to $105,000 vs FAQ's $100,000+ ($50k Base + $48k partner + $6k build-in-public). Recorded as-is; does not affect our track.
4. Confirmed in our favor: testnet submissions "will not be judged less favorably" (Rules §5); token launch optional; registration not required to submit; projects enabling trading for US users are ineligible (FAQ) — our read-only, no-trading design is squarely eligible. Programmable track's first-listed build idea is literally "Build-your-own stock indexes."

## Dec 12 handoff checklist

1. Re-check Quest Page for judging criteria / deadline changes.
2. Optionally re-run `npm run demo:sepolia` right before recording so the dashboard shows a fresh rebalance (idempotent; ~0.00004 ETH per run, deployer funded).
3. Record ≤2-min Loom per DEMO-SCRIPT.md (tabs: dashboard, Basescan rebalance tx, README architecture, Sourcify contract page).
4. Post on X tagging @buildonbase (draft in DEMO-SCRIPT.md), then submit https://forms.gle/VRVdzrCpBsSBXHNQA with the X link, Programmable track, repo + dashboard + contract addresses — before Dec 12, 2026 23:59 UTC (Dec 13 08:59 JST).
5. If shortlisted/winner: respond within 7 days with ID/tax/wallet documents (Rules §9) — needs the user.

## Dashboard live verification addendum (2026-12-10 17:52 JST)

Post-deploy browser verification initially caught three dashboard defects (empty event history in-browser despite Node-side checks passing, a FORGE-3 switcher race, missing Last-rebalance line). Fixed across polish passes 3–4 (commits 2b17eb6, 0da67f4): 190-block chunked log queries with error surfacing, publicnode-first RPC order, loadSeq stale-response guard, progressive history loading (core renders immediately; history loads async under a 60s budget), Blockscout API fallback source with parseLog cross-checks, visible per-panel source diagnostics, and `?v=4` cache-busting. `npm run check:dashboard` now asserts RPC path, Blockscout parser parity, simulated RPC-empty recovery, and progressive ordering — all PASS.

Final real-browser verification (90s+60s waits) at https://yawiofjangia.github.io/indexforge/: FORGE-5 level 1,097.22, divisor 0.911392, drift 1 bps (threshold 300), rebalance count 2; Last rebalance 2026-12-10 08:13:38 UTC · SCHEDULE · 0x4da64c58…; Rebalance History 2 rows (DRIFT Δ=512 wei tx 0xeeb3c933…, SCHEDULE Δ=1193 wei tx 0x4da64c58…), diagnostics "Source: RPC · 2 events"; Level History 5 points. FORGE-3: level 482.50, base 500, divisor 1.000000, weights NVDA 26.94/MSFT 47.15/AAPL 25.90, drift 1306 bps (threshold 500), count 0, UPKEEP DUE; Level History 1 point; Rebalance History correctly empty ("Source: RPC · 0 events"). All values match independent on-chain reads. Note: the exact browser-side RPC failure mode from the first checks could not be observed directly (no console access in the verification browser); the dual-source design covers it regardless, and the final pass loaded history via RPC.
