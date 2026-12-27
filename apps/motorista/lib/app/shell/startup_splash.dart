import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/config/app_config.dart';

/// Abertura exclusiva do Union World (independe da empresa selecionada). Só roda na
/// inicialização do aplicativo, dura ~1,25 s mais 0,25 s de saída e é desenhada com recursos
/// nativos do Flutter (sem pacotes de animação, sem acesso à rede). O resto do aplicativo carrega
/// por baixo enquanto ela toca.
///
/// Com "reduzir animações" ativado no aparelho, mostra o símbolo e o nome parados e sai assim que
/// o aplicativo está pronto.
class StartupSplash extends StatefulWidget {
  const StartupSplash({super.key, required this.ready, required this.onFinished});

  /// O aplicativo terminou de iniciar (sessão lida) e já pode aparecer.
  final bool ready;
  final VoidCallback onFinished;

  static const duration = Duration(milliseconds: 1250);
  static const exitDuration = Duration(milliseconds: 250);

  @override
  State<StartupSplash> createState() => _StartupSplashState();
}

class _StartupSplashState extends State<StartupSplash> with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(vsync: this, duration: StartupSplash.duration);
  bool _leaving = false;
  bool _reduced = false;
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    precacheImage(const AssetImage(symbolAsset), context);
    _reduced = MediaQuery.disableAnimationsOf(context);
    if (_reduced) {
      _controller.value = 1;
      WidgetsBinding.instance.addPostFrameCallback((_) => _maybeLeave());
    } else {
      _controller.forward().whenComplete(_maybeLeave);
    }
  }

  @override
  void didUpdateWidget(StartupSplash old) {
    super.didUpdateWidget(old);
    if (widget.ready && !old.ready) _maybeLeave();
  }

  void _maybeLeave() {
    if (!mounted || _leaving || !widget.ready || !_controller.isCompleted) return;
    setState(() => _leaving = true);
    // Sem animação de saída, o fim é avisado depois do quadro (nunca durante a construção).
    if (_reduced) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) widget.onFinished();
      });
    }
  }

  /// Toque para pular (o aplicativo nunca fica preso na abertura).
  void _skip() {
    if (!_controller.isCompleted) _controller.value = 1;
    _maybeLeave();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    final background = dark ? navy : Colors.white;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: _skip,
      child: AnimatedOpacity(
        opacity: _leaving ? 0 : 1,
        duration: _reduced ? Duration.zero : StartupSplash.exitDuration,
        curve: Curves.easeOut,
        onEnd: () {
          if (_leaving && !_reduced) widget.onFinished();
        },
        child: Material(
          color: background,
          child: Center(
            child: AnimatedBuilder(
              animation: _controller,
              builder: (context, _) => SplashContent(progress: _controller.value, dark: dark),
            ),
          ),
        ),
      ),
    );
  }
}

const symbolAsset = 'assets/brand/symbol.png';
const navy = Color(0xFF0A101C);
const _wordNavy = Color(0xFF0B1F55);
const _wordBlue = Color(0xFF1088EE);

/// Anel do símbolo oficial (assets/brand/symbol.png, 621 x 542 px): elipse inclinada medida sobre
/// a imagem. A luz orbital percorre exatamente esse traçado.
class OrbitGeometry {
  const OrbitGeometry();
  static const imageWidth = 621.0;
  static const imageHeight = 542.0;
  static const center = Offset(312, 300);
  static const semiMajor = 285.0;
  static const semiMinor = 98.0;
  static const rotation = -16 * math.pi / 180;

  /// Ponto do anel (em pixels da imagem) para o ângulo [t] da elipse.
  static Offset at(double t) {
    final x = semiMajor * math.cos(t);
    final y = semiMinor * math.sin(t);
    return Offset(
      center.dx + x * math.cos(rotation) - y * math.sin(rotation),
      center.dy + x * math.sin(rotation) + y * math.cos(rotation),
    );
  }
}

/// Conteúdo da abertura para um instante [progress] (0 a 1). Separado para ser testável.
class SplashContent extends StatelessWidget {
  const SplashContent({super.key, required this.progress, required this.dark});
  final double progress;
  final bool dark;

  static double _interval(double t, double begin, double end, Curve curve) =>
      curve.transform(((t - begin) / (end - begin)).clamp(0.0, 1.0));

  @override
  Widget build(BuildContext context) {
    final symbol = _interval(progress, 0, 0.40, Curves.easeOutCubic);
    final orbit = _interval(progress, 0.22, 0.78, Curves.easeInOutCubic);
    final name = _interval(progress, 0.55, 0.95, Curves.easeOut);
    const width = 168.0;
    const height = width * OrbitGeometry.imageHeight / OrbitGeometry.imageWidth;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Opacity(
          opacity: symbol,
          child: Transform.scale(
            scale: 0.88 + 0.12 * symbol,
            child: SizedBox(
              width: width,
              height: height,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  Image.asset(symbolAsset, fit: BoxFit.contain, filterQuality: FilterQuality.medium),
                  if (orbit > 0 && orbit < 1) CustomPaint(painter: OrbitPainter(orbit)),
                ],
              ),
            ),
          ),
        ),
        const SizedBox(height: 22),
        Opacity(
          opacity: name,
          child: Transform.translate(
            offset: Offset(0, 10 * (1 - name)),
            child: Text.rich(
              TextSpan(
                children: [
                  TextSpan(text: 'Union', style: TextStyle(color: dark ? Colors.white : _wordNavy)),
                  TextSpan(text: ' World', style: TextStyle(color: dark ? const Color(0xFF4DA8FF) : _wordBlue)),
                ],
              ),
              style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w800, letterSpacing: -0.5, height: 1.1),
              semanticsLabel: appName,
            ),
          ),
        ),
      ],
    );
  }
}

/// Luz que percorre o anel uma vez, com cauda que se apaga. Poucos círculos por quadro.
class OrbitPainter extends CustomPainter {
  const OrbitPainter(this.t);
  final double t;

  @override
  void paint(Canvas canvas, Size size) {
    final scale = size.width / OrbitGeometry.imageWidth;
    final fade = math.min(1.0, math.min(t / 0.12, (1 - t) / 0.12));
    const tail = 16;
    // Começa na ponta esquerda do anel e dá uma volta.
    final head = math.pi + 2 * math.pi * t;
    for (var i = tail; i >= 0; i--) {
      final back = i * 0.075;
      final p = OrbitGeometry.at(head - back) * scale;
      final strength = (1 - i / (tail + 1)) * fade;
      final radius = (9 - i * 0.38).clamp(2.0, 9.0) * scale * 1.6;
      canvas.drawCircle(
        p,
        radius * 1.9,
        Paint()
          ..color = const Color(0xFF19D3C5).withValues(alpha: 0.22 * strength)
          ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 4),
      );
      canvas.drawCircle(p, radius, Paint()..color = Colors.white.withValues(alpha: 0.85 * strength));
    }
  }

  @override
  bool shouldRepaint(OrbitPainter old) => old.t != t;
}
