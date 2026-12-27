using System.Runtime.InteropServices;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Windows;

/// <summary>
/// Entrada de mouse e teclado ENVIADA pelo operador durante um suporte consentido. Este é o único ponto do aplicativo que injeta entrada, e ele
/// não lê nada do teclado local: não há ganchos, registro nem captura do que a pessoa digita. O Windows continua aplicando as próprias
/// proteções (UAC, tela segura, janelas elevadas e Ctrl+Alt+Del não recebem estes comandos).
/// </summary>
public sealed class RemoteInput : IRemoteInput
{
    [StructLayout(LayoutKind.Sequential)] struct MouseInput { public int Dx, Dy; public uint MouseData, Flags, Time; public IntPtr Extra; }
    [StructLayout(LayoutKind.Sequential)] struct KeyboardInput { public ushort Vk, Scan; public uint Flags, Time; public IntPtr Extra; }
    [StructLayout(LayoutKind.Explicit)] struct Union { [FieldOffset(0)] public MouseInput Mouse; [FieldOffset(0)] public KeyboardInput Keyboard; }
    [StructLayout(LayoutKind.Sequential)] struct Input { public uint Type; public Union Data; }
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);

    const uint Move = 0x1, LeftDown = 0x2, LeftUp = 0x4, RightDown = 0x8, RightUp = 0x10, MiddleDown = 0x20, MiddleUp = 0x40, Wheel = 0x800, HWheel = 0x1000, VirtualDesk = 0x4000, Absolute = 0x8000;
    const uint Extended = 0x1, KeyUp = 0x2, Unicode = 0x4, ScanCode = 0x8;

    readonly object gate = new();
    readonly HashSet<int> buttons = new();
    readonly HashSet<(ushort Scan, bool Extended)> keys = new();
    readonly Func<Input[], uint> send;

    public RemoteInput() => send = inputs => SendInput((uint)inputs.Length, inputs, Marshal.SizeOf<Input>());

    static readonly Dictionary<string, (ushort Scan, bool Extended)> Codes = Build();

    static Dictionary<string, (ushort, bool)> Build()
    {
        var map = new Dictionary<string, (ushort, bool)>(StringComparer.Ordinal);
        void Row(ushort start, params string[] names) { for (var i = 0; i < names.Length; i++) map[names[i]] = ((ushort)(start + i), false); }
        Row(0x01, "Escape", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0", "Minus", "Equal", "Backspace", "Tab",
            "KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP", "BracketLeft", "BracketRight", "Enter", "ControlLeft",
            "KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK", "KeyL", "Semicolon", "Quote", "Backquote", "ShiftLeft", "Backslash",
            "KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "KeyN", "KeyM", "Comma", "Period", "Slash", "ShiftRight", "NumpadMultiply", "AltLeft", "Space", "CapsLock",
            "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10");
        map["F11"] = (0x57, false); map["F12"] = (0x58, false); map["IntlBackslash"] = (0x56, false); map["IntlRo"] = (0x73, false);
        Row(0x47, "Numpad7", "Numpad8", "Numpad9", "NumpadSubtract", "Numpad4", "Numpad5", "Numpad6", "NumpadAdd", "Numpad1", "Numpad2", "Numpad3", "Numpad0", "NumpadDecimal");
        map["NumpadComma"] = (0x7E, false);
        foreach (var (name, scan) in new (string, ushort)[] { ("NumpadEnter", 0x1C), ("ControlRight", 0x1D), ("NumpadDivide", 0x35), ("AltRight", 0x38), ("Home", 0x47), ("ArrowUp", 0x48),
            ("PageUp", 0x49), ("ArrowLeft", 0x4B), ("ArrowRight", 0x4D), ("End", 0x4F), ("ArrowDown", 0x50), ("PageDown", 0x51), ("Insert", 0x52), ("Delete", 0x53),
            ("MetaLeft", 0x5B), ("MetaRight", 0x5C), ("ContextMenu", 0x5D), ("PrintScreen", 0x37) })
            map[name] = (scan, true);
        return map;
    }

    public void Apply(RemoteInputEvent input, MonitorInfo monitor)
    {
        lock (gate)
        {
            switch (input.Kind)
            {
                case "mm": MoveTo(input, monitor, 0, 0); break;
                case "md": buttons.Add(input.Button); MoveTo(input, monitor, ButtonFlag(input.Button, true), 0); break;
                case "mu": buttons.Remove(input.Button); MoveTo(input, monitor, ButtonFlag(input.Button, false), 0); break;
                case "wh":
                    // No navegador, delta positivo rola para baixo; no Windows, roda positiva rola para cima.
                    if (input.DeltaY != 0) MoveTo(input, monitor, Wheel, -input.DeltaY);
                    if (input.DeltaX != 0) MoveTo(input, monitor, HWheel, input.DeltaX);
                    break;
                case "kd": KeyDown(input); break;
                case "ku": if (Codes.TryGetValue(input.Code, out var up) && keys.Remove(up)) Key(up, true); break;
            }
        }
    }

    static uint ButtonFlag(int button, bool down) => button switch { 1 => down ? MiddleDown : MiddleUp, 2 => down ? RightDown : RightUp, _ => down ? LeftDown : LeftUp };

    void KeyDown(RemoteInputEvent input)
    {
        // Caractere comum: enviado como texto, para respeitar o layout do operador. Atalhos e teclas especiais: pelo código físico.
        var printable = (input.Key.Length == 1 || (input.Key.Length == 2 && char.IsSurrogatePair(input.Key, 0)))
            && (input.Modifiers & (RemoteInputEvent.Control | RemoteInputEvent.Meta | RemoteInputEvent.Alt)) == 0;
        if (printable)
        {
            var inputs = new List<Input>();
            foreach (var c in input.Key) { inputs.Add(Text(c, false)); inputs.Add(Text(c, true)); }
            send(inputs.ToArray());
            return;
        }
        if (!Codes.TryGetValue(input.Code, out var key)) return;
        keys.Add(key);
        Key(key, false);
    }

    static Input Text(char c, bool up) => new() { Type = 1, Data = new Union { Keyboard = new KeyboardInput { Scan = c, Flags = Unicode | (up ? KeyUp : 0) } } };

    void Key((ushort Scan, bool Extended) key, bool up) =>
        send(new[] { new Input { Type = 1, Data = new Union { Keyboard = new KeyboardInput { Scan = key.Scan, Flags = ScanCode | (key.Extended ? Extended : 0) | (up ? KeyUp : 0) } } } });

    /// <summary>Converte a posição relativa no monitor exibido para coordenadas absolutas da área de trabalho virtual.</summary>
    internal static (int X, int Y) Absolutize(double x, double y, MonitorInfo monitor, int left, int top, int width, int height)
    {
        var px = monitor.Left + Math.Clamp(x, 0, 1) * Math.Max(0, monitor.Width - 1);
        var py = monitor.Top + Math.Clamp(y, 0, 1) * Math.Max(0, monitor.Height - 1);
        return ((int)Math.Round((px - left) * 65535.0 / Math.Max(1, width - 1)), (int)Math.Round((py - top) * 65535.0 / Math.Max(1, height - 1)));
    }

    void MoveTo(RemoteInputEvent input, MonitorInfo monitor, uint action, int data)
    {
        var (x, y) = Absolutize(input.X, input.Y, monitor, GetSystemMetrics(76), GetSystemMetrics(77), GetSystemMetrics(78), GetSystemMetrics(79));
        send(new[] { new Input { Type = 0, Data = new Union { Mouse = new MouseInput { Dx = x, Dy = y, MouseData = unchecked((uint)data), Flags = Move | Absolute | VirtualDesk | action } } } });
    }

    public void ReleaseAll()
    {
        lock (gate)
        {
            foreach (var key in keys) Key(key, true);
            keys.Clear();
            foreach (var button in buttons)
                send(new[] { new Input { Type = 0, Data = new Union { Mouse = new MouseInput { Flags = ButtonFlag(button, false) } } } });
            buttons.Clear();
        }
    }
}
