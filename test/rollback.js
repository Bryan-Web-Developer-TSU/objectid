import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeFile } from "node:fs/promises";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = 3191;

function start(bad) {
  return spawn(process.execPath, ["server/index.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(port), BAD_RELEASE: bad ? "1" : "0", NODE_ENV: "test" },
    stdio: "ignore",
  });
}

async function health() {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`);
    return response.status;
  } catch {
    return 0;
  }
}

async function waitFor(expected, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if ((await health()) === expected) return Date.now() - start;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`No llegó el estado ${expected}`);
}

const good = start(false);
const upMs = await waitFor(200, 10000);
good.kill();
await new Promise((r) => good.on("exit", r));

const bad = start(true);
const downMs = await waitFor(500, 10000);
const declared = Date.now();
bad.kill();
await new Promise((r) => bad.on("exit", r));

const rolled = start(false);
const backMs = await waitFor(200, 10000);
const elapsed = Date.now() - declared;
rolled.kill();
await new Promise((r) => rolled.on("exit", r));

const note = [
  "Ensayo de rollback local del release v1.0.0",
  "Fecha: 30 de noviembre de 2026",
  `Salud de la revisión buena: 200 en ${upMs} ms`,
  `Revisión mala (BAD_RELEASE=1): salud 500 en ${downMs} ms`,
  `Vuelta a la revisión buena después de declararlo: ${elapsed} ms (tope del procedimiento: 30 minutos)`,
  "Resultado: la revisión anterior vuelve a responder 200.",
].join("\n");

await writeFile(path.resolve(root, "..", "anexos", "evidencias", "rollback-2026-11-30.txt"), note);
console.log(note);
