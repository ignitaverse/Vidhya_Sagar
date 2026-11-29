// Runs every jsdom UI test (tests/ui/*.test.js) one by one and prints a summary. Exit code 1 if any fails.
const { spawnSync } = require("child_process"); const fs = require("fs"), path = require("path");
const dir = path.join(__dirname, "ui"); const files = fs.readdirSync(dir).filter(f => f.endsWith(".test.js")).sort();
let bad = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, [path.join(dir, f)], { encoding: "utf8", timeout: 180000 });
  const out = (r.stdout || "") + (r.stderr || ""); const m = out.match(/(\d+) passed, (\d+) failed/);
  const line = m ? `${m[1]} passed, ${m[2]} failed` : "NO SUMMARY (crashed?)";
  const failed = r.status !== 0 || !m || +m[2] > 0; if (failed) { bad++; console.log(out.split("\n").filter(l => /^FAIL|Error|✗/.test(l)).slice(0, 12).join("\n")); }
  console.log(`${failed ? "✗" : "✓"} ${f.padEnd(30)} ${line}`);
}
console.log(bad ? `\n${bad} suite(s) FAILED` : "\nall UI suites passed"); process.exit(bad ? 1 : 0);
