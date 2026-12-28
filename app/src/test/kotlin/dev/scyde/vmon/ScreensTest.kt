package dev.scyde.vmon

import android.content.Context
import android.graphics.Bitmap
import android.widget.FrameLayout
import android.widget.TextView
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextReplacement
import androidx.test.core.app.ApplicationProvider
import dev.scyde.vmon.data.DemoOwner
import dev.scyde.vmon.data.GatewayError
import dev.scyde.vmon.data.Link
import dev.scyde.vmon.data.MonitorInput
import dev.scyde.vmon.data.OwnerApi
import dev.scyde.vmon.data.PairProblem
import dev.scyde.vmon.data.Screen
import dev.scyde.vmon.model.Outage
import dev.scyde.vmon.model.Status
import dev.scyde.vmon.model.VmonState
import dev.scyde.vmon.push.PushStatus
import dev.scyde.vmon.ui.Kind
import dev.scyde.vmon.ui.LockScreen
import dev.scyde.vmon.ui.Place
import dev.scyde.vmon.ui.Tab
import dev.scyde.vmon.ui.VmonApp
import dev.scyde.vmon.ui.VmonTheme
import dev.scyde.vmon.widget.StatusWidget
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
    private val asked = mutableListOf<String>()
    private val owner = object : OwnerApi by DemoOwner({ 1_767_268_800_000 }) {
        override suspend fun act(machineId: String, action: String) {
            asked += "$action $machineId"
            if (machineId == "ct-201") throw GatewayError.Refused("Access was refused (403)")
        }

        override suspend fun acknowledge(alertId: String) {
            asked += "acknowledge $alertId"
        }

        override suspend fun saveMonitor(id: String?, input: MonitorInput) {
            asked += "$id $input"
        }
    }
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
            VmonTheme(dark = true) {
                VmonApp(quiet, owner, push = PushStatus.ON, onPush = { pressed++ }, firstTab = Tab.MORE)
            }
        }
        capture("more")
        compose.onNodeWithText("Mute notifications for").assertIsDisplayed()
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
    fun machineShowsChartsAndAsksBeforeActing() {
        show(live, "machine", place = Place(Kind.MACHINE, "vm-101")) {
            compose.onNodeWithText("demo-web").assertIsDisplayed()
            compose.onNode(hasContentDescription("CPU, last value", substring = true)).assertExists()
        }
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Restart"))
        compose.onNodeWithText("Start").assertDoesNotExist()
        compose.onNodeWithText("Restart").performClick()
        compose.onNodeWithText("Restart demo-web?").assertIsDisplayed()
        assertEquals(emptyList<String>(), asked)
        compose.onNodeWithText("Cancel").performClick()
        assertEquals(emptyList<String>(), asked)
        compose.onNodeWithText("Restart").performClick()
        compose.onNode(hasText("Restart") and hasAnyAncestor(isDialog())).performClick()
        compose.waitForIdle()
        assertEquals(listOf("reboot vm-101"), asked)
        compose.onNodeWithText("Proxmox accepted it", substring = true).assertExists()
    }

    @Test
    fun refusedActionSaysWhy() {
        show(live, "machine-refused", place = Place(Kind.MACHINE, "ct-201")) { }
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Shut down"))
        compose.onNodeWithText("Shut down").performClick()
        compose.onNode(hasText("Shut down") and hasAnyAncestor(isDialog())).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Access was refused (403)").assertExists()
        compose.onNodeWithText("Proxmox accepted it", substring = true).assertDoesNotExist()
    }

    @Test
    fun hostOffersNoAction() = show(live, "host", place = Place(Kind.MACHINE, "host-1")) {
        for (action in listOf("Start", "Restart", "Shut down", "Back up now")) {
            compose.onNodeWithText(action).assertDoesNotExist()
        }
    }

    @Test
    fun offlineOffersNoAction() {
        val old = live.copy(state = example.withoutStatus(), link = Link.OFFLINE)
        show(old, "machine-offline", place = Place(Kind.MACHINE, "vm-101")) {
            compose.onNodeWithText("Restart").assertDoesNotExist()
        }
    }

    @Test
    fun alertCanBeAcknowledged() {
        show(live, "home-alert") { compose.onAllNodesWithText(example.alerts.single().title)[0].performClick() }
        compose.onNodeWithText("Acknowledge").performClick()
        compose.waitForIdle()
        assertEquals(listOf("acknowledge ${example.alerts.single().id}"), asked)
    }

    @Test
    fun outageCanBeAcknowledged() {
        val state = example.copy(outage = Outage("2026-01-01T11:30:00.000Z", acknowledged = false))
        show(live.copy(state = state), "home-outage") { compose.onNodeWithText("Acknowledge").performClick() }
        compose.waitForIdle()
        assertEquals(listOf("acknowledge outage"), asked)
    }

    @Test
    fun storageShowsItsDisks() = show(live, "storage", place = Place(Kind.STORAGE, example.storages.single().id)) {
        compose.onNodeWithText("disk-2").assertIsDisplayed()
    }

    @Test
    fun siteDetails() = show(live, "site", place = Place(Kind.SITE, "s1")) {
        compose.onNodeWithText("Edit monitor").assertIsDisplayed()
        compose.onNodeWithText("Mute notifications for").assertIsDisplayed()
    }

    @Test
    fun monitorsAreListedAndChanged() {
        show(live, "monitors", place = Place(Kind.MONITORS)) {
            compose.onNodeWithText("Demo printer").assertIsDisplayed()
            compose.onNodeWithText("Paused").assertIsDisplayed()
        }
        compose.onNodeWithText("Demo mail").performClick()
        compose.waitForIdle()
        capture("monitor")
        compose.onNodeWithText("Name").performTextReplacement("New mail")
        compose.onNodeWithText("Save").performClick()
        compose.waitForIdle()
        assertEquals(listOf("s2 ${MonitorInput("New mail", "port", "mail.example.com", 25, 60)}"), asked)
        compose.onNodeWithText("Monitors").assertIsDisplayed()
    }

    @Test
    fun history() = show(live, "history", tab = Tab.HISTORY) {
        compose.onNodeWithText("demo-database").assertIsDisplayed()
        compose.onNodeWithText("Reboot requested", substring = true).assertIsDisplayed()
    }

    @Test
    fun widgetForgetsOldStatus() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        fun text(now: Long): String {
            val view = StatusWidget.views(context, now).apply(context, FrameLayout(context))
            return view.findViewById<TextView>(R.id.title).text.toString()
        }
        StatusWidget.remember(context, example.copy(overall = Status.OK), 1_000_000_000)
        assertEquals("Everything is running", text(1_000_000_000 + 60_000))
        assertEquals("Status unknown", text(1_000_000_000 + 60 * 60_000))
        StatusWidget.forget(context)
        assertEquals("Status unknown", text(1_000_000_000))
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

    private fun show(
        screen: Screen,
        name: String,
        dark: Boolean = true,
        tab: Tab = Tab.HOME,
        place: Place? = null,
        check: () -> Unit,
    ) {
        compose.setContent {
            VmonTheme(dark = dark) { VmonApp(screen, owner, firstTab = tab, firstPlace = place) }
        }
        compose.mainClock.advanceTimeBy(500)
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
