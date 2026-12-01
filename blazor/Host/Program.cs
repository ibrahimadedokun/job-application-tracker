using Folio.Host;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddHttpClient("api", client => client.Timeout = TimeSpan.FromSeconds(100));
var app = builder.Build();
app.Use(async (context, next) =>
{
    context.Response.Headers.XContentTypeOptions = "nosniff";
    context.Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
    await next();
});
if (app.Environment.IsDevelopment())
{
    app.Map("/api/{**path}", Proxy.Forward);
    app.MapGet("/config.json", Proxy.Forward);
}
app.MapStaticAssets();
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = context =>
    {
        if (context.File.Name is "config.json" or "index.html") context.Context.Response.Headers.CacheControl = "no-store";
    }
});
app.MapFallbackToFile("index.html");
app.Run();
