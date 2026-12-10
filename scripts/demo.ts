import fs from "fs";
import path from "path";
import { ethers, network } from "hardhat";

const EXPLORER = "https://sepolia.basescan.org";
const WAD = 10n ** 18n;

const FORGE5_SYMBOLS = ["AAPL", "MSFT", "NVDA", "AMZN", "GOOGL"];
const SEED_PRICES = ["232.50", "428.10", "131.40", "197.20", "166.80"];
const FORGE5_WEIGHTS = [3000, 2500, 2000, 1500, 1000];

const FORGE3_SYMBOLS = ["NVDA", "MSFT", "AAPL"];
const FORGE3_WEIGHTS = [4000, 3500, 2500];

interface TxRecord {
  step: string;
  hash: string | null;
  note?: string;
}

function fmtWad(v: bigint, dp = 6): string {
  const s = ethers.formatUnits(v, 18);
  const [i, f = ""] = s.split(".");
  return `${i}.${f.padEnd(dp, "0").slice(0, dp)}`;
}

function fmtUsd(p8: bigint): string {
  return `$${Number(ethers.formatUnits(p8, 8)).toFixed(2)}`;
}

function absDiff(a: bigint, b: bigint): bigint {
  return a >= b ? a - b : b - a;
}

async function sendBuffered(
  estimateFn: () => Promise<bigint>,
  sendFn: (overrides: { gasLimit: bigint }) => Promise<{ hash: string; wait: () => Promise<any> }>
): Promise<{ hash: string; blockNumber: number; logs: any[] }> {
  const est = await estimateFn();
  const gasLimit = (est * 130n + 99n) / 100n;
  const tx = await sendFn({ gasLimit });
  try {
    const receipt = await tx.wait();
    if (!receipt) {
      const err = new Error(`Transaction ${tx.hash} returned null receipt`) as Error & {
        txHash?: string;
      };
      err.txHash = tx.hash;
      throw err;
    }
    return receipt;
  } catch (err: any) {
    if (err && typeof err === "object" && !err.txHash) {
      err.txHash = tx.hash;
    }
    throw err;
  }
}

async function sendResilient(
  label: string,
  estimateFn: () => Promise<bigint>,
  sendFn: (overrides: { gasLimit: bigint }) => Promise<{ hash: string; wait: () => Promise<any> }>
): Promise<{ receipt: { hash: string; blockNumber: number; logs: any[] } | null; failedHash?: string }> {
  let lastHash: string | undefined;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const receipt = await sendBuffered(estimateFn, sendFn);
      return { receipt };
    } catch (err: any) {
      const txHash = err?.txHash || err?.receipt?.hash || err?.transactionHash || undefined;
      if (txHash) lastHash = txHash;
      const msg = err?.shortMessage || err?.message || String(err);
      if (attempt === 1) {
        console.warn(
          `[WARN] ${label} failed on attempt 1 (tx=${txHash ?? "n/a"}): ${msg} — retrying once with fresh gas estimate...`
        );
      } else {
        console.warn(
          `[WARN] ${label} failed on attempt 2 (tx=${txHash ?? "n/a"}): ${msg} — continuing.`
        );
      }
    }
  }
  return { receipt: null, failedHash: lastHash };
}

/**
 * Computes the expected max weight drift (bps) for given shares, target weights,
 * and candidate 8-decimal prices — mirrors IndexCalculator.currentWeights/driftBps.
 */
function previewMaxDriftBps(
  shares: bigint[],
  weightsBps: bigint[],
  prices8: bigint[]
): number {
  const vals = shares.map((s, i) => s * prices8[i]);
  const rawSum = vals.reduce((acc, v) => acc + v, 0n);
  if (rawSum === 0n) return 0;
  let maxDrift = 0;
  for (let i = 0; i < vals.length; i++) {
    const cur = Number((vals[i] * 10000n) / rawSum);
    const target = Number(weightsBps[i]);
    const diff = Math.abs(cur - target);
    if (diff > maxDrift) maxDrift = diff;
  }
  return maxDrift;
}

