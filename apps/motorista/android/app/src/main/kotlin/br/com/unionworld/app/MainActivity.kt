package br.com.unionworld.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.core.content.FileProvider
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.security.MessageDigest

/**
 * Ponte do atualizador integrado. O aplicativo baixa e confere o APK; aqui só se consulta o que
 * o Android sabe (autorização de fonte, pacote, versão e certificado) e se abre o instalador
 * NATIVO. A confirmação da instalação é sempre do sistema: nada é instalado em silêncio.
 */
class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Os canais precisam existir antes da primeira notificação do servidor.
        NotificationChannels.create(this)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val videoOptimizer = VideoOptimizer(applicationContext)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "unionworld/video_optimizer").setMethodCallHandler { call, result ->
            if (call.method == "compress") videoOptimizer.compress(call.argument<String>("path"), result)
            else result.notImplemented()
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, NOTIFY_CHANNEL).setMethodCallHandler { call, result ->
            if (call.method == "show") {
                try {
                    showNotice(call.argument<String>("title") ?: "Union World", call.argument<String>("body") ?: "")
                    result.success(null)
                } catch (e: Exception) {
                    result.error("notify_failed", e.message, null)
                }
            } else {
                result.notImplemented()
            }
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL).setMethodCallHandler { call, result ->
            try {
                when (call.method) {
                    "canInstall" -> result.success(canInstall())
                    "openInstallSettings" -> {
                        openInstallSettings()
                        result.success(null)
                    }
                    "inspect" -> result.success(inspect(requirePath(call.argument<String>("path"))))
                    "install" -> {
                        install(requirePath(call.argument<String>("path")))
                        result.success(null)
                    }
                    else -> result.notImplemented()
                }
            } catch (e: Exception) {
                result.error("updater_failed", e.message, null)
            }
        }
    }

    /** Aviso local de mudança na jornada; tocar volta ao aplicativo. */
    private fun showNotice(title: String, body: String) {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && !manager.areNotificationsEnabled()) return
        val channelId = "journey_updates"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(channelId, "Mudanças na jornada", NotificationManager.IMPORTANCE_HIGH)
            )
        }
        val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return
        val pending = PendingIntent.getActivity(
            this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, channelId)
        } else {
            @Suppress("DEPRECATION") Notification.Builder(this)
        }
        val notification = builder
            .setSmallIcon(android.R.drawable.ic_dialog_map)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setContentIntent(pending)
            .setAutoCancel(true)
            .build()
        // Mesmo texto substitui o aviso anterior em vez de acumular.
        manager.notify((title + body).hashCode(), notification)
    }

    private fun canInstall(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()

    private fun openInstallSettings() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName"))
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        startActivity(intent)
    }

    /** Só arquivos dentro de cache/updates podem ser inspecionados ou instalados. */
    private fun requirePath(path: String?): File {
        val file = File(path ?: throw IllegalArgumentException("Caminho ausente"))
        val root = File(cacheDir, "updates").canonicalFile
        val canonical = file.canonicalFile
        if (!canonical.path.startsWith(root.path + File.separator) || !canonical.isFile) {
            throw IllegalArgumentException("Arquivo de atualização inválido")
        }
        return canonical
    }

    @Suppress("DEPRECATION")
    private fun inspect(file: File): Map<String, Any>? {
        val pm = packageManager
        val archive = archiveInfo(pm, file) ?: return null
        val installed = installedInfo(pm) ?: return null
        val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) archive.longVersionCode else archive.versionCode.toLong()
        val archiveSigners = signerDigests(archive)
        val installedSigners = signerDigests(installed)
        return mapOf(
            "package" to archive.packageName,
            "versionCode" to code,
            "signatureMatches" to (archiveSigners.isNotEmpty() && archiveSigners == installedSigners),
        )
    }

    @Suppress("DEPRECATION")
    private fun archiveInfo(pm: PackageManager, file: File): PackageInfo? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pm.getPackageArchiveInfo(file.path, PackageManager.GET_SIGNING_CERTIFICATES)
        } else {
            pm.getPackageArchiveInfo(file.path, PackageManager.GET_SIGNATURES)
        }

    @Suppress("DEPRECATION")
    private fun installedInfo(pm: PackageManager): PackageInfo? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
        } else {
            pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES)
        }

    /** SHA-256 de cada certificado que assina o pacote (comparação por conjunto). */
    @Suppress("DEPRECATION")
    private fun signerDigests(info: PackageInfo): Set<String> {
        val signatures: Array<Signature> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signing = info.signingInfo ?: return emptySet()
            signing.apkContentsSigners ?: return emptySet()
        } else {
            info.signatures ?: return emptySet()
        }
        return signatures.map { signature ->
            MessageDigest.getInstance("SHA-256").digest(signature.toByteArray())
                .joinToString("") { "%02x".format(it) }
        }.toSet()
    }

    private fun install(file: File) {
        val uri = FileProvider.getUriForFile(this, "$packageName.updates", file)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        startActivity(intent)
    }

    companion object {
        private const val CHANNEL = "br.com.unionworld/updater"
        private const val NOTIFY_CHANNEL = "br.com.unionworld/notify"
    }
}
