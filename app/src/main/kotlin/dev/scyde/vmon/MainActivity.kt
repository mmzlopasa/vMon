package dev.scyde.vmon

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import dev.scyde.vmon.model.VmonState
import dev.scyde.vmon.ui.HomeScreen
import dev.scyde.vmon.ui.VmonTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        // Phase 0 shows the bundled example. Phase 2 replaces it with the gateway.
        val state = runCatching {
            VmonState.parse(assets.open("state.json").bufferedReader().use { it.readText() })
        }.getOrNull()

        setContent {
            VmonTheme { HomeScreen(state) }
        }
    }
}
