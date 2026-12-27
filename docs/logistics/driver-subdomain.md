# Painel do motorista — implantação
- Criar motorista.unionworld.com.br no cPanel da mesma hospedagem do CRM, com a mesma raiz de documento EXATA de unionworld.com.br (não da loja nem da VPS do PABX). O deploy existente publica ambos; não criar outra conta FTPS.
- Se o DNS autoritativo estiver fora do cPanel, criar CNAME motorista → unionworld.com.br (ou A para o IP da hospedagem web confirmado no cPanel). Emitir SSL/AutoSSL e validar HTTPS.
- A rota antiga /admin/motorista continua válida; a nova origem tem sessão e PWA independentes e exige novo login. Não transferir tokens entre domínios. Não remover a antiga antes do teste em produção.
- O Apache restringe as rotas do host do motorista e o frontend mantém os mesmos controles de autenticação, organização, horários, termos e permissões. O backend e as políticas RLS não mudam.
- Traccar Client, identificadores, URL de ingestão e configurações existentes não mudam. O worker não faz rastreamento nem cache de dados privados. Operações necessitam de conexão.
- Validar HTTPS, login/logout, usuário sem acesso, isolamento entre empresas, jornada ativa, evidência, GPS recente, Traccar com tela bloqueada, encerramento e histórico. Checar que /admin e /sac.php no subdomínio retornam 404. Instalar no Android e iOS e verificar nome/ícone e abertura em /.
- Se cPanel não permitir compartilhar a raiz do CRM, não apontar para uma pasta vazia: usar um deploy separado em uma etapa posterior.
