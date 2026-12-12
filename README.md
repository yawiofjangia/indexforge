# IndexForge

**A composable, read-only on-chain index primitive for tokenized stocks on Base.**

> **Notice:** IndexForge is an informational prototype deployed on **Base Sepolia testnet** using mock price data. It contains **no trading**, **no swaps**, **no custody**, and **no token issuance**. Nothing in this repository or dashboard is investment advice or a performance claim. Ticker symbols (`AAPL`, `MSFT`, `NVDA`, `AMZN`, `GOOGL`) are opaque labels only and confer no ownership, voting, or dividend rights in any company. Not affiliated with Base, Coinbase, or any referenced issuer.

---

## Track Fit — Programmable Stock Markets

IndexForge is built for the **Programmable Stock Markets** track of Base Stocks Maxxing:

> *"Create net-new stock market primitives, e.g., custom portfolios, indexes, structured products, financial infrastructure."*  
> First-listed track idea: **"Build-your-own stock indexes"**

### Judging-Fit Scope Table

| Programmable Track Idea | IndexForge Status | Scope & Design Rationale |
| --- | --- | --- |
| **Build-your-own stock indexes** | **Built** | Permissionless `IndexRegistry`, divisor-method `IndexCalculator` (`IIndexCalculator`), Chainlink-Automation-compatible `RebalanceKeeper`, two live demo baskets (`FORGE-5` and `FORGE-3`), and `IndexLevelConsumer`. |
| **Options / derivatives desks** | Deliberately excluded | Excluded by design because contest rules prohibit enabling trading for US users and require securities-law compliance. |
| **Stock-backed borrowing / lending** | Deliberately excluded | Excluded by design to keep the primitive strictly non-custodial, zero-value-transfer, and compliant with rules §6. |
| **Prediction markets / structured payoffs** | Deliberately excluded | Excluded by design — IndexForge provides pure on-chain index measurement without wagering, settlement, or token issuance. |

IndexForge isolates the core index-calculation layer into a clean, permissionless, composable smart-contract primitive:
- Anyone can define a rules-based basket (`IndexRegistry`) with 2–20 constituents, basis-point target weights, a rebalance cadence, and a drift threshold.
- Any downstream protocol or dashboard can read live divisor-adjusted index levels, current constituent weights, and drift via `IIndexCalculator`.
- Anyone (or Chainlink Automation on mainnet) can trigger verifiable, divisor-adjusted rebalances once schedule or drift conditions hold on-chain (`RebalanceKeeper`), maintaining continuous index levels across rebalances. `IndexCalculator.setKeeper` is wired once at deployment and permanently locked (`KeeperAlreadySet`), making the rebalance rule enforcer immutable.

---

## Why This Is a Primitive (Composability)

IndexForge exposes a minimal, stable read interface — `IIndexCalculator` — so external contracts, analytics backends, or higher-order primitives can consume live on-chain index levels and drift without trusting off-chain APIs:

- **Read surface (`IIndexCalculator.sol`):** `computeLevel(indexId)`, `currentWeights(indexId)`, `driftBps(indexId)`, `getIndexState(indexId)`, `isInitialized(indexId)`, `initializedAt(indexId)`, and the `LevelComputed` event.
- **5-line Solidity integration:**

```solidity
import {IIndexCalculator} from "./IIndexCalculator.sol";

contract MyIndexReader {
    function readLevel(IIndexCalculator calc, uint256 indexId) external view returns (uint256) {
        return calc.computeLevel(indexId);
    }
}
```

- **Deployed composability proof (`IndexLevelConsumer.sol`):** An informational third-party consumer contract that reads `computeLevel` and `driftBps` from `IIndexCalculator`, stores auditable checkpoints (`{level, driftBps, timestamp, caller}`), and emits `CheckpointRecorded` — with zero value movement, no trading hooks, and no payout logic.
- **Index-of-indexes roadmap:** Because `IndexCalculator` outputs deterministic 18-decimal levels, a thin `IPriceFeed` adapter wrapping `IIndexCalculator.computeLevel` can register composite indexes whose constituents are themselves on-chain indexes.

---

## Live Links

| Resource | Link |
| --- | --- |
| Static Dashboard (GitHub Pages) | https://yawiofjangia.github.io/indexforge/ (serves `/docs`, enabled after push; automatically falls back to embedded snapshot for `FORGE-5` and `FORGE-3` if RPC is unreachable) |
| GitHub Repository | https://github.com/yawiofjangia/indexforge |
| Network | Base Sepolia (`chainId: 84532`) |
| Explorer | https://sepolia.basescan.org |
| Sourcify Verification | https://sourcify.dev (run `npm run verify:sourcify` via Sourcify API v2) |
| Official Contest Rules | https://www.base.org/stocksmaxxing/rules |

---

## Architecture

