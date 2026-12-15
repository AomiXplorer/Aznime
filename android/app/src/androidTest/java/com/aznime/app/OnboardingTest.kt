package com.aznime.app

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import org.junit.Rule
import org.junit.Test
import android.graphics.Bitmap
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.io.FileOutputStream

/** Run on a fresh installation; this test makes no fake API responses. */
class OnboardingTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun waitText(text: String) {
        compose.waitUntil(30_000) {
            compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
        }
    }

    private fun capture(name: String) {
        val i = InstrumentationRegistry.getInstrumentation()
        FileOutputStream(File(i.targetContext.getExternalFilesDir(null), name)).use {
            i.uiAutomation.takeScreenshot().compress(Bitmap.CompressFormat.PNG, 100, it)
        }
    }
    @Test
    fun acceptOnboardingAndRequireGoogleLogin() {
        waitText("OK, saya mengerti")
        capture("qa-disclaimer.png")
        compose.onNodeWithText("OK, saya mengerti").performClick()
        waitText("Lewati")
        compose.onNodeWithContentDescription("Maskot Aomi").assertExists()
        capture("qa-welcome.png")
        compose.onNodeWithText("Lanjut").performClick()
        waitText("Tonton dengan\ncaramu.")
        compose.waitForIdle()
        capture("qa-onboarding-scene.png")
        compose.onNodeWithContentDescription("Maskot Aomi").assertDoesNotExist()
        compose.onNodeWithText("Lewati").performClick()
        waitText("Lanjutkan dengan Google")
        compose.onNodeWithText("Jelajahi sebagai tamu").assertDoesNotExist()
        compose.onNodeWithText("Beranda").assertDoesNotExist()
        capture("qa-google-login.png")
    }
}
