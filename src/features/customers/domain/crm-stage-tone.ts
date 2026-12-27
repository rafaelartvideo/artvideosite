import type {StatusTone} from "@/shared/domain/status-tone";
/** Cor semântica de cada etapa comercial (leads e negócios). Categoria desconhecida fica neutra. */
const STAGE_TONES:Record<string,StatusTone>={new:"progress",qualified:"progress",proposal:"review",negotiation:"warning",won:"success",lost:"danger"};
export function crmStageTone(category:string|null|undefined):StatusTone{return STAGE_TONES[category||""]||"neutral";}
