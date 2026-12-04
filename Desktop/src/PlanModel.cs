using System.Text.Json;

namespace NexusCode;

/// <summary>
/// How a todo list becomes the plan panel: glyphs, colours, counter and
/// whether the panel shows at all. Kept free of WPF so the same rules drive the
/// rendered panel and can be checked without a UI thread.
/// </summary>
internal static class PlanModel
{
    internal sealed record Item(string Glyph, string BrushKey, string Content, string Status);

    internal sealed record View(bool Visible, string Counter, IReadOnlyList<Item> Items);

    internal static View Build(IReadOnlyList<TodoItem> todos)
    {
        var items = new List<Item>();
        foreach (var todo in todos)
        {
            var content = (todo.Content ?? string.Empty).Trim();
            if (content.Length == 0) continue;
            var status = todo.Status is "completed" or "in_progress" ? todo.Status : "pending";
            var (glyph, brush) = status switch
            {
                "completed" => ("✓", "MutedBrush"),
                "in_progress" => ("◐", "AccentBrush"),
                _ => ("○", "TextBrush"),
            };
            items.Add(new Item(glyph, brush, content, status));
        }
        var done = items.Count(item => item.Status == "completed");
        return new View(items.Count > 0, items.Count > 0 ? $"{done}/{items.Count} concluídas" : string.Empty, items);
    }

    /// <summary>Read the todo list out of a TodoWrite tool_use payload.</summary>
    internal static TodoItem[] FromJson(JsonElement? input)
    {
        if (input is not { ValueKind: JsonValueKind.Object } root) return [];
        if (!root.TryGetProperty("todos", out var todos) || todos.ValueKind != JsonValueKind.Array) return [];
        var items = new List<TodoItem>();
        foreach (var entry in todos.EnumerateArray())
        {
            if (entry.ValueKind != JsonValueKind.Object) continue;
            var content = entry.TryGetProperty("content", out var value) && value.ValueKind == JsonValueKind.String
                ? value.GetString() : null;
            if (string.IsNullOrWhiteSpace(content)) continue;
            var status = entry.TryGetProperty("status", out var state) && state.ValueKind == JsonValueKind.String
                ? state.GetString() : "pending";
            items.Add(new TodoItem(content!, status ?? "pending"));
        }
        return items.ToArray();
    }
}
