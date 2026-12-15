package com.aznime.app.data

import com.google.gson.Gson

/** The account API accepts 32 KiB JSON bodies. Count UTF-8 bytes, not characters. */
fun historyBatches(items: List<History>): List<List<History>> {
    val gson = Gson()
    val batches = mutableListOf<List<History>>()
    var batch = mutableListOf<History>()
    for (item in items) {
        require(gson.toJson(HistoryFeed(listOf(item))).toByteArray(Charsets.UTF_8).size <= 30000) {
            "Catatan riwayat terlalu besar untuk disinkronkan."
        }
        val candidate = batch + item
        if (gson.toJson(HistoryFeed(candidate)).toByteArray(Charsets.UTF_8).size > 30000) {
            batches.add(batch.toList()); batch = mutableListOf()
        }
        batch.add(item)
    }
    if (batch.isNotEmpty()) batches.add(batch.toList())
    return batches
}
