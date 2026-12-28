import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/job_media.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/media_viewer.dart';

Future<void> openStopMedia(BuildContext context, MotoristaController controller, Stop stop) => Navigator.of(context).push(
  MaterialPageRoute<void>(builder: (_) => StopMediaPage(controller: controller, stop: stop)),
);

/// Fotos e vídeos de uma parada, por grupo. Só o que aparece na tela é baixado.
class StopMediaPage extends StatefulWidget {
  const StopMediaPage({super.key, required this.controller, required this.stop});
  final MotoristaController controller;
  final Stop stop;

  @override
  State<StopMediaPage> createState() => _StopMediaPageState();
}

class _StopMediaPageState extends State<StopMediaPage> {
  late Future<List<JobMedia>> _media = widget.controller.stopMedia(widget.stop);

  void _retry() => setState(() {
    _media = widget.controller.stopMedia(widget.stop);
  });

  MediaItem _item(JobMedia m) {
    final title = m.group.title;
    Future<String?> url() => widget.controller.mediaUrl(m);
    return m.isVideo
        ? MediaItem.video(title: title, url: url)
        : MediaItem.remoteImage(url: url, title: title, quarterTurns: m.rotation ~/ 90);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text('Fotos e vídeos · ${widget.stop.orderLabel}', style: const TextStyle(fontSize: 16))),
    body: FutureBuilder<List<JobMedia>>(
      future: _media,
      builder: (context, state) {
        if (state.connectionState != ConnectionState.done) return const Center(child: CircularProgressIndicator());
        if (state.hasError) {
          return _Empty(
            icon: Icons.cloud_off_outlined,
            text: 'Não foi possível carregar. Confira a internet e tente de novo.',
            onRetry: _retry,
          );
        }
        final all = state.data ?? const [];
        if (all.isEmpty) {
          return const _Empty(icon: Icons.photo_library_outlined, text: 'Nenhuma foto ou vídeo nesta parada.');
        }
        final items = [for (final m in all) _item(m)];
        return CustomScrollView(
          slivers: [
            for (final group in MediaGroup.values)
              if (all.any((m) => m.group == group)) ...[
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
                    child: Text(group.title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                  ),
                ),
                SliverPadding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  sliver: SliverGrid.builder(
                    gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                      maxCrossAxisExtent: 130,
                      mainAxisSpacing: 8,
                      crossAxisSpacing: 8,
                    ),
                    itemCount: all.where((m) => m.group == group).length,
                    itemBuilder: (context, i) {
                      final index = all.indexWhere((m) => m.group == group) + i;
                      return JobMediaThumb(
                        key: ValueKey(all[index].key),
                        controller: widget.controller,
                        media: all[index],
                        onTap: () => openMediaViewer(context, items, initial: index),
                      );
                    },
                  ),
                ),
              ],
            const SliverToBoxAdapter(child: SizedBox(height: 24)),
          ],
        );
      },
    ),
  );
}

class JobMediaThumb extends StatefulWidget {
  const JobMediaThumb({super.key, required this.controller, required this.media, required this.onTap});
  final MotoristaController controller;
  final JobMedia media;
  final VoidCallback onTap;

  @override
  State<JobMediaThumb> createState() => _ThumbState();
}

class _ThumbState extends State<JobMediaThumb> {
  // Vídeo não é baixado para virar miniatura.
  late final Future<String?> _url = widget.media.isVideo ? Future.value() : widget.controller.mediaUrl(widget.media);

  @override
  Widget build(BuildContext context) {
    final video = widget.media.isVideo;
    final placeholder = Icon(video ? Icons.play_circle_outline_rounded : Icons.image_outlined, color: context.uw.muted);
    return Material(
      color: context.scheme.surfaceContainerHighest,
      borderRadius: BorderRadius.circular(10),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: widget.onTap,
        child: Semantics(
          label: '${video ? 'Vídeo' : 'Foto'}: ${widget.media.group.title}',
          button: true,
          child: FutureBuilder<String?>(
            future: _url,
            builder: (_, state) {
              final url = state.data;
              if (video || url == null) return Center(child: placeholder);
              return RotatedBox(
                quarterTurns: widget.media.rotation ~/ 90 % 4,
                child: Image.network(
                  url,
                  fit: BoxFit.cover,
                  cacheWidth: 300,
                  errorBuilder: (_, _, _) => Center(child: placeholder),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}

class _Empty extends StatelessWidget {
  const _Empty({required this.icon, required this.text, this.onRetry});
  final IconData icon;
  final String text;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(32),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 40, color: context.uw.muted),
          const SizedBox(height: 12),
          Text(text, textAlign: TextAlign.center, style: TextStyle(color: context.uw.muted)),
          if (onRetry != null) ...[
            const SizedBox(height: 12),
            OutlinedButton(onPressed: onRetry, child: const Text('Tentar novamente')),
          ],
        ],
      ),
    ),
  );
}
