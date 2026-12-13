#!/usr/bin/env node
/** Verify the exact installable artifact without a registry or a global install. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8"));
assert.equal(pkg.license, "Apache-2.0");
assert.equal(lock.packages[""].license, pkg.license);
assert.equal(lock.version, pkg.version);
assert.equal(lock.packages[""].version, pkg.version);
const scratch = await mkdtemp(join(tmpdir(), "argus-install-"));
const destination = process.argv[2] && resolve(process.argv[2]);
try {
  const env = {
    PATH: process.env.PATH, HOME: scratch, ARGUS_HOME: join(scratch, "home"),
    npm_config_offline: "true", npm_config_cache: join(scratch, "cache"),
    npm_config_audit: "false", npm_config_fund: "false", npm_config_ignore_scripts: "true",
  };
  const run = (bin, args, cwd = scratch) =>
    execFileSync(bin, args, { cwd, env, encoding: "utf8", timeout: 30000 }).trim();
  const npm = (...args) => run(process.execPath, [process.env.npm_execpath, ...args]);
  const [artifact] = JSON.parse(npm("pack", root, "--json"));
  const allowed = new Set(["README.md", "package.json", ...pkg.files.filter((item) => !item.includes("*"))]);
  for (const { path } of artifact.files) {
    if (/^src\/(?:[\w-]+\/)*[\w-]+\.mjs$/.test(path)) continue;
    assert.ok(allowed.delete(path), "unexpected file in package: " + path);
  }
  assert.equal(allowed.size, 0, "missing package files: " + [...allowed]);
  const file = join(scratch, artifact.filename);
  npm("install", "--prefix", scratch, "--no-package-lock", file);
  const installed = join(scratch, "node_modules", pkg.name);
  assert.deepEqual(await readFile(join(installed, "LICENSE")), await readFile(join(root, "LICENSE")));
  const bin = join(scratch, "node_modules", ".bin", "argus");
  assert.equal(run(bin, ["--version"]), pkg.version);
  assert.match(run(bin, ["--help"]), /--session/);
  assert.deepEqual(JSON.parse(run(bin, ["--sessions", "--json"])), []);
  const digest = createHash("sha256").update(await readFile(file)).digest("hex");
  if (destination) {
    await mkdir(destination, { recursive: true });
    const output = join(destination, artifact.filename);
    await copyFile(file, output, constants.COPYFILE_EXCL);
    await writeFile(output + ".sha256", digest + "  " + artifact.filename + "\n", { flag: "wx" });
    console.log(output);
  }
  console.log("Installed offline", artifact.filename, artifact.files.length, "files, SHA-256", digest);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
