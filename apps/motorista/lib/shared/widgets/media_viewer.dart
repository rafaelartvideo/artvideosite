import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:video_player/video_player.dart';

/// Item do visualizador. A imagem original nunca é alterada: zoom e rotação são só de exibição.
class MediaItem {
  const MediaItem.image(ImageProvider this.image, {this.title = '', this.quarterTurns = 0})
    : isVideo = false,
      url = null,
      file = null;

  /// Vídeo, com o endereço pedido só quando a página aparece.
  const MediaItem.video({this.title = '', this.url}) : image = null, quarterTurns = 0, isVideo = true, file = null;

  /// Vídeo guardado no aparelho (antes do envio).
  const MediaItem.localVideo(File this.file, {this.title = ''}) : image = null, url = null, quarterTurns = 0, isVideo = true;

  /// Imagem cujo endereço é pedido só quando a página aparece.
  const MediaItem.remoteImage({required Future<String?> Function() this.url, this.title = '', this.quarterTurns = 0})
    : image = null,
      isVideo = false,
      file = null;

  final ImageProvider? image;
  final Future<String?> Function()? url;
  final File? file;
  final String title;
  final bool isVideo;

  /// Rotação já definida no cadastro; o motorista pode girar a partir dela.
  final int quarterTurns;
}

/// Visualizador em tela cheia usado por todas as imagens do aplicativo.
Future<void> openMediaViewer(BuildContext context, List<MediaItem> items, {int initial = 0}) async {
  if (items.isEmpty) return;
  await Navigator.of(context).push(
    MaterialPageRoute<void>(
      fullscreenDialog: true,
      builder: (_) => MediaViewer(items: items, initial: initial.clamp(0, items.length - 1)),
    ),
  );
}

class MediaViewer extends StatefulWidget {
  const MediaViewer({super.key, required this.items, this.initial = 0});
  final List<MediaItem> items;
  final int initial;

  @override
  State<MediaViewer> createState() => _MediaViewerState();
}

class _MediaViewerState extends State<MediaViewer> {
  late final PageController _pages = PageController(initialPage: widget.initial);
  final TransformationController _zoom = TransformationController();
  late int _index = widget.initial;
  int _turns = 0;
  bool _zoomed = false;
  Offset _tap = Offset.zero;

  static const _doubleTapScale = 2.5;

  @override
  void initState() {
    super.initState();
    _zoom.addListener(_onZoom);
  }

  @override
  void dispose() {
    _zoom.removeListener(_onZoom);
    _zoom.dispose();
    _pages.dispose();
    super.dispose();
  }

  void _onZoom() {
    final zoomed = _zoom.value.getMaxScaleOnAxis() > 1.01;
    if (zoomed != _zoomed) setState(() => _zoomed = zoomed);
  }

  void _reset() {
    _zoom.value = Matrix4.identity();
    setState(() => _turns = 0);
  }

  void _rotate(int by) {
    _zoom.value = Matrix4.identity();
    setState(() => _turns = (_turns + by) % 4);
  }

  void _doubleTap() {
    if (_zoomed) {
      _zoom.value = Matrix4.identity();
      return;
    }
    const s = _doubleTapScale;
    _zoom.value = Matrix4.identity()
      ..translateByDouble(-_tap.dx * (s - 1), -_tap.dy * (s - 1), 0, 1)
      ..scaleByDouble(s, s, 1, 1);
  }

