// SystemSpeech on Android: backed by android.speech.tts.TextToSpeech. Spec: SystemSpeech.native.ts.
package bakenative.app.systemspeech

import android.content.Context
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice as AndroidVoice
import com.bakenative.generated.SystemSpeechEvent
import com.bakenative.generated.SystemSpeechEventKind
import com.bakenative.generated.SystemSpeechSpeakOptions
import com.bakenative.generated.SystemSpeechSpec
import com.bakenative.generated.SystemSpeechVoice
import com.bakenative.modules.BakeNativeSubscription
import java.util.Locale
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CompletableDeferred

internal interface SystemSpeechEngine {
    val maxInputLength: Int
    fun setListener(listener: EngineCallbacks)
    fun getVoices(): List<SystemSpeechVoice>
    fun selectVoice(identifier: String): Boolean
    fun setLanguage(locale: Locale): Int
    fun setSpeechRate(rate: Float)
    fun speak(text: String, queueMode: Int, utteranceId: String): Int
    fun stop()
    fun shutdown()
}

internal interface EngineCallbacks {
    fun onStart(chunkUtteranceId: String)
    fun onRangeStart(chunkUtteranceId: String, start: Int, end: Int)
    fun onDone(chunkUtteranceId: String)
    fun onStop(chunkUtteranceId: String, interrupted: Boolean)
    fun onError(chunkUtteranceId: String, errorCode: Int?)
}

internal typealias SystemSpeechEngineFactory = (onInit: (Int) -> Unit) -> SystemSpeechEngine

private class AndroidTtsEngine(
    context: Context,
    onInit: (Int) -> Unit,
) : SystemSpeechEngine {
    private val tts = TextToSpeech(context.applicationContext) { status -> onInit(status) }

    override val maxInputLength: Int
        get() = TextToSpeech.getMaxSpeechInputLength().coerceAtLeast(1)

    override fun setListener(listener: EngineCallbacks) {
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {
                if (utteranceId != null) listener.onStart(utteranceId)
            }

            override fun onRangeStart(utteranceId: String?, start: Int, end: Int, frame: Int) {
                if (utteranceId != null) listener.onRangeStart(utteranceId, start, end)
            }

            override fun onDone(utteranceId: String?) {
                if (utteranceId != null) listener.onDone(utteranceId)
            }

            override fun onStop(utteranceId: String?, interrupted: Boolean) {
                if (utteranceId != null) listener.onStop(utteranceId, interrupted)
            }

            @Deprecated("Deprecated in Android API 21")
            override fun onError(utteranceId: String?) {
                if (utteranceId != null) listener.onError(utteranceId, null)
            }

            override fun onError(utteranceId: String?, errorCode: Int) {
                if (utteranceId != null) listener.onError(utteranceId, errorCode)
            }
        })
    }

    override fun getVoices(): List<SystemSpeechVoice> {
        val raw = runCatching { tts.voices }.getOrNull() ?: return emptyList()
        val seen = HashSet<String>(raw.size)
        val result = ArrayList<SystemSpeechVoice>(raw.size)
        for (voice in raw) {
            val id = voice.name ?: continue
            if (id.isEmpty() || !seen.add(id)) continue
            result.add(
                SystemSpeechVoice(
                    identifier = id,
                    name = id,
                    language = voice.locale?.toLanguageTag().orEmpty(),
                    quality = if (voice.quality >= AndroidVoice.QUALITY_HIGH) "Enhanced" else "Default",
                ),
            )
        }
        return result
    }

    override fun selectVoice(identifier: String): Boolean {
        val raw = runCatching { tts.voices }.getOrNull() ?: return false
        val match = raw.firstOrNull { it.name == identifier } ?: return false
        return runCatching { tts.setVoice(match) == TextToSpeech.SUCCESS }.getOrDefault(false)
    }

    override fun setLanguage(locale: Locale): Int =
        runCatching { tts.setLanguage(locale) }.getOrDefault(TextToSpeech.LANG_NOT_SUPPORTED)

    override fun setSpeechRate(rate: Float) {
        runCatching { tts.setSpeechRate(rate) }
    }

    override fun speak(text: String, queueMode: Int, utteranceId: String): Int =
        runCatching { tts.speak(text, queueMode, null, utteranceId) }.getOrDefault(TextToSpeech.ERROR)

    override fun stop() {
        runCatching { tts.stop() }
    }

    override fun shutdown() {
        runCatching { tts.shutdown() }
    }
}

