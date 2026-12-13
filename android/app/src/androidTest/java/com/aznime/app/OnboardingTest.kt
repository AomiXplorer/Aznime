package com.aznime.app

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import org.junit.Rule
import org.junit.Test

/** Run on a fresh installation; this test makes no fake API responses. */
class OnboardingTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun waitText(text: String) {
        compose.waitUntil(30_000) {
            compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
        }
    }

    @Test
    fun acceptOnboardingAndGuestNavigation() {
        waitText("Accept · Saya mengerti")
        compose.onNodeWithText("Accept · Saya mengerti").performScrollTo().performClick()
        waitText("Lewati")
        compose.onNodeWithContentDescription("Maskot Aomi").assertExists()
        compose.onNodeWithText("Lewati").performClick()
        waitText("Jelajahi sebagai tamu")
        compose.onNodeWithText("Jelajahi sebagai tamu").performScrollTo().performClick()
        waitText("Beranda")
        compose.onNodeWithText("Akun").performClick()
        waitText("Ruangmu")
        compose.onNodeWithText("Riwayat").performClick()
        waitText("Lanjut menonton")
    }
}
