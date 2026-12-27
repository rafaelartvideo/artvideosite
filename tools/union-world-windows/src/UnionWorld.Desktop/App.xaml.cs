using Microsoft.UI.Xaml;

namespace UnionWorld.Desktop;

public partial class App : Application
{
    // Nomes compartilhados com o agente: o mutex avisa que a janela está aberta (o agente não instala nada por cima do que a pessoa está vendo)
    // e o evento faz o segundo clique no ícone trazer a janela já aberta para a frente em vez de abrir outra.
    public const string UiMutexName = "Local\\UnionWorld.Ui";
    const string ShowEventName = "Local\\UnionWorld.Ui.Show";

    MainWindow? window;
    Mutex? uiMutex;
    EventWaitHandle? showEvent;
    RegisteredWaitHandle? showWait;

    public App() => InitializeComponent();

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        var page = PageFromArguments(Environment.GetCommandLineArgs());
        uiMutex = new Mutex(true, UiMutexName, out var first);
        showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ShowEventName);
        if (!first)
        {
            // Já existe uma janela: pede a ela que apareça (na página pedida) e encerra esta cópia.
            if (page is not null) Services.WritePageRequest(page);
            showEvent.Set();
            Exit();
            return;
        }
        window = new MainWindow(page);
        window.Activate();
        var queue = window.DispatcherQueue;
        showWait = ThreadPool.RegisterWaitForSingleObject(showEvent, (_, _) => queue.TryEnqueue(() => window?.BringToFront(Services.TakePageRequest())),
            null, Timeout.Infinite, false);
        window.Closed += (_, _) =>
        {
            showWait?.Unregister(null);
            try { uiMutex?.ReleaseMutex(); } catch (ApplicationException) { }
        };
    }

    /// <summary>--page updates|settings|about|diagnostics|link|home (usado pelo menu da bandeja).</summary>
    public static string? PageFromArguments(string[] args)
    {
        var index = Array.IndexOf(args, "--page");
        return index >= 0 && index + 1 < args.Length && MainWindow.Pages.Contains(args[index + 1]) ? args[index + 1] : null;
    }
}
