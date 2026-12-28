package dev.scyde.vmon.data

import dev.scyde.vmon.model.VmonState
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.channels.trySendBlocking
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

sealed class GatewayError(message: String) : IOException(message) {
    /** No network, or nothing answers. */
    class Unreachable : GatewayError("unreachable")

    /** Something answered, but not the gateway. Usually Cloudflare Access. */
    class Blocked(val code: Int) : GatewayError("blocked $code")

    /** The pairing code is wrong, used or too old. */
    class CodeRefused : GatewayError("code refused")

    /** This phone was removed on the gateway. */
    class DeviceRefused : GatewayError("device refused")

    /** The session ended. Signing in again fixes it. */
    class SessionEnded : GatewayError("session ended")

    /** The gateway understood and said no. [reason] is meant for the owner. */
    class Refused(val reason: String?) : GatewayError("refused")
}

@Serializable
data class Paired(val address: Address, val deviceId: String)

interface GatewayApi {
    suspend fun pair(pairing: Pairing, deviceName: String): Paired

    suspend fun signIn(paired: Paired): String

    /** States as they arrive. Ends with a [GatewayError] when the connection does. */
    fun stream(paired: Paired, token: String): Flow<Received>
}

/** The public values that Firebase needs to reach this app. */
@Serializable
data class FirebaseValues(val projectId: String, val senderId: String, val appId: String, val apiKey: String)

/** [key] decrypts notifications. It is made on this phone and known only to the gateway. */
@Serializable
data class PushSetup(val firebase: FirebaseValues, val key: String)

interface PushApi {
    /** Null when the gateway has no Firebase files. */
    suspend fun firebase(paired: Paired, token: String): FirebaseValues?

    suspend fun registerPush(paired: Paired, token: String, fcmToken: String, key: String)

    suspend fun testPush(paired: Paired, token: String)
}

/** [text] is kept, so the last state can be shown without a connection. */
data class Received(val state: VmonState, val text: String)

