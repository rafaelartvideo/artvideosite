import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'domain.dart';
import 'gps.dart';

const blue = Color(0xff1642db);
const store = FlutterSecureStorage();
String date(Object? v) {
  final d = DateTime.tryParse(str(v));
  return d == null ? '—' : DateFormat('dd/MM/yyyy • HH:mm').format(d.toLocal());
}

String hour(Object? v) {
  final d = DateTime.tryParse(str(v));
  return d == null ? '—' : DateFormat('HH:mm').format(d.toLocal());
}

String money(Object? value) => NumberFormat.currency(
  locale: 'pt_BR',
  symbol: r'R$',
).format(num.tryParse(str(value)) ?? 0);
String message(Object e) => e is PostgrestException
    ? e.message
    : e is StateError
    ? e.message
    : 'Não foi possível concluir. Verifique a conexão e tente novamente.';

class SecureSessionStorage extends LocalStorage {
  static const key = 'union-motorista-session';
  @override
  Future<void> initialize() async {}
  @override
  Future<String?> accessToken() => store.read(key: key);
  @override
  Future<bool> hasAccessToken() => store.containsKey(key: key);
  @override
  Future<void> persistSession(String persistSessionString) =>
      store.write(key: key, value: persistSessionString);
  @override
  Future<void> removePersistedSession() => store.delete(key: key);
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  if (supabaseUrl.isEmpty || anonKey.isEmpty) {
    runApp(
      const MaterialApp(
        home: Scaffold(
          body: Center(child: Text('Configuração do aplicativo indisponível.')),
        ),
      ),
    );
    return;
  }
  await Supabase.initialize(
    url: supabaseUrl,
    publishableKey: anonKey,
    authOptions: FlutterAuthClientOptions(
      localStorage: SecureSessionStorage(),
      detectSessionInUri: false,
    ),
  );
  runApp(MotoristaApp(api: DriverApi(Supabase.instance.client)));
}

class MotoristaApp extends StatelessWidget {
  const MotoristaApp({super.key, required this.api});
  final DriverApi api;
  ThemeData theme(Brightness brightness) {
    final dark = brightness == Brightness.dark;
    final colors = ColorScheme.fromSeed(
      seedColor: blue,
      brightness: brightness,
      primary: dark ? const Color(0xff91a9ff) : blue,
      surface: dark ? const Color(0xff111827) : Colors.white,
    );
    return ThemeData(
      useMaterial3: true,
      colorScheme: colors,
      scaffoldBackgroundColor: dark
          ? const Color(0xff0b1220)
          : const Color(0xfff3f5f9),
      cardTheme: CardThemeData(
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(color: colors.outlineVariant),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
        filled: true,
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(0, 48),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
    debugShowCheckedModeBanner: false,
    title: 'Motorista Union',
    theme: theme(Brightness.light),
    darkTheme: theme(Brightness.dark),
    home: DriverHome(api: api),
  );
}

class DriverHome extends StatefulWidget {
  const DriverHome({super.key, required this.api});
  final DriverApi api;
  @override
  State<DriverHome> createState() => _DriverHomeState();
}

class _DriverHomeState extends State<DriverHome> with WidgetsBindingObserver {
  final gps = JourneyGps();
  final user = TextEditingController(), pass = TextEditingController();
  Timer? timer;
  StreamSubscription<AuthState>? authSubscription;
  Json? access, current;
  Json plan = {};
  List<Json> jobs = [];
  bool jobsReady = false;
  bool busy = false,
      loading = true,
      refreshing = false,
      gpsOn = false,
      obscure = true;
  String error = '', gpsError = '', identifier = '';
  String? preferred;
  DriverApi get api => widget.api;
  String get org =>
      str(asJson(access?['activeOrganization'])['organization_id']);
  Json get shift => asJson(current?['shift']);
  String get shiftId => str(shift['id']);
  Json get vehicle => asJson(current?['vehicle']);
  Json get tracker => asJson(current?['tracker']);
  String get trackerKey => 'tracker:${api.uid}:$org:${tracker['id']}';
  bool get active => hasJourney(current);
  List<Json> get pendingTerms => rows(access?['pendingTerms']);
  bool get signedIn => api.db.auth.currentUser != null;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    authSubscription = api.db.auth.onAuthStateChange.listen((data) {
      if (data.event == AuthChangeEvent.signedOut) {
        unawaited(gps.stop());
        if (mounted)
          setState(() {
            access = null;
            current = null;
            jobs = [];
            gpsOn = false;
            loading = false;
          });
      }
    });
    unawaited(initial());
    timer = Timer.periodic(const Duration(seconds: 20), (_) {
      if (!busy) unawaited(refresh());
    });
  }

  Future<void> initial() async {
    // Fail closed on cold launch: no orphaned tracker outside a validated session.
    try {
      await gps.stop();
    } catch (_) {}
    await refresh();
    if (mounted) setState(() => loading = false);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && !busy) unawaited(refresh());
  }

