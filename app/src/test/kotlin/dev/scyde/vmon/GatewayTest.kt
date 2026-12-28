package dev.scyde.vmon

import dev.scyde.vmon.data.Address
import dev.scyde.vmon.data.Connection
import dev.scyde.vmon.data.DeviceKey
import dev.scyde.vmon.data.Gateway
import dev.scyde.vmon.data.GatewayApi
import dev.scyde.vmon.data.GatewayError
import dev.scyde.vmon.data.Link
import dev.scyde.vmon.data.PairProblem
import dev.scyde.vmon.data.Paired
import dev.scyde.vmon.data.Pairing
import dev.scyde.vmon.data.PushSetup
import dev.scyde.vmon.data.Received
import dev.scyde.vmon.data.RemoteOwner
import dev.scyde.vmon.data.Saved
import dev.scyde.vmon.data.Screen
import dev.scyde.vmon.data.Store
import dev.scyde.vmon.model.Status
import dev.scyde.vmon.model.VmonState
import dev.scyde.vmon.push.PushMessage
import java.io.File
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private object FakeKey : DeviceKey {
    override fun create() = "public"
    override fun sign(text: String) = "signed:${text.replace('\n', '|')}"
    override fun delete() = Unit
}

private class MemoryStore(override var paired: Paired?) : Store {
    override var pushSetup: PushSetup? = null
    var text: String? = null
    override fun loadState() = text?.let { Saved(VmonState.parse(it), 5) }
    override fun saveState(text: String, receivedAt: Long) {
        this.text = text
    }

    override fun clear() {
        paired = null
        text = null
    }
}

class GatewayTest {
    private val example = File(System.getProperty("vmon.contract")!!).readText()
    private val server = MockWebServer()
    private val gateway = Gateway(FakeKey)
    private val address get() = Address(server.url("/").toString().trimEnd('/'), "id", "secret")
    private val paired get() = Paired(address, "device-1")

    @Before
    fun start() = server.start()

    @After
    fun stop() = server.close()

    private fun answer(code: Int, body: String) = server.enqueue(MockResponse(code = code, body = body))

    @Test
    fun readsOnlyRealPairingCodes() {
        val text = "vmon://pair?url=https%3A%2F%2Fvmon.example&code=c0de&id=a.access&secret=s%2B%2F%3D"
        assertEquals(Pairing(Address("https://vmon.example", "a.access", "s+/="), "c0de"), Pairing.parse(text))
        assertNull(Pairing.parse("https://example.com"))
        assertNull(Pairing.parse("vmon://pair?url=http%3A%2F%2Fvmon.example&code=c0de"))
        assertNull(Pairing.parse("vmon://pair?url=https%3A%2F%2Fvmon.example"))
    }

    @Test
    fun pairsAndSignsInWithTheAgreedMessages() = runBlocking {
        answer(200, """{"deviceId":"device-1"}""")
        answer(200, """{"challenge":"abc"}""")
        answer(200, """{"token":"t0ken","expiresInSeconds":3600}""")

        assertEquals(paired, gateway.pair(Pairing(address, "c0de"), "Phone"))
        assertEquals("t0ken", gateway.signIn(paired))

        val pair = server.takeRequest()
        assertEquals("secret", pair.headers["CF-Access-Client-Secret"])
        assertTrue(pair.body!!.utf8().contains("signed:vmon-pair-v1|c0de"))
        server.takeRequest()
        assertTrue(server.takeRequest().body!!.utf8().contains("signed:vmon-session-v1|abc"))
    }

    @Test
    fun tellsRefusalFromAWallInFront() {
        answer(200, """{"challenge":"abc"}""")
        answer(403, """{"error":"device_refused"}""")
        assertThrows(GatewayError.DeviceRefused::class.java) { runBlocking { gateway.signIn(paired) } }
        // A Cloudflare page must never look like a removed phone, or it would wipe the app.
        answer(403, "<html>Forbidden</html>")
        assertThrows(GatewayError.Blocked::class.java) { runBlocking { gateway.signIn(paired) } }
        server.enqueue(MockResponse.Builder().code(302).addHeader("Location", "/login").build())
        assertThrows(GatewayError.Blocked::class.java) { runBlocking { gateway.signIn(paired) } }
    }

    @Test
    fun registersForNotifications() = runBlocking {
        answer(200, """{"firebase":{"projectId":"p","senderId":"1","appId":"a","apiKey":"k"}}""")
        answer(200, """{"registered":true}""")
        answer(200, """{"firebase":null}""")
        assertEquals("p", gateway.firebase(paired, "t0ken")?.projectId)
        gateway.registerPush(paired, "t0ken", "fcm", "key")
        assertNull(gateway.firebase(paired, "t0ken"))
        server.takeRequest()
        val request = server.takeRequest()
        assertEquals("Bearer t0ken", request.headers["Authorization"])
        assertEquals("""{"token":"fcm","key":"key"}""", request.body!!.utf8())
    }

