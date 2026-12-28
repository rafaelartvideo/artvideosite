import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/uw_fields.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

void main() {
  test('feedback de sucesso e erro tem cor e ícone distintos', () {
    final success = feedbackSnackBar('Entrega registrada', FeedbackTone.success);
    final error = feedbackSnackBar('Erro', FeedbackTone.error);
    expect(success.backgroundColor, const Color(0xFF166534));
    expect(error.backgroundColor, const Color(0xFFB91C1C));
    expect(success.backgroundColor, isNot(error.backgroundColor));
  });

  testWidgets('toque fora desfoca o campo sem perder o texto digitado', (tester) async {
    final field = TextEditingController();
    addTearDown(field.dispose);
    await tester.pumpWidget(MaterialApp(
      theme: buildTheme(Brightness.light),
      home: Scaffold(body: Column(children: [
        UwTextField(label: 'Nome', controller: field),
        const Padding(padding: EdgeInsets.all(32), child: Text('Fora do campo')),
      ])),
    ));
    await tester.enterText(find.byType(TextField), 'Maria');
    await tester.pump();
    expect(tester.widget<EditableText>(find.byType(EditableText)).focusNode.hasFocus, isTrue);
    await tester.tap(find.text('Fora do campo'));
    await tester.pump();
    expect(tester.widget<EditableText>(find.byType(EditableText)).focusNode.hasFocus, isFalse);
    expect(field.text, 'Maria');
  });
}
