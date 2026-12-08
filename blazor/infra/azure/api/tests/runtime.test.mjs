import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, SignJWT } from "jose";
import { createAuthenticate, createWorkspaceAuthenticate } from "../auth.mjs";
import { createFederatedCredentials } from "../credentials.mjs";
import { createAzureHttpHandler } from "../http.mjs";
import { createApi } from "../../../../../server/application.mjs";
import { createBedrockGenerator } from "../../../../../server/bedrock.mjs";

test("independent API verifies tenant, client, delegated scope and token signature", async () => {
  const tenantId = "11111111-1111-4111-8111-111111111111";
  const clientId = "22222222-2222-4222-8222-222222222222";
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const authenticate = createAuthenticate({
    tenantId,
    clientId,
    keySet: publicKey,
  });
  const token = async (patch = {}) =>
    new SignJWT({
      oid: "user-one",
      tid: tenantId,
      scp: "access_as_user",
      azp: clientId,
      ...patch,
    })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(`https://login.microsoftonline.com/${tenantId}/v2.0`)
      .setAudience(clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
  assert.equal(
    await authenticate(`Bearer ${await token()}`),
    `${tenantId}:user-one`,
  );
  assert.equal(
    await authenticate(`Bearer ${await token({ scp: "other_scope" })}`),
    null,
  );
  assert.equal(
    await authenticate(`Bearer ${await token({ azp: "another-client" })}`),
    null,
  );
  assert.equal(await authenticate("Bearer fake"), null);
  const handler = createAzureHttpHandler({
    authenticate,
    api: () => {
      throw new Error("Must not run anonymously");
    },
  });
  assert.equal(
    (await handler(new Request("https://example.test/api/jobs"))).status,
    401,
  );
});
test("managed identity federation caches temporary STS credentials and binds the dedicated role", async () => {
  let calls = 0;
  const credentials = createFederatedCredentials({
    roleArn: "arn:aws:iam::123456789012:role/blazor-bedrock",
    scope: "api://blazor-test/.default",
    identity: {
      async getToken(scope) {
        assert.equal(scope, "api://blazor-test/.default");
        return { token: "fictional-managed-identity-token" };
      },
    },
    sts: {
      async send(command) {
        calls++;
        assert.equal(
          command.input.RoleArn,
          "arn:aws:iam::123456789012:role/blazor-bedrock",
        );
        assert.equal(
          command.input.WebIdentityToken,
          "fictional-managed-identity-token",
        );
        return {
          Credentials: {
            AccessKeyId: "fictional-id",
            SecretAccessKey: "fictional-secret",
            SessionToken: "fictional-session",
            Expiration: new Date(Date.now() + 3600000),
          },
        };
      },
    },
  });
  await Promise.all([credentials(), credentials(), credentials()]);
  await credentials();
  assert.equal(calls, 1);
});
test("standalone application requires consent and retains validated Bedrock versions", async () => {
  const records = new Map();
  const output = {
    cv: "Alex built accessible JavaScript applications with a collaborative engineering team.",
    coverLetter:
      "Dear hiring team, I would welcome the opportunity to discuss my JavaScript experience.",
    changes: ["Clarified relevant experience"],
    missingKeywords: [],
  };
  const generate = createBedrockGenerator({
    modelId: "amazon.nova-micro-v1:0",
    client: {
      async send(command) {
        assert.equal(command.input.modelId, "amazon.nova-micro-v1:0");
        assert.ok(command.input.system[0].text.includes("Never invent"));
        return {
          output: { message: { content: [{ text: JSON.stringify(output) }] } },
        };
      },
    },
  });
  const api = createApi({
    generate,
    store: {
      async list(user) {
        return [...records.values()]
          .filter((record) => record.user === user)
          .map((record) => record.job);
      },
      async get(user, id) {
        return records.get(`${user}/${id}`)?.job;
      },
      async put(user, job) {
        records.set(`${user}/${job.id}`, { user, job });
      },
      async remove(user, id) {
        records.delete(`${user}/${id}`);
      },
    },
  });
  const created = await api({
    method: "POST",
    path: "/api/jobs",
    user: "one",
    body: {
      company: "Fictional Co",
      role: "Engineer",
      description:
        "Build accessible JavaScript applications with a collaborative team and careful testing practices.",
    },
  });
  assert.equal(created.status, 201);
  const path = `/api/jobs/${created.body.id}/tailor`;
  const source = {
    cv: "Alex built accessible JavaScript applications and collaborated with an engineering team.",
    coverLetter: "",
    consent: false,
  };
  assert.equal(
    (await api({ method: "POST", path, user: "one", body: source })).status,
    400,
  );
  const tailored = await api({
    method: "POST",
    path,
    user: "one",
    body: { ...source, consent: true },
  });
  assert.equal(tailored.status, 201);
  assert.equal(tailored.body.versions[0].source.cv, source.cv);
  assert.equal(tailored.body.versions[0].cv, output.cv);
  assert.deepEqual(
    (await api({ method: "GET", path: "/api/jobs", user: "two" })).body,
    [],
  );
});

test("external and directory accounts require their own issuer, app and signing keys", async () => {
  const directory = {
    host: "login.microsoftonline.com",
    tenantId: "11111111-1111-4111-8111-111111111111",
    clientId: "22222222-2222-4222-8222-222222222222",
  };
  const external = {
    host: "folio-customers.ciamlogin.com",
    tenantId: "33333333-3333-4333-8333-333333333333",
    clientId: "44444444-4444-4444-8444-444444444444",
  };
  const keys = await Promise.all([
    generateKeyPair("RS256"),
    generateKeyPair("RS256"),
  ]);
  const authenticate = createWorkspaceAuthenticate({
    directory: { ...directory, keySet: keys[0].publicKey },
    external: { ...external, keySet: keys[1].publicKey },
  });
  const token = async (identity, key, patch = {}) =>
    "Bearer " +
    (await new SignJWT({
      oid: "same-id",
      tid: identity.tenantId,
      scp: "access_as_user",
      azp: identity.clientId,
      ...patch,
    })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(
        `https://${identity === external ? identity.tenantId + ".ciamlogin.com" : identity.host}/${identity.tenantId}/v2.0`,
      )
      .setAudience(identity.clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(key));

  assert.equal(
    await authenticate(await token(directory, keys[0].privateKey)),
    `${directory.tenantId}:same-id`,
  );
  assert.equal(
    await authenticate(await token(external, keys[1].privateKey)),
    `${external.tenantId}:same-id`,
  );
  assert.equal(
    await authenticate(await token(external, keys[0].privateKey)),
    null,
  );
  assert.equal(
    await authenticate(
      await token(external, keys[1].privateKey, { tid: directory.tenantId }),
    ),
    null,
  );
  assert.equal(
    await authenticate(
      await token(external, keys[1].privateKey, { scp: "openid" }),
    ),
    null,
  );
});
