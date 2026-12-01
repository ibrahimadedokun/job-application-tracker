import { app } from "@azure/functions";
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { createApi } from "./shared/application.mjs";
import { createBedrockGenerator } from "./shared/bedrock.mjs";
import { createAzureHttpHandler } from "./http.mjs";
import { createAzureStore } from "./store.mjs";
import { createFederatedCredentials } from "./credentials.mjs";

const client = new BedrockRuntimeClient({
  region: process.env.AWS_REGION,
  credentials: createFederatedCredentials(),
  maxAttempts: 1,
});
app.setup({ enableHttpStream: true });
app.http("folio", {
  route: "{*path}",
  methods: ["GET", "POST", "PATCH", "DELETE"],
  authLevel: "anonymous",
  handler: createAzureHttpHandler({
    api: createApi({
      store: createAzureStore(),
      generate: createBedrockGenerator({ client, timeoutMs: 55000 }),
    }),
  }),
});
