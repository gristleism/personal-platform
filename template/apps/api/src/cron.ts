import { pruneErrorsStatement } from "@platform/api";
import type { Bindings } from "./env";

// The 5-minute maintenance tick (cron "*/5 * * * *"): prunes old error_log rows. Add the app's periodic work here.
export async function handleScheduled(_controller: ScheduledController, env: Bindings): Promise<void> {
  await env.DB.batch([pruneErrorsStatement(env.DB, Date.now())]);
}
