import fs from "fs";
import path from "path";
import { ethers, network } from "hardhat";

const EXPLORER = "https://sepolia.basescan.org";

const SYMBOLS = ["AAPL", "MSFT", "NVDA", "AMZN", "GOOGL"];
const SEED_PRICES = ["232.50", "428.10", "131.40", "197.20", "166.80"];
const TARGET_WEIGHTS = [3000, 2500, 2000, 1500, 1000];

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

  const symsB32 = SYMBOLS.map((s) => ethers.encodeBytes32String(s));
  const prices8 = SEED_PRICES.map((p) => ethers.parseUnits(p, 8));
  await (await feed.setPrices(symsB32, prices8)).wait();

  await (
    await registry.createIndex(
      "FORGE-5",
      symsB32,
      TARGET_WEIGHTS,
      3600,
      300,
      ethers.parseUnits("1000", 18)
    )
  ).wait();

  const indexId = 1n;
  await (await calculator.initialize(indexId)).wait();
  return { feed, registry, calculator, keeper, indexId };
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
  return { feed, registry, calculator, keeper, indexId: BigInt(m.indexId) };
}

async function main() {
  const isLocal =
    network.name === "hardhat" ||
    process.argv.includes("--local") ||
    process.env.DEMO_LOCAL === "1";

  console.log(`\n=== IndexForge Rebalance Cycle Demo (${isLocal ? "LOCAL" : network.name}) ===\n`);

  const { feed, registry, calculator, keeper, indexId } = isLocal
    ? await setupLocalContracts()
    : await loadDeployedContracts();

  const txLinks: Array<{ step: string; hash: string }> = [];

  // 1. Print index config
  const cfg = await registry.getIndex(indexId);
  const decodedSymbols = cfg.symbols.map((s: string) => ethers.decodeBytes32String(s));
  console.log(`Index #${indexId}: ${cfg.name}`);
  console.log(
    `Rules: interval=${cfg.rebalanceInterval}s, driftThreshold=${cfg.driftThresholdBps} bps, baseLevel=${fmtWad(cfg.baseLevel, 2)}`
  );
  console.log("Constituents & Target Weights:");
  decodedSymbols.forEach((sym: string, i: number) => {
    console.log(`  - ${sym.padEnd(6)} target=${(Number(cfg.weightsBps[i]) / 100).toFixed(2)}% (${cfg.weightsBps[i]} bps)`);
  });

  // 2. Current level & weights
  const startLevel = await calculator.computeLevel(indexId);
  const startWeights = (await calculator.currentWeights(indexId)).map(Number);
  const startDrift = Number(await calculator.driftBps(indexId));
  console.log(`\n[Before Price Move]`);
  console.log(`  Level:   ${fmtWad(startLevel)}`);
  console.log(`  Weights: ${decodedSymbols.map((s: string, i: number) => `${s}=${startWeights[i]}bps`).join(", ")}`);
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

  // 4. Print drift & level before rebalance
  const preLevel = await calculator.computeLevel(indexId);
  const preWeights = (await calculator.currentWeights(indexId)).map(Number);
  const preDrift = Number(await calculator.driftBps(indexId));
  console.log(`\n[After Price Move — Pre-Rebalance]`);
  console.log(`  Level:    ${fmtWad(preLevel)}`);
  console.log(`  Weights:  ${decodedSymbols.map((s: string, i: number) => `${s}=${preWeights[i]}bps`).join(", ")}`);
  console.log(`  MaxDrift: ${preDrift} bps (threshold=${cfg.driftThresholdBps} bps)`);

  // 5. checkUpkeep
  const checkData = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [indexId]);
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
  const postWeights = (await calculator.currentWeights(indexId)).map(Number);
  const postDrift = Number(await calculator.driftBps(indexId));
  const count = await keeper.rebalanceCount(indexId);

  console.log(`\n[After Rebalance — Continuity Proof]`);
  console.log(`  Trigger:         ${triggerLabel}`);
  console.log(`  Level Before:    ${fmtWad(levelBefore)} (${levelBefore.toString()} wei)`);
  console.log(`  Level After:     ${fmtWad(levelAfter)} (${levelAfter.toString()} wei)`);
  console.log(`  |After - Before|: ${levelDiffWei.toString()} wei (<= 1e12 invariant: ${levelDiffWei <= 10n ** 12n ? "PASS" : "FAIL"})`);
  console.log(`  Divisor Before:  ${fmtWad(divisorBefore)}`);
  console.log(`  Divisor After:   ${fmtWad(divisorAfter)}`);
  console.log(`  Restored Weights: ${decodedSymbols.map((s: string, i: number) => `${s}=${postWeights[i]}bps`).join(", ")}`);
  console.log(`  Post-Reb Drift:  ${postDrift} bps (<= 2 bps invariant: ${postDrift <= 2 ? "PASS" : "FAIL"})`);
  console.log(`  Rebalance Count: ${count.toString()}`);

  // 8. Record a poke event as well
  const pokeTx = await calculator.poke(indexId);
  const pokeReceipt = await pokeTx.wait();
  txLinks.push({ step: "poke (history anchor)", hash: pokeReceipt!.hash });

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
