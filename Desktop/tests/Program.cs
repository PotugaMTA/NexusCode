using System.IO;
using System.Reflection;
using System.Text.Json;
using System.Windows;
using System.Windows.Threading;
using NexusCode;

namespace NexusCode.Desktop.Tests;

/// <summary>
/// Prova, sem provedor de LLM, que o painel de plano do Desktop reflete o plano
/// da sessão. Uma sessão em disco com todos é aberta pelo caminho real do app
/// (MainWindow → Engine → `nexuscode sessions --show`), o painel renderizado é
/// conferido, um evento TodoWrite atualiza tudo e "Nova conversa" limpa o painel.
/// Falha se qualquer uma dessas ligações for removida.
/// </summary>
internal static class Program
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly List<string> Passed = [];
    private static int failed;

    [STAThread]
    private static int Main()
    {
        var root = Path.Combine(Path.GetTempPath(), "nexus-desktop-plan-" + Guid.NewGuid().ToString("N"));
        var home = Path.Combine(root, "state");
        var project = Path.Combine(root, "project");
        Directory.CreateDirectory(Path.Combine(home, "sessions"));
        Directory.CreateDirectory(project);
        const string sessionId = "20260101-101010-plan";
        File.WriteAllText(Path.Combine(home, "sessions", sessionId + ".json"), SessionJson(sessionId, project));

        // The engine and the preferences file resolve the state directory from the
        // environment, so this must happen before the window is constructed.
        Environment.SetEnvironmentVariable("NEXUSCODE_HOME", home);
        SynchronizationContext.SetSynchronizationContext(new DispatcherSynchronizationContext(Dispatcher.CurrentDispatcher));

        try
        {
            var app = new App();
            app.InitializeComponent();
            var window = new MainWindow();

            var opened = RunOnUi(() => window.OpenConversationAsync(sessionId));
            Check(opened, "sessão salva abriu pelo caminho real (Engine → sessions --show)");

            var state = window.PlanState();
            Check(state.Visible, "painel de plano visível depois de abrir a conversa");
            Check(state.Items.Length == 3, $"3 itens renderizados (obtido: {state.Items.Length})");
            Check(state.Counter == "1/3 concluídas", $"contador de concluídas (obtido: '{state.Counter}')");
            Check(state.Items.Any(item => item.Contains('○') && item.Contains("Revisar a CLI")), "item pendente com ○");
            Check(state.Items.Any(item => item.Contains('◐') && item.Contains("Implementar o painel")), "item em andamento com ◐");
            Check(state.Items.Any(item => item.Contains('✓') && item.Contains("Testar o painel")), "item concluído com ✓");

            var todoEvent = JsonSerializer.Deserialize<EngineEvent>("""
                {"type":"tool_result","name":"TodoWrite","ok":true,"todos":[
                  {"content":"Ler a sessão","status":"completed"},
                  {"content":"Renderizar o painel","status":"completed"}]}
                """, Json)!;
            window.ApplyEvent(todoEvent);
            var afterEvent = window.PlanState();
            Check(afterEvent.Counter == "2/2 concluídas", $"evento TodoWrite atualiza o contador (obtido: '{afterEvent.Counter}')");
            Check(afterEvent.Items.Length == 2 && afterEvent.Items.All(item => item.Contains('✓')), "evento TodoWrite substitui os itens");
            window.ApplyEvent(JsonSerializer.Deserialize<EngineEvent>(
                """{"type":"tool_use","name":"TodoWrite","input":{"todos":[]}}""", Json)!);
            window.ApplyEvent(JsonSerializer.Deserialize<EngineEvent>(
                """{"type":"tool_result","name":"TodoWrite","ok":false,"todos":[]}""", Json)!);
            Check(window.PlanState().Items.Length == 2, "plano não muda com ferramenta pendente ou recusada");

            var describe = typeof(MainWindow).GetMethod("DescribeResult", BindingFlags.NonPublic | BindingFlags.Static)!;
            var result = JsonSerializer.Deserialize<EngineEvent>(
                """{"type":"result","input_tokens":900,"output_tokens":34,"cost_usd":0.0042,"duration_ms":2100}""", Json)!;
            var statusLine = (string)describe.Invoke(null, [result])!;
            Check(statusLine.Contains("tokens") && statusLine.Contains("US$"), $"linha de status com tokens/custo (obtido: '{statusLine}')");

            window.StartNewConversation();
            var cleared = window.PlanState();
            Check(!cleared.Visible, "Nova conversa esconde o painel");
            Check(cleared.Items.Length == 0, "Nova conversa limpa os itens do painel");
            Check(cleared.Counter.Length == 0, "Nova conversa limpa o contador");
            Check(RunOnUi(() => window.OpenConversationAsync(sessionId)), "conversa reaberta antes de apagar");
            var keep = Path.Combine(project, "keep.txt");
            File.WriteAllText(keep, "preserve project files");
            Check(RunOnUi(() => window.DeleteConversationAsync(sessionId)), "apagar conversa pelo motor real");
            Check(!File.Exists(Path.Combine(home, "sessions", sessionId + ".json")), "histórico apagado do disco");
            Check(File.ReadAllText(keep) == "preserve project files", "apagar conversa preserva arquivos do projeto");
            Check(!window.PlanState().Visible, "apagar a conversa ativa limpa o plano");
            var prompt = (System.Windows.Controls.TextBox)window.FindName("PromptBox");
            Check(prompt.BorderThickness == new Thickness(0), "campo de mensagem sem moldura interna");
        }
        catch (Exception error)
        {
            Console.Error.WriteLine($"FALHOU: {error}");
            return 1;
        }
        finally
        {
            try { Directory.Delete(root, recursive: true); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        foreach (var line in Passed) Console.WriteLine("  ok  " + line);
        Console.WriteLine(failed == 0 ? "PLAN TEST OK" : $"PLAN TEST FAILED ({failed})");
        return failed == 0 ? 0 : 1;
    }

    private static void Check(bool condition, string label)
    {
        if (condition)
        {
            Passed.Add(label);
            return;
        }
        failed += 1;
        Console.Error.WriteLine("  FAIL " + label);
    }

    /// <summary>Await a UI action on the dispatcher without showing the window.</summary>
    private static T RunOnUi<T>(Func<Task<T>> action)
    {
        var dispatcher = Dispatcher.CurrentDispatcher;
        var frame = new DispatcherFrame();
        T result = default!;
        Exception? failure = null;
        dispatcher.InvokeAsync(async () =>
        {
            try { result = await action(); }
            catch (Exception error) { failure = error; }
            finally { frame.Continue = false; }
        });
        Dispatcher.PushFrame(frame);
        if (failure is not null) throw failure;
        return result;
    }

    private static string SessionJson(string id, string project) => JsonSerializer.Serialize(new
    {
        id,
        title = "Plano de teste",
        cwd = project,
        provider = "ollama",
        model = "qwen3:4b-instruct",
        createdAt = 1_767_225_600_000,
        updatedAt = 1_767_225_600_000,
        turns = 1,
        version = 1,
        usage = new { inputTokens = 10, outputTokens = 5, cost = 0 },
        messages = new object[]
        {
            new { role = "user", content = new object[] { new { type = "text", text = "Planeje a migração" } } },
        },
        todos = new object[]
        {
            new { content = "Revisar a CLI", status = "pending" },
            new { content = "Implementar o painel", status = "in_progress", activeForm = "Implementando o painel" },
            new { content = "Testar o painel", status = "completed" },
        },
    }, Json);
}
