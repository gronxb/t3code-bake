@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.voicecapture

import android.Manifest
import android.content.pm.PackageManager
import com.bakenative.generated.VoiceFormat
import com.bakenative.generated.VoiceInputDevice
import com.bakenative.generated.VoicePermission
import com.bakenative.generated.VoiceProgress
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invoke
import com.bakenative.modules.invokeAsync
import com.bakenative.modules.subscribe
import java.io.File
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Pure JVM tests for VoiceCaptureModule using injected permissions, audio backend, ticker, and
 * monotonic clock — zero real microphone capture, audio hardware, or permission prompts.
 */
class VoiceCaptureTest {
    private lateinit var tempRoot: File
    private lateinit var cacheDir: File
    private lateinit var outsideDir: File

    @Before
    fun setUp() {
        tempRoot = Files.createTempDirectory("voice-capture-test-").toFile()
        cacheDir = File(tempRoot, "cache").apply { mkdirs() }
        outsideDir = File(tempRoot, "outside").apply { mkdirs() }
    }

    @After
    fun tearDown() {
        tempRoot.deleteRecursively()
    }

    private class FakePermissionBridge(
        var granted: Boolean = true,
        var rationale: Boolean = false,
        var activityAvailable: Boolean = true,
    ) : VoicePermissionBridge {
        var askedBefore = false
        val requestedCodes = mutableListOf<Int>()
        var onRequestHook: ((Int) -> Unit)? = null

        override fun isGranted(): Boolean = granted

        override fun canAskAgainWithoutPrompt(): Boolean =
            if (granted) true else if (!askedBefore) true else rationale

        override fun shouldShowRationale(): Boolean = rationale

        override fun hasActivity(): Boolean = activityAvailable

        override fun markRequested() {
            askedBefore = true
        }

        override fun requestPermission(requestCode: Int) {
            requestedCodes.add(requestCode)
            onRequestHook?.invoke(requestCode)
        }
    }

    private class FakeRecorder(
        val outputFile: File,
        val format: VoiceFormat,
        val preferredInputUid: String?,
        val onInterrupted: (String) -> Unit,
        private val payload: ByteArray,
    ) : VoiceRecorderHandle {
        var started = false
        var paused = false
        var stopped = false
        var released = false
        var nextAmplitude = 0
        val events = mutableListOf<String>()

        override fun start() {
            started = true
            events.add("start")
            outputFile.writeBytes(payload)
        }

        override fun pause() {
            paused = true
            events.add("pause")
        }

        override fun resume() {
            paused = false
            events.add("resume")
        }

        override fun stop() {
            stopped = true
            events.add("stop")
            release()
        }

        override fun release() {
            if (!released) {
                released = true
                events.add("release")
            }
        }

        override fun maxAmplitude(): Int = nextAmplitude
    }

    private class FakeAudioBackend : VoiceAudioBackend {
        var inputs: List<VoiceInputDevice> = listOf(
            VoiceInputDevice(uid = "1", name = "Built-in Mic", kind = "MicrophoneBuiltIn"),
            VoiceInputDevice(uid = "2", name = "USB Headset", kind = "USBAudio"),
            VoiceInputDevice(uid = "3", name = "Bluetooth Mic", kind = "BluetoothSCO"),
        )
        var payload: ByteArray = byteArrayOf(0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70)
        val created = mutableListOf<FakeRecorder>()

        override fun listInputDevices(): List<VoiceInputDevice> = inputs

        override fun createRecorder(
            outputFile: File,
            format: VoiceFormat,
            preferredInputUid: String?,
            onInterrupted: (String) -> Unit,
        ): VoiceRecorderHandle {
            val recorder = FakeRecorder(outputFile, format, preferredInputUid, onInterrupted, payload)
            created.add(recorder)
            return recorder
        }
    }

    private class ManualTicker : VoiceProgressTicker {
        var activeTick: (() -> Unit)? = null
        var cancelCount = 0

        override fun start(intervalMillis: Long, tick: () -> Unit): () -> Unit {
            activeTick = tick
            return {
                cancelCount++
                if (activeTick === tick) activeTick = null
            }
        }

