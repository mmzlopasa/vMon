package dev.scyde.vmon

import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import dev.scyde.vmon.ui.LockScreen
import dev.scyde.vmon.ui.VmonApp
import dev.scyde.vmon.ui.VmonTheme

class MainActivity : ComponentActivity() {
    private val model: VmonViewModel by viewModels()
    private lateinit var lock: AppLock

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
                    VmonApp(screen, onScan = ::scan, onPairText = model::pair, onForget = model::forget)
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

    private fun scan() {
        val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
        GmsBarcodeScanning.getClient(this, options).startScan()
            .addOnSuccessListener { code -> code.rawValue?.let(model::pair) }
            .addOnFailureListener { model.scannerFailed() }
    }
}
