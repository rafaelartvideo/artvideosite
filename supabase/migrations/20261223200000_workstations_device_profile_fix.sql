-- Estações de trabalho: o usuário de dispositivo não pode receber perfil de funcionário.
-- O Auth grava app_metadata depois do INSERT em auth.users, então a gatilho handle_new_user precisava também
-- reconhecer o dispositivo pela origem do cadastro e pelo e-mail técnico (mesmo padrão do dispositivo de impressão).
-- Migration não destrutiva: só substitui a definição da função.
begin;

do $migration$
declare definition text; amended text;
begin
  select pg_get_functiondef('public.handle_new_user()'::regprocedure) into definition;
  if position('union_workstation_device' in definition) = 0 then
    amended := replace(definition, 'or (new.raw_user_meta_data->>''registration_origin''=''union_print_device''',
      'or (new.raw_user_meta_data->>''registration_origin''=''union_workstation_device'' and new.email ~ ''^ws-[a-f0-9-]{36}@devices[.]unionworld[.]com[.]br$'')' || chr(10) || ' or (new.raw_user_meta_data->>''registration_origin''=''union_print_device''');
    if amended = definition then raise exception 'handle_new_user mudou; revisar a migration das estações'; end if;
    execute amended;
  end if;
end
$migration$;

commit;

-- Reversão: recriar handle_new_user sem a condição 'union_workstation_device' (a função anterior continua válida para os demais fluxos).
