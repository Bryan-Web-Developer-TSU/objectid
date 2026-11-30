import { createHash, randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import bcrypt from "bcryptjs";

const scrypt = promisify(scryptCb);
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const PHOTO_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const PDF = "application/pdf";

export function newObjectCode() {
  let code = "OID-";
  for (let i = 0; i < 8; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

export function assertAttachment(kind, mimeType, sizeBytes) {
  const size = Number(sizeBytes);
  if (!Number.isInteger(size) || size <= 0) {
    throw Object.assign(new Error("Tamaño de archivo inválido."), { status: 400 });
  }
  if (kind === "photo") {
    if (!PHOTO_MIMES.has(mimeType)) {
      throw Object.assign(new Error("La foto debe ser JPEG, PNG o WebP."), { status: 400 });
    }
    if (size > 8 * 1024 * 1024) {
      throw Object.assign(new Error("La foto supera 8 MB."), { status: 400 });
    }
    return;
  }
  if (kind === "receipt" || kind === "manual") {
    if (mimeType !== PDF) {
      throw Object.assign(new Error("El comprobante y el manual deben ser PDF."), { status: 400 });
    }
    if (size > 15 * 1024 * 1024) {
      throw Object.assign(new Error("El PDF supera 15 MB."), { status: 400 });
    }
    return;
  }
  throw Object.assign(new Error("Tipo de archivo no permitido."), { status: 400 });
}

export function warrantyStatus(endDate, today) {
  const end = Date.parse(`${endDate}T00:00:00Z`);
  const now = Date.parse(`${today}T00:00:00Z`);
  const days = Math.round((end - now) / 86400000);
  if (days < 0) return "vencida";
  if (days <= 30) return "por_vencer";
  return "vigente";
}

export function daysUntil(endDate, today) {
  const end = Date.parse(`${endDate}T00:00:00Z`);
  const now = Date.parse(`${today}T00:00:00Z`);
  return Math.round((end - now) / 86400000);
}

export async function hashPassword(password) {
  if (typeof password !== "string" || password.length < 8) {
    throw Object.assign(new Error("La contraseña debe tener al menos 8 caracteres."), { status: 400 });
  }
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

export function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function newToken() {
  return randomBytes(32).toString("base64url");
}

export async function dummyVerify(password) {
  const salt = "objectid-dummy-salt";
  await scrypt(password, salt, 32);
  const a = Buffer.alloc(32);
  const b = Buffer.alloc(32);
  timingSafeEqual(a, b);
}

export function publicFicha(object, status) {
  return {
    publicCode: object.publicCode,
    name: object.name,
    brand: object.brand,
    model: object.model,
    warrantyStatus: status,
  };
}
