import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export class Crypto {
  private encKey: Buffer;
  private macKey: Buffer;

  constructor(secret: string) {
    const master = crypto.createHash("sha256").update(secret).digest();
    this.encKey = Buffer.from(crypto.hkdfSync("sha256", master, Buffer.alloc(0), "ica-enc", 32));
    this.macKey = Buffer.from(crypto.hkdfSync("sha256", master, Buffer.alloc(0), "ica-mac", 32));
  }

  static load(dataDir: string, secret: string | null): Crypto {
    if (secret) return new Crypto(secret);
    const file = path.join(dataDir, "secret");
    if (!fs.existsSync(file)) {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(file, crypto.randomBytes(32).toString("base64url"), { mode: 0o600 });
    }
    return new Crypto(fs.readFileSync(file, "utf8").trim());
  }

  encrypt(plain: string): string {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", this.encKey, iv);
    const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return ["v1", iv.toString("base64url"), ct.toString("base64url"), c.getAuthTag().toString("base64url")].join(".");
  }

  decrypt(box: string): string {
    const [v, iv, ct, tag] = box.split(".");
    if (v !== "v1" || !iv || !ct || !tag) throw new Error("bad ciphertext");
    const d = crypto.createDecipheriv("aes-256-gcm", this.encKey, Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
  }

  /** Compact signed token: base64url(json).base64url(hmac). */
  sign(payload: object): string {
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const mac = crypto.createHmac("sha256", this.macKey).update(body).digest("base64url");
    return `${body}.${mac}`;
  }

  verify<T>(token: string): T | null {
    const [body, mac] = token.split(".");
    if (!body || !mac) return null;
    const want = crypto.createHmac("sha256", this.macKey).update(body).digest();
    const got = Buffer.from(mac, "base64url");
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
    try {
      return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
    } catch {
      return null;
    }
  }
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function sha256(data: string | Uint8Array): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}