async function setupLocalContracts() {
  const FeedFactory = await ethers.getContractFactory("MockPriceFeed");
  const feed = await FeedFactory.deploy();
  await feed.waitForDeployment();

  const RegistryFactory = await ethers.getContractFactory("IndexRegistry");
  const registry = await RegistryFactory.deploy();
  await registry.waitForDeployment();

  const CalcFactory = await ethers.getContractFactory("IndexCalculator");
  const calculator = await CalcFactory.deploy(
    await registry.getAddress(),
    await feed.getAddress()
  );
  await calculator.waitForDeployment();

  const KeeperFactory = await ethers.getContractFactory("RebalanceKeeper");
  const keeper = await KeeperFactory.deploy(
    await registry.getAddress(),
    await calculator.getAddress()
  );
  await keeper.waitForDeployment();

  const keeperAddr = await keeper.getAddress();
  await sendBuffered(
    () => calculator.setKeeper.estimateGas(keeperAddr),
    (ov) => calculator.setKeeper(keeperAddr, ov)
  );

  const syms5B32 = FORGE5_SYMBOLS.map((s) => ethers.encodeBytes32String(s));
  const prices8 = SEED_PRICES.map((p) => ethers.parseUnits(p, 8));
  await sendBuffered(
    () => feed.setPrices.estimateGas(syms5B32, prices8),
    (ov) => feed.setPrices(syms5B32, prices8, ov)
  );

  // Create & initialize FORGE-5 (id=1)
  const forge5Base = ethers.parseUnits("1000", 18);
  await sendBuffered(
    () =>
      registry.createIndex.estimateGas(
        "FORGE-5",
        syms5B32,
        FORGE5_WEIGHTS,
        3600,
        300,
        forge5Base
      ),
    (ov) =>
      registry.createIndex("FORGE-5", syms5B32, FORGE5_WEIGHTS, 3600, 300, forge5Base, ov)
  );
  const forge5Id = 1n;
  await sendBuffered(
    () => calculator.initialize.estimateGas(forge5Id),
    (ov) => calculator.initialize(forge5Id, ov)
  );

  // Create & initialize FORGE-3 (id=2)
  const syms3B32 = FORGE3_SYMBOLS.map((s) => ethers.encodeBytes32String(s));
  const forge3Base = ethers.parseUnits("500", 18);
  await sendBuffered(
    () =>
      registry.createIndex.estimateGas(
        "FORGE-3",
        syms3B32,
        FORGE3_WEIGHTS,
        86400,
        500,
        forge3Base
      ),
    (ov) =>
      registry.createIndex("FORGE-3", syms3B32, FORGE3_WEIGHTS, 86400, 500, forge3Base, ov)
  );
  const forge3Id = 2n;
  await sendBuffered(
    () => calculator.initialize.estimateGas(forge3Id),
    (ov) => calculator.initialize(forge3Id, ov)
  );

  // Deploy IndexLevelConsumer and record initial FORGE-5 checkpoint
  const ConsumerFactory = await ethers.getContractFactory("IndexLevelConsumer");
  const consumer = await ConsumerFactory.deploy(await calculator.getAddress());
  await consumer.waitForDeployment();
  await sendBuffered(
    () => consumer.checkpoint.estimateGas(forge5Id),
    (ov) => consumer.checkpoint(forge5Id, ov)
  );

  return { feed, registry, calculator, keeper, consumer, forge5Id, forge3Id };
}

