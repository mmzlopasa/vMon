package dev.scyde.vmon

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import dev.scyde.vmon.push.PushStatus
import dev.scyde.vmon.ui.LockScreen
import dev.scyde.vmon.ui.VmonApp
import dev.scyde.vmon.ui.VmonTheme

class MainActivity : ComponentActivity() {
    private val model: VmonViewModel by viewModels()
    private lateinit var lock: AppLock
    private val askPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { given ->
        if (given) model.refreshPush() else openNotificationSettings()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        lock = AppLock(this, model.lock, enabled = !BuildConfig.DEBUG)
        // Server names do not belong in the list of recent apps.
        if (!BuildConfig.DEBUG && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            setRecentsScreenshotEnabled(false)
        }

        setContent {
            VmonTheme {
                if (lock.locked) {
                    LockScreen(onUnlock = lock::ask)
                } else {
                    val screen by model.screen.collectAsState()
                    val push by model.push.collectAsState()
                    VmonApp(
                        screen,
                        owner = model.owner,
                        push = push,
                        onScan = ::scan,
                        onPairText = model::pair,
                        onPush = { onPush(push) },
                        onForget = model::forget,
                    )
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        lock.onStart()
        model.start()
    }

    override fun onResume() {
        super.onResume()
        lock.onResume()
    }

    override fun onStop() {
        lock.onStop()
        if (!isChangingConfigurations) model.stop()
        super.onStop()
    }

    private fun onPush(status: PushStatus) = when (status) {
        PushStatus.ON, PushStatus.TEST_SENT -> model.testPush()
        PushStatus.NOT_ALLOWED -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            askPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            openNotificationSettings()
        }
        else -> model.refreshPush()
    }

    private fun openNotificationSettings() {
        startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName),
        )
    }

    private fun scan() {
        val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
        GmsBarcodeScanning.getClient(this, options).startScan()
            .addOnSuccessListener { code -> code.rawValue?.let(model::pair) }
            .addOnFailureListener { model.scannerFailed() }
    }
}
