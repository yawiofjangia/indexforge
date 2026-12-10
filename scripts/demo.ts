import fs from "fs";
import path from "path";
import { ethers, network } from "hardhat";

const EXPLORER = "https://sepolia.basescan.org";

const FORGE5_SYMBOLS = ["AAPL", "MSFT", "NVDA", "AMZN", "GOOGL"];
const SEED_PRICES = ["232.50", "428.10", "131.40", "197.20", "166.80"];
const FORGE5_WEIGHTS = [3000, 2500, 2000, 1500, 1000];

const FORGE3_SYMBOLS = ["NVDA", "MSFT", "AAPL"];
const FORGE3_WEIGHTS = [4000, 3500, 2500];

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

  await (await calculator.setKeeper(await keeper.getAddress())).wait();

  const syms5B32 = FORGE5_SYMBOLS.map((s) => ethers.encodeBytes32String(s));
  const prices8 = SEED_PRICES.map((p) => ethers.parseUnits(p, 8));
  await (await feed.setPrices(syms5B32, prices8)).wait();

  // Create & initialize FORGE-5 (id=1)
  await (
    await registry.createIndex(
      "FORGE-5",
      syms5B32,
      FORGE5_WEIGHTS,
      3600,
      300,
      ethers.parseUnits("1000", 18)
    )
  ).wait();
  const forge5Id = 1n;
  await (await calculator.initialize(forge5Id)).wait();

  // Create & initialize FORGE-3 (id=2)
  const syms3B32 = FORGE3_SYMBOLS.map((s) => ethers.encodeBytes32String(s));
  await (
    await registry.createIndex(
      "FORGE-3",
      syms3B32,
      FORGE3_WEIGHTS,
      86400,
      500,
      ethers.parseUnits("500", 18)
    )
  ).wait();
  const forge3Id = 2n;
  await (await calculator.initialize(forge3Id)).wait();

  // Deploy IndexLevelConsumer and record initial FORGE-5 checkpoint
  const ConsumerFactory = await ethers.getContractFactory("IndexLevelConsumer");
  const consumer = await ConsumerFactory.deploy(await calculator.getAddress());
  await consumer.waitForDeployment();
  await (await consumer.checkpoint(forge5Id)).wait();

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

  const txLinks: Array<{ step: string; hash: string }> = [];

  // 1. Print FORGE-5 config
  const cfg = await registry.getIndex(forge5Id);
  const decodedSymbols = cfg.symbols.map((s: string) => ethers.decodeBytes32String(s));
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

  // 2. Current level & weights
  const startLevel = await calculator.computeLevel(forge5Id);
  const startWeights = (await calculator.currentWeights(forge5Id)).map(Number);
  const startDrift = Number(await calculator.driftBps(forge5Id));
  console.log(`\n[Before Price Move]`);
  console.log(`  Level:    ${fmtWad(startLevel)}`);
  console.log(
    `  Weights:  ${decodedSymbols.map((s: string, i: number) => `${s}=${startWeights[i]}bps`).join(", ")}`
  );
  console.log(`  MaxDrift: ${startDrift} bps`);

  // 3. Update 2 mock prices (idempotent oscillation so testnet re-runs always induce drift >= 300 bps)
  const [nvdaPrice] = await feed.getPrice(ethers.encodeBytes32String("NVDA"));
  const surgeMode = nvdaPrice < ethers.parseUnits("175.00", 8);
  const newNvda = surgeMode ? ethers.parseUnits("210.24", 8) : ethers.parseUnits("131.40", 8);
  const newMsft = surgeMode ? ethers.parseUnits("363.89", 8) : ethers.parseUnits("495.00", 8);

  console.log(
    `\n[Updating 2 Mock Prices] NVDA -> ${fmtUsd(newNvda)}, MSFT -> ${fmtUsd(newMsft)}`
  );
  const priceTx = await feed.setPrices(
    [ethers.encodeBytes32String("NVDA"), ethers.encodeBytes32String("MSFT")],
    [newNvda, newMsft]
  );
  const priceReceipt = await priceTx.wait();
  txLinks.push({ step: "setPrices (NVDA, MSFT)", hash: priceReceipt!.hash });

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

  // 5. checkUpkeep
  const checkData = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [forge5Id]);
  const [upkeepNeeded, performData] = await keeper.checkUpkeep(checkData);
  console.log(`\n[Keeper checkUpkeep] upkeepNeeded=${upkeepNeeded}`);
  if (!upkeepNeeded) {
    throw new Error("Expected upkeepNeeded=true after drift breach");
  }

  // 6. performUpkeep
  const rebTx = await keeper.performUpkeep(performData);
  const rebReceipt = await rebTx.wait();
  txLinks.push({ step: "performUpkeep (rebalance)", hash: rebReceipt!.hash });

  const rebEvent = rebReceipt!.logs
    .map((l) => {
      try {
        return keeper.interface.parseLog(l);
      } catch {
        return null;
      }
    })
    .find((e) => e && e.name === "Rebalanced");

  const levelBefore: bigint = rebEvent!.args.levelBefore;
  const levelAfter: bigint = rebEvent!.args.levelAfter;
  const divisorBefore: bigint = rebEvent!.args.divisorBefore;
  const divisorAfter: bigint = rebEvent!.args.divisorAfter;
  const triggerLabel = Number(rebEvent!.args.trigger) === 0 ? "SCHEDULE" : "DRIFT";
  const levelDiffWei = absDiff(levelAfter, levelBefore);

  // 7. Print restored weights & level continuity proof
  const postWeights = (await calculator.currentWeights(forge5Id)).map(Number);
  const postDrift = Number(await calculator.driftBps(forge5Id));
  const count = await keeper.rebalanceCount(forge5Id);

  console.log(`\n[After Rebalance — Continuity Proof]`);
  console.log(`  Trigger:         ${triggerLabel}`);
  console.log(`  Level Before:    ${fmtWad(levelBefore)} (${levelBefore.toString()} wei)`);
  console.log(`  Level After:     ${fmtWad(levelAfter)} (${levelAfter.toString()} wei)`);
  console.log(
    `  |After - Before|: ${levelDiffWei.toString()} wei (<= 1e12 invariant: ${levelDiffWei <= 10n ** 12n ? "PASS" : "FAIL"})`
  );
  console.log(`  Divisor Before:  ${fmtWad(divisorBefore)}`);
  console.log(`  Divisor After:   ${fmtWad(divisorAfter)}`);
  console.log(
    `  Restored Weights: ${decodedSymbols.map((s: string, i: number) => `${s}=${postWeights[i]}bps`).join(", ")}`
  );
  console.log(
    `  Post-Reb Drift:  ${postDrift} bps (<= 2 bps invariant: ${postDrift <= 2 ? "PASS" : "FAIL"})`
  );
  console.log(`  Rebalance Count: ${count.toString()}`);

  // 8. Record a poke event & optional consumer checkpoint for FORGE-5
  const pokeTx = await calculator.poke(forge5Id);
  const pokeReceipt = await pokeTx.wait();
  txLinks.push({ step: "poke (history anchor)", hash: pokeReceipt!.hash });

  if (consumer) {
    const cpTx = await consumer.checkpoint(forge5Id);
    const cpReceipt = await cpTx.wait();
    txLinks.push({ step: "IndexLevelConsumer.checkpoint (FORGE-5)", hash: cpReceipt!.hash });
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

    console.log(`\n[Isolation Proof — Index #${forge3Id}: ${f3Cfg.name}]`);
    console.log(`  Level:           ${fmtWad(f3LevelAfterReb)} (unchanged by FORGE-5 rebalance: ${levelUnchanged ? "PASS" : "FAIL"})`);
    console.log(`  Divisor:         ${fmtWad(f3StateAfterReb.divisor)} (unchanged: ${divisorUnchanged ? "PASS" : "FAIL"})`);
    console.log(
      `  Weights:         ${f3Syms.map((s: string, i: number) => `${s}=${f3Weights[i]}bps`).join(", ")}`
    );
    console.log(`  Rebalance Count: ${f3RebCount.toString()} (expected 0: ${countIsZero ? "PASS" : "FAIL"})`);
    console.log(
      "  Note: IndexRegistry hosts independent indexes side by side — rebalancing FORGE-5 left FORGE-3 untouched."
    );

    if (!levelUnchanged || !divisorUnchanged || !countIsZero) {
      throw new Error("FORGE-3 isolation invariant failed");
    }
  }

  if (!isLocal) {
    console.log("\nBasescan Transaction Links:");
    for (const t of txLinks) {
      console.log(`  - ${t.step}: ${EXPLORER}/tx/${t.hash}`);
    }
  } else {
    console.log("\n(Local Hardhat run complete — no live transactions broadcast.)");
  }
  console.log("");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
