import test, { after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
process.env.NODE_ENV = "test";
process.env.DATABASE_PATH = ":memory:";
delete process.env.VERCEL;
process.env.APP_URL = "https://shop.example.test";
process.env.CRON_SECRET = "test-notification-secret";
delete process.env.TURSO_DATABASE_URL;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.ADMIN_EMAIL;
delete process.env.ADMIN_PASSWORD;
delete process.env.EMAIL_WEBHOOK_URL;
delete process.env.SMS_WEBHOOK_URL;
const tasks: Promise<unknown>[] = [];
// The same request context API used by @vercel/functions in production.
Object.defineProperty(globalThis, Symbol.for("@vercel/request-context"), {
  configurable: true,
  value: {
    get: () => ({
      waitUntil: (promise: Promise<unknown>) => tasks.push(promise),
    }),
  },
});
const { app } = await import("../serverless.js");
const { db, transaction } = await import("../lib/database.js");
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await Promise.all(tasks);
  db.close();
});
test("serverless API preserves paths and rejects unauthorized notification jobs", async () => {
  assert.deepEqual(await (await fetch(`${base}/api/health`)).json(), {
    ok: true,
  });
  assert.ok(
    tasks.length > 0,
    "notification delivery is attached to request lifetime",
  );
  assert.equal((await fetch(`${base}/api/not-found`)).status, 404);
  assert.equal((await fetch(`${base}/api/cron/notifications`)).status, 401);
  assert.equal(
    (
      await fetch(`${base}/api/cron/notifications`, {
        headers: { authorization: "Bearer wrong" },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await fetch(`${base}/api/cron/notifications`, {
        headers: { authorization: "Bearer test-notification-secret" },
      })
    ).status,
    200,
  );
});
test("parallel registrations return one account and a conflict", async () => {
  const results = await Promise.all(
    [1, 2].map(() =>
      fetch(`${base}/api/auth/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: process.env.APP_URL!,
        },
        body: JSON.stringify({
          name: "Concurrent buyer",
          email: "parallel@example.test",
          password: "unique-password-123",
        }),
      }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
});
test("async transactions roll back and isolate simultaneous writes", async () => {
  await db.exec(
    "CREATE TABLE transaction_test (id INTEGER PRIMARY KEY, value INTEGER NOT NULL)",
  );
  await db.prepare("INSERT INTO transaction_test VALUES (1,0)").run();
  await assert.rejects(
    transaction(async () => {
      await db
        .prepare("UPDATE transaction_test SET value = 99 WHERE id = 1")
        .run();
      throw new Error("rollback");
    }),
    /rollback/,
  );
  await Promise.all(
    [1, 2, 3].map(() =>
      transaction(async () => {
        const row = await db
          .prepare("SELECT value FROM transaction_test WHERE id = 1")
          .get();
        await db
          .prepare("UPDATE transaction_test SET value = ? WHERE id = 1")
          .run(Number(row!.value) + 1);
      }),
    ),
  );
  assert.equal(
    (await db.prepare("SELECT value FROM transaction_test WHERE id = 1").get())!
      .value,
    3,
  );
});
