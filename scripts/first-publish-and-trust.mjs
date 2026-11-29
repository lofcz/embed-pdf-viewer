#!/usr/bin/env node
/**
 * Interactive bootstrap for packages that cannot use OIDC yet.
 *
 * npm trusted publishing only works AFTER a package exists on the registry.
 * This script:
 *   1. logs you in (browser / 2FA)
 *   2. finds @lofcz stack packages that are missing on npm, or exist with
 *      no published provenance (OIDC already worked if any version has SLSA)
 *   3. publishes a 0.0.0 stub under dist-tag `bootstrap` for each missing name
 *   4. runs `npm trust github …` in this terminal
 *
 * Later releases stay on `gh workflow run Release` (OIDC). v2 `latest` is
 * untouched.
 *
 * Usage (interactive TTY):
 *   pnpm trust:bootstrap
 *   node scripts/first-publish-and-trust.mjs
 *   node scripts/first-publish-and-trust.mjs --dry-run
 */
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import readline from "readline/promises";
import { stdin as input, stdout as output } from "process";

const ROOT = process.cwd();
const REPO = "lofcz/embed-pdf-viewer";
const WORKFLOW_FILE = "release.yml";
const BOOTSTRAP_VERSION = "0.0.0";
const BOOTSTRAP_TAG = "bootstrap";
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

function npmEnv() {
  const env = { ...process.env };
  delete env.NPM_TOKEN;
  delete env.NODE_AUTH_TOKEN;
  return env;
}

function npm(argv, inherit = false) {
  // Always pipe so we can classify E409. Echo when inherit so the user still
  // sees login URLs and npm notices.
  const result = spawnSync("npm", argv, {
    encoding: "utf8",
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: npmEnv(),
  });
  if (inherit) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  return result;
}

function sleep(ms) {
  const sec = Math.max(1, Math.ceil(ms / 1000));
  const result = spawnSync("sleep", [String(sec)], { stdio: "ignore" });
  if (result.error || result.status !== 0) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  }
}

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

function stackPackages() {
  const names = [];
  for (const dir of listPackageDirs(path.join(ROOT, "packages"))) {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    if (pkg.private || !isAllowed(pkg.name)) continue;
    names.push(pkg.name);
  }
  return [...new Set(names)].sort();
}