async function loadDeployedContracts() {
  const manifestPath = path.resolve(__dirname, "..", "deployments", "base-sepolia.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(
      `Missing ${manifestPath}. Deploy first with: npm run deploy:sepolia`
    );
  }
  const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const feed = await ethers.getContractAt("MockPriceFeed", m.contracts.MockPriceFeed.address);
  const registry = await ethers.getContractAt("IndexRegistry", m.contracts.IndexRegistry.address);
  const calculator = await ethers.getContractAt(
    "IndexCalculator",
    m.contracts.IndexCalculator.address
  );
  const keeper = await ethers.getContractAt("RebalanceKeeper", m.contracts.RebalanceKeeper.address);
  const consumer = m.contracts.IndexLevelConsumer
    ? await ethers.getContractAt("IndexLevelConsumer", m.contracts.IndexLevelConsumer.address)
    : null;

  const forge5Entry = Array.isArray(m.indexes)
    ? m.indexes.find((x: { name: string }) => x.name === "FORGE-5")
    : null;
  const forge3Entry = Array.isArray(m.indexes)
    ? m.indexes.find((x: { name: string }) => x.name === "FORGE-3")
    : null;

  const forge5Id = BigInt(forge5Entry ? forge5Entry.id : m.indexId || 1);
  const forge3Id = BigInt(forge3Entry ? forge3Entry.id : 2);
  return { feed, registry, calculator, keeper, consumer, forge5Id, forge3Id };
}

