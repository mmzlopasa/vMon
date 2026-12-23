package dev.scyde.vmon

import android.app.Application
import android.os.Build
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import dev.scyde.vmon.data.Connection
import dev.scyde.vmon.data.FileStore
import dev.scyde.vmon.data.Gateway
import dev.scyde.vmon.data.KeystoreDeviceKey
import dev.scyde.vmon.data.Link
import dev.scyde.vmon.data.Screen
import dev.scyde.vmon.model.VmonState
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

class VmonViewModel(application: Application) : AndroidViewModel(application) {
    private val key by lazy { KeystoreDeviceKey() }

    // Demo builds never connect to anything.
    private val connection = if (BuildConfig.DEBUG) null else Connection(Gateway(key), FileStore(application))
    private var job: Job? = null

    val lock = LockState()

    val screen: StateFlow<Screen> = connection?.screen ?: MutableStateFlow(demo(application))

    /** Connected only while the app is on the screen. */
    fun start() {
        val connection = connection ?: return
        if (job?.isActive != true) job = viewModelScope.launch { connection.run() }
    }

    fun stop() {
        job?.cancel()
        job = null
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
            key.delete()
            connection.forget()
        }
    }

    private fun demo(application: Application): Screen {
        val text = application.assets.open("state.json").bufferedReader().use { it.readText() }
        return Screen.Overview(VmonState.parse(text), Link.LIVE, null)
    }
}
