import 'package:material_ui/material_ui.dart';

/// Identidade visual do Union World: azul institucional, base escura azulada e cantos suaves.
const brandBlue = Color(0xFF0131CD);

/// Escala de espaçamento do aplicativo.
abstract final class UwSpace {
  static const xs = 4.0;
  static const sm = 8.0;
  static const md = 12.0;
  static const lg = 16.0;
  static const xl = 24.0;
}

/// Altura padrão de campos e botões e o arredondamento usado em todo o aplicativo.
const uwControlHeight = 48.0;
const uwRadius = 12.0;

class UwColors extends ThemeExtension<UwColors> {
  const UwColors({
    required this.success,
    required this.warning,
    required this.danger,
    required this.muted,
    required this.pickup,
    required this.delivery,
    required this.tile,
    required this.pickupFill,
    required this.deliveryFill,
    required this.routeFill,
    required this.nav,
  });
  final Color success;
  final Color warning;
  final Color danger;
  final Color muted;

  /// Coleta (azul) e entrega (verde). Sempre acompanhadas de seta e rótulo.
  final Color pickup;
  final Color delivery;

  /// Cartões de números, um tom acima do cartão comum.
  final Color tile;

  /// Preenchimentos sólidos dos botões principais (texto sempre branco).
  final Color pickupFill;
  final Color deliveryFill;
  final Color routeFill;

  /// Fundo do menu inferior flutuante.
  final Color nav;

  @override
  UwColors copyWith({
    Color? success,
    Color? warning,
    Color? danger,
    Color? muted,
    Color? pickup,
    Color? delivery,
    Color? tile,
    Color? pickupFill,
    Color? deliveryFill,
    Color? routeFill,
    Color? nav,
  }) => UwColors(
    success: success ?? this.success,
    warning: warning ?? this.warning,
    danger: danger ?? this.danger,
    muted: muted ?? this.muted,
    pickup: pickup ?? this.pickup,
    delivery: delivery ?? this.delivery,
    tile: tile ?? this.tile,
    pickupFill: pickupFill ?? this.pickupFill,
    deliveryFill: deliveryFill ?? this.deliveryFill,
    routeFill: routeFill ?? this.routeFill,
    nav: nav ?? this.nav,
  );

  @override
  UwColors lerp(ThemeExtension<UwColors>? other, double t) => this;
}

extension UwTheme on BuildContext {
  UwColors get uw => Theme.of(this).extension<UwColors>()!;
  ColorScheme get scheme => Theme.of(this).colorScheme;
  TextTheme get text => Theme.of(this).textTheme;
}

