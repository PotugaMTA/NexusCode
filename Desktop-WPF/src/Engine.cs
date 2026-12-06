using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace NexusCode;

internal sealed record SessionItem(string Id, string Title, string Cwd, string Model)
{
    public string ProjectName => Path.GetFileName(Path.TrimEndingDirectorySeparator(Cwd)) is { Length: > 0 } name
        ? name : Cwd;
}

internal sealed record Message(string Role, string Text);
internal sealed record ModelItem(string Id, string? Label);
internal sealed record ProviderItem(string Id, string Label, string BaseURL, string Model, bool HasKey, bool Local, string? KeySource);
internal sealed record TodoItem(string Content, string Status);
internal sealed record Conversation(string Id, string Title, string Cwd, string Provider, string Model, Message[] Messages,
    TodoItem[]? Todos = null);
internal sealed record EngineEvent(string Type, string? Text, string? Name, string? Summary, string? Message,
    bool? Ok, string? Result,
    [property: JsonPropertyName("session_id")] string? SessionId,
    [property: JsonPropertyName("is_error")] bool? IsError,
    [property: JsonPropertyName("cost_usd")] double? CostUsd = null,
    [property: JsonPropertyName("duration_ms")] double? DurationMs = null,
    [property: JsonPropertyName("input_tokens")] long? InputTokens = null,
    [property: JsonPropertyName("output_tokens")] long? OutputTokens = null,
    [property: JsonPropertyName("input")] JsonElement? Input = null,
    TodoItem[]? Todos = null);

internal sealed class Engine
{
    internal static readonly string DataDirectory = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NexusCode Desktop");
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly Lazy<string> bundle = new(ExtractBundle);
    private readonly string? stateOverride;

    internal Engine(string? stateOverride = null)
    {
        var custom = stateOverride ?? Environment.GetEnvironmentVariable("NEXUSCODE_HOME");
        this.stateOverride = string.IsNullOrWhiteSpace(custom) ? null : Path.GetFullPath(custom);
    }

    internal Task<SessionItem[]> SessionsAsync(string cwd, string query, CancellationToken token) =>
        ReadJsonAsync<SessionItem[]>(cwd, ["sessions", "--output-format", "json", "--", query], token);

    internal Task<ModelItem[]> ModelsAsync(string cwd, string provider, CancellationToken token) =>
        ReadJsonAsync<ModelItem[]>(cwd, ["models", "--remote", "--provider", provider, "--output-format", "json"], token);

    internal Task<ProviderItem[]> ProvidersAsync(string cwd, CancellationToken token) =>
        ReadJsonAsync<ProviderItem[]>(cwd, ["providers", "--output-format", "json"], token);

    internal Task ConfigureProviderAsync(string cwd, string id, string baseURL, string model, string apiKey, CancellationToken token) =>
        RunAsync(cwd, ["providers", "configure", "--stdin", "--output-format", "json"],
            JsonSerializer.Serialize(new { id, baseURL, model, apiKey }), _ => { }, token);

    internal Task<Conversation> ConversationAsync(string cwd, string id, CancellationToken token) =>
        ReadJsonAsync<Conversation>(cwd, ["sessions", "--show", id, "--output-format", "json"], token);

    internal Task DeleteConversationAsync(string cwd, string id, CancellationToken token) =>
        RunAsync(cwd, ["delete", id], null, _ => { }, token);

    internal async Task<EngineEvent> SendAsync(string cwd, string provider, string model, string? sessionId,
        bool allowEdits, string prompt, Action<EngineEvent> onEvent, CancellationToken token)
    {
        var args = new List<string> { "-p", "--stdin", "--output-format", "stream-json", "--cwd", cwd,
            "--provider", provider, "--model", model, "--mode", allowEdits ? "accept-edits" : "plan" };
        if (sessionId is not null) args.Add("--resume=" + sessionId);
        EngineEvent? result = null;
        await RunAsync(cwd, args, prompt, line =>
        {
            if (string.IsNullOrWhiteSpace(line)) return;
            var item = JsonSerializer.Deserialize<EngineEvent>(line, Json);
            if (item is null) return;
            if (item.Type == "result") result = item;
            onEvent(item);
        }, token);
        return result ?? throw new InvalidOperationException("O motor encerrou sem retornar a conversa.");
    }

