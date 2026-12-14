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

export interface Album {
  id: string;
  albumName: string;
  description: string;
  assetCount: number;
  albumThumbnailAssetId: string | null;
  createdAt: string;
  [k: string]: unknown;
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
