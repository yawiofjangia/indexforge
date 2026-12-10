import assert from "assert";
import fs from "fs";
import path from "path";
import vm from "vm";
import { ethers } from "ethers";

interface ConstituentRow {
  symbol: string;
  targetBps: number;
  currentBps: number;
  priceUsd: number;
  updatedAt: number;
}

interface RebalanceRow {
  blockNumber: number;
  timestamp: number;
  trigger: "SCHEDULE" | "DRIFT";
  levelBefore: string;
  levelAfter: string;
  diffWei: string;
  divisorBefore: string;
  divisorAfter: string;
  txHash: string;
}

interface LevelPoint {
  blockNumber: number;
  timestamp: number;
  level: number;
}

interface DashboardLiveResult {
  indexId: number;
  name: string;
  baseLevel: string;
  level: string;
  divisor: string;
  lastComputedAt: number;
  rebalanceInterval: number;
  driftThresholdBps: number;
  rebalanceCount: number;
  nextRebalanceAt: number;
  maxDriftBps: number;
  upkeepNeeded: boolean;
  constituents: ConstituentRow[];
  rebalances: RebalanceRow[];
  rebalancesError: string | null;
  levelHistory: LevelPoint[];
  levelHistoryError: string | null;
  consumerProof: {
    count: number;
    level: string;
    driftBps: number;
    timestamp: number;
    txHash: string | null;
  } | null;
}

function loadDashboardRuntime() {
  const root = path.resolve(__dirname, "..");
  const configSrc = fs.readFileSync(path.join(root, "docs/config.js"), "utf8");
  const appSrc = fs.readFileSync(path.join(root, "docs/app.js"), "utf8");

  const windowObj: Record<string, any> = {
    ethers,
    fetch: globalThis.fetch,
    __INDEXFORGE_DISABLE_AUTO_INIT__: true
  };
  const ctx = vm.createContext({
    window: windowObj,
    document: { getElementById: () => null },
    console,
    fetch: globalThis.fetch,
    encodeURIComponent,
    Map,
    setTimeout,
    clearTimeout,
    Date,
    BigInt,
    Number,
    Math,
    Array,
    Promise,
    Error,
    navigator: {}
  });

  vm.runInContext(configSrc, ctx, { filename: "docs/config.js" });
  vm.runInContext(appSrc, ctx, { filename: "docs/app.js" });

  return {
    cfg: windowObj.INDEXFORGE_CONFIG,
    internals: windowObj.INDEXFORGE_INTERNALS
  };
}

function loadArtifactAbi(relPath: string) {
  const fullPath = path.resolve(__dirname, "..", relPath);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")).abi;
}

async function fetchDirectFromArtifacts(
  rpcUrl: string,
  cfg: any,
  indexId: number
) {
  const provider = new ethers.JsonRpcProvider(rpcUrl, cfg.chainId, {
    staticNetwork: true
  });

  const registry = new ethers.Contract(
    cfg.contracts.registry,
    loadArtifactAbi("artifacts/contracts/IndexRegistry.sol/IndexRegistry.json"),
    provider
  );
  const calc = new ethers.Contract(
    cfg.contracts.calculator,
    loadArtifactAbi("artifacts/contracts/IndexCalculator.sol/IndexCalculator.json"),
    provider
  );
  const keeper = new ethers.Contract(
    cfg.contracts.keeper,
    loadArtifactAbi("artifacts/contracts/RebalanceKeeper.sol/RebalanceKeeper.json"),
    provider
  );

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

  return {
    name: String(indexCfg.name),
    symbols: (indexCfg.symbols as string[]).map((s) => ethers.decodeBytes32String(s)),
    weightsBps: (indexCfg.weightsBps as bigint[]).map(Number),
    rebalanceInterval: Number(indexCfg.rebalanceInterval),
    driftThresholdBps: Number(indexCfg.driftThresholdBps),
    baseLevel: ethers.formatUnits(indexCfg.baseLevel, 18),
    level: ethers.formatUnits(levelWad, 18),
    divisor: ethers.formatUnits(state.divisor, 18),
    lastComputedAt: Number(state.lastComputedAt),
    currentWeights: (curWeights as bigint[]).map(Number),
    maxDriftBps: Number(maxDrift),
    rebalanceCount: Number(rebCount),
    nextRebalanceAt: Number(nextReb),
    upkeepNeeded: Boolean(due)
  };
}

