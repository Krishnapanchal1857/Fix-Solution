#!/usr/bin/env node
// Backs up the FixSolution PostgreSQL database with pg_dump (custom format).
//
// Usage:
//   node scripts/db-backup.mjs [--out backups/fixsolution-<timestamp>.dump] [--url <postgres-url>]
//
// Connection precedence: --url, BACKUP_DATABASE_URL, DIRECT_URL, DATABASE_URL
// (read from the process environment or the project .env file). DIRECT_URL is a
// plain, non-pooled connection — the right choice for pg_dump.
//
// On machines without local PostgreSQL tools, the script falls back to
// `docker exec` against the local development container (PG_DOCKER_CONTAINER,
// default "fixsolution-pg") when the URL host is localhost/127.0.0.1.
//
// Passwords are never printed. The dump contains every table, so treat the
// output file as sensitive and store it encrypted/access-controlled.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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

function commandExists(cmd, args) {
  const res = spawnSync(cmd, args, { stdio: "ignore" });
  return !res.error && res.status === 0;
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
  if (names.includes(configured)) return configured;
  return null;
}

const env = { ...loadEnvFile(path.resolve(process.cwd(), ".env")), ...process.env };
const url = arg("--url") || env.BACKUP_DATABASE_URL || env.DIRECT_URL || env.DATABASE_URL;
if (!url) {
  console.error("No database URL found. Set DIRECT_URL (preferred for dumps) or pass --url.");
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
const outFile = path.resolve(process.cwd(), arg("--out") || path.join("backups", `fixsolution-${stamp}.dump`));
mkdirSync(path.dirname(outFile), { recursive: true });

const pgArgs = ["--format=custom", "--no-owner", "--no-privileges", "--dbname", libpqUrl(url)];

if (commandExists("pg_dump", ["--version"])) {
  console.log(`Backing up ${redact(url)} with local pg_dump → ${path.relative(process.cwd(), outFile)}`);
  const res = spawnSync("pg_dump", [...pgArgs, "--file", outFile], { stdio: ["ignore", "inherit", "inherit"] });
  if (res.status !== 0) {
    console.error("pg_dump failed. Nothing usable was written.");
    process.exit(res.status ?? 1);
  }
} else {
  const container = containerName();
  if (!container || !isLocalHost(url)) {
    console.error(
      "pg_dump is not installed on this machine and the Docker fallback is unavailable.\n" +
        "Install PostgreSQL client tools (pg_dump/pg_restore) to back up a remote or Neon database, " +
        "or run against the local Docker container (localhost + PG_DOCKER_CONTAINER).",
    );
    process.exit(1);
  }
  console.log(
    `Backing up ${redact(url)} via container ${container} (pg_dump inside the container) → ${path.relative(process.cwd(), outFile)}`,
  );
  const res = spawnSync("docker", ["exec", container, "pg_dump", ...pgArgs], {
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (res.status !== 0) {
    console.error(String(res.stderr || "docker exec pg_dump failed.").trim());
    process.exit(res.status ?? 1);
  }
  writeFileSync(outFile, res.stdout);
}

const size = statSync(outFile).size;
if (size < 100) {
  console.error("The dump file is unexpectedly small — treating the backup as failed.");
  process.exit(1);
}
console.log(`Backup complete: ${outFile} (${size} bytes)`);
