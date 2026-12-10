import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";

interface DeploymentManifest {
  network: string;
  chainId: number;
  contracts: {
    MockPriceFeed: { address: string };
    IndexRegistry: { address: string };
    IndexCalculator: { address: string };
    RebalanceKeeper: { address: string };
    IndexLevelConsumer: { address: string };
  };
}

interface ContractTarget {
  name: string;
  address: string;
  constructorArgs: string[];
}

function main() {
  const manifestPath = path.resolve(__dirname, "..", "deployments", "base-sepolia.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(
      `Missing ${manifestPath}. Deploy contracts first with: npm run deploy:sepolia`
    );
  }

  const m = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as DeploymentManifest;
  const chainId = m.chainId || 84532;

  const targets: ContractTarget[] = [
    {
      name: "MockPriceFeed",
      address: m.contracts.MockPriceFeed.address,
      constructorArgs: [],
    },
    {
      name: "IndexRegistry",
      address: m.contracts.IndexRegistry.address,
      constructorArgs: [],
    },
    {
      name: "IndexCalculator",
      address: m.contracts.IndexCalculator.address,
      constructorArgs: [
        m.contracts.IndexRegistry.address,
        m.contracts.MockPriceFeed.address,
      ],
    },
    {
      name: "RebalanceKeeper",
      address: m.contracts.RebalanceKeeper.address,
      constructorArgs: [
        m.contracts.IndexRegistry.address,
        m.contracts.IndexCalculator.address,
      ],
    },
    {
      name: "IndexLevelConsumer",
      address: m.contracts.IndexLevelConsumer.address,
      constructorArgs: [m.contracts.IndexCalculator.address],
    },
  ];

  console.log(`\n=== IndexForge Sourcify Verification (chainId=${chainId}) ===`);
  console.log("(Note: IPriceFeed and IIndexCalculator are interfaces and require no verification.)\n");

  let failures = 0;

  for (const t of targets) {
    console.log(`--- Verifying ${t.name} at ${t.address} ---`);
    const args = [
      "hardhat",
      "verify",
      "--network",
      "baseSepolia",
      t.address,
      ...t.constructorArgs,
    ];
    const res = spawnSync("npx", args, { encoding: "utf8" });
    const combined = `${res.stdout || ""}\n${res.stderr || ""}`;

    const alreadyVerified = /already verified/i.test(combined);
    const sourcifyOk =
      res.status === 0 ||
      alreadyVerified ||
      /successfully verified contract .* on sourcify/i.test(combined);

    if (alreadyVerified) {
      console.log(`[OK] ${t.name}: already verified on Sourcify.`);
    } else if (sourcifyOk) {
      console.log(`[OK] ${t.name}: verified on Sourcify.`);
    } else {
      failures += 1;
      console.log(`[WARN] ${t.name}: verification returned exit code ${res.status}.`);
      const snippet = combined
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-5)
        .join("\n  ");
      if (snippet) console.log(`  ${snippet}`);
    }

    console.log(
      `  Sourcify Repo:   https://repo.sourcify.dev/contracts/full_match/${chainId}/${t.address}/`
    );
    console.log(`  Sourcify Lookup: https://sourcify.dev/#/lookup/${t.address}\n`);
  }

  console.log("==============================================================");
  if (failures === 0) {
    console.log(`All ${targets.length} deployed contracts verified (or already verified) on Sourcify.`);
  } else {
    console.log(
      `Completed with ${failures} warning(s). Re-run npm run verify:sourcify if Sourcify was rate-limited.`
    );
    process.exitCode = 1;
  }
}

main();
