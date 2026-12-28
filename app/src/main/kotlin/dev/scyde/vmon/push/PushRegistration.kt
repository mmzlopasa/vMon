package dev.scyde.vmon.push

import android.content.Context
import android.util.Log
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import dev.scyde.vmon.data.FirebaseValues
import dev.scyde.vmon.data.GatewayApi
import dev.scyde.vmon.data.Paired
import dev.scyde.vmon.data.PushApi
import dev.scyde.vmon.data.PushSetup
import dev.scyde.vmon.data.Store
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

enum class PushStatus { CHECKING, ON, NOT_ALLOWED, NOT_SET_UP, FAILED, TEST_SENT }

/** Tells the gateway where this phone can be reached. */
class PushRegistration<T>(
    private val context: Context,
    private val api: T,
    private val store: Store,
) where T : GatewayApi, T : PushApi {

    /** Safe to repeat. Runs on every start, because Google may change the token. */
    suspend fun register(): PushStatus = guarded { paired ->
        val session = api.signIn(paired)
        val firebase = api.firebase(paired, session) ?: return@guarded PushStatus.NOT_SET_UP
        val old = store.pushSetup
        val setup = PushSetup(firebase, old?.key ?: newKey())
        store.pushSetup = setup
        if (old != null && old.firebase != firebase) {
            // Firebase cannot be changed in a running app. The next start uses the new values.
            return@guarded PushStatus.FAILED
        }
        check(startFirebase(context, firebase)) { "Firebase did not start" }
        val fcmToken = Tasks.await(FirebaseMessaging.getInstance().token, 30, TimeUnit.SECONDS)
        api.registerPush(paired, session, fcmToken, setup.key)
        WatchdogService.schedule(context)
        PushStatus.ON
    }

    suspend fun test(): PushStatus = guarded { paired ->
        api.testPush(paired, api.signIn(paired))
        PushStatus.TEST_SENT
    }

    fun stop() {
        WatchdogService.cancel(context)
        Notifications(context).clearAll()
        if (FirebaseApp.getApps(context).isNotEmpty()) FirebaseMessaging.getInstance().deleteToken()
    }

    /** Whatever goes wrong with notifications must not take the app down. */
    private suspend fun guarded(block: suspend (Paired) -> PushStatus): PushStatus = withContext(Dispatchers.IO) {
        val paired = store.paired ?: return@withContext PushStatus.CHECKING
        try {
            block(paired)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            Log.w(TAG, "registration failed: ${error.javaClass.simpleName}")
            PushStatus.FAILED
        }
    }

    companion object {
        private const val TAG = "vMonPush"

        fun startFirebase(context: Context, values: FirebaseValues): Boolean = try {
            if (FirebaseApp.getApps(context).isEmpty()) {
                FirebaseApp.initializeApp(
                    context,
                    FirebaseOptions.Builder()
                        .setProjectId(values.projectId)
                        .setGcmSenderId(values.senderId)
                        .setApplicationId(values.appId)
                        .setApiKey(values.apiKey)
                        .build(),
                )
            }
            FirebaseMessaging.getInstance()
            true
        } catch (error: RuntimeException) {
            Log.e(TAG, "Firebase did not start", error)
            false
        }

        private fun newKey(): String =
            Base64.getEncoder().encodeToString(ByteArray(32).also { SecureRandom().nextBytes(it) })
    }
}
