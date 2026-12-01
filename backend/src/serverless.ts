import { waitUntil } from "@vercel/functions";
import { timingSafeEqual } from "node:crypto";
import express from "express";

if (!process.env.APP_URL?.startsWith("https://")) {
  throw new Error("Vercel requires APP_URL with the public HTTPS site origin.");
}
process.env.TRUST_PROXY ??= "1";
const { app: api } = await import("./app.js");
const { bootstrapAdmin } = await import("./modules/auth/auth.js");
const { flushNotifications } = await import("./lib/notifications.js");
await bootstrapAdmin();

export const app = express();
app.disable("x-powered-by");
app.get("/api/cron/notifications", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const expected = Buffer.from(`Bearer ${process.env.CRON_SECRET || ""}`);
  const actual = Buffer.from(req.headers.authorization || "");
  if (
    !process.env.CRON_SECRET ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  ) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  await flushNotifications();
  res.json({ ok: true });
});
app.use((req, res, next) => {
  // Register before the response ends; waitUntil keeps the invocation alive.
  // Also retry on reads, so pending delivery does not require a new order.
  const finished = new Promise<void>((resolve) => {
    res.once("finish", resolve);
    res.once("close", resolve);
  });
  waitUntil(
    finished
      .then(() => flushNotifications())
      .catch(() => {
        console.error("Notification worker failed");
      }),
  );
  next();
});
app.use(api);
