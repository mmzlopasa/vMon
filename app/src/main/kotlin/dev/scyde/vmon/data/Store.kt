package dev.scyde.vmon.data

import android.content.Context
import dev.scyde.vmon.model.VmonState
import java.io.File
import java.io.IOException
import kotlinx.serialization.json.Json

data class Saved(val state: VmonState, val receivedAt: Long)

interface Store {
    var paired: Paired?

    var pushSetup: PushSetup?

    fun loadState(): Saved?

    fun saveState(text: String, receivedAt: Long)

    /** Removes everything that came from the gateway. */
    fun clear()
}

/** Private app storage. Backups are off, so this never leaves the phone. */
class FileStore(context: Context) : Store {
    private val pairedFile = File(context.noBackupFilesDir, "paired.json")
    private val stateFile = File(context.noBackupFilesDir, "state.json")
    private val pushFile = File(context.noBackupFilesDir, "push.json")

    override var paired: Paired?
        get() = read(pairedFile)?.let { text -> decode { Json.decodeFromString<Paired>(text) } }
        set(value) {
            if (value == null) pairedFile.delete() else write(pairedFile, Json.encodeToString(value))
        }

    override var pushSetup: PushSetup?
        get() = read(pushFile)?.let { text -> decode { Json.decodeFromString<PushSetup>(text) } }
        set(value) {
            if (value == null) pushFile.delete() else write(pushFile, Json.encodeToString(value))
        }

    override fun loadState(): Saved? =
        read(stateFile)?.let { text -> decode { Saved(VmonState.parse(text), stateFile.lastModified()) } }

    override fun saveState(text: String, receivedAt: Long) {
        write(stateFile, text)
        stateFile.setLastModified(receivedAt)
    }

    override fun clear() {
        pairedFile.delete()
        stateFile.delete()
        pushFile.delete()
    }

    private fun read(file: File): String? = try {
        file.readText()
    } catch (_: IOException) {
        null
    }

    /** Written beside the old file first, so a crash cannot leave half a file. */
    private fun write(file: File, text: String) {
        val next = File(file.path + ".new")
        next.writeText(text)
        next.renameTo(file)
    }

    private fun <T> decode(block: () -> T): T? = try {
        block()
    } catch (_: IllegalArgumentException) {
        null
    }
}
