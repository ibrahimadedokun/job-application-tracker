import http from "node:http";
import { createApi } from "./api.mjs";
import { demoGenerate } from "./demo.mjs";
const demo = process.env.DEMO_AI !== "false";
const api = createApi(demo ? { generate: demoGenerate } : {});
const server = http.createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.url === "/config.json") {
    res.end(JSON.stringify({ local: true, demo }));
    return;
  }
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.byteLength;
      chunks.push(chunk);
      if (size > 90000) {
        res.writeHead(413);
        res.end(JSON.stringify({ error: "Request too large." }));
        return;
      }
    }
    const raw = Buffer.concat(chunks);
    const path = req.url.split("?")[0];
    const webhook = path === "/api/billing/webhook";
    const result = await api({
      method: req.method,
      path,
      raw,
      signature: req.headers["stripe-signature"],
      body: !webhook && raw.length ? JSON.parse(raw.toString("utf8")) : null,
      user: "local-developer",
    });
    res.writeHead(result.status);
    res.end(result.status === 204 ? "" : JSON.stringify(result.body));
  } catch {
    res.writeHead(400);
    res.end(JSON.stringify({ error: "Invalid JSON request." }));
  }
});
server.listen(3001, "127.0.0.1", () =>
  console.log(
    "Local API on port 3001. Development identity only; do not expose publicly. AI requires AWS credentials and BEDROCK_MODEL_ID.",
  ),
);