        fun fire() {
            activeTick?.invoke()
        }
    }

    private val defaultFormat = VoiceFormat(sampleRate = 44_100L, channels = 1L, bitRate = 128_000L)

    private fun createModule(
        permissions: FakePermissionBridge = FakePermissionBridge(granted = true),
        audio: FakeAudioBackend = FakeAudioBackend(),
        ticker: ManualTicker = ManualTicker(),
        clock: () -> Long = { 1_000L },
    ): VoiceCaptureModule = VoiceCaptureModule(
        context = null,
        permissionBridge = permissions,
        audioBackend = audio,
        ticker = ticker,
        clockMillis = clock,
        cacheRoot = cacheDir,
    )

    private fun code(block: () -> Unit): String =
        assertThrows(BakeNativeModuleError::class.java, block).code

    @Test
    fun permissionChecksNeverPromptWhenRequestFalseAndForwardExplicitResult() = runBlocking {
        val perms = FakePermissionBridge(granted = false, rationale = false)
        val module = createModule(permissions = perms)

        // permission(false) never presents a prompt and reports canAskAgain=true before first request.
        assertEquals(VoicePermission(granted = false, canAskAgain = true), module.permission(false))
        assertTrue(perms.requestedCodes.isEmpty())

        // Explicit permission(true) forwards through VoiceCaptureModule.onRequestPermissionsResult.
        val promptPosted = CountDownLatch(1)
        var capturedCode = 0
        perms.onRequestHook = { reqCode ->
            capturedCode = reqCode
            promptPosted.countDown()
        }
        val deniedDeferred = async(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { module.permission(true) }
        assertTrue(promptPosted.await(2, TimeUnit.SECONDS))
        perms.rationale = true
        assertTrue(
            VoiceCaptureModule.onRequestPermissionsResult(
                capturedCode,
                arrayOf(Manifest.permission.RECORD_AUDIO),
                intArrayOf(PackageManager.PERMISSION_DENIED),
            ),
        )
        assertEquals(VoicePermission(granted = false, canAskAgain = true), deniedDeferred.await())
        // Unknown request codes return false so other Activity listeners can handle them.
        assertFalse(VoiceCaptureModule.onRequestPermissionsResult(99999, emptyArray(), intArrayOf()))

        // Second denial with rationale=false reports permanently denied (canAskAgain=false).
        val prompt2 = CountDownLatch(1)
        perms.onRequestHook = { reqCode ->
            capturedCode = reqCode
            prompt2.countDown()
        }
        val permanentDeferred = async(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { module.permission(true) }
        assertTrue(prompt2.await(2, TimeUnit.SECONDS))
        perms.rationale = false
        assertTrue(
            VoiceCaptureModule.onRequestPermissionsResult(
                capturedCode,
                arrayOf(Manifest.permission.RECORD_AUDIO),
                intArrayOf(PackageManager.PERMISSION_DENIED),
            ),
        )
        assertEquals(VoicePermission(granted = false, canAskAgain = false), permanentDeferred.await())
        assertEquals(VoicePermission(granted = false, canAskAgain = false), module.permission(false))

        // Granted flow settles immediately with granted=true.
        val prompt3 = CountDownLatch(1)
        perms.onRequestHook = { reqCode ->
            capturedCode = reqCode
            prompt3.countDown()
        }
        val grantDeferred = async(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { module.permission(true) }
        assertTrue(prompt3.await(2, TimeUnit.SECONDS))
        perms.granted = true
        assertTrue(
            VoiceCaptureModule.onRequestPermissionsResult(
                capturedCode,
                arrayOf(Manifest.permission.RECORD_AUDIO),
                intArrayOf(PackageManager.PERMISSION_GRANTED),
            ),
        )
        assertEquals(VoicePermission(granted = true, canAskAgain = true), grantDeferred.await())

        // Subsequent permission(true) returns granted without prompting again.
        val countBefore = perms.requestedCodes.size
        assertEquals(VoicePermission(granted = true, canAskAgain = true), module.permission(true))
        assertEquals(countBefore, perms.requestedCodes.size)
    }

    @Test
    fun prepareDoesNotStartRecordingAllowsChangingInputAndExportsToNewCacheFile() = runBlocking {
        var clock = 10_000L
        val audio = FakeAudioBackend()
        val ticker = ManualTicker()
        val module = createModule(audio = audio, ticker = ticker, clock = { clock })
        val progressEvents = mutableListOf<VoiceProgress>()
        val sub = module.onProgress { progressEvents.add(it) }

        val inputs = module.prepare("rec-1", defaultFormat)
        assertEquals(3, inputs.size)
        // Crucial invariant: prepare must NEVER create or start the recorder.
        assertTrue(audio.created.isEmpty())
        assertNull(ticker.activeTick)

        // Caller can change input multiple times before explicit start().
        module.selectInput("rec-1", "2")
        module.selectInput("rec-1", "3")
        assertTrue(audio.created.isEmpty())

        // Explicit start creates and starts the recorder with the latest selected input.
        module.start("rec-1")
        assertEquals(1, audio.created.size)
        val recorder = audio.created.single()
        assertTrue(recorder.started)
        assertEquals("3", recorder.preferredInputUid)
        assertEquals(defaultFormat, recorder.format)

        // Changing input after start is rejected.
        assertEquals("E_ARGUMENT", code { runBlocking { module.selectInput("rec-1", "1") } })

        // Metering dBFS and duration advance during recording, pause, and resume.
        clock = 10_250L
        recorder.nextAmplitude = 32767
        ticker.fire()
        assertEquals(1, progressEvents.size)
        assertEquals("rec-1", progressEvents[0].id)
        assertEquals(250L, progressEvents[0].durationMillis)
        assertEquals(0.0, progressEvents[0].metering!!, 0.001)
        assertNull(progressEvents[0].error)

        clock = 10_500L
        module.pause("rec-1")
        assertTrue(recorder.paused)
        assertNull(ticker.activeTick)
        assertEquals(500L, progressEvents.last().durationMillis)

        // Wall-clock time while paused does not accrue into duration.
        clock = 12_000L
        module.start("rec-1")
        assertFalse(recorder.paused)
        clock = 12_300L
        recorder.nextAmplitude = 0
        ticker.fire()
        assertEquals(800L, progressEvents.last().durationMillis)
        assertEquals(-160.0, progressEvents.last().metering!!, 0.001)

        // Finish exports a complete M4A to a new file strictly inside cacheDir and cleans temp file.
        val outFile = File(cacheDir, "voice/clip.m4a")
        module.finish("rec-1", outFile.toURI().toString())
        assertTrue(recorder.stopped)
        assertTrue(recorder.released)
        assertTrue(outFile.isFile)
        assertArrayEquals(audio.payload, outFile.readBytes())
        assertFalse(recorder.outputFile.exists())
        assertEquals(listOf("start", "pause", "resume", "stop", "release"), recorder.events)
        sub.cancel()
    }

    @Test
    fun interruptionDiscardsRecordingDeletesTempFileAndEmitsTerminalError() = runBlocking {
        var clock = 5_000L
        val audio = FakeAudioBackend()
        val ticker = ManualTicker()
        val module = createModule(audio = audio, ticker = ticker, clock = { clock })
        val events = mutableListOf<VoiceProgress>()
        val sub = module.onProgress { events.add(it) }

        module.prepare("rec-int", defaultFormat)
        module.start("rec-int")
        val recorder = audio.created.single()
        val tempFile = recorder.outputFile
        assertTrue(tempFile.exists())

        clock = 5_420L
        recorder.onInterrupted("Recording was interrupted by another audio session.")

        assertTrue(recorder.stopped)
        assertTrue(recorder.released)
        assertFalse(tempFile.exists())
        assertNull(ticker.activeTick)
        assertEquals(1, events.size)
        assertEquals("rec-int", events[0].id)
        assertEquals(420L, events[0].durationMillis)
        assertNull(events[0].metering)
        assertTrue(events[0].error!!.contains("interrupted"))

        // Subsequent finish on the interrupted session fails cleanly and creates no output.
        val out = File(cacheDir, "after-interrupt.m4a")
        assertEquals("E_NOT_FOUND", code { runBlocking { module.finish("rec-int", out.toURI().toString()) } })
        assertFalse(out.exists())
        sub.cancel()
    }

    @Test
    fun discardTargetsMatchingIdOnlyAndGuardsCacheOutputRules() = runBlocking {
        val audio = FakeAudioBackend()
        val ticker = ManualTicker()
        val module = createModule(audio = audio, ticker = ticker)

        module.prepare("rec-a", defaultFormat)
        module.start("rec-a")
        val recorderA = audio.created.single()

        // Discarding a different id must not affect rec-a.
        module.discard("other-id")
        assertFalse(recorderA.stopped)
        assertTrue(recorderA.outputFile.exists())

        // Existing destination and outside-cache destinations fail closed without overwriting or losing session.
        val existing = File(cacheDir, "existing.m4a").apply { writeText("keep-me") }
        assertEquals("E_FAILED", code { runBlocking { module.finish("rec-a", existing.toURI().toString()) } })
        assertEquals("keep-me", existing.readText())
        assertFalse(recorderA.stopped)

        assertEquals("E_ARGUMENT", code {
            runBlocking { module.finish("rec-a", File(outsideDir, "escape.m4a").toURI().toString()) }
        })
        assertEquals("E_ARGUMENT", code {
            runBlocking { module.finish("rec-a", "${cacheDir.toURI()}../outside/escape.m4a") }
        })
        assertEquals("E_ARGUMENT", code {
            runBlocking { module.finish("rec-a", "https://example.org/a.m4a") }
        })

        // Discarding rec-a cleans up its recorder and temp file; repeated discard is safe.
        module.discard("rec-a")
        module.discard("rec-a")
        assertTrue(recorderA.stopped)
        assertTrue(recorderA.released)
        assertFalse(recorderA.outputFile.exists())
    }

    @Test
    fun jsBridgeValidationPermissionGuardAndReleaseResources() {
        val perms = FakePermissionBridge(granted = false)
        val audio = FakeAudioBackend()
        val ticker = ManualTicker()
        val module = createModule(permissions = perms, audio = audio, ticker = ticker)

        // prepare fails closed with E_PERMISSION when permission was not granted (and never prompts).
        assertEquals("E_PERMISSION", code {
            module.invokeAsync(
                "prepare",
                "u1",
                mapOf("sampleRate" to 44100, "channels" to 1, "bitRate" to 128000),
            )
        })
        assertTrue(perms.requestedCodes.isEmpty())

        // Grant permission and exercise JS invokeAsync / invoke / subscribe contract.
        perms.granted = true
        val seen = mutableListOf<Any?>()
        val sub = module.subscribe("onProgress") { seen.add(it) }

        @Suppress("UNCHECKED_CAST")
        val devices = module.invokeAsync(
            "prepare",
            "u2",
            mapOf("sampleRate" to 44100, "channels" to 1, "bitRate" to 128000),
        ) as List<Map<String, Any?>>
        assertEquals("MicrophoneBuiltIn", devices[0]["kind"])

        module.invoke("start", "u2")
        val rec = audio.created.single()
        rec.nextAmplitude = 3277
        ticker.fire()
        assertEquals(1, seen.size)
        @Suppress("UNCHECKED_CAST")
        val firstEvent = seen[0] as Map<String, Any?>
        assertEquals("u2", firstEvent["id"])
        assertTrue((firstEvent["metering"] as Double) in -21.0..-19.0)

        // releaseResources tears down active capture and suppresses further progress events.
        module.releaseResources()
        assertTrue(rec.stopped)
        assertTrue(rec.released)
        assertFalse(rec.outputFile.exists())
        rec.onInterrupted("late interruption after release")
        assertEquals(1, seen.size)
        sub.cancel()
    }
}
