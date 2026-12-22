import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/auth/session_controller.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/shared/theme/theme.dart';

class Splash extends StatelessWidget {
  const Splash({super.key, this.label = 'Carregando…'});
  final String label;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Image.asset('assets/brand/logo.png', width: 72, height: 72),
          const SizedBox(height: 20),
          const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.5)),
          const SizedBox(height: 12),
          Text(label, style: TextStyle(color: context.uw.muted)),
        ],
      ),
    ),
  );
}

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.controller});
  final SessionController controller;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _user = TextEditingController();
  final _password = TextEditingController();
  bool _hide = true;

  @override
  void dispose() {
    _user.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() => widget.controller.login(_user.text, _password.text);

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: AutofillGroup(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Center(child: Image.asset('assets/brand/logo.png', width: 80, height: 80)),
                    const SizedBox(height: 16),
                    Text(appName, textAlign: TextAlign.center, style: context.text.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
                    const SizedBox(height: 4),
                    Text('Entre com o usuário do Union World', textAlign: TextAlign.center, style: TextStyle(color: context.uw.muted)),
                    const SizedBox(height: 28),
                    TextField(
                      controller: _user,
                      autofillHints: const [AutofillHints.username],
                      textInputAction: TextInputAction.next,
                      autocorrect: false,
                      enableSuggestions: false,
                      decoration: const InputDecoration(labelText: 'Usuário', prefixIcon: Icon(Icons.person_outline_rounded)),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _password,
                      obscureText: _hide,
                      autofillHints: const [AutofillHints.password],
                      onSubmitted: (_) => _submit(),
                      decoration: InputDecoration(
                        labelText: 'Senha',
                        prefixIcon: const Icon(Icons.lock_outline_rounded),
                        suffixIcon: IconButton(
                          tooltip: _hide ? 'Mostrar senha' : 'Ocultar senha',
                          icon: Icon(_hide ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                          onPressed: () => setState(() => _hide = !_hide),
                        ),
                      ),
                    ),
                    const SizedBox(height: 20),
                    ListenableBuilder(
                      listenable: c,
                      builder: (_, _) => FilledButton(
                        onPressed: c.busy ? null : _submit,
                        child: c.busy
                            ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                            : const Text('Entrar'),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Acesso negado ou sem dados: explica o motivo e permite tentar de novo ou sair.
class BlockedScreen extends StatelessWidget {
  const BlockedScreen({super.key, required this.controller});
  final SessionController controller;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.lock_clock_rounded, size: 52, color: context.uw.warning),
              const SizedBox(height: 16),
              Text('Acesso indisponível', style: context.text.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
              const SizedBox(height: 8),
              Text(controller.blockedMessage, textAlign: TextAlign.center, style: TextStyle(color: context.uw.muted)),
              const SizedBox(height: 24),
              FilledButton(onPressed: controller.refresh, child: const Text('Tentar novamente')),
              const SizedBox(height: 8),
              if (controller.canChooseOrganization) ...[
                OutlinedButton(
                  onPressed: () => _chooseOrganization(context),
                  child: const Text('Trocar de empresa'),
                ),
                const SizedBox(height: 8),
              ],
              OutlinedButton(onPressed: controller.logout, child: const Text('Sair')),
            ],
          ),
        ),
      ),
    ),
  );

  Future<void> _chooseOrganization(BuildContext context) async {
    final id = await showModalBottomSheet<String>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (final o in controller.organizations)
              ListTile(
                leading: const Icon(Icons.business_rounded),
                title: Text(o.name),
                selected: o.id == controller.access?.organizationId,
                onTap: () => Navigator.pop(ctx, o.id),
              ),
          ],
        ),
      ),
    );
    if (id != null) await controller.switchOrganization(id);
  }
}

class TermsScreen extends StatelessWidget {
  const TermsScreen({super.key, required this.controller});
  final SessionController controller;

  @override
  Widget build(BuildContext context) {
    final term = controller.pendingTerms.firstOrNull ?? <String, dynamic>{};
    final title = str(term['title'], 'Termo de uso');
    final body = str(term['content'] ?? term['body'] ?? term['text'], 'Leia e aceite para continuar.');
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: Text(body, style: context.text.bodyMedium),
              ),
            ),
            Padding(
              padding: const EdgeInsets.all(16),
              child: ListenableBuilder(
                listenable: controller,
                builder: (_, _) => Column(
                  children: [
                    FilledButton(
                      onPressed: controller.busy ? null : controller.acceptTerm,
                      child: const Text('Li e aceito'),
                    ),
                    const SizedBox(height: 8),
                    OutlinedButton(onPressed: controller.logout, child: const Text('Sair')),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
