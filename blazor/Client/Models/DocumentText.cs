namespace Folio.Blazor.Models;

public static class DocumentText
{
    // Older generated versions can contain escaped line separators. Keep sources unchanged.
    public static string NormalizeLineBreaks(string text) => text
        .Replace("\\r\\n", "\n")
        .Replace("\\n", "\n")
        .Replace("\\r", "\n")
        .Replace("\r\n", "\n")
        .Replace("\r", "\n");
}
