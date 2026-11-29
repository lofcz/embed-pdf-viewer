/**
 * Bulk-configure npm Trusted Publishing (OIDC) for GitHub Actions.
 *
 * Prerequisites:
 * - npm >= 11.15
 * - Account 2FA enabled + interactive `npm login` (not a bypass-2FA token)
 * - Each package already published at least once
 *
 * Usage:
 *   node scripts/setup-trusted-publishing.mjs
 *   node scripts/setup-trusted-publishing.mjs --dry-run
 */
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";

const ROOT = process.cwd();
const REPO = "lofcz/embed-pdf-viewer";
const WORKFLOW_FILE = "release.yml";
const dryRun = process.argv.includes("--dry-run");

const ALLOW_PREFIXES = [
  "@lofcz/embedpdf-core",
  "@lofcz/embedpdf-engine",
  "@lofcz/embedpdf-react",
  "@lofcz/embedpdf-web",
  "@lofcz/embedpdf-plugin-",
  "@lofcz/embedpdf-viewer",
  "@lofcz/embedpdf-default-",
];

const DENY = new Set([
  "@lofcz/embedpdf-tooling-build",
  "@lofcz/embedpdf-angular",
  "@lofcz/embedpdf-svelte",
  "@lofcz/embedpdf-vue",
  "@lofcz/embedpdf-viewer-angular",
  "@lofcz/embedpdf-viewer-svelte",
  "@lofcz/embedpdf-viewer-vue",
  "@lofcz/embedpdf-engine-runtime-darwin-arm64",
  "@lofcz/embedpdf-engine-runtime-darwin-x64",
  "@lofcz/embedpdf-engine-runtime-linux-arm64",
  "@lofcz/embedpdf-engine-runtime-linux-x64",
  "@lofcz/embedpdf-engine-runtime-linuxmusl-arm64",
  "@lofcz/embedpdf-engine-runtime-linuxmusl-x64",
  "@lofcz/embedpdf-engine-runtime-win32-arm64",
  "@lofcz/embedpdf-engine-runtime-win32-x64",
]);

const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "examples",
  "pdfium-src",
  "runtime-src",
  ".turbo",
  ".next",
]);

function listPackageDirs(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (!e.isDirectory()) continue;
    if (fs.existsSync(path.join(p, "package.json"))) acc.push(p);
    listPackageDirs(p, acc);
  }
  return acc;
}

function isAllowed(name) {
  if (DENY.has(name)) return false;
  return ALLOW_PREFIXES.some((p) => name === p || name.startsWith(p));
}

async function fetchPackument(name) {
  const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, {
    headers: { accept: "application/json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`registry ${res.status} for ${name}`);
  return res.json();
}

function packumentHasProvenance(doc) {
  if (!doc?.versions || typeof doc.versions !== "object") return false;
  return Object.values(doc.versions).some((ver) => Boolean(ver?.dist?.attestations?.provenance));
}

function sleep(ms) {
  const sec = Math.max(1, Math.ceil(ms / 1000));
  spawnSync("timeout", ["/t", String(sec), "/nobreak"], {
    shell: true,
    stdio: "ignore",
  });
}

function npmEnv() {
  const env = { ...process.env };
  delete env.NPM_TOKEN;
  delete env.NODE_AUTH_TOKEN;
  return env;
}

const names = [];
for (const dir of listPackageDirs(path.join(ROOT, "packages"))) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  if (pkg.private || !isAllowed(pkg.name)) continue;
  names.push(pkg.name);
}
names.sort();

console.log(`Configuring GitHub trusted publisher for ${names.length} packages`);
console.log(`  repo:     ${REPO}`);
console.log(`  workflow: .github/workflows/${WORKFLOW_FILE}`);
console.log(`  dry-run:  ${dryRun}`);
console.log("");

if (!process.stdin.isTTY && !dryRun) {
  console.error("Run from an interactive terminal so npm can complete 2FA.");
  process.exit(1);
}

if (process.env.NPM_TOKEN || process.env.NODE_AUTH_TOKEN) {
  console.error("NPM_TOKEN / NODE_AUTH_TOKEN is set in this shell.");
  console.error("Clear them, then use interactive npm login.");
  process.exit(1);
}

const ok = [];
const skipped = [];
const failed = [];
let interactiveDone = false;

for (const name of names) {
  const doc = await fetchPackument(name);
  if (!doc) {
    skipped.push(`${name} (not on npm yet)`);
    console.log(`↩ skip (not on registry): ${name}`);
    continue;
  }

  if (packumentHasProvenance(doc)) {
    skipped.push(`${name} (already has provenance)`);
    console.log(`↩ skip (provenance on npm): ${name}`);
    interactiveDone = true;
    continue;
  }

  const args = [
    "trust",
    "github",
    name,
    "--file",
    WORKFLOW_FILE,
    "--repo",
    REPO,
    "--allow-publish",
  ];
  if (interactiveDone || dryRun) args.push("--yes");
  if (dryRun) args.push("--dry-run");

  console.log(`\n→ npm ${args.join(" ")}`);
  const result = spawnSync("npm", args, {
    shell: true,
    stdio: "inherit",
    env: npmEnv(),
  });

  if (result.status === 0) {
    ok.push(name);
    interactiveDone = true;
  } else {
    failed.push(name);
    console.error(`✖ failed: ${name}`);
  }

  sleep(2000);
}

console.log("\n=== trusted publishing setup summary ===");
console.log(JSON.stringify({ ok, skipped, failed }, null, 2));

if (failed.length) process.exit(1);