class SystemSpeechModule internal constructor(
    context: Context?,
    createEngine: SystemSpeechEngineFactory? = null,
    private val defaultLocale: () -> Locale = { Locale.getDefault() },
) : SystemSpeechSpec() {
    constructor(context: Context) : this(context.applicationContext, null)

    private val createEngine: SystemSpeechEngineFactory =
        createEngine ?: run {
            val appContext = requireNotNull(context?.applicationContext) {
                "SystemSpeechModule needs a context or an engine factory"
            }
            return@run { onInit -> AndroidTtsEngine(appContext, onInit) }
        }

    private companion object {
        const val MIN_RATE = 0.1f
        const val MAX_RATE = 10.0f
        const val DEFAULT_RATE = 1.0f
        val chunkSessions = AtomicLong()

        fun isLanguageAvailable(code: Int): Boolean =
            code != TextToSpeech.LANG_MISSING_DATA && code != TextToSpeech.LANG_NOT_SUPPORTED

        fun formatErrorCode(errorCode: Int?): String = when (errorCode) {
            null -> "Text-to-speech playback failed."
            TextToSpeech.ERROR_NETWORK -> "Text-to-speech failed (network)."
            TextToSpeech.ERROR_NETWORK_TIMEOUT -> "Text-to-speech failed (network-timeout)."
            TextToSpeech.ERROR_NOT_INSTALLED_YET -> "Text-to-speech voice data is not installed."
            TextToSpeech.ERROR_OUTPUT -> "Text-to-speech audio output failed."
            TextToSpeech.ERROR_SERVICE -> "Text-to-speech service failed."
            TextToSpeech.ERROR_SYNTHESIS -> "Text-to-speech synthesis failed."
            else -> "Text-to-speech failed ($errorCode)."
        }
    }

    private enum class InitState { IDLE, INITIALIZING, READY, FAILED }

    private data class PendingSpeak(
        val text: String,
        val options: SystemSpeechSpeakOptions,
    )

    private data class ActiveSpeak(
        val utteranceId: String,
        val totalLength: Int,
        val chunkStarts: Map<String, Int>,
        val lastChunkId: String,
        var started: Boolean = false,
    )

    private class EventListener(val emit: (SystemSpeechEvent) -> Unit)

    private val lock = Any()
    private var initState = InitState.IDLE
    private var engine: SystemSpeechEngine? = null
    private var engineToken = 0L
    private var pendingSpeak: PendingSpeak? = null
    private var activeSpeak: ActiveSpeak? = null
    private val voiceWaiters = mutableListOf<CompletableDeferred<List<SystemSpeechVoice>>>()
    private var eventListener: EventListener? = null

    private fun dispatch(event: SystemSpeechEvent) {
        val listener = synchronized(lock) { eventListener }
        listener?.emit?.invoke(event)
    }

    private fun ensureEngineLocked(): SystemSpeechEngine? {
        engine?.let { return it }
        val token = ++engineToken
        initState = InitState.INITIALIZING
        val created = try {
            createEngine { status -> handleInit(token, status) }
        } catch (_: Throwable) {
            initState = InitState.IDLE
            return null
        }
        // onInit may already have fired synchronously inside createEngine (e.g. failure or tests).
        if (token != engineToken || initState == InitState.FAILED) {
            if (initState == InitState.FAILED) initState = InitState.IDLE
            created.shutdown()
            return null
        }
        created.setListener(object : EngineCallbacks {
            override fun onStart(chunkUtteranceId: String) = handleChunkStart(token, chunkUtteranceId)
            override fun onRangeStart(chunkUtteranceId: String, start: Int, end: Int) =
                handleChunkRange(token, chunkUtteranceId, start)
            override fun onDone(chunkUtteranceId: String) = handleChunkDone(token, chunkUtteranceId)
            override fun onStop(chunkUtteranceId: String, interrupted: Boolean) =
                handleChunkStop(token, chunkUtteranceId)
            override fun onError(chunkUtteranceId: String, errorCode: Int?) =
                handleChunkError(token, chunkUtteranceId, errorCode)
        })
        engine = created
        return created
    }

    private fun handleInit(token: Long, status: Int) {
        var waitersToResolve: List<CompletableDeferred<List<SystemSpeechVoice>>> = emptyList()
        var voicesResult: List<SystemSpeechVoice> = emptyList()
        var eventToEmit: SystemSpeechEvent? = null
        var failedEngine: SystemSpeechEngine? = null

        synchronized(lock) {
            if (token != engineToken) return
            if (status == TextToSpeech.SUCCESS) {
                initState = InitState.READY
                val currentEngine = engine
                if (voiceWaiters.isNotEmpty()) {
                    voicesResult = currentEngine?.getVoices().orEmpty()
                    waitersToResolve = voiceWaiters.toList()
                    voiceWaiters.clear()
                }
                val queued = pendingSpeak
                pendingSpeak = null
                if (queued != null && currentEngine != null) {
                    eventToEmit = startSpeakingLocked(currentEngine, queued.text, queued.options)
                }
            } else {
                engineToken++
                initState = InitState.FAILED
                failedEngine = engine
                engine = null
                if (failedEngine != null) initState = InitState.IDLE
                waitersToResolve = voiceWaiters.toList()
                voiceWaiters.clear()
                val queued = pendingSpeak
                pendingSpeak = null
                if (queued != null) {
                    eventToEmit = SystemSpeechEvent(
                        utteranceId = queued.options.utteranceId,
                        kind = SystemSpeechEventKind.ERROR,
                        error = "Text-to-speech engine failed to initialize.",
                    )
                }
            }
        }

        failedEngine?.shutdown()
        for (waiter in waitersToResolve) waiter.complete(voicesResult)
        eventToEmit?.let(::dispatch)
    }

    private fun cancelCurrentLocked(): SystemSpeechEvent? {
        val pending = pendingSpeak
        if (pending != null) {
            pendingSpeak = null
            return SystemSpeechEvent(
                utteranceId = pending.options.utteranceId,
                kind = SystemSpeechEventKind.STOPPED,
            )
        }
        val active = activeSpeak ?: return null
        activeSpeak = null
        engine?.stop()
        return SystemSpeechEvent(
            utteranceId = active.utteranceId,
            kind = SystemSpeechEventKind.STOPPED,
        )
    }

    private fun applyVoiceAndLanguage(
        tts: SystemSpeechEngine,
        voiceId: String?,
        language: String?,
    ) {
        val voiceApplied = !voiceId.isNullOrBlank() && tts.selectVoice(voiceId)
        if (voiceApplied) return
        if (!language.isNullOrBlank() && language != "auto") {
            val requested = Locale.forLanguageTag(language)
            if (isLanguageAvailable(tts.setLanguage(requested))) return
            if (requested.language.isNotEmpty() && requested.country.isNotEmpty()) {
                if (isLanguageAvailable(tts.setLanguage(Locale.forLanguageTag(requested.language)))) return
            }
        }
        tts.setLanguage(defaultLocale())
    }

    private fun startSpeakingLocked(
        tts: SystemSpeechEngine,
        text: String,
        options: SystemSpeechSpeakOptions,
    ): SystemSpeechEvent? {
        val chunks = chunkSpeechText(text, tts.maxInputLength)
        if (chunks.isEmpty()) {
            return SystemSpeechEvent(
                utteranceId = options.utteranceId,
                kind = SystemSpeechEventKind.DONE,
            )
        }

        applyVoiceAndLanguage(tts, options.voice, options.language)
        val rate = options.rate?.let {
            if (it.isFinite() && it > 0.0) it.toFloat().coerceIn(MIN_RATE, MAX_RATE) else DEFAULT_RATE
        } ?: DEFAULT_RATE
        tts.setSpeechRate(rate)

        val session = chunkSessions.incrementAndGet()
        val chunkStarts = LinkedHashMap<String, Int>(chunks.size)
        val chunkIds = ArrayList<String>(chunks.size)
        for ((index, chunk) in chunks.withIndex()) {
            val chunkId = "$session:${options.utteranceId}:$index"
            chunkIds.add(chunkId)
            chunkStarts[chunkId] = chunk.startOffset
        }

        val active = ActiveSpeak(
            utteranceId = options.utteranceId,
            totalLength = text.length,
            chunkStarts = chunkStarts,
            lastChunkId = chunkIds.last(),
        )
        activeSpeak = active

        for ((index, chunk) in chunks.withIndex()) {
            val queueMode = if (index == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD
            val result = tts.speak(chunk.text, queueMode, chunkIds[index])
            if (result != TextToSpeech.SUCCESS) {
                activeSpeak = null
                tts.stop()
                return SystemSpeechEvent(
                    utteranceId = options.utteranceId,
                    kind = SystemSpeechEventKind.ERROR,
                    error = "Text-to-speech failed to enqueue speech.",
                )
            }
        }
        return null
    }

    private fun handleChunkStart(token: Long, chunkUtteranceId: String) {
        val event = synchronized(lock) {
            if (token != engineToken) return
            val active = activeSpeak ?: return
            if (chunkUtteranceId !in active.chunkStarts || active.started) return
            active.started = true
            SystemSpeechEvent(
                utteranceId = active.utteranceId,
                kind = SystemSpeechEventKind.START,
            )
        }
        dispatch(event)
    }

    private fun handleChunkRange(token: Long, chunkUtteranceId: String, start: Int) {
        val event = synchronized(lock) {
            if (token != engineToken) return
            val active = activeSpeak ?: return
            val baseOffset = active.chunkStarts[chunkUtteranceId] ?: return
            val clamped = (baseOffset + start).coerceIn(0, active.totalLength).toLong()
            SystemSpeechEvent(
                utteranceId = active.utteranceId,
                kind = SystemSpeechEventKind.BOUNDARY,
                charIndex = clamped,
            )
        }
        dispatch(event)
    }

    private fun handleChunkDone(token: Long, chunkUtteranceId: String) {
        val event = synchronized(lock) {
            if (token != engineToken) return
            val active = activeSpeak ?: return
            if (chunkUtteranceId != active.lastChunkId) return
            activeSpeak = null
            SystemSpeechEvent(
                utteranceId = active.utteranceId,
                kind = SystemSpeechEventKind.DONE,
            )
        }
        dispatch(event)
    }

    private fun handleChunkStop(token: Long, chunkUtteranceId: String) {
        val event = synchronized(lock) {
            if (token != engineToken) return
            val active = activeSpeak ?: return
            if (chunkUtteranceId !in active.chunkStarts) return
            activeSpeak = null
            SystemSpeechEvent(
                utteranceId = active.utteranceId,
                kind = SystemSpeechEventKind.STOPPED,
            )
        }
        dispatch(event)
    }

    private fun handleChunkError(token: Long, chunkUtteranceId: String, errorCode: Int?) {
        val event = synchronized(lock) {
            if (token != engineToken) return
            val active = activeSpeak ?: return
            if (chunkUtteranceId !in active.chunkStarts) return
            activeSpeak = null
            engine?.stop()
            SystemSpeechEvent(
                utteranceId = active.utteranceId,
                kind = SystemSpeechEventKind.ERROR,
                error = formatErrorCode(errorCode),
            )
        }
        dispatch(event)
    }

    override fun speak(text: String, options: SystemSpeechSpeakOptions) {
        val events = mutableListOf<SystemSpeechEvent>()
        synchronized(lock) {
            cancelCurrentLocked()?.let(events::add)
            if (text.isEmpty()) {
                events.add(
                    SystemSpeechEvent(
                        utteranceId = options.utteranceId,
                        kind = SystemSpeechEventKind.DONE,
                    ),
                )
            } else {
                val tts = ensureEngineLocked()
                if (tts == null) {
                    events.add(
                        SystemSpeechEvent(
                            utteranceId = options.utteranceId,
                            kind = SystemSpeechEventKind.ERROR,
                            error = "Text-to-speech engine is unavailable.",
                        ),
                    )
                } else if (initState == InitState.READY) {
                    startSpeakingLocked(tts, text, options)?.let(events::add)
                } else {
                    pendingSpeak = PendingSpeak(text, options)
                }
            }
        }
        for (event in events) dispatch(event)
    }

    override fun pause() {
        // Android TextToSpeech has no native pause/resume; cancel active speech so JS can resume
        // from the last reported boundary offset.
        val stopped = synchronized(lock) { cancelCurrentLocked() }
        stopped?.let(::dispatch)
    }

    override fun resume() {
        // No-op on Android: TextToSpeech has no native resume; JS resumes via speak(text.slice(offset)).
    }

    override fun stop() {
        val stopped = synchronized(lock) { cancelCurrentLocked() }
        stopped?.let(::dispatch)
    }

    override suspend fun getVoices(): List<SystemSpeechVoice> {
        val deferred = synchronized(lock) {
            if (initState == InitState.READY) {
                return engine?.getVoices().orEmpty()
            }
            val tts = ensureEngineLocked() ?: return emptyList()
            if (initState == InitState.READY) {
                return tts.getVoices()
            }
            CompletableDeferred<List<SystemSpeechVoice>>().also { voiceWaiters.add(it) }
        }
        return deferred.await()
    }

    override fun onEvent(emit: (SystemSpeechEvent) -> Unit): BakeNativeSubscription {
        val current = EventListener(emit)
        synchronized(lock) { eventListener = current }
        return BakeNativeSubscription {
            synchronized(lock) {
                if (eventListener === current) eventListener = null
            }
        }
    }

    override fun releaseResources() {
        val engineToShutdown: SystemSpeechEngine?
        val waitersToResolve: List<CompletableDeferred<List<SystemSpeechVoice>>>
        synchronized(lock) {
            engineToken++
            initState = InitState.IDLE
            pendingSpeak = null
            activeSpeak = null
            eventListener = null
            engineToShutdown = engine
            engine = null
            waitersToResolve = voiceWaiters.toList()
            voiceWaiters.clear()
        }
        engineToShutdown?.stop()
        engineToShutdown?.shutdown()
        for (waiter in waitersToResolve) waiter.complete(emptyList())
    }
}
