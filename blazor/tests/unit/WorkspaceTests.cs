using Folio.Blazor.Models;
using Folio.Blazor.Services;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Folio.UnitTests;

public sealed class WorkspaceTests
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task InitializeAppliesIdentityAndLoadsJobsOnlyWhenSignedIn(bool signed)
    {
        await using var fixture = new WorkspaceFixture(signed);
        fixture.Bridge.Jobs = [JobAt(1), JobAt(3), JobAt(2)];

        await fixture.State.Initialize();

        Assert.True(fixture.State.Ready);
        Assert.Equal(signed, fixture.State.Signed);
        Assert.Same(fixture.Bridge.Initialization.Config, fixture.State.Config);
        Assert.Equal(signed ? ["3", "2", "1"] : Array.Empty<string>(), fixture.State.Jobs.Select(job => job.Id));
        Assert.Equal(signed, fixture.Bridge.Calls.Any(call => call.Name == "request"));
    }

    [Fact]
    public async Task InitializationFailureMakesWorkspaceReadyWithAReadableError()
    {
        await using var fixture = new WorkspaceFixture();
        fixture.Bridge.Respond = _ => throw new InvalidOperationException("Could not initialize\nStack trace");

        await fixture.State.Initialize();

        Assert.True(fixture.State.Ready);
        Assert.False(fixture.State.Signed);
        Assert.Equal("Could not initialize", fixture.State.Error);
    }

    [Fact]
    public async Task PaginationClampsAndFiltersAcrossCompanyRoleAndLocation()
    {
        await using var fixture = new WorkspaceFixture();
        fixture.Bridge.Jobs = Enumerable.Range(1, 21).Select(JobAt).ToList();
        await fixture.State.Initialize();
        var state = fixture.State;

        state.Page = 999;
        Assert.Equal(3, state.PageCount);
        Assert.Equal(3, state.CurrentPage);
        Assert.Equal(20, state.Start);
        Assert.Equal("1", Assert.Single(state.PageJobs).Id);
        state.Page = 0;
        Assert.Equal(1, state.CurrentPage);
        Assert.Equal(10, state.PageJobs.Count());

        foreach (var query in new[] { "acme", "ENGINEER", "london" })
        {
            state.Page = 3;
            state.Search = query;
            Assert.Equal(1, state.Page);
            Assert.Equal(11, state.Count);
        }
        state.Page = 2;
        state.Filter = "Applied";
        Assert.Equal(1, state.Page);
        Assert.Equal(0, state.Count);
        Assert.Equal(1, state.PageCount);
        Assert.Empty(state.PageJobs);
        state.Search = "";
        Assert.Equal(10, state.Count);
    }

    [Fact]
    public async Task RunRejectsConcurrentOperationsAndClearsBusyAfterSuccessOrFailure()
    {
        await using var fixture = new WorkspaceFixture();
        var state = fixture.State;
        var transitions = new List<bool>();
        state.Changed += () => transitions.Add(state.Busy);
        state.Error = "Previous error";
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var first = state.Run(() => hold.Task);
        Assert.True(state.Busy);
        Assert.Equal("", state.Error);
        Assert.False(await state.Run(() => throw new InvalidOperationException("Should not run")));
        hold.SetResult();
        Assert.True(await first);
        Assert.False(await state.Run(() => throw new InvalidOperationException("Failed\nDetails")));
        Assert.False(state.Busy);
        Assert.Equal("Failed", state.Error);
        Assert.Equal([true, false, true, false], transitions);
    }

    [Fact]
    public async Task ProfileDraftDoesNotMutateStoredProfileAndExpirationClearsPrivateState()
    {
        await using var fixture = new WorkspaceFixture();
        fixture.Bridge.Jobs = [JobAt(1)];
        await fixture.State.Initialize();
        var state = fixture.State;
        var profile = new WorkspaceProfile { DisplayName = "Alex", Headline = "Engineer" };
        fixture.Bridge.Respond = _ => profile;

        var draft = await state.LoadProfile();
        draft.DisplayName = "Changed";
        Assert.Equal("Alex", state.Profile!.DisplayName);
        Assert.Equal("Engineer", draft.Headline);
        var saved = new WorkspaceProfile { DisplayName = "Saved" };
        fixture.Bridge.Respond = _ => saved;
        await state.SaveProfile(draft);
        Assert.Same(saved, state.Profile);
        Assert.Equal(("PATCH", "/api/profile"), fixture.Bridge.Calls.Last().Request);
        await state.RemoveProfile();
        Assert.Null(state.Profile);
        Assert.Equal(("DELETE", "/api/profile"), fixture.Bridge.Calls.Last().Request);
        fixture.Bridge.Respond = _ => null;
        Assert.Equal("", (await state.LoadProfile()).DisplayName);

        fixture.Bridge.Respond = _ => profile;
        await state.LoadProfile();
        state.Tab = "Documents";
        state.SessionExpired();
        Assert.False(state.Signed);
        Assert.Empty(state.Jobs);
        Assert.Null(state.Profile);
        Assert.Equal("Overview", state.Tab);
        Assert.Contains("expired", state.Error);
        await state.LoadProfile();
        await state.SaveProfile(draft);
        Assert.Null(state.Profile);
    }

    [Fact]
    public async Task ApplicationMutationsUseReturnedRecordsAndClampThePage()
    {
        await using var fixture = new WorkspaceFixture();
        fixture.Bridge.Jobs = Enumerable.Range(1, 10).Select(JobAt).ToList();
        await fixture.State.Initialize();
        var state = fixture.State;
        var draft = new ApplicationDraft { Company = "New", Role = "Engineer" };
        var created = JobAt(11);
        fixture.Bridge.Respond = _ => created;
        state.Page = 2;

        await state.Add(draft);
        Assert.Same(created, state.Jobs[0]);
        Assert.Equal(1, state.Page);
        Assert.Same(draft, fixture.Bridge.Calls.Last().Arguments[2]);
        Assert.Equal(("POST", "/api/jobs"), fixture.Bridge.Calls.Last().Request);

        var updated = JobAt(11);
        updated.Status = "Interview";
        fixture.Bridge.Respond = _ => updated;
        await state.Update(created.Id, new { status = updated.Status });
        Assert.Same(updated, state.Jobs[0]);
        Assert.Equal(("PATCH", "/api/jobs/11"), fixture.Bridge.Calls.Last().Request);

        updated.Versions.Add(new DocumentVersion { Cv = "Tailored" });
        await state.Tailor(created.Id, "Source", "Letter", true);
        Assert.Equal(("POST", "/api/jobs/11/tailor"), fixture.Bridge.Calls.Last().Request);
        var payload = System.Text.Json.JsonSerializer.SerializeToElement(fixture.Bridge.Calls.Last().Arguments[2]);
        Assert.Equal("Source", payload.GetProperty("cv").GetString());
        Assert.Equal("Letter", payload.GetProperty("coverLetter").GetString());
        Assert.True(payload.GetProperty("consent").GetBoolean());
        Assert.Single(state.Jobs[0].Versions);

        state.Page = 2;
        fixture.Bridge.Respond = _ => throw new InvalidOperationException("Network failure");
        await Assert.ThrowsAsync<InvalidOperationException>(() => state.Delete(created.Id));
        Assert.Contains(updated, state.Jobs);
        fixture.Bridge.Respond = _ => null;
        await state.Delete(created.Id);
        Assert.DoesNotContain(updated, state.Jobs);
        Assert.Equal(1, state.Page);
        Assert.Equal(("DELETE", "/api/jobs/11"), fixture.Bridge.Calls.Last().Request);
    }

    [Fact]
    public async Task ClosureClearsPrivateStateOnlyAfterTheApiAcceptsIt()
    {
        await using var fixture = new WorkspaceFixture();
        fixture.Bridge.Jobs = [JobAt(1)];
        await fixture.State.Initialize();
        var state = fixture.State;
        fixture.Bridge.Respond = _ => throw new InvalidOperationException("Rejected");
        await Assert.ThrowsAsync<InvalidOperationException>(() => state.RequestClosure("KEEP"));
        Assert.True(state.Signed);
        Assert.Single(state.Jobs);

        fixture.Bridge.Respond = _ => null;
        await state.RequestClosure("DELETE");
        Assert.False(state.Signed);
        Assert.Empty(state.Jobs);
        Assert.Equal("Account closure has been requested.", state.Error);
        Assert.Equal(("POST", "/api/account/closure"), fixture.Bridge.Calls[^2].Request);
        Assert.Equal("signOut", fixture.Bridge.Calls[^1].Name);
    }

    [Fact]
    public async Task SampleLoadingPostsFourDraftsAndRefreshesTheWorkspace()
    {
        await using var fixture = new WorkspaceFixture();
        await fixture.State.Initialize();
        fixture.Bridge.Jobs = [JobAt(1), JobAt(2)];
        fixture.State.Page = 2;

        await fixture.State.LoadSamples();

        var samples = fixture.Bridge.Calls
            .Where(call => call.Name == "request" && call.Request == ("POST", "/api/jobs"))
            .Select(call => Assert.IsType<ApplicationDraft>(call.Arguments[2])).ToList();
        Assert.Equal(["Linear", "Notion", "Spotify", "Monzo"], samples.Select(sample => sample.Company));
        Assert.All(samples, sample =>
        {
            Assert.NotEmpty(sample.Description);
            Assert.NotEmpty(sample.Notes);
        });
        Assert.Equal(["2", "1"], fixture.State.Jobs.Select(job => job.Id));
        Assert.Equal(1, fixture.State.Page);
        Assert.Equal("Example applications added", fixture.State.Toast);
    }

    [Fact]
    public async Task BrowserCommandsUseTheExpectedInteropOperations()
    {
        await using var fixture = new WorkspaceFixture();
        var state = fixture.State;
        await state.CloseDialog();
        Assert.Empty(fixture.Bridge.Calls);
        await state.Initialize();

        await state.SignIn();
        await state.SignUp();
        await state.SignInAgain();
        await state.Export();
        await state.Download("Company", "Role", "Body", "CV");
        await state.ShowBilling(default);
        await state.HideBilling();
        using var reference = DotNetObjectReference.Create(state);
        await state.FocusDialog(reference);
        await state.CloseDialog();
        fixture.Bridge.Respond = _ => "Extracted text";
        Assert.Equal("Extracted text", await state.Extract(default(ElementReference), 800));
        fixture.Bridge.Respond = null;
        await state.SignOut();

        var calls = fixture.Bridge.Calls.Skip(2).ToList();
        Assert.Equal(["signIn", "signIn", "signIn", "exportData", "downloadDocument",
            "showBilling", "hideBilling", "focusDialog", "closeDialog", "extractFile", "signOut"],
            calls.Select(call => call.Name));
        Assert.Empty(calls[0].Arguments);
        Assert.Equal(new object?[] { false, true }, calls[1].Arguments);
        Assert.Equal(new object?[] { true }, calls[2].Arguments);
        Assert.Equal(new object?[] { "Company", "Role", "Body", "CV" }, calls[4].Arguments);
        Assert.Same(reference, calls[7].Arguments[0]);
        Assert.Equal(800, calls[9].Arguments[1]);
    }

    [Fact]
    public async Task ReplacingAToastCancelsThePreviousTimerAndDisposalReleasesInterop()
    {
        var fixture = new WorkspaceFixture();
        await fixture.State.Initialize();
        var cleared = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        fixture.State.Changed += () => { if (fixture.State.Toast == "") cleared.TrySetResult(); };
        fixture.State.Notify("First");
        fixture.State.Notify("Second");
        Assert.Equal("Second", fixture.State.Toast);
        await cleared.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Empty(fixture.State.Toast);
        await fixture.DisposeAsync();
        Assert.Equal("dispose", fixture.Bridge.Calls.Last().Name);
        Assert.True(fixture.Bridge.Disposed);
    }


    private static Job JobAt(int id) => new()
    {
        Id = id.ToString(),
        Company = id % 2 == 0 ? "Elsewhere" : "Acme",
        Role = id % 2 == 0 ? "Designer" : "Engineer",
        Location = id % 2 == 0 ? "Remote" : "London",
        Status = id % 2 == 0 ? "Applied" : "Saved",
        UpdatedAt = DateTimeOffset.UnixEpoch.AddDays(id),
    };

    private sealed class WorkspaceFixture(bool signed = true) : IAsyncDisposable
    {
        public FakeBridge Bridge { get; } = new(signed);
        private Workspace? state;
        public Workspace State => state ??= new Workspace(Bridge);
        public ValueTask DisposeAsync() => State.DisposeAsync();
    }

    private sealed record Call(string Name, object?[] Arguments)
    {
        public (string Method, string Path) Request => ((string)Arguments[1]!, (string)Arguments[0]!);
    }

    private sealed class FakeBridge(bool signed) : IJSRuntime, IJSObjectReference
    {
        public Initialization Initialization { get; } = new() { Signed = signed, Config = new() { Provider = "azure" } };
        public List<Job> Jobs { get; set; } = [];
        public List<Call> Calls { get; } = [];
        public Func<Call, object?>? Respond { get; set; }
        public bool Disposed { get; private set; }

        public ValueTask<T> InvokeAsync<T>(string identifier, object?[]? args)
        {
            if (identifier == "import") return ValueTask.FromResult((T)(object)this);
            var call = new Call(identifier, args ?? []);
            Calls.Add(call);
            object? result = identifier switch
            {
                "dispose" => null,
                "initialize" => Respond is null ? Initialization : Respond(call),
                "request" when call.Request == ("GET", "/api/jobs") => Jobs,
                "request" when call.Request == ("POST", "/api/jobs") && Respond is null => new Job(),
                _ => Respond?.Invoke(call)
            };
            return ValueTask.FromResult(result is null ? default! : (T)result);
        }

        public ValueTask<T> InvokeAsync<T>(string identifier, CancellationToken cancellationToken, object?[]? args) =>
            InvokeAsync<T>(identifier, args);

        public ValueTask DisposeAsync()
        {
            Disposed = true;
            return ValueTask.CompletedTask;
        }
    }
}
