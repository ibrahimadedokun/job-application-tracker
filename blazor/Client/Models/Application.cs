using System.ComponentModel.DataAnnotations;

namespace Folio.Blazor.Models;

public class ApplicationDraft
{
    [Required, StringLength(120)] public string Company { get; set; } = "";
    [Required, StringLength(160)] public string Role { get; set; } = "";
    [StringLength(160)] public string Location { get; set; } = "";
    [StringLength(2000)] public string Url { get; set; } = "";
    [StringLength(18000)] public string Description { get; set; } = "";
    [StringLength(6000)] public string Notes { get; set; } = "";
    public string Status { get; set; } = "Saved";
}

public class Job : ApplicationDraft
{
    public string Id { get; set; } = "";
    public string Revision { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public List<HistoryEntry> History { get; set; } = [];
    public List<DocumentVersion> Versions { get; set; } = [];
}

public class HistoryEntry
{
    public string Status { get; set; } = "";
    public DateTimeOffset At { get; set; }
}

public class DocumentSource
{
    public string Cv { get; set; } = "";
    public string CoverLetter { get; set; } = "";
}

public class DocumentVersion : DocumentSource
{
    public string Id { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
    public DocumentSource Source { get; set; } = new();
    public List<string> Changes { get; set; } = [];
    public List<string> MissingKeywords { get; set; } = [];
}

public class WorkspaceProfile
{
    [Required, StringLength(80)] public string DisplayName { get; set; } = "";
    [StringLength(120)] public string Headline { get; set; } = "";
}

public class WorkspaceConfig
{
    public bool Local { get; set; }
    public bool Demo { get; set; }
    public string ApiUrl { get; set; } = "";
    public string Provider { get; set; } = "";
    public WorkspaceIdentity? ExternalIdentity { get; set; }
    public string Authority { get; set; } = "";
    public string ClientId { get; set; } = "";
    public string Scope { get; set; } = "";
    public string PrivacyUrl { get; set; } = "";
    public string LogoutUrl { get; set; } = "";
}

public record WorkspaceIdentity(string Authority, string ClientId, string Scope);

public class Initialization
{
    public WorkspaceConfig Config { get; set; } = new();
    public bool Signed { get; set; }
}
