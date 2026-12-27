-- Vídeos nas ordens de serviço: o bucket service-images passa de 10 MB para 50 MB.
-- Sem mudança de política: o isolamento por empresa continua nas políticas de
-- storage.objects (caminho orders/<id>/...), idênticas às das fotos.
-- O limite de 50 MB por vídeo também é validado no navegador (MAX_ORDER_VIDEO_BYTES).
-- Rollback: update storage.buckets set file_size_limit = 10485760 where id = 'service-images';
update storage.buckets
   set file_size_limit = 52428800
 where id = 'service-images';
