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
    "function getIndexState(uint256 indexId) view returns (uint256[] shares, uint256 divisor, uint256 lastLevel, uint64 lastComputedAt, uint64 initTimestamp, bool initialized)",
    "event LevelComputed(uint256 indexed indexId, uint256 level, uint256 timestamp)"
  ];
  const KEEPER_ABI = [
    "function rebalanceCount(uint256 indexId) view returns (uint256)",
    "function nextRebalanceAt(uint256 indexId) view returns (uint256)",
    "function rebalanceDue(uint256 indexId) view returns (bool)",
    "event Rebalanced(uint256 indexed indexId, uint256 levelBefore, uint256 levelAfter, uint256 divisorBefore, uint256 divisorAfter, uint256 timestamp, uint8 trigger)"
  ];
  const CONSUMER_ABI = [
    "function checkpointCount(uint256 indexId) view returns (uint256)",
    "function latestCheckpoint(uint256 indexId) view returns (tuple(uint256 level, uint16 driftBps, uint64 timestamp, address caller))",
    "event CheckpointRecorded(uint256 indexed indexId, uint256 indexed checkpointNumber, uint256 level, uint16 driftBps, uint256 timestamp, address indexed caller)"
  ];

  let activeIndexId = Number(cfg.indexId) || 1;
  let activeRpcUrl = null;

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

  function fmtContinuityDelta(diffWeiStr, levelBeforeStr, levelAfterStr) {
    if (diffWeiStr !== undefined && diffWeiStr !== null && String(diffWeiStr).trim() !== "") {
      try {
        const w = BigInt(diffWeiStr);
        const absW = w < 0n ? -w : w;
        if (absW === 0n) {
          return { text: "0.000000000000", title: "0 wei" };
        }
        const scale = 1000000000000000000n;
        const intPart = absW / scale;
        const fracFull = (absW % scale).toString().padStart(18, "0");
        // Keep full precision down to the last non-zero digit (at least 12 decimals)
        const trimmed = fracFull.replace(/0+$/, "");
        const frac = trimmed.length < 12 ? fracFull.slice(0, 12) : trimmed;
        return { text: `${intPart.toString()}.${frac}`, title: `${absW.toString()} wei` };
      } catch (_) {
        // fall through to float fallback
      }
    }
    const diff = Math.abs(Number(levelAfterStr) - Number(levelBeforeStr));
    if (!Number.isFinite(diff)) return { text: "--", title: "" };
    return { text: diff.toFixed(12), title: "" };
  }

  function fmtPriceAge(updatedAtSec) {
    if (!updatedAtSec) return { label: "--", stale: false };
    const nowSec = Math.floor(Date.now() / 1000);
    const age = Math.max(0, nowSec - Number(updatedAtSec));
    let label;
    if (age < 60) {
      label = `updated ${age}s ago`;
    } else if (age < 3600) {
      label = `updated ${Math.floor(age / 60)}m ago`;
    } else if (age < 86400) {
      label = `updated ${Math.floor(age / 3600)}h ago`;
    } else {
      label = `updated ${Math.floor(age / 86400)}d ago`;
    }
    return { label, stale: age > 3600 };
  }

  function setStatus(isLive, text) {
    const badge = $("status-badge");
    badge.className = "badge " + (isLive ? "badge-live" : "badge-snapshot");
    $("status-text").textContent = text;
  }

  function getConfiguredIndexes() {
    if (Array.isArray(cfg.indexes) && cfg.indexes.length > 0) {
      return cfg.indexes;
    }
    return [{ id: Number(cfg.indexId) || 1, name: "FORGE-5" }];
  }

  function getSnapshotForIndex(indexId) {
    if (cfg.snapshots && cfg.snapshots[indexId]) {
      return cfg.snapshots[indexId];
    }
    return cfg.snapshot;
  }

  function initIndexSwitcher() {
    const select = $("index-select");
    const list = getConfiguredIndexes();
    select.innerHTML = list
      .map((item) => `<option value="${item.id}">#${item.id} ${item.name}</option>`)
      .join("");
    select.value = String(activeIndexId);
    select.addEventListener("change", () => {
      activeIndexId = Number(select.value);
      loadChainData(activeIndexId);
    });
  }

  function renderContractsFooter() {
    $("link-repo").href = cfg.repoUrl;
    $("link-rules").href = cfg.rulesUrl;
    const entries = [
      ["MockPriceFeed", cfg.contracts.priceFeed],
      ["IndexRegistry", cfg.contracts.registry],
      ["IndexCalculator", cfg.contracts.calculator],
      ["RebalanceKeeper", cfg.contracts.keeper],
      ["IndexLevelConsumer", cfg.contracts.consumer || ZERO_ADDR]
    ];
    $("contracts-list").innerHTML = entries
      .map(([name, addr]) => {
        const deployed = addr && addr !== ZERO_ADDR;
        const link = deployed
          ? `<a href="${cfg.explorerUrl}/address/${addr}" target="_blank" rel="noreferrer">${addr}</a>`
          : `<span style="color:var(--muted)">Filled by deploy script (${addr.slice(0, 10)}…)</span>`;
        return `<div class="contract-item"><strong>${name}</strong><br/>${link}</div>`;
      })
      .join("");
  }

  function renderLiveSparkline(points) {
    const box = $("live-sparkline-box");
    const meta = $("sparkline-meta");
    const list = Array.isArray(points) ? points.slice(-50) : [];

    if (list.length < 2) {
      meta.textContent = `${list.length} on-chain point${list.length === 1 ? "" : "s"}`;
      const singleVal =
        list.length === 1 ? `Latest recorded level: ${fmtFixed(list[0].level, 2)} · ` : "";
      box.innerHTML = `
        <span class="mono" style="color:var(--muted);font-size:0.84rem;">
          ${singleVal}history builds as poke()/rebalances land on-chain
        </span>
      `;
      return;
    }

    const vals = list.map((p) => Number(p.level));
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV;

    const W = 540;
    const H = 72;
    const padX = 8;
    const padY = 10;
    const plotW = W - padX * 2;
    const plotH = H - padY * 2;

    const coords = vals.map((v, i) => {
      const x = padX + (i / (vals.length - 1)) * plotW;
      const norm = span > 1e-9 ? (v - minV) / span : 0.5;
      const y = padY + plotH - norm * plotH;
      return { x, y };
    });

    const dPath = coords
      .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(" ");
    const last = coords[coords.length - 1];

    meta.textContent = `${list.length} LevelComputed event${list.length === 1 ? "" : "s"} (capped at latest 50)`;
    box.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="On-chain LevelComputed sparkline">
        <path d="${dPath}" fill="none" stroke="#0052ff" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />
        <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="3.5" fill="#6ea8ff" />
      </svg>
      <div class="sparkline-labels">
        <div>max: <strong style="color:var(--text)">${fmtFixed(maxV, 2)}</strong></div>
        <div>min: <strong style="color:var(--text)">${fmtFixed(minV, 2)}</strong></div>
        <div>pts: ${list.length}</div>
      </div>
    `;
  }

  function renderConsumerProof(isLive, consumerProof) {
    const strip = $("consumer-proof-strip");
    // Snapshot mode hides or fakes nothing — always hide in snapshot mode.
    if (!isLive || !consumerProof || !consumerProof.count || consumerProof.count === 0) {
      strip.style.display = "none";
      strip.innerHTML = "";
      return;
    }

    const txHtml = consumerProof.txHash
      ? `<a class="mono" href="${cfg.explorerUrl}/tx/${consumerProof.txHash}" target="_blank" rel="noreferrer">view tx</a>`
      : `<a class="mono" href="${cfg.explorerUrl}/address/${cfg.contracts.consumer}" target="_blank" rel="noreferrer">view contract</a>`;

    strip.style.display = "flex";
    strip.innerHTML = `
      <span>
        <strong>Composability proof:</strong>
        <code>IndexLevelConsumer</code> checkpoint #${consumerProof.count} recorded level
        <span class="mono">${fmtFixed(consumerProof.level, 6)}</span> at
        <span class="mono">${fmtTime(consumerProof.timestamp)}</span> — ${txHtml}
      </span>
    `;
  }

  function renderDashboard(data, isLive) {
    $("index-name").textContent = data.name;
    $("kpi-level").textContent = fmtFixed(data.level, 2);
    $("kpi-base").textContent = fmtFixed(data.baseLevel, 2);
    $("kpi-divisor").textContent = fmtFixed(data.divisor, 6);
    $("kpi-drift").textContent = `${data.maxDriftBps} bps`;
    $("kpi-threshold").textContent = `${data.driftThresholdBps} bps`;
    $("kpi-reb-count").textContent = String(data.rebalanceCount);
    $("kpi-next-reb").textContent = fmtTime(data.nextRebalanceAt);

    const lastRebWrap = $("kpi-last-reb-wrap");
    const lastRebEl = $("kpi-last-reb");
    if (lastRebWrap && lastRebEl) {
      if (data.rebalanceCount > 0 && data.rebalances && data.rebalances.length > 0) {
        const latest = data.rebalances[0];
        const txPart = latest.txHash
          ? `<a href="${cfg.explorerUrl}/tx/${latest.txHash}" target="_blank" rel="noreferrer">${latest.txHash.slice(0, 10)}…</a>`
          : `<span style="color:var(--muted)">snapshot</span>`;
        lastRebEl.innerHTML = `${fmtTime(latest.timestamp)} · ${latest.trigger} · ${txPart}`;
        lastRebWrap.style.display = "";
      } else {
        lastRebWrap.style.display = "none";
        lastRebEl.textContent = "--";
      }
    }

    $("kpi-keeper-status").textContent = data.upkeepNeeded ? "UPKEEP DUE" : "STANDING BY";
    $("kpi-keeper-status").style.color = data.upkeepNeeded ? "var(--warn)" : "var(--ok)";
    $("kpi-last-computed").textContent = fmtTime(data.lastComputedAt);

    renderConsumerProof(isLive, data.consumerProof || null);
    renderLiveSparkline(data.levelHistory || []);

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

        let ageHtml;
        if (!isLive) {
          ageHtml = `<span style="color:var(--muted)">snapshot</span>`;
        } else {
          const { label, stale } = fmtPriceAge(c.updatedAt);
          const staleBadge = stale ? `<span class="badge-stale">stale mock price</span>` : "";
          ageHtml = `${label}${staleBadge}`;
        }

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
            <td class="num">${ageHtml}</td>
          </tr>
        `;
      })
      .join("");

    // Rebalance history table
    if (!data.rebalances || data.rebalances.length === 0) {
      $("rebalances-body").innerHTML =
        '<tr><td colspan="7" class="mono" style="color:var(--muted)">No on-chain rebalance events recorded yet.</td></tr>';
    } else {
      $("rebalances-body").innerHTML = data.rebalances
        .map((r) => {
          const pillCls = r.trigger === "DRIFT" ? "pill-drift" : "pill-schedule";
          const delta = fmtContinuityDelta(r.diffWei, r.levelBefore, r.levelAfter);
          const deltaTitle = delta.title ? ` title="${delta.title}"` : "";
          const txCell = r.txHash
            ? `<a class="mono" href="${cfg.explorerUrl}/tx/${r.txHash}" target="_blank" rel="noreferrer">${r.txHash.slice(0, 10)}…</a>`
            : `<span class="mono" style="color:var(--muted)">snapshot</span>`;
          return `
            <tr>
              <td class="mono">${fmtTime(r.timestamp)}</td>
              <td><span class="pill ${pillCls}">${r.trigger}</span></td>
              <td class="num">${fmtFixed(r.levelBefore, 6)}</td>
              <td class="num">${fmtFixed(r.levelAfter, 6)}</td>
              <td class="num"${deltaTitle}>${delta.text}</td>
              <td class="num">${fmtFixed(r.divisorBefore, 6)} → ${fmtFixed(r.divisorAfter, 6)}</td>
              <td class="num">${txCell}</td>
            </tr>
          `;
        })
        .join("");
    }
  }

  async function queryLogsSafe(contract, filter, fromBlock, provider) {
    try {
      return await contract.queryFilter(filter, fromBlock, "latest");
    } catch (_) {
      // Public RPCs may cap eth_getLogs block range; retry in bounded chunks up to head
      const latest = await provider.getBlockNumber();
      const start = Math.max(0, fromBlock);
      const step = 9000;
      const out = [];
      // Cap at most 10 chunks (90,000 blocks) to avoid rate-limiting
      const effectiveStart = Math.max(start, latest - step * 10);
      for (let b = effectiveStart; b <= latest; b += step) {
        const to = Math.min(latest, b + step - 1);
        const chunk = await contract.queryFilter(filter, b, to);
        for (const ev of chunk) out.push(ev);
      }
      return out;
    }
  }

  async function fetchLiveFromRpc(rpcUrl, indexId) {
    const provider = new window.ethers.JsonRpcProvider(rpcUrl, cfg.chainId, {
      staticNetwork: true
    });
    const registry = new window.ethers.Contract(cfg.contracts.registry, REGISTRY_ABI, provider);
    const feed = new window.ethers.Contract(cfg.contracts.priceFeed, FEED_ABI, provider);
    const calc = new window.ethers.Contract(cfg.contracts.calculator, CALC_ABI, provider);
    const keeper = new window.ethers.Contract(cfg.contracts.keeper, KEEPER_ABI, provider);

    const id = BigInt(indexId);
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

    const fromBlock = cfg.deployBlock > 0 ? cfg.deployBlock : 0;

    let rebalances = [];
    try {
      const filter = keeper.filters.Rebalanced(id);
      const logs = await queryLogsSafe(keeper, filter, fromBlock, provider);
      rebalances = logs
        .slice()
        .reverse()
        .map((ev) => {
          const lb = ev.args.levelBefore;
          const la = ev.args.levelAfter;
          const diffWei = la >= lb ? la - lb : lb - la;
          return {
            timestamp: Number(ev.args.timestamp),
            trigger: Number(ev.args.trigger) === 0 ? "SCHEDULE" : "DRIFT",
            levelBefore: window.ethers.formatUnits(lb, 18),
            levelAfter: window.ethers.formatUnits(la, 18),
            diffWei: diffWei.toString(),
            divisorBefore: window.ethers.formatUnits(ev.args.divisorBefore, 18),
            divisorAfter: window.ethers.formatUnits(ev.args.divisorAfter, 18),
            txHash: ev.transactionHash
          };
        });
    } catch (_) {
      // Event query optional if RPC prunes logs
    }

    let levelHistory = [];
    try {
      const lcFilter = calc.filters.LevelComputed(id);
      const lcLogs = await queryLogsSafe(calc, lcFilter, fromBlock, provider);
      lcLogs.sort((a, b) =>
        a.blockNumber !== b.blockNumber
          ? a.blockNumber - b.blockNumber
          : (a.index || 0) - (b.index || 0)
      );
      levelHistory = lcLogs.slice(-50).map((ev) => ({
        timestamp: Number(ev.args.timestamp),
        level: Number(window.ethers.formatUnits(ev.args.level, 18))
      }));
    } catch (_) {
      // Optional if RPC prunes logs
    }

    let consumerProof = null;
    if (cfg.contracts.consumer && cfg.contracts.consumer !== ZERO_ADDR) {
      try {
        const consumer = new window.ethers.Contract(cfg.contracts.consumer, CONSUMER_ABI, provider);
        const [cpCount, latestCp] = await Promise.all([
          consumer.checkpointCount(id),
          consumer.latestCheckpoint(id)
        ]);
        const countNum = Number(cpCount);
        if (countNum > 0) {
          let txHash = null;
          try {
            const cpLogs = await queryLogsSafe(
              consumer,
              consumer.filters.CheckpointRecorded(id),
              fromBlock,
              provider
            );
            if (cpLogs.length > 0) {
              txHash = cpLogs[cpLogs.length - 1].transactionHash;
            }
          } catch (_) {
            // fallback to contract link if logs pruned
          }
          consumerProof = {
            count: countNum,
            level: window.ethers.formatUnits(latestCp.level, 18),
            driftBps: Number(latestCp.driftBps),
            timestamp: Number(latestCp.timestamp),
            txHash
          };
        }
      } catch (_) {
        // Optional consumer proof
      }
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
      rebalances,
      levelHistory,
      consumerProof
    };
  }

  async function loadChainData(indexId) {
    const deployed =
      cfg.contracts.calculator &&
      cfg.contracts.calculator !== ZERO_ADDR &&
      cfg.contracts.registry !== ZERO_ADDR;

    if (!deployed || typeof window.ethers === "undefined") {
      setStatus(false, "Snapshot / RPC unreachable");
      renderDashboard(getSnapshotForIndex(indexId), false);
      return;
    }

    const rpcs = activeRpcUrl
      ? [activeRpcUrl, ...cfg.rpcUrls.filter((u) => u !== activeRpcUrl)]
      : cfg.rpcUrls;

    for (const rpc of rpcs) {
      try {
        const live = await Promise.race([
          fetchLiveFromRpc(rpc, indexId),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("RPC timeout")), 8000)
          )
        ]);
        activeRpcUrl = rpc;
        setStatus(true, "Live · Base Sepolia");
        renderDashboard(live, true);
        return;
      } catch (_) {
        // try next RPC
      }
    }

    setStatus(false, "Snapshot / RPC unreachable");
    renderDashboard(getSnapshotForIndex(indexId), false);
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

    const prices = [startPrices.slice()];
    for (let d = 1; d <= days; d++) {
      const prev = prices[d - 1];
      const next = prev.map((p, i) => {
        const u1 = Math.max(1e-9, rand());
        const u2 = rand();
        const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        const step = Math.exp(drifts[i] + vols[i] * z);
        return Math.max(1, p * step);
      });
      prices.push(next);
    }

    const bhShares = startPrices.map((p, i) => (1000 * weights[i]) / p);
    const bhSeries = [];
    let maxDriftBH = 0;

    let rebShares = startPrices.map((p, i) => (1000 * weights[i]) / p);
    let divisor = 1.0;
    const rebSeries = [];
    const rebDays = [];
    let maxDriftReb = 0;

    for (let d = 0; d <= days; d++) {
      const p = prices[d];

      const bhVals = p.map((px, i) => bhShares[i] * px);
      const bhSum = bhVals.reduce((a, b) => a + b, 0);
      bhSeries.push(bhSum);
      for (let i = 0; i < 5; i++) {
        const w = bhVals[i] / bhSum;
        const driftBps = Math.round(Math.abs(w - weights[i]) * 10000);
        if (driftBps > maxDriftBH) maxDriftBH = driftBps;
      }

      const rVals = p.map((px, i) => rebShares[i] * px);
      const rSum = rVals.reduce((a, b) => a + b, 0);
      const rLevel = rSum / divisor;
      rebSeries.push(rLevel);
      for (let i = 0; i < 5; i++) {
        const w = rVals[i] / rSum;
        const driftBps = Math.round(Math.abs(w - weights[i]) * 10000);
        if (driftBps > maxDriftReb) maxDriftReb = driftBps;
      }

      if (d > 0 && d < days && d % 30 === 0) {
        rebShares = p.map((px, i) => (1000 * weights[i]) / px);
        const newSum = p.reduce((acc, px, i) => acc + rebShares[i] * px, 0);
        divisor = newSum / rLevel;
        rebDays.push(d);
      }
    }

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

  initIndexSwitcher();
  renderContractsFooter();
  renderSimulatedBacktest();
  wireCopyButton();
  loadChainData(activeIndexId);
})();
