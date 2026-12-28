package br.com.unionworld.app

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import io.flutter.plugin.common.MethodChannel
import java.io.File
import kotlin.math.abs
import kotlin.math.min

/** Local hardware-backed compression. The Dart outbox only receives the final immutable file. */
@androidx.annotation.OptIn(UnstableApi::class)
class VideoOptimizer(private val context: Context) {
    private val handler = Handler(Looper.getMainLooper())
    private var active = false

    private data class Info(val width: Int, val height: Int, val duration: Long, val audio: Boolean)

    private fun info(file: File): Info {
        val metadata = MediaMetadataRetriever()
        try {
            metadata.setDataSource(file.path)
            val width = metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            val height = metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            val rotation = metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            return Info(
                if (rotation % 180 == 0) width else height,
                if (rotation % 180 == 0) height else width,
                metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0,
                metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) == "yes"
            )
        } finally {
            metadata.release()
        }
    }

    fun compress(path: String?, result: MethodChannel.Result) {
        val source = path?.let { File(it) }
        if (active || source == null || !source.isFile || source.length() < 1024 * 1024 || source.length() > 50L * 1024 * 1024) {
            result.success(null)
            return
        }
        val original = try { info(source) } catch (_: Exception) {
            result.success(null)
            return
        }
        if (original.width < 2 || original.height < 2 || original.duration <= 0) {
            result.success(null)
            return
        }
        val output = File.createTempFile("union-video-", ".mp4", context.cacheDir)
        output.delete() // Transformer requires a fresh output path.
        active = true
        var finished = false
        var transformer: Transformer? = null
        val timeout = Runnable {
            if (!finished) {
                finished = true
                active = false
                transformer?.cancel()
                output.delete()
                result.success(null)
            }
        }
        fun finish(valid: Boolean) {
            if (finished) return
            finished = true
            active = false
            handler.removeCallbacks(timeout)
            val useful = valid && output.isFile && output.length() in 1L until source.length()
            if (!useful) output.delete()
            result.success(if (useful) output.path else null)
        }
        try {
            // Preserve portrait/landscape and never enlarge the input.
            val scale = min(1.0, min(
                (if (original.width >= original.height) 1280.0 else 720.0) / original.width,
                (if (original.width >= original.height) 720.0 else 1280.0) / original.height
            ))
            val height = (original.height * scale).toInt().coerceAtLeast(2) / 2 * 2
            val edited = EditedMediaItem.Builder(MediaItem.fromUri(Uri.fromFile(source)))
                .setEffects(Effects(emptyList(), listOf(Presentation.createForHeight(height))))
                .build()
            val export = Transformer.Builder(context)
                .setVideoMimeType(MimeTypes.VIDEO_H264)
                .setAudioMimeType(MimeTypes.AUDIO_AAC)
                .setEncoderFactory(DefaultEncoderFactory.Builder(context)
                    .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(1_100_000).build())
                    .build())
                .addListener(object : Transformer.Listener {
                    override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                        val valid = try {
                            val compressed = info(output)
                            compressed.width > 0 && compressed.height > 0 &&
                                compressed.audio == original.audio &&
                                abs(compressed.duration - original.duration) <= 500
                        } catch (_: Exception) { false }
                        finish(valid)
                    }
                    override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
                        finish(false)
                    }
                })
                .build()
            transformer = export
            handler.postDelayed(timeout, 120_000)
            export.start(edited, output.path)
        } catch (_: Exception) {
            finish(false)
        }
    }
}
