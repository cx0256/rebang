import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { config } from "./config.ts";
import { get, run } from "./db.ts";

/**
 * 密钥来源优先级：环境变量 → settings 表里自动生成的 internal_secret。
 * 自动生成是为了「开箱即用」：不配 SESSION_SECRET 也能跑，重启后 Session 与
 * 已加密的个人 Bot Token 不会因为换了随机密钥而全部失效。
 */
let masterKeyCache: Buffer | null = null;

function masterKey(): Buffer {
  if (masterKeyCache) return masterKeyCache;
  let secret = config.tokenEncryptionKey || config.sessionSecret;
  if (!secret) {
    const row = get<{ value: string }>("SELECT value FROM settings WHERE key = ?", "internal_secret");
    if (row?.value) {
      secret = row.value;
    } else {
      secret = randomBytes(32).toString("hex");
      run(
        "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        "internal_secret",
        secret,
        new Date().toISOString(),
      );
    }
  }
  masterKeyCache = createHash("sha256").update(secret).digest();
  return masterKeyCache;
}

/** 测试用：换密钥或重置时清掉缓存 */
export function resetCryptoCache(): void {
  masterKeyCache = null;
}

const ENC_PREFIX = "v1";

/** AES-256-GCM 加密，输出 `v1.<iv>.<tag>.<cipher>`（全 base64url，可直接存 TEXT 列） */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [ENC_PREFIX, iv.toString("base64url"), tag.toString("base64url"), enc.toString("base64url")].join(".");
}

/** 解密失败抛错（密钥换过 / 数据被改），调用方自行 fallback 成「未配置」 */
export function decryptSecret(payload: string): string {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== ENC_PREFIX) throw new Error("密文格式不支持");
  const [, ivB64, tagB64, dataB64] = parts as [string, string, string, string];
  const decipher = createDecipheriv("aes-256-gcm", masterKey(), Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]).toString("utf8");
}

/** 打码展示：`123456:AA***9xyz`，前端只能看到这个，明文永不出服务端 */
export function maskBotToken(token: string): string {
  const t = token.trim();
  if (!t) return "";
  if (t.length <= 10) return t.slice(0, 2) + "***";
  return t.slice(0, Math.min(8, t.length - 4)) + "***" + t.slice(-4);
}

export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}

const INVITE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** 邀请码：去掉了 0/O/1/I 这类易混字符，形如 `FR-7K9M-2P4X` */
export function generateInviteCode(prefix = "FR"): string {
  const bytes = randomBytes(8);
  let out = "";
  for (let i = 0; i < 8; i += 1) {
    if (i === 4) out += "-";
    out += INVITE_ALPHABET[bytes[i]! % INVITE_ALPHABET.length];
  }
  return `${prefix}-${out}`;
}

/** 定长摘要比对，避免 length 泄漏与短明文提前返回 */
export function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

function sign(data: string): string {
  return createHmac("sha256", masterKey()).update(data).digest("base64url");
}

/** 短期签名令牌（邀请码补填凭证、更新回执等），格式 `<payloadB64>.<sig>` */
export function signToken(payload: Record<string, unknown>, ttlSec = 600): string {
  const body = { ...payload, exp: Date.now() + ttlSec * 1000 };
  const data = Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
  return data + "." + sign(data);
}

export function verifySignedToken<T = Record<string, unknown>>(token: string): T | null {
  const idx = token.lastIndexOf(".");
  if (idx <= 0) return null;
  const data = token.slice(0, idx);
  const given = token.slice(idx + 1);
  if (!timingSafeEqualStr(given, sign(data))) return null;
  try {
    const body = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as T & { exp?: number };
    if (typeof body.exp !== "number" || body.exp < Date.now()) return null;
    return body;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * 本地账号密码哈希（Node 内置 scrypt + 随机盐 + 恒定时间比对）
 * 格式：scrypt$<N>$<r>$<p>$<saltB64Url>$<derivedB64Url>
 * ------------------------------------------------------------------ */

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

let dummyHashCache: string | null = null;
/** 用于「用户名不存在」时做一次等价耗时的空校验，防止时间侧信道枚举用户名 */
export function dummyPasswordHash(): string {
  if (!dummyHashCache) dummyHashCache = hashPassword("dummy-password-for-timing-equalization");
  return dummyHashCache;
}

export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!password || !stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (
    !Number.isInteger(N) || N < 1024 || N > 65536 || (N & (N - 1)) !== 0 ||
    !Number.isInteger(r) || r < 1 || r > 16 ||
    !Number.isInteger(p) || p < 1 || p > 4
  ) {
    return false;
  }
  try {
    const salt = Buffer.from(parts[4]!, "base64url");
    const expected = Buffer.from(parts[5]!, "base64url");
    if (salt.length < 8 || expected.length < 16 || expected.length > 128) return false;
    const actual = scryptSync(password, salt, expected.length, {
      N,
      r,
      p,
      maxmem: 64 * 1024 * 1024,
    });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}