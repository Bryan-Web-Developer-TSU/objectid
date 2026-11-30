import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const container = "objectid-cierre-pg";
const migration = path.join(root, "prisma", "migrations", "20261130120000_init", "migration.sql");

function docker(args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code !== 0) reject(new Error(stderr || stdout || `docker salió ${code}`));
      else resolve(stdout.trim());
    });
    if (input) child.stdin.end(input);
    else child.stdin.end();
  });
}

async function psql(sql) {
  return docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "objectid", "-v", "ON_ERROR_STOP=1", "-tA"], sql);
}

const started = Date.now();
await docker(["rm", "-f", container]).catch(() => {});
await docker([
  "run", "-d", "--name", container,
  "-e", "POSTGRES_PASSWORD=objectid",
  "-e", "POSTGRES_DB=objectid",
  "postgres:16-alpine",
]);

const waitStart = Date.now();
let readyStreak = 0;
for (;;) {
  try {
    await psql("SELECT 1;");
    readyStreak += 1;
    if (readyStreak >= 3) break;
  } catch (error) {
    readyStreak = 0;
    if (Date.now() - waitStart > 60000) throw error;
  }
  await new Promise((r) => setTimeout(r, 500));
}

const sql = await import("node:fs/promises").then((fs) => fs.readFile(migration, "utf8"));
await psql(sql);
await psql(`INSERT INTO users (email, password_hash, full_name) VALUES ('restaurar@example.com', 'hash', 'Restaurar');
INSERT INTO objects (owner_id, public_code, name)
SELECT id, 'OID-23456789', 'Objeto de restauración' FROM users WHERE email = 'restaurar@example.com';`);

const before = await psql("SELECT name FROM objects WHERE public_code = 'OID-23456789';");
const dump = await docker(["exec", container, "pg_dump", "-U", "postgres", "-d", "objectid", "--no-owner"]);
await psql("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
await psql(dump);
const after = await psql("SELECT name FROM objects WHERE public_code = 'OID-23456789';");
const elapsed = Date.now() - started;
await docker(["rm", "-f", container]);

if (before !== "Objeto de restauración" || after !== "Objeto de restauración") {
  throw new Error(`Restauración distinta. Antes='${before}' después='${after}'`);
}

const note = [
  "Ensayo de restauración del release v1.0.0",
  "Fecha: 30 de noviembre de 2026",
  "Motor: PostgreSQL 16 en contenedor local, esquema aplicado con la migración prisma/migrations/20261130120000_init.",
  "Pasos: insertar un objeto de prueba, pg_dump, borrar el esquema, restaurar el volcado, leer la fila.",
  `Fila antes del corte: ${before}`,
  `Fila después de restaurar: ${after}`,
  `Tiempo del ensayo completo: ${Math.round(elapsed / 1000)} s (tope de RTO de datos en el proveedor: 4 horas).`,
  "Resultado: pasa. El objeto de prueba volvió a leerse.",
].join("\n");

await writeFile(path.resolve(root, "..", "anexos", "evidencias", "restauracion-2026-11-30.txt"), note);
console.log(note);
