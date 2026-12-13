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
    fun acceptOnboardingAndRequireGoogleLogin() {
        waitText("OK, saya mengerti")
        compose.onNodeWithText("OK, saya mengerti").performScrollTo().performClick()
        waitText("Lewati")
        compose.onNodeWithContentDescription("Maskot Aomi").assertExists()
        compose.onNodeWithText("Lewati").performClick()
        waitText("Lanjutkan dengan Google")
        compose.onNodeWithText("Jelajahi sebagai tamu").assertDoesNotExist()
        compose.onNodeWithText("Beranda").assertDoesNotExist()
    }
}
