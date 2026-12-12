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
          "capturedAt": "2026-12-12T03:02:24Z",
          "indexId": 1,
          "name": "FORGE-5",
          "baseLevel": "1000.00",
          "level": "1322.999542",
          "divisor": "0.755858",
          "lastComputedAt": 1797037137,
          "rebalanceInterval": 3600,
          "driftThresholdBps": 300,
          "rebalanceCount": 3,
          "nextRebalanceAt": 1797040736,
          "maxDriftBps": 1,
          "upkeepNeeded": true,
          "constituents": [
              {
                  "symbol": "AAPL",
                  "targetBps": 3000,
                  "currentBps": 3000,
                  "priceUsd": 232.5,
                  "updatedAt": 1797037132
              },
              {
                  "symbol": "MSFT",
                  "targetBps": 2500,
                  "currentBps": 2499,
                  "priceUsd": 363.89,
                  "updatedAt": 1797037134
              },
              {
                  "symbol": "NVDA",
                  "targetBps": 2000,
                  "currentBps": 2000,
                  "priceUsd": 210.24,
                  "updatedAt": 1797037134
              },
              {
                  "symbol": "AMZN",
                  "targetBps": 1500,
                  "currentBps": 1499,
                  "priceUsd": 197.2,
                  "updatedAt": 1797037132
              },
              {
                  "symbol": "GOOGL",
                  "targetBps": 1000,
                  "currentBps": 999,
                  "priceUsd": 166.8,
                  "updatedAt": 1797037132
              }
          ],
          "rebalances": [
              {
                  "timestamp": 1796886710,
                  "trigger": "DRIFT",
                  "levelBefore": "1082.502920",
                  "levelAfter": "1082.502920",
                  "diffWei": "512",
                  "divisorBefore": "1.000000",
                  "divisorAfter": "0.923785",
                  "txHash": "0xeeb3c93300a54e812333ab986e7c123cf16f7fca330973602556cb152ef6c739"
              },
              {
                  "timestamp": 1796890418,
                  "trigger": "SCHEDULE",
                  "levelBefore": "1097.222456",
                  "levelAfter": "1097.222456",
                  "diffWei": "1193",
                  "divisorBefore": "0.923785",
                  "divisorAfter": "0.911392",
                  "txHash": "0x4da64c5871f9663ffcdbcef669ef683ab06ddedfbad683e6eb6d2f3dd62fe80c"
              },
              {
                  "timestamp": 1797037136,
                  "trigger": "SCHEDULE",
                  "levelBefore": "1322.999542",
                  "levelAfter": "1322.999542",
                  "diffWei": "2",
                  "divisorBefore": "0.911392",
                  "divisorAfter": "0.755858",
                  "txHash": "0xc2c43ec4d4e5caa6d01df49d2da6bfa6399dca570d0901e69ead80aef2f7e017"
              }
          ],
          "levelHistory": [
              {
                  "timestamp": 1796886698,
                  "level": 1000
              },
              {
                  "timestamp": 1796886710,
                  "level": 1082.502919878533
              },
              {
                  "timestamp": 1796890416,
                  "level": 1049.0683079291946
              },
              {
                  "timestamp": 1796890418,
                  "level": 1097.2224562878641
              },
              {
                  "timestamp": 1796890419,
                  "level": 1097.2224562878641
              },
              {
                  "timestamp": 1797037133,
                  "level": 1152.0835791022573
              },
              {
                  "timestamp": 1797037136,
                  "level": 1322.9995415288638
              },
              {
                  "timestamp": 1797037137,
                  "level": 1322.9995415288638
              }
          ]
      },
      2: {
          "capturedAt": "2026-12-12T03:02:24Z",
          "indexId": 2,
          "name": "FORGE-3",
          "baseLevel": "500.00",
          "level": "593.752044",
          "divisor": "1.000000",
          "lastComputedAt": 1796886699,
          "rebalanceInterval": 86400,
          "driftThresholdBps": 500,
          "rebalanceCount": 0,
          "nextRebalanceAt": 1796973099,
          "maxDriftBps": 1389,
          "upkeepNeeded": true,
          "constituents": [
              {
                  "symbol": "NVDA",
                  "targetBps": 4000,
                  "currentBps": 5389,
                  "priceUsd": 210.24,
                  "updatedAt": 1797037134
              },
              {
                  "symbol": "MSFT",
                  "targetBps": 3500,
                  "currentBps": 2505,
                  "priceUsd": 363.89,
                  "updatedAt": 1797037134
              },
              {
                  "symbol": "AAPL",
                  "targetBps": 2500,
                  "currentBps": 2105,
                  "priceUsd": 232.5,
                  "updatedAt": 1797037132
              }
          ],
          "rebalances": [],
          "levelHistory": [
              {
                  "timestamp": 1796886699,
                  "level": 500
              }
          ]
      }
  }
};
window.INDEXFORGE_CONFIG.snapshot = window.INDEXFORGE_CONFIG.snapshots[1];
