typedef Json = Map<String, dynamic>;
Json asJson(Object? value) =>
    value is Map ? Map<String, dynamic>.from(value) : {};
List<Json> rows(Object? value) => value is List
    ? value.whereType<Map>().map((v) => Map<String, dynamic>.from(v)).toList()
    : [];
String str(Object? value, [String fallback = '']) =>
    value == null || value.toString().trim().isEmpty
    ? fallback
    : value.toString();
bool completed(Json job) =>
    ['collected', 'received', 'delivered', 'cancelled'].contains(job['status']);
bool closeAllowed(List<Json> jobs) => jobs.every(
  (job) => ['received', 'delivered', 'cancelled'].contains(job['status']),
);
bool hasJourney(Json? context) =>
    context != null && asJson(context['shift'])['start_pending'] == false;
List<Json> orderedStops(List<Json> jobs, Json plan) {
  final rank = <String, int>{};
  for (final (index, stop) in rows(plan['stops']).indexed) {
    rank[str(stop['id'])] = index;
  }
  final result = jobs.where((j) => j['status'] != 'cancelled').toList();
  result.sort((a, b) {
    final cmp = (rank[str(a['id'])] ?? 999999).compareTo(
      rank[str(b['id'])] ?? 999999,
    );
    if (cmp != 0) return cmp;
    final date = str(
      a['window_start'],
      '9999',
    ).compareTo(str(b['window_start'], '9999'));
    return date == 0 ? str(a['id']).compareTo(str(b['id'])) : date;
  });
  return result;
}

String jobStatus(Json j, bool moving) {
  if (moving && ['assigned', 'loaded'].contains(j['status']))
    return 'Em deslocamento';
  return const {
        'assigned': 'Aguardando início',
        'loaded': 'Carregado',
        'arrived': 'No cliente',
        'collected': 'Coletado · falta receber na assistência',
        'received': 'Recebido',
        'delivered': 'Entregue',
        'cancelled': 'Cancelado',
      }[j['status']] ??
      'Solicitado';
}

String operation(Json j) => j['kind'] == 'pickup' ? 'Coleta' : 'Entrega';
String jobRef(Json j) =>
    j['order_number'] != null ? 'OS ${j['order_number']}' : 'Pré-OS';
