// IndexForge Dashboard Configuration & Snapshot Fallback
// Addresses are populated automatically by `npm run deploy:sepolia`.
// While addresses are zero or RPC is unreachable, the dashboard renders embedded
// snapshots for all configured indexes with a visible snapshot badge.

window.INDEXFORGE_CONFIG = {
  networkName: "Base Sepolia",
  chainId: 84532,
  explorerUrl: "https://sepolia.basescan.org",
  rpcUrls: [
    "https://base-sepolia-rpc.publicnode.com",
    "https://sepolia.base.org"
  ],
  repoUrl: "https://github.com/yawiofjangia/indexforge",
  rulesUrl: "https://www.base.org/stocksmaxxing/rules",
  indexId: 1,
  indexes: [{"id":1,"name":"FORGE-5"},{"id":2,"name":"FORGE-3"}],
  deployBlock: 69824124,
  contracts: {
    priceFeed: "0x8DC746Ac4A835A54281Df24804350d559baA97b0",
    registry: "0x587007e86F3D8568919A0294233846FA55DC01eb",
    calculator: "0xc13019455F15ce36ca22927527cc339Ca33caA95",
    keeper: "0x23953f3ccbf08102192Edd5F3eD8e7A8CDf78509",
    consumer: "0x8E16212ceE775289BE9f1b6ED799D316a1F922B3"
  },
  // Embedded snapshots matching post-demo Base Sepolia state (mock prices, testnet only)
  snapshots: {
    1: {
      capturedAt: "2026-12-10T07:12:00Z",
      indexId: 1,
      name: "FORGE-5",
      baseLevel: "1000.00",
      level: "1082.502919",
      divisor: "0.923785",
      lastComputedAt: 1796886720,
      rebalanceInterval: 3600,
      driftThresholdBps: 300,
      rebalanceCount: 1,
      nextRebalanceAt: 1796890320,
      maxDriftBps: 1,
      upkeepNeeded: false,
      constituents: [
        { symbol: "AAPL", targetBps: 3000, currentBps: 3000, priceUsd: 232.50, updatedAt: 1796886620 },
        { symbol: "MSFT", targetBps: 2500, currentBps: 2499, priceUsd: 363.89, updatedAt: 1796886710 },
        { symbol: "NVDA", targetBps: 2000, currentBps: 2000, priceUsd: 210.24, updatedAt: 1796886710 },
        { symbol: "AMZN", targetBps: 1500, currentBps: 1499, priceUsd: 197.20, updatedAt: 1796886620 },
        { symbol: "GOOGL", targetBps: 1000, currentBps: 999, priceUsd: 166.80, updatedAt: 1796886620 }
      ],
      rebalances: [
        {
          timestamp: 1796886715,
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
        { timestamp: 1796886620, level: 999.999999 },
        { timestamp: 1796886715, level: 1082.502919 },
        { timestamp: 1796886720, level: 1082.502919 }
      ]
    },
    2: {
      capturedAt: "2026-12-10T07:12:00Z",
      indexId: 2,
      name: "FORGE-3",
      baseLevel: "500.00",
      level: "593.752043",
      divisor: "1.000000",
      lastComputedAt: 1796886620,
      rebalanceInterval: 86400,
      driftThresholdBps: 500,
      rebalanceCount: 0,
      nextRebalanceAt: 1796973020,
      maxDriftBps: 1389,
      upkeepNeeded: true,
      constituents: [
        { symbol: "NVDA", targetBps: 4000, currentBps: 5389, priceUsd: 210.24, updatedAt: 1796886710 },
        { symbol: "MSFT", targetBps: 3500, currentBps: 2505, priceUsd: 363.89, updatedAt: 1796886710 },
        { symbol: "AAPL", targetBps: 2500, currentBps: 2105, priceUsd: 232.50, updatedAt: 1796886620 }
      ],
      rebalances: [],
      levelHistory: [
        { timestamp: 1796886620, level: 499.999999 }
      ]
    }
  }
};
window.INDEXFORGE_CONFIG.snapshot = window.INDEXFORGE_CONFIG.snapshots[1];
