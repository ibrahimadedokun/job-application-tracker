import { createAuthenticate } from "./auth.mjs";
export function createAzureHttpHandler({
  authenticate = createAuthenticate(),
  api,
}) {
  return async (request, context) => {
    const path = new URL(request.url).pathname;
    const headers = {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    };
    const respond = (status, body) => ({
      status,
      headers,
      body: status === 204 ? "" : JSON.stringify(body),
    });
    // Never trust x-ms-client-principal: this Function App is directly reachable.
    const identity = await authenticate(request.headers.get("authorization"), {
      details: true,
      proof:
        path === "/api/account/closure"
          ? request.headers.get("x-folio-sign-in-proof")
          : undefined,
    });
    const user = typeof identity === "string" ? identity : identity?.user;
    if (!user)
      return respond(401, {
        error: "Sign in to access your private workspace.",
      });
    let body = null;
    try {
      const chunks = [];
      let size = 0;
      if (request.body) {
        for await (const chunk of request.body) {
          size += chunk.byteLength;
          if (size > 90000)
            return respond(413, { error: "Request too large." });
          chunks.push(Buffer.from(chunk));
        }
      }
      const raw = Buffer.concat(chunks).toString("utf8");
      body = raw ? JSON.parse(raw) : null;
    } catch {
      return respond(400, { error: "Invalid JSON request." });
    }
    const result = await api({
      method: request.method,
      path,
      body,
      requestId: context?.invocationId,
      log: context ? (message) => context.info(message) : undefined,
      user,
      authTime: identity?.authTime,
    });
    return respond(result.status, result.body);
  };
}
