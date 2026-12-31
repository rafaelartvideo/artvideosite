-- Verifica os campos de avanço da bobina sobre o validador já existente.
do $$
declare base jsonb := '{"horizontalOffset":0,"dpi":203,"paper":{"width":32,"height":23,"columns":3,"gap":3,"margin":1,"maxWidth":104,"offset":0}}';
begin
 if not private.valid_union_printer_media(jsonb_build_object('L42',base)) then raise exception 'configuracao antiga deve continuar valida'; end if;
 if not private.valid_union_printer_media(jsonb_build_object('L42',base||'{"rowGap":3,"feed":"sensor"}')) then raise exception 'sensor com espacamento'; end if;
 if not private.valid_union_printer_media(jsonb_build_object('L42',base||'{"rowGap":0,"feed":"continuous"}')) then raise exception 'continuo sem intervalo'; end if;
 if private.valid_union_printer_media(jsonb_build_object('L42',base||'{"feed":"continuous"}')) then raise exception 'continuo exige espacamento'; end if;
 if private.valid_union_printer_media(jsonb_build_object('L42',base||'{"rowGap":21}')) then raise exception 'espacamento fora do limite'; end if;
 if private.valid_union_printer_media(jsonb_build_object('L42',base||'{"rowGap":"3"}')) then raise exception 'espacamento deve ser numero'; end if;
 if private.valid_union_printer_media(jsonb_build_object('L42',base||'{"feed":"x"}')) then raise exception 'modo invalido'; end if;
 if private.valid_union_printer_media(jsonb_build_object('L42',base||'{"outro":1}')) then raise exception 'campo desconhecido'; end if;
end $$;
