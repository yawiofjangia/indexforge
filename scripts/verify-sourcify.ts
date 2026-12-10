import fs from "fs";
import path from "path";

const SOURCIFY_V2_BASE = "https://sourcify.dev/server/v2";
const SOURCIFY_REPO_BASE = "https://repo.sourcify.dev/contracts";
const EXPLORER = "https://sepolia.basescan.org";
const USER_AGENT =
  "IndexForge-SourcifyV2-Verifier/1.0 (+https://github.com/yawiofjangia/indexforge)";
const POLL_INTERVAL_MS = 2500;
const TIMEOUT_MS = 120_000;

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
  sourcePath: string;
  address: string;
}

interface BuildInfo {
  solcVersion: string;
  solcLongVersion?: string;
  input: Record<string, unknown>;
  output?: {
    contracts?: Record<string, Record<string, unknown>>;
  };
}

interface VerifyOutcome {
  name: string;
  address: string;
  ok: boolean;
  matchType: "full_match" | "partial_match" | "unverified";
  statusLabel: string;
  detail?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadMatchingBuildInfo(
  artifactsRoot: string,
  sourcePath: string,
  contractName: string
): BuildInfo {
  // 1. Prefer the exact build-info referenced by the contract's .dbg.json
  const dbgPath = path.join(artifactsRoot, sourcePath, `${contractName}.dbg.json`);
  if (fs.existsSync(dbgPath)) {
    const dbg = JSON.parse(fs.readFileSync(dbgPath, "utf8")) as { buildInfo?: string };
    if (dbg.buildInfo) {
      const biPath = path.resolve(path.dirname(dbgPath), dbg.buildInfo);
      if (fs.existsSync(biPath)) {
        const bi = JSON.parse(fs.readFileSync(biPath, "utf8")) as BuildInfo;
        if (bi.output?.contracts?.[sourcePath]?.[contractName]) {
          return bi;
        }
      }
    }
  }

  // 2. Fallback: scan artifacts/build-info/*.json newest-first
  const buildInfoDir = path.join(artifactsRoot, "build-info");
  if (!fs.existsSync(buildInfoDir)) {
    throw new Error(
      `Missing ${buildInfoDir}. Run "npm run compile" before running verify:sourcify.`
    );
  }
  const files = fs
    .readdirSync(buildInfoDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const full = path.join(buildInfoDir, f);
      return { full, mtimeMs: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const file of files) {
    const bi = JSON.parse(fs.readFileSync(file.full, "utf8")) as BuildInfo;
    if (bi.output?.contracts?.[sourcePath]?.[contractName]) {
      return bi;
    }
  }

  throw new Error(
    `Could not find matching build-info for ${sourcePath}:${contractName}. Run "npm run compile".`
  );
}

function normalizeMatchType(
  rawMatch?: string | null
): "full_match" | "partial_match" | "unverified" {
  if (!rawMatch) return "unverified";
  const m = rawMatch.toLowerCase();
  if (m === "exact_match" || m === "full_match") return "full_match";
  if (m === "match" || m === "partial_match") return "partial_match";
  return "unverified";
}

function isAlreadyVerifiedResponse(status: number, body: any): boolean {
  if (status === 409) return true;
  const code = String(body?.customCode || body?.error?.customCode || "").toLowerCase();
  const msg = String(body?.message || body?.error?.message || JSON.stringify(body || ""));
  return code === "already_verified" || /already verified/i.test(msg);
}

async function lookupExistingMatch(
  chainId: number,
  address: string
): Promise<"full_match" | "partial_match"> {
  try {
    const res = await fetch(`${SOURCIFY_V2_BASE}/contract/${chainId}/${address}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        match?: string | null;
        runtimeMatch?: string | null;
        creationMatch?: string | null;
      };
      const mt = normalizeMatchType(data.match || data.runtimeMatch || data.creationMatch);
      if (mt !== "unverified") return mt;
    }
  } catch {
    // Fall back to full_match URL if lookup fails
  }
  return "full_match";
}

async function verifyContractV2(
  chainId: number,
  target: ContractTarget,
  buildInfo: BuildInfo
): Promise<VerifyOutcome> {
  const compilerVersion = buildInfo.solcLongVersion || buildInfo.solcVersion;
  const contractIdentifier = `${target.sourcePath}:${target.name}`;
  const submitUrl = `${SOURCIFY_V2_BASE}/verify/${chainId}/${target.address}`;

  const submitRes = await fetch(submitUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    },
    body: JSON.stringify({
      stdJsonInput: buildInfo.input,
      compilerVersion,
      contractIdentifier,
    }),
  });

  const submitText = await submitRes.text();
  let submitBody: any = {};
  try {
    submitBody = submitText ? JSON.parse(submitText) : {};
  } catch {
    submitBody = { message: submitText };
  }

  if (isAlreadyVerifiedResponse(submitRes.status, submitBody)) {
    const matchType = await lookupExistingMatch(chainId, target.address);
    return {
      name: target.name,
      address: target.address,
      ok: true,
      matchType,
      statusLabel: `already verified (${matchType})`,
    };
  }

  if (!submitRes.ok) {
    return {
      name: target.name,
      address: target.address,
      ok: false,
      matchType: "unverified",
      statusLabel: `FAILED (HTTP ${submitRes.status})`,
      detail: submitBody?.message || submitBody?.error?.message || submitText.slice(0, 240),
    };
  }

  // Handle synchronous completion if returned immediately
  const immediateMatch = normalizeMatchType(
    submitBody?.contract?.match ||
      submitBody?.contract?.runtimeMatch ||
      submitBody?.match
  );
  if (submitBody?.isJobCompleted && immediateMatch !== "unverified") {
    return {
      name: target.name,
      address: target.address,
      ok: true,
      matchType: immediateMatch,
      statusLabel: immediateMatch === "full_match" ? "full match (exact_match)" : "partial match",
    };
  }

  const verificationId: string | undefined = submitBody?.verificationId;
  if (!verificationId) {
    return {
      name: target.name,
      address: target.address,
      ok: false,
      matchType: "unverified",
      statusLabel: "FAILED (missing verificationId)",
      detail: submitText.slice(0, 240),
    };
  }

  // Poll GET /v2/verify/{verificationId} until completed/failed or timeout (120s)
  const pollUrl = `${SOURCIFY_V2_BASE}/verify/${verificationId}`;
  const deadline = Date.now() + TIMEOUT_MS;

  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);

    const pollRes = await fetch(pollUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
    });
    const pollText = await pollRes.text();
    let pollBody: any = {};
    try {
      pollBody = pollText ? JSON.parse(pollText) : {};
    } catch {
      pollBody = { message: pollText };
    }

    if (isAlreadyVerifiedResponse(pollRes.status, pollBody)) {
      const matchType = await lookupExistingMatch(chainId, target.address);
      return {
        name: target.name,
        address: target.address,
        ok: true,
        matchType,
        statusLabel: `already verified (${matchType})`,
      };
    }

    if (!pollRes.ok) {
      return {
        name: target.name,
        address: target.address,
        ok: false,
        matchType: "unverified",
        statusLabel: `FAILED (poll HTTP ${pollRes.status})`,
        detail: pollBody?.message || pollBody?.error?.message || pollText.slice(0, 240),
      };
    }

    if (pollBody?.isJobCompleted) {
      if (pollBody?.error) {
        if (isAlreadyVerifiedResponse(pollRes.status, pollBody)) {
          const matchType = await lookupExistingMatch(chainId, target.address);
          return {
            name: target.name,
            address: target.address,
            ok: true,
            matchType,
            statusLabel: `already verified (${matchType})`,
          };
        }
        return {
          name: target.name,
          address: target.address,
          ok: false,
          matchType: "unverified",
          statusLabel: `FAILED (${pollBody.error.customCode || "error"})`,
          detail: pollBody.error.message || JSON.stringify(pollBody.error),
        };
      }

      const mt = normalizeMatchType(
        pollBody?.contract?.match ||
          pollBody?.contract?.runtimeMatch ||
          pollBody?.contract?.creationMatch
      );
      if (mt !== "unverified") {
        return {
          name: target.name,
          address: target.address,
          ok: true,
          matchType: mt,
          statusLabel: mt === "full_match" ? "full match (exact_match)" : "partial match",
        };
      }

      return {
        name: target.name,
        address: target.address,
        ok: false,
        matchType: "unverified",
        statusLabel: "FAILED (completed with no match)",
        detail: pollText.slice(0, 240),
      };
    }
  }

  return {
    name: target.name,
    address: target.address,
    ok: false,
    matchType: "unverified",
    statusLabel: `FAILED (timeout after ${TIMEOUT_MS / 1000}s)`,
    detail: `verificationId=${verificationId}`,
  };
}

async function main() {
  const repoRoot = path.resolve(__dirname, "..");
  const manifestPath = path.join(repoRoot, "deployments", "base-sepolia.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(
      `Missing ${manifestPath}. Deploy contracts first with: npm run deploy:sepolia`
    );
  }

  const artifactsRoot = path.join(repoRoot, "artifacts");
  const m = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as DeploymentManifest;
  const chainId = m.chainId || 84532;

  const targets: ContractTarget[] = [
    {
      name: "MockPriceFeed",
      sourcePath: "contracts/MockPriceFeed.sol",
      address: m.contracts.MockPriceFeed.address,
    },
    {
      name: "IndexRegistry",
      sourcePath: "contracts/IndexRegistry.sol",
      address: m.contracts.IndexRegistry.address,
    },
    {
      name: "IndexCalculator",
      sourcePath: "contracts/IndexCalculator.sol",
      address: m.contracts.IndexCalculator.address,
    },
    {
      name: "RebalanceKeeper",
      sourcePath: "contracts/RebalanceKeeper.sol",
      address: m.contracts.RebalanceKeeper.address,
    },
    {
      name: "IndexLevelConsumer",
      sourcePath: "contracts/examples/IndexLevelConsumer.sol",
      address: m.contracts.IndexLevelConsumer.address,
    },
  ];

  console.log(`\n=== IndexForge Sourcify API v2 Verification (chainId=${chainId}) ===`);
  console.log("(Keyless direct API v2 client; IPriceFeed & IIndexCalculator are interfaces.)\n");

  const outcomes: VerifyOutcome[] = [];

  for (const t of targets) {
    console.log(`--- Verifying ${t.name} (${t.sourcePath}:${t.name}) at ${t.address} ---`);
    try {
      const bi = loadMatchingBuildInfo(artifactsRoot, t.sourcePath, t.name);
      const outcome = await verifyContractV2(chainId, t, bi);
      outcomes.push(outcome);

      const repoDir = outcome.matchType === "partial_match" ? "partial_match" : "full_match";
      console.log(`  Status:        ${outcome.ok ? "[OK]" : "[FAIL]"} ${outcome.statusLabel}`);
      if (outcome.detail) {
        console.log(`  Detail:        ${outcome.detail}`);
      }
      console.log(
        `  Sourcify Repo: ${SOURCIFY_REPO_BASE}/${repoDir}/${chainId}/${t.address}/`
      );
      console.log(`  Basescan:      ${EXPLORER}/address/${t.address}\n`);
    } catch (err: any) {
      const msg = err?.message || String(err);
      outcomes.push({
        name: t.name,
        address: t.address,
        ok: false,
        matchType: "unverified",
        statusLabel: "FAILED (exception)",
        detail: msg,
      });
      console.log(`  Status:        [FAIL] ${msg}`);
      console.log(`  Basescan:      ${EXPLORER}/address/${t.address}\n`);
    }
  }

  const failures = outcomes.filter((o) => !o.ok).length;
  console.log("==============================================================");
  if (failures === 0) {
    console.log(
      `All ${outcomes.length} deployed contracts verified (or already verified) via Sourcify API v2.`
    );
  } else {
    console.log(
      `Completed with ${failures}/${outcomes.length} unverified contract(s). Re-run npm run verify:sourcify if Sourcify was rate-limited.`
    );
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
