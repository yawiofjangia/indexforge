import fs from "fs";
import path from "path";
import { ethers, network } from "hardhat";

const EXPLORER = "https://sepolia.basescan.org";

const SEED_CONSTITUENTS = [
  { symbol: "AAPL", price: "232.50", weightBps: 3000 },
  { symbol: "MSFT", price: "428.10", weightBps: 2500 },
  { symbol: "NVDA", price: "131.40", weightBps: 2000 },
  { symbol: "AMZN", price: "197.20", weightBps: 1500 },
  { symbol: "GOOGL", price: "166.80", weightBps: 1000 },
];

const FORGE3_CONSTITUENTS = [
  { symbol: "NVDA", weightBps: 4000 },
  { symbol: "MSFT", weightBps: 3500 },
  { symbol: "AAPL", weightBps: 2500 },
];

async function sendBuffered(
  estimateFn: () => Promise<bigint>,
  sendFn: (overrides: { gasLimit: bigint }) => Promise<{ hash: string; wait: () => Promise<any> }>
): Promise<{ hash: string; blockNumber: number }> {
  const est = await estimateFn();
  const gasLimit = (est * 130n + 99n) / 100n;
  const tx = await sendFn({ gasLimit });
  const receipt = await tx.wait();
  if (!receipt) {
    throw new Error(`Transaction ${tx.hash} returned null receipt`);
  }
  return receipt;
}

