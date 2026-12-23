package dev.scyde.vmon

import android.app.Activity
import android.app.KeyguardManager
import android.hardware.biometrics.BiometricManager.Authenticators
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** Lives in the view model, so turning the phone does not lock the app again. */
class LockState {
    var locked by mutableStateOf(true)
    var leftAt: Long? = null
}

/**
 * Asks for a fingerprint, or the screen lock, before showing anything. A phone
 * without any screen lock cannot be asked, so there the app opens directly.
 */
class AppLock(private val activity: Activity, private val state: LockState, enabled: Boolean) {
    private val active = enabled && activity.getSystemService(KeyguardManager::class.java).isDeviceSecure
    private var prompt: CancellationSignal? = null
    private var askOnResume = false

    val locked: Boolean get() = active && state.locked

    fun onStart() {
        val away = state.leftAt?.let { SystemClock.elapsedRealtime() - it }
        if (away != null && away > GRACE_MS) state.locked = true
        askOnResume = true
    }

    /** Once per visit: a cancelled prompt leaves the button, not a loop. */
    fun onResume() {
        if (askOnResume) ask()
        askOnResume = false
    }

    fun onStop() {
        state.leftAt = SystemClock.elapsedRealtime()
    }

    fun ask() {
        if (!locked || prompt != null) return
        val builder = BiometricPrompt.Builder(activity).setTitle(activity.getString(R.string.unlock_title))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL)
        } else {
            @Suppress("DEPRECATION")
            builder.setDeviceCredentialAllowed(true)
        }
        val signal = CancellationSignal().also { prompt = it }
        builder.build().authenticate(
            signal,
            activity.mainExecutor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    prompt = null
                    state.locked = false
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    prompt = null
                }
            },
        )
    }

    private companion object {
        const val GRACE_MS = 60_000L
    }
}