```mermaid
flowchart LR
    U[Any Builder / Contract] -->|createIndex| R[IndexRegistry]
    F[IPriceFeed / MockPriceFeed\n8-dec prices] -->|getPrice / latestRoundData| C[IndexCalculator\nimplements IIndexCalculator]
    R -->|getIndex config| C
    R -->|rules: interval & drift| K[RebalanceKeeper\nChainlink Automation UI]
    C -->|driftBps / rebalance| K
    C -->|IIndexCalculator view| E[IndexLevelConsumer\n3rd-party checkpoint example]
    K -->|Rebalanced events| D[Static Dashboard\ndocs/ via ethers v6]
    C -->|computeLevel / LevelComputed| D
    E -->|latestCheckpoint / proof strip| D
    F -->|mock prices & age| D
```

---

## Contracts

| Contract | Role | Base Sepolia Address |
| --- | --- | --- |
| `IPriceFeed.sol` | Read-only price interface (`getPrice` + Chainlink AggregatorV3-shaped `latestRoundData`) | _Interface (not deployed)_ |
| `IIndexCalculator.sol` | Read-only composability interface (`computeLevel`, `currentWeights`, `driftBps`, `getIndexState`, `LevelComputed`) | _Interface (not deployed)_ |
| `MockPriceFeed.sol` | Testnet-only owner-managed 8-decimal mock price feed | [`0x8DC746Ac4A835A54281Df24804350d559baA97b0`](https://sepolia.basescan.org/address/0x8DC746Ac4A835A54281Df24804350d559baA97b0) |
| `IndexRegistry.sol` | Permissionless registry for index basket definitions (no admin pause, non-upgradeable) | [`0x587007e86F3D8568919A0294233846FA55DC01eb`](https://sepolia.basescan.org/address/0x587007e86F3D8568919A0294233846FA55DC01eb) |
| `IndexCalculator.sol` | Divisor-method level, floor-division weights, drift bps, `poke`, one-time immutable keeper wiring | [`0xc13019455F15ce36ca22927527cc339Ca33caA95`](https://sepolia.basescan.org/address/0xc13019455F15ce36ca22927527cc339Ca33caA95) |
| `RebalanceKeeper.sol` | Chainlink-Automation-compatible `checkUpkeep` / `performUpkeep` for schedule & drift rebalances | [`0x23953f3ccbf08102192Edd5F3eD8e7A8CDf78509`](https://sepolia.basescan.org/address/0x23953f3ccbf08102192Edd5F3eD8e7A8CDf78509) |
| `examples/IndexLevelConsumer.sol` | Deployed third-party composability example recording auditable `IIndexCalculator` checkpoints | [`0x8E16212ceE775289BE9f1b6ED799D316a1F922B3`](https://sepolia.basescan.org/address/0x8E16212ceE775289BE9f1b6ED799D316a1F922B3) |

### Live Demo Evidence (Base Sepolia)

| Milestone | Transaction | Block |
| --- | --- | ---: |
| Create `FORGE-5` (`indexId = 1`) | [`0x4d95d2ec2039…74b43bb`](https://sepolia.basescan.org/tx/0x4d95d2ec2039c145a5e1c45c6892fbf6ea07ac26c9ac55c3df2bc4aaa74b43bb) | `69824141` |
| Create `FORGE-3` (`indexId = 2`) | [`0x7c9e9e4bb756…f4626ed`](https://sepolia.basescan.org/tx/0x7c9e9e4bb756984048878b93adf19eddf1748b44eca1a52e71f296b21f4626ed) | `69824150` |
| Initial `IndexLevelConsumer` checkpoint | [`0x6e948461ad98…3e4fdecd`](https://sepolia.basescan.org/tx/0x6e948461ad98c0364e37894bfec63c9aa0ed9db57c7154acc6b7ad363e4fdecd) | `69824165` |
| Rebalance #1 (DRIFT trigger, level continuity Δ=512 wei) | [`0xeeb3c93300a5…c739`](https://sepolia.basescan.org/tx/0xeeb3c93300a54e812333ab986e7c123cf16f7fca330973602556cb152ef6c739) | — |
| Rebalance #2 (SCHEDULE trigger, Δ=1193 wei) | [`0x4da64c5871f9…80c`](https://sepolia.basescan.org/tx/0x4da64c5871f9663ffcdbcef669ef683ab06ddedfbad683e6eb6d2f3dd62fe80c) | — |
| Rebalance #3 (SCHEDULE trigger, Δ=2 wei, divisor 0.911392 → 0.755858) | [`0xc2c43ec4d4e5…017`](https://sepolia.basescan.org/tx/0xc2c43ec4d4e5caa6d01df49d2da6bfa6399dca570d0901e69ead80aef2f7e017) | — |
| `IndexLevelConsumer` checkpoint (post-rebalance #3) | [`0xbb6a1d78d794…538`](https://sepolia.basescan.org/tx/0xbb6a1d78d794d9dbfa0e1d64f10c83f9b0d521c4f7b1b246c5b0bb304eddd538) | — |

### Demo Indexes Registered on Deployment

| Index ID | Name | Constituents & Target Weights (bps) | Rebalance Interval | Drift Threshold | Base Level |
| ---: | --- | --- | ---: | ---: | ---: |
| `1` | `FORGE-5` | `AAPL` 3000, `MSFT` 2500, `NVDA` 2000, `AMZN` 1500, `GOOGL` 1000 | 3,600 s (1 h) | 300 bps (3.00%) | `1000.00` |
| `2` | `FORGE-3` | `NVDA` 4000, `MSFT` 3500, `AAPL` 2500 | 86,400 s (24 h) | 500 bps (5.00%) | `500.00` |

---

## Divisor Methodology & Worked Example

IndexForge uses the standard **divisor method** (the same continuous-level accounting used by traditional equity indexes):

- Feed prices \(p_i\) use **8 decimals** (`PRICE_SCALE = 1e8`).
- Index shares \(s_i\), `divisor`, `baseLevel`, and output `level` use **18 decimals** (`WAD = 1e18`).
- Target weights \(w_i\) use **basis points** (`BPS_DENOM = 10_000`, \(\sum w_i = 10{,}000\)).

### 1. Initialization (`initialize`)

At initialization, `divisor = 1e18` (`1.0`), and each constituent's index share count is sized to match its target weight at `baseLevel`:

\[
s_i = \left\lfloor \frac{\text{baseLevel} \cdot w_i \cdot 10^8}{10{,}000 \cdot p_i} \right\rfloor
\]

The live index level is:

\[
\text{rawSum} = \sum_i s_i \cdot p_i, \qquad \text{level} = \left\lfloor \frac{\text{rawSum} \cdot 10^{18}}{\text{divisor} \cdot 10^8} \right\rfloor
\]

### 2. Worked Numeric Example (`FORGE-5`)

Consider `FORGE-5` with `baseLevel = 1000.00` (`1000e18`) and initial mock prices:

| Symbol | Target Weight | Initial Mock Price | Initial Shares \(s_i\) | Initial Basket Contribution |
| --- | ---: | ---: | ---: | ---: |
| `AAPL` | 30.00% (3000 bps) | $232.50 | 1.290322580645161290 | 300.00 |
| `MSFT` | 25.00% (2500 bps) | $428.10 | 0.583975706610604998 | 250.00 |
| `NVDA` | 20.00% (2000 bps) | $131.40 | 1.522070015220700152 | 200.00 |
| `AMZN` | 15.00% (1500 bps) | $197.20 | 0.760649087221095334 | 150.00 |
| `GOOGL` | 10.00% (1000 bps) | $166.80 | 0.599520383693045563 | 100.00 |
| **Total** | **100.00%** | — | `divisor = 1.000000` | **1000.00** |

Now suppose `NVDA` moves to `$210.24` (+60%) and `MSFT` moves to `$363.89` (-15%):
1. **Pre-rebalance level:** `1082.502919` (`1082502919878533052376` wei).
2. **Pre-rebalance weights:** `NVDA` drifts from `2000 bps` to `2956 bps` (**956 bps** drift, breaching the `300 bps` threshold).
3. **Divisor-adjusted rebalance (`performUpkeep`):**
   - New shares \(s'_i\) are recomputed for `baseLevel = 1000` at the current prices, restoring target weights to within 1 bps (floor division).
   - The new divisor is solved so the index level does not jump:
     \[
     \text{divisor}' = \left\lfloor \frac{\text{newRawSum} \cdot 10^{18}}{\text{levelBefore} \cdot 10^8} \right\rfloor \approx \frac{1000}{1082.502919} = 0.923785
     \]
   - **Post-rebalance level:** `1082.502919` (`1082502919878533052888` wei) — a difference of only **512 wei** (`5.12e-16`), proving continuity across the rebalance.
4. **Multi-index isolation (`FORGE-3`):** During the same rebalance transaction, `FORGE-3` remains completely untouched (`rebalanceCount = 0`, unchanged divisor `1.000000`, unchanged level `593.752043`).

### Weight Rounding Note

`currentWeights(indexId)` uses integer floor division per constituent (`(shares[i] * price8[i] * 10000) / rawSum`). For \(n\) constituents, the computed bps weights sum to between \(10{,}000 - n\) and \(10{,}000\), and each weight is accurate to within 1 bps immediately after initialization or rebalance.

---

## How to Run

### Prerequisites
- Node.js 20+ (verified on Node 24)

### Install & Verify Locally

```bash
npm install
npm run compile
npm test
npm run demo:local
```

Or run the full local verification summary in one command:

```bash
npm run verify:local
```

### Deploy, Verify on Sourcify & Demo on Base Sepolia

Provide a funded Base Sepolia deployer key via environment variable (`DEPLOYER_PRIVATE_KEY`) or a JSON file path (`DEPLOYER_KEY_FILE` containing `{"privateKey":"0x..."}`). Never commit keys.

```bash
# 1. Deploy all 5 contracts, seed mock prices, create & initialize FORGE-5 and FORGE-3,
#    record initial IndexLevelConsumer checkpoint, write deployments/base-sepolia.json,
#    and update docs/config.js
DEPLOYER_KEY_FILE=/path/to/key.json npm run deploy:sepolia

# 2. Verify all 5 deployed contracts on Sourcify (keyless, no Etherscan API key needed)
npm run verify:sourcify

# 3. Run the live rebalance-cycle & FORGE-3 isolation demo against Base Sepolia
DEPLOYER_KEY_FILE=/path/to/key.json npm run demo:sepolia
```

### Serve the Dashboard Locally

```bash
npx http-server docs -p 4173
# or: python3 -m http.server 4173 --directory docs
```

Open `http://localhost:4173`. Use the top-right **Index** selector to switch between `FORGE-5` and `FORGE-3`. If Base Sepolia RPC is unreachable or contracts are not yet deployed, the UI automatically falls back to the embedded snapshot dataset for both indexes with a visible `Snapshot / RPC unreachable` badge.

---

## Demo Walkthrough

See [DEMO-SCRIPT.md](./DEMO-SCRIPT.md) for the complete ≤2-minute Loom shot list, narration, fallback plan, X post draft, and submission checklist.

---

## Mainnet Integration Path

IndexForge's contracts are designed so moving from Base Sepolia to Base mainnet requires **zero changes** to `IndexRegistry`, `IndexCalculator`, `RebalanceKeeper`, or downstream `IIndexCalculator` consumers:

1. **Price Feed Adapter:** Deploy a thin `ChainlinkPriceFeedAdapter` implementing `IPriceFeed` that maps each `bytes32` symbol to its Base mainnet Chainlink `AggregatorV3Interface` tokenized-equity or reference price feed, enforcing `answer > 0`, decimal normalization to 8 decimals, and a configurable staleness heartbeat check.
2. **Automated Rebalancing:** Register a **Chainlink Automation Custom Logic Upkeep** targeting `RebalanceKeeper` with `checkData = abi.encode(indexId)`. `checkUpkeep` and `performUpkeep` already match the Chainlink Automation interface.
3. **Downstream Composability:** External analytics, risk dashboards, or composite-index adapters can read `IIndexCalculator` (`computeLevel`, `currentWeights`, `driftBps`) and subscribe to `Rebalanced` / `LevelComputed` events directly on-chain.

---

## Compliance & Rules §6 Mapping

IndexForge is intentionally scoped as **pure on-chain information infrastructure**:

- **No trading functionality:** No `buy`, `sell`, `swap`, order-book, routing, or value-transfer functions exist anywhere in the contracts, scripts, or dashboard. It does not enable trading for US users or any other users.
- **No token issuance:** IndexForge issues no ERC-20, share token, or structured product. An index is strictly an on-chain configuration and mathematical calculation.
- **No investment advice or performance claims:** All documentation and UI copy are strictly factual/technical. The 180-day chart is explicitly labeled **SIMULATED — hypothetical, mock data, not a performance claim**.
- **Testnet & mock prices only:** Deployed on Base Sepolia (explicitly eligible and not judged less favorably under Official Rules §5) with mock prices, and the dashboard displays price freshness plus an amber `stale mock price` badge if prices are older than 1 hour.
- **Ticker symbols & non-affiliation:** Symbols (`AAPL`, `MSFT`, `NVDA`, `AMZN`, `GOOGL`) are opaque labels only and imply no rights in any underlying company. IndexForge is not affiliated with Base, Coinbase, or any referenced company.
- **Privacy & Licensing:** No personal information is included anywhere in the repository. Original work licensed under MIT.

---

## Built During the Quest Period

All smart contracts, tests, deployment/demo scripts, and the static dashboard in this repository are original work created during the Base Stocks Maxxing Quest Period (Nov 5 – Dec 12, 2026) using standard open-source tooling (Hardhat, ethers v6, Chai, TypeScript).

---

## Roadmap

- Dynamic multi-index discovery reading all registered `indexId`s from `IndexRegistry.indexCount()`
- Pluggable weighting schemes (e.g., inverse-volatility or capped-weight target calculators)
- Index-of-indexes composability (an `IPriceFeed` wrapper exposing `IIndexCalculator.computeLevel` as a constituent price for higher-order composite indexes)

---

## License

MIT License — see [LICENSE](./LICENSE).
