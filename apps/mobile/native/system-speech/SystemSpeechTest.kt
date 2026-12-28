@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.systemspeech

import android.speech.tts.TextToSpeech
import com.bakenative.generated.SystemSpeechEvent
import com.bakenative.generated.SystemSpeechEventKind
import com.bakenative.generated.SystemSpeechSpeakOptions
import com.bakenative.generated.SystemSpeechVoice
import com.bakenative.modules.invoke
import com.bakenative.modules.invokeAsync
import com.bakenative.modules.subscribe
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * JVM unit tests for SystemSpeechModule: chunking & UTF-16 offset mapping, lazy async init,
 * voice/language/rate selection, cancellation & stale-callback guards, stop/resume flow, and
 * releaseResources lifecycle.
 */
class SystemSpeechTest {
    private data class EnqueuedChunk(
        val text: String,
        val queueMode: Int,
        val chunkId: String,
    )

    private class FakeTtsEngine(
        override val maxInputLength: Int = 4000,
    ) : SystemSpeechEngine {
        var callbacks: EngineCallbacks? = null
        var installedVoices: List<SystemSpeechVoice> = emptyList()
        var supportedLanguages: Set<String> = setOf("en-US", "fr", "ko-KR")
        var speakResult: Int = TextToSpeech.SUCCESS
        val selectedVoices = mutableListOf<String>()
        val selectedLanguages = mutableListOf<String>()
        val rates = mutableListOf<Float>()
        val enqueued = mutableListOf<EnqueuedChunk>()
        var stopCount = 0
        var shutdownCount = 0

        override fun setListener(listener: EngineCallbacks) {
            callbacks = listener
        }

        override fun getVoices(): List<SystemSpeechVoice> = installedVoices

        override fun selectVoice(identifier: String): Boolean {
            val found = installedVoices.any { it.identifier == identifier }
            if (found) selectedVoices.add(identifier)
            return found
        }

        override fun setLanguage(locale: Locale): Int {
            val tag = locale.toLanguageTag()
            selectedLanguages.add(tag)
            return if (tag in supportedLanguages) TextToSpeech.LANG_AVAILABLE else TextToSpeech.LANG_NOT_SUPPORTED
        }

        override fun setSpeechRate(rate: Float) {
            rates.add(rate)
        }

        override fun speak(text: String, queueMode: Int, utteranceId: String): Int {
            enqueued.add(EnqueuedChunk(text, queueMode, utteranceId))
            return speakResult
        }

        override fun stop() {
            stopCount++
        }

        override fun shutdown() {
            shutdownCount++
        }
    }

    private fun createModule(
        maxInputLength: Int = 4000,
        autoInitStatus: Int? = TextToSpeech.SUCCESS,
    ): Triple<SystemSpeechModule, MutableList<FakeTtsEngine>, MutableList<(Int) -> Unit>> {
        val engines = mutableListOf<FakeTtsEngine>()
        val initCallbacks = mutableListOf<(Int) -> Unit>()
        val module = SystemSpeechModule(
            context = null,
            createEngine = { onInit ->
                val fake = FakeTtsEngine(maxInputLength)
                engines.add(fake)
                initCallbacks.add(onInit)
                if (autoInitStatus != null) onInit(autoInitStatus)
                fake
            },
            defaultLocale = { Locale.US },
        )
        return Triple(module, engines, initCallbacks)
    }

    @Test fun chunkSpeechTextPreservesOffsetsSentenceBoundariesAndSurrogates() {
        val text = "Hello world. Second sentence! Third one."
        val chunks = chunkSpeechText(text, maxLength = 20)
        assertTrue(chunks.all { it.text.length <= 20 })
        assertEquals(text, chunks.joinToString("") { it.text })
        for (chunk in chunks) {
            assertEquals(chunk.text, text.substring(chunk.startOffset, chunk.startOffset + chunk.text.length))
        }
        assertEquals("Hello world.", chunks.first().text)

        // Never split in the middle of a UTF-16 surrogate pair (😀 is 2 UTF-16 code units).
        val emoji = "abc\uD83D\uDE00def"
        val emojiChunks = chunkSpeechText(emoji, maxLength = 4)
        assertEquals(emoji, emojiChunks.joinToString("") { it.text })
        assertFalse(Character.isHighSurrogate(emojiChunks.first().text.last()))
        assertFalse(Character.isLowSurrogate(emojiChunks[1].text.first()))
    }

