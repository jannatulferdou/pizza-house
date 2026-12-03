import type { IncomingMessage, ServerResponse } from "node:http";

// Vercel entry point when the project's Root Directory is backend.
let ready: Promise<typeof import("../src/serverless.js")> | undefined;
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  ready ??= import("../src/serverless.js").catch((error) => {
    ready = undefined;
    throw error;
  });
  const { app } = await ready;
  app(req, res);
}
