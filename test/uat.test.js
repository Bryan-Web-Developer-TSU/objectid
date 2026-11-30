import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createApp } from "../server/create-app.js";

async function boot(options) {
  const app = createApp({ secureCookie: true, ...options });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  return {
    app,
    server,
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function send(ctx, path, { method = "GET", body, cookie, headers } = {}) {
  const response = await fetch(ctx.base + path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(headers ?? {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = response.headers.get("set-cookie");
  const data = await response.json();
  return { status: response.status, data, setCookie };
}

function sessionOf(setCookie) {
  return setCookie.split(";")[0];
}

test("HU-01 registro rechaza el correo duplicado y no guarda la contraseña en claro", async () => {
  const ctx = await boot();
  const first = await send(ctx, "/api/register", {
    method: "POST",
    body: { email: "ana@example.com", password: "secreto12", fullName: "Ana" },
  });
  assert.equal(first.status, 201);
  assert.equal(JSON.stringify(first.data).includes("secreto12"), false);
  assert.notEqual(ctx.app.store.users[0].passwordHash, "secreto12");
  const second = await send(ctx, "/api/register", {
    method: "POST",
    body: { email: "ana@example.com", password: "otro12345", fullName: "Ana 2" },
  });
  assert.equal(second.status, 409);
  await ctx.close();
});

test("HU-02 la cookie es HttpOnly y el error de acceso no revela si el correo existe", async () => {
  const ctx = await boot();
  await send(ctx, "/api/register", {
    method: "POST",
    body: { email: "ana@example.com", password: "secreto12", fullName: "Ana" },
  });
  const good = await send(ctx, "/api/login", {
    method: "POST",
    body: { email: "ana@example.com", password: "secreto12" },
  });
  assert.equal(good.status, 200);
  assert.match(good.setCookie, /HttpOnly/i);
  assert.match(good.setCookie, /Secure/i);
  assert.match(good.setCookie, /SameSite=Lax/i);
  const bad = await send(ctx, "/api/login", {
    method: "POST",
    body: { email: "nadie@example.com", password: "xxxxxxxx" },
  });
  const wrong = await send(ctx, "/api/login", {
    method: "POST",
    body: { email: "ana@example.com", password: "mala-clave" },
  });
  assert.equal(bad.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(bad.data.error, wrong.data.error);
  await ctx.close();
});

test("HU-03 el enlace de recuperación sirve una vez e invalida la sesión anterior", async () => {
  const ctx = await boot();
  await send(ctx, "/api/register", {
    method: "POST",
    body: { email: "ana@example.com", password: "secreto12", fullName: "Ana" },
  });
  const login = await send(ctx, "/api/login", {
    method: "POST",
    body: { email: "ana@example.com", password: "secreto12" },
  });
  const cookie = sessionOf(login.setCookie);
  const reset = await send(ctx, "/api/password-reset/request", {
    method: "POST",
    body: { email: "ana@example.com" },
  });
  const confirm = await send(ctx, "/api/password-reset/confirm", {
    method: "POST",
    body: { token: reset.data.devToken, password: "nueva1234" },
  });
  assert.equal(confirm.status, 200);
  const again = await send(ctx, "/api/password-reset/confirm", {
    method: "POST",
    body: { token: reset.data.devToken, password: "otra12345" },
  });
  assert.equal(again.status, 400);
  const oldSession = await send(ctx, "/api/profile", { cookie });
  assert.equal(oldSession.status, 401);
  const relog = await send(ctx, "/api/login", {
    method: "POST",
    body: { email: "ana@example.com", password: "nueva1234" },
  });
  assert.equal(relog.status, 200);
  await ctx.close();
});

test("HU-04 el perfil propio se edita y el ajeno no es accesible", async () => {
  const ctx = await boot();
  await send(ctx, "/api/register", {
    method: "POST",
    body: { email: "ana@example.com", password: "secreto12", fullName: "Ana" },
  });
  const login = await send(ctx, "/api/login", {
    method: "POST",
    body: { email: "ana@example.com", password: "secreto12" },
  });
  const cookie = sessionOf(login.setCookie);
  const edited = await send(ctx, "/api/profile", {
    method: "PATCH",
    cookie,
    body: { fullName: "Ana Ruiz", phone: "9990000000" },
  });
  assert.equal(edited.data.fullName, "Ana Ruiz");
  const foreign = await send(ctx, "/api/profile", {
    method: "PATCH",
    cookie,
    body: { userId: "otro-usuario", fullName: "Intruso" },
  });
  assert.equal(foreign.status, 403);
  await ctx.close();
});

async function loginAs(ctx, email) {
  const response = await send(ctx, "/api/login", {
    method: "POST",
    body: { email, password: "secreto12" },
  });
  return sessionOf(response.setCookie);
}

test("HU-05 a HU-10 inventario, ObjectID, tablero, búsqueda, ficha, edición y baja", async () => {
  const ctx = await boot();
  await send(ctx, "/api/register", {
    method: "POST",
    body: { email: "ana@example.com", password: "secreto12", fullName: "Ana" },
  });
  await send(ctx, "/api/register", {
    method: "POST",
    body: { email: "luis@example.com", password: "secreto12", fullName: "Luis" },
  });
  const ana = await loginAs(ctx, "ana@example.com");
  const luis = await loginAs(ctx, "luis@example.com");
  const empty = await send(ctx, "/api/objects", { cookie: ana });
  assert.deepEqual(empty.data.objects, []);
  const named = await send(ctx, "/api/objects", {
    method: "POST",
    cookie: ana,
    body: { name: "Licuadora" },
  });
  const full = await send(ctx, "/api/objects", {
    method: "POST",
    cookie: ana,
    body: { name: "Taladro", brand: "Truper", model: "T-1", purchasePrice: 1500 },
  });
  assert.equal(named.status, 201);
  assert.match(named.data.publicCode, /^OID-[2-9A-HJKMNP-TV-Z]{8}$/);
  assert.match(full.data.publicCode, /^OID-[2-9A-HJKMNP-TV-Z]{8}$/);
  assert.notEqual(named.data.publicCode, full.data.publicCode);
  const negative = await send(ctx, "/api/objects", {
    method: "POST",
    cookie: ana,
    body: { name: "Malo", purchasePrice: -1 },
  });
  assert.equal(negative.status, 400);
  await send(ctx, "/api/objects", { method: "POST", cookie: luis, body: { name: "Secreto de Luis" } });
  const found = await send(ctx, "/api/objects?q=tal", { cookie: ana });
  assert.equal(found.data.objects.length, 1);
  assert.equal(found.data.objects[0].name, "Taladro");
  const leaked = await send(ctx, "/api/objects?q=secreto", { cookie: ana });
  assert.equal(leaked.data.objects.length, 0);
  const ficha = await send(ctx, `/api/objects/${full.data.id}`, { cookie: ana });
  assert.equal(ficha.data.name, "Taladro");
  const renamed = await send(ctx, `/api/objects/${full.data.id}`, {
    method: "PATCH",
    cookie: ana,
    body: { name: "Taladro azul" },
  });
  assert.equal(renamed.data.name, "Taladro azul");
  const removed = await send(ctx, `/api/objects/${named.data.id}`, { method: "DELETE", cookie: ana });
  assert.equal(removed.status, 200);
  const board = await send(ctx, "/api/objects", { cookie: ana });
  assert.equal(board.data.objects.some((o) => o.id === named.data.id), false);
  const gone = await send(ctx, `/api/public/${named.data.publicCode}`);
  assert.equal(gone.status, 404);
  await ctx.close();
});

test("HU-11 a HU-13 rechazan tipos y tamaños fuera de política y exigen sesión", async () => {
  const ctx = await boot();
  await send(ctx, "/api/register", {
    method: "POST",
    body: { email: "ana@example.com", password: "secreto12", fullName: "Ana" },
  });
  const ana = await loginAs(ctx, "ana@example.com");
  const created = await send(ctx, "/api/objects", { method: "POST", cookie: ana, body: { name: "Radio" } });
  const pdf = await send(ctx, `/api/objects/${created.data.id}/attachments`, {
    method: "POST",
    cookie: ana,
    body: { kind: "receipt", mimeType: "application/pdf", sizeBytes: 1200, originalFilename: "ticket.pdf" },
  });
  assert.equal(pdf.status, 201);
  const exe = await send(ctx, `/api/objects/${created.data.id}/attachments`, {
    method: "POST",
    cookie: ana,
    body: { kind: "receipt", mimeType: "application/octet-stream", sizeBytes: 1200, originalFilename: "ticket.exe" },
  });
  assert.equal(exe.status, 400);
  const manual = await send(ctx, `/api/objects/${created.data.id}/attachments`, {
    method: "POST",
    cookie: ana,
    body: { kind: "manual", mimeType: "application/pdf", sizeBytes: 2000, originalFilename: "manual.pdf" },
  });
  const open = await send(ctx, `/api/attachments/${manual.data.id}`, { cookie: ana });
  assert.equal(open.status, 200);
  const hidden = await send(ctx, `/api/attachments/${manual.data.id}`);
  assert.equal(hidden.status, 401);
  for (let i = 0; i < 3; i += 1) {
    const photo = await send(ctx, `/api/objects/${created.data.id}/attachments`, {
      method: "POST",
      cookie: ana,
      body: { kind: "photo", mimeType: "image/jpeg", sizeBytes: 1000, originalFilename: `${i}.jpg` },
    });
    assert.equal(photo.status, 201);
  }
  const huge = await send(ctx, `/api/objects/${created.data.id}/attachments`, {
    method: "POST",
    cookie: ana,
    body: { kind: "photo", mimeType: "image/jpeg", sizeBytes: 9 * 1024 * 1024, originalFilename: "grande.jpg" },
  });
  assert.equal(huge.status, 400);
  await ctx.close();
});

test("HU-14 a HU-16 garantía, estado y un solo aviso", async () => {
  const today = "2026-11-30";
  const ctx = await boot({ clock: () => new Date(`${today}T15:00:00Z`) });
  await send(ctx, "/api/register", {
    method: "POST",
    body: { email: "ana@example.com", password: "secreto12", fullName: "Ana" },
  });
  const ana = await loginAs(ctx, "ana@example.com");
  const created = await send(ctx, "/api/objects", { method: "POST", cookie: ana, body: { name: "Licuadora" } });
  const bad = await send(ctx, `/api/objects/${created.data.id}/warranty`, {
    method: "POST",
    cookie: ana,
    body: { provider: "Tienda", startDate: "2026-11-30", endDate: "2026-11-01" },
  });
  assert.equal(bad.status, 400);
  const cases = [
    ["2026-11-01", "vencida"],
    ["2026-12-15", "por_vencer"],
    ["2027-06-01", "vigente"],
  ];
  for (const [endDate, status] of cases) {
    const saved = await send(ctx, `/api/objects/${created.data.id}/warranty`, {
      method: "POST",
      cookie: ana,
      body: { provider: "Tienda", startDate: "2026-01-01", endDate },
    });
    assert.equal(saved.data.status, status);
  }
  await send(ctx, `/api/objects/${created.data.id}/warranty`, {
    method: "POST",
    cookie: ana,
    body: { provider: "Tienda", startDate: "2026-01-01", endDate: "2026-12-01", coverageNotes: "Motor" },
  });
  const first = await send(ctx, "/api/jobs/warranties", { method: "POST", headers: { "x-cron-secret": "test-cron-secret" } });
  const second = await send(ctx, "/api/jobs/warranties", { method: "POST", headers: { "x-cron-secret": "test-cron-secret" } });
  assert.equal(first.data.sent, 1);
  assert.equal(second.data.sent, 0);
  assert.equal(ctx.app.store.outbox.filter((m) => m.kind === "warranty").length, 1);
  assert.equal(ctx.app.store.notifications[0].status, "sent");
  await ctx.close();
});

test("HU-17 a HU-19 el QR abre la ficha corta y la revocación la cierra", async () => {
  const ctx = await boot();
  await send(ctx, "/api/register", {
    method: "POST",
    body: { email: "ana@example.com", password: "secreto12", fullName: "Ana" },
  });
  const ana = await loginAs(ctx, "ana@example.com");
  const created = await send(ctx, "/api/objects", {
    method: "POST",
    cookie: ana,
    body: { name: "Cámara", brand: "Sony", model: "A7", purchasePrice: 20000 },
  });
  await send(ctx, `/api/objects/${created.data.id}/attachments`, {
    method: "POST",
    cookie: ana,
    body: { kind: "receipt", mimeType: "application/pdf", sizeBytes: 1000, originalFilename: "factura.pdf" },
  });
  const qr = await send(ctx, `/api/objects/${created.data.id}/qr`, { cookie: ana });
  assert.equal(qr.data.url, `https://objectid.app/q/${created.data.publicCode}`);
  assert.match(qr.data.svg, /<svg/);
  const pub = await send(ctx, `/api/public/${created.data.publicCode}`);
  assert.equal(pub.data.name, "Cámara");
  assert.equal(pub.data.brand, "Sony");
  assert.equal("purchasePrice" in pub.data, false);
  assert.equal("email" in pub.data, false);
  assert.equal(JSON.stringify(pub.data).includes("factura"), false);
  await send(ctx, `/api/objects/${created.data.id}/qr/revoke`, { method: "POST", cookie: ana });
  const after = await send(ctx, `/api/public/${created.data.publicCode}`);
  assert.equal(after.status, 404);
  await ctx.close();
});
