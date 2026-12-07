import test from "node:test";
import assert from "node:assert/strict";
import { createFoundryGenerator } from "../server/foundry.mjs";
import { createApi } from "../server/application.mjs";
import { makeJob, promptFor } from "../server/core.mjs";

const output = {
  cv: "Alex Example builds accessible JavaScript applications.",
  coverLetter:
    "I would welcome the opportunity to build accessible applications.",
  changes: ["Highlighted relevant experience"],
  missingKeywords: [],
};
const source = { cv: output.cv, coverLetter: "", consent: true };
const job = makeJob({
  company: "Example",
  role: "Engineer",
  description:
    "Build accessible JavaScript applications and collaborate on code reviews.",
});

test("Foundry sends isolated structured inference with bounded cost and no SDK retries", async () => {
  let calls = 0;
  const generate = createFoundryGenerator({
    model: "tailoring",
    timeoutMs: 75000,
    maxOutputTokens: 7500,
    client: {
      responses: {
        async create(body, options) {
          calls++;
          assert.equal(body.model, "tailoring");
          assert.equal(
            body.instructions,
            promptFor(job, source).system[0].text,
          );
          assert.equal(
            body.input,
            promptFor(job, source).messages[0].content[0].text,
          );
          assert.equal(body.store, false);
          assert.equal(body.max_output_tokens, 7500);
          assert.equal(body.text.format.type, "json_schema");
          assert.equal(body.text.format.strict, true);
          assert.equal(body.text.format.schema.additionalProperties, false);
          assert.equal(body.tools, undefined);
          assert.equal(body.previous_response_id, undefined);
          assert.equal(options.maxRetries, 0);
          assert.ok(options.signal instanceof AbortSignal);
          return { status: "completed", output_text: JSON.stringify(output) };
        },
      },
    },
  });
  assert.deepEqual(await generate(job, source), output);
  assert.equal(calls, 1);
});

test("Foundry failures preserve records, return useful status and omit candidate text from logs", async () => {
  const cases = [
    [{ name: "APIConnectionTimeoutError" }, 504, "timeout"],
    [{ status: 429 }, 429, "throttled"],
    [{ status: 403 }, 503, "provider_error"],
    [
      {
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
      },
      502,
      "output_limit",
    ],
    [
      { status: "completed", output_text: "private candidate text" },
      502,
      "invalid_json",
    ],
    [
      {
        status: "completed",
        output_text: JSON.stringify({
          ...output,
          missingKeywords: ["private candidate text".repeat(10)],
        }),
      },
      502,
      "invalid_fields",
    ],
    [{ status: "completed", output_text: "" }, 502, "invalid_json"],
  ];
  for (const [reply, expected, category] of cases) {
    let writes = 0,
      calls = 0;
    const logs = [];
    const generate = createFoundryGenerator({
      logger: { warn: (line) => logs.push(JSON.parse(line)) },
      client: {
        responses: {
          async create() {
            calls++;
            if (reply.name || typeof reply.status === "number")
              throw Object.assign(new Error("private candidate text"), reply);
            return reply;
          },
        },
      },
    });
    const api = createApi({
      generate,
      store: { get: async () => job, put: async () => writes++ },
    });
    const response = await api({
      method: "POST",
      path: `/api/jobs/${job.id}/tailor`,
      body: source,
      user: "fictional",
    });
    assert.equal(response.status, expected);
    assert.equal(writes, 0);
    assert.equal(calls, 1);
    assert.equal(logs[0].category, category);
    assert.ok(!JSON.stringify(logs).includes("private candidate text"));
    assert.ok(!JSON.stringify(response).includes("private candidate text"));
  }
});

test("Foundry rejects unsafe configuration before invoking a provider", () => {
  const client = { responses: {} };
  for (const timeoutMs of [0, 120000, NaN, "invalid"])
    assert.throws(() => createFoundryGenerator({ client, timeoutMs }));
  for (const maxOutputTokens of [0, 20000, 1.5])
    assert.throws(() => createFoundryGenerator({ client, maxOutputTokens }));
});

test("Foundry normalizes double-escaped document line breaks before saving while preserving sources", async () => {
  const original = {
    ...source,
    cv: String.raw`Original CV with literal \n notation and factual JavaScript experience.`,
  };
  const cv = String.raw`Alex Example\r\n\r\nExperience\nBuilds accessible applications. Path C:\tools\cv.txt and literal \t.`;
  const letter = "Dear team,\n\nI build accessible applications.\r\nThank you.";
  let saved;
  const generate = createFoundryGenerator({
    client: {
      responses: {
        create: async () => ({
          status: "completed",
          output_text: JSON.stringify({ ...output, cv, coverLetter: letter }),
        }),
      },
    },
  });
  const api = createApi({
    generate,
    store: {
      get: async () => job,
      put: async (_user, record) => {
        saved = record;
      },
    },
  });
  const response = await api({
    method: "POST",
    path: `/api/jobs/${job.id}/tailor`,
    body: original,
    user: "fictional",
  });
  assert.equal(response.status, 201);
  assert.equal(
    saved.versions[0].cv,
    "Alex Example\n\nExperience\nBuilds accessible applications. Path C:\\tools\\cv.txt and literal \\t.",
  );
  assert.equal(
    saved.versions[0].coverLetter,
    "Dear team,\n\nI build accessible applications.\nThank you.",
  );
  assert.equal(saved.versions[0].source.cv, original.cv);
  assert.equal(saved.versions[0].source.coverLetter, original.coverLetter);
});
