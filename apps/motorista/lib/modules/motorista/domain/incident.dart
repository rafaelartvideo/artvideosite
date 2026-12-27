import 'package:motorista_union/shared/utils/json.dart';

/// Categorias de ocorrência (as mesmas do CRM).
const incidentCategories = <String, String>{
  'absent': 'Cliente ausente',
  'address': 'Endereço incorreto',
  'vehicle': 'Problema no veículo',
  'damage': 'Avaria',
  'delay': 'Atraso',
  'other': 'Outros',
};

/// Ocorrência registrada em uma operação; a gestão a resolve pelo CRM.
class Incident {
  const Incident({required this.jobId, required this.category, required this.description, this.createdAt, this.resolvedAt, this.resolution = ''});
  factory Incident.fromJson(Json json) => Incident(
    jobId: str(json['job_id']),
    category: str(json['category']),
    description: str(json['description']),
    createdAt: parseDate(json['created_at']),
    resolvedAt: parseDate(json['resolved_at']),
    resolution: json['resolution'] == null ? '' : str(json['resolution']),
  );

  final String jobId;
  final String category;
  final String description;
  final DateTime? createdAt;
  final DateTime? resolvedAt;
  final String resolution;

  bool get open => resolvedAt == null;
  String get categoryLabel => incidentCategories[category] ?? 'Ocorrência';
}
