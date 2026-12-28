import 'dart:async';
import 'dart:math';

import 'package:material_ui/material_ui.dart';

/// Animações discretas e econômicas: um passo curto a cada intervalo, em vez de um quadro
/// contínuo. Com "remover animações" ligado no aparelho, ficam paradas.
class _Beat extends StatefulWidget {
  const _Beat({required this.every, required this.duration, required this.builder});
  final Duration every;
  final Duration duration;

  /// [beat] conta os passos; [t] vai de 0 a 1 dentro do passo atual.
  final Widget Function(BuildContext context, int beat, double t) builder;

  @override
  State<_Beat> createState() => _BeatState();
}

class _BeatState extends State<_Beat> with SingleTickerProviderStateMixin {
  late final AnimationController _step = AnimationController(vsync: this, duration: widget.duration, value: 1);
  Timer? _timer;
  int _beat = 0;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _timer?.cancel();
    _timer = null;
    if (MediaQuery.disableAnimationsOf(context)) {
      _step.value = 1;
      return;
    }
    // Fora da aba visível o TickerMode desliga; o temporizador não precisa pintar nada.
    _timer = Timer.periodic(widget.every, (_) {
      if (!mounted || !TickerMode.valuesOf(context).enabled) return;
      _beat++;
      _step.forward(from: 0);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _step.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => RepaintBoundary(
    child: AnimatedBuilder(animation: _step, builder: (context, _) => widget.builder(context, _beat, _step.value)),
  );
}

/// Relógio com os ponteiros andando, para um período em andamento.
class UwClockIcon extends StatelessWidget {
  const UwClockIcon({super.key, required this.color, this.size = 16});
  final Color color;
  final double size;

  @override
  Widget build(BuildContext context) => _Beat(
    every: const Duration(seconds: 1),
    duration: const Duration(milliseconds: 200),
    builder: (context, beat, t) => CustomPaint(size: Size.square(size), painter: _Clock(color, beat == 0 ? 0 : beat - 1 + t)),
  );
}

class _Clock extends CustomPainter {
  const _Clock(this.color, this.turn);
  final Color color;
  final double turn;

  @override
  void paint(Canvas canvas, Size size) {
    final stroke = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = size.width / 10
      ..strokeCap = StrokeCap.round;
    final center = size.center(Offset.zero);
    final radius = size.width / 2 - stroke.strokeWidth / 2;
    canvas.drawCircle(center, radius, stroke);
    // Ponteiro grande: 30° por passo. Ponteiro pequeno: um doze avos disso.
    void hand(double angle, double length) =>
        canvas.drawLine(center, center + Offset(sin(angle), -cos(angle)) * radius * length, stroke);
    hand(turn * pi / 6, 0.7);
    hand(2 * pi / 3 + turn * pi / 72, 0.45);
  }

  @override
  bool shouldRepaint(_Clock old) => old.turn != turn || old.color != color;
}

/// Ícone com um pulso leve de tempos em tempos (GPS ativo ou localizando).
class UwPulseIcon extends StatelessWidget {
  const UwPulseIcon({super.key, required this.icon, required this.color, this.size = 14, this.fast = false});
  final IconData icon;
  final Color color;
  final double size;
  final bool fast;

  @override
  Widget build(BuildContext context) => _Beat(
    every: Duration(milliseconds: fast ? 900 : 2400),
    duration: const Duration(milliseconds: 700),
    builder: (context, beat, t) {
      final wave = sin(t * pi);
      return Transform.scale(
        scale: 1 + 0.22 * wave,
        child: Icon(icon, size: size, color: color.withValues(alpha: 1 - 0.35 * wave)),
      );
    },
  );
}
