# Observe and troubleshoot Folio

React and Blazor use the same application telemetry. A request event records count, HTTP status, elapsed time and whether the response is a server error. Child events record storage and model operation durations and failure, with a shared trace ID and a parent span ID. Route names have bounded cardinality. A successful model span can still be followed by a failed validation or conditional write. The final request status reflects the user-visible result.

Custom events omit URLs with record IDs, authorization, user IDs, profile fields, CVs, prompts, provider payloads and exception strings. Do not turn on body capture or SDK debug logging in production. Infrastructure may independently emit request metadata, such as Function and invocation identifiers. Review actual records and permissions in staging.

| Deployment                    | Where to look                                                                                                                                                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AWS                           | API Gateway access logs for rejected requests and gateway status, Lambda logs for structured application events, CloudWatch namespace `Folio` for request count, server errors and duration by route, and X-Ray for sampled Lambda traces. |
| Azure, combo and Blazor Azure | Function platform metrics and diagnostic settings routed to a regional Log Analytics workspace. Look in `FunctionAppLogs` for the request and dependency events, and Azure Monitor Metrics for Function-level signals.                     |
| Local                         | Browser developer tools and API process output. The local demo has no remote telemetry collector.                                                                                                                                          |

On AWS the app trace ID is the gateway request ID. Look up the same ID in the API Gateway and Lambda log groups. On Azure it is the Function invocation ID. Application traces cover the API and its calls to storage and model adapters. There is no distributed tracing inside identity or AI providers, or session replay inside the browser. Providers may supply their own aggregate service metrics.

## Queries

In CloudWatch Logs Insights select the Lambda log group:

```text
fields @timestamp, traceId, event, route, operation, status, durationMs
| filter service = "folio-api"
| sort @timestamp desc
| limit 100
```

In Azure Log Analytics choose the Function's workspace:

```kusto
FunctionAppLogs
| extend eventData = parse_json(Message)
| where tostring(eventData.service) == "folio-api"
| project TimeGenerated, traceId = tostring(eventData.traceId),
          event = tostring(eventData.event), route = tostring(eventData.route),
          operation = tostring(eventData.operation),
          status = toint(eventData.status), durationMs = tolong(eventData.durationMs)
| order by TimeGenerated desc
```

Filter by `traceId` to join related operation and request events. For Azure app-level request rates, use `summarize count(), countif(status >= 500), percentile(durationMs, 95) by route, bin(TimeGenerated, 5m)` on the projected request events. Expect ingestion delay. The Azure workspace daily cap can drop diagnostics after the cap is reached. Review cap notifications, ingestion volume and cost before launch.

## Verify and respond

1. In staging, record the UTC time, target and route. As a fictional user, load a profile, save an application and request an AI draft. Trigger an expected authorization rejection or validation failure without exposing data.
2. Check the request counts, 4xx/5xx rates and latency. Correlate model and storage events with the same trace ID and confirm the logs omit confidential content. Verify gateway/platform logs for failures before the shared API runs.
3. Configure and test alert delivery for error rate, availability, p95 latency, model throttling and spend. Give the on-call operator dashboard access. Tune thresholds from pilot data, and verify notifications reach a monitored channel. Budget alerts do not prevent spending.
4. For an incident, compare gateway/Function signals to app-level spans, then check provider quotas, region status and policy changes. If a privacy or isolation issue is suspected, restrict access and follow the [incident and rights guidance](../privacy/README.md).