  @override
  void dispose() {
    timer?.cancel();
    authSubscription?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    user.dispose();
    pass.dispose();
    super.dispose();
  }

  Future<void> refresh({bool syncGps = true}) async {
    if (refreshing) return;
    refreshing = true;
    try {
      if (!signedIn) {
        await gps.stop();
        return;
      }
      final a = await api.access(preferred);
      final o = str(asJson(a['activeOrganization'])['organization_id']);
      final terms = rows(a['pendingTerms']);
      if (terms.isNotEmpty) {
        await gps.stop();
        if (mounted)
          setState(() {
            access = a;
            current = null;
            jobs = [];
            gpsOn = false;
            error = '';
          });
        return;
      }
      final c = await api.context(o);
      final s = str(asJson(c?['shift'])['id']);
      final t = str(asJson(c?['tracker'])['id']);
      final key = 'tracker:${api.uid}:$o:$t';
      final id = c == null ? '' : await store.read(key: key) ?? '';
      // Stop immediately when server confirms there is no active journey, before any list query.
      if (!hasJourney(c)) await gps.stop();
      if (mounted)
        setState(() {
          if (shiftId != s) {
            jobs = [];
            plan = {};
            jobsReady = false;
          }
          access = a;
          current = c;
          identifier = id;
          error = '';
        });
      if (syncGps) {
        try {
          await gps.sync(api, o, c, id);
          if (mounted)
            setState(() {
              gpsOn = hasJourney(c);
              gpsError = '';
            });
        } catch (e) {
          if (e is StateError) {
            await gps.stop();
          }
          final running = await gps.running();
          if (mounted)
            setState(() {
              gpsOn = running;
              gpsError = message(e);
            });
        }
      }
      if (c != null) {
        final list = await api.jobs(o, s);
        final p = await api.plan(o, s);
        if (mounted && shiftId == s)
          setState(() {
            jobs = list;
            plan = p;
            jobsReady = true;
          });
      }
    } catch (e) {
      // Network interruption during a known active journey does not stop the SDK buffer.
      // Explicit access denial is different: stop and prevent further operations.
      if (e is StateError) {
        await gps.stop();
        if (mounted)
          setState(() {
            current = null;
            gpsOn = false;
            access = null;
            jobs = [];
          });
      }
      if (mounted) setState(() => error = message(e));
    } finally {
      refreshing = false;
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> action(Future<void> Function() run, {bool reload = true}) async {
    if (busy || refreshing) return;
    setState(() {
      busy = true;
      error = '';
    });
    String? failure;
    try {
      await run();
    } catch (e) {
      failure = message(e);
    } finally {
      if (reload) await refresh();
      if (mounted)
        setState(() {
          busy = false;
          if (failure != null) error = failure;
        });
    }
  }

  Future<void> login() => action(() async {
    await api.login(user.text, pass.text);
    pass.clear();
  });
  Future<void> logout() async {
    await action(() async {
      await gps.stop();
      await api.audit('logout');
      await api.db.auth.signOut();
      if (mounted)
        setState(() {
          access = null;
          current = null;
          jobs = [];
          gpsOn = false;
          preferred = null;
        });
    }, reload: false);
  }

  Future<void> pair() async {
    final input = TextEditingController(text: identifier);
    final id = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Vincular GPS'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text(
              'Use o identificador do Traccar fornecido pela gestão. Não é necessário instalar outro aplicativo.',
            ),
            const SizedBox(height: 16),
            TextField(
              controller: input,
              decoration: const InputDecoration(labelText: 'Identificador'),
              autocorrect: false,
              enableSuggestions: false,
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, input.text.trim()),
            child: const Text('Vincular'),
          ),
        ],
      ),
    );
    input.dispose();
    if (id == null || id.isEmpty || !mounted) return;
    await action(() async {
      await api.validateTracker(org, shiftId, id);
      await gps.stop();
      await store.write(key: trackerKey, value: id);
      identifier = id;
    });
  }

  Future<void> start() async {
    if (current == null || active) return;
    await action(() async {
      await gps.preflight(api, org, current!, identifier);
      await api.begin(org, shiftId);
      // The active state is re-read from the database before arming the service.
    });
  }

  Future<void> finish() async {
    final notes = TextEditingController();
    bool cargo = false;
    final accepted = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, change) => AlertDialog(
          title: const Text('Encerrar jornada'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                'O rastreamento será desligado. Confirme a conferência da carga.',
              ),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Carga conferida'),
                value: cargo,
                onChanged: (v) => change(() => cargo = v == true),
              ),
              TextField(
                controller: notes,
                maxLength: 1000,
                maxLines: 3,
                decoration: const InputDecoration(
                  labelText: 'Observações / avarias',
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: cargo ? () => Navigator.pop(ctx, true) : null,
              child: const Text('Encerrar'),
            ),
          ],
        ),
      ),
    );
    final text = notes.text;
    notes.dispose();
    if (accepted != true || !mounted) return;
    await action(() async {
      await gps.stop();
      if (mounted) setState(() => gpsOn = false);
      await api.close(org, shiftId, text);
      if (mounted)
        setState(() {
          current = null;
          jobs = [];
        });
    });
  }

  Future<void> openMap(Json job) async {
    final coords = rows(plan['stops'])
        .where((p) => p['id'] == job['id'])
        .firstOrNull;
    final point =
        coords != null &&
            coords['latitude'] != null &&
            coords['longitude'] != null
        ? '${coords['latitude']},${coords['longitude']}'
        : str(job['address']);
    if (point.isEmpty) return;
    final url = Uri.https('www.google.com', '/maps/dir/', {
      'api': '1',
      'destination': point,
      'travelmode': 'driving',
    });
    if (!await launchUrl(url, mode: LaunchMode.externalApplication) && mounted)
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Não foi possível abrir o mapa.')),
      );
  }

  Future<void> confirm(Json job) async {
    final result = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (ctx) => ProofSheet(api: api, org: org, job: job),
    );
    if (result == true && mounted) await refresh();
  }

  @override
  Widget build(BuildContext context) {
    if (loading)
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (!signedIn) return loginPage(context);
    if (access == null)
      return Scaffold(
        appBar: AppBar(
          title: const Text('Motorista Union'),
          actions: [
            IconButton(
              onPressed: busy ? null : logout,
              icon: const Icon(Icons.logout),
              tooltip: 'Sair',
            ),
          ],
        ),
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.lock_outline, size: 40),
                const SizedBox(height: 12),
                Text(
                  error.isEmpty ? 'Consultando acesso…' : error,
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: busy ? null : () => action(() async {}),
                  child: const Text('Tentar novamente'),
                ),
              ],
            ),
          ),
        ),
      );
    if (pendingTerms.isNotEmpty) return termsPage();
    final palette = Theme.of(context).colorScheme;
    final name = str(asJson(access?['employee'])['full_name'], 'Motorista');
    final companies = rows(access?['organizations']);
    final stops = orderedStops(jobs, plan);
    final done = stops.where(completed).length;
    final contactMap = {
      for (final c in rows(current?['contacts'])) str(c['id']): c,
    };
    final moving = {
      for (final d in rows(current?['displacements'])) str(d['job_id']),
    };
    return Scaffold(
      appBar: AppBar(
        backgroundColor: palette.surface,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Jornada',
              style: TextStyle(fontWeight: FontWeight.w800, fontSize: 22),
            ),
            Text(name, style: Theme.of(context).textTheme.labelMedium),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Atualizar',
            onPressed: busy ? null : () => refresh(),
            icon: const Icon(Icons.refresh),
          ),
          PopupMenuButton<String>(
            tooltip: 'Menu',
            onSelected: (item) async {
              if (item == 'history') {
                await Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => HistoryPage(api: api, org: org),
                  ),
                );
              }
              if (item == 'expenses' && active) {
                await Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) =>
                        ExpensesPage(api: api, org: org, shift: shiftId),
                  ),
                );
              }
              if (item == 'vehicle' && current != null) {
                await showDialog<void>(
                  context: context,
                  builder: (ctx) => AlertDialog(
                    title: const Text('Veículo'),
                    content: Text(
                      '${vehicle['name']} • ${vehicle['plate']}\n${str(vehicle['brand'])} ${str(vehicle['model'])}',
                    ),
                    actions: [
                      TextButton(
                        onPressed: () => Navigator.pop(ctx),
                        child: const Text('Fechar'),
                      ),
                    ],
                  ),
                );
              }
              if (item == 'pair') await pair();
              if (item == 'logout') await logout();
            },
            itemBuilder: (_) => [
              const PopupMenuItem(
                value: 'history',
                child: Text('Histórico de jornadas'),
              ),
              if (active)
                const PopupMenuItem(value: 'expenses', child: Text('Despesas')),
              if (current != null)
                const PopupMenuItem(value: 'vehicle', child: Text('Veículo')),
              if (current != null)
                const PopupMenuItem(value: 'pair', child: Text('Vincular GPS')),
              const PopupMenuItem(value: 'logout', child: Text('Sair')),
            ],
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: refresh,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 28),
          children: [
            if (companies.length > 1)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: DropdownButtonFormField<String>(
                  initialValue: org,
                  decoration: const InputDecoration(labelText: 'Empresa'),
                  items: companies
                      .map(
                        (c) => DropdownMenuItem(
                          value: str(c['organization_id']),
                          child: Text(str(c['organization_name'])),
                        ),
                      )
                      .toList(),
                  onChanged: busy || active
                      ? null
                      : (v) => action(() async {
                          await gps.stop();
                          preferred = v;
                        }),
                ),
              ),
            if (error.isNotEmpty)
              banner(error, Icons.error_outline, palette.error),
            if (busy) const LinearProgressIndicator(),
            if (current == null)
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(28),
                  child: Column(
                    children: [
                      Icon(
                        Icons.route_outlined,
                        size: 58,
                        color: palette.primary,
                      ),
                      const SizedBox(height: 16),
                      Text(
                        'Nenhuma jornada aberta',
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                      const SizedBox(height: 8),
                      const Text(
                        'Aguarde a gestão atribuir a próxima jornada.',
                        textAlign: TextAlign.center,
                      ),
                      const SizedBox(height: 12),
                      const Chip(
                        avatar: Icon(Icons.location_off_outlined, size: 18),
                        label: Text('GPS desligado'),
                      ),
                    ],
                  ),
                ),
              ),
            if (current != null) ...[
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Container(
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: palette.primaryContainer,
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Icon(
                              Icons.local_shipping_outlined,
                              color: palette.primary,
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  str(vehicle['name'], 'Veículo'),
                                  style: const TextStyle(
                                    fontSize: 18,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                                Text(str(vehicle['plate'], 'Sem placa')),
                              ],
                            ),
                          ),
                          Chip(
                            label: Text(
                              active ? 'Em andamento' : 'Aguardando início',
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 16),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            active
                                ? 'Início: ${hour(shift['started_at'])}'
                                : 'Previsto: ${hour(shift['planned_start_at'])}',
                          ),
                          Text(
                            '$done de ${stops.length} paradas',
                            style: const TextStyle(fontWeight: FontWeight.bold),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      LinearProgressIndicator(
                        value: stops.isEmpty ? 0 : done / stops.length,
                        borderRadius: BorderRadius.circular(10),
                        minHeight: 7,
                      ),
                      const SizedBox(height: 13),
                      Row(
                        children: [
                          Icon(
                            gpsOn ? Icons.gps_fixed : Icons.gps_off,
                            size: 18,
                            color: gpsOn
                                ? Colors.green
                                : palette.onSurfaceVariant,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              gpsOn
                                  ? 'GPS ativo durante a jornada'
                                  : 'GPS desligado',
                            ),
                          ),
                        ],
                      ),
                      if (gpsError.isNotEmpty)
                        Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Text(
                            gpsError,
                            style: TextStyle(color: palette.error),
                          ),
                        ),
                      if (identifier.isEmpty) ...[
                        const SizedBox(height: 12),
                        OutlinedButton.icon(
                          onPressed: busy ? null : pair,
                          icon: const Icon(Icons.link),
                          label: const Text('Vincular GPS'),
                        ),
                      ],
                      if (!active) ...[
                        const SizedBox(height: 14),
                        SizedBox(
                          width: double.infinity,
                          child: FilledButton.icon(
                            onPressed: busy || identifier.isEmpty
                                ? null
                                : start,
                            icon: const Icon(Icons.play_arrow),
                            label: const Text('Iniciar jornada'),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 24),
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'Rota da jornada',
                      style: Theme.of(context).textTheme.titleLarge
                          ?.copyWith(fontWeight: FontWeight.w800),
                    ),
                  ),
                  Text(
                    '${stops.length} paradas',
                    style: Theme.of(context).textTheme.labelLarge,
                  ),
                ],
              ),
              const SizedBox(height: 12),
              if (stops.isEmpty)
                const Card(
                  child: Padding(
                    padding: EdgeInsets.all(20),
                    child: Text('Nenhuma coleta ou entrega atribuída.'),
                  ),
                ),
              for (final (i, j) in stops.indexed)
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: StopCard(
                    key: ValueKey(j['id']),
                    api: api,
                    org: org,
                    job: j,
                    number: i + 1,
                    contact: contactMap[str(j['id'])] ?? {},
                    moving: moving.contains(j['id']),
                    active: active,
                    busy: busy,
                    onMap: () => openMap(j),
                    onStart: () =>
                        action(() => api.displacement(org, str(j['id']))),
                    onConfirm: () => confirm(j),
                  ),
                ),
              if (active)
                Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: FilledButton.icon(
                    onPressed: busy || !jobsReady || !closeAllowed(jobs)
                        ? null
                        : finish,
                    icon: const Icon(Icons.flag_outlined),
                    label: const Text('Encerrar jornada'),
                  ),
                ),
              if (active && !closeAllowed(jobs))
                const Padding(
                  padding: EdgeInsets.only(top: 8),
                  child: Text(
                    'Conclua todas as operações e confirme os recebimentos na assistência antes de encerrar.',
                    textAlign: TextAlign.center,
                  ),
                ),
            ],
          ],
        ),
      ),
    );
  }

  Widget banner(String text, IconData icon, Color color) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Row(
          children: [
            Icon(icon, color: color),
            const SizedBox(width: 10),
            Expanded(
              child: Text(text, style: TextStyle(color: color)),
            ),
          ],
        ),
      ),
    ),
  );
  Widget loginPage(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(28),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Align(
                  alignment: Alignment.centerLeft,
                  child: Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: blue,
                      borderRadius: BorderRadius.circular(18),
                    ),
                    child: const Icon(
                      Icons.local_shipping_outlined,
                      color: Colors.white,
                      size: 36,
                    ),
                  ),
                ),
                const SizedBox(height: 24),
                Text(
                  'Motorista Union',
                  style: Theme.of(context).textTheme.headlineMedium
                      ?.copyWith(fontWeight: FontWeight.w900),
                ),
                const SizedBox(height: 6),
                const Text('Entre com o mesmo usuário do CRM.'),
                const SizedBox(height: 28),
                TextField(
                  controller: user,
                  autocorrect: false,
                  decoration: const InputDecoration(
                    labelText: 'Usuário',
                    prefixIcon: Icon(Icons.person_outline),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: pass,
                  obscureText: obscure,
                  decoration: InputDecoration(
                    labelText: 'Senha',
                    prefixIcon: const Icon(Icons.lock_outline),
                    suffixIcon: IconButton(
                      onPressed: () => setState(() => obscure = !obscure),
                      icon: Icon(
                        obscure
                            ? Icons.visibility_outlined
                            : Icons.visibility_off_outlined,
                      ),
                      tooltip: 'Mostrar ou ocultar senha',
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                if (error.isNotEmpty)
                  banner(
                    error,
                    Icons.error_outline,
                    Theme.of(context).colorScheme.error,
                  ),
                FilledButton(
                  onPressed: busy ? null : login,
                  child: Text(busy ? 'Entrando…' : 'Entrar'),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
  Widget termsPage() {
    final term = pendingTerms.first;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Termo de responsabilidade'),
        actions: [
          IconButton(
            onPressed: logout,
            icon: const Icon(Icons.logout),
            tooltip: 'Sair',
          ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: [
                Text(
                  str(term['title']),
                  style: Theme.of(context).textTheme.headlineSmall,
                ),
                const SizedBox(height: 16),
                SelectableText(str(term['content'])),
              ],
            ),
          ),
          if (error.isNotEmpty) Text(error),
          SafeArea(
            minimum: const EdgeInsets.all(16),
            child: SizedBox(
              width: double.infinity,
              child: FilledButton(
                onPressed: busy
                    ? null
                    : () => action(() => api.accept(org, term)),
                child: const Text('Li e aceito o termo'),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class StopCard extends StatefulWidget {
  const StopCard({
    super.key,
    required this.api,
    required this.org,
    required this.job,
    required this.number,
    required this.contact,
    required this.moving,
    required this.active,
    required this.busy,
    required this.onMap,
    required this.onStart,
    required this.onConfirm,
  });
  final DriverApi api;
  final String org;
  final Json job, contact;
  final int number;
  final bool moving, active, busy;
  final VoidCallback onMap, onStart, onConfirm;
  @override
  State<StopCard> createState() => _StopCardState();
}

class _StopCardState extends State<StopCard> {
  Json? equipment;
  String? label;
  bool loading = false;
  @override
  void initState() {
    super.initState();
    if (!completed(widget.job)) {
      unawaited(
        widget.api
            .equipment(widget.org, str(widget.job['id']))
            .then((e) {
              if (mounted) setState(() => equipment = e);
            })
            .catchError((Object _) {}),
      );
    }
  }

  Future<void> details() async {
    if (loading) return;
    setState(() => loading = true);
    try {
      final e = await widget.api.equipment(widget.org, str(widget.job['id']));
      final p = widget.job['kind'] == 'delivery'
          ? await widget.api.label(widget.org, str(widget.job['id']))
          : null;
      if (mounted)
        setState(() {
          equipment = e;
          label = p;
        });
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(message(e))));
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final j = widget.job, done = completed(j), pickup = j['kind'] == 'pickup';
    final theme = Theme.of(context), colors = theme.colorScheme;
    final eq = equipment == null
        ? str(
            j['pickup_equipment'] ?? widget.contact['equipment'],
            'Equipamento não informado',
          )
        : [
            equipment!['type'],
            equipment!['brand'],
            equipment!['model'],
          ].map((v) => str(v)).where((s) => s.isNotEmpty).join(' · ');
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                CircleAvatar(
                  radius: 17,
                  backgroundColor: done
                      ? Colors.green.withValues(alpha: .13)
                      : colors.primaryContainer,
                  child: done
                      ? const Icon(Icons.check, size: 19, color: Colors.green)
                      : Text(
                          '${widget.number}',
                          style: TextStyle(
                            fontWeight: FontWeight.bold,
                            color: colors.primary,
                          ),
                        ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    '${operation(j)} • ${jobRef(j)}',
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                Text(
                  '${hour(j['window_start'])} – ${hour(j['window_end'])}',
                  style: theme.textTheme.labelMedium,
                ),
              ],
            ),
            const SizedBox(height: 9),
            Text(
              jobStatus(j, widget.moving),
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: done ? Colors.green : colors.primary,
              ),
            ),
            const SizedBox(height: 10),
            Text(
              str(j['pickup_contact'] ?? widget.contact['name'], 'Cliente'),
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 5),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  Icons.inventory_2_outlined,
                  size: 18,
                  color: colors.onSurfaceVariant,
                ),
                const SizedBox(width: 8),
                Expanded(child: Text(eq)),
              ],
            ),
            const SizedBox(height: 6),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  Icons.location_on_outlined,
                  size: 18,
                  color: colors.onSurfaceVariant,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(str(j['address'], 'Endereço não informado')),
                ),
              ],
            ),
            if (!done) ...[
              const SizedBox(height: 9),
              TextButton.icon(
                onPressed: loading ? null : details,
                icon: const Icon(Icons.info_outline, size: 18),
                label: Text(
                  loading
                      ? 'Consultando…'
                      : pickup
                      ? 'Detalhes do equipamento'
                      : 'Equipamento e etiqueta',
                ),
              ),
              if (label != null)
                InkWell(
                  onTap: () => showDialog<void>(
                    context: context,
                    builder: (_) => Dialog(
                      child: InteractiveViewer(
                        child: Image.network(
                          label!,
                          errorBuilder: (_, __, ___) => const Padding(
                            padding: EdgeInsets.all(24),
                            child: Text('Etiqueta indisponível.'),
                          ),
                        ),
                      ),
                    ),
                  ),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(10),
                    child: Image.network(
                      label!,
                      height: 85,
                      fit: BoxFit.contain,
                      errorBuilder: (_, __, ___) =>
                          const Text('Etiqueta indisponível.'),
                    ),
                  ),
                ),
              const SizedBox(height: 7),
              SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: widget.onMap,
                  icon: const Icon(Icons.directions_outlined),
                  label: const Text('Abrir rota'),
                ),
              ),
              if (widget.active)
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: widget.busy
                        ? null
                        : widget.moving || j['status'] == 'arrived'
                        ? widget.onConfirm
                        : widget.onStart,
                    icon: Icon(
                      widget.moving || j['status'] == 'arrived'
                          ? Icons.check_circle_outline
                          : Icons.navigation_outlined,
                    ),
                    label: Text(
                      widget.moving || j['status'] == 'arrived'
                          ? 'Confirmar ${operation(j).toLowerCase()}'
                          : 'Iniciar deslocamento',
                    ),
                  ),
                ),
            ],
          ],
        ),
      ),
    );
  }
}

