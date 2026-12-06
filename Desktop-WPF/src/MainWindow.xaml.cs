using System.ComponentModel;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Win32;

namespace NexusCode;

public partial class MainWindow : Window
{
    private sealed record Provider(string Id, string Label, string DefaultModel);
    private sealed record Preferences(string Cwd, string Provider, string Model,
        double Width = 1220, double Height = 820);

    private static readonly Provider[] Providers =
    [
        new("ollama", "Ollama", "qwen3:4b-instruct"),
        new("nexuslocal", "Nexus Local", "nexus-python-v1"),
        new("lmstudio", "LM Studio", "local-model"),
    ];
    private static readonly Provider Demo = new("mock", "Demonstração", "nexus-demo");
    private static readonly string PreferencesPath = Path.Combine(
        string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("NEXUSCODE_HOME")) ? Engine.DataDirectory
            : Path.GetFullPath(Environment.GetEnvironmentVariable("NEXUSCODE_HOME")!), "preferences.json");
    private readonly bool demo = Environment.GetCommandLineArgs().Contains("--demo");
    private readonly CancellationTokenSource lifetime = new();
    private readonly DispatcherTimer searchTimer = new() { Interval = TimeSpan.FromMilliseconds(270) };
    private readonly Engine engine;
    private string project = "";
    private string? sessionId;
    private Provider provider = Providers[0];
    private Provider[] availableProviders = Providers;
    private bool selecting;
    private bool busy;
    private int listRevision;
    private CancellationTokenSource? request;

    public MainWindow()
    {
        InitializeComponent();
        engine = new Engine(demo ? Path.Combine(Engine.DataDirectory, "demo") : null);
        var prefs = demo ? null : LoadPreferences();
        if (prefs is not null)
        {
            Width = double.IsFinite(prefs.Width) ? Math.Clamp(prefs.Width, MinWidth, Math.Max(MinWidth, SystemParameters.WorkArea.Width)) : 1220;
            Height = double.IsFinite(prefs.Height) ? Math.Clamp(prefs.Height, MinHeight, Math.Max(MinHeight, SystemParameters.WorkArea.Height)) : 820;
        }
        SourceInitialized += (_, _) => WindowAppearance.Apply(this);
        StateChanged += (_, _) =>
        {
            WindowAppearance.Apply(this);
            MaximizeButton.Content = WindowState == WindowState.Maximized ? "❐" : "□";
            MaximizeButton.ToolTip = WindowState == WindowState.Maximized ? "Restaurar" : "Maximizar";
        };
        SetProject(prefs?.Cwd is { } saved && Directory.Exists(saved) ? saved : DefaultProject());
        SetProvider(demo ? Demo : Providers.FirstOrDefault(item => item.Id == prefs?.Provider) ?? Providers[0], prefs?.Model);
        ProviderButton.IsEnabled = !demo;
        ModelsButton.IsEnabled = !demo;
        ConfigureButton.IsEnabled = !demo;
        searchTimer.Tick += async (_, _) =>
        {
            searchTimer.Stop();
            await RefreshSessionsAsync();
        };
        PromptChanged(this, null!);
        SetActivityPlaceholder();
    }

    private async void WindowLoaded(object sender, RoutedEventArgs e)
    {
        PromptBox.Focus();
        if (!demo)
        {
            SetBusy(true);
            try
            {
                var choices = await engine.ProvidersAsync(project, lifetime.Token);
                availableProviders = choices.Select(item => new Provider(item.Id, item.Label, item.Model)).ToArray();
                var prefs = LoadPreferences();
                var selected = availableProviders.FirstOrDefault(item => item.Id == prefs?.Provider);
                if (selected is not null) SetProvider(selected, prefs?.Model);
            }
            catch (OperationCanceledException) { }
            catch (Exception error) { AddActivity("Provedores", error.Message, true); }
            finally { SetBusy(false); }
        }
        await RefreshSessionsAsync();
    }

    private async void ConfigureProviderClick(object sender, RoutedEventArgs e)
    {
        if (busy || demo) return;
        SetBusy(true);
        try
        {
            var choices = await engine.ProvidersAsync(project, lifetime.Token);
            if (lifetime.IsCancellationRequested) return;
            var dialog = new ProviderSettingsWindow(engine, project, choices, provider.Id) { Owner = this };
            if (dialog.ShowDialog() != true || dialog.Saved is not { } selected) return;
            var updated = await engine.ProvidersAsync(project, lifetime.Token);
            availableProviders = updated.Select(item => new Provider(item.Id, item.Label, item.Model)).ToArray();
            SetProvider(availableProviders.First(item => item.Id == selected.Id), selected.Model);
            SavePreferences();
            SetStatus("Provedor configurado. Use Modelos ↻ para verificar a conexão.");
        }
        catch (OperationCanceledException) { }
        catch (Exception error) { SetStatus("Não foi possível configurar o provedor."); AddActivity("Provedores", error.Message, true); }
        finally { SetBusy(false); }
    }

    private async Task RefreshSessionsAsync()
    {
        var revision = ++listRevision;
        try
        {
            var query = SearchBox.Text.Trim();
            var sessions = await engine.SessionsAsync(project, query, lifetime.Token);
            if (revision != listRevision || lifetime.IsCancellationRequested) return;
            selecting = true;
            try
            {
                SessionList.ItemsSource = sessions;
                SessionList.SelectedItem = sessions.FirstOrDefault(item => item.Id == sessionId);
                HistoryEmpty.Text = query.Length == 0 ? "As conversas salvas aparecem aqui." : "Nenhuma conversa encontrada.";
                HistoryEmpty.Visibility = sessions.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
            }
            finally { selecting = false; }
        }
        catch (OperationCanceledException) { }
        catch (Exception error)
        {
            if (revision == listRevision)
            {
                HistoryEmpty.Text = "Histórico indisponível.";
                HistoryEmpty.ToolTip = error.Message;
                HistoryEmpty.Visibility = Visibility.Visible;
                SetStatus(error.Message);
            }
        }
    }

    private async void SessionSelected(object sender, SelectionChangedEventArgs e)
    {
        if (selecting || busy || SessionList.SelectedItem is not SessionItem selected || selected.Id == sessionId) return;
        if (await OpenConversationAsync(selected.Id))
        {
            selecting = true;
            SessionList.SelectedItem = selected;
            selecting = false;
        }
        else
        {
            selecting = true;
            SessionList.SelectedItem = SessionList.Items.OfType<SessionItem>().FirstOrDefault(item => item.Id == sessionId);
            selecting = false;
        }
    }

    private void SessionActionsClick(object sender, RoutedEventArgs e)
    {
        e.Handled = true;
        if (busy || sender is not Button { DataContext: SessionItem item } button) return;
        var menu = new ContextMenu { PlacementTarget = button, Background = Brush("SurfaceBrush"), Foreground = Brush("TextBrush") };
        var open = new MenuItem { Header = "Abrir conversa" };
        open.Click += async (_, _) => { if (!busy) await OpenConversationAsync(item.Id); };
        var delete = new MenuItem { Header = "Apagar conversa…" };
        delete.Click += async (_, _) =>
        {
            if (busy) return;
            if (MessageBox.Show(this, $"Apagar a conversa ‘{item.Title}’?\n\nO histórico será removido. Os arquivos do projeto não serão alterados.",
                "Apagar conversa", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) != MessageBoxResult.Yes) return;
            await DeleteConversationAsync(item.Id);
        };
        menu.Items.Add(open);
        menu.Items.Add(new Separator());
        menu.Items.Add(delete);
        menu.IsOpen = true;
    }

    internal async Task<bool> DeleteConversationAsync(string id)
    {
        if (busy) return false;
        SetBusy(true);
        try
        {
            await engine.DeleteConversationAsync(project, id, lifetime.Token);
            if (sessionId == id) ClearConversation();
            await RefreshSessionsAsync();
            SetStatus("Conversa apagada");
            return true;
        }
        catch (OperationCanceledException) { return false; }
        catch (Exception error) { SetStatus("Não foi possível apagar a conversa."); AddActivity("Histórico", error.Message, true); return false; }
        finally { SetBusy(false); }
    }

    private void ToggleOptionsClick(object sender, RoutedEventArgs e)
    {
        OptionsPanel.Visibility = OptionsPanel.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible;
    }

    /// <summary>Open a saved conversation; the sidebar and the plan test share this path.</summary>
    internal async Task<bool> OpenConversationAsync(string id)
    {
        SetBusy(true);
        SetStatus("Abrindo conversa…");
        try
        {
            var conversation = await engine.ConversationAsync(project, id, lifetime.Token);
            var savedProvider = Array.Find(availableProviders, item => item.Id == conversation.Provider);
            if (savedProvider is null && conversation.Provider != Demo.Id)
                throw new InvalidOperationException("Esta conversa usa um provedor que precisa ser aberto pela CLI.");
            if (!Directory.Exists(conversation.Cwd))
                throw new InvalidOperationException("A pasta desta conversa foi movida. Abra a pasta desejada e inicie uma nova conversa.");
            ClearConversation();
            SetProject(conversation.Cwd);
            SetProvider(savedProvider ?? Demo, conversation.Model);
            foreach (var message in conversation.Messages) AddMessage(message.Role == "user", message.Text);
            RenderPlan(conversation.Todos ?? []);
            sessionId = conversation.Id;
            SetStatus("Conversa aberta");
            TranscriptScroll.ScrollToEnd();
            return true;
        }
        catch (OperationCanceledException)
        {
            return false;
        }
        catch (Exception error)
        {
            SetStatus(error.Message);
            AddActivity("Histórico", error.Message, true);
            ShowActivity(true);
            return false;
        }
        finally { SetBusy(false); }
    }

    private async Task SendAsync()
    {
        if (busy) return;
        var prompt = PromptBox.Text.Trim();
        var model = ModelBox.Text.Trim();
        if (prompt.Length == 0) return;
        if (model.Length == 0) { SetStatus("Digite o nome do modelo."); ModelBox.Focus(); return; }
        if (!Directory.Exists(project)) { SetStatus("Escolha uma pasta de projeto que exista."); return; }

        request = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        SetBusy(true);
        SetStatus("Aguardando resposta…");
        SavePreferences();
        PromptBox.Clear();
        AddMessage(true, prompt);
        TextBox? reply = null;
        var pendingText = new StringBuilder();
        var streamTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(50) };
        streamTimer.Tick += (_, _) => FlushText();
        streamTimer.Start();
        try
        {
            var result = await engine.SendAsync(project, provider.Id, model, sessionId,
                EditBox.IsChecked == true, prompt, OnEvent, request.Token);
            sessionId = result.SessionId ?? sessionId;
            FlushText();
            if (reply is null && result.Result is { Length: > 0 } text) AddMessage(false, text);
            SetStatus(DescribeResult(result));
        }
        catch (OperationCanceledException)
        {
            if (lifetime.IsCancellationRequested) return;
            SetStatus("Resposta interrompida");
            AddActivity("Interrompido", "A geração desta resposta foi interrompida.", true);
            if (PromptBox.Text.Length == 0) PromptBox.Text = prompt;
        }
        catch (Exception error)
        {
            var message = error.Message.Contains("fetch failed", StringComparison.OrdinalIgnoreCase)
                ? $"Não foi possível conectar a {provider.Label}. Confira se o serviço está aberto e se o modelo está disponível."
                : error.Message;
            SetStatus("Resposta com erro. Veja a atividade.");
            AddActivity("Falha na resposta", message, true);
            ShowActivity(true);
            if (PromptBox.Text.Length == 0) PromptBox.Text = prompt;
        }
        finally
        {
            streamTimer.Stop();
            FlushText();
            request.Dispose();
            request = null;
            SetBusy(false);
            if (!lifetime.IsCancellationRequested)
            {
                PromptBox.Focus();
                await RefreshSessionsAsync();
            }
        }

        void FlushText()
        {
            if (pendingText.Length == 0 || lifetime.IsCancellationRequested) return;
            var follow = TranscriptScroll.ScrollableHeight - TranscriptScroll.VerticalOffset < 46;
            reply ??= AddMessage(false, "", scroll: false);
            reply.AppendText(pendingText.ToString());
            pendingText.Clear();
            if (follow) TranscriptScroll.ScrollToEnd();
        }

        void OnEvent(EngineEvent item)
        {
            if (item.Type == "text" && item.Text is { Length: > 0 } delta)
            {
                pendingText.Append(delta);
                SetStatus("Recebendo resposta…");
                return;
            }
            ApplyEvent(item);
        }
    }

    /// <summary>Everything a streamed event changes in the UI (the plan test calls this directly).</summary>
    internal void ApplyEvent(EngineEvent item)
    {
        switch (item.Type)
        {
            case "tool_use":
                AddActivity(item.Name ?? "Ferramenta", "Em execução");
                SetStatus($"Executando {item.Name}…");
                break;
            case "tool_result":
                if (item.Name == "TodoWrite" && item.Ok == true && item.Todos is not null) RenderPlan(item.Todos);
                AddActivity(item.Name ?? "Ferramenta", item.Summary ?? "Concluído", item.Ok == false);
                break;
            case "warning":
                AddActivity("Aviso", item.Message ?? "", true);
                break;
            case "result":
                sessionId = item.SessionId ?? sessionId;
                break;
        }
    }

    /// <summary>Tokens, cost and duration of the last turn, like the CLI's usage line.</summary>
    private static string DescribeResult(EngineEvent result)
    {
        var parts = new List<string> { "Resposta concluída" };
        var tokens = (result.InputTokens ?? 0) + (result.OutputTokens ?? 0);
        if (tokens > 0) parts.Add($"{tokens:N0} tokens");
        if (result.CostUsd is { } cost && cost > 0) parts.Add($"US$ {cost:0.0000}");
        if (result.DurationMs is { } duration && duration > 0) parts.Add($"{duration / 1000:0.0}s");
        return string.Join(" · ", parts);
    }

    /// <summary>Show the session plan, mirroring TodoWrite in the CLI.</summary>
    private void RenderPlan(IReadOnlyList<TodoItem> items)
    {
        var plan = PlanModel.Build(items);
        PlanItems.Children.Clear();
        PlanCount.Text = plan.Counter;
        PlanPanel.Visibility = plan.Visible ? Visibility.Visible : Visibility.Collapsed;
        for (var index = 0; index < plan.Items.Count; index += 1)
        {
            var entry = plan.Items[index];
            var block = new TextBlock
            {
                Text = $"{entry.Glyph}  {entry.Content}",
                TextTrimming = TextTrimming.CharacterEllipsis,
                Foreground = Brush(entry.BrushKey),
                Margin = new Thickness(0, 1, 0, 1),
            };
            System.Windows.Automation.AutomationProperties.SetAutomationId(block, $"PlanItem-{index}");
            System.Windows.Automation.AutomationProperties.SetName(block, $"{entry.Status}: {entry.Content}");
            PlanItems.Children.Add(block);
        }
    }

    /// <summary>The rendered plan read from the live panel (used by the plan test).</summary>
    internal (bool Visible, string Counter, string[] Items) PlanState() => (
        PlanPanel.Visibility == Visibility.Visible,
        PlanCount.Text ?? string.Empty,
        PlanItems.Children.OfType<TextBlock>().Select(block => block.Text).ToArray());

    /// <summary>Same path as the "Nova conversa" button (used by the plan test).</summary>
    internal void StartNewConversation() => NewClick(this, new RoutedEventArgs());

    private TextBox AddMessage(bool fromUser, string text, bool scroll = true)
    {
        Welcome.Visibility = Visibility.Collapsed;
        var panel = new StackPanel();
        var header = new DockPanel { Margin = new Thickness(2, 0, 0, 5) };
        header.Children.Add(new TextBlock
        {
            Text = fromUser ? "VOCÊ" : "NEXUSCODE",
            Style = (Style)FindResource("Caption"),
            Foreground = Brush(fromUser ? "MutedBrush" : "AccentBrush"),
            VerticalAlignment = VerticalAlignment.Center,
        });
        var body = new TextBox
        {
            Text = text, IsReadOnly = true, IsReadOnlyCaretVisible = false, TextWrapping = TextWrapping.Wrap,
            BorderThickness = new Thickness(0), Padding = new Thickness(2, 2, 2, 5),
            Background = Brushes.Transparent, FontSize = 14,
        };
        System.Windows.Automation.AutomationProperties.SetName(body, fromUser ? "Sua mensagem" : "Resposta do NexusCode");
        var copy = new Button
        {
            Content = "Copiar", Style = (Style)FindResource("QuietButton"),
            Padding = new Thickness(7, 2, 7, 2), HorizontalAlignment = HorizontalAlignment.Right,
        };
        copy.Click += (_, _) =>
        {
            if (body.Text.Length == 0) return;
            try { Clipboard.SetText(body.Text); SetStatus("Mensagem copiada"); }
            catch (System.Runtime.InteropServices.ExternalException) { SetStatus("A área de transferência está ocupada."); }
        };
        header.Children.Add(copy);
        panel.Children.Add(header);
        panel.Children.Add(body);
        Transcript.Children.Add(new Border
        {
            Child = panel, Background = fromUser ? Brush("SurfaceBrush") : Brushes.Transparent,
            BorderThickness = new Thickness(0), Padding = new Thickness(16, 12, 16, 12),
            CornerRadius = new CornerRadius(18), Margin = new Thickness(fromUser ? 80 : 0, 0, 0, 22),
            HorizontalAlignment = fromUser ? HorizontalAlignment.Right : HorizontalAlignment.Stretch,
            MaxWidth = 780,
        });
        if (scroll) TranscriptScroll.ScrollToEnd();
        return body;
    }

    private void TranscriptScrolled(object sender, ScrollChangedEventArgs e)
    {
        if (LatestButton is not null)
            LatestButton.Visibility = TranscriptScroll.ScrollableHeight - TranscriptScroll.VerticalOffset > 46
                ? Visibility.Visible : Visibility.Collapsed;
    }

    private void LatestClick(object sender, RoutedEventArgs e) => TranscriptScroll.ScrollToEnd();

    private async void ModelsClick(object sender, RoutedEventArgs e)
    {
        if (busy || demo) return;
        var selectedProvider = provider;
        ModelsButton.IsEnabled = false;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        timeout.CancelAfter(TimeSpan.FromSeconds(15));
        try
        {
            SetStatus("Procurando modelos…");
            var models = await engine.ModelsAsync(project, selectedProvider.Id, timeout.Token);
            if (lifetime.IsCancellationRequested || provider != selectedProvider || busy) return;
            if (models.Length == 0) { SetStatus("Nenhum modelo disponível neste provedor."); return; }
            var menu = new ContextMenu { PlacementTarget = ModelsButton,
                Background = Brush("SurfaceBrush"), Foreground = Brush("TextBrush") };
            foreach (var model in models.OrderBy(item => item.Id))
            {
                var item = new MenuItem { Header = model.Id, IsCheckable = true, IsChecked = ModelBox.Text == model.Id };
                item.Click += (_, _) => { ModelBox.Text = model.Id; SavePreferences(); PromptBox.Focus(); };
                menu.Items.Add(item);
            }
            menu.IsOpen = true;
            SetStatus($"{models.Length} modelos disponíveis");
        }
        catch (OperationCanceledException) { if (!lifetime.IsCancellationRequested) SetStatus("O provedor demorou a responder. Tente novamente."); }
        catch (Exception error) { SetStatus("Não foi possível listar modelos. Confira o provedor."); AddActivity("Modelos", error.Message, true); }
        finally { ModelsButton.IsEnabled = !demo; }
    }

    private void AddActivity(string label, string detail, bool warning = false)
    {
        if (ActivityLog.Children.Count == 1 && ActivityLog.Children[0] is TextBlock) ActivityLog.Children.Clear();
        var entry = new StackPanel { Margin = new Thickness(0, 0, 0, 11) };
        entry.Children.Add(new TextBlock
        {
            Text = label, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap,
            Foreground = Brush(warning ? "WarningBrush" : "AccentBrush"),
        });
        entry.Children.Add(new TextBlock { Text = detail, TextWrapping = TextWrapping.Wrap, Foreground = Brush("MutedBrush") });
        ActivityLog.Children.Add(entry);
        ActivityScroll.ScrollToEnd();
    }

    private void SetActivityPlaceholder()
    {
        ActivityLog.Children.Clear();
        ActivityLog.Children.Add(new TextBlock
        {
            Text = "Chamadas de ferramentas e avisos da conversa aparecem aqui.",
            TextWrapping = TextWrapping.Wrap, Foreground = Brush("MutedBrush"),
        });
    }

    private void SetProject(string path)
    {
        project = path;
        var name = Path.GetFileName(Path.TrimEndingDirectorySeparator(path));
        ProjectName.Text = string.IsNullOrWhiteSpace(name) ? path : name;
        ProjectPath.Text = path;
        ProjectPath.ToolTip = path;
    }

    private void SetProvider(Provider value, string? model = null)
    {
        provider = value;
        ProviderButton.Content = value.Label;
        ProviderStatus.Text = value.Label;
        ModelBox.Text = string.IsNullOrWhiteSpace(model) ? value.DefaultModel : model;
    }

    private void ProviderClick(object sender, RoutedEventArgs e)
    {
        var menu = new ContextMenu
        {
            PlacementTarget = ProviderButton, Placement = System.Windows.Controls.Primitives.PlacementMode.Bottom,
            Background = Brush("SurfaceBrush"), Foreground = Brush("TextBrush"),
        };
        foreach (var value in availableProviders)
        {
            var item = new MenuItem { Header = value.Label, IsCheckable = true, IsChecked = provider == value };
            item.Click += (_, _) => SetProvider(value);
            menu.Items.Add(item);
        }
        menu.IsOpen = true;
    }

    private void ClearConversation()
    {
        sessionId = null;
        selecting = true;
        SessionList.SelectedIndex = -1;
        selecting = false;
        Transcript.Children.Clear();
        RenderPlan([]);
        Welcome.Visibility = Visibility.Visible;
        PromptBox.Clear();
        EditBox.IsChecked = false;
        SetActivityPlaceholder();
    }

    private void NewClick(object sender, RoutedEventArgs e)
    {
        if (busy) return;
        ClearConversation();
        SetStatus("Nova conversa");
        PromptBox.Focus();
    }

    private void OpenProjectClick(object sender, RoutedEventArgs e)
    {
        if (busy) return;
        var dialog = new OpenFolderDialog { Title = "Escolher pasta do projeto", InitialDirectory = project };
        if (dialog.ShowDialog(this) != true || string.Equals(dialog.FolderName, project, StringComparison.OrdinalIgnoreCase)) return;
        SetProject(dialog.FolderName);
        ClearConversation();
        SavePreferences();
        SetStatus("Pasta aberta");
        PromptBox.Focus();
    }

    private void SetBusy(bool value)
    {
        busy = value;
        ProviderButton.IsEnabled = ConfigureButton.IsEnabled = !value && !demo;
        NewButton.IsEnabled = ProjectButton.IsEnabled = SessionList.IsEnabled = OptionsPanel.IsEnabled = !value;
        SendButton.Visibility = request is null || !value ? Visibility.Visible : Visibility.Collapsed;
        SendButton.IsEnabled = !value && !string.IsNullOrWhiteSpace(PromptBox.Text);
        StopButton.Visibility = value && request is not null ? Visibility.Visible : Visibility.Collapsed;
    }

    private void SearchChanged(object sender, TextChangedEventArgs e)
    {
        if (SearchPlaceholder is not null)
            SearchPlaceholder.Visibility = SearchBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
        listRevision++;
        searchTimer.Stop();
        searchTimer.Start();
    }
    private void ShowActivity(bool show)
    {
        ActivityPane.Visibility = show ? Visibility.Visible : Visibility.Collapsed;
        ActivityColumn.Width = new GridLength(show ? 224 : 0);
        ActivityButton.Content = show ? "Ocultar atividade" : "Atividade";
    }
    private void ActivityClick(object sender, RoutedEventArgs e) => ShowActivity(ActivityPane.Visibility != Visibility.Visible);
    private void SuggestionClick(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: string suggestion }) return;
        PromptBox.Text = suggestion;
        PromptBox.CaretIndex = suggestion.Length;
        PromptBox.Focus();
    }
    private void PromptChanged(object sender, TextChangedEventArgs e)
    {
        if (PromptPlaceholder is null || SendButton is null) return;
        PromptPlaceholder.Visibility = PromptBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
        SendButton.IsEnabled = !busy && !string.IsNullOrWhiteSpace(PromptBox.Text);
    }
    private async void SendClick(object sender, RoutedEventArgs e) => await SendAsync();
    private void StopClick(object sender, RoutedEventArgs e) => request?.Cancel();
    private async void PromptKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Enter || Keyboard.Modifiers.HasFlag(ModifierKeys.Shift)) return;
        e.Handled = true;
        await SendAsync();
    }
    private void WindowKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape && request is not null) { e.Handled = true; request.Cancel(); }
        if (Keyboard.Modifiers != ModifierKeys.Control) return;
        if (e.Key == Key.N) { e.Handled = true; NewClick(this, e); }
        if (e.Key == Key.O) { e.Handled = true; OpenProjectClick(this, e); }
        if (e.Key == Key.F) { e.Handled = true; SearchBox.Focus(); }
        if (e.Key == Key.L) { e.Handled = true; PromptBox.Focus(); }
    }
    private void MinimizeClick(object sender, RoutedEventArgs e) => SystemCommands.MinimizeWindow(this);
    private void MaximizeClick(object sender, RoutedEventArgs e)
    {
        if (WindowState == WindowState.Maximized) SystemCommands.RestoreWindow(this);
        else SystemCommands.MaximizeWindow(this);
    }
    private void CloseClick(object sender, RoutedEventArgs e) => Close();
    private void WindowClosing(object sender, CancelEventArgs e)
    {
        SavePreferences();
        searchTimer.Stop();
        lifetime.Cancel();
    }
    private void SetStatus(string status)
    {
        if (StatusText.Text == status) return;
        StatusText.Text = status;
        StatusText.ToolTip = status;
    }
    private Brush Brush(string key) => (Brush)FindResource(key);

    private void SavePreferences()
    {
        if (demo || provider == Demo || !Directory.Exists(project)) return;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(PreferencesPath)!);
            var bounds = RestoreBounds;
            var width = bounds.IsEmpty ? Width : bounds.Width;
            var height = bounds.IsEmpty ? Height : bounds.Height;
            File.WriteAllText(PreferencesPath, JsonSerializer.Serialize(new Preferences(project, provider.Id, ModelBox.Text.Trim(), width, height)));
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
    private static Preferences? LoadPreferences()
    {
        try { return JsonSerializer.Deserialize<Preferences>(File.ReadAllText(PreferencesPath)); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException) { return null; }
    }
    private static string DefaultProject()
    {
        var workspace = Directory.GetParent(Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory));
        if (workspace is not null && Directory.Exists(Path.Combine(workspace.FullName, "CLI")))
            return workspace.FullName;
        var documents = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        return Directory.Exists(documents) ? documents : Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    }
}
