#!/usr/bin/env node
// Restores a pg_dump custom-format backup into a target PostgreSQL database.
//
// Usage:
//   node scripts/db-restore.mjs <dump-file> --target <postgres-url> [--force]
//
// Safety:
//   - A target is REQUIRED (never guesses the source database).
//   - Refuses to overwrite the same database the dump's source URL points at
//     unless --force is given. Restoring replaces existing objects (--clean).
//   - Passwords are never printed.
//
// On machines without local pg_restore, uses `docker exec -i <container>
// pg_restore` for localhost targets (PG_DOCKER_CONTAINER, default fixsolution-pg).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

function loadEnvFile(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[line.slice(0, eq).trim()] = value;
  }
  return out;
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function redact(url) {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.username ? "***@" : ""}${u.host}${u.pathname}`;
  } catch {
    return "(unparseable connection string)";
  }
}

function identity(url) {
  try {
    const u = new URL(url);
    return `${u.hostname}:${u.port || "5432"}${u.pathname}`.toLowerCase();
  } catch {
    return "";
  }
}

/** libpq rejects Prisma-only query parameters such as `schema`; keep real libpq options. */
function libpqUrl(raw) {
  try {
    const u = new URL(raw);
    for (const key of ["schema", "pgbouncer", "connection_limit", "pool_timeout", "statement_cache_size", "socket_timeout"]) {
      u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return raw;
  }
}

function isLocalHost(url) {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

function containerName() {
  const configured = process.env.PG_DOCKER_CONTAINER || "fixsolution-pg";
  const res = spawnSync("docker", ["ps", "--format", "{{.Names}}"], { encoding: "utf8" });
  if (res.status !== 0) return null;
  const names = res.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return names.includes(configured) ? configured : null;
}

const fileArg = process.argv.slice(2).find((a) => !a.startsWith("--") && a !== arg("--target"));
if (!fileArg) {
  console.error("Usage: node scripts/db-restore.mjs <dump-file> --target <postgres-url> [--force]");
  process.exit(1);
}
const dumpFile = path.resolve(process.cwd(), fileArg);
if (!existsSync(dumpFile) || statSync(dumpFile).size < 100) {
  console.error(`Dump file not found or empty: ${dumpFile}`);
  process.exit(1);
}

const env = { ...loadEnvFile(path.resolve(process.cwd(), ".env")), ...process.env };
const target = arg("--target") || env.RESTORE_DATABASE_URL;
if (!target) {
  console.error("A restore target is required: pass --target <postgres-url> or set RESTORE_DATABASE_URL.");
  process.exit(1);
}
const force = process.argv.includes("--force");
const source = env.DIRECT_URL || env.DATABASE_URL;
if (!force && source && identity(source) === identity(target)) {
  console.error(
    `Refusing to overwrite the live database (${redact(target)}) from the environment.\n` +
      "Restore into a scratch database first, or pass --force if you really mean to replace it.",
  );
  process.exit(1);
}

const pgArgs = ["--no-owner", "--no-privileges", "--clean", "--if-exists", "--single-transaction", "--dbname", libpqUrl(target)];

if (spawnSync("pg_restore", ["--version"], { stdio: "ignore" }).status === 0) {
  console.log(`Restoring ${path.relative(process.cwd(), dumpFile)} into ${redact(target)} with local pg_restore…`);
  const res = spawnSync("pg_restore", [...pgArgs, dumpFile], { stdio: ["ignore", "inherit", "inherit"] });
  if (res.status !== 0) {
    console.error(`pg_restore failed with exit code ${res.status}. With --single-transaction nothing was changed.`);
    process.exit(res.status ?? 1);
  }
} else {
  const container = containerName();
  if (!container || !isLocalHost(target)) {
    console.error(
      "pg_restore is not installed on this machine and the Docker fallback is unavailable.\n" +
        "Install PostgreSQL client tools (pg_restore) to restore into a remote or Neon database.",
    );
    process.exit(1);
  }
  console.log(`Restoring ${path.relative(process.cwd(), dumpFile)} into ${redact(target)} via container ${container}…`);
  const res = spawnSync("docker", ["exec", "-i", container, "pg_restore", ...pgArgs], {
    input: readFileSync(dumpFile),
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (res.status !== 0) {
    console.error(String(res.stderr || "docker exec pg_restore failed.").trim());
    process.exit(res.status ?? 1);
  }
}
console.log("Restore complete. Run `npx prisma migrate status` against the restored database to confirm migration history.");
