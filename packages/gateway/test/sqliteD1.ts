/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

/**
 * The subset of D1 the kit uses (prepare/bind/first/all/run, batch as one
 * transaction), over Node's built-in SQLite (Node 22.13+), with the platform's
 * migrations applied. Lets the package test its SQL without workerd; the app's
 * own tests run the same routes against real D1.
 */
export function sqliteD1(): { db: D1Database; sql: DatabaseSync } {
  const sql = new DatabaseSync(":memory:");
  const dir = join(import.meta.dirname, "..", "migrations"); // the gateway's own
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) sql.exec(readFileSync(join(dir, f), "utf8"));

  class Stmt {
    constructor(
      readonly query: string,
      readonly values: SQLInputValue[] = [],
    ) {}
    bind(...values: unknown[]) {
      for (const v of values) if (v === undefined) throw new Error("D1_TYPE_ERROR: undefined is not a supported type");
      return new Stmt(this.query, values as SQLInputValue[]);
    }
    rows() {
      return sql.prepare(this.query).all(...this.values) as Record<string, unknown>[];
    }
    async first<T>(col?: string): Promise<T | null> {
      const row = this.rows()[0];
      if (!row) return null;
      return (col ? row[col] : { ...row }) as T;
    }
    async all<T>() {
      return this.result<T>();
    }
    async run<T>() {
      return this.result<T>();
    }
    result<T>() {
      const results = this.rows().map((r) => ({ ...r })) as T[];
      const { c } = sql.prepare("SELECT changes() AS c").get() as { c: number };
      return { success: true, results, meta: { changes: c } };
    }
  }

  const db = {
    prepare: (query: string) => new Stmt(query),
    async batch(stmts: Stmt[]) {
      sql.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.result());
        sql.exec("COMMIT");
        return out;
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return { db: db as unknown as D1Database, sql };
}
