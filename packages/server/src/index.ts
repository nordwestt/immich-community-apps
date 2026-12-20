import { serve } from "@hono/node-server";
import { loadConfig } from "./config.ts";
import { openDb } from "./db.ts";
import { Crypto } from "./crypto.ts";
import { ImmichClient } from "./immich.ts";
import { consoleLogger, ICA_VERSION, type Services } from "./services.ts";
import { createApp } from "./app.ts";
import { startBackgroundJobs } from "./apps/updates.ts";
import { storedImmichUrl } from "./immich-url.ts";

const config = loadConfig();
const log = consoleLogger();
const db = openDb(config.dataDir);
const svc: Services = {
  config,
  db,
  crypto: Crypto.load(config.dataDir, config.secret),
  // IMMICH_URL wins; otherwise the URL an admin set in the UI (null until then: the UI asks for it).
  immich: new ImmichClient(config.immichUrl ?? storedImmichUrl(db)),
  log,
  fetch: globalThis.fetch,
};

const app = createApp(svc);
const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  log.info(`Immich Community Apps ${ICA_VERSION} listening on :${info.port}${config.basePath} (Immich: ${svc.immich.baseUrl ?? "not set up yet, open the UI to set it"}, data: ${config.dataDir})`);
  if (config.devMode) log.warn("ICA_DEV_MODE is on: dev apps can be registered and run without the production CSP.");
});
const stopJobs = startBackgroundJobs(svc);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    log.info(`${sig} received, shutting down`);
    stopJobs();
    server.close(() => {
      svc.db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
