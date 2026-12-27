import 'dart:io';

import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/media/photo_capture.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/media_viewer.dart';

/// Anexos de um formulário: miniaturas e os botões "Câmera" e "Anexar", lado a lado.
class AttachmentField extends StatelessWidget {
  const AttachmentField({
    super.key,
    required this.label,
    required this.items,
    required this.max,
    required this.onCamera,
    required this.onAttach,
    required this.onRemove,
    this.busy = false,
    this.hint = '',
  });

  final String label;
  final List<Attachment> items;
  final int max;
  final bool busy;
  final String hint;
  final VoidCallback onCamera;
  final VoidCallback onAttach;
  final ValueChanged<Attachment> onRemove;

  void _view(BuildContext context, Attachment item) => openMediaViewer(
    context,
    [
      for (final a in items)
        a.isVideo
            ? MediaItem.localVideo(File(a.path), title: label)
            : MediaItem.image(FileImage(File(a.path)), title: label),
    ],
    initial: items.indexOf(item),
  );

  @override
  Widget build(BuildContext context) {
    final full = items.length >= max;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(max > 1 ? '$label (${items.length}/$max)' : label, style: context.text.labelLarge?.copyWith(fontWeight: FontWeight.w700)),
        if (hint.isNotEmpty) Text(hint, style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
        const SizedBox(height: UwSpace.sm),
        if (items.isNotEmpty) ...[
          Wrap(
            spacing: UwSpace.sm,
            runSpacing: UwSpace.sm,
            children: [for (final item in items) _Thumb(item: item, onTap: () => _view(context, item), onRemove: () => onRemove(item))],
          ),
          const SizedBox(height: UwSpace.sm),
        ],
        Row(
          children: [
            Expanded(
              child: ActionButton(
                style: ActionStyle.outlined,
                label: 'Câmera',
                icon: Icons.photo_camera_outlined,
                onPressed: full || busy ? null : onCamera,
              ),
            ),
            const SizedBox(width: UwSpace.sm),
            Expanded(
              child: ActionButton(
                style: ActionStyle.outlined,
                label: 'Anexar',
                icon: Icons.attach_file_rounded,
                onPressed: full || busy ? null : onAttach,
              ),
            ),
          ],
        ),
        // Vale para os dois botões: conferir e copiar o arquivo pode levar um instante.
        if (busy) const Padding(padding: EdgeInsets.only(top: UwSpace.xs), child: LinearProgressIndicator()),
      ],
    );
  }
}

class _Thumb extends StatelessWidget {
  const _Thumb({required this.item, required this.onTap, required this.onRemove});
  final Attachment item;
  final VoidCallback onTap;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final length = item.duration;
    return SizedBox(
      width: 84,
      height: 84,
      child: Stack(
        fit: StackFit.expand,
        children: [
          Semantics(
            button: true,
            label: item.isVideo ? 'Abrir vídeo' : 'Abrir foto',
            child: GestureDetector(
              onTap: onTap,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(uwRadius),
                child: item.isVideo
                    ? ColoredBox(
                        color: Colors.black87,
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            const Icon(Icons.play_circle_outline_rounded, color: Colors.white, size: 32),
                            if (length != null)
                              Text(formatClip(length), style: const TextStyle(color: Colors.white, fontSize: 12)),
                          ],
                        ),
                      )
                    : Image.file(
                        File(item.path),
                        fit: BoxFit.cover,
                        cacheWidth: 240,
                        errorBuilder: (_, _, _) => ColoredBox(
                          color: context.scheme.surfaceContainerHighest,
                          child: Icon(Icons.image_outlined, color: context.uw.muted),
                        ),
                      ),
              ),
            ),
          ),
          Positioned(
            top: 0,
            right: 0,
            child: Semantics(
              button: true,
              label: 'Remover anexo',
              child: InkWell(
                onTap: onRemove,
                customBorder: const CircleBorder(),
                // Área de toque maior que o círculo desenhado.
                child: const Padding(
                  padding: EdgeInsets.all(UwSpace.xs),
                  child: CircleAvatar(
                    radius: 12,
                    backgroundColor: Colors.black54,
                    child: Icon(Icons.close_rounded, size: 16, color: Colors.white),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
