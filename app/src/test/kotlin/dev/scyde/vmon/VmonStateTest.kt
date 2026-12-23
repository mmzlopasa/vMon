package dev.scyde.vmon

import dev.scyde.vmon.model.Status
import dev.scyde.vmon.model.VmonState
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class VmonStateTest {
    private val example = File(System.getProperty("vmon.contract")!!).readText()

    @Test
    fun readsTheGatewayExample() {
        val state = VmonState.parse(example)
        assertTrue(state.demo)
        assertEquals(Status.WARNING, state.overall)
        assertEquals(5, state.machines.size)
        assertEquals(0L, state.measuredAgeMillis())
        assertEquals("demo-pool", state.storages.single().name)
    }

    @Test
    fun unrecognisedStatusBecomesUnknownInsteadOfOk() {
        val state = VmonState.parse(example.replace("\"overall\": \"warning\"", "\"overall\": \"melting\""))
        assertEquals(Status.UNKNOWN, state.overall)
    }

    @Test
    fun rejectsAnotherSchemaVersion() {
        assertThrows(IllegalArgumentException::class.java) {
            VmonState.parse(example.replace("\"schemaVersion\": 1", "\"schemaVersion\": 2"))
        }
    }
}
