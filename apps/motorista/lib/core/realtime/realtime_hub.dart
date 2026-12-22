import 'dart:async';

import 'package:supabase_flutter/supabase_flutter.dart' hide toDouble;

/// Ponto único das assinaturas em tempo real. Toda assinatura é registrada aqui, para ser
/// encerrada ao sair da conta, trocar de empresa ou fechar o módulo (nada fica aberto à toa).
class RealtimeHub {
  RealtimeHub(this._db);
  final SupabaseClient _db;
  final Map<String, RealtimeChannel> _channels = {};

  /// Assina mudanças de uma tabela filtradas por `column = value`.
  /// Devolve a função que cancela. Assinar o mesmo canal de novo substitui o anterior.
  void Function() listen({
    required String channel,
    required String table,
    required String column,
    required String value,
    required void Function() onChange,
  }) => listenMany(
    channel: channel,
    sources: [(table: table, column: column, value: value)],
    onChange: onChange,
  );

  void Function() listenMany({
    required String channel,
    required List<({String table, String column, String value})> sources,
    required void Function() onChange,
  }) {
    _close(channel);
    final ch = _db.channel(channel);
    for (final s in sources) {
      ch.onPostgresChanges(
        event: PostgresChangeEvent.all,
        schema: 'public',
        table: s.table,
        filter: PostgresChangeFilter(type: PostgresChangeFilterType.eq, column: s.column, value: s.value),
        callback: (_) => onChange(),
      );
    }
    ch.subscribe();
    _channels[channel] = ch;
    return () => _close(channel, only: ch);
  }

  void _close(String channel, {RealtimeChannel? only}) {
    final current = _channels[channel];
    if (current == null || (only != null && !identical(current, only))) return;
    _channels.remove(channel);
    unawaited(_db.removeChannel(current));
  }

  int get openChannels => _channels.length;

  /// Encerra tudo (saída da conta).
  void closeAll() {
    for (final ch in _channels.values.toList()) {
      unawaited(_db.removeChannel(ch));
    }
    _channels.clear();
  }
}
