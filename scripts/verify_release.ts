import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from "@zip.js/zip.js";
import { VERSION } from "../src/core/protocol";

const root = fileURLToPath(new URL("../", import.meta.url));
const resolve = (file: string) => path.join(root, file);
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const readJson = async (file: string) => JSON.parse(await readFile(resolve(file), "utf8"));

async function files(directory: string): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(resolve(directory), { withFileTypes: true })) {
    const name = directory + "/" + entry.name;
    if (entry.isDirectory()) result.push(...await files(name));
    else {
      assert(entry.isFile(), "Unexpected non-file: " + name);
      result.push(name);
    }
  }
  return result.sort();
}

async function verify() {
  const args = process.argv.slice(2);
  assert(args.length === 0 || args.length === 1 && args[0] === "--update", "Usage: npm run verify:release [-- --update]");
  const update = args[0] === "--update";
  const [pkg, lock] = await Promise.all([readJson("package.json"), readJson("package-lock.json")]);
  assert.equal(pkg.version, VERSION, "Package and source versions differ");
  assert.equal(lock.version, VERSION, "Lockfile version differs");
  assert.equal(lock.packages[""].version, VERSION, "Lockfile root version differs");

  const buildDirectory = ".output/chrome-mv3/";
  const expected = new Map<string, Buffer>();
  for (const name of await files(buildDirectory.slice(0, -1)))
    expected.set(name.slice(buildDirectory.length), await readFile(resolve(name)));
  const filename = "catcher-" + VERSION + "-chrome.zip";
  const [builtZip, releaseZip] = await Promise.all([
    readFile(resolve(".output/" + filename)), readFile(resolve("dist/" + filename)),
  ]);
  assert(builtZip.equals(releaseZip), "dist ZIP differs from .output; copy the freshly built package to dist first");

  const zip = new ZipReader(new Uint8ArrayReader(releaseZip), { useWebWorkers: false });
  const seen = new Set<string>();
  try {
    for await (const entry of zip.getEntriesGenerator()) {
      assert(!entry.directory, "Unexpected directory entry: " + entry.filename);
      assert(!entry.encrypted, "Encrypted release entry: " + entry.filename);
      assert(!seen.has(entry.filename), "Duplicate release entry: " + entry.filename);
      const content = expected.get(entry.filename);
      assert(content, "Unexpected release entry: " + entry.filename);
      assert.equal(entry.uncompressedSize, content.length, "Entry size differs: " + entry.filename);
      const actual = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true });
      assert(content.equals(actual), "Built content differs: " + entry.filename);
      seen.add(entry.filename);
    }
  } finally {
    await zip.close();
  }
  assert.deepEqual([...seen].sort(), [...expected.keys()].sort(), "Release is missing built files");
  const manifest = JSON.parse(expected.get("manifest.json")!.toString("utf8"));
  assert.equal(manifest.version, VERSION, "Manifest version differs");
  assert.equal(manifest.manifest_version, 3, "Release must use Manifest V3");
  assert.deepEqual(manifest.host_permissions ?? [], [], "Permanent host permissions are not allowed");
  assert.equal(manifest.content_scripts, undefined, "Content scripts must be registered for an active session");

  // Hash the raw bytes of code, tests and build inputs. Exclude reports and
  // generated artifacts so updating release evidence cannot change its hash.
  const sourceFiles = ["package.json", "package-lock.json", "tsconfig.json", "wxt.config.ts", ".oxlintrc.json"];
  for (const directory of ["src", "cli", "public", "scripts", "tests", ".github"])
    sourceFiles.push(...(await files(directory)).filter((name) => !name.split("/").includes("__pycache__") && !name.endsWith(".pyc")));
  const sources: Record<string, string> = {};
  for (const name of sourceFiles.sort()) sources[name] = sha256(await readFile(resolve(name)));
  const fingerprint = sha256(JSON.stringify(sources));
  const extension = {
    file: "dist/" + filename, bytes: releaseZip.length, files: seen.size, sha256: sha256(releaseZip),
  };
  const checks = {
    zipCrcAndManifest: "passed",
    zipMatchesBuiltFiles: "passed",
    packageAndLockVersionsMatch: "passed",
    noPermanentHostPermissionsOrContentScripts: "passed",
    releaseSourceFingerprintSha256: fingerprint,
    releaseSourceFingerprintScope: "Sorted POSIX paths to raw-file SHA-256, hashed as compact JSON; src, cli, public, scripts, tests, .github and package/lock/TypeScript/WXT/Oxlint config files; excludes reports, __pycache__, .pyc and generated build/test artifacts.",
  };
  // Keep historical and user-owned verification snapshots immutable. Release
  // evidence is stored in a versioned report for this build only.
  const reports = ["docs/verification-" + VERSION + ".json"];
  for (const file of reports) {
    const report = await readJson(file);
    assert.equal(report.version, VERSION, "Report version differs: " + file);
    if (update) {
      report.extension = extension;
      Object.assign(report.checks, checks);
      await writeFile(resolve(file), JSON.stringify(report, null, 2) + "\n");
    }
    assert.deepEqual(report.extension, extension, "Stale package evidence: " + file);
    for (const [key, value] of Object.entries(checks))
      assert.equal(report.checks[key], value, "Stale " + key + ": " + file);
  }
  console.log(JSON.stringify({ version: VERSION, extension, checks, sourceFiles: sourceFiles.length }, null, 2));
}

void verify().catch((error) => {
  console.error(error.message ?? error);
  process.exitCode = 1;
});
