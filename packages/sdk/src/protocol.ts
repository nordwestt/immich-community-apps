/**
 * Wire protocol between an app frame (SDK) and the ICA shell. Version 1.
 * Frame → parent:   { type: "ica:ready", protocol: 1 }               (window.postMessage)
 * Parent → frame:   { type: "ica:init", context } + MessagePort       (window.postMessage, transfer)
 * Afterwards all traffic is on the port:
 *   request  { id, method, params }  →  response { id, result } | { id, error }
 *   event    { event, data }  (host → app)
 */
export const PROTOCOL_VERSION = 1;

export interface InitContext {
  protocol: number;
  app: { id: string; name: string; version: string };
  user: { id: string; name: string; email: string; isAdmin: boolean };
  host: { icaVersion: string; hostApi: string; immichVersion: string | null; immichPublicUrl: string | null };
  permissions: { immich: string[]; network: string[] };
  settings: Record<string, unknown>;
  route: string;
  theme: ThemeInfo;
  mediaBase: string;
}

export interface ThemeInfo {
  mode: "light" | "dark";
  tokens: Record<string, string>;
}

export interface ImmichRequestParams {
  method: string;
  path: string;
  query?: Record<string, string | number | boolean | undefined | null | string[]>;
  body?: unknown;
}

export interface ImmichResponse {
  status: number;
  contentType: string;
  /** Parsed JSON when contentType is JSON, otherwise an ArrayBuffer. */
  body: unknown;
}

export type StorageOp =
  | { op: "get"; key: string }
  | { op: "set"; key: string; value: unknown }
  | { op: "delete"; key: string }
  | { op: "keys"; prefix?: string }
  | { op: "clear" }
  | { op: "usage" };

export interface Methods {
  "immich.request": [ImmichRequestParams, ImmichResponse];
  "media.token": [undefined, { mediaBase: string }];
  storage: [StorageOp, unknown];
  "settings.get": [undefined, Record<string, unknown>];
  "ui.toast": [{ message: string; type?: "info" | "success" | "error"; durationMs?: number }, void];
  "ui.confirm": [{ title: string; message?: string; confirmText?: string; cancelText?: string; danger?: boolean }, boolean];
  "ui.setTitle": [{ title: string | null }, void];
  "ui.openExternal": [{ url: string }, boolean];
  "ui.openInImmich": [{ kind: "asset" | "album" | "person"; id: string }, boolean];
  "nav.set": [{ path: string; replace?: boolean }, void];
}

export interface Events {
  "nav.change": { path: string };
  "theme.change": ThemeInfo;
  "settings.change": Record<string, unknown>;
}

export type MethodName = keyof Methods;
export interface RpcRequest { id: number; method: MethodName; params: unknown }
export interface RpcResponse { id: number; result?: unknown; error?: { code: string; message: string; status?: number; details?: unknown } }
export interface RpcEvent { event: keyof Events; data: unknown }
