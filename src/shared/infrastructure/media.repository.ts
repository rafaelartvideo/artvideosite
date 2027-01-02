import { systemErrorMessage } from "@/shared/domain/error-message";
import { getActiveOrganizationId } from "@/lib/active-organization";
import { supabase } from "@/lib/supabase";
import { extensionForUploadFile, isVideoUploadFile, prepareFileForUpload, prepareVideoForUpload } from "@/shared/application/upload-file-optimizer";
import type { QueryClient } from "@tanstack/react-query";
import { getStoragePreviewUrl } from "@/infrastructure/query/storage-preview-cache";
import { privateMediaCache, privateMediaKey, signedUrlSafeMs } from "@/shared/application/private-media-cache";

export type MediaPreviewSource = {
  id: string;
  bucket_id?: string | null;
  bucket_name?: string | null;
  storage_path: string;
};

export type MediaBucket = "service-images" | "product-images" | "brand-images" | "avatars" | "public-assets" | "registration-files" | "sales-delivery-proofs";

export async function getAuthenticatedSession() {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!session?.user?.id) throw new Error("Não existe sessão autenticada. Faça login novamente para enviar imagens.");
  return session;
}

export async function createMediaRecord({ bucket, path, file, organizationId }: { bucket: MediaBucket; path: string; file: File; organizationId?: string | null }) {
  const session = await getAuthenticatedSession();
  const payload: Record<string, unknown> = {
    bucket_id: bucket,
    storage_path: path,
    file_name: file.name,
    file_size: file.size || null,
    mime_type: file.type || null,
    alt_text: file.name,
    uploaded_by: session.user.id,
  };
  if (organizationId) payload.organization_id = organizationId;
  const { data: media, error } = await supabase.from("media").insert(payload as any).select("id").single();
  if (error || !media?.id) throw new Error(error?.message || "Não foi possível registrar a imagem.");
  return media.id as string;
}

async function uploadMediaAtPath(bucket: MediaBucket, path: string, file: File, organizationId?: string | null) {
  const { error } = await supabase.storage.from(bucket).upload(path, file, { upsert: false, contentType: file.type || undefined });
  if (error) throw error;
  try {
    return await createMediaRecord({ bucket, path, file, organizationId });
  } catch (recordError) {
    const { error: cleanupError } = await supabase.storage.from(bucket).remove([path]);
    if (cleanupError) console.warn("[MEDIA] orphan cleanup failed:", cleanupError);
    throw recordError;
  }
}

export async function uploadMediaFile(bucket: MediaBucket, file: File, organizationId?: string | null) {
  const preset = bucket === "product-images" || bucket === "brand-images" || bucket === "public-assets" || bucket === "avatars"
    ? "catalog-image"
    : bucket === "service-images"
      ? "service-photo"
      : "document-image";
  const preparedFile = await prepareFileForUpload(file, preset);
  const extension = extensionForUploadFile(preparedFile);
  const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
  // O Storage exige o ID da empresa no primeiro segmento do caminho e no
  // registro em media. Sem ele, a política RLS bloqueia inclusive gestores.
  const resolvedOrganizationId = organizationId || await getActiveOrganizationId();
  const path = `${resolvedOrganizationId}/${fileName}`;
  return uploadMediaAtPath(bucket, path, preparedFile, resolvedOrganizationId);
}

export async function uploadServiceOrderMediaFile(
  serviceOrderId: string,
  scope: string,
  file: File,
  organizationId?: string | null,
) {
  const preparedFile = isVideoUploadFile(file) ? await prepareVideoForUpload(file) : await prepareFileForUpload(file, "service-photo");
  const extension = extensionForUploadFile(preparedFile);
  const safeScope = scope.replace(/[^a-z0-9/_-]/gi, "-").replace(/^\/+|\/+$/g, "") || "files";
  const path = `orders/${serviceOrderId}/${safeScope}/${Date.now()}-${crypto.randomUUID()}.${extension}`;
  return uploadMediaAtPath("service-images", path, preparedFile, organizationId);
}

export async function uploadRegistrationRecordMediaFile(
  organizationId: string,
  entityId: string,
  recordId: string,
  file: File,
) {
  const preparedFile = await prepareFileForUpload(file, "document-image");
  const extension = extensionForUploadFile(preparedFile);
  const path = `${organizationId}/registrations/${entityId}/${recordId}/${Date.now()}-${crypto.randomUUID()}.${extension}`;
  return uploadMediaAtPath("registration-files", path, preparedFile, organizationId);
}

