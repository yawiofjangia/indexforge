import { execSync } from "child_process";

interface StepResult {
  name: string;
  cmd: string;
  passed: boolean;
  summary: string;
}

function runStep(name: string, cmd: string): StepResult {
  try {
    const out = execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const lines = out
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const tail = lines.slice(-3).join(" | ");
    return { name, cmd, passed: true, summary: tail || "OK" };
  } catch (err: any) {
    const stderr = (err.stderr || err.stdout || err.message || "").toString().trim();
    const firstLine = stderr.split("\n").slice(-3).join(" | ");
    return { name, cmd, passed: false, summary: firstLine };
  }
}

function main() {
  const steps: Array<[string, string]> = [
    ["Compile", "npm run compile"],
    ["Unit & E2E Tests", "npm test"],
    ["Local Rebalance Demo", "npm run demo:local"],
  ];

  const results = steps.map(([name, cmd]) => runStep(name, cmd));
  const allPassed = results.every((r) => r.passed);

  console.log("\n================ IndexForge Local Verification ================");
  for (const r of results) {
    console.log(`[${r.passed ? "PASS" : "FAIL"}] ${r.name} (${r.cmd})`);
    console.log(`       ${r.summary}`);
  }
  console.log("---------------------------------------------------------------");
  console.log(`OVERALL: ${allPassed ? "PASS" : "FAIL"}`);
  console.log("===============================================================\n");

  if (!allPassed) {
    process.exitCode = 1;
  }
}

main();
