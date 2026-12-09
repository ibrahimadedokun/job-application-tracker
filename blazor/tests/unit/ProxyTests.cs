using System.Net;
using System.Text;
using Folio.Host;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;

namespace Folio.UnitTests;

public sealed class ProxyTests
{
    [Fact]
    public async Task ForwardsMethodPathQueryBodyAndAuthorizationToTheLoopbackApi()
    {
        var context = NewContext();
        context.Request.Method = "PATCH";
        context.Request.Path = "/api/profile";
        context.Request.QueryString = new QueryString("?sample=1");
        context.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes("{}"));
        context.Request.ContentType = "application/json";
        context.Request.ContentLength = context.Request.Body.Length;
        context.Request.Headers.Authorization = "Bearer example";

        using var client = new HttpClient(new Handler(async request =>
        {
            Assert.Equal(HttpMethod.Patch, request.Method);
            Assert.Equal("http://localhost:4200/api/profile?sample=1", request.RequestUri!.AbsoluteUri);
            Assert.Equal("Bearer example", request.Headers.Authorization!.ToString());
            Assert.Equal("application/json", request.Content!.Headers.ContentType!.MediaType);
            Assert.Equal("{}", await request.Content.ReadAsStringAsync());
            return new HttpResponseMessage(HttpStatusCode.Accepted) { Content = new StringContent("queued") };
        }));

        await Proxy.Forward(context, new Factory(client), Configuration("http://localhost:4200"));

        Assert.Equal(202, context.Response.StatusCode);
        Assert.StartsWith("text/plain", context.Response.ContentType);
        Assert.Equal("no-store", context.Response.Headers.CacheControl.ToString());
        Assert.Equal("queued", ReadResponse(context));
    }

    [Fact]
    public async Task UsesDefaultOriginAndReturns503WhenApiCannotBeReached()
    {
        var context = NewContext();
        using var client = new HttpClient(new Handler(request =>
        {
            Assert.Equal("http://127.0.0.1:3002/api/jobs", request.RequestUri!.AbsoluteUri);
            Assert.Null(request.Content);
            Assert.Null(request.Headers.Authorization);
            throw new HttpRequestException("API offline");
        }));

        await Proxy.Forward(context, new Factory(client), Configuration());

        Assert.Equal(503, context.Response.StatusCode);
        Assert.Contains("The local API is unavailable", ReadResponse(context));
    }

    [Fact]
    public async Task RejectsNonLoopbackOriginsBeforeMakingAnHttpRequest()
    {
        using var client = new HttpClient(new Handler(_ => throw new InvalidOperationException("Unexpected HTTP call")));
        var failure = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            Proxy.Forward(NewContext(), new Factory(client), Configuration("https://example.com")));

        Assert.Contains("loopback", failure.Message);
    }

    private static DefaultHttpContext NewContext()
    {
        var context = new DefaultHttpContext();
        context.Request.Method = "GET";
        context.Request.Path = "/api/jobs";
        context.Response.Body = new MemoryStream();
        return context;
    }

    private static IConfiguration Configuration(string? origin = null) =>
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["DevelopmentApi"] = origin }).Build();

    private static string ReadResponse(HttpContext context) =>
        Encoding.UTF8.GetString(((MemoryStream)context.Response.Body).ToArray());

    private sealed class Factory(HttpClient client) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name)
        {
            Assert.Equal("api", name);
            return client;
        }
    }

    private sealed class Handler(Func<HttpRequestMessage, Task<HttpResponseMessage>> send) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) => send(request);
    }
}
