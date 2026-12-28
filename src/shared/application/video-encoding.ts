// Shared encoding profile. Keep 720p on the short side, no upscaling, audio,
// orientation and the entire clip. Never force an arbitrary size by trimming.
export const VIDEO_MIN_OPTIMIZE_BYTES = 1024 * 1024;
export const VIDEO_ENCODE_TIMEOUT_MS = 180_000;

export const videoEncodeArgs = (input: string, output: string) => [
  "-i", input, "-map", "0:V:0", "-map", "0:a?",
  "-vf", "scale=w='min(iw,if(gte(iw,ih),1280,720))':h='min(ih,if(gte(iw,ih),720,1280))':force_original_aspect_ratio=decrease:force_divisible_by=2",
  "-c:v", "libx264", "-preset", "veryfast", "-crf", "26",
  "-maxrate", "1100k", "-bufsize", "2200k", "-fpsmax", "30",
  "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k",
  "-movflags", "+faststart", output,
];

export type VideoProbe = { format?: { duration?: string }; streams?: Array<{ codec_type?: string; disposition?: { attached_pic?: number } }> };

export function equivalentVideo(source: VideoProbe, result: VideoProbe) {
  const duration = Number(source.format?.duration);
  const rendered = Number(result.format?.duration);
  const videos = (probe: VideoProbe) => (probe.streams ?? []).filter(s => s.codec_type === "video" && !s.disposition?.attached_pic).length;
  const audios = (probe: VideoProbe) => (probe.streams ?? []).filter(s => s.codec_type === "audio").length;
  return Number.isFinite(duration) && duration > 0 && Number.isFinite(rendered) &&
    Math.abs(duration - rendered) <= 0.5 && videos(source) === 1 && videos(result) === 1 &&
    audios(source) === audios(result);
}

export function smallerVideoFile(file: File, bytes: Uint8Array): File {
  if (!bytes.length || bytes.length >= file.size * 0.98) return file;
  return new File([new Uint8Array(bytes)], file.name.replace(/\.[^.]+$/, "") + ".mp4",
    { type: "video/mp4", lastModified: file.lastModified });
}
