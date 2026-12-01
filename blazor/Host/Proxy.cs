namespace Folio.Host;

internal static class Proxy
{
    public static async Task Forward(HttpContext context, IHttpClientFactory factory, IConfiguration config)
    {
        var origin = new Uri(config["DevelopmentApi"] ?? "http://127.0.0.1:3002");
        if (!origin.IsLoopback) throw new InvalidOperationException("The development API must use a loopback address.");
        using var request = new HttpRequestMessage(new HttpMethod(context.Request.Method), new Uri(origin, context.Request.Path + context.Request.QueryString));
        if (context.Request.ContentLength > 0 || context.Request.Headers.ContainsKey("Transfer-Encoding"))
        {
            request.Content = new StreamContent(context.Request.Body);
            request.Content.Headers.TryAddWithoutValidation("Content-Type", context.Request.ContentType);
        }
        if (context.Request.Headers.TryGetValue("Authorization", out var authorization)) request.Headers.TryAddWithoutValidation("Authorization", authorization.ToArray());
        try
        {
            using var response = await factory.CreateClient("api").SendAsync(request, HttpCompletionOption.ResponseHeadersRead, context.RequestAborted);
            context.Response.StatusCode = (int)response.StatusCode;
            context.Response.ContentType = response.Content.Headers.ContentType?.ToString() ?? "application/json";
            context.Response.Headers.CacheControl = "no-store";
            await response.Content.CopyToAsync(context.Response.Body, context.RequestAborted);
        }
        catch (HttpRequestException)
        {
            context.Response.StatusCode = 503;
            await context.Response.WriteAsJsonAsync(new { error = "The local API is unavailable. Start the app with npm run dev from blazor." }, context.RequestAborted);
        }
    }
}
