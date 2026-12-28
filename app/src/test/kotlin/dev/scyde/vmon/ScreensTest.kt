package dev.scyde.vmon

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import dev.scyde.vmon.data.Link
import dev.scyde.vmon.data.PairProblem
import dev.scyde.vmon.data.Screen
import dev.scyde.vmon.model.Status
import dev.scyde.vmon.model.VmonState
import dev.scyde.vmon.push.PushStatus
import dev.scyde.vmon.ui.LockScreen
import dev.scyde.vmon.ui.Tab
import dev.scyde.vmon.ui.VmonApp
import dev.scyde.vmon.ui.VmonTheme
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w412dp-h915dp-420dpi")
class ScreensTest {
    @get:Rule
    val compose = createComposeRule()

    private val example = VmonState.parse(File(System.getProperty("vmon.contract")!!).readText())
    private val live = Screen.Overview(example, Link.LIVE, 1_767_268_800_000)

    @Test
    fun demoIsLabelled() = show(live, "home-dark") {
        compose.onNodeWithText("Demo data", substring = true).assertIsDisplayed()
        compose.onNodeWithText("Needs a look").assertIsDisplayed()
        compose.onNodeWithText("Live, CPU measured", substring = true).assertIsDisplayed()
        compose.onNodeWithText("3 of 5 OK, 1 off").assertIsDisplayed()
    }

    @Test
    fun homeInLightTheme() = show(live, "home-light", dark = false) {
        compose.onNodeWithText("demo-database").assertIsDisplayed()
    }

    @Test
    fun acknowledgedAlertsAreFolded() {
        val alert = example.alerts.single()
        val many = (1..30).map { alert.copy(id = "$it", title = "Known problem $it", acknowledged = true) }
        val state = example.copy(demo = false, alerts = many)
        show(live.copy(state = state), "home-acknowledged") {
            compose.onNodeWithText("No active alerts").assertIsDisplayed()
            assertEquals(0, compose.onAllNodesWithText("Known problem", substring = true).fetchSemanticsNodes().size)
        }
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("30 acknowledged alerts"))
        compose.onNodeWithText("30 acknowledged alerts").performClick()
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Known problem 1"))
        compose.onNodeWithText("Known problem 1").assertIsDisplayed()
    }

    @Test
    fun notificationsCanBeTested() {
        val quiet = live.copy(state = example.copy(demo = false, alerts = emptyList()))
        var pressed = 0
        compose.setContent {
            VmonTheme(dark = true) { VmonApp(quiet, push = PushStatus.ON, onPush = { pressed++ }) }
        }
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Send test"))
        capture("home-notifications")
        compose.onNodeWithText("Send test").performClick()
        assertEquals(1, pressed)
    }

    @Test
    fun offlineShowsNoHealthyItem() {
        val old = example.copy(demo = false).withoutStatus()
        show(live.copy(state = old, link = Link.OFFLINE), "home-offline") {
            compose.onNodeWithText("No connection to your servers").assertIsDisplayed()
            compose.onNodeWithText("Last update", substring = true).assertIsDisplayed()
            compose.onNodeWithText("5, status unknown").assertIsDisplayed()
        }
        compose.onNodeWithText("Disconnect this phone").assertExists()
    }

    @Test
    fun silentSourceIsNamed() {
        val silent = example.sources.single().copy(status = Status.UNKNOWN, message = "Source did not answer in time")
        val state = example.withoutStatus().copy(sources = listOf(silent))
        show(live.copy(state = state), "home-unknown") {
            compose.onNodeWithText("Status unknown").assertIsDisplayed()
            compose.onNodeWithText("Source did not answer in time").assertIsDisplayed()
        }
    }

    @Test
    fun serversTab() = show(live, "servers", tab = Tab.SERVERS) {
        compose.onNodeWithText("demo-host").assertIsDisplayed()
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("demo-pool"))
        compose.onNodeWithText("48% of", substring = true).assertIsDisplayed()
    }

    @Test
    fun sitesTab() = show(live, "sites", tab = Tab.SITES) {
        compose.onNodeWithText("Demo shop").assertIsDisplayed()
    }

    @Test
    fun pairing() = show(Screen.Unpaired(problem = PairProblem.CODE_REFUSED), "pair") {
        compose.onNodeWithText("Scan code").assertIsDisplayed()
        compose.onNodeWithText("already used", substring = true).assertIsDisplayed()
    }

    @Test
    fun lockHidesEverything() {
        compose.setContent { VmonTheme(dark = true) { LockScreen {} } }
        compose.onNodeWithText("Unlock").assertIsDisplayed()
        capture("lock")
    }

    private fun show(screen: Screen, name: String, dark: Boolean = true, tab: Tab = Tab.HOME, check: () -> Unit) {
        compose.setContent { VmonTheme(dark = dark) { VmonApp(screen, firstTab = tab) } }
        capture(name)
        check()
    }

    private fun capture(name: String) {
        val folder = File(System.getProperty("vmon.screenshots")!!).apply { mkdirs() }
        File(folder, "$name.png").outputStream().use {
            compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it)
        }
    }
}
