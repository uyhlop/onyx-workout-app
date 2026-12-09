// Renders the app icon (an original geometric dumbbell mark) to PNG with Playwright.
// Run: node scripts/generate-icons.mjs
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const svg = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#111110"/>
  <g transform="translate(256 256) scale(${1 - pad}) translate(-256 -256)" fill="#F2EEE7">
    <rect x="96" y="176" width="44" height="160" rx="14"/>
    <rect x="148" y="146" width="48" height="220" rx="16"/>
    <rect x="316" y="146" width="48" height="220" rx="16"/>
    <rect x="372" y="176" width="44" height="160" rx="14"/>
    <rect x="196" y="236" width="120" height="40" rx="10"/>
  </g>
</svg>`;

const out = new URL("../public/icons/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
const jobs = [
  ["icon-192.png", 192, 0.08],
  ["icon-512.png", 512, 0.08],
  ["maskable-512.png", 512, 0.28],
  ["apple-touch-icon.png", 180, 0.12],
  ["favicon-32.png", 32, 0.0],
];
for (const [name, size, pad] of jobs) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0">${svg(pad).replace("<svg ", `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: out + name, clip: { x: 0, y: 0, width: size, height: size } });
}
await browser.close();
console.log("icons written to", out);