async function main() {
  const isLocal =
    network.name === "hardhat" ||
    process.argv.includes("--local") ||
    process.env.DEMO_LOCAL === "1";

  console.log(`\n=== IndexForge Rebalance Cycle Demo (${isLocal ? "LOCAL" : network.name}) ===\n`);

  const { feed, registry, calculator, keeper, consumer, forge5Id, forge3Id } = isLocal
    ? await setupLocalContracts()
    : await loadDeployedContracts();

  const txRecords: TxRecord[] = [];
  const invariants: Array<{ name: string; pass: boolean; detail: string }> = [];

  // 1. Print FORGE-5 config
  const cfg = await registry.getIndex(forge5Id);
  const decodedSymbols: string[] = cfg.symbols.map((s: string) => ethers.decodeBytes32String(s));
  console.log(`Index #${forge5Id}: ${cfg.name}`);
  console.log(
    `Rules: interval=${cfg.rebalanceInterval}s, driftThreshold=${cfg.driftThresholdBps} bps, baseLevel=${fmtWad(cfg.baseLevel, 2)}`
  );
  console.log("Constituents & Target Weights:");
  decodedSymbols.forEach((sym: string, i: number) => {
    console.log(
      `  - ${sym.padEnd(6)} target=${(Number(cfg.weightsBps[i]) / 100).toFixed(2)}% (${cfg.weightsBps[i]} bps)`
    );
  });

  // 2. Idempotent prologue: reset mock prices to seed set, poke FORGE-5, print "baseline restored"
  const seedSymsB32 = FORGE5_SYMBOLS.map((s) => ethers.encodeBytes32String(s));
  const seedPrices8 = SEED_PRICES.map((p) => ethers.parseUnits(p, 8));

  console.log(
    `\n[Prologue — Resetting Mock Prices to Seed Set] ${FORGE5_SYMBOLS.map((s, i) => `${s}=$${SEED_PRICES[i]}`).join(", ")}`
  );
  const seedResetReceipt = await sendBuffered(
    () => feed.setPrices.estimateGas(seedSymsB32, seedPrices8),
    (ov) => feed.setPrices(seedSymsB32, seedPrices8, ov)
  );
  txRecords.push({ step: "Seed reset (setPrices)", hash: seedResetReceipt.hash });

  const baselinePoke = await sendResilient(
    "Baseline poke (FORGE-5)",
    () => calculator.poke.estimateGas(forge5Id),
    (ov) => calculator.poke(forge5Id, ov)
  );
  txRecords.push({
    step: "Baseline poke (FORGE-5)",
    hash: baselinePoke.receipt ? baselinePoke.receipt.hash : baselinePoke.failedHash ?? null,
    note: baselinePoke.receipt ? undefined : "WARN: skipped after retry",
  });

  const baseState = await calculator.getIndexState(forge5Id);
  const baseLevelNow = await calculator.computeLevel(forge5Id);
  const baseWeights = (await calculator.currentWeights(forge5Id)).map(Number);
  const baseDrift = Number(await calculator.driftBps(forge5Id));
  const priorRebalanceCount = await keeper.rebalanceCount(forge5Id);

  console.log(`\n[Baseline Restored]`);
  console.log(`  Level:    ${fmtWad(baseLevelNow)}`);
  console.log(`  Divisor:  ${fmtWad(baseState.divisor)}`);
  console.log(
    `  Weights:  ${decodedSymbols.map((s: string, i: number) => `${s}=${baseWeights[i]}bps`).join(", ")}`
  );
  console.log(`  MaxDrift: ${baseDrift} bps`);
  if (baseState.divisor !== WAD) {
    console.log(
      `  Note:     Re-running after prior rebalance(s) (count=${priorRebalanceCount.toString()}, starting divisor=${fmtWad(baseState.divisor)} != 1.000000) — continuity invariant must still hold.`
    );
  }

  // 3. Choose 2-stock mock price move guaranteed to breach driftThresholdBps even on repeat runs
  const thresholdBps = Number(cfg.driftThresholdBps);
  const sharesBig: bigint[] = baseState.shares.map((s: bigint) => BigInt(s));
  const weightsBig: bigint[] = cfg.weightsBps.map((w: bigint) => BigInt(w));

  const primaryNvda = ethers.parseUnits("210.24", 8);
  const primaryMsft = ethers.parseUnits("363.89", 8);
  const altNvda = ethers.parseUnits("85.41", 8);
  const altMsft = ethers.parseUnits("556.53", 8);

  const candidatePrimaryPrices = decodedSymbols.map((sym, i) => {
    if (sym === "NVDA") return primaryNvda;
    if (sym === "MSFT") return primaryMsft;
    return seedPrices8[i];
  });
  const primaryDrift = previewMaxDriftBps(sharesBig, weightsBig, candidatePrimaryPrices);

  const usePrimary = primaryDrift >= thresholdBps;
  const newNvda = usePrimary ? primaryNvda : altNvda;
  const newMsft = usePrimary ? primaryMsft : altMsft;

  console.log(
    `\n[Updating 2 Mock Prices] NVDA -> ${fmtUsd(newNvda)}, MSFT -> ${fmtUsd(newMsft)}${
      usePrimary ? "" : " (alternate move selected so repeat run breaches drift threshold)"
    }`
  );
  const moveSymsB32 = [
    ethers.encodeBytes32String("NVDA"),
    ethers.encodeBytes32String("MSFT"),
  ];
  const movePrices8 = [newNvda, newMsft];
  const priceReceipt = await sendBuffered(
    () => feed.setPrices.estimateGas(moveSymsB32, movePrices8),
    (ov) => feed.setPrices(moveSymsB32, movePrices8, ov)
  );
  txRecords.push({ step: "Price move (NVDA, MSFT)", hash: priceReceipt.hash });

  // 4. Print drift & level before rebalance (and snapshot FORGE-3 before FORGE-5 rebalance)
  const preLevel = await calculator.computeLevel(forge5Id);
  const preWeights = (await calculator.currentWeights(forge5Id)).map(Number);
  const preDrift = Number(await calculator.driftBps(forge5Id));
  console.log(`\n[After Price Move — Pre-Rebalance]`);
  console.log(`  Level:    ${fmtWad(preLevel)}`);
  console.log(
    `  Weights:  ${decodedSymbols.map((s: string, i: number) => `${s}=${preWeights[i]}bps`).join(", ")}`
  );
  console.log(`  MaxDrift: ${preDrift} bps (threshold=${cfg.driftThresholdBps} bps)`);

  const forge3Exists = await registry.exists(forge3Id);
  const forge3LevelBeforeReb = forge3Exists ? await calculator.computeLevel(forge3Id) : 0n;
  const forge3StateBeforeReb = forge3Exists ? await calculator.getIndexState(forge3Id) : null;

  // 5. checkUpkeep (core — hard-fail)
  const checkData = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [forge5Id]);
  const [upkeepNeeded, performData] = await keeper.checkUpkeep(checkData);
  console.log(`\n[Keeper checkUpkeep] upkeepNeeded=${upkeepNeeded}`);
  if (!upkeepNeeded) {
    throw new Error("Expected upkeepNeeded=true after drift breach");
  }

  // 6. performUpkeep (core — hard-fail)
  const rebReceipt = await sendBuffered(
    () => keeper.performUpkeep.estimateGas(performData),
    (ov) => keeper.performUpkeep(performData, ov)
  );
  txRecords.push({ step: "Rebalance (performUpkeep)", hash: rebReceipt.hash });

  const rebEvent = rebReceipt.logs
    .map((l) => {
      try {
        return keeper.interface.parseLog(l);
      } catch {
        return null;
      }
    })
    .find((e) => e && e.name === "Rebalanced");

  if (!rebEvent) {
    throw new Error("Rebalanced event not found in performUpkeep receipt");
  }

  const levelBefore: bigint = rebEvent.args.levelBefore;
  const levelAfter: bigint = rebEvent.args.levelAfter;
  const divisorBefore: bigint = rebEvent.args.divisorBefore;
  const divisorAfter: bigint = rebEvent.args.divisorAfter;
  const triggerLabel = Number(rebEvent.args.trigger) === 0 ? "SCHEDULE" : "DRIFT";
  const levelDiffWei = absDiff(levelAfter, levelBefore);

  // 7. Print restored weights & assert level continuity proof
  const postWeights = (await calculator.currentWeights(forge5Id)).map(Number);
  const postDrift = Number(await calculator.driftBps(forge5Id));
  const count = await keeper.rebalanceCount(forge5Id);

  const continuityPass = levelDiffWei <= 10n ** 12n;
  const driftRestoredPass = postDrift <= 2;
  const countIncrementedPass = count === priorRebalanceCount + 1n;

  invariants.push({
    name: "Level continuity (|levelAfter - levelBefore| <= 1e12 wei)",
    pass: continuityPass,
    detail: `diff=${levelDiffWei.toString()} wei, divisor ${fmtWad(divisorBefore)} -> ${fmtWad(divisorAfter)}`,
  });
  invariants.push({
    name: "Post-rebalance drift (<= 2 bps)",
    pass: driftRestoredPass,
    detail: `maxDrift=${postDrift} bps`,
  });
  invariants.push({
    name: "Rebalance count incremented",
    pass: countIncrementedPass,
    detail: `${priorRebalanceCount.toString()} -> ${count.toString()} (${triggerLabel})`,
  });

  console.log(`\n[After Rebalance — Continuity Proof]`);
  console.log(`  Trigger:          ${triggerLabel}`);
  console.log(`  Level Before:     ${fmtWad(levelBefore)} (${levelBefore.toString()} wei)`);
  console.log(`  Level After:      ${fmtWad(levelAfter)} (${levelAfter.toString()} wei)`);
  console.log(
    `  |After - Before|: ${levelDiffWei.toString()} wei (<= 1e12 invariant: ${continuityPass ? "PASS" : "FAIL"})`
  );
  console.log(`  Divisor Before:   ${fmtWad(divisorBefore)}`);
  console.log(`  Divisor After:    ${fmtWad(divisorAfter)}`);
  console.log(
    `  Restored Weights: ${decodedSymbols.map((s: string, i: number) => `${s}=${postWeights[i]}bps`).join(", ")}`
  );
  console.log(
    `  Post-Reb Drift:   ${postDrift} bps (<= 2 bps invariant: ${driftRestoredPass ? "PASS" : "FAIL"})`
  );
  console.log(`  Rebalance Count:  ${count.toString()}`);

  if (!continuityPass) {
    throw new Error(`Continuity invariant failed: |after - before| = ${levelDiffWei} wei > 1e12`);
  }
  if (!driftRestoredPass) {
    throw new Error(`Post-rebalance drift invariant failed: ${postDrift} bps > 2`);
  }
  if (!countIncrementedPass) {
    throw new Error(
      `Rebalance count invariant failed: expected ${priorRebalanceCount + 1n}, got ${count}`
    );
  }

  // 8. Resilient post-rebalance poke & consumer checkpoint (retry once, WARN & continue on failure)
  const postPoke = await sendResilient(
    "Post-rebalance poke (FORGE-5)",
    () => calculator.poke.estimateGas(forge5Id),
    (ov) => calculator.poke(forge5Id, ov)
  );
  txRecords.push({
    step: "Post-rebalance poke (FORGE-5)",
    hash: postPoke.receipt ? postPoke.receipt.hash : postPoke.failedHash ?? null,
    note: postPoke.receipt ? undefined : "WARN: skipped after retry",
  });

  if (consumer) {
    const cpRes = await sendResilient(
      "IndexLevelConsumer.checkpoint (FORGE-5)",
      () => consumer.checkpoint.estimateGas(forge5Id),
      (ov) => consumer.checkpoint(forge5Id, ov)
    );
    txRecords.push({
      step: "IndexLevelConsumer.checkpoint (FORGE-5)",
      hash: cpRes.receipt ? cpRes.receipt.hash : cpRes.failedHash ?? null,
      note: cpRes.receipt ? undefined : "WARN: skipped after retry",
    });
  }

  // 9. Isolation Proof: FORGE-3 untouched by FORGE-5 rebalance
  if (forge3Exists) {
    const f3Cfg = await registry.getIndex(forge3Id);
    const f3Syms = f3Cfg.symbols.map((s: string) => ethers.decodeBytes32String(s));
    const f3LevelAfterReb = await calculator.computeLevel(forge3Id);
    const f3Weights = (await calculator.currentWeights(forge3Id)).map(Number);
    const f3StateAfterReb = await calculator.getIndexState(forge3Id);
    const f3RebCount = await keeper.rebalanceCount(forge3Id);

    const levelUnchanged = f3LevelAfterReb === forge3LevelBeforeReb;
    const divisorUnchanged =
      forge3StateBeforeReb !== null && f3StateAfterReb.divisor === forge3StateBeforeReb.divisor;
    const countIsZero = f3RebCount === 0n;
    const isolationPass = levelUnchanged && divisorUnchanged && countIsZero;

    invariants.push({
      name: "FORGE-3 isolation (level & divisor unchanged, rebalanceCount == 0)",
      pass: isolationPass,
      detail: `level=${fmtWad(f3LevelAfterReb)}, divisor=${fmtWad(f3StateAfterReb.divisor)}, count=${f3RebCount.toString()}`,
    });

    console.log(`\n[Isolation Proof — Index #${forge3Id}: ${f3Cfg.name}]`);
    console.log(
      `  Level:           ${fmtWad(f3LevelAfterReb)} (unchanged by FORGE-5 rebalance: ${levelUnchanged ? "PASS" : "FAIL"})`
    );
    console.log(
      `  Divisor:         ${fmtWad(f3StateAfterReb.divisor)} (unchanged: ${divisorUnchanged ? "PASS" : "FAIL"})`
    );
    console.log(
      `  Weights:         ${f3Syms.map((s: string, i: number) => `${s}=${f3Weights[i]}bps`).join(", ")}`
    );
    console.log(
      `  Rebalance Count: ${f3RebCount.toString()} (expected 0: ${countIsZero ? "PASS" : "FAIL"})`
    );
    console.log(
      "  Note: IndexRegistry hosts independent indexes side by side — rebalancing FORGE-5 left FORGE-3 untouched."
    );

    if (!isolationPass) {
      throw new Error("FORGE-3 isolation invariant failed");
    }
  }

  // 10. Copy-pasteable summary block for BUILD-STATUS.md
  console.log("\n=== Summary (copy-paste for BUILD-STATUS.md) ===");
  console.log(`Network: ${isLocal ? "hardhat (local)" : `${network.name} (chainId 84532)`}`);
  console.log("\nTransactions:");
  for (const t of txRecords) {
    const suffix = t.note ? ` [${t.note}]` : "";
    if (!t.hash) {
      console.log(`- ${t.step}: none${suffix}`);
    } else if (isLocal) {
      console.log(`- ${t.step}: \`${t.hash}\` (local)${suffix}`);
    } else {
      console.log(`- ${t.step}: \`${t.hash}\` — ${EXPLORER}/tx/${t.hash}${suffix}`);
    }
  }
  console.log("\nInvariants:");
  for (const inv of invariants) {
    console.log(`- [${inv.pass ? "PASS" : "FAIL"}] ${inv.name} (${inv.detail})`);
  }
  console.log("");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
