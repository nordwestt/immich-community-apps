# Research: ecosystem and prior art

_Researched 2026-12-14._

## Immich ecosystem

No multi-extension host or UI app store for Immich turned up. Directories such as awesome.immich.app
and tlwhittaker/awesome-immich are static lists.

| Project | What it does | Deploys as | Immich auth |
|---|---|---|---|
| immich-power-tools | Bulk people/album tools, analytics, natural-language search | Own container | API key with "all permissions", **plus direct Postgres access** |
| immich-kiosk | Slideshow | Own container | API key |
| ImmichFrame | Photo frame | Own container | API key with a **documented least-privilege scope list** (`album.read`, `asset.view`, `asset.read`, `person.read`, …) |
| immich-public-proxy | Public share gateway | Own container | No key; proxies shared links only |
| immich-go | Bulk uploader | CLI | API key |

**Takeaways for ICA**

- Today every tool means another container and another, often over-scoped, key.
- ICA can lead by example: least-privilege keys **generated automatically per app**, the way ImmichFrame
  documents them by hand.
- Power Tools shows the appetite for analytics and bulk tools. Its reliance on Postgres is exactly what
  ICA must not allow.

## HACS → Home Assistant Marketplace

- HACS became HA's built-in **Marketplace in HA 2026.11**.
  - Catalog installs need no GitHub account, which suggests a pre-built index.
  - Custom repos still need GitHub device sign-in.
- **Default list:**
  - Maintained by PRs to `hacs/default`, with category files plus `removed`/`blacklist`/`critical` lists.
  - Requirements: a full GitHub release, a license, a description, topics, and passing the `hacs/action` validator.
  - The review backlog runs for months.
- **Removal entries:** `{repository, removal_type, reason, link}`, with `critical` meaning, e.g., "steals auth tokens".
- **`hacs.json` fields:** `name`, `zip_release` + `filename`, `homeassistant` (min version), `hide_default_branch`, `persistent_directory`.
- **Versions:** the latest release tag. Without releases, the commit SHA. Users can choose among the last 5 releases.
- **GitHub API:** 60 requests/hour unauthenticated. HACS used a device-flow token (5,000/hour), and fresh installs still hit limits while scanning.
- **Warning gate:** "I understand the risks". Code runs with full HA privileges and is not sandboxed. This is the most criticised point, along with the 2021 custom-integration vulnerabilities.

**Takeaways for ICA**

- Require **releases** (no commit-SHA installs), because reproducibility and update detection depend on them.
- Keep a curated registry repo, validated by CI and maintained by PR. It includes a **`removed`/`critical`
  list** that the host honours: it warns, and for critical entries it disables the app. `removal_type` is an enum.
- Keep the registry index pre-built and static, so browsing costs 1 request, not N GitHub calls.
- Use a GitHub token only when the user sets one. Cache release metadata with ETags.
- The sandbox and permissions are our main differentiator over HACS.

## Chrome extension model

- **Storage:**
  - `storage.local`: 10 MB (`unlimitedStorage` lifts the cap).
  - `storage.sync`: 100 KB total, 8 KB per item, 512 items, write-rate limits.
  - `storage.session`: in-memory.
- **Permissions:**
  - `permissions` and `host_permissions` show warnings at install.
  - `optional_*` permissions are requested at runtime, inside a user gesture.
  - **An update that adds a warning-bearing permission disables the extension until the user accepts.**

**Takeaways for ICA**

- 5 MB per app per user by default, configurable, with per-item limits.
- Copy the "new permissions on update ⇒ blocked until re-approved" rule exactly.
- Optional runtime permissions are a good v2 feature (`ctx.permissions.request()`, which shows a host-drawn prompt).

## Third-party UI sandboxing

| System | Model | Lesson |
|---|---|---|
| Figma | Logic in a WASM JS VM; UI in a null-origin iframe; network allowlist enforced by CSP | The membrane/RPC API let them swap the isolation tech later. Allowlist via CSP works. |
| VS Code webviews | Isolated iframe, `default-src 'none'` CSP, `postMessage` API | Same shape as ICA. |
| Grafana | Same-realm JS sandbox (preview in 11.5) | **Deprecated Oct 2026, removed in 13.4.** Same-realm sandboxing is hard to sustain → use browser-enforced origin isolation. |
| Shopify App Bridge | App iframe hosted by the app; session tokens; merchant-approved scopes | Scoped grants at install are an accepted UX. |
| HA `panel_custom` | `embed_iframe` exists for style isolation, not security | Don't confuse an iframe with a sandbox. |
| Directus | Frontend extensions unsandboxed; API extensions in `isolated-vm` with scopes | A backend sandbox is doable in-process. ICA's Tier 2 should use a real isolate (WASM). |
| Nextcloud | Code signing, no sandbox | Signing is complementary. Consider Sigstore attestations later. |
| Backstage | No sandbox; the integrator audits | — |

**Extra CSP facts**

- The CSP `sandbox` directive only works as a **response header**; it is ignored in `<meta>`.
- One wildcard (`img-src *`) reopens exfiltration.
- WebRTC bypasses `connect-src`, and CSP3 `webrtc 'block'` support is unclear. ICA sends it anyway.
- Prefetch falls under `default-src`.
