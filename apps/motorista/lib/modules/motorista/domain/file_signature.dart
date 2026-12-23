/// Formato real de um arquivo de evidência, identificado pelos primeiros bytes (magic bytes).
/// Não confia na extensão nem no tipo informado pelo sistema.
enum MediaFormat { jpeg, png, webp, mp4, mov, webm }

extension MediaFormatKind on MediaFormat {
  bool get isVideo => this == MediaFormat.mp4 || this == MediaFormat.mov || this == MediaFormat.webm;
  bool get isPhoto => !isVideo;
}

String _ascii(List<int> bytes, int start, int end) => String.fromCharCodes(bytes.sublist(start, end));

/// Devolve o formato reconhecido ou `null` (arquivo desconhecido, corrompido, executável etc.).
MediaFormat? sniffMediaFormat(List<int> head) {
  if (head.length < 12) return null;
  if (head[0] == 0xff && head[1] == 0xd8 && head[2] == 0xff) return MediaFormat.jpeg;
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (List.generate(png.length, (i) => head[i] == png[i]).every((v) => v)) return MediaFormat.png;
  if (_ascii(head, 0, 4) == 'RIFF' && _ascii(head, 8, 12) == 'WEBP') return MediaFormat.webp;
  if (_ascii(head, 4, 8) == 'ftyp') {
    const stillImageBrands = {'heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'avif'};
    final brand = _ascii(head, 8, 12);
    if (stillImageBrands.contains(brand)) return null;
    return brand == 'qt  ' ? MediaFormat.mov : MediaFormat.mp4;
  }
  if (head[0] == 0x1a && head[1] == 0x45 && head[2] == 0xdf && head[3] == 0xa3) return MediaFormat.webm;
  return null;
}
