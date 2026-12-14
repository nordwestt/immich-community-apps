import type { Config } from "./config.ts";
import type { DB } from "./db.ts";
import type { Crypto } from "./crypto.ts";
import type { ImmichClient } from "./immich.ts";

export const ICA_VERSION = "0.1.0";
/** Bridge protocol / host API version. Apps declare `engines.ica` against this. */
export const HOST_API_VERSION = "1.0.0";

export interface Logger {
  info(msg: string, extra?: unknown): void;
  warn(msg: string, extra?: unknown): void;
  error(msg: string, extra?: unknown): void;
}

export interface Services {
  config: Config;
  db: DB;
  crypto: Crypto;
  immich: ImmichClient;
  log: Logger;
  fetch: typeof fetch;
}

export function consoleLogger(): Logger {
  const out = (level: string) => (msg: string, extra?: unknown) =>
    console.log(`${new Date().toISOString()} ${level} ${msg}${extra !== undefined ? " " + (extra instanceof Error ? extra.stack : JSON.stringify(extra)) : ""}`);
  return { info: out("INFO"), warn: out("WARN"), error: out("ERROR") };
}

export class HttpError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
