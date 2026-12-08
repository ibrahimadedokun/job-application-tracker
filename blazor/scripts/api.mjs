import http from "node:http";
import { createApi } from "../../server/api.mjs";
import { demoGenerate } from "../../server/demo.mjs";

const demo = process.env.DEMO_AI !== "false";
const api = createApi(demo ? { generate: demoGenerate } : {});
const server = http.createServer(async (request, response) => {
  response.setHeader("Content-Type", "application/json");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.url === "/config.json")
    return response.end(JSON.stringify({ local: true, demo }));
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.byteLength;
      chunks.push(chunk);
      if (size > 90000) {
        response.writeHead(413);
        return response.end(JSON.stringify({ error: "Request too large." }));
      }
    }
    const raw = Buffer.concat(chunks);
    const path = request.url.split("?")[0];
    const webhook = path === "/api/billing/webhook";
    const result = await api({
      method: request.method,
      path,
      raw,
      signature: request.headers["stripe-signature"],
      body: !webhook && raw.length ? JSON.parse(raw.toString("utf8")) : null,
      user: "local-developer",
    });
    response.writeHead(result.status);
    response.end(result.status === 204 ? "" : JSON.stringify(result.body));
  } catch {
    response.writeHead(400);
    response.end(JSON.stringify({ error: "Invalid JSON request." }));
  }
});
server.listen(Number(process.env.BLAZOR_API_PORT || 3002), "127.0.0.1", () =>
  console.log("Blazor development API ready (loopback only)."),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => server.close(() => process.exit(0)));