/** Comprovante de entrega de venda: bucket privado, nunca o catálogo público de serviços. */
export async function uploadSalesDeliveryProofFile(organizationId: string, orderId: string, file: File) {
  const preparedFile = await prepareFileForUpload(file, "service-photo");
  const path = `${organizationId}/${orderId}/${crypto.randomUUID()}.${extensionForUploadFile(preparedFile)}`;
  return uploadMediaAtPath("sales-delivery-proofs", path, preparedFile, organizationId);
}

export async function createStorageSignedUrl(
  bucket: MediaBucket | "logistics-evidence",
  path: string,
  expiresIn = 300,
  download?: string | boolean,
) {
  return privateMediaCache.get(privateMediaKey("storage",bucket,path,expiresIn,download||false),signedUrlSafeMs(expiresIn),async()=>{
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrl(path, expiresIn, download ? { download } : undefined);
    if (error || !data?.signedUrl) throw new Error(error?.message || "Não foi possível abrir o arquivo.");
    return data.signedUrl;
  });
}

export function supabaseErrorMessage(error: unknown) {
  return systemErrorMessage(error, "Erro desconhecido.");
}

/** Resolve the actual stored uploader, never the currently viewing operator. */
export async function getMediaUploadAttribution(mediaId: string) {
  const { data, error } = await supabase.from("media")
    .select("uploaded_by,created_at,uploader:profiles!media_uploaded_by_fkey(full_name)")
    .eq("id", mediaId).maybeSingle();
  if (error) throw error;
  const profile = Array.isArray(data?.uploader) ? data.uploader[0] : data?.uploader;
  return { name: profile?.full_name ?? null, actorId: data?.uploaded_by ?? null, createdAt: data?.created_at ?? null };
}

export async function getMediaById(mediaId: string) {
  const { data, error } = await supabase.from("media").select("*").eq("id", mediaId).maybeSingle();
  if (error) throw error;
  return data;
}

export async function getMediaPreview(client: QueryClient, mediaId: string, knownMedia?: MediaPreviewSource | null) {
  // Workspace/checklist responses already include authorized media metadata.
  // Retain it instead of issuing one extra PostgREST request per photograph.
  const media = knownMedia?.id === mediaId && knownMedia.storage_path && (knownMedia.bucket_id || knownMedia.bucket_name)
    ? knownMedia
    : await client.fetchQuery({
        queryKey: ["media-metadata", mediaId],
        queryFn: () => getMediaById(mediaId),
        staleTime: 30 * 60_000,
      });
  if (!media) throw new Error("Imagem não encontrada");
  const bucket = media.bucket_id ?? media.bucket_name;
  const path = media.storage_path;
  if (!bucket || !path) throw new Error("Imagem indisponível");
  if (bucket === "service-images" || bucket === "logistics-evidence") {
    return getStoragePreviewUrl(client, bucket, path, async () => {
      const {data,error}=await supabase.storage.from(bucket).createSignedUrl(path,3600);
      if(error||!data?.signedUrl)throw Error(error?.message||"Não foi possível abrir a imagem.");
      return data.signedUrl;
    }, 3600);
  }
  return { url: getPublicStorageUrl(bucket, path), expiresAt: null };
}

export function getPublicStorageUrl(bucket: string, path: string) {
  if (!bucket || !path) return "";
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

export async function resolveMediaStorageUrl(bucket: string, path: string, expiresIn = 3600, client?: QueryClient) {
  if (!bucket || !path) return "";
  if (bucket === "service-images" || bucket === "logistics-evidence") {
    if (client) {
      return (await getStoragePreviewUrl(client, bucket, path,
        async () => {
          const {data,error}=await supabase.storage.from(bucket).createSignedUrl(path,expiresIn);
          if(error||!data?.signedUrl)throw Error(error?.message||"Não foi possível abrir a imagem.");
          return data.signedUrl;
        }, expiresIn)).url;
    }
    return createStorageSignedUrl(bucket,path,expiresIn);
  }
  return getPublicStorageUrl(bucket, path);
}
