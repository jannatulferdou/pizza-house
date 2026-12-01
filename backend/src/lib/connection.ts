import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient, type InValue, type Transaction } from "@libsql/client";

const remote = process.env.TURSO_DATABASE_URL;
if (process.env.VERCEL && (!remote || !process.env.TURSO_AUTH_TOKEN)) {
  throw new Error("Vercel requires TURSO_DATABASE_URL and TURSO_AUTH_TOKEN.");
}
if (remote && !/^(libsql|https):\/\//.test(remote)) {
  throw new Error("TURSO_DATABASE_URL must use libsql:// or https://.");
}
const path =
  process.env.DATABASE_PATH ||
  fileURLToPath(new URL("../../../data/pizza-house.sqlite", import.meta.url));
if (!remote && path !== ":memory:")
  mkdirSync(dirname(resolve(path)), { recursive: true });
const client = createClient({
  url:
    remote ||
    (path === ":memory:" ? "file::memory:" : pathToFileURL(resolve(path)).href),
  authToken: remote ? process.env.TURSO_AUTH_TOKEN : undefined,
});
if (!remote) {
  await client.executeMultiple("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
}
const context = new AsyncLocalStorage<Transaction>();
// Serialize local connection access so another request cannot observe an open
// transaction. Remote write transactions also lock across serverless instances.
let pending: Promise<unknown> = Promise.resolve();
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const result = pending.then(work);
  pending = result.catch(() => {});
  return result;
}
function execute(sql: string, args: InValue[]) {
  const tx = context.getStore();
  return tx
    ? tx.execute({ sql, args })
    : exclusive(() => client.execute({ sql, args }));
}
export const db = {
  prepare(sql: string) {
    return {
      async get(...args: InValue[]) {
        return (await execute(sql, args)).rows[0];
      },
      async all(...args: InValue[]) {
        return (await execute(sql, args)).rows;
      },
      async run(...args: InValue[]) {
        const result = await execute(sql, args);
        return { changes: result.rowsAffected };
      },
    };
  },
  async exec(sql: string) {
    const tx = context.getStore();
    if (tx) await tx.executeMultiple(sql);
    else await exclusive(() => client.executeMultiple(sql));
  },
  async batch(statements: { sql: string; args: InValue[] }[]) {
    const tx = context.getStore();
    if (tx) await tx.batch(statements);
    else await exclusive(() => client.batch(statements, "write"));
  },
  close() {
    client.close();
  },
};
export async function transaction<T>(work: () => T | Promise<T>): Promise<T> {
  if (context.getStore()) return work();
  return exclusive(async () => {
    const tx = await client.transaction("write");
    try {
      const result = await context.run(tx, work);
      await tx.commit();
      return result;
    } catch (error) {
      await tx.rollback();
      throw error;
    } finally {
      tx.close();
    }
  });
}
