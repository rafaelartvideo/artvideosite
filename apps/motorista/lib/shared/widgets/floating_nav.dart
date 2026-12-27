import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/shared/theme/theme.dart';

/// Decide quando o menu flutuante encolhe. Só reage a um deslocamento acumulado na mesma
/// direção, para um toque trêmulo não fazer o menu oscilar.
class NavCollapse {
  NavCollapse({this.threshold = 32});
  final double threshold;
  double _travel = 0;
  bool collapsed = false;

  /// [delta] positivo: rolando para baixo. [pixels]: posição atual. Devolve `true` se mudou.
  bool scroll(double delta, double pixels) {
    if (pixels <= 0) return _set(false);
    if (delta == 0) return false;
    if (_travel != 0 && (delta > 0) != (_travel > 0)) _travel = 0;
    _travel += delta;
    if (_travel >= threshold) return _set(true);
    if (_travel <= -threshold) return _set(false);
    return false;
  }

  bool reset() => _set(false);

  bool _set(bool value) {
    _travel = 0;
    if (collapsed == value) return false;
    collapsed = value;
    return true;
  }
}

typedef NavItem = ({IconData icon, IconData selectedIcon, String label, bool badge});

/// Menu inferior em pílula. A área reservada tem altura fixa, para o conteúdo não se mover
/// quando a pílula encolhe.
class FloatingNavBar extends StatelessWidget {
  const FloatingNavBar({super.key, required this.items, required this.index, required this.collapsed, required this.onSelected});
  final List<NavItem> items;
  final int index;
  final bool collapsed;
  final ValueChanged<int> onSelected;

  static const height = 64.0;
  static const margin = 12.0;

  @override
  Widget build(BuildContext context) {
    final duration = MediaQuery.disableAnimationsOf(context) ? Duration.zero : const Duration(milliseconds: 200);
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(UwSpace.lg, 0, UwSpace.lg, margin),
        child: SizedBox(
          height: height,
          child: Align(
            alignment: Alignment.bottomCenter,
            child: AnimatedContainer(
              duration: duration,
              curve: Curves.easeOut,
              height: collapsed ? 52 : height,
              width: collapsed ? items.length * 56.0 : items.length * 84.0,
              padding: const EdgeInsets.all(UwSpace.xs),
              decoration: BoxDecoration(
                color: context.scheme.surface,
                borderRadius: BorderRadius.circular(99),
                border: Border.all(color: context.scheme.outlineVariant),
                boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: 0.16), blurRadius: 8, offset: const Offset(0, 2))],
              ),
              child: Row(
                children: [
                  for (final (i, item) in items.indexed)
                    Expanded(child: _Item(item: item, selected: i == index, collapsed: collapsed, duration: duration, onTap: () => onSelected(i))),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Item extends StatelessWidget {
  const _Item({required this.item, required this.selected, required this.collapsed, required this.duration, required this.onTap});
  final NavItem item;
  final bool selected;
  final bool collapsed;
  final Duration duration;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final color = selected ? context.scheme.primary : context.uw.muted;
    return Semantics(
      button: true,
      selected: selected,
      label: item.label,
      excludeSemantics: true,
      child: Tooltip(
        message: item.label,
        child: Material(
          color: selected ? context.scheme.primary.withValues(alpha: 0.16) : Colors.transparent,
          borderRadius: BorderRadius.circular(99),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onTap,
            child: ClipRect(
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Badge(isLabelVisible: item.badge, child: Icon(selected ? item.selectedIcon : item.icon, size: 22, color: color)),
                  AnimatedSize(
                    duration: duration,
                    curve: Curves.easeOut,
                    child: collapsed
                        ? const SizedBox(width: double.infinity)
                        : SizedBox(
                            height: 16,
                            width: double.infinity,
                            child: FittedBox(
                              fit: BoxFit.scaleDown,
                              child: Text(item.label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: color)),
                            ),
                          ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
