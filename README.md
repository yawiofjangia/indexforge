# IndexForge

**A composable, read-only on-chain index primitive for tokenized stocks on Base.**

> **Notice:** IndexForge is an informational prototype deployed on **Base Sepolia testnet** using mock price data. It contains **no trading**, **no swaps**, **no custody**, and **no token issuance**. Nothing in this repository or dashboard is investment advice or a performance claim. Ticker symbols (`AAPL`, `MSFT`, `NVDA`, `AMZN`, `GOOGL`) are opaque labels only and confer no ownership, voting, or dividend rights in any company. Not affiliated with Base, Coinbase, or any referenced issuer.

---

## Track Fit — Programmable Stock Markets

IndexForge is built for the **Programmable Stock Markets** track of Base Stocks Maxxing:

> *"Create net-new stock market primitives, e.g., custom portfolios, indexes, structured products, financial infrastructure."*  
> First-listed track idea: **"Build-your-own stock indexes"**

IndexForge isolates the core index-calculation layer into a clean, permissionless, composable smart-contract primitive:
- Anyone can define a rules-based basket (`IndexRegistry`) with 2–20 constituents, basis-point target weights, a rebalance cadence, and a drift threshold.
- Any downstream protocol or dashboard can read live divisor-adjusted index levels, current constituent weights, and drift (`IndexCalculator`).
- Anyone (or Chainlink Automation on mainnet) can trigger verifiable, divisor-adjusted rebalances once schedule or drift conditions hold on-chain (`RebalanceKeeper`), maintaining continuous index levels across rebalances.

---

## Live Links

| Resource | Link |
| --- | --- |
| Static Dashboard (GitHub Pages) | _Filled post-push (serves `/docs`, degrades to embedded snapshot if RPC unreachable)_ |
| Network | Base Sepolia (`chainId: 84532`) |
| Explorer | https://sepolia.basescan.org |
| Official Contest Rules | https://www.base.org/stocksmaxxing/rules |

---

## Architecture

```mermaid
flowchart LR
    U[Any Builder / Contract] -->|createIndex| R[IndexRegistry]
    F[IPriceFeed / MockPriceFeed\n8-dec prices] -->|getPrice / latestRoundData| C[IndexCalculator]
    R -->|getIndex config| C
    R -->|rules: interval & drift| K[RebalanceKeeper\nChainlink Automation UI]
    C -->|driftBps / rebalance| K
    K -->|Rebalanced events| D[Static Dashboard\ndocs/ via ethers v6]
    C -->|computeLevel / currentWeights| D
    F -->|mock prices & timestamps| D
```

---

## Contracts

| Contract | Role | Base Sepolia Address |
| --- | --- | --- |
| `IPriceFeed.sol` | Read-only price interface (`getPrice` + Chainlink AggregatorV3-shaped `latestRoundData`) | _Interface_ |
| `MockPriceFeed.sol` | Testnet-only owner-managed 8-decimal mock price feed | _Pending deploy (`deployments/base-sepolia.json`)_ |
| `IndexRegistry.sol` | Permissionless registry for index basket definitions (no admin pause, non-upgradeable) | _Pending deploy (`deployments/base-sepolia.json`)_ |
| `IndexCalculator.sol` | Divisor-method level, floor-division current weights, drift bps, and `poke` history anchor | _Pending deploy (`deployments/base-sepolia.json`)_ |
| `RebalanceKeeper.sol` | Chainlink-Automation-compatible `checkUpkeep` / `performUpkeep` for schedule & drift rebalances | _Pending deploy (`deployments/base-sepolia.json`)_ |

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

### Weight Rounding Note

`currentWeights(indexId)` uses integer floor division per constituent (`(shares[i] * price8[i] * 10000) / rawSum`). For \(n\) constituents, the returned bps weights sum to between \(10{,}000 - n\) and \(10{,}000\), and each weight is accurate to within 1 bps immediately after initialization or rebalance.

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

### Deploy & Demo on Base Sepolia

Provide a funded Base Sepolia deployer key via environment variable (`DEPLOYER_PRIVATE_KEY`) or a JSON file path (`DEPLOYER_KEY_FILE` containing `{"privateKey":"0x..."}`). Never commit keys.

```bash
# Deploy all 4 contracts, seed mock prices, create & initialize FORGE-5,
# write deployments/base-sepolia.json, and update docs/config.js
DEPLOYER_KEY_FILE=/path/to/key.json npm run deploy:sepolia

# Run the live rebalance-cycle demonstration against Base Sepolia
DEPLOYER_KEY_FILE=/path/to/key.json npm run demo:sepolia
```

