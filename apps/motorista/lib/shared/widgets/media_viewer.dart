import 'package:material_ui/material_ui.dart';

/// Item do visualizador. A imagem original nunca é alterada: zoom e rotação são só de exibição.
class MediaItem {
  const MediaItem.image(ImageProvider this.image, {this.title = ''}) : isVideo = false;
  const MediaItem.video({this.title = ''}) : image = null, isVideo = true;

  final ImageProvider? image;
  final String title;
  final bool isVideo;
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
    if (item.isVideo) {
      return const _Message(icon: Icons.videocam_outlined, text: 'Vídeo gravado. A reprodução não está disponível aqui.');
    }
    return GestureDetector(
      onDoubleTapDown: (d) => _tap = d.localPosition,
      onDoubleTap: _doubleTap,
      child: InteractiveViewer(
        transformationController: current ? _zoom : null,
        minScale: 1,
        maxScale: 6,
        child: SizedBox.expand(
          child: RotatedBox(
            quarterTurns: current ? _turns : 0,
            child: Image(
              image: item.image!,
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
