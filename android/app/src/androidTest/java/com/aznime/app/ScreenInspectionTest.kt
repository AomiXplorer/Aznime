package com.aznime.app

import android.graphics.Bitmap
import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.platform.app.InstrumentationRegistry
import com.aznime.app.ui.*
import java.io.File
import java.io.FileOutputStream
import org.junit.Rule
import org.junit.Test
import coil.imageLoader
import coil.request.ImageRequest
import coil.request.SuccessResult
import kotlinx.coroutines.runBlocking

/** Component QA only: real provider responses, no fake user/token and no auth bypass in the APK. */
class ScreenInspectionTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private fun capture(name: String) {
        val i = InstrumentationRegistry.getInstrumentation()
        val file = File(i.targetContext.getExternalFilesDir(null), name)
        FileOutputStream(file).use { i.uiAutomation.takeScreenshot().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
    @Test fun homeBannerAndDeviceSettingsRenderInIsolatedComponentHarness() {
        require(compose.activity.packageName.endsWith(".qa"))
        lateinit var vm: MainViewModel
        compose.activityRule.scenario.onActivity { activity ->
            vm = ViewModelProvider(activity)[MainViewModel::class.java]
            activity.setContent { AzNimeTheme { HomeScreen(vm, {}, {}) } }
        }
        compose.waitUntil(120_000) { vm.home.value.data != null || vm.home.value.error != null }
        check(vm.home.value.data != null) { vm.home.value.error.orEmpty() }
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val feed = vm.home.value.data!!
        val hero = feed.featured.ifEmpty { feed.latest }.first()
        val image = runBlocking { context.imageLoader.execute(ImageRequest.Builder(context)
            .data(hero.poster).size(960, 640).crossfade(false).build()) }
        check(image is SuccessResult) { "Real provider banner image did not load" }
        compose.waitForIdle()
        compose.onAllNodes(hasText("Lihat anime") or hasText("Tonton sekarang")).onFirst().assertExists()
        capture("qa-home-banner.png")
        compose.onRoot().performTouchInput { swipeUp() }
        compose.waitForIdle()
        capture("qa-home-scroll.png")
        compose.activityRule.scenario.onActivity { activity ->
            activity.setContent { AzNimeTheme { SettingsScreen(vm) } }
        }
        compose.waitForIdle()
        compose.onNodeWithText("Sembunyikan NSFW").assertExists()
        compose.onNodeWithText("Simpan riwayat otomatis").assertExists()
        capture("qa-device-settings.png")
    }
}
