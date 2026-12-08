using Folio.Blazor.Models;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Folio.Blazor.Services;

public sealed class Workspace(IJSRuntime js) : IAsyncDisposable
{
    public static readonly string[] Stages = ["Saved", "Applied", "Interview", "Offer", "Rejected", "Withdrawn"];
    public const int PageSize = 10;
    private IJSObjectReference? module;
    private DotNetObjectReference<Workspace>? receiver;
    private string search = "", filter = "All applications";
    private CancellationTokenSource? toastCancellation;
    public event Action? Changed;
    public WorkspaceConfig Config { get; private set; } = new();
    public WorkspaceProfile? Profile { get; private set; }
    public List<Job> Jobs { get; private set; } = [];
    public bool Ready { get; private set; }
    public bool Signed { get; private set; }
    public bool Busy { get; private set; }
    public string Error { get; set; } = "";
    public string Toast { get; private set; } = "";
    public string Tab { get; set; } = "Overview";
    public int Page { get; set; } = 1;
    public string Search { get => search; set { search = value; Page = 1; } }
    public string Filter { get => filter; set { filter = value; Page = 1; } }
    public IEnumerable<Job> Filtered => Jobs.Where(job =>
        (Filter == "All applications" || job.Status == Filter) &&
        $"{job.Company} {job.Role} {job.Location}".Contains(Search, StringComparison.OrdinalIgnoreCase));
    public int Count => Filtered.Count();
    public int PageCount => Math.Max(1, (Count + PageSize - 1) / PageSize);
    public int CurrentPage => Math.Clamp(Page, 1, PageCount);
    public int Start => (CurrentPage - 1) * PageSize;
    public IEnumerable<Job> PageJobs => Filtered.Skip(Start).Take(PageSize);

    public async Task Initialize()
    {
        try
        {
            module = await js.InvokeAsync<IJSObjectReference>("import", "./interop/bridge.js");
            receiver = DotNetObjectReference.Create(this);
            var result = await module.InvokeAsync<Initialization>("initialize", receiver);
            Config = result.Config;
            Signed = result.Signed;
            if (Signed) await Refresh();
        }
        catch (Exception exception) { Error = Message(exception); }
        finally { Ready = true; }
    }

    [JSInvokable]
    public void SessionExpired()
    {
        Signed = false;
        Jobs = [];
        Profile = null;
        Tab = "Overview";
        Error = "Your session has expired. Sign in again to continue.";
        Changed?.Invoke();
    }

    public async Task<bool> Run(Func<Task> operation)
    {
        if (Busy) return false;
        Error = "";
        Busy = true;
        Changed?.Invoke();
        try { await operation(); return true; }
        catch (Exception exception) { Error = Message(exception); return false; }
        finally { Busy = false; Changed?.Invoke(); }
    }

