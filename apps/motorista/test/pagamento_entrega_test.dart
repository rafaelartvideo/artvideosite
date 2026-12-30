import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/confirm_draft.dart';
import 'package:motorista_union/modules/motorista/domain/delivery_payment.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_tab.dart';
import 'package:motorista_union/modules/motorista/presentation/delivery_payment_card.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/attachment_field.dart';

import 'harness.dart';
import 'support.dart';

const _methods = [
  {'id': 'pix', 'name': 'Pix', 'type': 'pix'},
  {'id': 'cc', 'name': 'Cartão de crédito', 'type': 'credit_card'},
];
const _pix = PaymentMethod(id: 'pix', name: 'Pix', type: 'pix');
const _card = PaymentMethod(id: 'cc', name: 'Cartão de crédito', type: 'credit_card');

Map<String, dynamic> _job({num amount = 300, num? cash, int max = 1}) => jobJson(
  'd1',
  kind: 'delivery',
  extra: {'collect_payment': true, 'payment_amount': amount, 'payment_cash_amount': cash, 'payment_max_installments': max},
);

Map<String, dynamic> _snapshot(Map<String, dynamic> job, {bool started = true}) => {
  ...snapshotJson(started: started, jobs: [job]),
  'payment_methods': _methods,
};

Future<void> _settle() => Future<void>.delayed(const Duration(milliseconds: 100));

