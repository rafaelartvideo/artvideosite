package br.com.unionworld.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import java.io.File

/**
 * Após reiniciar o aparelho (ou atualizar o aplicativo) com uma jornada ativa, o Android não
 * permite iniciar serviço de localização nem abrir tela em segundo plano. Este receptor só
 * lembra o motorista, por notificação, de tocar para retomar o rastreamento. O estado vem do
 * arquivo gravado pelo aplicativo (tracking_intent.json); sem jornada ativa, nada acontece.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        try {
            // Mesma pasta do armazenamento do aplicativo (FileLocalStore em <arquivos>/store).
            val file = File(context.filesDir, "store/tracking_intent.json")
            if (!file.exists() || !file.readText().contains("\"active\":true")) return
            notify(context, updated = action == Intent.ACTION_MY_PACKAGE_REPLACED)
        } catch (_: Exception) {
            // Falha silenciosa: o aplicativo reconcilia o estado ao ser aberto.
        }
    }

    private fun notify(context: Context, updated: Boolean) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channelId = "journey_resume"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(channelId, "Retomada da jornada", NotificationManager.IMPORTANCE_HIGH)
            )
        }
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
        val pending = PendingIntent.getActivity(
            context, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(context, channelId)
        } else {
            @Suppress("DEPRECATION") Notification.Builder(context)
        }
        val notification = builder
            .setSmallIcon(android.R.drawable.ic_dialog_map)
            .setContentTitle("Jornada em andamento")
            .setContentText(
                if (updated) "O aplicativo foi atualizado. Toque para conferir o rastreamento."
                else "O aparelho foi reiniciado. Toque para retomar o rastreamento."
            )
            .setContentIntent(pending)
            .setAutoCancel(true)
            .build()
        manager.notify(4101, notification)
    }
}
