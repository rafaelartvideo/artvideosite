import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/shared/theme/theme.dart';

/// Modal inferior padrão do aplicativo. Cobre o menu flutuante, respeita teclado e área segura.
Future<T?> showUwSheet<T>(BuildContext context, {required WidgetBuilder builder}) => showModalBottomSheet<T>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  useRootNavigator: true,
  showDragHandle: true,
  builder: builder,
);

/// Conteúdo de um modal: título, corpo rolável e, quando houver, ação fixa acima do teclado.
class UwSheetBody extends StatelessWidget {
  const UwSheetBody({super.key, required this.title, required this.children, this.header, this.footer});
  final String title;
  final Widget? header;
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
          Padding(
            padding: const EdgeInsets.fromLTRB(UwSpace.lg, 0, UwSpace.xs, UwSpace.sm),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(title, style: context.text.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
                      ?header,
                    ],
                  ),
                ),
                IconButton(
                  tooltip: 'Fechar',
                  icon: const Icon(Icons.close_rounded),
                  onPressed: () => Navigator.of(context).maybePop(),
                ),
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