function whoami() {
  const result = npm(["whoami"]);
  const name = (result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop();
  return result.status === 0 && name ? name : "";
}

function registryUrl(name, bust = false) {
  // Keep `@` unencoded; only the scope slash is `%2f`. encodeURIComponent("@a/b")
  // works too, but a stale 404 on the CDN will keep serving 404 — bust the query.
  const slash = name.lastIndexOf("/");
  const path =
    slash === -1
      ? encodeURIComponent(name)
      : `${name.slice(0, slash)}%2f${name.slice(slash + 1)}`;
  const url = `https://registry.npmjs.org/${path}`;
  return bust ? `${url}?t=${Date.now()}` : url;
}

/**
 * Public packument — no OTP. `npm trust list` requires 2FA and returns
 * `{ error: { code: "EOTP" } }` as JSON, which is not "untrusted".
 */
async function fetchPackument(name, { bust = false } = {}) {
  const res = await fetch(registryUrl(name, bust), {
    headers: { accept: "application/json", "cache-control": "no-cache" },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`registry ${res.status} for ${name}`);
  }
  return res.json();
}

function npmViewExists(name) {
  const result = npm(["view", name, "version"]);
  return result.status === 0 && Boolean((result.stdout || "").trim());
}

function packumentHasProvenance(doc) {
  if (!doc?.versions || typeof doc.versions !== "object") return false;
  return Object.values(doc.versions).some((ver) => Boolean(ver?.dist?.attestations?.provenance));
}

function alreadyExistsTrustError(result) {
  const err = `${result.stderr || ""} ${result.stdout || ""}`;
  return /already exists|already configured|E409|409 Conflict|trusted publisher configuration that a token could also match already exists|duplicate/i.test(
    err,
  );
}

function publishBootstrap(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lofcz-oidc-"));
  fs.writeFileSync(
    path.join(dir, "package.json"),
    `${JSON.stringify(
      {
        name,
        version: BOOTSTRAP_VERSION,
        private: false,
        description: "Bootstrap placeholder so GitHub Actions can use npm trusted publishing.",
        license: "Apache-2.0",
        repository: {
          type: "git",
          url: `https://github.com/${REPO}.git`,
        },
      },
      null,
      2,
    )}\n`,
  );
  console.log(
    `\n→ npm publish ${name}@${BOOTSTRAP_VERSION} --access public --tag ${BOOTSTRAP_TAG} (no provenance)`,
  );
  if (dryRun) {
    console.log(`  dry-run: would publish from ${dir}`);
    return { status: 0 };
  }
  return npm(
    ["publish", dir, "--access", "public", "--tag", BOOTSTRAP_TAG, "--provenance=false"],
    true,
  );
}

function trustPackage(name, useYes) {
  const argv = [
    "trust",
    "github",
    name,
    "--file",
    WORKFLOW_FILE,
    "--repo",
    REPO,
    "--allow-publish",
  ];
  if (useYes || dryRun) argv.push("--yes");
  if (dryRun) argv.push("--dry-run");
  console.log(`\n→ npm ${argv.join(" ")}`);
  if (dryRun && !useYes) return { status: 0 };
  return npm(argv, true);
}

async function prompt(rl, question) {
  const answer = (await rl.question(question)).trim().toLowerCase();
  return answer === "y" || answer === "yes";
}

async function ensureLogin(rl) {
  let user = whoami();
  if (user) {
    console.log(`Logged in as ${user}`);
    return user;
  }
  console.log("npm whoami failed (missing or 401 token). Starting npm login…");
  console.log("Complete the browser URL npm prints, then return here.\n");
  if (dryRun) {
    console.log("dry-run: skipping npm login");
    return "dry-run";
  }
  const login = npm(["login", "--auth-type=web"], true);
  if (login.status !== 0) {
    console.error("npm login failed.");
    process.exit(1);
  }
  user = whoami();
  if (!user) {
    console.error("Still not logged in after npm login.");
    process.exit(1);
  }
  console.log(`Logged in as ${user}`);
  return user;
}

async function waitUntilListed(name, timeoutMs = 90 * 1000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if ((await fetchPackument(name, { bust: true })) || npmViewExists(name)) return true;
    const left = Math.ceil((timeoutMs - (Date.now() - started)) / 1000);
    console.log(`  waiting for ${name} on the registry… (${left}s left)`);
    sleep(5000);
  }
  return Boolean((await fetchPackument(name, { bust: true })) || npmViewExists(name));
}

if (process.env.NPM_TOKEN || process.env.NODE_AUTH_TOKEN) {
  console.error("NPM_TOKEN / NODE_AUTH_TOKEN is set. Unset them and use interactive npm login.");
  process.exit(1);
}

if (!process.stdin.isTTY && !dryRun) {
  console.error("Run this from an interactive terminal (npm login / 2FA).");
  process.exit(1);
}

const rl = readline.createInterface({ input, output });

console.log("=== first-publish + npm trust ===");
console.log("OIDC cannot create a package. New names get a 0.0.0 bootstrap,");
console.log("then this terminal registers GitHub trusted publishing.");
console.log(`  repo:     ${REPO}`);
console.log(`  workflow: .github/workflows/${WORKFLOW_FILE}`);
console.log(`  dry-run:  ${dryRun}`);
console.log("");

try {
  await ensureLogin(rl);

  const names = stackPackages();
  const missing = [];
  const untrusted = [];
  const ready = [];

  console.log(`\nScanning ${names.length} publishable packages (public packument, not npm trust list)…\n`);
  for (const name of names) {
    const doc = await fetchPackument(name);
    if (!doc) {
      missing.push(name);
      console.log(`  new (not on npm):          ${name}`);
      continue;
    }
    if (packumentHasProvenance(doc)) {
      ready.push(name);
      continue;
    }
    untrusted.push(name);
    console.log(`  on npm, no provenance yet: ${name}`);
  }

  if (!missing.length && !untrusted.length) {
    console.log("\nEvery stack package is on npm and trusted for release.yml.");
    console.log("Later releases:");
    console.log("  gh workflow run Release --repo lofcz/embed-pdf-viewer --ref main -f release_type=patch");
    process.exit(0);
  }

  console.log("");
  console.log(`${missing.length} package(s) need a first (non-OIDC) publish.`);
  console.log(`${untrusted.length} package(s) need npm trust.`);
  console.log(`${ready.length} package(s) already trusted — left alone.`);
  console.log("");
  console.log("After the first 2FA browser prompt, enable");
  console.log('"skip two-factor authentication for the next 5 minutes" on npmjs.com.');
  console.log("");

  if (!dryRun) {
    const ok = await prompt(rl, "Continue with bootstrap publish + trust? [y/N] ");
    if (!ok) {
      console.log("Aborted.");
      process.exit(1);
    }
  }

  const published = [];
  const publishFailed = [];
  for (const name of missing) {
    const result = publishBootstrap(name);
    if (result.status === 0) {
      published.push(name);
      if (!dryRun && !(await waitUntilListed(name))) {
        console.log(
          `  ${name} is not in the public packument yet (CDN 404 cache). Trust will still run.`,
        );
      }
    } else {
      publishFailed.push(name);
      console.error(`✖ publish failed: ${name}`);
      const retry = await prompt(rl, "Retry login and this package? [y/N] ");
      if (retry) {
        await ensureLogin(rl);
        const again = publishBootstrap(name);
        if (again.status === 0) {
          published.push(name);
          publishFailed.pop();
          if (!dryRun) await waitUntilListed(name);
        }
      }
    }
  }

  const trustTargets = [...new Set([...published.filter((n) => !publishFailed.includes(n)), ...untrusted])];
  const trusted = [];
  const trustFailed = [];
  let interactiveDone = ready.length > 0;

  if (trustTargets.length) {
    console.log(`\n=== npm trust (${trustTargets.length}) ===`);
    if (!dryRun) {
      await rl.question("Press Enter to start npm trust (2FA may open once)… ");
    }
  }

  for (const name of trustTargets) {
    if (!dryRun && !published.includes(name) && !(await fetchPackument(name, { bust: true })) && !npmViewExists(name)) {
      trustFailed.push(name);
      console.error(`✖ skip trust, not on npm: ${name}`);
      continue;
    }

    let result = trustPackage(name, interactiveDone);
    if (result.status === 0 || alreadyExistsTrustError(result)) {
      trusted.push(name);
      interactiveDone = true;
      console.log(
        alreadyExistsTrustError(result)
          ? `↩ already trusted: ${name}`
          : `✓ trusted: ${name}`,
      );
    } else {
      const err = `${result.stderr || ""} ${result.stdout || ""}`;
      if (/ENEEDAUTH|401|not logged in|authorize/i.test(err)) {
        console.log("Auth expired. Re-running npm login…");
        await ensureLogin(rl);
        result = trustPackage(name, false);
        if (result.status === 0 || alreadyExistsTrustError(result)) {
          trusted.push(name);
          interactiveDone = true;
          console.log(`✓ trusted: ${name}`);
          sleep(2000);
          continue;
        }
      }
      trustFailed.push(name);
      console.error(`✖ trust failed: ${name}`);
    }
    sleep(2000);
  }

  console.log("\n=== summary ===");
  console.log(
    JSON.stringify(
      {
        publishedBootstrap: published,
        publishFailed,
        trusted,
        trustFailed,
        alreadyTrusted: ready,
      },
      null,
      2,
    ),
  );

  if (publishFailed.length || trustFailed.length) {
    console.error("\nSome steps failed. Re-run `pnpm trust:bootstrap` — done work is skipped.");
    process.exit(1);
  }

  console.log("\nBootstrap is done. Finish the real next.13 publish with:");
  console.log("  gh workflow run Release --repo lofcz/embed-pdf-viewer --ref main -f release_type=patch");
} finally {
  rl.close();
}
