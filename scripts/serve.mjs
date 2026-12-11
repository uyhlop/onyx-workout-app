// Minimal static server for the `out/` export (local preview and Playwright tests).
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const ROOT = new URL("../out/", import.meta.url).pathname;
// Apply vercel.json's headers too, so tests run under the same CSP as production.
const VERCEL = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
const HEADER_RULES = (VERCEL.headers ?? []).map((r) => ({ re: new RegExp(`^${r.source.split("(.*)").map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`), headers: r.headers }));
const PORT = Number(process.env.PORT || 3000);
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".txt": "text/plain", ".woff2": "font/woff2",
};

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = normalize(join(ROOT, path));
  if (!file.startsWith(ROOT)) return res.writeHead(403).end();
  // Same lookup order as Vercel: exact file, then "<path>.html", then "<path>/index.html".
  const isFile = async (f) => (await stat(f).catch(() => null))?.isFile() ?? false;
  if (!(await isFile(file))) {
    if (await isFile(file.replace(/\/$/, "") + ".html")) file = file.replace(/\/$/, "") + ".html";
    else file = join(file, "index.html");
  }
  try {
    const body = await readFile(file);
    const headers = { "Content-Type": TYPES[extname(file)] || "application/octet-stream" };
    for (const r of HEADER_RULES) if (r.re.test(path)) for (const h of r.headers) headers[h.key] = h.value;
    if (path === "/sw.js") headers["Cache-Control"] = "no-cache";
    else if (path.startsWith("/_next/static/")) headers["Cache-Control"] = "public, max-age=31536000, immutable";
    res.writeHead(200, headers).end(body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/html" }).end(await readFile(join(ROOT, "404.html")).catch(() => "Not found"));
  }
}).listen(PORT, () => console.log(`Serving out/ on http://localhost:${PORT}`));
