/**
 * Hand-written subset of Immich v3 API types used by the SDK helpers (see docs/decisions.md D9).
 * For complete typings, `import type { ... } from "@immich/sdk"` in your own app.
 */
export interface ExifInfo {
  make?: string | null; model?: string | null; lensModel?: string | null;
  dateTimeOriginal?: string | null; timeZone?: string | null;
  latitude?: number | null; longitude?: number | null;
  city?: string | null; state?: string | null; country?: string | null;
  description?: string | null; exifImageWidth?: number | null; exifImageHeight?: number | null;
  [k: string]: unknown;
}

export interface Asset {
  id: string;
  type: "IMAGE" | "VIDEO" | "AUDIO" | "OTHER";
  originalFileName: string;
  fileCreatedAt: string;
  localDateTime: string;
  isFavorite: boolean;
  thumbhash: string | null;
  /** Search results can include photos of partners; only the owner may change a photo. Compare with `ctx.user.id`. */
  ownerId?: string;
  /** When the file itself was last changed. Immich uses it as the photo's date when the file has none. */
  fileModifiedAt?: string;
  /** Path on the server. For uploads it follows Immich's storage template; for external libraries it is the user's own folder. */
  originalPath?: string;
  /** Set for photos from an external library. */
  libraryId?: string | null;
  visibility?: "archive" | "timeline" | "hidden" | "locked";
  /** Only filled in when you search with `withExif: true` or get a single asset. */
  exifInfo?: ExifInfo;
  people?: { id: string; name: string }[];
  [k: string]: unknown;
}

/**
 * What `assets.update()` and `assets.updateMany()` can change. Only the fields you pass change.
 * Immich saves the change at once, but recalculates the place name and the timeline date in a background job, so
 * `exifInfo.city`, `localDateTime` and `fileCreatedAt` can stay old for a few seconds.
 */
export interface UpdateAssetParams {
  /** ISO 8601. Include the UTC offset ("2019-07-04T12:30:00+02:00") so Immich stores the time zone too. */
  dateTimeOriginal?: string;
  /** Always pass latitude and longitude together. Immich can't clear a location once it is set. */
  latitude?: number;
  longitude?: number;
  description?: string;
  isFavorite?: boolean;
  /** 1 to 5, -1 (rejected) or null (unrated). */
  rating?: number | null;
  visibility?: "archive" | "timeline" | "hidden" | "locked";
}

export interface UpdateManyAssetsParams extends UpdateAssetParams {
  /** Move every photo's date by this many minutes. Can't be combined with `dateTimeOriginal`. */
  dateTimeRelative?: number;
  /** IANA time zone, e.g. "Europe/Copenhagen". */
  timeZone?: string;
}

/** A place from Immich's built-in place database. */
export interface Place {
  name: string;
  latitude: number;
  longitude: number;
  /** State, region or province. */
  admin1name?: string;
  /** County or district. */
  admin2name?: string;
}

export type AlbumUserRole = "editor" | "viewer";

export interface AlbumUser {
  user: User;
  role: AlbumUserRole;
}

export interface Album {
  id: string;
  albumName: string;
  description: string;
  assetCount: number;
  albumThumbnailAssetId: string | null;
  createdAt: string;
  /** Changes when the album's name, description, cover or photos change. */
  updatedAt: string;
  ownerId: string;
  owner: User;
  /** People the album is shared with (the owner is not listed). Use `albumRole()` to tell whether the current user can edit. */
  albumUsers: AlbumUser[];
  shared: boolean;
  hasSharedLink: boolean;
  isActivityEnabled?: boolean;
  order?: "asc" | "desc";
  /** Date of the oldest and newest photo; missing when the album is empty. */
  startDate?: string;
  endDate?: string;
  [k: string]: unknown;
}

/** Body of PATCH /api/albums/:id. Every field is optional; only the ones you pass change. */
export interface UpdateAlbumParams {
  albumName?: string;
  description?: string;
  /** Cover photo. Must be a photo in the album. */
  albumThumbnailAssetId?: string;
  isActivityEnabled?: boolean;
  order?: "asc" | "desc";
}

export interface SearchResult {
  items: Asset[];
  count: number;
  total: number;
  nextPage: string | null;
}

/** Body of POST /api/search/smart (legacy paginated shape). */
export interface SmartSearchParams {
  query?: string;
  queryAssetId?: string;
  language?: string;
  page?: number;
  size?: number;
  withExif?: boolean;
  albumIds?: string[];
  personIds?: string[];
  tagIds?: string[];
  city?: string | null;
  state?: string | null;
  country?: string | null;
  make?: string | null;
  model?: string | null;
  type?: "IMAGE" | "VIDEO" | "AUDIO" | "OTHER";
  isFavorite?: boolean;
  isNotInAlbum?: boolean;
  rating?: number | null;
  takenAfter?: string;
  takenBefore?: string;
  visibility?: "archive" | "timeline" | "hidden" | "locked";
}

export interface MetadataSearchParams extends Omit<SmartSearchParams, "query" | "queryAssetId" | "language"> {
  originalFileName?: string;
  description?: string;
  order?: "asc" | "desc";
  /** Fill in `people` on every result. */
  withPeople?: boolean;
  [k: string]: unknown;
}

export interface Person {
  id: string;
  name: string;
  birthDate: string | null;
  thumbnailPath: string;
  isHidden: boolean;
  [k: string]: unknown;
}

export interface User {
  id: string;
  email: string;
  name: string;
  isAdmin?: boolean;
  [k: string]: unknown;
}

export interface ServerVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease?: string | null;
  featureLevel?: number;
}

export interface BulkIdResult {
  id: string;
  success: boolean;
  error?: string;
}

export type ThumbnailSize = "thumbnail" | "preview" | "fullsize";
