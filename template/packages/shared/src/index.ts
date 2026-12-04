/**
 * The app's API contract (zod). The platform's own endpoints (health, telemetry, errors, Sign in with
 * Apple, pairing) come from @platform/contracts and are re-exported here, so the app imports one place.
 * Add the app's schemas in their own files and export them below. Change the contract here first.
 */
import { z } from "zod";

export * from "@platform/contracts";

/** GET /v1/me: who the calling token is (apps/api/src/routes/me.ts). */
export const MeResponse = z.object({
  kind: z.enum(["device", "service", "setup"]),
  tokenId: z.string().nullable(),
  environment: z.string(),
});
export type MeResponse = z.infer<typeof MeResponse>;
