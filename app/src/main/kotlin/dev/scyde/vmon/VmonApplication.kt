package dev.scyde.vmon

import android.app.Application
import dev.scyde.vmon.data.FileStore
import dev.scyde.vmon.push.Notifications
import dev.scyde.vmon.push.PushRegistration

class VmonApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        if (BuildConfig.DEBUG) return
        Notifications(this).createChannels()
        // A message can start the app, and Firebase has to be ready for it by then.
        FileStore(this).pushSetup?.let { PushRegistration.startFirebase(this, it.firebase) }
    }
}
