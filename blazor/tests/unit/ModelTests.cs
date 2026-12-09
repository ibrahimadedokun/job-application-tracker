using System.ComponentModel.DataAnnotations;
using Folio.Blazor.Models;

namespace Folio.UnitTests;

public sealed class ModelTests
{
    [Theory]
    [InlineData("", "")]
    [InlineData("Plain text", "Plain text")]
    [InlineData("Windows\r\nUnix\nClassic\rEscaped\\r\\nLine\\nBreak\\rEnd", "Windows\nUnix\nClassic\nEscaped\nLine\nBreak\nEnd")]
    [InlineData("C:\\Users \\t remains intact", "C:\\Users \\t remains intact")]
    public void NormalizesLegacyAndRealLineBreaksWithoutChangingOtherText(string input, string expected)
    {
        var output = DocumentText.NormalizeLineBreaks(input);
        Assert.Equal(expected, output);
        Assert.Equal(output, DocumentText.NormalizeLineBreaks(output));
    }

    [Theory]
    [InlineData(nameof(ApplicationDraft.Company), 120)]
    [InlineData(nameof(ApplicationDraft.Role), 160)]
    [InlineData(nameof(ApplicationDraft.Location), 160)]
    [InlineData(nameof(ApplicationDraft.Url), 2000)]
    [InlineData(nameof(ApplicationDraft.Description), 18000)]
    [InlineData(nameof(ApplicationDraft.Notes), 6000)]
    public void JobDraftAppliesFieldLengthBoundaries(string field, int limit)
    {
        var draft = new ApplicationDraft { Company = "Folio", Role = "Engineer" };
        var property = typeof(ApplicationDraft).GetProperty(field)!;
        property.SetValue(draft, new string('x', limit));
        Assert.Empty(ValidationResults(draft));
        property.SetValue(draft, new string('x', limit + 1));
        Assert.Contains(field, Assert.Single(ValidationResults(draft)).MemberNames);
    }

    [Fact]
    public void RequiresCompanyRoleAndProfileNameButAllowsAnEmptyHeadline()
    {
        var draft = new ApplicationDraft { Company = " " };
        Assert.Equal(["Company", "Role"], ValidationResults(draft).SelectMany(result => result.MemberNames).Order());
        Assert.Equal("Saved", draft.Status);

        var profile = new WorkspaceProfile();
        Assert.Contains(nameof(WorkspaceProfile.DisplayName), Assert.Single(ValidationResults(profile)).MemberNames);
        profile.DisplayName = new string('x', 80);
        Assert.Empty(ValidationResults(profile));
        profile.Headline = new string('x', 120);
        Assert.Empty(ValidationResults(profile));
        profile.DisplayName += "x";
        profile.Headline += "x";
        Assert.Equal(2, ValidationResults(profile).Count);
    }

    private static List<ValidationResult> ValidationResults(object model)
    {
        var results = new List<ValidationResult>();
        Validator.TryValidateObject(model, new ValidationContext(model), results, validateAllProperties: true);
        return results;
    }
}