async function fetchViaDashboardRpcs(
  cfg: any,
  internals: any,
  indexId: number
): Promise<{ rpcUrl: string; data: DashboardLiveResult }> {
  const errors: string[] = [];
  for (const rpcUrl of cfg.rpcUrls as string[]) {
    try {
      const data: DashboardLiveResult = await internals.fetchLiveFromRpc(rpcUrl, indexId);
      if (!data.rebalancesError && !data.levelHistoryError) {
        return { rpcUrl, data };
      }
      errors.push(`${rpcUrl}: log errors (reb=${data.rebalancesError}, lvl=${data.levelHistoryError})`);
    } catch (err: any) {
      errors.push(`${rpcUrl}: ${err?.shortMessage || err?.message || String(err)}`);
    }
  }
  throw new Error(`All dashboard RPCs failed for index #${indexId}:\n  - ${errors.join("\n  - ")}`);
}

async function main() {
  const { cfg, internals } = loadDashboardRuntime();

  console.log("=== IndexForge Dashboard Live Data Verification ===");
  console.log("Source         : imported directly from docs/config.js + docs/app.js via Node VM");
  console.log("RPC list       :", cfg.rpcUrls.join(", "));
  console.log("Deploy block   :", cfg.deployBlock);
  console.log("Log chunk size :", internals.LOG_CHUNK_SIZE, "blocks (must be <= 190)");
  assert.ok(
    internals.LOG_CHUNK_SIZE > 0 && internals.LOG_CHUNK_SIZE <= 190,
    `Expected LOG_CHUNK_SIZE <= 190, got ${internals.LOG_CHUNK_SIZE}`
  );

  // ---- FORGE-5 (indexId = 1) ----
  const f5Res = await fetchViaDashboardRpcs(cfg, internals, 1);
  const f5 = f5Res.data;
  const f5Direct = await fetchDirectFromArtifacts(f5Res.rpcUrl, cfg, 1);

  console.log("\n--- FORGE-5 (indexId = 1) via", f5Res.rpcUrl, "---");
  console.log("Name           :", f5.name);
  console.log("Level          :", f5.level, "(direct:", f5Direct.level + ")");
  console.log("Base level     :", f5.baseLevel);
  console.log("Divisor        :", f5.divisor, "(direct:", f5Direct.divisor + ")");
  console.log("Max drift (bps):", f5.maxDriftBps, "(direct:", f5Direct.maxDriftBps + ")");
  console.log("Rebalance count:", f5.rebalanceCount, "(direct:", f5Direct.rebalanceCount + ")");
  console.log("Upkeep due     :", f5.upkeepNeeded, "(direct:", f5Direct.upkeepNeeded + ")");
  console.log("Rebalanced logs:", f5.rebalances.length, "(error:", f5.rebalancesError + ")");
  console.log("LevelComputed  :", f5.levelHistory.length, "points (error:", f5.levelHistoryError + ")");
  if (f5.consumerProof) {
    console.log(
      "Consumer proof :",
      `checkpoint #${f5.consumerProof.count}, level=${f5.consumerProof.level}, tx=${f5.consumerProof.txHash}`
    );
  }

  assert.strictEqual(f5.name, "FORGE-5", "FORGE-5 name mismatch");
  assert.strictEqual(f5.name, f5Direct.name, "FORGE-5 name != direct");
  assert.strictEqual(f5.level, f5Direct.level, "FORGE-5 level != direct");
  assert.strictEqual(f5.divisor, f5Direct.divisor, "FORGE-5 divisor != direct");
  assert.strictEqual(f5.maxDriftBps, f5Direct.maxDriftBps, "FORGE-5 drift != direct");
  assert.strictEqual(f5.rebalanceCount, 2, `FORGE-5 rebalanceCount expected 2, got ${f5.rebalanceCount}`);
  assert.strictEqual(f5.rebalanceCount, f5Direct.rebalanceCount, "FORGE-5 rebalanceCount != direct");
  assert.strictEqual(f5.rebalancesError, null, `FORGE-5 rebalancesError not null: ${f5.rebalancesError}`);
  assert.strictEqual(f5.levelHistoryError, null, `FORGE-5 levelHistoryError not null: ${f5.levelHistoryError}`);
  assert.strictEqual(f5.rebalances.length, 2, `FORGE-5 Rebalanced events expected 2, got ${f5.rebalances.length}`);

  // Dashboard stores rebalances newest-first; reverse to chronological [event#1, event#2]
  const f5RebsChrono = f5.rebalances.slice().reverse();
  for (let i = 0; i < f5RebsChrono.length; i++) {
    const r = f5RebsChrono[i];
    console.log(
      `  Rebalance #${i + 1}: trigger=${r.trigger} diffWei=${r.diffWei} block=${r.blockNumber} tx=${r.txHash}`
    );
  }
  assert.deepStrictEqual(
    f5RebsChrono.map((r) => r.trigger),
    ["DRIFT", "SCHEDULE"],
    `FORGE-5 triggers mismatch: ${JSON.stringify(f5RebsChrono.map((r) => r.trigger))}`
  );
  assert.deepStrictEqual(
    f5RebsChrono.map((r) => r.diffWei),
    ["512", "1193"],
    `FORGE-5 diffWei mismatch: ${JSON.stringify(f5RebsChrono.map((r) => r.diffWei))}`
  );
  assert.ok(
    f5.levelHistory.length >= 5,
    `FORGE-5 LevelComputed points expected >= 5, got ${f5.levelHistory.length}`
  );
  // Latest rebalance for "Last rebalance" KPI must be #2 SCHEDULE
  assert.strictEqual(f5.rebalances[0].trigger, "SCHEDULE", "Latest rebalance should be SCHEDULE");
  assert.ok(f5.rebalances[0].txHash && f5.rebalances[0].txHash.startsWith("0x"), "Latest rebalance missing txHash");
  console.log("[PASS] FORGE-5 dashboard path matches on-chain truth & direct contract reads");

  // ---- FORGE-3 (indexId = 2) ----
  const f3Res = await fetchViaDashboardRpcs(cfg, internals, 2);
  const f3 = f3Res.data;
  const f3Direct = await fetchDirectFromArtifacts(f3Res.rpcUrl, cfg, 2);

  console.log("\n--- FORGE-3 (indexId = 2) via", f3Res.rpcUrl, "---");
  console.log("Name           :", f3.name);
  console.log("Base level     :", f3.baseLevel, "(direct:", f3Direct.baseLevel + ")");
  console.log("Level          :", f3.level, "(direct:", f3Direct.level + ")");
  console.log("Divisor        :", f3.divisor, "(direct:", f3Direct.divisor + ")");
  console.log("Threshold (bps):", f3.driftThresholdBps, "(direct:", f3Direct.driftThresholdBps + ")");
  console.log("Max drift (bps):", f3.maxDriftBps, "(direct:", f3Direct.maxDriftBps + ")");
  console.log("Rebalance count:", f3.rebalanceCount, "(direct:", f3Direct.rebalanceCount + ")");
  console.log("Upkeep due     :", f3.upkeepNeeded, "(direct:", f3Direct.upkeepNeeded + ")");
  console.log(
    "Symbols        :",
    f3.constituents.map((c) => c.symbol).join("/"),
    "(direct:",
    f3Direct.symbols.join("/") + ")"
  );
  console.log(
    "Target weights :",
    f3.constituents.map((c) => c.targetBps).join("/"),
    "(direct:",
    f3Direct.weightsBps.join("/") + ")"
  );
  console.log(
    "Current weights:",
    f3.constituents.map((c) => c.currentBps).join("/"),
    "(direct:",
    f3Direct.currentWeights.join("/") + ")"
  );
  console.log("Rebalanced logs:", f3.rebalances.length, "(error:", f3.rebalancesError + ")");
  console.log("LevelComputed  :", f3.levelHistory.length, "points (error:", f3.levelHistoryError + ")");

  assert.strictEqual(f3.name, "FORGE-3", "FORGE-3 name mismatch");
  assert.strictEqual(f3.name, f3Direct.name, "FORGE-3 name != direct");
  assert.strictEqual(Number(f3.baseLevel), 500, `FORGE-3 baseLevel expected 500, got ${f3.baseLevel}`);
  assert.strictEqual(f3.baseLevel, f3Direct.baseLevel, "FORGE-3 baseLevel != direct");
  assert.deepStrictEqual(
    f3.constituents.map((c) => c.symbol),
    ["NVDA", "MSFT", "AAPL"],
    "FORGE-3 symbols mismatch"
  );
  assert.deepStrictEqual(
    f3.constituents.map((c) => c.symbol),
    f3Direct.symbols,
    "FORGE-3 symbols != direct"
  );
  assert.deepStrictEqual(
    f3.constituents.map((c) => c.targetBps),
    [4000, 3500, 2500],
    "FORGE-3 target weights mismatch"
  );
  assert.deepStrictEqual(
    f3.constituents.map((c) => c.targetBps),
    f3Direct.weightsBps,
    "FORGE-3 target weights != direct"
  );
  assert.deepStrictEqual(
    f3.constituents.map((c) => c.currentBps),
    f3Direct.currentWeights,
    "FORGE-3 current weights != direct"
  );
  assert.strictEqual(f3.driftThresholdBps, 500, `FORGE-3 threshold expected 500, got ${f3.driftThresholdBps}`);
  assert.strictEqual(f3.driftThresholdBps, f3Direct.driftThresholdBps, "FORGE-3 threshold != direct");
  assert.strictEqual(Number(f3.divisor), 1, `FORGE-3 divisor expected 1.0, got ${f3.divisor}`);
  assert.strictEqual(f3.divisor, f3Direct.divisor, "FORGE-3 divisor != direct");
  assert.strictEqual(f3.level, f3Direct.level, "FORGE-3 level != direct");
  assert.strictEqual(f3.rebalanceCount, 0, `FORGE-3 rebalanceCount expected 0, got ${f3.rebalanceCount}`);
  assert.strictEqual(f3.rebalanceCount, f3Direct.rebalanceCount, "FORGE-3 rebalanceCount != direct");
  assert.strictEqual(f3.maxDriftBps, f3Direct.maxDriftBps, "FORGE-3 drift != direct");
  assert.strictEqual(f3.upkeepNeeded, f3Direct.upkeepNeeded, "FORGE-3 upkeepNeeded != direct");
  assert.strictEqual(f3.rebalancesError, null, `FORGE-3 rebalancesError not null: ${f3.rebalancesError}`);
  assert.strictEqual(f3.levelHistoryError, null, `FORGE-3 levelHistoryError not null: ${f3.levelHistoryError}`);
  assert.strictEqual(f3.rebalances.length, 0, "FORGE-3 should have 0 Rebalanced events");
  assert.strictEqual(f3.levelHistory.length, 1, `FORGE-3 LevelComputed points expected 1, got ${f3.levelHistory.length}`);
  console.log("[PASS] (a) RPC path: FORGE-5 & FORGE-3 match on-chain truth & direct contract reads");

  // ---- (b) Blockscout fallback parser (live fetch) ----
  console.log("\n--- (b) Blockscout fallback parser (live fetch) ---");
  const [keeperBs, calcBs] = await Promise.all([
    internals.fetchBlockscoutAddressLogs(cfg.contracts.keeper),
    internals.fetchBlockscoutAddressLogs(cfg.contracts.calculator)
  ]);
  assert.strictEqual(keeperBs.ok, true, `Blockscout keeper logs fetch failed: ${keeperBs.error}`);
  assert.strictEqual(calcBs.ok, true, `Blockscout calculator logs fetch failed: ${calcBs.error}`);

  const bsF5Rebs = internals
    .parseBlockscoutEventLogs(keeperBs.items, internals.KEEPER_ABI, "Rebalanced", 1)
    .map(internals.mapRebalancedLog);
  const bsF5Lvls = internals
    .parseBlockscoutEventLogs(calcBs.items, internals.CALC_ABI, "LevelComputed", 1)
    .map(internals.mapLevelComputedLog);
  const bsF3Rebs = internals
    .parseBlockscoutEventLogs(keeperBs.items, internals.KEEPER_ABI, "Rebalanced", 2)
    .map(internals.mapRebalancedLog);
  const bsF3Lvls = internals
    .parseBlockscoutEventLogs(calcBs.items, internals.CALC_ABI, "LevelComputed", 2)
    .map(internals.mapLevelComputedLog);

  console.log("Blockscout FORGE-5 Rebalanced   :", bsF5Rebs.length, "events (pages:", keeperBs.pages + ")");
  console.log("Blockscout FORGE-5 LevelComputed:", bsF5Lvls.length, "points (pages:", calcBs.pages + ")");
  console.log("Blockscout FORGE-3 Rebalanced   :", bsF3Rebs.length, "events");
  console.log("Blockscout FORGE-3 LevelComputed:", bsF3Lvls.length, "points");

  assert.strictEqual(bsF5Rebs.length, f5RebsChrono.length, "Blockscout FORGE-5 Rebalanced count mismatch");
  assert.deepStrictEqual(
    Array.from(bsF5Rebs, (r: RebalanceRow) => r.txHash.toLowerCase()),
    Array.from(f5RebsChrono, (r) => r.txHash.toLowerCase()),
    "Blockscout FORGE-5 Rebalanced txHashes mismatch"
  );
  assert.deepStrictEqual(
    Array.from(bsF5Rebs, (r: RebalanceRow) => r.trigger),
    Array.from(f5RebsChrono, (r) => r.trigger),
    "Blockscout FORGE-5 Rebalanced triggers mismatch"
  );
  assert.deepStrictEqual(
    Array.from(bsF5Rebs, (r: RebalanceRow) => r.diffWei),
    Array.from(f5RebsChrono, (r) => r.diffWei),
    "Blockscout FORGE-5 Rebalanced diffWei mismatch"
  );
  assert.strictEqual(bsF5Lvls.length, f5.levelHistory.length, "Blockscout FORGE-5 LevelComputed count mismatch");
  assert.strictEqual(bsF3Rebs.length, f3.rebalances.length, "Blockscout FORGE-3 Rebalanced count mismatch");
  assert.strictEqual(bsF3Lvls.length, f3.levelHistory.length, "Blockscout FORGE-3 LevelComputed count mismatch");
  console.log("[PASS] (b) Blockscout fallback parser matches RPC Rebalanced set & LevelComputed counts");

  // ---- (c) Simulated RPC-empty case -> full history via Blockscout fallback ----
  console.log("\n--- (c) Simulated RPC-empty case (stub RPC logs -> []) ---");
  const coreForFallback = await internals.fetchCoreFromRpc(f5Res.rpcUrl, 1);
  const fallbackHist = await internals.fetchHistoryWithFallback(
    f5Res.rpcUrl,
    1,
    coreForFallback,
    {
      queryLogsFn: async () => ({ ok: true, logs: [], error: null })
    }
  );
  const fbRebsChrono = fallbackHist.rebalances.slice().reverse();
  console.log(
    "Fallback Rebalanced   :",
    fallbackHist.rebalances.length,
    `(source: ${fallbackHist.rebalancesDiag.source}, diag: ${internals.formatHistoryDiag(fallbackHist.rebalancesDiag)})`
  );
  console.log(
    "Fallback LevelComputed:",
    fallbackHist.levelHistory.length,
    `(source: ${fallbackHist.levelHistoryDiag.source}, diag: ${internals.formatHistoryDiag(fallbackHist.levelHistoryDiag)})`
  );
  console.log("Fallback Consumer tx  :", fallbackHist.consumerTxHash);

  assert.strictEqual(fallbackHist.rebalancesError, null, `Fallback rebalancesError: ${fallbackHist.rebalancesError}`);
  assert.strictEqual(fallbackHist.levelHistoryError, null, `Fallback levelHistoryError: ${fallbackHist.levelHistoryError}`);
  assert.strictEqual(fallbackHist.rebalances.length, 2, "Fallback FORGE-5 Rebalanced expected 2");
  assert.deepStrictEqual(
    Array.from(fbRebsChrono, (r: RebalanceRow) => r.trigger),
    ["DRIFT", "SCHEDULE"],
    "Fallback triggers mismatch"
  );
  assert.deepStrictEqual(
    Array.from(fbRebsChrono, (r: RebalanceRow) => r.diffWei),
    ["512", "1193"],
    "Fallback diffWei mismatch"
  );
  assert.strictEqual(fallbackHist.levelHistory.length, f5.levelHistory.length, "Fallback LevelComputed count mismatch");
  assert.strictEqual(fallbackHist.rebalancesDiag.source, "Blockscout fallback", "Expected Blockscout fallback source");
  assert.strictEqual(fallbackHist.levelHistoryDiag.source, "Blockscout fallback", "Expected Blockscout fallback source");
  assert.ok(fallbackHist.consumerTxHash && fallbackHist.consumerTxHash.startsWith("0x"), "Fallback consumerTxHash missing");
  console.log("[PASS] (c) Simulated RPC-empty case recovers full history via Blockscout fallback");

  // ---- (d) Progressive render ordering: fetchCoreFromRpc has no history dependency ----
  console.log("\n--- (d) Progressive render ordering (fetchCoreFromRpc) ---");
  assert.strictEqual(typeof internals.fetchCoreFromRpc, "function", "fetchCoreFromRpc must be exported");
  assert.strictEqual("rebalances" in coreForFallback, false, "Core object must not contain rebalances");
  assert.strictEqual("levelHistory" in coreForFallback, false, "Core object must not contain levelHistory");
  assert.strictEqual(coreForFallback.name, "FORGE-5", "Core name mismatch");
  assert.strictEqual(coreForFallback.rebalanceCount, 2, "Core rebalanceCount mismatch");
  assert.strictEqual(coreForFallback.initialized, true, "Core initialized flag expected true");
  assert.strictEqual(
    coreForFallback.consumerProof?.txHash,
    null,
    "Core consumerProof.txHash must be null before history phase"
  );
  console.log("Core fields verified: name=FORGE-5, rebalanceCount=2, initialized=true, no rebalances/levelHistory keys, consumerProof.txHash=null");
  console.log("[PASS] (d) Progressive render ordering verified (core resolves without log queries)");

  console.log("\nALL DASHBOARD LIVE-DATA CHECKS PASSED.");
}

main().catch((err) => {
  console.error("\n[FAIL] Dashboard live-data check failed:", err?.message || err);
  process.exit(1);
});