class Gateway(private val key: DeviceKey) :
    GatewayApi,
    PushApi {
    private val json = Json { ignoreUnknownKeys = true }

    // A redirect would mean a sign-in page, and must never carry the token along.
    private val client = OkHttpClient.Builder()
        .followRedirects(false)
        .callTimeout(20, TimeUnit.SECONDS)
        .build()
    private val streamClient = client.newBuilder().callTimeout(0, TimeUnit.SECONDS).build()

    override suspend fun pair(pairing: Pairing, deviceName: String): Paired = withContext(Dispatchers.IO) {
        val body = PairBody(
            code = pairing.code,
            name = deviceName.take(60),
            publicKey = key.create(),
            signature = key.sign("vmon-pair-v1\n${pairing.code}"),
        )
        val answer = post(pairing.address, "/api/v1/pair", json.encodeToString(body))
        Paired(pairing.address, json.decodeFromString<PairAnswer>(answer).deviceId)
    }

    override suspend fun signIn(paired: Paired): String = withContext(Dispatchers.IO) {
        val answer = post(paired.address, "/api/v1/session/challenge", "{}")
        val challenge = json.decodeFromString<ChallengeAnswer>(answer).challenge
        val body = SignInBody(paired.deviceId, challenge, key.sign("vmon-session-v1\n$challenge"))
        val session = post(paired.address, "/api/v1/session", json.encodeToString(body))
        json.decodeFromString<SessionAnswer>(session).token
    }

    override fun stream(paired: Paired, token: String): Flow<Received> = callbackFlow {
        val request = request(paired.address, "/api/v1/stream").header("Authorization", "Bearer $token").build()
        val socket = streamClient.newWebSocket(
            request,
            object : WebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) {
                    val state = try {
                        VmonState.parse(text)
                    } catch (error: IllegalArgumentException) {
                        close(error)
                        return
                    }
                    trySendBlocking(Received(state, text))
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(NORMAL, null)
                    close(if (code == DEVICE_REFUSED) GatewayError.DeviceRefused() else GatewayError.Unreachable())
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    close(
                        when (val code = response?.code) {
                            null -> GatewayError.Unreachable()
                            401 -> GatewayError.SessionEnded()
                            else -> GatewayError.Blocked(code)
                        },
                    )
                }
            },
        )
        awaitClose { socket.cancel() }
    }

    override suspend fun firebase(paired: Paired, token: String): FirebaseValues? = withContext(Dispatchers.IO) {
        val request = request(paired.address, "/api/v1/push").header("Authorization", "Bearer $token").build()
        json.decodeFromString<PushAnswer>(call(request)).firebase
    }

    override suspend fun registerPush(paired: Paired, token: String, fcmToken: String, key: String) {
        withContext(Dispatchers.IO) {
            post(paired.address, "/api/v1/push", json.encodeToString(PushBody(fcmToken, key)), token)
        }
    }

    override suspend fun testPush(paired: Paired, token: String) {
        withContext(Dispatchers.IO) { post(paired.address, "/api/v1/push/test", "{}", token) }
    }

    /** Any other question to the gateway. Without a [body] it only reads. */
    suspend fun ask(paired: Paired, token: String, path: String, body: String? = null): String =
        withContext(Dispatchers.IO) {
            if (body != null) {
                post(paired.address, path, body, token)
            } else {
                call(request(paired.address, path).header("Authorization", "Bearer $token").build())
            }
        }

    /** Every action is signed on its own, so a stolen session cannot do anything. */
    suspend fun act(paired: Paired, token: String, machineId: String, action: String) {
        withContext(Dispatchers.IO) {
            val answer = post(paired.address, "/api/v1/session/challenge", "{}")
            val challenge = json.decodeFromString<ChallengeAnswer>(answer).challenge
            val signature = key.sign("vmon-action-v1\n$challenge\n$action\n$machineId")
            val body = ActionBody(machineId, action, challenge, signature)
            post(paired.address, "/api/v1/actions", json.encodeToString(body), token)
        }
    }

    private fun request(address: Address, path: String): Request.Builder {
        val builder = Request.Builder().url(address.url + path)
        if (address.accessId != null && address.accessSecret != null) {
            builder.header("CF-Access-Client-Id", address.accessId)
            builder.header("CF-Access-Client-Secret", address.accessSecret)
        }
        return builder
    }

    private fun post(address: Address, path: String, body: String, token: String? = null): String {
        val builder = request(address, path).post(body.toRequestBody("application/json".toMediaType()))
        if (token != null) builder.header("Authorization", "Bearer $token")
        return call(builder.build())
    }

    private fun call(request: Request): String {
        val (code, text) = try {
            client.newCall(request).execute().use { it.code to it.body.string() }
        } catch (_: IOException) {
            throw GatewayError.Unreachable()
        }
        if (code == 200 && text.startsWith("{")) return text
        // Only the gateway itself can say that a phone or a code is refused.
        val answer = try {
            json.decodeFromString<ErrorAnswer>(text)
        } catch (_: IllegalArgumentException) {
            null
        }
        throw when (answer?.error) {
            "device_refused" -> GatewayError.DeviceRefused()
            "pairing_failed" -> GatewayError.CodeRefused()
            "sign_in_failed", "unauthorized" -> GatewayError.SessionEnded()
            null -> GatewayError.Blocked(code)
            else -> GatewayError.Refused(answer.message)
        }
    }

    @Serializable
    private data class PairBody(val code: String, val name: String, val publicKey: String, val signature: String)

    @Serializable
    private data class PairAnswer(val deviceId: String)

    @Serializable
    private data class ChallengeAnswer(val challenge: String)

    @Serializable
    private data class SignInBody(val deviceId: String, val challenge: String, val signature: String)

    @Serializable
    private data class SessionAnswer(val token: String)

    @Serializable
    private data class PushAnswer(val firebase: FirebaseValues?)

    @Serializable
    private data class PushBody(val token: String, val key: String)

    @Serializable
    private data class ActionBody(
        val machineId: String,
        val action: String,
        val challenge: String,
        val signature: String,
    )

    @Serializable
    private data class ErrorAnswer(val error: String, val message: String? = null)

    private companion object {
        const val NORMAL = 1000
        const val DEVICE_REFUSED = 4403
    }
}
