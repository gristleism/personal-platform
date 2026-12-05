import { createEventLog } from "@platform/api";
import { APP_SLUG } from "./appInfo";
import type { Bindings } from "./env";

/**
 * The app's event log (platform `docs/event-log.md`): the append-only `events`
 * table (migration 0007). Write an event in the same `db.batch` as every change
 * a route makes, so agents can see what happened and who did it:
 *
 *   await db.batch([update, events.forRequest(c, { type: "thing.renamed", entity: { type: "thing", id }, payload: { changes } })]);
 *
 * Token mints and revokes, background jobs and MCP write tools are recorded by
 * the platform. `local_date` uses the `TIME_ZONE` var.
 */
export const events = createEventLog<Bindings>({ app: APP_SLUG });
