package com.aznime.app

import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.view.View
import android.view.ViewGroup
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import androidx.test.platform.app.InstrumentationRegistry
import com.aznime.app.ui.MainViewModel
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** Real app + real upstream video. Supply a current public episode 1–3 via instrumentation. */
@androidx.annotation.OptIn(UnstableApi::class)
class NativePlaybackTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun playerView(v: View): PlayerView? {
        if (v is PlayerView) return v
        if (v is ViewGroup)
            for (i in 0 until v.childCount) playerView(v.getChildAt(i))?.let {
                return it
            }
        return null
    }

    @Test
    fun directProviderVideoRendersSeeksChangesSpeedAndPausesInBackground() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        require(context.packageName.endsWith(".qa")) { "Use only a disposable QA installation" }
        fun capture(name: String) {
            val bitmap = checkNotNull(instrumentation.uiAutomation.takeScreenshot())
            val output = File(context.getExternalFilesDir(null), name)
            FileOutputStream(output).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
            println("Native playback screenshot=${output.absolutePath}")
        }
        val episode =
            InstrumentationRegistry.getArguments().getString("episodeId")
                ?: error("Pass a real public episodeId")
        require(Regex("[a-zA-Z0-9._-]{1,300}").matches(episode))
        val app = context.applicationContext as AzNimeApplication
        runBlocking {
            app.store.settings.first { it.ready }
            org.junit.Assume.assumeTrue("Requires a real signed-in Google test account", app.store.token != null)
            app.store.accept()
            app.store.onboardingDone()
        }
        compose.activityRule.scenario.onActivity { activity ->
            activity.startActivity(
                // Preserve the launch action/categories used by ActivityScenario's monitor.
                Intent(activity.intent).setClass(activity, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                    .putExtra("path", "/watch/$episode")
            )
        }
        var view: PlayerView? = null
        compose.waitUntil(120_000) {
            compose.activityRule.scenario.onActivity { activity ->
                val state = ViewModelProvider(activity)[MainViewModel::class.java].watch.value
                state.error?.let { error("Episode loading failed: $it") }
                view = playerView(activity.window.decorView)
            }
            view?.player != null
        }
        val frame = CountDownLatch(1)
        val failure = AtomicReference<String?>(null)
        lateinit var player: Player
        instrumentation.runOnMainSync {
            player = view!!.player!!
            player.addListener(
                object : Player.Listener {
                    override fun onRenderedFirstFrame() {
                        frame.countDown()
                    }

                    override fun onPlayerError(error: PlaybackException) {
                        failure.set(error.errorCodeName)
                        frame.countDown()
                    }
                }
            )
            if (((player as? ExoPlayer)?.videoDecoderCounters?.renderedOutputBufferCount ?: 0) > 0)
                frame.countDown()
        }
        assertTrue("Native video did not render a frame", frame.await(90, TimeUnit.SECONDS))
        assertNull("Media3 failure", failure.get())
        instrumentation.runOnMainSync {
            val uri = player.currentMediaItem?.localConfiguration?.uri
            assertNotNull(uri)
            assertNotEquals("aznime.com", uri!!.host)
            println("Native player provider host=${uri.host}")
            assertTrue(player.videoSize.width > 0)
            player.seekTo(5000)
        }
        compose.waitUntil(30_000) {
            var ready = false
            instrumentation.runOnMainSync {
                ready = player.playbackState == Player.STATE_READY && player.currentPosition >= 4500
            }
            ready
        }
        capture("qa-native-frame.png")
        compose.onNodeWithText("Kualitas & server").performScrollTo().performClick()
        var nativeOptions = emptyList<com.aznime.app.data.VideoServer>()
        compose.activityRule.scenario.onActivity { activity ->
            nativeOptions = ViewModelProvider(activity)[MainViewModel::class.java]
                .watch.value.data!!.servers.filter { it.native }.distinctBy { it.name }
        }
        if (nativeOptions.size > 1) {
            var position = 0L
            var oldUri: android.net.Uri? = null
            val qualityUri = android.net.Uri.parse(nativeOptions[1].url!!)
            val qualityFrame = CountDownLatch(1)
            val listener = object : Player.Listener {
                override fun onRenderedFirstFrame() {
                    if (player.currentMediaItem?.localConfiguration?.uri == qualityUri)
                        qualityFrame.countDown()
                }
            }
            instrumentation.runOnMainSync {
                position = player.currentPosition
                oldUri = player.currentMediaItem?.localConfiguration?.uri
                player.addListener(listener)
            }
            try {
                compose.onAllNodesWithText(nativeOptions[1].name).onFirst()
                    .performScrollTo().performClick()
                compose.waitUntil(90_000) {
                    failure.get()?.let { error("Quality switch failed: $it") }
                    var changed = false
                    instrumentation.runOnMainSync {
                        changed = player.playbackState == Player.STATE_READY &&
                            player.currentMediaItem?.localConfiguration?.uri != oldUri &&
                            player.currentPosition >= position - 1000 && qualityFrame.count == 0L
                    }
                    changed
                }
            } catch (error: Throwable) {
                instrumentation.runOnMainSync {
                    println("Quality diagnostics: state=${player.playbackState}, " +
                        "position=${player.currentPosition}, expected=$position, " +
                        "uriChanged=${player.currentMediaItem?.localConfiguration?.uri != oldUri}, " +
                        "rendered=${qualityFrame.count == 0L}, error=${failure.get()}")
                }
                throw error
            } finally {
                instrumentation.runOnMainSync { player.removeListener(listener) }
            }
            println("Native quality switch preserved playback position")
        } else println("Only one native quality exists for this provider sample; quality-switch validation unavailable")
        compose.onNodeWithText("1.5×").performScrollTo().performClick()
        instrumentation.runOnMainSync { assertEquals(1.5f, player.playbackParameters.speed) }
        compose.onNodeWithContentDescription("Layar penuh").performScrollTo().performClick()
        compose.waitUntil(20_000) {
            compose.activity.requestedOrientation ==
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
        capture("qa-native-playback.png")
        compose.onNodeWithContentDescription("Keluar layar penuh").performClick()
        compose.waitUntil(30_000) {
            var foreground = false
            compose.activityRule.scenario.onActivity { activity ->
                foreground = activity.lifecycle.currentState == Lifecycle.State.RESUMED &&
                    activity.requestedOrientation == ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED &&
                    player.isPlaying
            }
            foreground
        }
        // Exercise actual Home navigation. ActivityScenario's synthetic stop activity
        // can remain translucent/PAUSED during the emulator's orientation transition.
        compose.activityRule.scenario.onActivity { activity ->
            activity.startActivity(
                Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        }
        compose.waitUntil(30_000) {
            var paused = false
            compose.activityRule.scenario.onActivity { activity ->
                paused = activity.lifecycle.currentState == Lifecycle.State.CREATED &&
                    !player.isPlaying
            }
            paused
        }
        instrumentation.runOnMainSync { assertFalse(player.isPlaying) }
        println("Native playback paused after Home navigation")
        compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        assertNull(failure.get())
    }
}
