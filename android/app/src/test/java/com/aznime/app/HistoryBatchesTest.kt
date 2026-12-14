package com.aznime.app

import com.aznime.app.data.*
import com.google.gson.Gson
import org.junit.Assert.*
import org.junit.Test

class HistoryBatchesTest {
    @Test fun fullUnicodeHistoryPreservesEveryRecordWithinTheApiByteLimit() {
        val items = (1..100).map { History("anime-$it", "海".repeat(200), "https://example.test/" + "p".repeat(450), episodeTitle = "Episode $it", updatedAt = it.toLong()) }
        val batches = historyBatches(items)
        assertTrue(batches.size > 1)
        assertEquals(items, batches.flatten())
        batches.forEach { assertTrue(Gson().toJson(HistoryFeed(it)).toByteArray(Charsets.UTF_8).size <= 30000) }
        assertEquals(emptyList<List<History>>(), historyBatches(emptyList()))
    }
    @Test fun anOversizedRecordFailsBeforeSendingRatherThanSilentlyDroppingIt() {
        assertTrue(runCatching { historyBatches(listOf(History("one", "x".repeat(40000)))) }.isFailure)
    }
}
