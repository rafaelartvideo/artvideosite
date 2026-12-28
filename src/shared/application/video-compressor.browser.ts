import { FFmpeg } from "@ffmpeg/ffmpeg";
import coreURL from "@ffmpeg/core?url";
import wasmURL from "@ffmpeg/core/wasm?url";
import { equivalentVideo, smallerVideoFile, videoEncodeArgs, VIDEO_ENCODE_TIMEOUT_MS, type VideoProbe } from "./video-encoding";

// Local, same-origin, lazy-loaded single-thread WebAssembly. Only one worker
// at a time to bound memory on mobile. No external service receives the video.
export async function compressVideoInBrowser(file: File): Promise<File> {
  const ffmpeg = new FFmpeg();
  const input = "source";
  const output = "optimized.mp4";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const probe = async (path: string): Promise<VideoProbe> => {
    // core 0.12 returns -1 even after writing a successful ffprobe JSON.
    // The parsed stream/duration information, not that status, is authoritative.
    await ffmpeg.ffprobe(["-v", "error", "-show_format", "-show_streams", "-of", "json", path, "-o", "probe.json"], 15_000);
    const data = await ffmpeg.readFile("probe.json", "utf8");
    await ffmpeg.deleteFile("probe.json");
    return JSON.parse(String(data));
  };
  try {
    return await Promise.race([
      (async () => {
        await ffmpeg.load({ coreURL: new URL(coreURL, location.href).href, wasmURL: new URL(wasmURL, location.href).href });
        await ffmpeg.writeFile(input, new Uint8Array(await file.arrayBuffer()));
        const original = await probe(input);
        if (await ffmpeg.exec(videoEncodeArgs(input, output), VIDEO_ENCODE_TIMEOUT_MS) !== 0) return file;
        const encoded = await ffmpeg.readFile(output);
        if (typeof encoded === "string") return file;
        const candidate = smallerVideoFile(file, encoded);
        if (candidate === file || !equivalentVideo(original, await probe(output))) return file;
        return candidate;
      })(),
      new Promise<File>((_, reject) => { timer = setTimeout(() => reject(Error("Tempo limite da otimização de vídeo.")), VIDEO_ENCODE_TIMEOUT_MS); }),
    ]);
  } finally {
    clearTimeout(timer);
    ffmpeg.terminate();
  }
}
