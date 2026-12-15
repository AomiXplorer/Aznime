package com.aznime.app

import androidx.datastore.preferences.core.*
import com.aznime.app.data.clearLoginFlow
import org.junit.Assert.*
import org.junit.Test

class LogoutTest {
    @Test fun clearsSessionAndOnboardingButPreservesOwnerHistory() {
        val prefs = mutablePreferencesOf()
        for (key in listOf("accepted","onboarded","adult")) prefs[booleanPreferencesKey(key)] = true
        prefs[stringPreferencesKey("session")] = "old"
        prefs[stringPreferencesKey("history:owner")] = "pending"
        prefs.clearLoginFlow()
        for (key in listOf("accepted","onboarded","adult","guest")) assertFalse(prefs[booleanPreferencesKey(key)] == true)
        assertNull(prefs[stringPreferencesKey("session")])
        assertEquals("pending", prefs[stringPreferencesKey("history:owner")])
    }
}
