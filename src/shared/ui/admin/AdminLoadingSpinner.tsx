import { cn } from "@/shared/domain/formatters";

/** One circular indicator for inputs, actions, list results and dialog preparation. */
export function LoadingSpinner({size="md"}:{size?:"xs"|"sm"|"md"|"lg"}){
 return <span aria-hidden="true" data-admin-spinner="true" className={cn("inline-block shrink-0 animate-spin rounded-full border-solid border-current border-r-transparent text-current motion-reduce:animate-none",size==="xs"&&"h-3 w-3 border-2",size==="sm"&&"h-4 w-4 border-2",size==="md"&&"h-6 w-6 border-[3px]",size==="lg"&&"h-9 w-9 border-[3px]")}/>;
}
