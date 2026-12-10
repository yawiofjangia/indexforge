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

  // 5. Wire keeper on calculator
  const setKeeperTx = await calculator.setKeeper(keeperAddr);
  const setKeeperReceipt = await setKeeperTx.wait();

  // 6. Seed initial mock prices (8 decimals)
  const symbolsB32 = SEED_CONSTITUENTS.map((c) => ethers.encodeBytes32String(c.symbol));
  const prices8 = SEED_CONSTITUENTS.map((c) => ethers.parseUnits(c.price, 8));
  const weightsBps = SEED_CONSTITUENTS.map((c) => c.weightBps);

  const seedTx = await feed.setPrices(symbolsB32, prices8);
  const seedReceipt = await seedTx.wait();

  // 7. Create FORGE-5 demo index
  const createTx = await registry.createIndex(
    "FORGE-5",
    symbolsB32,
    weightsBps,
    3600, // 1 hour rebalance interval
    300, // 3.00% drift threshold
    ethers.parseUnits("1000", 18) // baseLevel 1000.00 (18-dec)
  );
  const createReceipt = await createTx.wait();
  const indexId = Number(await registry.indexCount());

  // 8. Initialize FORGE-5
  const initTx = await calculator.initialize(indexId);
  const initReceipt = await initTx.wait();

  const initialLevel = await calculator.computeLevel(indexId);

  const deploymentRecord = {
    network: network.name,
    chainId: Number(net.chainId),
    deployer: deployer.address,
    timestamp: new Date().toISOString(),
    indexId,
    indexName: "FORGE-5",
    initialLevel: ethers.formatUnits(initialLevel, 18),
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
    },
    setupTransactions: {
      setKeeper: { txHash: setKeeperReceipt!.hash, blockNumber: setKeeperReceipt!.blockNumber },
      seedPrices: { txHash: seedReceipt!.hash, blockNumber: seedReceipt!.blockNumber },
      createIndex: { txHash: createReceipt!.hash, blockNumber: createReceipt!.blockNumber },
      initializeIndex: { txHash: initReceipt!.hash, blockNumber: initReceipt!.blockNumber },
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
  });

  console.log(`FORGE-5 indexId: ${indexId}`);
  console.log(`Initial Level:   ${ethers.formatUnits(initialLevel, 18)}`);
  console.log(`Saved manifest:  ${outFile}`);

  if (isSepolia) {
    console.log("\nBasescan Links:");
    console.log(`  MockPriceFeed:   ${EXPLORER}/address/${feedAddr}`);
    console.log(`  IndexRegistry:   ${EXPLORER}/address/${registryAddr}`);
    console.log(`  IndexCalculator: ${EXPLORER}/address/${calcAddr}`);
    console.log(`  RebalanceKeeper: ${EXPLORER}/address/${keeperAddr}`);
    console.log(`  createIndex tx:  ${EXPLORER}/tx/${createReceipt!.hash}`);
    console.log(`  initialize tx:   ${EXPLORER}/tx/${initReceipt!.hash}`);
  }
  console.log("");
}

function updateDashboardConfig(record: {
  indexId: number;
  contracts: {
    MockPriceFeed: { address: string; blockNumber: number };
    IndexRegistry: { address: string; blockNumber: number };
    IndexCalculator: { address: string; blockNumber: number };
    RebalanceKeeper: { address: string; blockNumber: number };
  };
}) {
  const cfgPath = path.resolve(__dirname, "..", "docs", "config.js");
  if (!fs.existsSync(cfgPath)) return;
  let content = fs.readFileSync(cfgPath, "utf8");
  const replacements: Array<[RegExp, string]> = [
    [/priceFeed:\s*"[^"]*"/, `priceFeed: "${record.contracts.MockPriceFeed.address}"`],
    [/registry:\s*"[^"]*"/, `registry: "${record.contracts.IndexRegistry.address}"`],
    [/calculator:\s*"[^"]*"/, `calculator: "${record.contracts.IndexCalculator.address}"`],
    [/keeper:\s*"[^"]*"/, `keeper: "${record.contracts.RebalanceKeeper.address}"`],
    [/deployBlock:\s*\d+/, `deployBlock: ${record.contracts.RebalanceKeeper.blockNumber}`],
    [/indexId:\s*\d+/, `indexId: ${record.indexId}`],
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
