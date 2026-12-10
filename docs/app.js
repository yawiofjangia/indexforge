(function () {
  "use strict";

  const cfg = window.INDEXFORGE_CONFIG;
  const ZERO_ADDR = "0x0000000000000000000000000000000000000000";

  const REGISTRY_ABI = [
    "function getIndex(uint256 indexId) view returns (tuple(string name, bytes32[] symbols, uint16[] weightsBps, uint32 rebalanceInterval, uint16 driftThresholdBps, uint256 baseLevel, address creator, uint64 createdAt))"
  ];
  const FEED_ABI = [
    "function getPrice(bytes32 symbol) view returns (uint256 price8, uint256 updatedAt)"
  ];
  const CALC_ABI = [
    "function computeLevel(uint256 indexId) view returns (uint256)",
    "function currentWeights(uint256 indexId) view returns (uint16[])",
    "function driftBps(uint256 indexId) view returns (uint16)",
    "function getIndexState(uint256 indexId) view returns (uint256[] shares, uint256 divisor, uint256 lastLevel, uint64 lastComputedAt, uint64 initTimestamp, bool initialized)"
  ];
  const KEEPER_ABI = [
    "function rebalanceCount(uint256 indexId) view returns (uint256)",
    "function nextRebalanceAt(uint256 indexId) view returns (uint256)",
    "function rebalanceDue(uint256 indexId) view returns (bool)",
    "event Rebalanced(uint256 indexed indexId, uint256 levelBefore, uint256 levelAfter, uint256 divisorBefore, uint256 divisorAfter, uint256 timestamp, uint8 trigger)"
  ];

  function $(id) {
    return document.getElementById(id);
  }

  function fmtTime(ts) {
    if (!ts) return "--";
    const d = new Date(Number(ts) * 1000);
    return d.toISOString().replace("T", " ").slice(0, 19) + " UTC";
  }

  function fmtFixed(valStr, dp) {
    const n = Number(valStr);
    if (!Number.isFinite(n)) return "--";
    return n.toLocaleString("en-US", {
      minimumFractionDigits: dp,
      maximumFractionDigits: dp
    });
  }

  function setStatus(isLive, text) {
    const badge = $("status-badge");
    badge.className = "badge " + (isLive ? "badge-live" : "badge-snapshot");
    $("status-text").textContent = text;
  }

  function renderContractsFooter() {
    $("link-repo").href = cfg.repoUrl;
    $("link-rules").href = cfg.rulesUrl;
    const entries = [
      ["MockPriceFeed", cfg.contracts.priceFeed],
      ["IndexRegistry", cfg.contracts.registry],
      ["IndexCalculator", cfg.contracts.calculator],
      ["RebalanceKeeper", cfg.contracts.keeper]
    ];
    $("contracts-list").innerHTML = entries
      .map(([name, addr]) => {
        const deployed = addr && addr !== ZERO_ADDR;
        const link = deployed
          ? `<a href="${cfg.explorerUrl}/address/${addr}" target="_blank" rel="noreferrer">${addr}</a>`
          : `<span style="color:var(--muted)">Pending deploy (${addr.slice(0, 10)}…)</span>`;
        return `<div class="contract-item"><strong>${name}</strong><br/>${link}</div>`;
      })
      .join("");
  }

  function renderDashboard(data) {
    $("index-name").textContent = data.name;
    $("kpi-level").textContent = fmtFixed(data.level, 2);
    $("kpi-base").textContent = fmtFixed(data.baseLevel, 2);
    $("kpi-divisor").textContent = fmtFixed(data.divisor, 6);
    $("kpi-drift").textContent = `${data.maxDriftBps} bps`;
    $("kpi-threshold").textContent = `${data.driftThresholdBps} bps`;
    $("kpi-reb-count").textContent = String(data.rebalanceCount);
    $("kpi-next-reb").textContent = fmtTime(data.nextRebalanceAt);
    $("kpi-keeper-status").textContent = data.upkeepNeeded ? "UPKEEP DUE" : "STANDING BY";
    $("kpi-keeper-status").style.color = data.upkeepNeeded ? "var(--warn)" : "var(--ok)";
    $("kpi-last-computed").textContent = fmtTime(data.lastComputedAt);

    // Constituents table
    const threshold = Number(data.driftThresholdBps) || 300;
    $("constituents-body").innerHTML = data.constituents
      .map((c) => {
        const signedDrift = c.currentBps - c.targetBps;
        const absDrift = Math.abs(signedDrift);
        const pctWidth = Math.min(50, (absDrift / Math.max(threshold * 1.5, 100)) * 50);
        const leftPct = signedDrift >= 0 ? 50 : 50 - pctWidth;
        const colorCls =
          absDrift >= threshold ? "drift-high" : absDrift >= threshold * 0.5 ? "drift-warn" : "drift-ok";
        const signStr = signedDrift > 0 ? `+${signedDrift}` : String(signedDrift);
        return `
          <tr>
            <td class="mono"><strong>${c.symbol}</strong></td>
            <td class="num">${(c.targetBps / 100).toFixed(2)}%</td>
            <td class="num">${(c.currentBps / 100).toFixed(2)}%</td>
            <td class="drift-cell">
              <div class="drift-wrap">
                <div class="drift-track">
                  <div class="drift-mid"></div>
                  <div class="drift-fill ${colorCls}" style="left:${leftPct}%;width:${Math.max(pctWidth, 1.5)}%;"></div>
                </div>
                <span class="mono" style="min-width:62px;text-align:right;">${signStr} bps</span>
              </div>
            </td>
            <td class="num">$${Number(c.priceUsd).toFixed(2)}</td>
            <td class="num">${fmtTime(c.updatedAt)}</td>
          </tr>
        `;
      })
      .join("");

    // Rebalance history table
    if (!data.rebalances || data.rebalances.length === 0) {
      $("rebalances-body").innerHTML =
        '<tr><td colspan="6" class="mono" style="color:var(--muted)">No on-chain rebalance events recorded yet.</td></tr>';
    } else {
      $("rebalances-body").innerHTML = data.rebalances
        .map((r) => {
          const pillCls = r.trigger === "DRIFT" ? "pill-drift" : "pill-schedule";
          const txCell = r.txHash
            ? `<a class="mono" href="${cfg.explorerUrl}/tx/${r.txHash}" target="_blank" rel="noreferrer">${r.txHash.slice(0, 10)}…</a>`
            : `<span class="mono" style="color:var(--muted)">snapshot</span>`;
          return `
            <tr>
              <td class="mono">${fmtTime(r.timestamp)}</td>
              <td><span class="pill ${pillCls}">${r.trigger}</span></td>
              <td class="num">${fmtFixed(r.levelBefore, 6)}</td>
              <td class="num">${fmtFixed(r.levelAfter, 6)}</td>
              <td class="num">${fmtFixed(r.divisorBefore, 6)} → ${fmtFixed(r.divisorAfter, 6)}</td>
              <td class="num">${txCell}</td>
            </tr>
          `;
        })
        .join("");
    }
  }

  async function fetchLiveFromRpc(rpcUrl) {
    const provider = new window.ethers.JsonRpcProvider(rpcUrl, cfg.chainId, {
      staticNetwork: true
    });
    const registry = new window.ethers.Contract(cfg.contracts.registry, REGISTRY_ABI, provider);
    const feed = new window.ethers.Contract(cfg.contracts.priceFeed, FEED_ABI, provider);
    const calc = new window.ethers.Contract(cfg.contracts.calculator, CALC_ABI, provider);
    const keeper = new window.ethers.Contract(cfg.contracts.keeper, KEEPER_ABI, provider);

    const id = BigInt(cfg.indexId);
    const [indexCfg, levelWad, curWeights, maxDrift, state, rebCount, nextReb, due] =
      await Promise.all([
        registry.getIndex(id),
        calc.computeLevel(id),
        calc.currentWeights(id),
        calc.driftBps(id),
        calc.getIndexState(id),
        keeper.rebalanceCount(id),
        keeper.nextRebalanceAt(id),
        keeper.rebalanceDue(id)
      ]);

    const priceResults = await Promise.all(
      indexCfg.symbols.map((sym) => feed.getPrice(sym))
    );

    const constituents = indexCfg.symbols.map((sym, i) => ({
      symbol: window.ethers.decodeBytes32String(sym),
      targetBps: Number(indexCfg.weightsBps[i]),
      currentBps: Number(curWeights[i]),
      priceUsd: Number(window.ethers.formatUnits(priceResults[i][0], 8)),
      updatedAt: Number(priceResults[i][1])
    }));

    let rebalances = [];
    try {
      const fromBlock = cfg.deployBlock > 0 ? cfg.deployBlock : 0;
      const filter = keeper.filters.Rebalanced(id);
      const logs = await keeper.queryFilter(filter, fromBlock, "latest");
      rebalances = logs
        .slice()
        .reverse()
        .map((ev) => ({
          timestamp: Number(ev.args.timestamp),
          trigger: Number(ev.args.trigger) === 0 ? "SCHEDULE" : "DRIFT",
          levelBefore: window.ethers.formatUnits(ev.args.levelBefore, 18),
          levelAfter: window.ethers.formatUnits(ev.args.levelAfter, 18),
          divisorBefore: window.ethers.formatUnits(ev.args.divisorBefore, 18),
          divisorAfter: window.ethers.formatUnits(ev.args.divisorAfter, 18),
          txHash: ev.transactionHash
        }));
    } catch (_) {
      // Event query optional if RPC prunes logs
    }

    return {
      name: indexCfg.name,
      baseLevel: window.ethers.formatUnits(indexCfg.baseLevel, 18),
      level: window.ethers.formatUnits(levelWad, 18),
      divisor: window.ethers.formatUnits(state.divisor, 18),
      lastComputedAt: Number(state.lastComputedAt),
      rebalanceInterval: Number(indexCfg.rebalanceInterval),
      driftThresholdBps: Number(indexCfg.driftThresholdBps),
      rebalanceCount: Number(rebCount),
      nextRebalanceAt: Number(nextReb),
      maxDriftBps: Number(maxDrift),
      upkeepNeeded: Boolean(due),
      constituents,
      rebalances
    };
  }

  async function loadChainData() {
    const deployed =
      cfg.contracts.calculator &&
      cfg.contracts.calculator !== ZERO_ADDR &&
      cfg.contracts.registry !== ZERO_ADDR;

    if (!deployed || typeof window.ethers === "undefined") {
      setStatus(false, "Snapshot / RPC unreachable");
      renderDashboard(cfg.snapshot);
      return;
    }

    for (const rpc of cfg.rpcUrls) {
      try {
        const live = await Promise.race([
          fetchLiveFromRpc(rpc),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("RPC timeout")), 8000)
          )
        ]);
        setStatus(true, "Live · Base Sepolia");
        renderDashboard(live);
        return;
      } catch (_) {
        // try next RPC
      }
    }

    setStatus(false, "Snapshot / RPC unreachable");
    renderDashboard(cfg.snapshot);
  }

  // Deterministic PRNG (Mulberry32) for 180-day simulated methodology illustration
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function renderSimulatedBacktest() {
    const rand = mulberry32(20261210);
    const days = 180;
    const weights = [0.30, 0.25, 0.20, 0.15, 0.10];
    const startPrices = [232.50, 428.10, 131.40, 197.20, 166.80];
    const vols = [0.013, 0.014, 0.026, 0.018, 0.015];
    const drifts = [0.0002, 0.0002, 0.0009, 0.0003, 0.0001];

    // Generate synthetic daily prices
    const prices = [startPrices.slice()];
    for (let d = 1; d <= days; d++) {
      const prev = prices[d - 1];
      const next = prev.map((p, i) => {
        // Approximate normal via Box-Muller
        const u1 = Math.max(1e-9, rand());
        const u2 = rand();
        const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        const step = Math.exp(drifts[i] + vols[i] * z);
        return Math.max(1, p * step);
      });
      prices.push(next);
    }

    // Buy-and-hold path (no rebalancing)
    const bhShares = startPrices.map((p, i) => (1000 * weights[i]) / p);
    const bhSeries = [];
    let maxDriftBH = 0;

    // Monthly divisor-rebalanced path (every 30 days)
    let rebShares = startPrices.map((p, i) => (1000 * weights[i]) / p);
    let divisor = 1.0;
    const rebSeries = [];
    const rebDays = [];
    let maxDriftReb = 0;

    for (let d = 0; d <= days; d++) {
      const p = prices[d];

      // Buy-and-hold level & drift
      const bhVals = p.map((px, i) => bhShares[i] * px);
      const bhSum = bhVals.reduce((a, b) => a + b, 0);
      bhSeries.push(bhSum);
      for (let i = 0; i < 5; i++) {
        const w = bhVals[i] / bhSum;
        const driftBps = Math.round(Math.abs(w - weights[i]) * 10000);
        if (driftBps > maxDriftBH) maxDriftBH = driftBps;
      }

      // Rebalanced level & drift
      const rVals = p.map((px, i) => rebShares[i] * px);
      const rSum = rVals.reduce((a, b) => a + b, 0);
      const rLevel = rSum / divisor;
      rebSeries.push(rLevel);
      for (let i = 0; i < 5; i++) {
        const w = rVals[i] / rSum;
        const driftBps = Math.round(Math.abs(w - weights[i]) * 10000);
        if (driftBps > maxDriftReb) maxDriftReb = driftBps;
      }

      // Monthly rebalance at days 30, 60, 90, 120, 150
      if (d > 0 && d < days && d % 30 === 0) {
        rebShares = p.map((px, i) => (1000 * weights[i]) / px);
        const newSum = p.reduce((acc, px, i) => acc + rebShares[i] * px, 0);
        divisor = newSum / rLevel;
        rebDays.push(d);
      }
    }

    // Build inline SVG chart
    const W = 820;
    const H = 260;
    const padL = 54;
    const padR = 16;
    const padT = 18;
    const padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const allVals = rebSeries.concat(bhSeries);
    const minV = Math.floor(Math.min(...allVals) * 0.96);
    const maxV = Math.ceil(Math.max(...allVals) * 1.04);
    const spanV = Math.max(1, maxV - minV);

    const xOf = (d) => padL + (d / days) * plotW;
    const yOf = (v) => padT + plotH - ((v - minV) / spanV) * plotH;

    const toPath = (arr) =>
      arr
        .map((v, d) => `${d === 0 ? "M" : "L"}${xOf(d).toFixed(1)},${yOf(v).toFixed(1)}`)
        .join(" ");

    const gridLines = [0, 0.25, 0.5, 0.75, 1]
      .map((f) => {
        const val = minV + spanV * f;
        const y = yOf(val).toFixed(1);
        return `
          <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#202d48" stroke-dasharray="3,3" />
          <text x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end" fill="#93a4c0" font-size="11" font-family="ui-monospace, monospace">${val.toFixed(0)}</text>
        `;
      })
      .join("");

    const rebMarkers = rebDays
      .map((d) => {
        const x = xOf(d).toFixed(1);
        return `<line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="#f59e0b" stroke-opacity="0.45" stroke-dasharray="4,4" />`;
      })
      .join("");

    const xTicks = [0, 30, 60, 90, 120, 150, 180]
      .map(
        (d) =>
          `<text x="${xOf(d).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#93a4c0" font-size="11" font-family="ui-monospace, monospace">Day ${d}</text>`
      )
      .join("");

    $("backtest-chart").innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Simulated 180-day FORGE-5 methodology chart">
        ${gridLines}
        ${rebMarkers}
        <path d="${toPath(bhSeries)}" fill="none" stroke="#94a3b8" stroke-width="2" />
        <path d="${toPath(rebSeries)}" fill="none" stroke="#0052ff" stroke-width="2.5" />
        ${xTicks}
      </svg>
    `;

    $("backtest-stats").innerHTML = `
      <div class="sim-stat">
        <div class="kpi-label">Simulated Final Level (Rebalanced)</div>
        <div class="mono" style="font-size:1.15rem;font-weight:700;">${rebSeries[days].toFixed(2)}</div>
      </div>
      <div class="sim-stat">
        <div class="kpi-label">Simulated Final Level (Buy &amp; Hold)</div>
        <div class="mono" style="font-size:1.15rem;font-weight:700;">${bhSeries[days].toFixed(2)}</div>
      </div>
      <div class="sim-stat">
        <div class="kpi-label">Max Drift Observed</div>
        <div class="mono" style="font-size:1.15rem;font-weight:700;">${maxDriftReb} bps <span style="color:var(--muted);font-size:0.85rem;">(vs ${maxDriftBH} bps B&amp;H)</span></div>
      </div>
      <div class="sim-stat">
        <div class="kpi-label">Simulated Rebalance Count</div>
        <div class="mono" style="font-size:1.15rem;font-weight:700;">${rebDays.length} <span style="color:var(--muted);font-size:0.85rem;">(30-day cadence)</span></div>
      </div>
    `;
  }

  function wireCopyButton() {
    const btn = $("copy-snippet-btn");
    const pre = $("create-index-snippet");
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(pre.textContent);
        btn.textContent = "Copied";
        setTimeout(() => (btn.textContent = "Copy"), 1500);
      } catch (_) {
        btn.textContent = "Copy failed";
      }
    });
  }

  renderContractsFooter();
  renderSimulatedBacktest();
  wireCopyButton();
  loadChainData();
})();