class ProofSheet extends StatefulWidget {
  const ProofSheet({
    super.key,
    required this.api,
    required this.org,
    required this.job,
  });
  final DriverApi api;
  final String org;
  final Json job;
  @override
  State<ProofSheet> createState() => _ProofSheetState();
}

class _ProofSheetState extends State<ProofSheet> {
  final person = TextEditingController(), notes = TextEditingController();
  late Json job = Map.of(widget.job);
  Uint8List? image;
  bool busy = false, uploaded = false;
  String error = '';
  @override
  void dispose() {
    person.dispose();
    notes.dispose();
    super.dispose();
  }

  Future<void> camera() async {
    try {
      final file = await ImagePicker().pickImage(
        source: ImageSource.camera,
        maxWidth: 1800,
        maxHeight: 1800,
        imageQuality: 85,
      );
      if (file != null) {
        final photo = await file.readAsBytes();
        if (photo.length > 5 * 1024 * 1024)
          throw StateError('Foto maior que 5 MB.');
        if (mounted) setState(() => image = photo);
      }
    } catch (e) {
      if (mounted) setState(() => error = message(e));
    }
  }

  Future<void> submit() async {
    if (person.text.trim().isEmpty || (image == null && !uploaded) || busy)
      return;
    setState(() {
      busy = true;
      error = '';
    });
    try {
      if (job['status'] != 'arrived') {
        await widget.api.advance(
          widget.org,
          job,
          'arrived',
          notes: str(job['notes']).isEmpty ? null : str(job['notes']),
        );
        job = {...job, 'status': 'arrived'};
      }
      if (!uploaded) {
        await widget.api.photo(widget.org, str(job['id']), image!);
        uploaded = true;
      }
      await widget.api.advance(
        widget.org,
        job,
        job['kind'] == 'pickup' ? 'collected' : 'delivered',
        recipient: person.text.trim(),
        notes: notes.text.trim().isEmpty ? null : notes.text.trim(),
      );
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) setState(() => error = message(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.fromLTRB(
      20,
      20,
      20,
      MediaQuery.viewInsetsOf(context).bottom + 20,
    ),
    child: SingleChildScrollView(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            'Confirmar ${operation(job).toLowerCase()}',
            style: Theme.of(context).textTheme.titleLarge
                ?.copyWith(fontWeight: FontWeight.bold),
          ),
          const SizedBox(height: 8),
          Text(str(job['address'])),
          const SizedBox(height: 16),
          TextField(
            controller: person,
            maxLength: 200,
            onChanged: (_) => setState(() {}),
            decoration: InputDecoration(
              labelText: job['kind'] == 'pickup'
                  ? 'Nome de quem entregou'
                  : 'Nome de quem recebeu',
            ),
          ),
          if (image != null)
            ClipRRect(
              borderRadius: BorderRadius.circular(10),
              child: Image.memory(image!, height: 150, fit: BoxFit.cover),
            ),
          OutlinedButton.icon(
            onPressed: busy || uploaded ? null : camera,
            icon: const Icon(Icons.camera_alt_outlined),
            label: Text(
              uploaded
                  ? 'Foto registrada'
                  : image == null
                  ? 'Tirar foto de evidência'
                  : 'Trocar foto',
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: notes,
            maxLines: 2,
            maxLength: 1000,
            decoration: const InputDecoration(
              labelText: 'Observações (opcional)',
            ),
          ),
          if (error.isNotEmpty)
            Text(
              error,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          FilledButton(
            onPressed:
                busy ||
                    person.text.trim().isEmpty ||
                    (image == null && !uploaded)
                ? null
                : submit,
            child: Text(busy ? 'Registrando…' : 'Confirmar operação'),
          ),
        ],
      ),
    ),
  );
}

class HistoryPage extends StatefulWidget {
  const HistoryPage({super.key, required this.api, required this.org});
  final DriverApi api;
  final String org;
  @override
  State<HistoryPage> createState() => _HistoryPageState();
}

class _HistoryPageState extends State<HistoryPage> {
  int page = 0;
  late Future<Json> future = widget.api.history(widget.org, page);
  void load(int p) => setState(() {
    page = p;
    future = widget.api.history(widget.org, page);
  });
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Histórico de jornadas')),
    body: FutureBuilder<Json>(
      future: future,
      builder: (ctx, s) {
        if (s.hasError)
          return Center(
            child: FilledButton(
              onPressed: () => load(page),
              child: const Text('Tentar novamente'),
            ),
          );
        if (!s.hasData) return const Center(child: CircularProgressIndicator());
        final data = s.data!, items = rows(data['rows']);
        final total = (data['total'] as num?)?.toInt() ?? items.length;
        return ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (items.isEmpty)
              const Center(child: Text('Nenhuma jornada encerrada.')),
            for (final j in items)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Card(
                  child: ListTile(
                    title: Text(
                      '${str(j['vehicle_name'])} · ${str(j['plate'])}',
                    ),
                    subtitle: Text(
                      '${date(j['started_at'])}\n${date(j['ended_at'])} • ${str(j['gps_distance_km'], '—')} km',
                    ),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => HistoryDetail(
                          api: widget.api,
                          org: widget.org,
                          shift: str(j['id']),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                TextButton(
                  onPressed: page > 0 ? () => load(page - 1) : null,
                  child: const Text('Anterior'),
                ),
                Text('Página ${page + 1}'),
                TextButton(
                  onPressed: (page + 1) * 10 < total
                      ? () => load(page + 1)
                      : null,
                  child: const Text('Próxima'),
                ),
              ],
            ),
          ],
        );
      },
    ),
  );
}