    @Test fun idleStopPauseResumeDoNotInitializeOrTouchEngine() {
        val (module, engines, _) = createModule()
        module.stop()
        module.pause()
        module.resume()
        assertTrue(engines.isEmpty())
    }

    @Test fun queuesSpeakAndVoicesUntilAsyncInitAndCancelsSupersededPending() {
        val (module, engines, initCallbacks) = createModule(autoInitStatus = null)
        val events = mutableListOf<SystemSpeechEvent>()
        val sub = module.onEvent { events.add(it) }

        module.speak("First", SystemSpeechSpeakOptions(utteranceId = "u1"))
        module.speak("Second", SystemSpeechSpeakOptions(utteranceId = "u2", rate = 1.5))
        assertEquals(1, engines.size)
        assertTrue(engines[0].enqueued.isEmpty())
        assertEquals(
            listOf(SystemSpeechEvent(utteranceId = "u1", kind = SystemSpeechEventKind.STOPPED)),
            events,
        )

        engines[0].installedVoices = listOf(
            SystemSpeechVoice("en-us-x-sfg-local", "en-us-x-sfg-local", "en-US", "Enhanced"),
        )
        initCallbacks[0](TextToSpeech.SUCCESS)

        assertEquals(1, engines[0].enqueued.size)
        assertEquals("Second", engines[0].enqueued[0].text)
        assertEquals(listOf(1.5f), engines[0].rates)
        assertEquals(
            listOf(
                mapOf(
                    "identifier" to "en-us-x-sfg-local",
                    "name" to "en-us-x-sfg-local",
                    "language" to "en-US",
                    "quality" to "Enhanced",
                ),
            ),
            module.invokeAsync("getVoices"),
        )
        sub.cancel()
    }

    @Test fun chunksLongBodyPreservesOriginalOffsetsAndEmitsDoneOnlyAfterFinalChunk() {
        val (module, engines, _) = createModule(maxInputLength = 15)
        val events = mutableListOf<SystemSpeechEvent>()
        val sub = module.onEvent { events.add(it) }

        val text = "Hello world. Brave new world."
        module.speak(text, SystemSpeechSpeakOptions(utteranceId = "long-1"))
        val engine = engines.single()
        assertTrue(engine.enqueued.size >= 2)
        assertEquals(TextToSpeech.QUEUE_FLUSH, engine.enqueued[0].queueMode)
        assertTrue(engine.enqueued.drop(1).all { it.queueMode == TextToSpeech.QUEUE_ADD })

        val chunk0 = engine.enqueued[0]
        val chunk1 = engine.enqueued[1]
        val chunk1Start = text.indexOf(chunk1.text)
        engine.callbacks!!.onStart(chunk0.chunkId)
        engine.callbacks!!.onRangeStart(chunk0.chunkId, 6, 11)
        engine.callbacks!!.onDone(chunk0.chunkId)
        // Not done yet until final chunk finishes.
        assertFalse(events.any { it.kind == SystemSpeechEventKind.DONE })

        engine.callbacks!!.onStart(chunk1.chunkId)
        engine.callbacks!!.onRangeStart(chunk1.chunkId, 1, 6)
        val lastChunk = engine.enqueued.last()
        engine.callbacks!!.onDone(lastChunk.chunkId)

        assertEquals(
            listOf(
                SystemSpeechEvent("long-1", SystemSpeechEventKind.START),
                SystemSpeechEvent("long-1", SystemSpeechEventKind.BOUNDARY, charIndex = 6L),
                SystemSpeechEvent("long-1", SystemSpeechEventKind.BOUNDARY, charIndex = (chunk1Start + 1).toLong()),
                SystemSpeechEvent("long-1", SystemSpeechEventKind.DONE),
            ),
            events,
        )
        sub.cancel()
    }

