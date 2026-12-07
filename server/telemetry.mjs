import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

const routes = [
  [/^\/api\/billing\/webhook$/, "billing-webhook"],
  [
    /^\/api\/billing(?:\/(?:checkout|cancel-checkout|portal|redeem))?$/,
    "billing",
  ],
  [/^\/api\/account\/closure$/, "account-closure"],
  [/^\/api\/profile$/, "profile"],
  [/^\/api\/export$/, "export"],
  [/^\/api\/jobs$/, "jobs"],
  [/^\/api\/jobs\/[0-9a-f-]{36}$/, "job"],
  [/^\/api\/jobs\/[0-9a-f-]{36}\/tailor$/, "tailor"],
];
const writeCloudWatch = (message) => process.stdout.write(message + "\n");
const duration = (start) => Math.round(performance.now() - start);

export function observeRequest(handle) {
  return async (request) => {
    const aws = Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
    const log = request.log || (aws ? writeCloudWatch : null);
    if (!log) return handle(request, (_operation, work) => work());

    const route =
      routes.find(([pattern]) => pattern.test(request.path))?.[1] || "other";
    const method = ["GET", "POST", "PATCH", "DELETE"].includes(request.method)
      ? request.method
      : "other";
    const traceId = request.requestId || randomUUID();
    const requestSpanId = randomUUID();
    const start = performance.now();
    const emit = (record) =>
      log(
        JSON.stringify({
          service: "folio-api",
          traceId,
          route,
          method,
          ...record,
        }),
      );
    const span = async (operation, work) => {
      const spanId = randomUUID();
      const started = performance.now();
      let outcome = "ok";
      try {
        return await work();
      } catch (error) {
        outcome = "error";
        throw error;
      } finally {
        emit({
          event: "dependency",
          operation,
          spanId,
          parentSpanId: requestSpanId,
          outcome,
          durationMs: duration(started),
        });
      }
    };
    let status = 500;
    try {
      const result = await handle(request, span);
      status = result.status;
      return result;
    } finally {
      const elapsed = duration(start);
      emit({
        event: "request",
        spanId: requestSpanId,
        status,
        durationMs: elapsed,
        requests: 1,
        serverErrors: Number(status >= 500),
        ...(aws && {
          _aws: {
            Timestamp: Date.now(),
            CloudWatchMetrics: [
              {
                Namespace: "Folio",
                Dimensions: [["service", "route"]],
                Metrics: [
                  { Name: "requests", Unit: "Count" },
                  { Name: "serverErrors", Unit: "Count" },
                  { Name: "durationMs", Unit: "Milliseconds" },
                ],
              },
            ],
          },
        }),
      });
    }
  };
}
