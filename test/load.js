import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeFile } from "node:fs/promises";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = 3194;
const rounds = Number(process.env.LOAD_ROUNDS ?? 25);
const users = 20;

const child = spawn(process.execPath, ["server/index.js"], {
  cwd: root,
  env: { ...process.env, PORT: String(port), NODE_ENV: "test", BAD_RELEASE: "0" },
  stdio: "ignore",
});

async function ready() {
  const start = Date.now();
  while (Date.now() - start < 10000) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.status === 200) return;
    } catch { /* todavía arranca */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("El servicio no arrancó para la carga.");
}

await ready();
const latencies = [];
let errors = 0;
let requests = 0;
async function worker(index) {
  const email = `carga${index}@example.com`;
  const password = "secreto12";
  const registered = await fetch(`http://127.0.0.1:${port}/api/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, fullName: `Carga ${index}` }),
  });
  if (!registered.ok) errors += 1;
  const login = await fetch(`http://127.0.0.1:${port}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  if (!login.ok) errors += 1;
  for (let round = 0; round < rounds; round += 1) {
    const started = performance.now();
    const response = await fetch(`http://127.0.0.1:${port}/api/objects`, { headers: { Cookie: cookie } });
    latencies.push(performance.now() - started);
    requests += 1;
    if (!response.ok) errors += 1;
    if (round === 0) {
      const upload = await fetch(`http://127.0.0.1:${port}/api/objects`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ name: `Objeto de ${email}` }),
      });
      requests += 1;
      if (!upload.ok) errors += 1;
    }
  }
}

await Promise.all(Array.from({ length: users }, (_, i) => worker(i + 1)));
child.kill();
await new Promise((r) => child.on("exit", r));

latencies.sort((a, b) => a - b);
const p95 = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] ?? 0;
const errorRate = requests === 0 ? 1 : errors / requests;
const pass = errorRate < 0.01 && p95 < 800;
const note = [
  "Ensayo de carga del release v1.0.0",
  "Fecha: 30 de noviembre de 2026",
  `Usuarios virtuales: ${users}`,
  `Lecturas por usuario: ${rounds}, más un alta de objeto`,
  `Peticiones: ${requests}`,
  `Errores: ${errors}`,
  `Tasa de error: ${(errorRate * 100).toFixed(3)}% (tope del checklist: 1%)`,
  `p95 de lectura: ${p95.toFixed(1)} ms (tope del checklist: 800 ms)`,
  `Resultado: ${pass ? "pasa" : "no pasa"}`,
  "Entorno: proceso local del tag, sin el plan de 512 MB de Render. Sirve para el criterio funcional. El tamaño de instancia se confirma al contratar.",
].join("\n");

await writeFile(path.resolve(root, "..", "anexos", "evidencias", "carga-2026-11-30.txt"), note);
console.log(note);
if (!pass) process.exitCode = 1;
