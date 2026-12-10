# IndexForge — Loom Demo Script (≤ 2 Minutes)

Target length: **1:50 – 1:55** (under 2 minutes). Tone: plain, factual, technical — no hype, no performance claims.

---

## Pre-Open Browser Tabs (Before Recording)

Open these 4 tabs in order so transitions are instant:

1. **Tab 1 — Static Dashboard:** `https://yawiofjangia.github.io/indexforge/` (defaulting to `#1 FORGE-5`, live on Base Sepolia)
2. **Tab 2 — Basescan Rebalance Tx:** `https://sepolia.basescan.org/tx/<REBALANCE_TX_HASH>` (event logs tab expanded showing `Rebalanced`; see `BUILD-STATUS.md`)
3. **Tab 3 — GitHub README (Architecture & Composability):** `https://github.com/yawiofjangia/indexforge#why-this-is-a-primitive-composability`
4. **Tab 4 — Verified Source on Sourcify:** `https://sourcify.dev/#/lookup/0xc13019455F15ce36ca22927527cc339Ca33caA95`

---

## Shot List (7 Shots · Total 1:55)

| Shot | Time | Tab / Action | Narration (Plain English) |
| --- | --- | --- | --- |
| **1. Intro & Scope** | 0:00 – 0:15 | Tab 1 — Dashboard top header, compliance strip, live Base Sepolia badge | "This is IndexForge, a composable, read-only on-chain index primitive built on Base Sepolia for the Programmable Stock Markets track. It isolates the index-calculation and rebalancing layer with zero trading, zero custody, and zero token issuance." |
| **2. FORGE-5 Live State** | 0:15 – 0:35 | Tab 1 — Scroll KPIs, `LevelComputed` sparkline, Constituents & Drift table (show price age) | "Here is FORGE-5, a five-constituent basket reading 8-decimal mock prices directly from Base Sepolia. The dashboard shows the live divisor-adjusted level, current floor-division weights, signed drift bars, and price freshness." |
| **3. Multi-Index Isolation** | 0:35 – 0:50 | Tab 1 — Use the top-right Index switcher `<select>` to switch `#1 FORGE-5` → `#2 FORGE-3`, then back to `FORGE-5` | "IndexRegistry is permissionless and hosts multiple independent baskets side by side. Switching to FORGE-3 shows a separate three-constituent index with its own 500 base level, 500-bps drift threshold, and zero rebalances — completely untouched when FORGE-5 rebalanced." |
| **4. On-Chain Rebalance & Divisor Continuity** | 0:50 – 1:10 | Tab 1 Rebalance History row → click tx link / switch to Tab 2 (Basescan `Rebalanced` log) | "When mock prices pushed FORGE-5 past its 300-bps drift threshold, anyone could call RebalanceKeeper.performUpkeep. On Basescan, the Rebalanced event shows levelBefore and levelAfter matching to within a few hundred wei while the divisor adjusted cleanly to reset weights." |
| **5. Composability Proof** | 1:10 – 1:25 | Tab 1 Consumer Proof strip → switch to Tab 3 (`IIndexCalculator` snippet & `IndexLevelConsumer`) | "IndexForge is a primitive other contracts can compose with via IIndexCalculator — reading a live level takes five lines of Solidity. We deployed IndexLevelConsumer as a live example that records auditable on-chain checkpoints with zero value transfer." |
| **6. Trust Model & Verified Source** | 1:25 – 1:40 | Tab 4 — Sourcify verified `IndexCalculator` source (`setKeeper` one-time lock) | "All five deployed contracts are verified on Sourcify, non-upgradeable, and have no admin pause. IndexCalculator.setKeeper can only be called once at deployment, making the rebalance rule enforcer immutable." |
| **7. Compliance Close** | 1:40 – 1:55 | Tab 1 — Hold on top compliance strip & footer disclaimers | "To close: IndexForge runs on Base Sepolia testnet using mock prices and is strictly informational infrastructure. There is no trading, no swap routing, no token issuance, and no investment advice — ticker symbols are opaque labels only." |

---

## Recording Fallbacks

- **If Base Sepolia RPC is slow or rate-limited:** Do not wait on a spinner. Let the dashboard fall back to its `Snapshot / RPC unreachable` badge, point out the badge honestly ("the UI degrades gracefully to an embedded verified snapshot when public testnet RPCs are unreachable"), and demonstrate the FORGE-5 / FORGE-3 switcher in snapshot mode.
- **If Basescan lags or fails to index a fresh tx:** Show the exact `Rebalanced` transaction hash and `levelBefore` / `levelAfter` output from `BUILD-STATUS.md` (or terminal output from `npm run demo:sepolia`) alongside the Sourcify verified contract tab.

---

## X Post Draft (≤ 280 Characters)

```text
Built IndexForge for @buildonbase (Programmable track — "build-your-own stock indexes").

Read-only composable index primitive on Base Sepolia: divisor rebalancing, multi-index registry & IIndexCalculator proof.

Demo: https://yawiofjangia.github.io/indexforge/
Repo: https://github.com/yawiofjangia/indexforge
```

*(272 weighted characters on X after `t.co` wraps both URLs to 23 characters each — safely ≤ 280.)*

---

## Submission Form Field Checklist

Prepare these fields before opening the official form (`https://forms.gle/VRVdzrCpBsSBXHNQA`):

- [ ] **X Post Link:** Public URL of the post above tagging `@buildonbase`
- [ ] **Track:** `Programmable Stock Markets`
- [ ] **Project Name:** `IndexForge`
- [ ] **Short Description:** Composable, read-only on-chain index primitive for tokenized stocks on Base Sepolia (divisor-method calculation, permissionless registry, Chainlink-Automation-compatible rebalance keeper, `IIndexCalculator` + `IndexLevelConsumer` example; testnet mock prices, informational only, no trading or token issuance).
- [ ] **GitHub Repository URL:** `https://github.com/yawiofjangia/indexforge`
- [ ] **Live Dashboard URL (GitHub Pages):** `https://yawiofjangia.github.io/indexforge/`
- [ ] **Loom Demo Video URL:** Public Loom link (≤ 2 min)
- [ ] **Base Sepolia Contract Addresses** (from `deployments/base-sepolia.json`):
  - `MockPriceFeed`: `0x8DC746Ac4A835A54281Df24804350d559baA97b0`
  - `IndexRegistry`: `0x587007e86F3D8568919A0294233846FA55DC01eb`
  - `IndexCalculator`: `0xc13019455F15ce36ca22927527cc339Ca33caA95`
  - `RebalanceKeeper`: `0x23953f3ccbf08102192Edd5F3eD8e7A8CDf78509`
  - `IndexLevelConsumer`: `0x8E16212ceE775289BE9f1b6ED799D316a1F922B3`
