import { createBodyLimits, JSON_BODY_LIMIT } from "@platform/api";

/**
 * Request body limits for /v1/*: 1 MB for JSON routes (413 `payload_too_large`). Add a rule per bulk or
 * upload route, e.g. `{ method: "PUT", path: /^\/v1\/media\//, maxSize: 100 * MB, requireLength: true }`.
 */
export const limitBodies = createBodyLimits({
  defaultMaxSize: JSON_BODY_LIMIT,
  rules: [],
});
