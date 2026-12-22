import 'dart:async';
import 'dart:typed_data';

import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:uuid/uuid.dart';

import 'domain.dart';

const supabaseUrl = String.fromEnvironment('SUPABASE_URL');
const anonKey = String.fromEnvironment('SUPABASE_ANON_KEY');
const traccarUrl = '$supabaseUrl/functions/v1/field-tracking-traccar';

class DriverApi {
  final SupabaseClient db;
  DriverApi(this.db);
  String get uid => db.auth.currentUser!.id;
  Future<dynamic> rpc(String name, Json params) async =>
      await db.rpc(name, params: params).timeout(const Duration(seconds: 20));
  Future<void> login(String user, String password) async {
    final result = await db.functions
        .invoke(
          'username-auth',
          body: {
            'action': 'login',
            'username': user.trim().toLowerCase(),
            'password': password,
          },
        )
        .timeout(const Duration(seconds: 25));
    final data = asJson(result.data);
    if (data['refresh_token'] == null)
      throw StateError('Credenciais inválidas ou acesso indisponível.');
    await db.auth.setSession(data['refresh_token'] as String);
    unawaited(audit('login'));
  }

  Future<void> audit(String action) async {
    try {
      await rpc('record_user_auth_activity', {'p_action': action});
    } catch (_) {}
  }

  Future<Json> access(String? preferred) async {
    final a = asJson(
      await rpc('load_auth_access_v1', {
        'p_preferred_organization_id': preferred,
      }),
    );
    final org = asJson(a['activeOrganization']);
    final id = str(org['organization_id']);
    if (id.isEmpty ||
        asJson(a['employee'])['is_active'] != true ||
        !(a['permissions'] is List &&
            (a['permissions'] as List).contains('field_tracking.share')) ||
        !(a['modules'] is List &&
            (a['modules'] as List).contains('field_tracking'))) {
      throw StateError('Acesso ao painel do motorista não habilitado.');
    }
    final window = a.containsKey('accessWindow')
        ? asJson(a['accessWindow'])
        : asJson(
            await rpc('check_my_employee_crm_access_hours_v2', {
              'p_organization_id': id,
            }),
          );
    if (await rpc('is_my_logistics_driver_v1', {'p_organization_id': id}) !=
        true)
      throw StateError('Motorista não vinculado à empresa.');
    if (window['allowed'] != true)
      throw StateError('Fora do horário de acesso autorizado.');
    return a;
  }

  Future<Json?> context(String org) async {
    final v = await rpc('driver_portal_context', {'p_org': org});
    return v == null ? null : asJson(v);
  }

  Future<List<Json>> jobs(String org, String shift) async => rows(
    await db
        .from('logistics_jobs')
        .select(
          'id,order_id,order_number,pickup_contact,pickup_equipment,kind,status,address,window_start,window_end,notes,recipient',
        )
        .eq('organization_id', org)
        .eq('shift_id', shift)
        .order('window_start')
        .limit(201),
  );
  Future<Json> plan(String org, String shift) async => asJson(
    await db
        .from('logistics_route_plans')
        .select(
          'stops,origin_address,origin_lat,origin_lon,destination,return_to_origin',
        )
        .eq('organization_id', org)
        .eq('shift_id', shift)
        .order('created_at', ascending: false)
        .limit(1)
        .maybeSingle(),
  );
  Future<Json> equipment(String org, String job) async =>
      asJson(await rpc('driver_job_equipment', {'p_org': org, 'p_job': job}));
  Future<String?> label(String org, String job) async {
    final path = await rpc('driver_delivery_label_path', {
      'p_org': org,
      'p_job': job,
    });
    if (path is! String || path.isEmpty) return null;
    return db.storage.from('service-images').createSignedUrl(path, 300);
  }

  Future<void> validateTracker(
    String org,
    String shift,
    String identifier,
  ) async {
    if (await rpc('verify_driver_mobile_tracker_v1', {
          'p_org': org,
          'p_shift': shift,
          'p_identifier': identifier,
        }) !=
        true) {
      throw StateError(
        'Identificador não corresponde ao rastreador desta jornada.',
      );
    }
  }

  Future<void> begin(String org, String shift) async {
    await rpc('driver_begin_journey_v2', {
      'p_org': org,
      'p_shift': shift,
      'p_lat': null,
      'p_lon': null,
      'p_accuracy': null,
      'p_recorded': null,
    });
  }

  Future<void> displacement(String org, String job) async {
    await rpc('driver_start_displacement', {'p_org': org, 'p_job': job});
  }

  Future<void> advance(
    String org,
    Json job,
    String target, {
    String? recipient,
    String? notes,
  }) async {
    final result = await db
        .from('logistics_jobs')
        .update({'status': target, 'recipient': recipient, 'notes': notes})
        .eq('organization_id', org)
        .eq('id', job['id'])
        .eq('status', job['status'])
        .select('id');
    if (result.length != 1)
      throw StateError('Operação alterada. Atualize a jornada.');
  }

  Future<void> photo(String org, String job, Uint8List data) async {
    if (data.isEmpty || data.length > 5 * 1024 * 1024)
      throw StateError('Foto inválida ou maior que 5 MB.');
    final path = '$org/$job/$uid/photo-${const Uuid().v4()}.jpg';
    await db.storage
        .from('logistics-evidence')
        .uploadBinary(
          path,
          data,
          fileOptions: const FileOptions(
            contentType: 'image/jpeg',
            upsert: false,
          ),
        );
  }

  Future<void> close(String org, String shift, String notes) async {
    await rpc('driver_finish_own_shift', {
      'p_org': org,
      'p_shift': shift,
      'p_final': null,
      'p_cargo': true,
      'p_notes': notes,
    });
  }

  Future<List<Json>> expenses(String org, String shift) async => rows(
    await db
        .from('logistics_expenses')
        .select('id,category,amount,description,liters,created_at')
        .eq('organization_id', org)
        .eq('shift_id', shift)
        .order('created_at', ascending: false)
        .limit(501),
  );
  Future<void> addExpense(String org, String shift, Json values) async {
    await db.from('logistics_expenses').insert({
      ...values,
      'organization_id': org,
      'shift_id': shift,
    });
  }

  Future<Json> history(String org, int page) async => asJson(
    await rpc('logistics_closed_history', {'p_org': org, 'p_page': page}),
  );
  Future<Json> detail(String org, String shift) async => asJson(
    await rpc('logistics_closed_detail', {
      'p_org': org,
      'p_shift': shift,
      'p_driver_only': true,
    }),
  );
  Future<void> accept(String org, Json term) async {
    await rpc('accept_organization_term_v1', {
      'p_organization_id': org,
      'p_term_id': term['id'],
      'p_term_version': term['version'],
    });
  }
}
