import fs from "fs";
import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-verify";

function resolveDeployerAccounts(): string[] {
  if (process.env.DEPLOYER_PRIVATE_KEY) {
    const pk = process.env.DEPLOYER_PRIVATE_KEY.trim();
    if (pk.length > 0) {
      return [pk.startsWith("0x") ? pk : `0x${pk}`];
    }
  }
  if (process.env.DEPLOYER_KEY_FILE) {
    const keyPath = process.env.DEPLOYER_KEY_FILE.trim();
    if (keyPath.length > 0 && fs.existsSync(keyPath)) {
      const raw = JSON.parse(fs.readFileSync(keyPath, "utf8")) as { privateKey?: string };
      if (raw.privateKey) {
        const pk = raw.privateKey.trim();
        return [pk.startsWith("0x") ? pk : `0x${pk}`];
      }
    }
  }
  return [];
}

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  networks: {
    hardhat: {},
    baseSepolia: {
      url: process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org",
      chainId: 84532,
      accounts: resolveDeployerAccounts(),
    },
  },
  sourcify: {
    enabled: true,
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
};

export default config;
