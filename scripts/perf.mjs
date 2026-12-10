// Repeatable performance baseline: initial JS size and time to a usable Today screen
// with 4x CPU throttling (median of 5 cold loads). Usage: npm run build && node scripts/perf.mjs
import { chromium } from "@playwright/test";
import { readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { spawn } from "node:child_process";

const html = readFileSync("out/index.html", "utf8");
// Scripts modern browsers actually download (noModule polyfills are skipped by them).
const files = [...new Set([...html.matchAll(/<script\b[^>]*src="(\/_next\/static\/[^"]+\.js)"[^>]*>/g)].filter((m) => !/noModule/i.test(m[0])).map((m) => m[1]))];
let raw = 0, gz = 0;
for (const f of files) {
  const b = readFileSync(`out${f}`);
  raw += b.length;
  gz += gzipSync(b, { level: 9 }).length;
}
const server = spawn("node", ["scripts/serve.mjs"], { env: { ...process.env, PORT: "4199" }, stdio: "ignore" });
await new Promise((r) => setTimeout(r, 600));
const b = await chromium.launch();
const times = [];
for (let i = 0; i < 5; i++) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const t0 = Date.now();
  await p.goto("http://localhost:4199/");
  await p.getByRole("navigation", { name: "Primary" }).waitFor();
  await p.getByRole("heading", { level: 1 }).first().waitFor();
  times.push(Date.now() - t0);
  await ctx.close();
}
await b.close();
server.kill();
times.sort((a, z) => a - z);
console.log(JSON.stringify({ initialJsFiles: files.length, initialJsKB: +(raw / 1024).toFixed(1), initialJsGzipKB: +(gz / 1024).toFixed(1), usableMsMedian4xCPU: times[2], runs: times }));
