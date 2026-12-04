using System.Windows;
using System.Windows.Controls;

namespace NexusCode;

public partial class ProviderSettingsWindow : Window
{
    private readonly Engine engine;
    private readonly string project;
    private readonly CancellationTokenSource lifetime = new();
    internal ProviderItem? Saved { get; private set; }

    internal ProviderSettingsWindow(Engine engine, string project, ProviderItem[] providers, string selected)
    {
        InitializeComponent();
        this.engine = engine;
        this.project = project;
        ProviderBox.ItemsSource = providers;
        ProviderBox.SelectedItem = providers.FirstOrDefault(item => item.Id == selected) ?? providers.FirstOrDefault();
        Closed += (_, _) => { lifetime.Cancel(); KeyBox.Clear(); };
    }

    private void ProviderChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ProviderBox.SelectedItem is not ProviderItem item || UrlBox is null) return;
        UrlBox.Text = item.BaseURL;
        ModelBox.Text = item.Model;
        KeyBox.Clear();
        KeyHint.Text = item.HasKey
            ? $"Chave configurada ({(item.KeySource == "env" ? "variável de ambiente" : "arquivo local")}). Deixe em branco para manter."
            : item.Local ? "Servidor local: chave opcional." : "A chave ficará no arquivo local auth.json; não é enviada ao GitHub.";
        Status.Text = "";
    }

    private async void SaveClick(object sender, RoutedEventArgs e)
    {
        if (ProviderBox.SelectedItem is not ProviderItem item) return;
        SaveButton.IsEnabled = ProviderBox.IsEnabled = false;
        var url = UrlBox.Text.Trim();
        var model = ModelBox.Text.Trim();
        try
        {
            await engine.ConfigureProviderAsync(project, item.Id, url, model, KeyBox.Password, lifetime.Token);
            if (lifetime.IsCancellationRequested) return;
            Saved = item with { BaseURL = url, Model = model };
            KeyBox.Clear();
            DialogResult = true;
        }
        catch (OperationCanceledException) { }
        catch (Exception error) { Status.Text = error.Message; }
        finally { SaveButton.IsEnabled = ProviderBox.IsEnabled = true; }
    }
}
