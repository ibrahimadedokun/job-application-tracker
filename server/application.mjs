import { randomUUID } from "node:crypto";
import {
  makeJob,
  updateJob,
  sourceSchema,
  resultSchema,
  profileSchema,
} from "./core.mjs";
import { observeRequest } from "./telemetry.mjs";

const profileId = "profile";
const jobRoute = /^\/api\/jobs\/([0-9a-f-]{36})(\/tailor)?$/;
const publicProfile = (record) =>
  record
    ? { displayName: record.displayName, headline: record.headline }
    : null;

export function createApi({ store, generate, accounts, billing } = {}) {
  return observeRequest(async function api(
    { method, path, body, user, authTime, raw, signature },
    span,
  ) {
    const response = (status, data) => ({ status, body: data });
    if (path === "/api/billing/webhook") {
      if (!billing || method !== "POST")
        return response(404, { error: "Not found." });
      try {
        await billing.webhook(raw, signature);
        return response(200, { received: true });
      } catch (error) {
        return response(error.status || 500, {
          error: error.status
            ? error.message
            : "Unable to process Stripe event.",
        });
      }
    }
    if (!user)
      return response(401, {
        error: "Sign in to access your private workspace.",
      });
    try {
      if (path === "/api/account/closure") {
        const recentSignIn =
          Boolean(authTime) &&
          Number.isFinite(Number(authTime)) &&
          Date.now() / 1000 - Number(authTime) <= 300 &&
          Number(authTime) - Date.now() / 1000 <= 30;
        if (method === "GET") {
          const state = accounts && (await accounts.read(user));
          return response(200, {
            enabled: Boolean(accounts),
            pending: ["closing", "erasing", "closed"].includes(state?.phase),
            recentSignIn,
          });
        }
        if (!accounts)
          return response(404, { error: "Account closure is unavailable." });
        if (method !== "POST")
          return response(405, { error: "Method not allowed." });
        if (!recentSignIn)
          return response(403, {
            error: "Sign in again before requesting closure.",
          });
        if (body?.confirmation !== "DELETE")
          return response(400, {
            error: "Type DELETE to confirm account closure.",
          });
        await billing?.beforeClosure(user);
        await accounts.request(user);
        return response(202, { pending: true });
      }
      if (accounts && !(await accounts.access(user)))
        return response(410, { error: "This account is closing or closed." });
      if (Buffer.byteLength(JSON.stringify(body || {})) > 90000)
        return response(413, { error: "Request too large." });
      if (path === "/api/billing" || path.startsWith("/api/billing/")) {
        if (!billing && path === "/api/billing" && method === "GET")
          return response(200, { enabled: false });
        if (!billing)
          return response(404, { error: "Billing is unavailable." });
        return response(200, await billing.route({ method, path, body, user }));
      }
      if (path === "/api/profile") {
        if (!["GET", "PATCH", "DELETE"].includes(method))
          return response(405, { error: "Method not allowed." });
        if (method === "DELETE") {
          await span("storage.delete", () => store.remove(user, profileId));
          return response(204, null);
        }
        const current = await span("storage.read", () =>
          store.get(user, profileId),
        );
        if (method === "GET") return response(200, publicProfile(current));
        const profile = profileSchema.parse(body);
        await span("storage.write", () =>
          store.put(
            user,
            { id: profileId, revision: randomUUID(), ...profile },
            current?.revision,
          ),
        );
        return response(200, profile);
      }
      if (path === "/api/jobs" && method === "GET")
        return response(
          200,
          await span("storage.list", () => store.list(user)),
        );
      if (path === "/api/export" && method === "GET")
        return response(200, {
          exportedAt: new Date().toISOString(),
          profile: publicProfile(
            await span("storage.read", () => store.get(user, profileId)),
          ),
          applications: await span("storage.list", () => store.list(user)),
        });
      if (path === "/api/jobs" && method === "POST") {
        const job = makeJob(body);
        await span("storage.write", () => store.put(user, job));
        return response(201, job);
      }
      const match = path.match(jobRoute);
      if (!match) return response(404, { error: "Not found." });
      const [, id, tailor] = match;
      const job = await span("storage.read", () => store.get(user, id));
      if (!job) return response(404, { error: "Application not found." });
      if (tailor && method === "POST") {
        const source = sourceSchema.parse(body);
        if (job.description.length < 60)
          return response(400, {
            error: "Add a job description of at least 60 characters first.",
          });
        if (job.versions.length >= 8)
          return response(400, {
            error:
              "Eight versions are retained per application. Create a new application for further drafts.",
          });
        // Keep records below the shared storage cap, including DynamoDB's 400KB limit.
        if (
          Buffer.byteLength(JSON.stringify(job)) +
            Buffer.byteLength(JSON.stringify(source)) +
            50000 >
          340000
        )
          return response(400, {
            error:
              "Document storage limit reached for this application. Export your records before deleting it.",
          });
        const release = await billing?.reserve(user);
        let saved = false;
        try {
          const output = await span("model.generate", () =>
            generate(job, source),
          );
          const parsed = resultSchema.safeParse(output);
          if (!parsed.success)
            return response(502, {
              error:
                "The AI returned an invalid document. No version was saved.",
            });
          const generated = parsed.data;
          const version = {
            id: randomUUID(),
            createdAt: new Date().toISOString(),
            source: { cv: source.cv, coverLetter: source.coverLetter },
            ...generated,
          };
          const updated = {
            ...job,
            versions: [...job.versions, version],
            revision: randomUUID(),
            updatedAt: new Date().toISOString(),
          };
          if (Buffer.byteLength(JSON.stringify(updated)) > 350000)
            return response(400, {
              error:
                "Generated documents exceed the storage limit. Shorten your source documents and try again.",
            });
          await span("storage.write", () =>
            store.put(user, updated, job.revision),
          );
          saved = true;
          return response(201, updated);
        } finally {
          if (!saved && release) await span("billing.release", release);
        }
      }
      if (!tailor && method === "PATCH") {
        const updated = updateJob(job, body);
        await span("storage.write", () =>
          store.put(user, updated, job.revision),
        );
        return response(200, updated);
      }
      if (!tailor && method === "DELETE") {
        await span("storage.delete", () => store.remove(user, id));
        return response(204, null);
      }
      return response(405, { error: "Method not allowed." });
    } catch (e) {
      if (e.name === "ZodError")
        return response(400, {
          error: e.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; "),
        });
      if (e.name === "ConditionalCheckFailedException")
        return response(409, {
          error:
            "This application changed in another session. Refresh and retry.",
        });
      if (e.name === "AccessDeniedException")
        return response(503, {
          error:
            "Bedrock access is unavailable. Check the model access and region configuration.",
        });
      if (e.name === "ThrottlingException")
        return response(429, {
          error: "AI service is busy. Please wait and try again.",
        });
      if (
        e.name === "AbortError" ||
        e.name === "TimeoutError" ||
        e.name === "ModelTimeoutException"
      )
        return response(504, {
          error:
            "AI generation timed out. No version was saved. Try a shorter document or a faster model.",
        });
      return response(e.status || 500, {
        error: e.status
          ? e.message
          : "Unable to complete this request. Please try again.",
      });
    }
  });
}