    @Test
    fun signsEveryActionAndKeepsTheSession() = runBlocking {
        val owner = RemoteOwner(MemoryStore(paired)) { gateway }
        answer(200, """{"challenge":"one"}""")
        answer(200, """{"token":"t1"}""")
        answer(200, """{"challenge":"two"}""")
        answer(200, """{"started":true}""")
        answer(424, """{"error":"upstream","message":"Uptime Kuma refused"}""")
        answer(401, """{"error":"unauthorized"}""")
        answer(200, """{"challenge":"three"}""")
        answer(200, """{"token":"t2"}""")
        answer(200, """{"update":{"build":9,"url":"https://example.com/a.apk"}}""")

        owner.act("vm/1", "reboot")
        repeat(3) { server.takeRequest() }
        val action = server.takeRequest()
        assertEquals("Bearer t1", action.headers["Authorization"])
        assertTrue(action.body!!.utf8().contains("signed:vmon-action-v1|two|reboot|vm/1"))

        val refused = assertThrows(GatewayError.Refused::class.java) { runBlocking { owner.monitors() } }
        assertEquals("Uptime Kuma refused", refused.reason)
        // An ended session is renewed without bothering the owner.
        assertEquals(9L, owner.update()?.build)
    }

    @Test
    fun readsOnlyMessagesFromTheOwnGateway() {
        val file = File(File(System.getProperty("vmon.contract")!!).parentFile, "push.json")
        val shared = Json.parseToJsonElement(file.readText()).jsonObject
        val key = shared["key"]!!.jsonPrimitive.content
        val data = shared["d"]!!.jsonPrimitive.content
        assertEquals(Json.decodeFromJsonElement<PushMessage>(shared["message"]!!), PushMessage.decrypt(data, key))
        assertNull(PushMessage.decrypt(data, "A".repeat(43) + "="))
        assertNull(PushMessage.decrypt("nonsense", key))
        assertNull(PushMessage.decrypt("", key))
    }

    @Test
    fun streamsStates() = runBlocking {
        server.enqueue(
            MockResponse.Builder().webSocketUpgrade(
                object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: okhttp3.Response) {
                        webSocket.send(example)
                    }
                },
            ).build(),
        )
        val received = withTimeout(5_000) { gateway.stream(paired, "t0ken").first() }
        assertEquals(Status.WARNING, received.state.overall)
        assertEquals("Bearer t0ken", server.takeRequest().headers["Authorization"])
    }

    private class FakeApi(val signIn: () -> String, val states: () -> Flow<Received>) : GatewayApi {
        override suspend fun pair(pairing: Pairing, deviceName: String): Paired = throw GatewayError.CodeRefused()
        override suspend fun signIn(paired: Paired) = signIn()
        override fun stream(paired: Paired, token: String) = states()
    }

    private suspend fun Connection.awaitLink(link: Link) =
        withTimeout(5_000) { screen.first { (it as? Screen.Overview)?.link == link } } as Screen.Overview

    @Test
    fun losingTheLineMakesEverythingUnknown() = runBlocking {
        val store = MemoryStore(paired)
        val connection = Connection(
            FakeApi({ "t" }) {
                flow {
                    emit(Received(VmonState.parse(example), example))
                    kotlinx.coroutines.delay(100)
                    throw GatewayError.Unreachable()
                }
            },
            store,
        )
        val job = launch { connection.run() }
        assertEquals(Status.WARNING, connection.awaitLink(Link.LIVE).state!!.overall)
        val lost = connection.awaitLink(Link.OFFLINE).state!!
        assertTrue(lost.machines.isNotEmpty() && lost.machines.all { it.status == Status.UNKNOWN })
        assertTrue(lost.sites.all { it.status == Status.UNKNOWN })
        job.cancel()

        // The next start shows the saved list, still without any claim.
        val next = Connection(FakeApi({ "t" }) { flow { awaitCancellation() } }, store).screen.value
        next as Screen.Overview
        assertEquals(Link.CONNECTING, next.link)
        assertTrue(next.state!!.machines.all { it.status == Status.UNKNOWN })
    }

    @Test
    fun removedPhoneForgetsEverything() = runBlocking {
        val store = MemoryStore(paired).apply { text = example }
        val api = FakeApi({ throw GatewayError.DeviceRefused() }) { flow { } }
        val connection = Connection(api, store)
        withTimeout(5_000) { connection.run() }
        assertEquals(Screen.Unpaired(problem = PairProblem.REVOKED), connection.screen.value)
        assertNull(store.paired)
        assertNull(store.text)
    }

    @Test
    fun aWallInFrontKeepsThePairing() = runBlocking {
        val store = MemoryStore(paired).apply { text = example }
        val connection = Connection(FakeApi({ throw GatewayError.Blocked(403) }) { flow { } }, store)
        val job = launch { connection.run() }
        connection.awaitLink(Link.BLOCKED)
        assertEquals(paired, store.paired)
        job.cancel()
    }

    @Test
    fun explainsWhyPairingFailed() = runBlocking {
        val connection = Connection(FakeApi({ "t" }) { flow { } }, MemoryStore(null))
        assertFalse(connection.pair("https://example.com", "Phone"))
        assertEquals(PairProblem.NOT_A_CODE, (connection.screen.value as Screen.Unpaired).problem)
        assertFalse(connection.pair("vmon://pair?url=https%3A%2F%2Fvmon.example&code=c0de", "Phone"))
        assertEquals(PairProblem.CODE_REFUSED, (connection.screen.value as Screen.Unpaired).problem)
    }
}