    @Test fun voiceFallbackLanguageFallbackAndStickyResetBetweenUtterances() {
        val (module, engines, _) = createModule()
        val voice = SystemSpeechVoice("ko-kr-x-ism-local", "ko-kr-x-ism-local", "ko-KR", "Enhanced")

        module.speak("One", SystemSpeechSpeakOptions(utteranceId = "u1"))
        val engine = engines.single()
        engine.installedVoices = listOf(voice)

        // Matching voice applies directly; rate applies.
        module.speak("Two", SystemSpeechSpeakOptions(utteranceId = "u2", voice = voice.identifier, rate = 2.0))
        assertEquals(listOf(voice.identifier), engine.selectedVoices)
        assertEquals(2.0f, engine.rates.last())

        // Missing voice falls back to language ("fr-CA" -> "fr"), default rate resets to 1.0f.
        module.speak("Three", SystemSpeechSpeakOptions(utteranceId = "u3", voice = "removed", language = "fr-CA"))
        assertTrue(engine.selectedLanguages.contains("fr-CA"))
        assertTrue(engine.selectedLanguages.contains("fr"))
        assertEquals(1.0f, engine.rates.last())

        // Subsequent utterance with "auto" resets to default locale.
        module.speak("Four", SystemSpeechSpeakOptions(utteranceId = "u4", language = "auto"))
        assertEquals("en-US", engine.selectedLanguages.last())
    }

    @Test fun androidStopResumeGuardsStaleCallbacksAndResumesFromSlicedText() {
        val (module, engines, _) = createModule()
        val seen = mutableListOf<Any?>()
        val sub = module.subscribe("onEvent") { seen.add(it) }

        module.invoke("speak", "Hello brave world", mapOf("utteranceId" to "r1"))
        val engine = engines.single()
        val firstChunk = engine.enqueued[0]
        engine.callbacks!!.onRangeStart(firstChunk.chunkId, 6, 11)

        // Pause/stop cancels active speech; resume is a safe no-op on Android.
        module.invoke("stop")
        module.invoke("resume")
        assertEquals(1, engine.stopCount)

        // Late callbacks from canceled chunk must be ignored.
        engine.callbacks!!.onRangeStart(firstChunk.chunkId, 12, 17)
        engine.callbacks!!.onDone(firstChunk.chunkId)
        engine.callbacks!!.onError(firstChunk.chunkId, TextToSpeech.ERROR_SYNTHESIS)

        // JS resumes by speaking the remaining slice from offset 6.
        module.invoke("speak", "brave world", mapOf("utteranceId" to "r2"))
        val secondChunk = engine.enqueued[1]
        engine.callbacks!!.onRangeStart(secondChunk.chunkId, 6, 11)
        engine.callbacks!!.onDone(secondChunk.chunkId)

        assertEquals(
            listOf(
                mapOf("utteranceId" to "r1", "kind" to "boundary", "charIndex" to 6.0),
                mapOf("utteranceId" to "r1", "kind" to "stopped"),
                mapOf("utteranceId" to "r2", "kind" to "boundary", "charIndex" to 6.0),
                mapOf("utteranceId" to "r2", "kind" to "done"),
            ),
            seen,
        )
        sub.cancel()
    }

    @Test fun initFailureAndChunkErrorEmitErrorAndReleaseShutsDownEngine() {
        val (failingModule, failingEngines, _) = createModule(autoInitStatus = TextToSpeech.ERROR)
        val failEvents = mutableListOf<SystemSpeechEvent>()
        failingModule.onEvent { failEvents.add(it) }
        failingModule.speak("Hello", SystemSpeechSpeakOptions(utteranceId = "bad-init"))
        assertEquals(1, failEvents.size)
        assertEquals(SystemSpeechEventKind.ERROR, failEvents[0].kind)
        assertEquals(1, failingEngines.single().shutdownCount)

        val (module, engines, _) = createModule()
        val events = mutableListOf<SystemSpeechEvent>()
        module.onEvent { events.add(it) }
        module.speak("Fail mid-speech", SystemSpeechSpeakOptions(utteranceId = "err-1"))
        val engine = engines.single()
        engine.callbacks!!.onError(engine.enqueued[0].chunkId, TextToSpeech.ERROR_SYNTHESIS)
        engine.callbacks!!.onDone(engine.enqueued[0].chunkId)
        assertEquals(1, events.size)
        assertEquals(SystemSpeechEventKind.ERROR, events[0].kind)
        assertTrue(events[0].error!!.contains("synthesis"))

        module.releaseResources()
        assertEquals(1, engine.shutdownCount)
        assertTrue(engine.stopCount >= 1)
    }
}
