import 'package:flutter_test/flutter_test.dart';
import 'package:motorista_union/modules/motorista/domain/file_signature.dart';

List<int> pad(List<int> head) => [...head, ...List.filled(32, 0)];
List<int> ascii(String s) => s.codeUnits;

void main() {
  test('reconhece fotos pelos bytes', () {
    expect(sniffMediaFormat(pad([0xff, 0xd8, 0xff, 0xe0])), MediaFormat.jpeg);
    expect(sniffMediaFormat(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), MediaFormat.png);
    expect(sniffMediaFormat(pad([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP')])), MediaFormat.webp);
  });

  test('reconhece vídeos pelos bytes', () {
    expect(sniffMediaFormat(pad([0, 0, 0, 0x18, ...ascii('ftypisom')])), MediaFormat.mp4);
    expect(sniffMediaFormat(pad([0, 0, 0, 0x14, ...ascii('ftypqt  ')])), MediaFormat.mov);
    expect(sniffMediaFormat(pad([0x1a, 0x45, 0xdf, 0xa3])), MediaFormat.webm);
    expect(MediaFormat.mp4.isVideo, isTrue);
    expect(MediaFormat.jpeg.isPhoto, isTrue);
  });

  test('recusa executável, texto, HEIC e arquivo vazio mesmo com extensão de mídia', () {
    expect(sniffMediaFormat(pad([0x4d, 0x5a, 0x90, 0])), isNull); // MZ
    expect(sniffMediaFormat(pad(ascii('<html><script>'))), isNull);
    expect(sniffMediaFormat(pad([0, 0, 0, 0x18, ...ascii('ftypheic')])), isNull);
    expect(sniffMediaFormat([1, 2, 3]), isNull);
  });
}