void main() {
  group('regras', () {
    final stop = Stop.fromJson(_job(amount: 300, cash: 270, max: 3));

    test('sem valor no CRM não há o que informar', () {
      final legacy = Stop.fromJson(jobJson('d', kind: 'delivery', extra: {'collect_payment': true}));
      expect(legacy.paymentAmount, isNull);
      expect(paymentError(legacy, null), isNull);
    });

    test('normal aceita parcial e recusa acima do autorizado', () {
      expect(paymentError(stop, null), contains('forma'));
      expect(paymentError(stop, const DeliveryPayment(method: _pix, amount: 100)), isNull);
      expect(paymentError(stop, const DeliveryPayment(method: _pix, amount: 300.01)), contains('passar'));
      expect(paymentError(stop, const DeliveryPayment(method: _pix, amount: 0)), contains('valor recebido'));
    });

    test('à vista exige o valor autorizado, em uma parcela', () {
      DeliveryPayment cash(double amount, [int n = 1]) =>
          DeliveryPayment(method: _card, amount: amount, condition: PaymentCondition.cash, installments: n);
      expect(paymentError(stop, cash(270)), isNull);
      expect(paymentError(stop, cash(260)), contains('inteiro'));
      expect(paymentError(stop, cash(270, 2)), contains('parcelas'));
    });

    test('cartão de crédito cobra o total mesmo com valor parcial no rascunho', () {
      expect(deliveryReceivedAmount(stop, _card, PaymentCondition.normal, 100), 300);
      expect(deliveryReceivedAmount(stop, _card, PaymentCondition.cash, 100), 270);
      expect(deliveryReceivedAmount(stop, _pix, PaymentCondition.normal, 100), 100);
      expect(paymentError(stop, const DeliveryPayment(method: _card, amount: 100, installments: 3)), contains('inteiro'));
      expect(paymentError(stop, const DeliveryPayment(method: _card, amount: 100)), contains('inteiro'));
    });

    test('conferência aceita outro valor à vista e exige justificativa em qualquer forma', () {
      for (final method in [_pix, _card]) {
        final pending = DeliveryPayment(method: method, amount: 250, condition: PaymentCondition.cash, requestConfirmation: true, confirmationReason: 'renegotiated');
        expect(paymentError(stop, pending), isNull);
        expect(pending.toPayload(stop)['confirmation_reason'], 'renegotiated');
        expect(paymentError(stop, DeliveryPayment(method: method, amount: 250, requestConfirmation: true)), contains('justificativa'));
        expect(paymentError(stop, DeliveryPayment(method: method, amount: 250, requestConfirmation: true, confirmationReason: 'other')), contains('justificativa'));
      }
    });

    test('parcelas só no crédito e até o limite', () {
      expect(installmentLimit(stop, _pix, PaymentCondition.normal), 1);
      expect(installmentLimit(stop, _card, PaymentCondition.normal), 3);
      expect(installmentLimit(stop, _card, PaymentCondition.cash), 1);
      expect(paymentError(stop, const DeliveryPayment(method: _card, amount: 300, installments: 3)), isNull);
      expect(paymentError(stop, const DeliveryPayment(method: _card, amount: 300, installments: 4)), isNotNull);
      expect(paymentError(stop, const DeliveryPayment(method: _pix, amount: 300, installments: 2)), isNotNull);
    });

    test('a sobra da divisão vai para as primeiras parcelas, sem perder centavo', () {
      expect(installmentValues(100, 3), [33.34, 33.33, 33.33]);
      expect(installmentValues(300, 3), [100, 100, 100]);
    });

    test('o envio leva as condições vistas no aparelho', () {
      final payload = const DeliveryPayment(method: _card, amount: 300, installments: 2).toPayload(stop);
      expect(payload, {
        'method_id': 'cc',
        'amount': 300.0,
        'condition': 'normal',
        'installments': 2,
        'seen_amount': 300.0,
        'seen_cash': 270.0,
        'seen_max': 3,
      });
    });

    test('rascunho guarda a escolha do pagamento', () {
      const draft = ConfirmDraft(recipient: 'Ana', methodId: 'cc', condition: 'normal', installments: 2, amountText: '100,00');
      final back = ConfirmDraft.fromJson(draft.toJson());
      expect((back.methodId, back.installments, back.amountText), ('cc', 2, '100,00'));
      expect(draft.hasContent('Ana'), isTrue);
      expect(const ConfirmDraft(recipient: 'Ana').hasContent('Ana'), isFalse);
    });
  });

  group('confirmação', () {
    late Directory dir;
    late Harness h;

    setUp(() {
      dir = Directory.systemTemp.createTempSync('pagamento_test_');
      h = Harness(dir);
    });

    tearDown(() {
      try {
        dir.deleteSync(recursive: true);
      } on FileSystemException {
        // Windows pode segurar o arquivo por um instante.
      }
    });

    Future<String?> confirm(MotoristaController c, DeliveryPayment? payment) async {
      final photo = await c.capturePhoto();
      final receipt = await c.capturePhoto();
      return c.confirmOperations(
        [StopConfirmation(c.journey!.stops.single, recipient: 'Maria', payment: payment)],
        [photo!],
        paymentPhoto: receipt,
      );
    }

    test('com valor definido, não confirma sem forma e valor', () async {
      h.backend.snap = _snapshot(_job());
      final c = await h.build();
      expect(c.journey!.paymentMethods.map((m) => m.id), ['pix', 'cc']);
      expect(await confirm(c, null), contains('forma de pagamento'));
      expect(h.backend.payments, isEmpty);
      c.dispose();
    });

    test('registra parcial e à vista com a condição usada', () async {
      h.backend.snap = _snapshot(_job(amount: 300, cash: 270));
      final c = await h.build();
      expect(await confirm(c, const DeliveryPayment(method: _pix, amount: 270, condition: PaymentCondition.cash)), isNull);
      await _settle();
      expect(h.backend.payments.single, containsPair('condition', 'cash'));
      expect(h.backend.payments.single, containsPair('amount', 270.0));
      c.dispose();
    });

    test('recusada sem o recebimento volta ao rascunho com as fotos', () async {
      // Versão anterior: confirmou sem informar o pagamento, porque a parada não trazia o valor.
      h.backend.snap = _snapshot(jobJson('d1', kind: 'delivery', extra: {'collect_payment': true}));
      final c = await h.build();
      h.backend.runError = const PostgrestException(message: 'Atualize o aplicativo', code: '23514');
      expect(await confirm(c, null), isNull);
      await _settle();
      final op = c.failedFor('d1').single;
      final stop = Stop.fromJson(_job());
      expect(needsPaymentInfo(stop, op), isTrue);
      expect(await c.reopenForPayment(stop, op), isNull);
      expect(c.failedFor('d1'), isEmpty);
      final draft = (await c.readDraft(stop))!;
      expect(draft.recipient, 'Maria');
      expect((draft.evidences.length, draft.payment.length), (1, 1));
      expect(draft.evidences.followedBy(draft.payment).every((f) => File(f.path).existsSync()), isTrue);
      c.dispose();
    });

    test('sem internet o recebimento espera na fila e é enviado uma vez', () async {
      h.backend.snap = _snapshot(_job(max: 3));
      final c = await h.build();
      h.backend.offline = true;
      expect(await confirm(c, const DeliveryPayment(method: _card, amount: 300, installments: 2)), isNull);
      await _settle();
      expect(h.backend.payments, isEmpty);
      expect(c.pendingCount, 1);
      h.backend.offline = false;
      await c.drainOutbox();
      await c.drainOutbox();
      await _settle();
      expect(h.backend.payments.single, containsPair('installments', 2));
      expect(h.backend.payments.single, containsPair('amount', 300.0));
      expect(h.backend.payments.single, containsPair('seen_amount', 300.0));
      c.dispose();
    });
  });

  test('OS quitada depois da solicitação chega marcada na parada', () {
    final stop = Stop.fromJson(jobJson('d', kind: 'delivery', extra: {'collect_payment': true, 'payment_settled': true}));
    expect((stop.paymentSettled, stop.paymentAmount), (true, null));
  });

  testWidgets('crédito mostra parcelas sem campo de valor e sem saldo em aberto', (tester) async {
    final amount = TextEditingController(text: '550,00');
    final stop = Stop.fromJson(_job(amount: 590, cash: 550, max: 3));
    await tester.pumpWidget(MaterialApp(
      theme: buildTheme(Brightness.dark),
      home: Scaffold(body: SingleChildScrollView(child: DeliveryPaymentCard(
        stop: stop, methods: const [_pix, _card], method: _card,
        condition: PaymentCondition.normal, installments: 3, amount: amount,
        onMethod: (_) {}, onCondition: (_) {}, onInstallments: (_) {}, onAmount: (_) {},
        proof: const SizedBox(),
      ))),
    ));
    expect(find.text('Valor recebido'), findsNothing);
    expect(find.textContaining('em aberto'), findsNothing);
    expect(find.text('Parcelas'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
    amount.dispose();
  });

  testWidgets('adicionar evidência ocupa toda a largura disponível', (tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: buildTheme(Brightness.light),
      home: Scaffold(body: Center(child: SizedBox(
        width: 320,
        child: EvidenceRow(label: 'Evidência da entrega', addLabel: 'Adicionar foto ou vídeo',
          items: const [], max: 6, onAdd: () {}, onRemove: (_) {}),
      ))),
    ));
    expect(tester.takeException(), isNull);
    final addButton = find.descendant(of: find.byType(EvidenceRow), matching: find.byType(InkWell));
    expect(addButton, findsOneWidget);
    expect(tester.getSize(addButton).width, 320);
  });

  group('card', () {
    late Directory dir;
    late Harness h;

    setUp(() {
      dir = Directory.systemTemp.createTempSync('pagamento_card_');
      h = Harness(dir);
    });

    tearDown(() {
      try {
        dir.deleteSync(recursive: true);
      } on FileSystemException {
        // Windows pode segurar o arquivo por um instante.
      }
    });

    Future<MotoristaController> open(WidgetTester tester, Map<String, dynamic> job) async {
      tester.view.physicalSize = const Size(640, 1136);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      h.backend.snap = _snapshot(job);
      final c = (await tester.runAsync(h.build))!;
      await tester.pumpWidget(MaterialApp(
        theme: buildTheme(Brightness.light),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(textScaler: const TextScaler.linear(1.4)),
          child: child!,
        ),
        home: Scaffold(body: JourneyTab(controller: c)),
      ));
      await tester.pump();
      final button = find.text('Confirmar entrega');
      await tester.scrollUntilVisible(button, 200, scrollable: find.byType(Scrollable).first);
      await tester.ensureVisible(button);
      await tester.pumpAndSettle();
      expect(find.text('Pagamento na entrega'), findsOneWidget);
      expect(find.text('A receber ${formatMoney(job['payment_amount'])}'), findsOneWidget);
      await tester.tap(button);
      await tester.pumpAndSettle();
      return c;
    }

    testWidgets('sem valor à vista nem parcelamento, os campos não aparecem', (tester) async {
      final c = await open(tester, _job());
      expect(find.text('Valor a receber', skipOffstage: false), findsOneWidget);
      expect(find.text('À vista', skipOffstage: false), findsNothing);
      expect(find.text('Parcelamento permitido', skipOffstage: false), findsNothing);
      expect(find.text('Parcelas', skipOffstage: false), findsNothing);
      expect(tester.takeException(), isNull);
      c.dispose();
    });

    testWidgets('com à vista e parcelamento, mostra as condições sem estouro', (tester) async {
      final c = await open(tester, _job(cash: 270, max: 3));
      // "À vista" aparece como valor autorizado e como condição a escolher.
      expect(find.text('À vista', skipOffstage: false), findsNWidgets(2));
      expect(find.text('Parcelamento permitido', skipOffstage: false), findsOneWidget);
      expect(find.text('3x de ${formatMoney(100)}', skipOffstage: false), findsOneWidget);
      expect(find.text('No cartão de crédito', skipOffstage: false), findsOneWidget);
      expect(find.text('Tirar foto', skipOffstage: false), findsOneWidget);
      expect(find.text('Anexar', skipOffstage: false), findsOneWidget);
      // Antes das evidências, como na referência.
      expect(
        tester.getTopLeft(find.text('Comprovante de pagamento *', findRichText: true, skipOffstage: false)).dy,
        lessThan(tester.getTopLeft(find.text('Evidência da entrega *', findRichText: true, skipOffstage: false)).dy),
      );
      expect(find.text('Valor recebido', skipOffstage: false), findsNothing);
      final cash = find.text('À vista', skipOffstage: false).last;
      await tester.ensureVisible(cash);
      await tester.pumpAndSettle();
      await tester.tap(cash);
      await tester.pumpAndSettle();
      expect(find.text('Valor recebido', skipOffstage: false), findsNothing);
      expect(tester.takeException(), isNull);
      c.dispose();
    });
  });
}
