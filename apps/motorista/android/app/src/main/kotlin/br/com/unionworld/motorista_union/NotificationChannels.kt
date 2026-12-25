package br.com.unionworld.motorista_union

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build

/**
 * Canais das notificações push, um por categoria (o usuário ajusta cada um no Android). Os
 * identificadores são os mesmos usados pelo servidor em supabase/functions/_shared/app-push.mjs.
 */
object NotificationChannels {
    private val channels = listOf(
        "union_atribuicoes" to "Novas atribuições",
        "union_alteracoes" to "Alterações e reagendamentos",
        "union_cancelamentos" to "Cancelamentos",
        "union_avisos" to "Avisos da operação",
    )

    fun create(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        for ((id, name) in channels) {
            manager.createNotificationChannel(NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH))
        }
    }
}
