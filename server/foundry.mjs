import { AIProjectClient } from "@azure/ai-projects";
import { ManagedIdentityCredential } from "@azure/identity";
import { promptFor, resultSchema } from "./core.mjs";

function boundedInteger(value, fallback, minimum, maximum) {
  const number = Number(value ?? fallback);
  if (!Number.isInteger(number) || number < minimum || number > maximum)
    throw new Error("Invalid Foundry timeout or output-token configuration.");
  return number;
}

export function createFoundryGenerator({
  client,
  endpoint = process.env.FOUNDRY_PROJECT_ENDPOINT,
  model = process.env.FOUNDRY_MODEL_DEPLOYMENT || "tailoring",
  timeoutMs = process.env.FOUNDRY_TIMEOUT_MS,
  maxOutputTokens = process.env.FOUNDRY_MAX_OUTPUT_TOKENS,
  logger = console,
} = {}) {
  timeoutMs = boundedInteger(timeoutMs, 75000, 5000, 100000);
  maxOutputTokens = boundedInteger(maxOutputTokens, 7500, 1000, 16000);
  if (!client) {
    if (!endpoint) throw new Error("FOUNDRY_PROJECT_ENDPOINT is required.");
    // Use the assigned Function identity, without falling back to developer credentials.
    client = new AIProjectClient(
      endpoint,
      new ManagedIdentityCredential({ clientId: process.env.AZURE_CLIENT_ID }),
    ).getOpenAIClient({ maxRetries: 0, timeout: timeoutMs });
  }
  return async (job, source) => {
    const prompt = promptFor(job, source);
    const started = performance.now();
    const diagnostic = (category, requestId, issues) =>
      logger.warn(
        JSON.stringify({
          service: "folio-ai",
          event: "ai_failure",
          provider: "foundry",
          category,
          requestId,
          issues,
          durationMs: Math.round(performance.now() - started),
        }),
      );
    let result;
    try {
      result = await client.responses.create(
        {
          model,
          instructions: prompt.system[0].text,
          input: prompt.messages[0].content[0].text,
          store: false,
          max_output_tokens: maxOutputTokens,
          text: {
            format: {
              type: "json_schema",
              name: "tailored_documents",
              strict: true,
              schema: {
                type: "object",
                properties: {
                  cv: { type: "string" },
                  coverLetter: { type: "string" },
                  changes: { type: "array", items: { type: "string" } },
                  missingKeywords: { type: "array", items: { type: "string" } },
                },
                required: ["cv", "coverLetter", "changes", "missingKeywords"],
                additionalProperties: false,
              },
            },
          },
        },
        { signal: AbortSignal.timeout(timeoutMs), maxRetries: 0 },
      );
    } catch (error) {
      const timedOut = [
        "AbortError",
        "TimeoutError",
        "APIConnectionTimeoutError",
        "APIUserAbortError",
      ].includes(error.name);
      const throttled = error.status === 429;
      diagnostic(
        timedOut ? "timeout" : throttled ? "throttled" : "provider_error",
        error.request_id,
      );
      throw Object.assign(
        new Error(
          timedOut
            ? "AI generation timed out. No version was saved. Try a shorter document."
            : throttled
              ? "AI service is busy or its quota is exhausted. Wait and try again."
              : "Foundry tailoring is unavailable. Check model deployment, permissions and quota.",
        ),
        { status: timedOut ? 504 : throttled ? 429 : 503 },
      );
    }
    if (result.status !== "completed") {
      const truncated =
        result.incomplete_details?.reason === "max_output_tokens";
      diagnostic(truncated ? "output_limit" : "incomplete", result._request_id);
      throw Object.assign(
        new Error(
          truncated
            ? "The AI response reached its output limit. Shorten the source documents; no version was saved."
            : "The AI could not complete the documents. No version was saved.",
        ),
        { status: 502 },
      );
    }
    let document;
    try {
      document = JSON.parse(result.output_text);
    } catch {
      diagnostic("invalid_json", result._request_id);
      throw Object.assign(
        new Error(
          "The AI returned an invalid document. No version was saved. Please try again.",
        ),
        { status: 502 },
      );
    }
    // Some model responses double-escape line breaks inside otherwise valid JSON.
    // Decode only document line separators, never arbitrary JSON escapes or sources.
    for (const field of ["cv", "coverLetter"])
      if (typeof document?.[field] === "string")
        document[field] = document[field]
          .replace(/\\r\\n|\\n|\\r/g, "\n")
          .replace(/\r\n?/g, "\n");
    const parsed = resultSchema.safeParse(document);
    if (!parsed.success) {
      diagnostic(
        "invalid_fields",
        result._request_id,
        parsed.error.issues.map((issue) => ({
          field: issue.path[0],
          code: issue.code,
        })),
      );
      throw Object.assign(
        new Error(
          "The AI returned an invalid document. No version was saved. Please try again.",
        ),
        { status: 502 },
      );
    }
    return parsed.data;
  };
}
