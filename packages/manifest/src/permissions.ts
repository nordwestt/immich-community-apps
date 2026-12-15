/**
 * Immich API key permission strings (Immich v3.4.2, server/src/enum.ts).
 * Apps declare a subset in `permissions.immich`; ICA creates a scoped key with exactly those.
 */
export const KNOWN_IMMICH_PERMISSIONS = new Set(
  `activity.create activity.read activity.update activity.delete activity.statistics
apiKey.create apiKey.read apiKey.update apiKey.delete apiKey.rotate
asset.read asset.update asset.delete asset.statistics asset.share asset.view asset.download asset.upload asset.copy asset.derive
assetFile.read assetFile.delete assetFile.download asset.edit.get asset.edit.create asset.edit.delete
album.create album.read album.update album.delete album.statistics album.share album.download
albumAsset.create albumAsset.delete albumUser.create albumUser.update albumUser.delete
auth.changePassword authDevice.delete archive.read backup.list backup.download backup.upload backup.delete
clusterGroup.read clusterGroup.leave clusterGroup.admin clusterGroupRequest.create clusterGroupRequest.read clusterGroupRequest.delete
adminConfig.read adminConfig.update userConfig.read duplicate.read duplicate.delete
face.create face.read face.update face.delete folder.read job.create job.read
library.create library.read library.update library.delete library.statistics
timeline.read timeline.download maintenance map.read map.search
memory.create memory.read memory.update memory.delete memory.statistics memoryAsset.create memoryAsset.delete
notification.create notification.read notification.update notification.delete
partner.create partner.read partner.update partner.delete passkey.read passkey.update passkey.delete
person.create person.read person.update person.delete person.statistics person.merge person.reassign
pinCode.create pinCode.update pinCode.delete plugin.create plugin.read plugin.update plugin.delete
server.about server.apkLinks server.storage server.statistics server.versionCheck
serverLicense.read serverLicense.update serverLicense.delete
session.create session.read session.update session.delete session.lock
sharedLink.create sharedLink.read sharedLink.update sharedLink.delete
stack.create stack.read stack.update stack.delete sync.stream syncCheckpoint.read syncCheckpoint.update syncCheckpoint.delete
systemConfig.read systemConfig.update systemMetadata.read systemMetadata.update
tag.create tag.read tag.update tag.delete tag.asset user.read user.update
userLicense.create userLicense.read userLicense.update userLicense.delete
userOnboarding.read userOnboarding.update userOnboarding.delete userPreference.read userPreference.update
userProfileImage.create userProfileImage.read userProfileImage.update userProfileImage.delete
queue.read queue.update queueJob.create queueJob.read queueJob.update queueJob.delete
workflow.create workflow.read workflow.update workflow.delete workflow.logs
adminUser.create adminUser.read adminUser.update adminUser.delete adminSession.read adminAuth.unlinkAll`.split(/\s+/),
);

/** Permissions an app may never request: credentials, sessions, and server takeover. */
const DENIED_PREFIXES = ["apiKey.", "session.", "auth.", "authDevice.", "pinCode.", "passkey.", "adminAuth.", "serverLicense.", "userLicense.", "clusterGroup", "backup."];
const DENIED_EXACT = new Set(["all", "maintenance", "systemConfig.update", "adminConfig.update", "adminUser.create", "adminUser.update", "adminUser.delete", "user.update", "plugin.create", "plugin.update", "plugin.delete"]);

export function isDeniedPermission(p: string): boolean {
  return DENIED_EXACT.has(p) || DENIED_PREFIXES.some((pre) => p.startsWith(pre));
}

/** Proxy-level defence in depth: these Immich paths are never reachable through an app. */
const DENIED_PATHS = [/^\/auth(\/|$)/, /^\/api-keys(\/|$)/, /^\/sessions(\/|$)/, /^\/oauth(\/|$)/, /^\/admin\/auth(\/|$)/, /^\/server\/license(\/|$)/];
export function isDeniedPath(p: string): boolean {
  return DENIED_PATHS.some((re) => re.test(p));
}

const ACTIONS: Record<string, string> = {
  read: "view", view: "view images of", create: "create", update: "change", delete: "delete", statistics: "see statistics about",
  share: "share", download: "download", upload: "upload", asset: "tag", search: "search", merge: "merge", reassign: "reassign",
};
const NOUNS: Record<string, string> = {
  asset: "your photos and videos", album: "your albums", albumAsset: "photos in albums", albumUser: "album sharing",
  person: "people", face: "faces", tag: "tags", memory: "memories", memoryAsset: "photos in memories", map: "the map",
  timeline: "your timeline", library: "external libraries", user: "your profile", sharedLink: "shared links",
  partner: "partners", stack: "stacks", duplicate: "duplicates", activity: "comments and likes", notification: "notifications",
  server: "server information", folder: "folders", archive: "the archive", workflow: "workflows", job: "background jobs",
  adminUser: "all user accounts (admin)", systemConfig: "the server configuration", queue: "job queues", queueJob: "queued jobs",
};

const SPECIAL: Record<string, string> = {
  "asset.read": "See your photos and videos, including metadata (dates, places, camera, people)",
  "asset.view": "Load thumbnails and previews of your photos",
  "asset.download": "Download original files of your photos and videos",
  "asset.delete": "Delete your photos and videos",
  "asset.update": "Change metadata of your photos (favorite, description, date, location…)",
  "album.create": "Create albums",
  "albumAsset.create": "Add photos to albums",
  "albumAsset.delete": "Remove photos from albums (the photos themselves are kept)",
  "memoryAsset.delete": "Remove photos from memories (the photos themselves are kept)",
  "server.statistics": "See server-wide statistics for all users (admin only)",
};

export const SENSITIVE = new Set(["asset.delete", "asset.download", "album.delete", "album.share", "sharedLink.create", "person.merge", "adminUser.read", "systemConfig.read", "partner.create"]);

/**
 * `.delete` permissions that only remove a link and destroy nothing: the photo stays in the library and can be
 * added back. Every other `.delete` counts as sensitive, so new Immich permissions default to the cautious side.
 */
const REVERSIBLE_DELETES = new Set(["albumAsset.delete", "memoryAsset.delete"]);

export function isSensitivePermission(p: string): boolean {
  return SENSITIVE.has(p) || (p.endsWith(".delete") && !REVERSIBLE_DELETES.has(p));
}

export function describePermission(p: string): { permission: string; description: string; sensitive: boolean } {
  let description = SPECIAL[p];
  if (!description) {
    const parts = p.split(".");
    const verb = parts.at(-1)!;
    const noun = parts.slice(0, -1).join(".");
    const v = ACTIONS[verb] ?? verb;
    description = `${v[0]!.toUpperCase()}${v.slice(1)} ${NOUNS[noun] ?? noun}`;
  }
  return { permission: p, description, sensitive: isSensitivePermission(p) };
}