async function main() {
  const [deployer] = await ethers.getSigners();
  if (!deployer) {
    throw new Error(
      "No deployer signer configured. Set DEPLOYER_PRIVATE_KEY or DEPLOYER_KEY_FILE."
    );
  }

  const net = await ethers.provider.getNetwork();
  const isSepolia = network.name === "baseSepolia" || net.chainId === 84532n;

  console.log(`\n=== IndexForge Deployment (${network.name}, chainId=${net.chainId}) ===`);
  console.log(`Deployer: ${deployer.address}`);
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`Balance:  ${ethers.formatEther(balance)} ETH\n`);

  // 1. Deploy MockPriceFeed
  const FeedFactory = await ethers.getContractFactory("MockPriceFeed");
  const feed = await FeedFactory.deploy();
  const feedReceipt = await feed.deploymentTransaction()!.wait();
  const feedAddr = await feed.getAddress();

  // 2. Deploy IndexRegistry
  const RegistryFactory = await ethers.getContractFactory("IndexRegistry");
  const registry = await RegistryFactory.deploy();
  const registryReceipt = await registry.deploymentTransaction()!.wait();
  const registryAddr = await registry.getAddress();

  // 3. Deploy IndexCalculator
  const CalcFactory = await ethers.getContractFactory("IndexCalculator");
  const calculator = await CalcFactory.deploy(registryAddr, feedAddr);
  const calcReceipt = await calculator.deploymentTransaction()!.wait();
  const calcAddr = await calculator.getAddress();

  // 4. Deploy RebalanceKeeper
  const KeeperFactory = await ethers.getContractFactory("RebalanceKeeper");
  const keeper = await KeeperFactory.deploy(registryAddr, calcAddr);
  const keeperReceipt = await keeper.deploymentTransaction()!.wait();
  const keeperAddr = await keeper.getAddress();

  // 5. Wire keeper once on calculator (immutable after first call)
  const setKeeperReceipt = await sendBuffered(
    () => calculator.setKeeper.estimateGas(keeperAddr),
    (ov) => calculator.setKeeper(keeperAddr, ov)
  );

  // 6. Seed initial mock prices (8 decimals)
  const forge5Symbols = SEED_CONSTITUENTS.map((c) => c.symbol);
  const forge5SymbolsB32 = forge5Symbols.map((s) => ethers.encodeBytes32String(s));
  const prices8 = SEED_CONSTITUENTS.map((c) => ethers.parseUnits(c.price, 8));
  const forge5WeightsBps = SEED_CONSTITUENTS.map((c) => c.weightBps);

  const seedReceipt = await sendBuffered(
    () => feed.setPrices.estimateGas(forge5SymbolsB32, prices8),
    (ov) => feed.setPrices(forge5SymbolsB32, prices8, ov)
  );

  // 7. Create & initialize FORGE-5
  const forge5BaseLevel = ethers.parseUnits("1000", 18); // baseLevel 1000.00 (18-dec)
  const createForge5Receipt = await sendBuffered(
    () =>
      registry.createIndex.estimateGas(
        "FORGE-5",
        forge5SymbolsB32,
        forge5WeightsBps,
        3600, // 1 hour rebalance interval
        300, // 3.00% drift threshold
        forge5BaseLevel
      ),
    (ov) =>
      registry.createIndex(
        "FORGE-5",
        forge5SymbolsB32,
        forge5WeightsBps,
        3600,
        300,
        forge5BaseLevel,
        ov
      )
  );
  const forge5Id = Number(await registry.indexCount());

  const initForge5Receipt = await sendBuffered(
    () => calculator.initialize.estimateGas(forge5Id),
    (ov) => calculator.initialize(forge5Id, ov)
  );
  const forge5InitialLevel = await calculator.computeLevel(forge5Id);

  // 8. Create & initialize FORGE-3 (proves multi-index registry generality)
  const forge3Symbols = FORGE3_CONSTITUENTS.map((c) => c.symbol);
  const forge3SymbolsB32 = forge3Symbols.map((s) => ethers.encodeBytes32String(s));
  const forge3WeightsBps = FORGE3_CONSTITUENTS.map((c) => c.weightBps);
  const forge3BaseLevel = ethers.parseUnits("500", 18); // baseLevel 500.00 (18-dec)

  const createForge3Receipt = await sendBuffered(
    () =>
      registry.createIndex.estimateGas(
        "FORGE-3",
        forge3SymbolsB32,
        forge3WeightsBps,
        86400, // 24 hour rebalance interval
        500, // 5.00% drift threshold
        forge3BaseLevel
      ),
    (ov) =>
      registry.createIndex(
        "FORGE-3",
        forge3SymbolsB32,
        forge3WeightsBps,
        86400,
        500,
        forge3BaseLevel,
        ov
      )
  );
  const forge3Id = Number(await registry.indexCount());

  const initForge3Receipt = await sendBuffered(
    () => calculator.initialize.estimateGas(forge3Id),
    (ov) => calculator.initialize(forge3Id, ov)
  );
  const forge3InitialLevel = await calculator.computeLevel(forge3Id);

  // 9. Deploy IndexLevelConsumer example and record initial FORGE-5 checkpoint
  const ConsumerFactory = await ethers.getContractFactory("IndexLevelConsumer");
  const consumer = await ConsumerFactory.deploy(calcAddr);
  const consumerReceipt = await consumer.deploymentTransaction()!.wait();
  const consumerAddr = await consumer.getAddress();

  const checkpointReceipt = await sendBuffered(
    () => consumer.checkpoint.estimateGas(forge5Id),
    (ov) => consumer.checkpoint(forge5Id, ov)
  );

  const indexes = [
    {
      id: forge5Id,
      name: "FORGE-5",
      config: {
        symbols: forge5Symbols,
        weightsBps: forge5WeightsBps,
        rebalanceInterval: 3600,
        driftThresholdBps: 300,
        baseLevel: "1000.00",
      },
      initialLevel: ethers.formatUnits(forge5InitialLevel, 18),
    },
    {
      id: forge3Id,
      name: "FORGE-3",
      config: {
        symbols: forge3Symbols,
        weightsBps: forge3WeightsBps,
        rebalanceInterval: 86400,
        driftThresholdBps: 500,
        baseLevel: "500.00",
      },
      initialLevel: ethers.formatUnits(forge3InitialLevel, 18),
    },
  ];

  const deploymentRecord = {
    network: network.name,
    chainId: Number(net.chainId),
    deployer: deployer.address,
    timestamp: new Date().toISOString(),
    indexId: forge5Id,
    indexName: "FORGE-5",
    initialLevel: ethers.formatUnits(forge5InitialLevel, 18),
    indexes,
    contracts: {
      MockPriceFeed: {
        address: feedAddr,
        txHash: feedReceipt!.hash,
        blockNumber: feedReceipt!.blockNumber,
      },
      IndexRegistry: {
        address: registryAddr,
        txHash: registryReceipt!.hash,
        blockNumber: registryReceipt!.blockNumber,
      },
      IndexCalculator: {
        address: calcAddr,
        txHash: calcReceipt!.hash,
        blockNumber: calcReceipt!.blockNumber,
      },
      RebalanceKeeper: {
        address: keeperAddr,
        txHash: keeperReceipt!.hash,
        blockNumber: keeperReceipt!.blockNumber,
      },
      IndexLevelConsumer: {
        address: consumerAddr,
        txHash: consumerReceipt!.hash,
        blockNumber: consumerReceipt!.blockNumber,
      },
    },
    setupTransactions: {
      setKeeper: { txHash: setKeeperReceipt!.hash, blockNumber: setKeeperReceipt!.blockNumber },
      seedPrices: { txHash: seedReceipt!.hash, blockNumber: seedReceipt!.blockNumber },
      createForge5: {
        txHash: createForge5Receipt!.hash,
        blockNumber: createForge5Receipt!.blockNumber,
      },
      initializeForge5: {
        txHash: initForge5Receipt!.hash,
        blockNumber: initForge5Receipt!.blockNumber,
      },
      createForge3: {
        txHash: createForge3Receipt!.hash,
        blockNumber: createForge3Receipt!.blockNumber,
      },
      initializeForge3: {
        txHash: initForge3Receipt!.hash,
        blockNumber: initForge3Receipt!.blockNumber,
      },
      initialCheckpoint: {
        txHash: checkpointReceipt!.hash,
        blockNumber: checkpointReceipt!.blockNumber,
      },
    },
  };

  const deploymentsDir = path.resolve(__dirname, "..", "deployments");
  fs.mkdirSync(deploymentsDir, { recursive: true });
  const outFile = isSepolia
    ? path.join(deploymentsDir, "base-sepolia.json")
    : path.join(deploymentsDir, `${network.name}.local.json`);
  fs.writeFileSync(outFile, JSON.stringify(deploymentRecord, null, 2) + "\n");

  if (isSepolia) {
    updateDashboardConfig(deploymentRecord);
  }

  console.log("Deployed Contracts:");
  console.table({
    MockPriceFeed: { address: feedAddr, block: feedReceipt!.blockNumber },
    IndexRegistry: { address: registryAddr, block: registryReceipt!.blockNumber },
    IndexCalculator: { address: calcAddr, block: calcReceipt!.blockNumber },
    RebalanceKeeper: { address: keeperAddr, block: keeperReceipt!.blockNumber },
    IndexLevelConsumer: { address: consumerAddr, block: consumerReceipt!.blockNumber },
  });

  console.log(`FORGE-5 (indexId=${forge5Id}) Initial Level: ${ethers.formatUnits(forge5InitialLevel, 18)}`);
  console.log(`FORGE-3 (indexId=${forge3Id}) Initial Level: ${ethers.formatUnits(forge3InitialLevel, 18)}`);
  console.log(`Initial consumer checkpoint tx: ${checkpointReceipt!.hash}`);
  console.log(`Saved manifest: ${outFile}`);

  if (isSepolia) {
    console.log("\nBasescan Links:");
    console.log(`  MockPriceFeed:      ${EXPLORER}/address/${feedAddr}`);
    console.log(`  IndexRegistry:      ${EXPLORER}/address/${registryAddr}`);
    console.log(`  IndexCalculator:    ${EXPLORER}/address/${calcAddr}`);
    console.log(`  RebalanceKeeper:    ${EXPLORER}/address/${keeperAddr}`);
    console.log(`  IndexLevelConsumer: ${EXPLORER}/address/${consumerAddr}`);
    console.log(`  create FORGE-5 tx:  ${EXPLORER}/tx/${createForge5Receipt!.hash}`);
    console.log(`  create FORGE-3 tx:  ${EXPLORER}/tx/${createForge3Receipt!.hash}`);
    console.log(`  checkpoint tx:      ${EXPLORER}/tx/${checkpointReceipt!.hash}`);
  }
  console.log("");
}

