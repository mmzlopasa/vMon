package dev.scyde.vmon

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performScrollToNode
import dev.scyde.vmon.model.VmonState
import dev.scyde.vmon.ui.HomeScreen
import dev.scyde.vmon.ui.VmonTheme
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w412dp-h915dp-420dpi")
class HomeScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private val example = VmonState.parse(File(System.getProperty("vmon.contract")!!).readText())

    @Test
    fun demoIsLabelledInDarkTheme() = show(example, dark = true, name = "home-dark") {
        compose.onNodeWithText("Demo data", substring = true).assertIsDisplayed()
        compose.onNodeWithText("Needs a look", substring = true).assertIsDisplayed()
    }

    @Test
    fun rendersInLightTheme() = show(example, dark = false, name = "home-light") {
        compose.onNodeWithText("demo-host", substring = true).assertIsDisplayed()
    }

    @Test
    fun storageIsAtTheEndOfTheList() = show(example, dark = true, name = "home-storage") {
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("demo-pool", substring = true))
        compose.onNodeWithText("48% of", substring = true).assertIsDisplayed()
    }

    @Test
    fun missingStateIsUnknown() = show(null, dark = true, name = "home-unknown") {
        compose.onNodeWithText("Status unknown", substring = true).assertIsDisplayed()
    }

    private fun show(state: VmonState?, dark: Boolean, name: String, check: () -> Unit) {
        compose.setContent { VmonTheme(dark = dark) { HomeScreen(state) } }
        check()
        val folder = File(System.getProperty("vmon.screenshots")!!).apply { mkdirs() }
        File(folder, "$name.png").outputStream().use {
            compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it)
        }
    }
}
