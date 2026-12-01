import type { IncomingMessage, ServerResponse } from "node:http";

// Initialize lazily: build time does not need access to the production database.
let ready: Promise<typeof import("../backend/src/serverless.js")> | undefined;
export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
) {
  ready ??= import("../backend/src/serverless.js").catch((error) => {
    ready = undefined;
    throw error;
  });
  const { app } = await ready;
  app(req, res);
}