  @override
  Widget build(BuildContext context) {
    final item = widget.items[_index];
    final total = widget.items.length;
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        leading: IconButton(
          tooltip: 'Fechar',
          icon: const Icon(Icons.close_rounded),
          onPressed: () => Navigator.of(context).maybePop(),
        ),
        title: Text(item.title, style: const TextStyle(color: Colors.white, fontSize: 15)),
        actions: [
          if (total > 1)
            Center(
              child: Padding(
                padding: const EdgeInsets.only(right: 16),
                child: Text('${_index + 1}/$total', style: const TextStyle(color: Colors.white70)),
              ),
            ),
        ],
      ),
      body: PageView.builder(
        controller: _pages,
        itemCount: total,
        physics: _zoomed ? const NeverScrollableScrollPhysics() : null,
        onPageChanged: (i) {
          _zoom.value = Matrix4.identity();
          setState(() {
            _index = i;
            _turns = 0;
          });
        },
        itemBuilder: (context, i) => _page(widget.items[i], current: i == _index),
      ),
      bottomNavigationBar: item.isVideo
          ? null
          : SafeArea(
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  _tool(Icons.rotate_left_rounded, 'Girar à esquerda', () => _rotate(-1)),
                  _tool(Icons.center_focus_strong_rounded, 'Restaurar', _reset),
                  _tool(Icons.rotate_right_rounded, 'Girar à direita', () => _rotate(1)),
                ],
              ),
            ),
    );
  }

  Widget _tool(IconData icon, String tooltip, VoidCallback onTap) =>
      IconButton(tooltip: tooltip, onPressed: onTap, color: Colors.white, iconSize: 28, icon: Icon(icon));

  Widget _page(MediaItem item, {required bool current}) {
    final url = item.url;
    if (item.isVideo) {
      final file = item.file;
      if (file != null) return _Video(key: ValueKey(item), file: file, active: current);
      if (url == null) {
        return const _Message(icon: Icons.videocam_outlined, text: 'Vídeo gravado. A reprodução não está disponível aqui.');
      }
      return _Remote(key: ValueKey(item), load: url, builder: (address) => _Video(url: address, active: current));
    }
    final image = item.image;
    if (image == null) {
      return _Remote(key: ValueKey(item), load: url!, builder: (address) => _image(NetworkImage(address), item, current));
    }
    return _image(image, item, current);
  }

  Widget _image(ImageProvider image, MediaItem item, bool current) {
    return GestureDetector(
      onDoubleTapDown: (d) => _tap = d.localPosition,
      onDoubleTap: _doubleTap,
      child: InteractiveViewer(
        transformationController: current ? _zoom : null,
        minScale: 1,
        maxScale: 6,
        child: SizedBox.expand(
          child: RotatedBox(
            quarterTurns: (item.quarterTurns + (current ? _turns : 0)) % 4,
            child: Image(
              image: image,
              fit: BoxFit.contain,
              frameBuilder: (_, child, frame, sync) => sync || frame != null
                  ? child
                  : const Center(child: CircularProgressIndicator(color: Colors.white)),
              errorBuilder: (_, _, _) =>
                  const _Message(icon: Icons.broken_image_outlined, text: 'Não foi possível abrir a imagem.'),
            ),
          ),
        ),
      ),
    );
  }
}

/// Pede o endereço do arquivo uma vez, quando a página é montada.
class _Remote extends StatefulWidget {
  const _Remote({super.key, required this.load, required this.builder});
  final Future<String?> Function() load;
  final Widget Function(String url) builder;

  @override
  State<_Remote> createState() => _RemoteState();
}

class _RemoteState extends State<_Remote> {
  late final Future<String?> _url = widget.load();

  @override
  Widget build(BuildContext context) => FutureBuilder<String?>(
    future: _url,
    builder: (_, state) {
      if (state.connectionState != ConnectionState.done) {
        return const Center(child: CircularProgressIndicator(color: Colors.white));
      }
      final url = state.data;
      return url == null
          ? const _Message(icon: Icons.cloud_off_outlined, text: 'Arquivo indisponível. Confira a internet e tente de novo.')
          : widget.builder(url);
    },
  );
}

class _Video extends StatefulWidget {
  const _Video({super.key, this.url, this.file, required this.active});
  final String? url;
  final File? file;

  /// Só a página visível toca; ao deslizar, o vídeo pausa.
  final bool active;

  @override
  State<_Video> createState() => _VideoState();
}

class _VideoState extends State<_Video> {
  late final VideoPlayerController _video = widget.file != null
      ? VideoPlayerController.file(widget.file!)
      : VideoPlayerController.networkUrl(Uri.parse(widget.url!));
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _video.initialize().then(
      (_) {
        if (mounted) setState(() {});
      },
      onError: (_) {
        if (mounted) setState(() => _failed = true);
      },
    );
  }

  @override
  void didUpdateWidget(_Video old) {
    super.didUpdateWidget(old);
    if (!widget.active && _video.value.isPlaying) _video.pause();
  }

  @override
  void dispose() {
    _video.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_failed) return const _Message(icon: Icons.videocam_off_outlined, text: 'Não foi possível reproduzir o vídeo.');
    return ValueListenableBuilder<VideoPlayerValue>(
      valueListenable: _video,
      builder: (_, value, _) {
        if (!value.isInitialized) return const Center(child: CircularProgressIndicator(color: Colors.white));
        return Stack(
          alignment: Alignment.center,
          children: [
            Center(child: AspectRatio(aspectRatio: value.aspectRatio, child: VideoPlayer(_video))),
            IconButton(
              tooltip: value.isPlaying ? 'Pausar' : 'Reproduzir',
              iconSize: 64,
              color: Colors.white.withValues(alpha: value.isPlaying ? 0.35 : 0.9),
              icon: Icon(value.isPlaying ? Icons.pause_circle_filled_rounded : Icons.play_circle_filled_rounded),
              onPressed: () => value.isPlaying ? _video.pause() : _video.play(),
            ),
            Positioned(left: 12, right: 12, bottom: 12, child: VideoProgressIndicator(_video, allowScrubbing: true)),
          ],
        );
      },
    );
  }
}

class _Message extends StatelessWidget {
  const _Message({required this.icon, required this.text});
  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(32),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, color: Colors.white70, size: 48),
          const SizedBox(height: 12),
          Text(text, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white70)),
        ],
      ),
    ),
  );
}
