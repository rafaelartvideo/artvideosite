import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/shared/theme/theme.dart';

/// Modal inferior padrão do aplicativo. Cobre o menu flutuante, respeita teclado e área segura.
Future<T?> showUwSheet<T>(BuildContext context, {required WidgetBuilder builder}) => showModalBottomSheet<T>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  useRootNavigator: true,
  // A alça e o X são desenhados juntos por [UwSheetBody], na mesma faixa.
  showDragHandle: false,
  builder: builder,
);

/// Conteúdo de um modal: título, corpo rolável e, quando houver, ação fixa acima do teclado.
class UwSheetBody extends StatelessWidget {
  const UwSheetBody({super.key, required this.title, required this.children, this.header, this.footer, this.leading, this.trailing});
  final String title;
  final Widget? header;

  /// Ícone antes do título e marcador no fim da linha dele.
  final Widget? leading;
  final Widget? trailing;
  final List<Widget> children;
  final Widget? footer;

  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
    child: SafeArea(
      top: false,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const UwSheetBar(),
          Padding(
            padding: const EdgeInsets.fromLTRB(UwSpace.lg, 0, UwSpace.lg, UwSpace.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    if (leading != null) ...[leading!, const SizedBox(width: UwSpace.md)],
                    Expanded(child: Text(title, style: context.text.titleLarge)),
                    if (trailing != null) ...[const SizedBox(width: UwSpace.sm), trailing!],
                  ],
                ),
                ?header,
              ],
            ),
          ),
          Flexible(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(UwSpace.lg, 0, UwSpace.lg, UwSpace.lg),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
            ),
          ),
          if (footer != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(UwSpace.lg, 0, UwSpace.lg, UwSpace.md),
              child: footer,
            ),
        ],
      ),
    ),
  );
}

/// Alça centralizada e X no canto superior direito, na mesma faixa horizontal.
class UwSheetBar extends StatelessWidget {
  const UwSheetBar({super.key});

  @override
  Widget build(BuildContext context) => SizedBox(
    height: 48,
    child: Stack(
      children: [
        Align(
          alignment: const Alignment(0, -0.45),
          child: ExcludeSemantics(
            child: Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(color: context.uw.muted, borderRadius: BorderRadius.circular(99)),
            ),
          ),
        ),
        Positioned(
          top: 0,
          right: UwSpace.xs,
          bottom: 0,
          child: IconButton(
            tooltip: 'Fechar',
            icon: const Icon(Icons.close_rounded),
            onPressed: () => Navigator.of(context).maybePop(),
          ),
        ),
      ],
    ),
  );
}

/// Opção de um modal de escolha.
typedef UwChoice<T> = ({T value, IconData icon, String label, String hint});

/// Pergunta curta com duas ou três opções (ex.: fotografar ou gravar vídeo).
Future<T?> showUwChoice<T>(BuildContext context, {required String title, required List<UwChoice<T>> options}) =>
    showUwSheet<T>(
      context,
      builder: (ctx) => UwSheetBody(
        title: title,
        children: [
          for (final option in options)
            Padding(
              padding: const EdgeInsets.only(bottom: UwSpace.sm),
              child: Card(
                child: ListTile(
                  leading: Icon(option.icon, color: ctx.scheme.primary),
                  title: Text(option.label, style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: option.hint.isEmpty ? null : Text(option.hint),
                  onTap: () => Navigator.of(ctx).pop(option.value),
                ),
              ),
            ),
        ],
      ),
    );
