import 'dart:async';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:supabase_flutter/supabase_flutter.dart';

/// Como tratar uma falha ao enviar uma operação.
enum ErrorClass {
  /// Sem conexão ou servidor indisponível: manter na fila e tentar de novo.
  network,

  /// Sessão expirada ou inválida: pausar a fila até entrar novamente.
  auth,

  /// O servidor recusou a operação (regra de negócio): não adianta repetir.
  rejected,
}

ErrorClass classifyError(Object error) {
  if (error is SocketException || error is TimeoutException || error is http.ClientException || error is HandshakeException) {
    return ErrorClass.network;
  }
  // Renovação da sessão sem rede: não é sessão expirada e não pode deslogar o motorista.
  if (error is AuthRetryableFetchException) return ErrorClass.network;
  if (error is AuthException) {
    final code = error.statusCode ?? '';
    if (code.startsWith('5') || error.message.toLowerCase().contains('network')) return ErrorClass.network;
    return ErrorClass.auth;
  }
  if (error is PostgrestException) {
    final code = error.code ?? '';
    if (code == 'PGRST301' || code == '401' || code == 'PGRST303' || error.message.toLowerCase().contains('jwt')) {
      return ErrorClass.auth;
    }
    if (code.startsWith('5') || code == '57014' || code == '08006' || code == '08001') return ErrorClass.network;
    // Sem código HTTP/SQL e sem resposta do servidor: trata como indisponibilidade.
    if (code.isEmpty && error.message.isEmpty) return ErrorClass.network;
    return ErrorClass.rejected;
  }
  if (error is StorageException) {
    final status = error.statusCode ?? '';
    if (status == '401') return ErrorClass.auth;
    if (status.startsWith('5') || status == '408' || status == '429') return ErrorClass.network;
    return ErrorClass.rejected;
  }
  if (error is FunctionException) {
    if (error.status == 401) return ErrorClass.auth;
    if (error.status >= 500 || error.status == 408 || error.status == 429) return ErrorClass.network;
    return ErrorClass.rejected;
  }
  if (error is FileSystemException) return ErrorClass.rejected;
  return ErrorClass.network;
}

/// Duplicidade ao reenviar um arquivo ou registro já gravado: conta como sucesso.
bool isDuplicate(Object error) {
  if (error is StorageException) {
    return error.statusCode == '409' || error.message.toLowerCase().contains('already exists') || error.message.toLowerCase().contains('duplicate');
  }
  if (error is PostgrestException) return error.code == '23505';
  return false;
}

/// Mensagem em português para o usuário.
String friendlyMessage(Object error) {
  if (error is PostgrestException && error.message.isNotEmpty) return error.message;
  if (error is StateError) return error.message;
  if (error is AuthException) return 'Sessão expirada. Entre novamente.';
  if (error is StorageException && error.statusCode == '403') {
    return 'Envio recusado pelo servidor. Confira se a jornada está iniciada e se o registro ainda está aberto.';
  }
  if (classifyError(error) == ErrorClass.network) {
    return 'Sem conexão. O registro fica guardado e será enviado automaticamente.';
  }
  return 'Não foi possível concluir. Tente novamente.';
}