class HistoryDetail extends StatelessWidget {
  const HistoryDetail({
    super.key,
    required this.api,
    required this.org,
    required this.shift,
  });
  final DriverApi api;
  final String org, shift;
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Jornada encerrada')),
    body: FutureBuilder<Json>(
      future: api.detail(org, shift),
      builder: (ctx, s) {
        if (s.hasError) return Center(child: Text(message(s.error!)));
        if (!s.hasData) return const Center(child: CircularProgressIndicator());
        final d = s.data!, j = asJson(d['shift']);
        return ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Text(
              '${str(d['vehicle_name'])} · ${str(d['plate'])}',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            Text('Início: ${date(j['started_at'])}'),
            Text('Fim: ${date(j['ended_at'])}'),
            Text('Despesas: ${money(d['expenses_total'])}'),
            const SizedBox(height: 20),
            Text('Paradas', style: Theme.of(context).textTheme.titleLarge),
            for (final item in rows(d['jobs']))
              Card(
                child: ListTile(
                  title: Text('${operation(item)} · ${jobRef(item)}'),
                  subtitle: Text(
                    '${str(item['pickup_equipment'])}\n${str(item['address'])}',
                  ),
                  trailing: Text(jobStatus(item, false), maxLines: 2),
                ),
              ),
            const SizedBox(height: 20),
            Text('Despesas', style: Theme.of(context).textTheme.titleLarge),
            for (final item in rows(d['expenses']))
              ListTile(
                title: Text(str(item['description'])),
                trailing: Text(money(item['amount'])),
              ),
          ],
        );
      },
    ),
  );
}

