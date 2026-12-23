package dev.scyde.vmon.data

import kotlinx.serialization.Serializable
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** How to reach the gateway. The access token only opens Cloudflare, not the gateway. */
@Serializable
data class Address(val url: String, val accessId: String? = null, val accessSecret: String? = null)

/** What the QR code from `pair.js` holds. */
data class Pairing(val address: Address, val code: String) {
    companion object {
        private const val PREFIX = "vmon://pair?"

        /** Returns null for any other QR code, and for an address that is not https. */
        fun parse(text: String): Pairing? {
            if (!text.trim().startsWith(PREFIX)) return null
            // A stand-in host lets the URL parser decode the query.
            val query = ("https://pair.invalid/?" + text.trim().removePrefix(PREFIX)).toHttpUrlOrNull() ?: return null
            val url = query.queryParameter("url")?.toHttpUrlOrNull()?.takeIf { it.isHttps } ?: return null
            val code = query.queryParameter("code")?.takeIf { it.isNotBlank() } ?: return null
            return Pairing(
                Address(
                    url = url.toString().trimEnd('/'),
                    accessId = query.queryParameter("id"),
                    accessSecret = query.queryParameter("secret"),
                ),
                code,
            )
        }
    }
}
