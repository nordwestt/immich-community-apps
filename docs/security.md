# Security model (for Immich admins and users)

**Short version.** Apps are code written by strangers. ICA makes them much safer to run than a typical
plugin system, but it cannot make a malicious app harmless with the data you give it. Install apps you
trust and approve only the permissions that make sense.

## What protects you

| Layer | Protection |
|---|---|
| **Who can install** | Only Immich administrators. Every install shows the repository, the release, the permissions and a third-party warning. The bundle's SHA-256 is recorded. |
| **Immich access** | Each app gets its own Immich API key per user, scoped to exactly the permissions it declared. Immich enforces the scope. Keys are named `ICA · <App>` and are visible and revocable in Immich → Account Settings → API Keys. Apps can never request `all`, or any key, session, auth or server-configuration permission. |
| **Consent** | Each user approves an app before first use. If an update adds permissions, everyone has to approve again. |
| **Isolation** | Apps run in a sandboxed iframe with an opaque origin. They cannot read ICA's session, cookies or local storage, other apps, or the page around them. |
| **Network** | Apps have no direct network access (`connect-src 'none'`). They reach Immich only through ICA. Extra origins must be declared and are shown at install time. |
| **Storage** | Each app's data is separated per user and capped by a quota. Apps never touch the filesystem. |
| **Container** | Apps are static files. No app code runs on the server, so apps have no access to Docker, environment variables or the filesystem. ICA runs as an unprivileged user. |
| **Kill switch** | Disable or uninstall an app to revoke every key. The community registry can flag known-bad apps, which are then disabled automatically. Apps it finds automatically on GitHub are labelled *not reviewed*; only apps in its curated list are *Recommended*. |

## What is *not* prevented

- **Misuse of granted data.** An app allowed to read your photos can show them wrongly, and a malicious
  one could try to leak them. Browsers cannot fully stop a page from smuggling data out, for example by
  navigating its frame. ICA detects frame navigation and kills the app, but treat granted permissions as real.
- **Destructive actions you allowed.** An app granted `asset.delete` can delete. Such permissions are marked
  ⚠ *sensitive* in the consent screen.
- **Phishing inside the app frame.** Apps can draw anything in their own area. ICA never asks for your
  password inside an app. Real ICA dialogs appear over the whole page and name the app that asked.
- **Bugs in ICA or browsers.** Even then, an attacker only gets the scoped keys of approved apps, never your
  Immich password or session.

## Operational recommendations

- Put ICA behind the same HTTPS reverse proxy as Immich.
- Back up `/data`; it holds `ica.db` and `secret`. If you lose `secret`, users have to sign in again and
  re-approve apps.
- Set `ICA_SECRET` explicitly if you rebuild containers without keeping the volume.
- Leave `ICA_DEV_MODE` off in production.
- Set `IMMICH_URL`, or finish the first-run setup right after starting ICA. Until the Immich URL is set, anyone
  who can reach ICA can set it, and could point it at a server that collects the passwords people then type into
  ICA's sign-in page. Admins see the current URL in *Settings*.
- Sign-in with email and password creates an Immich session for ICA, which you can see under Authorized
  devices. Users who prefer can sign in with an API key instead.