### Serve the Dashboard Locally

```bash
npx http-server docs -p 4173
# or: python3 -m http.server 4173 --directory docs
```

Open `http://localhost:4173`. If Base Sepolia RPC is unreachable or contracts are not yet deployed, the UI automatically falls back to the embedded snapshot dataset with a visible `Snapshot / RPC unreachable` badge.

---

## Demo Walkthrough (Loom Recording Flow)

1. **Architecture & Compliance Overview (0:00–0:30):** Show the dashboard header, compliance strip, and read-only contract table on Base Sepolia.
2. **Live Index State (0:30–1:00):** Inspect `FORGE-5` on the dashboard — live level, divisor, 5 constituents, target vs current weights, and drift bars.
3. **Price Shock & Drift Breach (1:00–1:45):** Run `npm run demo:sepolia` — update 2 mock prices (`NVDA`, `MSFT`), observe drift jumping past the 300 bps threshold, and verify `checkUpkeep` flips to `true`.
4. **Verifiable Divisor-Adjusted Rebalance (1:45–2:30):** Execute `performUpkeep`, verify on Basescan that `Rebalanced` emitted `levelBefore ≈ levelAfter` (within wei-level rounding), divisor adjusted cleanly, and constituent weights snapped back to target.
5. **Dashboard Refresh & Composability (2:30–3:00):** Refresh the dashboard to see the new `Rebalanced` event row with Basescan tx link, briefly show the simulated 180-day methodology chart (labeled hypothetical/mock), and show the permissionless `createIndex` snippet.

---

## Mainnet Integration Path

IndexForge's contracts are designed so moving from Base Sepolia to Base mainnet requires **zero changes** to `IndexRegistry`, `IndexCalculator`, or `RebalanceKeeper`:

1. **Price Feed Adapter:** Deploy a thin `ChainlinkPriceFeedAdapter` implementing `IPriceFeed` that maps each `bytes32` symbol to its Base mainnet Chainlink `AggregatorV3Interface` tokenized-equity or reference price feed, enforcing `answer > 0`, decimal normalization to 8 decimals, and a configurable staleness heartbeat check.
2. **Automated Rebalancing:** Register a **Chainlink Automation Custom Logic Upkeep** targeting `RebalanceKeeper` with `checkData = abi.encode(indexId)`. `checkUpkeep` and `performUpkeep` already match the Chainlink Automation interface.
3. **Downstream Composability:** External analytics, indexing, or research tools can read `computeLevel`, `currentWeights`, `driftBps`, and `Rebalanced` / `LevelComputed` events directly on-chain.

---

## Compliance & Rules §6 Mapping

IndexForge is intentionally scoped as **pure on-chain information infrastructure**:

- **No trading functionality:** No `buy`, `sell`, `swap`, order-book, routing, or value-transfer functions exist anywhere in the contracts, scripts, or dashboard. It does not enable trading for US users or any other users.
- **No token issuance:** IndexForge issues no ERC-20, share token, or structured product. An index is strictly an on-chain configuration and mathematical calculation.
- **No investment advice or return claims:** All documentation and UI copy are strictly factual/technical. The 180-day chart is explicitly labeled **SIMULATED — hypothetical, mock data, not a performance claim**.
- **Testnet & mock prices only:** Deployed on Base Sepolia (explicitly eligible and not judged less favorably under Official Rules §5) with mock prices.
- **Ticker symbols & non-affiliation:** Symbols (`AAPL`, `MSFT`, `NVDA`, `AMZN`, `GOOGL`) are opaque labels only and imply no rights in any underlying company. IndexForge is not affiliated with Base, Coinbase, or any referenced company.
- **Privacy & Licensing:** No personal information is included anywhere in the repository. Original work licensed under MIT.

---

## Built During the Quest Period

All smart contracts, tests, deployment/demo scripts, and the static dashboard in this repository are original work created during the Base Stocks Maxxing Quest Period (Nov 5 – Dec 12, 2026) using standard open-source tooling (Hardhat, ethers v6, Chai, TypeScript).

---

## Roadmap

- Multi-index explorer view reading all registered `indexId`s from `IndexRegistry.indexCount()`
- Pluggable weighting schemes (e.g., inverse-volatility or capped-weight target calculators)
- Index-of-indexes composability (an `IPriceFeed` wrapper exposing an `IndexCalculator` level as a constituent price for higher-order composite indexes)

---

## License

MIT License — see [LICENSE](./LICENSE).
