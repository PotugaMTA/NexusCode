using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Shell;

namespace NexusCode;

internal static class WindowAppearance
{
    // https://learn.microsoft.com/windows/apps/desktop/modernize/ui/apply-rounded-corners
    private const int CornerPreference = 33;
    private const int Round = 2;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    internal static void Apply(Window window)
    {
        var nativeRounding = OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000);
        var chrome = WindowChrome.GetWindowChrome(window);
        if (chrome is not null)
        {
            // Native rounding needs a non-client edge, not a custom window region.
            chrome.GlassFrameThickness = new Thickness(nativeRounding ? 1 : 0);
            chrome.CornerRadius = new CornerRadius(!nativeRounding && window.WindowState == WindowState.Normal ? 12 : 0);
        }

        if (!nativeRounding) return;
        var handle = new WindowInteropHelper(window).Handle;
        if (handle == IntPtr.Zero) return;
        // DWM handles maximized/snapped windows and restores rounding automatically.
        var preference = Round;
        var result = DwmSetWindowAttribute(handle, CornerPreference, ref preference, sizeof(int));
        if (result < 0) System.Diagnostics.Debug.WriteLine($"Window rounding unavailable: {result:X8}");
    }
}
