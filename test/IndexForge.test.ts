import { expect } from "chai";
import { ethers } from "hardhat";

const SYM = (s: string) => ethers.encodeBytes32String(s);
const P8 = (dollars: string) => ethers.parseUnits(dollars, 8);
const WAD = (val: string) => ethers.parseUnits(val, 18);

const FORGE5_SYMBOLS = [SYM("AAPL"), SYM("MSFT"), SYM("NVDA"), SYM("AMZN"), SYM("GOOGL")];
const FORGE5_WEIGHTS = [3000, 2500, 2000, 1500, 1000];
const FORGE5_PRICES = [P8("232.50"), P8("428.10"), P8("131.40"), P8("197.20"), P8("166.80")];
const BASE_LEVEL = WAD("1000");

function absDiff(a: bigint, b: bigint): bigint {
  return a >= b ? a - b : b - a;
}

describe("IndexForge", function () {
  async function deployFixture() {
    const [owner, alice, bob] = await ethers.getSigners();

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

    await calculator.setKeeper(await keeper.getAddress());

    return { owner, alice, bob, feed, registry, calculator, keeper };
  }

  async function deploySeededForge5() {
    const ctx = await deployFixture();
    await ctx.feed.setPrices(FORGE5_SYMBOLS, FORGE5_PRICES);
    await ctx.registry.createIndex(
      "FORGE-5",
      FORGE5_SYMBOLS,
      FORGE5_WEIGHTS,
      3600,
      300,
      BASE_LEVEL
    );
    const indexId = 1n;
    await ctx.calculator.initialize(indexId);
    return { ...ctx, indexId };
  }

  describe("MockPriceFeed", function () {
    it("sets single price, updates updatedAt, and exposes AggregatorV3 latestRoundData", async function () {
      const { feed } = await deployFixture();
      const tx = await feed.setPrice(SYM("AAPL"), P8("232.50"));
      const receipt = await tx.wait();
      const block = await ethers.provider.getBlock(receipt!.blockNumber);

      const [price8, updatedAt] = await feed.getPrice(SYM("AAPL"));
      expect(price8).to.equal(P8("232.50"));
      expect(updatedAt).to.equal(BigInt(block!.timestamp));

      const [roundId, answer, startedAt, lUpdatedAt, answeredInRound] =
        await feed.latestRoundData(SYM("AAPL"));
      expect(roundId).to.equal(1n);
      expect(answer).to.equal(P8("232.50"));
      expect(startedAt).to.equal(BigInt(block!.timestamp));
      expect(lUpdatedAt).to.equal(BigInt(block!.timestamp));
      expect(answeredInRound).to.equal(1n);
    });

    it("batch-sets prices and increments roundId on subsequent update", async function () {
      const { feed } = await deployFixture();
      await feed.setPrices(FORGE5_SYMBOLS, FORGE5_PRICES);

      await ethers.provider.send("evm_increaseTime", [120]);
      await ethers.provider.send("evm_mine", []);

      const [, t1] = await feed.getPrice(SYM("NVDA"));
      await feed.setPrice(SYM("NVDA"), P8("150.00"));
      const [p2, t2] = await feed.getPrice(SYM("NVDA"));
      const [roundId] = await feed.latestRoundData(SYM("NVDA"));

      expect(p2).to.equal(P8("150.00"));
      expect(t2 > t1).to.equal(true);
      expect(roundId).to.equal(2n);
    });

    it("restricts setPrice and setPrices to owner", async function () {
      const { feed, alice } = await deployFixture();
      const feedAsAlice = feed.connect(alice) as typeof feed;

      let revertedSingle = false;
      try {
        await feedAsAlice.setPrice(SYM("AAPL"), P8("100.00"));
      } catch (e: any) {
        revertedSingle = String(e.message).includes("NotOwner");
      }
      expect(revertedSingle).to.equal(true);

      let revertedBatch = false;
      try {
        await feedAsAlice.setPrices([SYM("AAPL")], [P8("100.00")]);
      } catch (e: any) {
        revertedBatch = String(e.message).includes("NotOwner");
      }
      expect(revertedBatch).to.equal(true);
    });

    it("reverts on zero price or empty symbol", async function () {
      const { feed } = await deployFixture();

      let zeroReverted = false;
      try {
        await feed.setPrice(SYM("AAPL"), 0n);
      } catch (e: any) {
        zeroReverted = String(e.message).includes("ZeroPrice");
      }
      expect(zeroReverted).to.equal(true);

      let emptyReverted = false;
      try {
        await feed.setPrice(ethers.ZeroHash, P8("10.00"));
      } catch (e: any) {
        emptyReverted = String(e.message).includes("EmptySymbol");
      }
      expect(emptyReverted).to.equal(true);
    });
  });

  describe("IndexRegistry", function () {
    it("creates an index and round-trips all fields via getIndex", async function () {
      const { registry, alice } = await deployFixture();
      const regAlice = registry.connect(alice) as typeof registry;

      const tx = await regAlice.createIndex(
        "FORGE-5",
        FORGE5_SYMBOLS,
        FORGE5_WEIGHTS,
        3600,
        300,
        BASE_LEVEL
      );
      const receipt = await tx.wait();
      const block = await ethers.provider.getBlock(receipt!.blockNumber);

      expect(await registry.indexCount()).to.equal(1n);
      expect(await registry.exists(1n)).to.equal(true);

      const cfg = await registry.getIndex(1n);
      expect(cfg.name).to.equal("FORGE-5");
      expect(cfg.symbols).to.deep.equal(FORGE5_SYMBOLS);
      expect(cfg.weightsBps.map(Number)).to.deep.equal(FORGE5_WEIGHTS);
      expect(Number(cfg.rebalanceInterval)).to.equal(3600);
      expect(Number(cfg.driftThresholdBps)).to.equal(300);
      expect(cfg.baseLevel).to.equal(BASE_LEVEL);
      expect(cfg.creator).to.equal(alice.address);
      expect(cfg.createdAt).to.equal(BigInt(block!.timestamp));
    });

    it("rejects weights that do not sum to 10000", async function () {
      const { registry } = await deployFixture();
      let ok = false;
      try {
        await registry.createIndex(
          "BAD-SUM",
          [SYM("AAPL"), SYM("MSFT")],
          [5000, 4999],
          3600,
          300,
          BASE_LEVEL
        );
      } catch (e: any) {
        ok = String(e.message).includes("InvalidWeightSum");
      }
      expect(ok).to.equal(true);
    });

    it("rejects duplicate symbols", async function () {
      const { registry } = await deployFixture();
      let ok = false;
      try {
        await registry.createIndex(
          "DUP",
          [SYM("AAPL"), SYM("AAPL")],
          [5000, 5000],
          3600,
          300,
          BASE_LEVEL
        );
      } catch (e: any) {
        ok = String(e.message).includes("DuplicateSymbol");
      }
      expect(ok).to.equal(true);
    });

    it("rejects fewer than 2 constituents (1 constituent)", async function () {
      const { registry } = await deployFixture();
      let ok = false;
      try {
        await registry.createIndex("ONE", [SYM("AAPL")], [10000], 3600, 300, BASE_LEVEL);
      } catch (e: any) {
        ok = String(e.message).includes("InvalidConstituentCount");
      }
      expect(ok).to.equal(true);
    });

    it("rejects more than 20 constituents (21 constituents)", async function () {
      const { registry } = await deployFixture();
      const syms = Array.from({ length: 21 }, (_, i) => SYM(`T${i + 1}`));
      const wts = Array.from({ length: 21 }, (_, i) => (i === 0 ? 520 : 474)); // sum = 10000
      let ok = false;
      try {
        await registry.createIndex("TOO-MANY", syms, wts, 3600, 300, BASE_LEVEL);
      } catch (e: any) {
        ok = String(e.message).includes("InvalidConstituentCount");
      }
      expect(ok).to.equal(true);
    });

    it("rejects zero weight for any constituent", async function () {
      const { registry } = await deployFixture();
      let ok = false;
      try {
        await registry.createIndex(
          "ZERO-W",
          [SYM("AAPL"), SYM("MSFT")],
          [10000, 0],
          3600,
          300,
          BASE_LEVEL
        );
      } catch (e: any) {
        ok = String(e.message).includes("ZeroWeight");
      }
      expect(ok).to.equal(true);
    });

    it("rejects rebalanceInterval < 60 seconds", async function () {
      const { registry } = await deployFixture();
      let ok = false;
      try {
        await registry.createIndex(
          "SHORT-INT",
          [SYM("AAPL"), SYM("MSFT")],
          [5000, 5000],
          59,
          300,
          BASE_LEVEL
        );
      } catch (e: any) {
        ok = String(e.message).includes("IntervalTooShort");
      }
      expect(ok).to.equal(true);
    });

    it("rejects driftThresholdBps > 5000 and zero baseLevel", async function () {
      const { registry } = await deployFixture();
      let driftReverted = false;
      try {
        await registry.createIndex(
          "HIGH-DRIFT",
          [SYM("AAPL"), SYM("MSFT")],
          [5000, 5000],
          3600,
          5001,
          BASE_LEVEL
        );
      } catch (e: any) {
        driftReverted = String(e.message).includes("DriftThresholdTooHigh");
      }
      expect(driftReverted).to.equal(true);

      let baseReverted = false;
      try {
        await registry.createIndex(
          "ZERO-BASE",
          [SYM("AAPL"), SYM("MSFT")],
          [5000, 5000],
          3600,
          300,
          0n
        );
      } catch (e: any) {
        baseReverted = String(e.message).includes("ZeroBaseLevel");
      }
      expect(baseReverted).to.equal(true);
    });
  });

  describe("IndexCalculator", function () {
    it("initializes with level == baseLevel within 1e12 tolerance (18-dec)", async function () {
      const { calculator, indexId } = await deploySeededForge5();
      const level = await calculator.computeLevel(indexId);
      const diff = absDiff(level, BASE_LEVEL);
      expect(diff <= 10n ** 12n).to.equal(true);
    });

    it("computes exact expected level after a single constituent price change", async function () {
      const { feed, calculator, indexId } = await deploySeededForge5();
      // AAPL has 30% weight (3000 bps) at baseLevel 1000 => initial contribution = 300.
      // Doubling AAPL from $232.50 to $465.00 adds +300 => expected level = 1300.00e18.
      await feed.setPrice(SYM("AAPL"), P8("465.00"));
      const level = await calculator.computeLevel(indexId);
      const expected = WAD("1300");
      expect(absDiff(level, expected) <= 10n ** 12n).to.equal(true);
    });

    it("returns currentWeights summing to ~10000 (floor division) matching targets at init", async function () {
      const { calculator, indexId } = await deploySeededForge5();
      const weights = (await calculator.currentWeights(indexId)).map(Number);
      const sum = weights.reduce((a, b) => a + b, 0);
      expect(sum).to.be.greaterThanOrEqual(9995);
      expect(sum).to.be.lessThanOrEqual(10000);
      for (let i = 0; i < FORGE5_WEIGHTS.length; i++) {
        expect(Math.abs(weights[i] - FORGE5_WEIGHTS[i])).to.be.lessThanOrEqual(1);
      }
    });

    it("computes exact driftBps after a crafted price move", async function () {
      const { feed, calculator, indexId } = await deploySeededForge5();
      // Initial contributions: AAPL 300, MSFT 250, NVDA 200, AMZN 150, GOOGL 100 (total 1000).
      // Move NVDA +50% ($131.40 -> $197.10): NVDA becomes 300, total = 1100.
      // New weights (floor):
      // AAPL: floor(300/1100 * 10000) = 2727 (target 3000 => drift 273)
      // MSFT: floor(250/1100 * 10000) = 2272 (target 2500 => drift 228)
      // NVDA: floor(300/1100 * 10000) = 2727 (target 2000 => drift 727) <-- max drift = 727 bps
      await feed.setPrice(SYM("NVDA"), P8("197.10"));
      const drift = Number(await calculator.driftBps(indexId));
      expect(Math.abs(drift - 727)).to.be.lessThanOrEqual(1);
    });

    it("reverts cleanly when any constituent price is missing", async function () {
      const { feed, registry, calculator } = await deployFixture();
      // Only seed AAPL, leave MSFT unset
      await feed.setPrice(SYM("AAPL"), P8("200.00"));
      await registry.createIndex(
        "MISSING-P",
        [SYM("AAPL"), SYM("MSFT")],
        [5000, 5000],
        3600,
        300,
        BASE_LEVEL
      );

      let reverted = false;
      try {
        await calculator.initialize(1n);
      } catch (e: any) {
        reverted = String(e.message).includes("MissingPrice");
      }
      expect(reverted).to.equal(true);
    });

    it("poke records lastLevel and lastComputedAt on-chain", async function () {
      const { feed, calculator, indexId, alice } = await deploySeededForge5();
      await feed.setPrice(SYM("GOOGL"), P8("250.20")); // +50% on 10% weight => +50 => 1050

      const calcAlice = calculator.connect(alice) as typeof calculator;
      const tx = await calcAlice.poke(indexId);
      const receipt = await tx.wait();
      const block = await ethers.provider.getBlock(receipt!.blockNumber);

      const state = await calculator.getIndexState(indexId);
      expect(absDiff(state.lastLevel, WAD("1050")) <= 10n ** 12n).to.equal(true);
      expect(state.lastComputedAt).to.equal(BigInt(block!.timestamp));
    });

    it("reverts on second setKeeper call with KeeperAlreadySet", async function () {
      const { calculator, bob } = await deployFixture();
      // deployFixture already wired keeper once
      let reverted = false;
      try {
        await calculator.setKeeper(bob.address);
      } catch (e: any) {
        reverted = String(e.message).includes("KeeperAlreadySet");
      }
      expect(reverted).to.equal(true);
    });

    it("restricts setKeeper to owner even before keeper is set", async function () {
      const [, alice, bob] = await ethers.getSigners();
      const FeedFactory = await ethers.getContractFactory("MockPriceFeed");
      const feed = await FeedFactory.deploy();
      const RegistryFactory = await ethers.getContractFactory("IndexRegistry");
      const registry = await RegistryFactory.deploy();
      const CalcFactory = await ethers.getContractFactory("IndexCalculator");
      const calculator = await CalcFactory.deploy(
        await registry.getAddress(),
        await feed.getAddress()
      );

      const calcAlice = calculator.connect(alice) as typeof calculator;
      let reverted = false;
      try {
        await calcAlice.setKeeper(bob.address);
      } catch (e: any) {
        reverted = String(e.message).includes("NotOwner");
      }
      expect(reverted).to.equal(true);
    });
  });

  describe("RebalanceKeeper", function () {
    it("checkUpkeep returns false when fresh and low drift", async function () {
      const { keeper, indexId } = await deploySeededForge5();
      const checkData = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [indexId]);
      const [needed, performData] = await keeper.checkUpkeep(checkData);
      expect(needed).to.equal(false);
      expect(performData).to.equal("0x");
      expect(await keeper.rebalanceDue(indexId)).to.equal(false);
    });

    it("performUpkeep reverts when rebalance is not due", async function () {
      const { keeper, indexId } = await deploySeededForge5();
      const performData = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [indexId]);
      let reverted = false;
      try {
        await keeper.performUpkeep(performData);
      } catch (e: any) {
        reverted = String(e.message).includes("RebalanceNotDue");
      }
      expect(reverted).to.equal(true);
    });

    it("triggers SCHEDULE rebalance after rebalanceInterval via time travel", async function () {
      const { keeper, indexId } = await deploySeededForge5();
      const checkData = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [indexId]);

      await ethers.provider.send("evm_increaseTime", [3601]);
      await ethers.provider.send("evm_mine", []);

      const [needed, performData] = await keeper.checkUpkeep(checkData);
      expect(needed).to.equal(true);
      expect(await keeper.rebalanceDue(indexId)).to.equal(true);

      const tx = await keeper.performUpkeep(performData);
      const receipt = await tx.wait();
      const parsed = receipt!.logs
        .map((l) => {
          try {
            return keeper.interface.parseLog(l);
          } catch {
            return null;
          }
        })
        .find((e) => e && e.name === "Rebalanced");

      expect(parsed).to.not.equal(undefined);
      expect(parsed!.args.indexId).to.equal(indexId);
      expect(Number(parsed!.args.trigger)).to.equal(0); // Trigger.SCHEDULE
      expect(await keeper.rebalanceCount(indexId)).to.equal(1n);
    });

    it("triggers DRIFT rebalance before interval, restores weights, and preserves level continuity", async function () {
      const { feed, calculator, keeper, indexId, bob } = await deploySeededForge5();
      const checkData = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [indexId]);

      // Surge NVDA +60% ($131.40 -> $210.24) and drop MSFT -15% ($428.10 -> $363.89)
      await feed.setPrices([SYM("NVDA"), SYM("MSFT")], [P8("210.24"), P8("363.89")]);

      const driftBefore = Number(await calculator.driftBps(indexId));
      expect(driftBefore).to.be.greaterThanOrEqual(300);

      const [needed, performData] = await keeper.checkUpkeep(checkData);
      expect(needed).to.equal(true);

      const levelBefore = await calculator.computeLevel(indexId);
      const keeperBob = keeper.connect(bob) as typeof keeper;
      const tx = await keeperBob.performUpkeep(performData);
      const receipt = await tx.wait();

      const levelAfter = await calculator.computeLevel(indexId);
      expect(absDiff(levelAfter, levelBefore) <= 10n ** 12n).to.equal(true);

      const weightsAfter = (await calculator.currentWeights(indexId)).map(Number);
      for (let i = 0; i < FORGE5_WEIGHTS.length; i++) {
        expect(Math.abs(weightsAfter[i] - FORGE5_WEIGHTS[i])).to.be.lessThanOrEqual(2);
      }

      const parsed = receipt!.logs
        .map((l) => {
          try {
            return keeper.interface.parseLog(l);
          } catch {
            return null;
          }
        })
        .find((e) => e && e.name === "Rebalanced");

      expect(parsed).to.not.equal(undefined);
      expect(Number(parsed!.args.trigger)).to.equal(1); // Trigger.DRIFT
      expect(parsed!.args.levelBefore).to.equal(levelBefore);
      expect(parsed!.args.levelAfter).to.equal(levelAfter);
      expect(parsed!.args.divisorBefore).to.not.equal(parsed!.args.divisorAfter);
      expect(await keeper.rebalanceCount(indexId)).to.equal(1n);
    });

    it("maintains level continuity across a second rebalance after further price moves", async function () {
      const { feed, calculator, keeper, indexId } = await deploySeededForge5();
      const checkData = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [indexId]);

      // First rebalance (drift)
      await feed.setPrice(SYM("NVDA"), P8("210.24"));
      await keeper.performUpkeep(checkData);
      const state1 = await calculator.getIndexState(indexId);

      // Second price move: AAPL +45%, GOOGL -20%
      await feed.setPrices([SYM("AAPL"), SYM("GOOGL")], [P8("337.13"), P8("133.44")]);
      const levelBefore2 = await calculator.computeLevel(indexId);

      const [needed2, performData2] = await keeper.checkUpkeep(checkData);
      expect(needed2).to.equal(true);
      await keeper.performUpkeep(performData2);

      const levelAfter2 = await calculator.computeLevel(indexId);
      const state2 = await calculator.getIndexState(indexId);

      expect(absDiff(levelAfter2, levelBefore2) <= 10n ** 12n).to.equal(true);
      expect(state2.divisor).to.not.equal(state1.divisor);
      expect(await keeper.rebalanceCount(indexId)).to.equal(2n);

      const weightsAfter2 = (await calculator.currentWeights(indexId)).map(Number);
      for (let i = 0; i < FORGE5_WEIGHTS.length; i++) {
        expect(Math.abs(weightsAfter2[i] - FORGE5_WEIGHTS[i])).to.be.lessThanOrEqual(2);
      }
    });
  });

  describe("End-to-End Lifecycle", function () {
    it("runs full FORGE-5 lifecycle: create -> init -> move -> drift -> rebalance -> poke", async function () {
      const { feed, registry, calculator, keeper, alice } = await deployFixture();

      // 1. Seed initial prices
      await feed.setPrices(FORGE5_SYMBOLS, FORGE5_PRICES);

      // 2. Permissionlessly create FORGE-5
      await (registry.connect(alice) as typeof registry).createIndex(
        "FORGE-5",
        FORGE5_SYMBOLS,
        FORGE5_WEIGHTS,
        3600,
        300,
        BASE_LEVEL
      );
      const indexId = 1n;

      // 3. Initialize
      await calculator.initialize(indexId);
      const initLevel = await calculator.computeLevel(indexId);
      expect(absDiff(initLevel, BASE_LEVEL) <= 10n ** 12n).to.equal(true);

      // 4. Move prices to cause drift breach
      await feed.setPrices([SYM("NVDA"), SYM("AMZN")], [P8("197.10"), P8("157.76")]);
      const preRebLevel = await calculator.computeLevel(indexId);
      const preDrift = Number(await calculator.driftBps(indexId));
      expect(preDrift).to.be.greaterThanOrEqual(300);

      // 5. Keeper executes rebalance
      const checkData = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [indexId]);
      const [needed, performData] = await keeper.checkUpkeep(checkData);
      expect(needed).to.equal(true);
      await keeper.performUpkeep(performData);

      // 6. Verify weights restored & level continuous
      const postRebLevel = await calculator.computeLevel(indexId);
      expect(absDiff(postRebLevel, preRebLevel) <= 10n ** 12n).to.equal(true);
      expect(Number(await calculator.driftBps(indexId))).to.be.lessThanOrEqual(2);

      // 7. Subsequent price tick & poke for on-chain history
      await feed.setPrice(SYM("MSFT"), P8("450.00"));
      await calculator.poke(indexId);
      const finalState = await calculator.getIndexState(indexId);
      expect(finalState.lastLevel > postRebLevel).to.equal(true);
      expect(await keeper.rebalanceCount(indexId)).to.equal(1n);
    });
  });

  describe("IndexLevelConsumer & Multi-Index Isolation", function () {
    it("checkpoint records live level equal to calculator.computeLevel at that block", async function () {
      const { calculator, indexId, alice } = await deploySeededForge5();
      const ConsumerFactory = await ethers.getContractFactory("IndexLevelConsumer");
      const consumer = await ConsumerFactory.deploy(await calculator.getAddress());
      await consumer.waitForDeployment();

      const expectedLevel = await calculator.computeLevel(indexId);
      const expectedDrift = await calculator.driftBps(indexId);

      const consumerAlice = consumer.connect(alice) as typeof consumer;
      const tx = await consumerAlice.checkpoint(indexId);
      const receipt = await tx.wait();
      const block = await ethers.provider.getBlock(receipt!.blockNumber);

      const cp = await consumer.latestCheckpoint(indexId);
      expect(cp.level).to.equal(expectedLevel);
      expect(cp.driftBps).to.equal(expectedDrift);
      expect(cp.timestamp).to.equal(BigInt(block!.timestamp));
      expect(cp.caller).to.equal(alice.address);
      expect(await consumer.checkpointCount(indexId)).to.equal(1n);

      const parsed = receipt!.logs
        .map((l) => {
          try {
            return consumer.interface.parseLog(l);
          } catch {
            return null;
          }
        })
        .find((e) => e && e.name === "CheckpointRecorded");

      expect(parsed).to.not.equal(undefined);
      expect(parsed!.args.indexId).to.equal(indexId);
      expect(parsed!.args.checkpointNumber).to.equal(1n);
      expect(parsed!.args.level).to.equal(expectedLevel);
    });

    it("checkpoint after a price move reflects the updated level and drift", async function () {
      const { feed, calculator, indexId, bob } = await deploySeededForge5();
      const ConsumerFactory = await ethers.getContractFactory("IndexLevelConsumer");
      const consumer = await ConsumerFactory.deploy(await calculator.getAddress());
      await consumer.waitForDeployment();

      await consumer.checkpoint(indexId);
      const cp1 = await consumer.latestCheckpoint(indexId);

      await feed.setPrice(SYM("NVDA"), P8("210.24"));
      const liveLevelAfter = await calculator.computeLevel(indexId);
      const liveDriftAfter = await calculator.driftBps(indexId);

      const consumerBob = consumer.connect(bob) as typeof consumer;
      await consumerBob.checkpoint(indexId);
      const cp2 = await consumer.latestCheckpoint(indexId);

      expect(cp2.level).to.equal(liveLevelAfter);
      expect(cp2.level).to.not.equal(cp1.level);
      expect(cp2.driftBps).to.equal(liveDriftAfter);
      expect(cp2.caller).to.equal(bob.address);
      expect(await consumer.checkpointCount(indexId)).to.equal(2n);
    });

    it("two-index isolation: rebalancing FORGE-5 leaves FORGE-3 level, weights, divisor, and rebalanceCount untouched", async function () {
      const { feed, registry, calculator, keeper, indexId: forge5Id } = await deploySeededForge5();

      // Create & initialize FORGE-3: NVDA/MSFT/AAPL, 4000/3500/2500 bps, 86400s, 500 bps, baseLevel 500
      const forge3Symbols = [SYM("NVDA"), SYM("MSFT"), SYM("AAPL")];
      const forge3Weights = [4000, 3500, 2500];
      await registry.createIndex("FORGE-3", forge3Symbols, forge3Weights, 86400, 500, WAD("500"));
      const forge3Id = 2n;
      await calculator.initialize(forge3Id);

      // Price move triggers FORGE-5 drift breach (>= 300 bps)
      await feed.setPrices([SYM("NVDA"), SYM("MSFT")], [P8("210.24"), P8("363.89")]);

      // Snapshot FORGE-3 state immediately BEFORE FORGE-5 rebalance
      const f3LevelBefore = await calculator.computeLevel(forge3Id);
      const f3WeightsBefore = (await calculator.currentWeights(forge3Id)).map(Number);
      const f3StateBefore = await calculator.getIndexState(forge3Id);

      // Rebalance FORGE-5
      const checkData5 = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [forge5Id]);
      const [needed5, performData5] = await keeper.checkUpkeep(checkData5);
      expect(needed5).to.equal(true);
      await keeper.performUpkeep(performData5);

      // Verify FORGE-3 is completely untouched by FORGE-5's rebalance
      const f3LevelAfter = await calculator.computeLevel(forge3Id);
      const f3WeightsAfter = (await calculator.currentWeights(forge3Id)).map(Number);
      const f3StateAfter = await calculator.getIndexState(forge3Id);

      expect(f3LevelAfter).to.equal(f3LevelBefore);
      expect(f3WeightsAfter).to.deep.equal(f3WeightsBefore);
      expect(f3StateAfter.divisor).to.equal(f3StateBefore.divisor);
      expect(f3StateAfter.shares).to.deep.equal(f3StateBefore.shares);
      expect(await keeper.rebalanceCount(forge3Id)).to.equal(0n);
      expect(await keeper.rebalanceCount(forge5Id)).to.equal(1n);
    });
  });
});