ThemeData buildTheme(Brightness brightness) {
  final dark = brightness == Brightness.dark;
  // Escuro neutro das telas de referência; o claro mantém a mesma hierarquia.
  final surface = dark ? const Color(0xFF1B2028) : Colors.white;
  final background = dark ? const Color(0xFF111318) : const Color(0xFFF3F5F9);
  final muted = dark ? const Color(0xFF20252D) : const Color(0xFFEAEEF4);
  final secondary = dark ? const Color(0xFFA9B0BC) : const Color(0xFF5B6475);
  final scheme = ColorScheme.fromSeed(
    seedColor: brandBlue,
    brightness: brightness,
  ).copyWith(
    primary: dark ? const Color(0xFF5B8DFF) : brandBlue,
    onPrimary: dark ? const Color(0xFF0B1020) : Colors.white,
    surface: surface,
    onSurface: dark ? const Color(0xFFE8EAEE) : const Color(0xFF111827),
    surfaceContainerHighest: muted,
    outlineVariant: dark ? const Color(0xFF353B44) : const Color(0xFFDDE3EE),
    error: dark ? const Color(0xFFFF8A8A) : const Color(0xFFC62828),
    // Modais, menus e folhas usam a mesma cor dos cartões (sem o cinza gerado pela paleta).
    surfaceContainerLowest: surface,
    surfaceContainerLow: surface,
    surfaceContainer: surface,
    surfaceContainerHigh: surface,
  );
  const radius = BorderRadius.all(Radius.circular(uwRadius));
  // Escala única: página 22, seção 18, card 16, texto 14, rótulo 13, apoio 12.
  const textTheme = TextTheme(
    headlineSmall: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, letterSpacing: 0),
    titleLarge: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, letterSpacing: 0),
    titleMedium: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, letterSpacing: 0),
    titleSmall: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, letterSpacing: 0),
    bodyLarge: TextStyle(fontSize: 14, letterSpacing: 0),
    bodyMedium: TextStyle(fontSize: 14, letterSpacing: 0),
    bodySmall: TextStyle(fontSize: 12, letterSpacing: 0),
    labelLarge: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, letterSpacing: 0),
  );
  final outline = OutlineInputBorder(borderRadius: radius, borderSide: BorderSide(color: scheme.outlineVariant));
  return ThemeData(
    useMaterial3: true,
    brightness: brightness,
    colorScheme: scheme,
    scaffoldBackgroundColor: background,
    textTheme: textTheme,
    visualDensity: VisualDensity.standard,
    canvasColor: surface,
    extensions: [
      UwColors(
        success: dark ? const Color(0xFF34D27B) : const Color(0xFF15803D),
        warning: dark ? const Color(0xFFF5A84B) : const Color(0xFFB45309),
        danger: scheme.error,
        muted: secondary,
        pickup: dark ? const Color(0xFF6EA0FF) : const Color(0xFF1D4ED8),
        delivery: dark ? const Color(0xFF34D27B) : const Color(0xFF15803D),
        tile: dark ? const Color(0xFF20252D) : Colors.white,
        pickupFill: dark ? const Color(0xFF2459B8) : const Color(0xFF1D4ED8),
        deliveryFill: dark ? const Color(0xFF197B4D) : const Color(0xFF157347),
        routeFill: dark ? const Color(0xFF244C88) : brandBlue,
        nav: dark ? const Color(0xFF242A33) : Colors.white,
      ),
    ],
    appBarTheme: AppBarTheme(
      backgroundColor: background,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: scheme.onSurface),
    ),
    cardTheme: CardThemeData(
      color: surface,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: radius,
        // No escuro a cor do cartão já o separa do fundo, como nas referências.
        side: dark ? BorderSide.none : BorderSide(color: scheme.outlineVariant),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: muted,
      border: outline,
      enabledBorder: outline,
      focusedBorder: OutlineInputBorder(borderRadius: radius, borderSide: BorderSide(color: scheme.primary, width: 1.5)),
      contentPadding: const EdgeInsets.symmetric(horizontal: UwSpace.lg, vertical: 14),
      constraints: const BoxConstraints(minHeight: uwControlHeight),
      hintStyle: TextStyle(color: secondary),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size.fromHeight(uwControlHeight),
        shape: const RoundedRectangleBorder(borderRadius: radius),
        textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size.fromHeight(uwControlHeight),
        foregroundColor: scheme.onSurface,
        shape: const RoundedRectangleBorder(borderRadius: radius),
        side: BorderSide(color: scheme.outlineVariant),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(minimumSize: const Size(48, 48), shape: const RoundedRectangleBorder(borderRadius: radius)),
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: surface,
      modalBackgroundColor: surface,
      surfaceTintColor: Colors.transparent,
      dragHandleColor: scheme.outlineVariant,
      elevation: 0,
      modalElevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: const BorderRadius.vertical(top: Radius.circular(20)),
        side: BorderSide(color: scheme.outlineVariant),
      ),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: surface,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: const BorderRadius.all(Radius.circular(16)),
        side: BorderSide(color: scheme.outlineVariant),
      ),
    ),
    popupMenuTheme: PopupMenuThemeData(
      color: surface,
      surfaceTintColor: Colors.transparent,
      elevation: 2,
      shape: RoundedRectangleBorder(borderRadius: radius, side: BorderSide(color: scheme.outlineVariant)),
    ),
    dividerTheme: DividerThemeData(color: scheme.outlineVariant, space: 1),
    snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating),
    segmentedButtonTheme: SegmentedButtonThemeData(
      style: SegmentedButton.styleFrom(minimumSize: const Size(48, 48), side: BorderSide(color: scheme.outlineVariant)),
    ),
    chipTheme: ChipThemeData(
      side: BorderSide(color: scheme.outlineVariant),
      shape: const StadiumBorder(),
    ),
    checkboxTheme: const CheckboxThemeData(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(4))),
    ),
    listTileTheme: const ListTileThemeData(minVerticalPadding: UwSpace.sm),
  );
}