function updateDashboardConfig(record: {
  indexId: number;
  indexes: Array<{ id: number; name: string }>;
  contracts: {
    MockPriceFeed: { address: string; blockNumber: number };
    IndexRegistry: { address: string; blockNumber: number };
    IndexCalculator: { address: string; blockNumber: number };
    RebalanceKeeper: { address: string; blockNumber: number };
    IndexLevelConsumer: { address: string; blockNumber: number };
  };
}) {
  const cfgPath = path.resolve(__dirname, "..", "docs", "config.js");
  if (!fs.existsSync(cfgPath)) return;
  let content = fs.readFileSync(cfgPath, "utf8");
  const indexesLiteral = JSON.stringify(
    record.indexes.map((x) => ({ id: x.id, name: x.name }))
  );
  const replacements: Array<[RegExp, string]> = [
    [/priceFeed:\s*"[^"]*"/, `priceFeed: "${record.contracts.MockPriceFeed.address}"`],
    [/registry:\s*"[^"]*"/, `registry: "${record.contracts.IndexRegistry.address}"`],
    [/calculator:\s*"[^"]*"/, `calculator: "${record.contracts.IndexCalculator.address}"`],
    [/keeper:\s*"[^"]*"/, `keeper: "${record.contracts.RebalanceKeeper.address}"`],
    [/consumer:\s*"[^"]*"/, `consumer: "${record.contracts.IndexLevelConsumer.address}"`],
    [/deployBlock:\s*\d+/, `deployBlock: ${record.contracts.IndexCalculator.blockNumber}`],
    [/indexId:\s*\d+/, `indexId: ${record.indexId}`],
    [/indexes:\s*\[[^\]]*\]/, `indexes: ${indexesLiteral}`],
  ];
  for (const [re, rep] of replacements) {
    content = content.replace(re, rep);
  }
  fs.writeFileSync(cfgPath, content);
  console.log(`Updated dashboard config: ${cfgPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
