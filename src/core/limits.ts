/** Shared wire limits. Browser-safe: deliberately independent of schema/Zod. */
export const INGEST_LIMITS = {
  leaves: 5000,
  pathLength: 512,
  /**
   * Characters of paths one request keeps per list. Server-side only: the
   * collector cuts a longer list and marks the request truncated.
   */
  pathChars: 128_000,
  ops: 500,
  indexes: 200,
  gaps: 200,
  events: 500,
  idLength: 64,
  urlLength: 4096,
  routeLength: 2048,
  queryKeyLength: 1024,
  scenarioLength: 128,
  /** Opt-in request replay (`captureRequests`): URL and body, in characters. */
  replayUrlLength: 8192,
  replayBodyLength: 8192,
  /** Opt-in `captureResponses`: response body kept up to this many characters, cut beyond. */
  replayResponseLength: 32768,
  /** `setGroup`: group types at once, key and name length, names per batch. */
  groupTypes: 5,
  groupKeyLength: 128,
  groupNameLength: 200,
  groupNames: 50,
} as const;

/** A group type: `company`, `tenant`, `database`. */
export const GROUP_TYPE = /^[a-z][a-z0-9_]{0,31}$/;
