import express from "express";
import QRCode from "qrcode";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertAttachment,
  daysUntil,
  hashPassword,
  hashToken,
  newObjectCode,
  newToken,
  publicFicha,
  verifyPassword,
  warrantyStatus,
} from "./domain.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GENERIC_LOGIN = "Correo o contraseña incorrectos.";

function todayISO(clock) {
  return (clock ? clock() : new Date()).toISOString().slice(0, 10);
}

function cookieHeader(token, secure) {
  const parts = [`sid=${token}`, "HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=1209600"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function createStore() {
  return {
    users: [],
    sessions: [],
    resets: [],
    objects: [],
    attachments: [],
    warranties: [],
    notifications: [],
    outbox: [],
    seq: 1,
  };
}

function id(store) {
  const value = `00000000-0000-4000-8000-${String(store.seq).padStart(12, "0")}`;
  store.seq += 1;
  return value;
}

export function createApp(options = {}) {
  const store = options.store ?? createStore();
  const baseUrl = options.baseUrl ?? "https://objectid.app";
  const cronSecret = options.cronSecret ?? "test-cron-secret";
  const secureCookie = options.secureCookie ?? process.env.NODE_ENV === "production";
  const clock = options.clock;
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));
  app.use(express.static(path.join(__dirname, "..", "app")));

  function fail(res, error) {
    const status = error.status ?? 500;
    res.status(status).json({ error: error.message });
  }

  function userFrom(req) {
    const raw = req.headers.cookie ?? "";
    const sid = raw.split(";").map((p) => p.trim()).find((p) => p.startsWith("sid="))?.slice(4);
    if (!sid) return null;
    const session = store.sessions.find((s) => s.token === sid);
    if (!session) return null;
    const user = store.users.find((u) => u.id === session.userId);
    if (!user || user.sessionVersion !== session.sessionVersion) return null;
    return user;
  }

  function requireUser(req, res) {
    const user = userFrom(req);
    if (!user) {
      res.status(401).json({ error: "Sesión requerida." });
      return null;
    }
    return user;
  }

  app.get("/api/health", (_req, res) => {
    if (process.env.BAD_RELEASE === "1") {
      res.status(500).json({ ok: false });
      return;
    }
    res.json({ ok: true, release: "v1.0.0" });
  });

  app.post("/api/register", async (req, res) => {
    try {
      const email = String(req.body.email ?? "").trim().toLowerCase();
      const fullName = String(req.body.fullName ?? "").trim();
      if (!email.includes("@") || !fullName) {
        throw Object.assign(new Error("Correo y nombre son obligatorios."), { status: 400 });
      }
      if (store.users.some((u) => u.email === email)) {
        throw Object.assign(new Error("Ese correo ya está registrado."), { status: 409 });
      }
      const passwordHash = await hashPassword(req.body.password);
      const user = {
        id: id(store),
        email,
        passwordHash,
        fullName,
        phone: null,
        sessionVersion: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      store.users.push(user);
      res.status(201).json({ id: user.id, email: user.email, fullName: user.fullName });
    } catch (error) {
      fail(res, error);
    }
  });

  app.post("/api/login", async (req, res) => {
    const email = String(req.body.email ?? "").trim().toLowerCase();
    const password = String(req.body.password ?? "");
    const user = store.users.find((u) => u.email === email);
    let ok = false;
    if (user) {
      try {
        ok = await verifyPassword(password, user.passwordHash);
      } catch {
        ok = false;
      }
    }
    if (!user || !ok) {
      res.status(401).json({ error: GENERIC_LOGIN });
      return;
    }
    const token = newToken();
    store.sessions.push({ token, userId: user.id, sessionVersion: user.sessionVersion });
    res.setHeader("Set-Cookie", cookieHeader(token, secureCookie));
    res.json({ id: user.id, email: user.email, fullName: user.fullName });
  });

  app.post("/api/logout", (req, res) => {
    const user = userFrom(req);
    if (user) {
      const raw = req.headers.cookie ?? "";
      const sid = raw.split(";").map((p) => p.trim()).find((p) => p.startsWith("sid="))?.slice(4);
      const index = store.sessions.findIndex((s) => s.token === sid);
      if (index >= 0) store.sessions.splice(index, 1);
    }
    res.json({ ok: true });
  });

  app.post("/api/password-reset/request", (req, res) => {
    const email = String(req.body.email ?? "").trim().toLowerCase();
    const user = store.users.find((u) => u.email === email);
    let devToken = null;
    if (user) {
      const token = newToken();
      store.resets.push({
        id: id(store),
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: Date.now() + 30 * 60 * 1000,
        usedAt: null,
      });
      devToken = token;
      store.outbox.push({ to: user.email, kind: "reset", token });
    }
    const body = { ok: true };
    if (process.env.NODE_ENV !== "production") body.devToken = devToken;
    res.json(body);
  });

  app.post("/api/password-reset/confirm", async (req, res) => {
    try {
      const token = String(req.body.token ?? "");
      const reset = store.resets.find((r) => r.tokenHash === hashToken(token));
      if (!reset || reset.usedAt || reset.expiresAt < Date.now()) {
        throw Object.assign(new Error("El enlace no sirve."), { status: 400 });
      }
      const user = store.users.find((u) => u.id === reset.userId);
      user.passwordHash = await hashPassword(req.body.password);
      user.sessionVersion += 1;
      user.updatedAt = new Date().toISOString();
      reset.usedAt = new Date().toISOString();
      res.json({ ok: true });
    } catch (error) {
      fail(res, error);
    }
  });

  app.get("/api/profile", (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    res.json({ id: user.id, email: user.email, fullName: user.fullName, phone: user.phone });
  });

  app.patch("/api/profile", (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (req.body.userId && req.body.userId !== user.id) {
      res.status(403).json({ error: "No puedes editar otro perfil." });
      return;
    }
    if (typeof req.body.fullName === "string" && req.body.fullName.trim()) user.fullName = req.body.fullName.trim();
    if (typeof req.body.phone === "string") user.phone = req.body.phone.trim();
    user.updatedAt = new Date().toISOString();
    res.json({ id: user.id, email: user.email, fullName: user.fullName, phone: user.phone });
  });

  function ownObject(user, objectId) {
    return store.objects.find((o) => o.id === objectId && o.ownerId === user.id && !o.deletedAt);
  }

  function toDto(object) {
    const warranty = store.warranties.find((w) => w.objectId === object.id);
    return {
      ...object,
      passwordHash: undefined,
      warranty: warranty
        ? { ...warranty, status: warrantyStatus(warranty.endDate, todayISO(clock)) }
        : null,
      attachments: store.attachments
        .filter((a) => a.objectId === object.id)
        .map(({ bytes, ...meta }) => meta),
    };
  }

  app.get("/api/objects", (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const q = String(req.query.q ?? "").trim().toLowerCase();
    const objects = store.objects
      .filter((o) => o.ownerId === user.id && !o.deletedAt)
      .filter((o) => !q || o.name.toLowerCase().includes(q))
      .map(toDto);
    res.json({ objects });
  });

  app.post("/api/objects", (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const name = String(req.body.name ?? "").trim();
      if (!name) throw Object.assign(new Error("El nombre es obligatorio."), { status: 400 });
      if (req.body.purchasePrice != null && Number(req.body.purchasePrice) < 0) {
        throw Object.assign(new Error("El precio no puede ser negativo."), { status: 400 });
      }
      let publicCode = newObjectCode();
      while (store.objects.some((o) => o.publicCode === publicCode)) publicCode = newObjectCode();
      const now = new Date().toISOString();
      const object = {
        id: id(store),
        ownerId: user.id,
        publicCode,
        qrRevokedAt: null,
        name,
        category: req.body.category ?? null,
        brand: req.body.brand ?? null,
        model: req.body.model ?? null,
        serialNumber: req.body.serialNumber ?? null,
        purchaseDate: req.body.purchaseDate ?? null,
        purchasePrice: req.body.purchasePrice == null ? null : Number(req.body.purchasePrice),
        currency: req.body.currency ?? "MXN",
        notes: req.body.notes ?? null,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      store.objects.push(object);
      res.status(201).json(toDto(object));
    } catch (error) {
      fail(res, error);
    }
  });

  app.get("/api/objects/:id", (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const object = ownObject(user, req.params.id);
    if (!object) {
      res.status(404).json({ error: "Objeto no encontrado." });
      return;
    }
    res.json(toDto(object));
  });

  app.patch("/api/objects/:id", (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const object = ownObject(user, req.params.id);
    if (!object) {
      res.status(404).json({ error: "Objeto no encontrado." });
      return;
    }
    if (typeof req.body.name === "string" && req.body.name.trim()) object.name = req.body.name.trim();
    object.updatedAt = new Date().toISOString();
    res.json(toDto(object));
  });

  app.delete("/api/objects/:id", (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const object = ownObject(user, req.params.id);
    if (!object) {
      res.status(404).json({ error: "Objeto no encontrado." });
      return;
    }
    object.deletedAt = new Date().toISOString();
    res.json({ ok: true });
  });

  app.post("/api/objects/:id/attachments", (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const object = ownObject(user, req.params.id);
    if (!object) {
      res.status(404).json({ error: "Objeto no encontrado." });
      return;
    }
    try {
      const kind = req.body.kind;
      const mimeType = req.body.mimeType;
      const sizeBytes = Number(req.body.sizeBytes);
      assertAttachment(kind, mimeType, sizeBytes);
      const attachment = {
        id: id(store),
        objectId: object.id,
        kind,
        storageKey: `${user.id}/${object.id}/${id(store)}`,
        originalFilename: String(req.body.originalFilename ?? "archivo"),
        mimeType,
        sizeBytes,
        createdAt: new Date().toISOString(),
        bytes: "stored-marker",
      };
      store.attachments.push(attachment);
      const { bytes, ...meta } = attachment;
      res.status(201).json(meta);
    } catch (error) {
      fail(res, error);
    }
  });

  app.get("/api/attachments/:id", (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const attachment = store.attachments.find((a) => a.id === req.params.id);
    const object = attachment && store.objects.find((o) => o.id === attachment.objectId);
    if (!attachment || !object || object.ownerId !== user.id || object.deletedAt) {
      res.status(404).json({ error: "Archivo no encontrado." });
      return;
    }
    res.json({
      id: attachment.id,
      originalFilename: attachment.originalFilename,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
    });
  });

  app.post("/api/objects/:id/warranty", (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const object = ownObject(user, req.params.id);
    if (!object) {
      res.status(404).json({ error: "Objeto no encontrado." });
      return;
    }
    const startDate = req.body.startDate;
    const endDate = req.body.endDate;
    if (!startDate || !endDate || endDate < startDate) {
      res.status(400).json({ error: "La fecha final no puede ser anterior a la inicial." });
      return;
    }
    const now = new Date().toISOString();
    const warranty = {
      id: id(store),
      objectId: object.id,
      provider: String(req.body.provider ?? "").trim(),
      policyNumber: req.body.policyNumber ?? null,
      startDate,
      endDate,
      coverageNotes: req.body.coverageNotes ?? null,
      notifyDays: [30, 7, 1],
      createdAt: now,
      updatedAt: now,
    };
    if (!warranty.provider) {
      res.status(400).json({ error: "Indica quién da la garantía." });
      return;
    }
    store.warranties = store.warranties.filter((w) => w.objectId !== object.id);
    store.warranties.push(warranty);
    res.status(201).json({ ...warranty, status: warrantyStatus(endDate, todayISO(clock)) });
  });

  app.get("/api/objects/:id/qr", async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const object = ownObject(user, req.params.id);
    if (!object) {
      res.status(404).json({ error: "Objeto no encontrado." });
      return;
    }
    const root = baseUrl || `${req.protocol}://${req.get("host")}`;
    const url = `${root}/q/${object.publicCode}`;
    const svg = await QRCode.toString(url, { type: "svg", margin: 1, width: 256 });
    res.json({ publicCode: object.publicCode, url, svg });
  });

  app.post("/api/objects/:id/qr/revoke", (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const object = ownObject(user, req.params.id);
    if (!object) {
      res.status(404).json({ error: "Objeto no encontrado." });
      return;
    }
    object.qrRevokedAt = new Date().toISOString();
    res.json({ ok: true });
  });

  app.get("/q/:code", (req, res) => {
    if (!/^OID-[2-9A-HJKMNP-TV-Z]{8}$/.test(req.params.code)) {
      res.status(404).type("html").send("<p>Este código ya no está disponible.</p>");
      return;
    }
    res.type("html").send(`<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><title>ObjectID</title>
<style>body{font-family:Calibri,Segoe UI,sans-serif;background:#f4f7fb;color:#1c2430;margin:0}
main{max-width:420px;margin:40px auto;background:#fff;border:1px solid #d0d7de;padding:20px}
.meta{color:#5c6b7a}</style></head>
<body><main><p class="meta">Ficha pública</p><h1 id="name">…</h1><p id="detail"></p>
<p class="meta">Esta página no muestra factura, precio ni datos del dueño.</p></main>
<script>
fetch("/api/public/${req.params.code}").then(async (r) => {
  const data = await r.json();
  if (!r.ok) { document.querySelector("#name").textContent = "Este código ya no está disponible."; return; }
  document.querySelector("#name").textContent = data.name;
  document.querySelector("#detail").textContent = [data.publicCode, data.brand, data.model, data.warrantyStatus].filter(Boolean).join(" · ");
});
</script></body></html>`);
  });

  app.get("/api/public/:code", (req, res) => {
    const object = store.objects.find((o) => o.publicCode === req.params.code);
    if (!object || object.deletedAt || object.qrRevokedAt) {
      res.status(404).json({ error: "Objeto no encontrado." });
      return;
    }
    const warranty = store.warranties.find((w) => w.objectId === object.id);
    const status = warranty ? warrantyStatus(warranty.endDate, todayISO(clock)) : null;
    res.json(publicFicha(object, status));
  });

  app.post("/api/jobs/warranties", (req, res) => {
    if (req.headers["x-cron-secret"] !== cronSecret) {
      res.status(401).json({ error: "No autorizado." });
      return;
    }
    const today = todayISO(clock);
    let sent = 0;
    for (const warranty of store.warranties) {
      const left = daysUntil(warranty.endDate, today);
      if (![30, 7, 1].includes(left)) continue;
      if (store.notifications.some((n) => n.warrantyId === warranty.id && n.daysBefore === left)) continue;
      const object = store.objects.find((o) => o.id === warranty.objectId);
      const user = store.users.find((u) => u.id === object.ownerId);
      const note = {
        id: id(store),
        warrantyId: warranty.id,
        userId: user.id,
        daysBefore: left,
        scheduledOn: today,
        sentAt: new Date().toISOString(),
        status: "sent",
        errorMessage: null,
      };
      store.notifications.push(note);
      store.outbox.push({
        to: user.email,
        kind: "warranty",
        objectName: object.name,
        endDate: warranty.endDate,
        daysBefore: left,
      });
      sent += 1;
    }
    res.json({ sent });
  });

  app.store = store;
  return app;
}