    private async Task<T> ReadJsonAsync<T>(string cwd, string[] args, CancellationToken token)
    {
        var output = new StringBuilder();
        await RunAsync(cwd, args, null, line => output.AppendLine(line), token);
        return JsonSerializer.Deserialize<T>(output.ToString(), Json)
            ?? throw new InvalidOperationException("O motor retornou dados vazios.");
    }

    private async Task RunAsync(string cwd, IEnumerable<string> args, string? input, Action<string> onLine,
        CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        var start = new ProcessStartInfo(FindNode())
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = cwd,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardInputEncoding = new UTF8Encoding(false),
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        start.ArgumentList.Add(bundle.Value);
        start.ArgumentList.Add("--no-color");
        foreach (var arg in args) start.ArgumentList.Add(arg);
        if (stateOverride is not null) start.Environment["NEXUSCODE_HOME"] = stateOverride;

        using var process = Process.Start(start) ?? throw new InvalidOperationException("Não foi possível iniciar o Node.js.");
        using var registration = token.Register(() => Stop(process));
        var errors = process.StandardError.ReadToEndAsync();
        var output = ReadLinesAsync(process.StandardOutput, onLine);
        try
        {
            if (input is not null) await process.StandardInput.WriteAsync(input.AsMemory(), token);
            process.StandardInput.Close();
            await output;
            await process.WaitForExitAsync();
            token.ThrowIfCancellationRequested();
            var error = (await errors).Trim();
            if (process.ExitCode != 0)
                throw new InvalidOperationException(error.Length > 0 ? error : $"O motor encerrou com código {process.ExitCode}.");
        }
        catch (Exception) when (token.IsCancellationRequested)
        {
            throw new OperationCanceledException(token);
        }
        finally
        {
            Stop(process);
            await process.WaitForExitAsync();
        }
    }

    private static async Task ReadLinesAsync(StreamReader reader, Action<string> onLine)
    {
        while (await reader.ReadLineAsync() is { } line) onLine(line);
    }

    private static void Stop(Process process)
    {
        try { if (!process.HasExited) process.Kill(entireProcessTree: true); }
        catch (InvalidOperationException) { /* Process already exited. */ }
        catch (Win32Exception) { /* Process already exited or could not be interrupted. */ }
    }

    private static string FindNode()
    {
        var bundled = Path.Combine(AppContext.BaseDirectory, "runtime", "node.exe");
        if (File.Exists(bundled)) return bundled;
        foreach (var path in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var folder = path.Trim().Trim('"');
            if (!Path.IsPathFullyQualified(folder)) continue;
            var file = Path.Combine(folder, "node.exe");
            if (File.Exists(file)) return file;
        }
        throw new InvalidOperationException("Instale o Node.js 20.11 ou mais recente e reabra o NexusCode.");
    }

    private static string ExtractBundle()
    {
        using var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("NexusCode.Engine")
            ?? throw new InvalidOperationException("O executável não contém o motor da CLI. Recompile o Desktop.");
        using var data = new MemoryStream();
        resource.CopyTo(data);
        var bytes = data.ToArray();
        var signature = Convert.ToHexString(SHA256.HashData(bytes))[..16];
        var file = Path.Combine(DataDirectory, $"engine-{signature}.mjs");
        Directory.CreateDirectory(DataDirectory);
        if (File.Exists(file) && SHA256.HashData(File.ReadAllBytes(file)).SequenceEqual(SHA256.HashData(bytes))) return file;
        var pending = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllBytes(pending, bytes);
            File.Move(pending, file, overwrite: true);
        }
        finally { File.Delete(pending); }
        return file;
    }
}
