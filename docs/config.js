// IndexForge Dashboard Configuration & Snapshot Fallback
// Addresses are populated automatically by `npm run deploy:sepolia`.
// While addresses are zero or RPC is unreachable, the dashboard renders embedded
// snapshots for all configured indexes with a visible snapshot badge.

window.INDEXFORGE_CONFIG = {
  networkName: "Base Sepolia",
  chainId: 84532,
  explorerUrl: "https://sepolia.basescan.org",
  rpcUrls: [
    "https://sepolia.base.org",
    "https://base-sepolia-rpc.publicnode.com"
  ],
  repoUrl: "https://github.com/yawiofjangia/indexforge",
  rulesUrl: "https://www.base.org/stocksmaxxing/rules",
  indexId: 1,
  indexes: [
    { id: 1, name: "FORGE-5" },
    { id: 2, name: "FORGE-3" }
  ],
  deployBlock: 0,
  contracts: {
    priceFeed: "0x0000000000000000000000000000000000000000",
    registry: "0x0000000000000000000000000000000000000000",
    calculator: "0x0000000000000000000000000000000000000000",
    keeper: "0x0000000000000000000000000000000000000000",
    consumer: "0x0000000000000000000000000000000000000000"
  },
  // Embedded snapshots from local Hardhat verification run (mock prices, testnet only)
  snapshots: {
    1: {
      capturedAt: "2026-12-10T06:55:00Z",
      indexId: 1,
      name: "FORGE-5",
      baseLevel: "1000.00",
      level: "1082.502919",
      divisor: "0.923785",
      lastComputedAt: 1796885700,
      rebalanceInterval: 3600,
      driftThresholdBps: 300,
      rebalanceCount: 1,
      nextRebalanceAt: 1796889300,
      maxDriftBps: 1,
      upkeepNeeded: false,
      constituents: [
        { symbol: "AAPL", targetBps: 3000, currentBps: 3000, priceUsd: 232.50, updatedAt: 1796885600 },
        { symbol: "MSFT", targetBps: 2500, currentBps: 2499, priceUsd: 363.89, updatedAt: 1796885690 },
        { symbol: "NVDA", targetBps: 2000, currentBps: 2000, priceUsd: 210.24, updatedAt: 1796885690 },
        { symbol: "AMZN", targetBps: 1500, currentBps: 1499, priceUsd: 197.20, updatedAt: 1796885600 },
        { symbol: "GOOGL", targetBps: 1000, currentBps: 999, priceUsd: 166.80, updatedAt: 1796885600 }
      ],
      rebalances: [
        {
          timestamp: 1796885700,
          trigger: "DRIFT",
          levelBefore: "1082.502919",
          levelAfter: "1082.502919",
          diffWei: "512",
          divisorBefore: "1.000000",
          divisorAfter: "0.923785",
          txHash: null
        }
      ],
      levelHistory: [
        { timestamp: 1796885600, level: 999.999999 },
        { timestamp: 1796885700, level: 1082.502919 },
        { timestamp: 1796885710, level: 1082.502919 }
      ]
    },
    2: {
      capturedAt: "2026-12-10T06:55:00Z",
      indexId: 2,
      name: "FORGE-3",
      baseLevel: "500.00",
      level: "593.752043",
      divisor: "1.000000",
      lastComputedAt: 1796885600,
      rebalanceInterval: 86400,
      driftThresholdBps: 500,
      rebalanceCount: 0,
      nextRebalanceAt: 1796972000,
      maxDriftBps: 1389,
      upkeepNeeded: true,
      constituents: [
        { symbol: "NVDA", targetBps: 4000, currentBps: 5389, priceUsd: 210.24, updatedAt: 1796885690 },
        { symbol: "MSFT", targetBps: 3500, currentBps: 2505, priceUsd: 363.89, updatedAt: 1796885690 },
        { symbol: "AAPL", targetBps: 2500, currentBps: 2105, priceUsd: 232.50, updatedAt: 1796885600 }
      ],
      rebalances: [],
      levelHistory: [
        { timestamp: 1796885600, level: 499.999999 }
      ]
    }
  }
};
window.INDEXFORGE_CONFIG.snapshot = window.INDEXFORGE_CONFIG.snapshots[1];
