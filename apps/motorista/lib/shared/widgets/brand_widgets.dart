import 'dart:io';

import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/core/config/app_config.dart';

const symbolAssetPath = 'assets/brand/symbol.png';
const fullLogoAssetPath = 'assets/brand/logo_full.png';

/// Símbolo oficial do Union World (marca do aplicativo, sem texto).
class UnionSymbol extends StatelessWidget {
  const UnionSymbol({super.key, this.height = 64});
  final double height;

  @override
  Widget build(BuildContext context) =>
      Image.asset(symbolAssetPath, height: height, semanticLabel: appName, filterQuality: FilterQuality.medium);
}

/// Logo oficial completo (símbolo e nome). O arquivo tem texto azul-marinho: no tema escuro
/// ele vai sobre uma base branca arredondada para manter a leitura e as cores originais.
class UnionFullLogo extends StatelessWidget {
  const UnionFullLogo({super.key, this.width = 240});
  final double width;

  @override
  Widget build(BuildContext context) {
    final logo = Image.asset(fullLogoAssetPath, width: width, semanticLabel: appName, filterQuality: FilterQuality.medium);
    if (Theme.of(context).brightness == Brightness.light) return logo;
    return DecoratedBox(
      decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(16)),
      child: Padding(padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10), child: logo),
    );
  }
}

/// Logo da empresa. Sem logo cadastrado (ou ainda não baixado), mostra as iniciais; o logo do
/// Union World nunca substitui o da empresa.
class OrganizationAvatar extends StatelessWidget {
  const OrganizationAvatar({super.key, required this.organizationId, required this.name, this.size = 40, this.compact = false});
  final String organizationId;
  final String name;
  final double size;
  final bool compact;

  static String initials(String name) {
    final words = name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
    if (words.isEmpty) return '?';
    if (words.length == 1) return words.first.characters.first.toUpperCase();
    return (words.first.characters.first + words.last.characters.first).toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final branding = AppScope.of(context).branding;
    final scheme = Theme.of(context).colorScheme;
    final radius = BorderRadius.circular(size * 0.22);
    return ListenableBuilder(
      listenable: branding,
      builder: (context, _) {
        final File? file = branding.logoFor(organizationId, compact: compact);
        return Semantics(
          label: 'Logo de $name',
          child: Container(
            width: size,
            height: size,
            decoration: BoxDecoration(
              color: file != null ? Colors.white : scheme.primaryContainer,
              borderRadius: radius,
              border: Border.all(color: scheme.outlineVariant),
            ),
            clipBehavior: Clip.antiAlias,
            alignment: Alignment.center,
            child: file != null
                ? Padding(
                    padding: EdgeInsets.all(size * 0.08),
                    child: Image.file(
                      file,
                      fit: BoxFit.contain,
                      cacheWidth: (size * 3).round(),
                      filterQuality: FilterQuality.medium,
                      errorBuilder: (_, _, _) => _Initials(name: name, size: size),
                    ),
                  )
                : _Initials(name: name, size: size),
          ),
        );
      },
    );
  }
}

class _Initials extends StatelessWidget {
  const _Initials({required this.name, required this.size});
  final String name;
  final double size;

  @override
  Widget build(BuildContext context) => Text(
    OrganizationAvatar.initials(name),
    style: TextStyle(
      fontSize: size * 0.38,
      fontWeight: FontWeight.w800,
      color: Theme.of(context).colorScheme.onPrimaryContainer,
    ),
  );
}
