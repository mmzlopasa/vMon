package dev.scyde.vmon

import android.app.Application
import android.os.Build
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import dev.scyde.vmon.data.Connection
import dev.scyde.vmon.data.DemoOwner
import dev.scyde.vmon.data.FileStore
import dev.scyde.vmon.data.Gateway
import dev.scyde.vmon.data.KeystoreDeviceKey
import dev.scyde.vmon.data.Link
import dev.scyde.vmon.data.OwnerApi
import dev.scyde.vmon.data.RemoteOwner
import dev.scyde.vmon.data.Screen
import dev.scyde.vmon.model.VmonState
import dev.scyde.vmon.push.Notifications
import dev.scyde.vmon.push.PushRegistration
import dev.scyde.vmon.push.PushStatus
import dev.scyde.vmon.widget.StatusWidget
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

class VmonViewModel(application: Application) : AndroidViewModel(application) {
    private val key by lazy { KeystoreDeviceKey() }

    // Demo builds never connect to anything.
    private val store = FileStore(application)
    private val gateway by lazy { Gateway(key) }
    val owner: OwnerApi = if (BuildConfig.DEBUG) DemoOwner() else RemoteOwner(store) { gateway }
    private val connection = if (BuildConfig.DEBUG) null else Connection(gateway, store)
    private val registration by lazy { PushRegistration(application, gateway, store) }
    private val notifications = Notifications(application)
    private var job: Job? = null
    private var registering: Job? = null

    private val mutablePush = MutableStateFlow(PushStatus.CHECKING)
    val push: StateFlow<PushStatus> = mutablePush.asStateFlow()

    val lock = LockState()

    val screen: StateFlow<Screen> = connection?.screen ?: MutableStateFlow(demo(application))

    /** Connected only while the app is on the screen. */
    fun start() {
        val connection = connection ?: return
        if (job?.isActive != true) job = viewModelScope.launch { connection.run() }
        refreshPush()
    }

    /** Also called when the permission has just been given. */
    fun refreshPush() {
        val connection = connection ?: return
        if (registering?.isActive == true) return
        registering = viewModelScope.launch {
            // Before that there may be no pairing, or no way to the gateway.
            connection.screen.first { it is Screen.Overview && it.link == Link.LIVE }
            mutablePush.value = if (notifications.allowed) registration.register() else PushStatus.NOT_ALLOWED
        }
    }

    fun testPush() {
        viewModelScope.launch { mutablePush.value = registration.test() }
    }

    fun stop() {
        job?.cancel()
        job = null
        val shown = connection?.screen?.value as? Screen.Overview ?: return
        if (shown.link != Link.LIVE || shown.state == null || shown.receivedAt == null) return
        StatusWidget.remember(getApplication(), shown.state, shown.receivedAt)
    }

    fun pair(text: String) {
        val connection = connection ?: return
        viewModelScope.launch {
            if (connection.pair(text, "${Build.MANUFACTURER} ${Build.MODEL}")) start()
        }
    }

    fun scannerFailed() {
        connection?.scannerFailed()
    }

    fun forget() {
        val connection = connection ?: return
        val running = job
        job = null
        viewModelScope.launch {
            // Wait, or a last write could bring the state back.
            running?.cancelAndJoin()
            registering?.cancelAndJoin()
            registration.stop()
            mutablePush.value = PushStatus.CHECKING
            key.delete()
            connection.forget()
            StatusWidget.forget(getApplication())
        }
    }

    private fun demo(application: Application): Screen {
        val text = application.assets.open("state.json").bufferedReader().use { it.readText() }
        return Screen.Overview(VmonState.parse(text), Link.LIVE, null)
    }
}
