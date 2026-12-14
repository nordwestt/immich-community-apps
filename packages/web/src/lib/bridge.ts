/**
 * Host side of the app ⇄ shell protocol (see packages/sdk/src/protocol.ts).
 * Security notes:
 * - The frame is sandboxed without allow-same-origin, so its origin is "null"; we authenticate it by
 *   `event.source === iframe.contentWindow` and hand out exactly ONE MessagePort per frame load.
 * - If the frame navigates (a second `load`), the port is closed and the frame torn down: a navigated
 *   frame could be any page (see docs/research/sandbox.md).
 * - Every capability is enforced again on the server (per-app scoped Immich key, storage scope).
 */
import type { InitContext, RpcRequest, ImmichRequestParams, StorageOp } from "@immich-community-apps/sdk/protocol";
import { api, url, ApiError } from "./api.ts";
import { confirmDialog, toast } from "./state.svelte.ts";

export interface BridgeHost {
  appId: string;
  appName: string;
  immichPublicUrl: string | null;
  onNav(path: string, replace: boolean): void;
  onTitle(title: string | null): void;
  onViolation(reason: string): void;
}

export interface BridgeHandle {
  emit(event: "nav.change" | "theme.change" | "settings.change", data: unknown): void;
  destroy(): void;
}

const MAX_QUERY = 50;

function buildQuery(q: ImmichRequestParams["query"]): string {
  if (!q) return "";
  const sp = new URLSearchParams();
  let n = 0;
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null) continue;
    for (const item of Array.isArray(v) ? v : [v]) {
      if (++n > MAX_QUERY) throw new ApiError(400, "bad_request", "Too many query parameters");
      sp.append(k, String(item));
    }
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export function attachBridge(iframe: HTMLIFrameElement, host: BridgeHost, makeContext: () => InitContext): BridgeHandle {
  let port: MessagePort | null = null;
  let handshakeDone = false;
  let loads = 0;
  let destroyed = false;

  const onMessage = (e: MessageEvent) => {
    if (destroyed || e.source !== iframe.contentWindow) return;
    if (!e.data || e.data.type !== "ica:ready") return;
    if (handshakeDone) return; // one port per frame load
    handshakeDone = true;
    const ch = new MessageChannel();
    port = ch.port1;
    port.onmessage = (ev) => void handle(ev.data as RpcRequest);
    iframe.contentWindow!.postMessage({ type: "ica:init", context: makeContext() }, "*", [ch.port2]);
  };

  const onLoad = () => {
    loads++;
    if (loads > 1) {
      // The app navigated its frame. Revoke everything; the new document is untrusted.
      destroy();
      host.onViolation("The app navigated away from itself and was stopped for your safety.");
    }
  };

  window.addEventListener("message", onMessage);
  iframe.addEventListener("load", onLoad);

  async function handle(req: RpcRequest) {
    if (!req || typeof req.id !== "number" || typeof req.method !== "string") return;
    try {
      const result = await dispatch(req.method, req.params);
      port?.postMessage({ id: req.id, result });
    } catch (e) {
      const err = e instanceof ApiError ? { code: e.code, message: e.message, status: e.status, details: e.details }
        : { code: "host_error", message: e instanceof Error ? e.message : String(e) };
      port?.postMessage({ id: req.id, error: err });
    }
  }

  async function dispatch(method: string, params: any): Promise<unknown> {
    const base = `/api/apps/${encodeURIComponent(host.appId)}`;
    switch (method) {
      case "immich.request": {
        const p = params as ImmichRequestParams;
        if (typeof p?.path !== "string" || !p.path.startsWith("/") || p.path.includes("..")) throw new ApiError(400, "bad_request", "path must start with /");
        const m = String(p.method ?? "GET").toUpperCase();
        if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(m)) throw new ApiError(400, "bad_request", "Unsupported method");
        const res = await fetch(url(`${base}/immich${p.path}${buildQuery(p.query)}`), {
          method: m,
          headers: { "x-ica-request": "1", ...(p.body !== undefined ? { "content-type": "application/json" } : {}) },
          body: p.body !== undefined ? JSON.stringify(p.body) : undefined,
          credentials: "same-origin",
        });
        const ct = res.headers.get("content-type") ?? "";
        if (!res.headers.get("x-ica-proxied")) {
          // Error produced by ICA itself (consent, disabled, forbidden endpoint…)
          const data = await res.json().catch(() => ({}));
          throw new ApiError(res.status, data?.error?.code ?? "host_error", data?.error?.message ?? `HTTP ${res.status}`);
        }
        const body = ct.includes("json") ? await res.json().catch(() => null) : res.status === 204 ? null : await res.arrayBuffer();
        return { status: res.status, contentType: ct, body };
      }
      case "media.token": {
        const r = await api<{ mediaBase: string }>("POST", `${base}/media-token`);
        return { mediaBase: new URL(r.mediaBase, location.origin).toString().replace(/\/$/, "") };
      }
      case "storage":
        return api("POST", `${base}/storage`, params as StorageOp);
      case "settings.get":
        return (await api<{ values: Record<string, unknown> }>("GET", `${base}/settings`)).values;
      case "ui.toast": {
        const t = params?.type === "success" || params?.type === "error" ? params.type : "info";
        toast(String(params?.message ?? ""), t, { durationMs: Number(params?.durationMs) || undefined, source: host.appName });
        return;
      }
      case "ui.confirm":
        return confirmDialog({ ...(params ?? {}), title: String(params?.title ?? ""), source: host.appName });
      case "ui.setTitle":
        host.onTitle(params?.title ? String(params.title).slice(0, 80) : null);
        return;
      case "ui.openExternal": {
        let u: URL;
        try {
          u = new URL(String(params?.url));
        } catch {
          throw new ApiError(400, "bad_request", "Invalid URL");
        }
        if (u.protocol !== "https:") throw new ApiError(400, "bad_request", "Only https:// links can be opened");
        const ok = await confirmDialog({ title: "Open external link?", message: `${host.appName} wants to open:\n${u.href}`, confirmText: "Open", source: host.appName });
        if (ok) window.open(u.href, "_blank", "noopener,noreferrer");
        return ok;
      }
      case "ui.openInImmich": {
        if (!host.immichPublicUrl) throw new ApiError(400, "not_configured", "IMMICH_PUBLIC_URL is not configured on this ICA server");
        const kind = params?.kind;
        const id = String(params?.id ?? "");
        if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError(400, "bad_request", "Invalid id");
        const path = kind === "asset" ? `/photos/${id}` : kind === "album" ? `/albums/${id}` : kind === "person" ? `/people/${id}` : null;
        if (!path) throw new ApiError(400, "bad_request", "kind must be asset, album or person");
        window.open(host.immichPublicUrl + path, "_blank", "noopener,noreferrer");
        return true;
      }
      case "nav.set": {
        const p = String(params?.path ?? "/");
        if (!p.startsWith("/") || p.length > 500) throw new ApiError(400, "bad_request", "Invalid path");
        host.onNav(p, !!params?.replace);
        return;
      }
      default:
        throw new ApiError(400, "unknown_method", `Unknown method ${method}`);
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    window.removeEventListener("message", onMessage);
    iframe.removeEventListener("load", onLoad);
    port?.close();
    port = null;
  }

  return {
    emit(event, data) {
      port?.postMessage({ event, data });
    },
    destroy,
  };
}
