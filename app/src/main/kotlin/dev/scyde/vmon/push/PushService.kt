package dev.scyde.vmon.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dev.scyde.vmon.data.FileStore
import dev.scyde.vmon.data.Gateway
import dev.scyde.vmon.data.KeystoreDeviceKey
import kotlinx.coroutines.runBlocking

/** Both callbacks run on a background thread of Firebase. */
class PushService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val key = FileStore(this).pushSetup?.key ?: return
        val data = message.data["d"] ?: return
        PushMessage.decrypt(data, key)?.let { Notifications(this).show(it) }
    }

    override fun onNewToken(token: String) {
        runBlocking { PushRegistration(this@PushService, Gateway(KeystoreDeviceKey()), FileStore(this@PushService)).register() }
    }
}