    private static string Message(Exception exception) => exception.Message.Split('\n')[0];
    public ValueTask<T> Request<T>(string path, string method = "GET", object? body = null) =>
        module!.InvokeAsync<T>("request", path, method, body);
    public ValueTask ShowBilling(ElementReference panel) => module!.InvokeVoidAsync("showBilling", panel);
    public ValueTask HideBilling() => module!.InvokeVoidAsync("hideBilling");
    public async Task Refresh() => Jobs = (await Request<List<Job>>("/api/jobs")).OrderByDescending(job => job.UpdatedAt).ToList();
    public Task SignIn() => Run(async () => await module!.InvokeVoidAsync("signIn"));
    public Task SignUp() => Run(async () => await module!.InvokeVoidAsync("signIn", false, true));
    public Task SignInAgain() => Run(async () => await module!.InvokeVoidAsync("signIn", true));
    public async Task RequestClosure(string confirmation)
    {
        await Request<object>("/api/account/closure", "POST", new { confirmation });
        SessionExpired();
        Error = "Account closure has been requested.";
        await module!.InvokeVoidAsync("signOut");
    }
    public Task SignOut() => Run(async () => await module!.InvokeVoidAsync("signOut"));
    public Task Export() => Run(async () => await module!.InvokeVoidAsync("exportData"));
    public async Task<WorkspaceProfile> LoadProfile()
    {
        var profile = await Request<WorkspaceProfile?>("/api/profile");
        if (Signed) Profile = profile;
        return new WorkspaceProfile { DisplayName = profile?.DisplayName ?? "", Headline = profile?.Headline ?? "" };
    }
    public async Task SaveProfile(WorkspaceProfile draft)
    {
        var updated = await Request<WorkspaceProfile>("/api/profile", "PATCH", draft);
        if (Signed) Profile = updated;
        Notify("Profile saved");
    }
    public async Task RemoveProfile()
    {
        await Request<object?>("/api/profile", "DELETE");
        Profile = null;
        Notify("Profile details removed");
    }
    public async Task Add(ApplicationDraft draft)
    {
        Jobs.Insert(0, await Request<Job>("/api/jobs", "POST", draft));
        Page = 1;
        Notify("Application added to your workspace");
    }
    public async Task Update(string id, object patch)
    {
        var updated = await Request<Job>($"/api/jobs/{id}", "PATCH", patch);
        Replace(updated);
        Notify("Application saved");
    }
    private void Replace(Job job)
    {
        Jobs = Jobs.Select(existing => existing.Id == job.Id ? job : existing).ToList();
        Page = CurrentPage;
    }
    public async Task Tailor(string id, string cv, string coverLetter, bool consent)
    {
        Replace(await Request<Job>($"/api/jobs/{id}/tailor", "POST", new { cv, coverLetter, consent }));
        Notify("Document version saved");
    }
    public async Task Delete(string id)
    {
        await Request<object?>($"/api/jobs/{id}", "DELETE");
        Jobs.RemoveAll(job => job.Id == id);
        Page = CurrentPage;
        Notify("Application and documents deleted");
    }
    public async Task<string?> Extract(ElementReference input, int maxLength) => await module!.InvokeAsync<string?>("extractFile", input, maxLength);
    public Task Download(string company, string title, string body, string suffix) =>
        Run(async () => await module!.InvokeVoidAsync("downloadDocument", company, title, body, suffix));
    public ValueTask FocusDialog<T>(DotNetObjectReference<T> reference) where T : class => module!.InvokeVoidAsync("focusDialog", reference);
    public ValueTask CloseDialog() => module is null ? ValueTask.CompletedTask : module.InvokeVoidAsync("closeDialog");

    public async Task LoadSamples()
    {
        var samples = new[] {
            new ApplicationDraft { Company = "Linear", Role = "Senior Product Designer", Location = "Remote · Europe", Status = "Interview" },
            new ApplicationDraft { Company = "Notion", Role = "Product Designer", Location = "London, UK · Hybrid", Status = "Applied" },
            new ApplicationDraft { Company = "Spotify", Role = "UX Designer", Location = "London, UK", Status = "Saved" },
            new ApplicationDraft { Company = "Monzo", Role = "Senior UX Designer", Location = "Remote · UK", Status = "Applied" }
        };
        foreach (var sample in samples)
        {
            sample.Description = "Join our design team to build accessible, intuitive experiences. Partner with engineers and product managers across user research, interaction design, prototyping and design systems.";
            sample.Notes = "Example application for exploring Folio. Replace with your own details.";
            await Request<Job>("/api/jobs", "POST", sample);
        }
        await Refresh();
        Page = 1;
        Notify("Example applications added");
    }

    public void Notify(string text)
    {
        toastCancellation?.Cancel();
        toastCancellation?.Dispose();
        toastCancellation = new();
        Toast = text;
        _ = ClearToast(toastCancellation.Token);
    }
    private async Task ClearToast(CancellationToken cancellation)
    {
        try { await Task.Delay(4000, cancellation); Toast = ""; Changed?.Invoke(); }
        catch (OperationCanceledException) { }
    }
    public async ValueTask DisposeAsync()
    {
        toastCancellation?.Cancel();
        toastCancellation?.Dispose();
        if (module is not null) { await module.InvokeVoidAsync("dispose"); await module.DisposeAsync(); }
        receiver?.Dispose();
    }
}
