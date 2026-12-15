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
  exifInfo?: ExifInfo;
  people?: { id: string; name: string }[];
  [k: string]: unknown;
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