class ExpensesPage extends StatefulWidget {
  const ExpensesPage({
    super.key,
    required this.api,
    required this.org,
    required this.shift,
  });
  final DriverApi api;
  final String org, shift;
  @override
  State<ExpensesPage> createState() => _ExpensesPageState();
}

class _ExpensesPageState extends State<ExpensesPage> {
  late Future<List<Json>> future = widget.api.expenses(
    widget.org,
    widget.shift,
  );
  Future<void> add() async {
    String category = 'fuel', error = '';
    final value = TextEditingController(),
        description = TextEditingController(),
        liters = TextEditingController();
    bool saving = false;
    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, change) => AlertDialog(
          title: const Text('Registrar despesa'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: category,
                  items:
                      const {
                            'fuel': 'Combustível',
                            'toll': 'Pedágio',
                            'parking': 'Estacionamento',
                            'maintenance': 'Manutenção',
                            'other': 'Outros',
                          }.entries
                          .map(
                            (e) => DropdownMenuItem(
                              value: e.key,
                              child: Text(e.value),
                            ),
                          )
                          .toList(),
                  onChanged: saving
                      ? null
                      : (v) => change(() => category = v ?? category),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: value,
                  keyboardType: const TextInputType.numberWithOptions(
                    decimal: true,
                  ),
                  decoration: const InputDecoration(labelText: r'Valor (R$)'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: description,
                  decoration: const InputDecoration(labelText: 'Descrição'),
                ),
                if (category == 'fuel')
                  TextField(
                    controller: liters,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    decoration: const InputDecoration(labelText: 'Litros'),
                  ),
                if (error.isNotEmpty) Text(error),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: saving ? null : () => Navigator.pop(ctx, false),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: saving
                  ? null
                  : () async {
                      final amount = double.tryParse(
                        value.text.replaceAll(',', '.'),
                      );
                      final volume = double.tryParse(
                        liters.text.replaceAll(',', '.'),
                      );
                      if (amount == null ||
                          amount <= 0 ||
                          description.text.trim().isEmpty ||
                          (category == 'fuel' &&
                              (volume == null || volume <= 0))) {
                        change(
                          () => error = 'Preencha os campos corretamente.',
                        );
                        return;
                      }
                      change(() => saving = true);
                      try {
                        await widget.api.addExpense(widget.org, widget.shift, {
                          'category': category,
                          'amount': amount,
                          'description': description.text.trim(),
                          'liters': category == 'fuel' ? volume : null,
                        });
                        if (ctx.mounted) Navigator.pop(ctx, true);
                      } catch (e) {
                        if (ctx.mounted)
                          change(() {
                            saving = false;
                            error = message(e);
                          });
                      }
                    },
              child: Text(saving ? 'Salvando…' : 'Salvar'),
            ),
          ],
        ),
      ),
    );
    value.dispose();
    description.dispose();
    liters.dispose();
    if (saved == true && mounted)
      setState(() => future = widget.api.expenses(widget.org, widget.shift));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Despesas')),
    floatingActionButton: FloatingActionButton.extended(
      onPressed: add,
      icon: const Icon(Icons.add),
      label: const Text('Nova despesa'),
    ),
    body: FutureBuilder<List<Json>>(
      future: future,
      builder: (ctx, s) {
        if (s.hasError) return Center(child: Text(message(s.error!)));
        if (!s.hasData) return const Center(child: CircularProgressIndicator());
        final list = s.data!;
        return ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Text(
              'Total: ${money(list.fold<num>(0, (sum, e) => sum + (num.tryParse(str(e['amount'])) ?? 0)))}',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            for (final e in list)
              Card(
                child: ListTile(
                  title: Text(str(e['description'])),
                  subtitle: Text(date(e['created_at'])),
                  trailing: Text(money(e['amount'])),
                ),
              ),
          ],
        );
      },
    ),
  );
}
