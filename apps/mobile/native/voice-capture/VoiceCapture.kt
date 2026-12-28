// VoiceCapture on Android: foreground AAC M4A capture via API 28+ MediaRecorder, explicit
// RECORD_AUDIO permission forwarding, AudioManager input selection, dBFS metering, and exclusive
// cache-dir export. Spec: VoiceCapture.native.ts next to this file.
package bakenative.app.voicecapture

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.bakenative.BakeFileAddress
import com.bakenative.generated.VoiceCaptureSpec
import com.bakenative.generated.VoiceFormat
import com.bakenative.generated.VoiceInputDevice
import com.bakenative.generated.VoicePermission
import com.bakenative.generated.VoiceProgress
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.BakeNativeSubscription
import java.io.File
import java.io.IOException
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.log10
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal interface VoicePermissionBridge {
    fun isGranted(): Boolean
    fun canAskAgainWithoutPrompt(): Boolean
    fun shouldShowRationale(): Boolean
    fun hasActivity(): Boolean
    fun markRequested()
    fun requestPermission(requestCode: Int)
}

internal interface VoiceRecorderHandle {
    fun start()
    fun pause()
    fun resume()
    fun stop()
    fun release()
    fun maxAmplitude(): Int
}

internal interface VoiceAudioBackend {
    fun listInputDevices(): List<VoiceInputDevice>
    fun createRecorder(
        outputFile: File,
        format: VoiceFormat,
        preferredInputUid: String?,
        onInterrupted: (String) -> Unit,
    ): VoiceRecorderHandle
}

internal interface VoiceProgressTicker {
    fun start(intervalMillis: Long, tick: () -> Unit): () -> Unit
}

internal fun amplitudeToDbfs(amplitude: Int): Double {
    if (amplitude <= 0) return MIN_METERING_DBFS
    return (20.0 * log10(amplitude.toDouble() / MAX_AMPLITUDE)).coerceIn(MIN_METERING_DBFS, 0.0)
}

internal fun mapAudioDeviceKind(deviceType: Int): String? = when {
    deviceType == AudioDeviceInfo.TYPE_BUILTIN_MIC -> "MicrophoneBuiltIn"
    deviceType == AudioDeviceInfo.TYPE_WIRED_HEADSET -> "MicrophoneWired"
    deviceType == AudioDeviceInfo.TYPE_USB_DEVICE ||
        deviceType == AudioDeviceInfo.TYPE_USB_HEADSET ||
        deviceType == AudioDeviceInfo.TYPE_USB_ACCESSORY -> "USBAudio"
    deviceType == AudioDeviceInfo.TYPE_LINE_ANALOG ||
        deviceType == AudioDeviceInfo.TYPE_LINE_DIGITAL -> "LineIn"
    deviceType == AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "BluetoothSCO"
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        deviceType == AudioDeviceInfo.TYPE_BLE_HEADSET -> "BluetoothLE"
    else -> null
}

private const val MIN_METERING_DBFS = -160.0
private const val MAX_AMPLITUDE = 32767.0
private const val METERING_INTERVAL_MILLIS = 60L
private const val PREFS_NAME = "bakenative_voice_capture"
private const val KEY_ASKED_RECORD_AUDIO = "asked_record_audio"

private class AndroidPermissionBridge(
    private val context: Context,
) : VoicePermissionBridge {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val prefs by lazy {
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }

    private fun findActivity(): Activity? = context.unwrapActivity()

    override fun isGranted(): Boolean =
        context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    override fun canAskAgainWithoutPrompt(): Boolean {
        if (isGranted()) return true
        if (!prefs.getBoolean(KEY_ASKED_RECORD_AUDIO, false)) return true
        val activity = findActivity() ?: return true
        return activity.shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)
    }

    override fun shouldShowRationale(): Boolean =
        findActivity()?.shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO) ?: false

    override fun hasActivity(): Boolean = findActivity() != null
    override fun markRequested() = prefs.edit().putBoolean(KEY_ASKED_RECORD_AUDIO, true).apply()

    override fun requestPermission(requestCode: Int) {
        val activity = findActivity()
            ?: throw BakeNativeModuleError("E_UNAVAILABLE", "VoiceCapture.permission: no Activity available to prompt.")
        val run = { activity.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), requestCode) }
        if (Looper.myLooper() == Looper.getMainLooper()) run() else mainHandler.post(run)
    }
}

private class AndroidAudioBackend(context: Context) : VoiceAudioBackend {
    private val appContext = context.applicationContext
    private val audioManager: AudioManager
        get() = appContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    override fun listInputDevices(): List<VoiceInputDevice> =
        audioManager.getDevices(AudioManager.GET_DEVICES_INPUTS).mapNotNull { device ->
            val kind = mapAudioDeviceKind(device.type) ?: return@mapNotNull null
            val name = device.productName?.toString()?.trim()?.takeIf { it.isNotEmpty() } ?: kind
            VoiceInputDevice(uid = device.id.toString(), name = name, kind = kind)
        }

    override fun createRecorder(
        outputFile: File,
        format: VoiceFormat,
        preferredInputUid: String?,
        onInterrupted: (String) -> Unit,
    ): VoiceRecorderHandle {
        val manager = audioManager
        val preferredDevice = preferredInputUid?.let { uid ->
            manager.getDevices(AudioManager.GET_DEVICES_INPUTS)
                .firstOrNull { it.id.toString() == uid && mapAudioDeviceKind(it.type) != null }
                ?: throw BakeNativeModuleError("E_NOT_FOUND", "VoiceCapture.start: selected microphone is unavailable.")
        }

        val focusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build(),
            )
            .setOnAudioFocusChangeListener { change ->
                if (change == AudioManager.AUDIOFOCUS_LOSS ||
                    change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT ||
                    change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK
                ) {
                    onInterrupted("Recording was interrupted by another audio session.")
                }
            }
            .build()

        val focusResult = manager.requestAudioFocus(focusRequest)
        if (focusResult != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
            throw BakeNativeModuleError("E_FAILED", "VoiceCapture.start: could not acquire foreground audio focus.")
        }

        val recorder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            MediaRecorder(appContext)
        } else {
            @Suppress("DEPRECATION")
            MediaRecorder()
        }

        try {
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC)
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            recorder.setAudioSamplingRate(format.sampleRate.toInt())
            recorder.setAudioChannels(format.channels.toInt())
            recorder.setAudioEncodingBitRate(format.bitRate.toInt())
            recorder.setOutputFile(outputFile.absolutePath)
            if (preferredDevice != null) {
                recorder.setPreferredDevice(preferredDevice)
            }
            recorder.setOnErrorListener { _, what, extra ->
                onInterrupted("Audio recorder failed ($what/$extra).")
            }
            recorder.prepare()
        } catch (e: Throwable) {
            runCatching { recorder.release() }
            runCatching { manager.abandonAudioFocusRequest(focusRequest) }
            throw BakeNativeModuleError("E_FAILED", "VoiceCapture.start: failed to prepare recorder (${e.message ?: e}).")
        }

        return object : VoiceRecorderHandle {
            private var released = false
            override fun start() {
                recorder.start()
                // First call primes MediaRecorder's internal peak amplitude tracker.
                runCatching { recorder.maxAmplitude }
            }
            override fun pause() = recorder.pause()
            override fun resume() = recorder.resume()
            override fun stop() = try { recorder.stop() } finally { release() }
            override fun release() {
                if (released) return
                released = true
                runCatching { recorder.release() }
                runCatching { manager.abandonAudioFocusRequest(focusRequest) }
            }
            override fun maxAmplitude(): Int = runCatching { recorder.maxAmplitude }.getOrDefault(0)
        }
    }
}

private class ScheduledProgressTicker : VoiceProgressTicker {
    private val executor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { runnable ->
        Thread(runnable, "bakenative-voice-meter").apply { isDaemon = true }
    }

    override fun start(intervalMillis: Long, tick: () -> Unit): () -> Unit {
        val future: ScheduledFuture<*> = executor.scheduleWithFixedDelay(
            { runCatching(tick) },
            intervalMillis,
            intervalMillis,
            TimeUnit.MILLISECONDS,
        )
        return { future.cancel(false) }
    }
}

class VoiceCaptureModule internal constructor(
    context: Context?,
    permissionBridge: VoicePermissionBridge? = null,
    audioBackend: VoiceAudioBackend? = null,
    ticker: VoiceProgressTicker? = null,
    clockMillis: (() -> Long)? = null,
    cacheRoot: File? = null,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) : VoiceCaptureSpec() {
    // Keep the Activity context intact so permission(true) can call requestPermissions().
    constructor(context: Context) : this(context, null, null, null, null, null, Dispatchers.IO)

    private val permissions: VoicePermissionBridge = permissionBridge
        ?: context?.let(::AndroidPermissionBridge)
        ?: throw IllegalArgumentException("VoiceCaptureModule needs a context or permissionBridge")

    private val audio: VoiceAudioBackend = audioBackend
        ?: context?.let(::AndroidAudioBackend)
        ?: throw IllegalArgumentException("VoiceCaptureModule needs a context or audioBackend")

    private val progressTicker: VoiceProgressTicker = ticker ?: ScheduledProgressTicker()
    private val nowMillis: () -> Long = clockMillis ?: SystemClock::elapsedRealtime
    private val cacheDirectory: File = cacheRoot
        ?: context?.applicationContext?.cacheDir
        ?: context?.cacheDir
        ?: throw IllegalArgumentException("VoiceCaptureModule needs a context or cacheRoot")

    private enum class SessionState { PREPARED, RECORDING, PAUSED }

    private class CaptureSession(
        val token: Long,
        val id: String,
        val format: VoiceFormat,
        val tempFile: File,
        var selectedInputUid: String? = null,
        var state: SessionState = SessionState.PREPARED,
        var recorder: VoiceRecorderHandle? = null,
        var stopTicker: (() -> Unit)? = null,
        var accumulatedMillis: Long = 0L,
        var segmentStartMillis: Long = 0L,
    ) {
        fun currentDuration(now: Long): Long =
            if (state == SessionState.RECORDING) {
                accumulatedMillis + (now - segmentStartMillis).coerceAtLeast(0L)
            } else {
                accumulatedMillis
            }
    }

    private class ProgressListener(val emit: (VoiceProgress) -> Unit)

    private val lock = Any()
    private var nextToken = 1L
    private var activeSession: CaptureSession? = null
    private var progressListener: ProgressListener? = null
    private var pendingPermissionCode: Int? = null
    private var pendingPermissionDeferred: CompletableDeferred<VoicePermission>? = null

    private fun dispatch(progress: VoiceProgress) {
        synchronized(lock) { progressListener }?.emit?.invoke(progress)
    }

    private fun failPreparedSession(session: CaptureSession, error: BakeNativeModuleError): Nothing {
        synchronized(lock) { if (activeSession?.token == session.token) activeSession = null }
        teardownDetached(session, stopRecorder = false)
        throw error
    }

    private fun validateFormat(format: VoiceFormat) {
        if (format.sampleRate !in 8_000L..192_000L) {
            throw BakeNativeModuleError("E_ARGUMENT", "VoiceCapture.prepare: sampleRate out of range (${format.sampleRate}).")
        }
        if (format.channels !in 1L..2L) {
            throw BakeNativeModuleError("E_ARGUMENT", "VoiceCapture.prepare: channels must be 1 or 2.")
        }
        if (format.bitRate !in 8_000L..512_000L) {
            throw BakeNativeModuleError("E_ARGUMENT", "VoiceCapture.prepare: bitRate out of range (${format.bitRate}).")
        }
    }

    private fun teardownDetached(session: CaptureSession, stopRecorder: Boolean) {
        runCatching { session.stopTicker?.invoke() }
        val rec = session.recorder
        if (rec != null) {
            if (stopRecorder) {
                runCatching { rec.stop() }
            }
            runCatching { rec.release() }
        }
        runCatching { session.tempFile.delete() }
    }

    private fun handleInterruption(token: Long, reason: String) {
        val interrupted: Pair<CaptureSession, Long>? = synchronized(lock) {
            val current = activeSession ?: return@synchronized null
            if (current.token != token) return@synchronized null
            val duration = current.currentDuration(nowMillis())
            activeSession = null
            current to duration
        }
        if (interrupted == null) return
        val (session, duration) = interrupted
        teardownDetached(session, stopRecorder = session.state != SessionState.PREPARED)
        dispatch(VoiceProgress(id = session.id, durationMillis = duration, metering = null, error = reason))
    }

    private fun emitMeterTick(token: Long) {
        val progress: VoiceProgress? = synchronized(lock) {
            val current = activeSession ?: return@synchronized null
            if (current.token != token || current.state != SessionState.RECORDING) return@synchronized null
            val amp = current.recorder?.maxAmplitude() ?: 0
            VoiceProgress(id = current.id, durationMillis = current.currentDuration(nowMillis()), metering = amplitudeToDbfs(amp))
        }
        if (progress != null) dispatch(progress)
    }

    override suspend fun permission(request: Boolean): VoicePermission {
        if (permissions.isGranted()) {
            return VoicePermission(granted = true, canAskAgain = true)
        }
        if (!request) {
            return VoicePermission(granted = false, canAskAgain = permissions.canAskAgainWithoutPrompt())
        }
        if (!permissions.hasActivity()) {
            throw BakeNativeModuleError("E_UNAVAILABLE", "VoiceCapture.permission: no Activity available to request microphone permission.")
        }

        val existingDeferred: CompletableDeferred<VoicePermission>?
        val createdCode: Int
        val createdDeferred: CompletableDeferred<VoicePermission>
        synchronized(lock) {
            val pending = pendingPermissionDeferred
            if (pending != null && !pending.isCompleted) {
                existingDeferred = pending
                createdCode = 0
                createdDeferred = pending
            } else {
                existingDeferred = null
                createdCode = nextPermissionRequestCode.getAndIncrement()
                createdDeferred = CompletableDeferred()
                pendingPermissionCode = createdCode
                pendingPermissionDeferred = createdDeferred
            }
        }
        if (existingDeferred != null) {
            return existingDeferred.await()
        }

        val entry = PendingPermission(
            deferred = createdDeferred,
            shouldShowRationale = { permissions.shouldShowRationale() },
            onSettled = {
                synchronized(lock) {
                    if (pendingPermissionCode == createdCode) {
                        pendingPermissionCode = null
                        pendingPermissionDeferred = null
                    }
                }
            },
        )
        pendingPermissions[createdCode] = entry
        try {
            permissions.markRequested()
            permissions.requestPermission(createdCode)
        } catch (e: Throwable) {
            pendingPermissions.remove(createdCode)
            entry.onSettled()
            if (e is BakeNativeModuleError) throw e
            throw BakeNativeModuleError("E_FAILED", "VoiceCapture.permission: ${e.message ?: e}")
        }
        return createdDeferred.await()
    }

    override suspend fun prepare(id: String, format: VoiceFormat): List<VoiceInputDevice> =
        withContext(ioDispatcher) {
            if (id.isBlank()) {
                throw BakeNativeModuleError("E_ARGUMENT", "VoiceCapture.prepare: id must not be blank.")
            }
            validateFormat(format)
            if (!permissions.isGranted()) {
                throw BakeNativeModuleError("E_PERMISSION", "VoiceCapture.prepare: microphone permission is not granted.")
            }

            val inputs = try {
                audio.listInputDevices()
            } catch (e: BakeNativeModuleError) {
                throw e
            } catch (e: Throwable) {
                throw BakeNativeModuleError("E_FAILED", "VoiceCapture.prepare: could not list microphones (${e.message ?: e}).")
            }

            val tmpDir = File(cacheDirectory, "voice-capture-tmp")
            if (!tmpDir.isDirectory && !tmpDir.mkdirs() && !tmpDir.isDirectory) {
                throw BakeNativeModuleError("E_FAILED", "VoiceCapture.prepare: cannot create temporary capture directory.")
            }
            val tempFile = try {
                File.createTempFile("voice-", ".m4a", tmpDir)
            } catch (e: IOException) {
                throw BakeNativeModuleError("E_FAILED", "VoiceCapture.prepare: cannot create temporary capture file (${e.message ?: e}).")
            }

            val replaced: CaptureSession? = synchronized(lock) {
                val old = activeSession
                val token = nextToken++
                activeSession = CaptureSession(token = token, id = id, format = format, tempFile = tempFile)
                old
            }
            if (replaced != null) {
                teardownDetached(replaced, stopRecorder = replaced.state != SessionState.PREPARED)
            }
            inputs
        }

    override suspend fun selectInput(id: String, uid: String) = withContext(ioDispatcher) {
        if (uid.isBlank()) {
            throw BakeNativeModuleError("E_ARGUMENT", "VoiceCapture.selectInput: uid must not be blank.")
        }
        val available = try {
            audio.listInputDevices()
        } catch (e: BakeNativeModuleError) {
            throw e
        } catch (e: Throwable) {
            throw BakeNativeModuleError("E_FAILED", "VoiceCapture.selectInput: could not list microphones (${e.message ?: e}).")
        }
        if (available.none { it.uid == uid }) {
            throw BakeNativeModuleError("E_NOT_FOUND", "VoiceCapture.selectInput: microphone \"$uid\" is not available.")
        }
        synchronized(lock) {
            val current = activeSession
            if (current == null || current.id != id) {
                throw BakeNativeModuleError("E_NOT_FOUND", "VoiceCapture.selectInput: unknown capture session \"$id\".")
            }
            if (current.state != SessionState.PREPARED) {
                throw BakeNativeModuleError("E_ARGUMENT", "VoiceCapture.selectInput: input can only be changed before recording starts.")
            }
            current.selectedInputUid = uid
        }
    }

    override fun start(id: String) {
        val toStart: CaptureSession = synchronized(lock) {
            val current = activeSession
            if (current == null || current.id != id) {
                throw BakeNativeModuleError("E_NOT_FOUND", "VoiceCapture.start: unknown capture session \"$id\".")
            }
            when (current.state) {
                SessionState.RECORDING -> return
                SessionState.PAUSED -> {
                    val rec = current.recorder
                        ?: throw BakeNativeModuleError("E_FAILED", "VoiceCapture.start: recorder is missing.")
                    try {
                        rec.resume()
                    } catch (e: Throwable) {
                        activeSession = null
                        teardownDetached(current, stopRecorder = true)
                        throw BakeNativeModuleError("E_FAILED", "VoiceCapture.start: failed to resume (${e.message ?: e}).")
                    }
                    current.segmentStartMillis = nowMillis()
                    current.state = SessionState.RECORDING
                    val token = current.token
                    current.stopTicker = progressTicker.start(METERING_INTERVAL_MILLIS) { emitMeterTick(token) }
                    return
                }
                SessionState.PREPARED -> current
            }
        }

        if (!permissions.isGranted()) {
            failPreparedSession(toStart, BakeNativeModuleError("E_PERMISSION", "VoiceCapture.start: microphone permission is not granted."))
        }

        val token = toStart.token
        val recorder = try {
            audio.createRecorder(
                outputFile = toStart.tempFile,
                format = toStart.format,
                preferredInputUid = toStart.selectedInputUid,
                onInterrupted = { reason -> handleInterruption(token, reason) },
            )
        } catch (e: BakeNativeModuleError) {
            failPreparedSession(toStart, e)
        } catch (e: Throwable) {
            failPreparedSession(toStart, BakeNativeModuleError("E_FAILED", "VoiceCapture.start: failed to start recorder (${e.message ?: e})."))
        }

        val startedSuccessfully = synchronized(lock) {
            if (activeSession?.token != token || toStart.state != SessionState.PREPARED) {
                false
            } else {
                try {
                    recorder.start()
                    toStart.recorder = recorder
                    toStart.accumulatedMillis = 0L
                    toStart.segmentStartMillis = nowMillis()
                    toStart.state = SessionState.RECORDING
                    toStart.stopTicker = progressTicker.start(METERING_INTERVAL_MILLIS) { emitMeterTick(token) }
                    true
                } catch (e: Throwable) {
                    activeSession = null
                    runCatching { recorder.release() }
                    runCatching { toStart.tempFile.delete() }
                    throw BakeNativeModuleError("E_FAILED", "VoiceCapture.start: failed to start recording (${e.message ?: e}).")
                }
            }
        }
        if (!startedSuccessfully) {
            runCatching { recorder.release() }
            runCatching { toStart.tempFile.delete() }
        }
    }

    override fun pause(id: String) {
        val pausedProgress: VoiceProgress? = synchronized(lock) {
            val current = activeSession ?: return@synchronized null
            if (current.id != id || current.state != SessionState.RECORDING) return@synchronized null
            val rec = current.recorder ?: return@synchronized null
            val stopTicker = current.stopTicker
            current.stopTicker = null
            runCatching { stopTicker?.invoke() }
            current.accumulatedMillis = current.currentDuration(nowMillis())
            try {
                rec.pause()
            } catch (e: Throwable) {
                activeSession = null
                teardownDetached(current, stopRecorder = true)
                throw BakeNativeModuleError("E_FAILED", "VoiceCapture.pause: failed to pause (${e.message ?: e}).")
            }
            current.state = SessionState.PAUSED
            VoiceProgress(id = current.id, durationMillis = current.accumulatedMillis, metering = MIN_METERING_DBFS)
        }
        if (pausedProgress != null) dispatch(pausedProgress)
    }

    override suspend fun finish(id: String, uri: String): Unit = withContext(ioDispatcher) {
        val outputFile = try {
            cacheDirectory.mkdirs()
            resolveCacheOutputFile(uri, cacheDirectory)
        } catch (e: IllegalArgumentException) {
            throw BakeNativeModuleError("E_ARGUMENT", "VoiceCapture.finish: ${e.message}")
        } catch (e: IOException) {
            throw BakeNativeModuleError("E_FAILED", "VoiceCapture.finish: ${e.message ?: e}")
        }

        if (outputFile.exists()) {
            throw BakeNativeModuleError("E_FAILED", "VoiceCapture.finish: output file already exists.")
        }

        val session: CaptureSession = synchronized(lock) {
            val current = activeSession
            if (current == null || current.id != id) {
                throw BakeNativeModuleError("E_NOT_FOUND", "VoiceCapture.finish: unknown capture session \"$id\".")
            }
            if (current.state == SessionState.PREPARED || current.recorder == null) {
                activeSession = null
                teardownDetached(current, stopRecorder = false)
                throw BakeNativeModuleError("E_FAILED", "VoiceCapture.finish: recording was never started.")
            }
            current.accumulatedMillis = current.currentDuration(nowMillis())
            activeSession = null
            current
        }

        try {
            runCatching { session.stopTicker?.invoke() }
            val rec = session.recorder
                ?: throw BakeNativeModuleError("E_FAILED", "VoiceCapture.finish: recorder is unavailable.")
            try {
                rec.stop()
            } catch (e: Throwable) {
                runCatching { rec.release() }
                throw BakeNativeModuleError("E_FAILED", "VoiceCapture.finish: failed to finalize recording (${e.message ?: e}).")
            }
            if (!session.tempFile.isFile || session.tempFile.length() <= 0L) {
                throw BakeNativeModuleError("E_FAILED", "VoiceCapture.finish: recording produced no audio data.")
            }

            val canonicalCacheRoot = cacheDirectory.canonicalFile.toPath()
            val parent = outputFile.parentFile
                ?: throw BakeNativeModuleError("E_ARGUMENT", "VoiceCapture.finish: invalid output directory.")
            if (!parent.exists()) parent.mkdirs()
            if (!parent.isDirectory || !parent.canonicalFile.toPath().startsWith(canonicalCacheRoot)) {
                throw BakeNativeModuleError("E_ARGUMENT", "VoiceCapture.finish: output directory escaped cache directory.")
            }

            val outputPath = outputFile.toPath()
            val outStream = try {
                Files.newOutputStream(outputPath, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)
            } catch (_: FileAlreadyExistsException) {
                throw BakeNativeModuleError("E_FAILED", "VoiceCapture.finish: output file already exists.")
            } catch (e: IOException) {
                throw BakeNativeModuleError("E_FAILED", "VoiceCapture.finish: cannot create output file (${e.message ?: e}).")
            }

            try {
                outStream.use { dest ->
                    session.tempFile.inputStream().use { src -> src.copyTo(dest) }
                }
            } catch (e: Throwable) {
                runCatching { Files.deleteIfExists(outputPath) }
                throw BakeNativeModuleError("E_FAILED", "VoiceCapture.finish: failed to export recording (${e.message ?: e}).")
            }
        } finally {
            runCatching { session.tempFile.delete() }
        }
    }

    override fun discard(id: String) {
        val discarded: CaptureSession? = synchronized(lock) {
            val current = activeSession ?: return@synchronized null
            if (current.id != id) return@synchronized null
            activeSession = null
            current
        }
        if (discarded != null) {
            teardownDetached(discarded, stopRecorder = discarded.state != SessionState.PREPARED)
        }
    }

    override fun onProgress(emit: (VoiceProgress) -> Unit): BakeNativeSubscription {
        val current = ProgressListener(emit)
        synchronized(lock) { progressListener = current }
        return BakeNativeSubscription {
            synchronized(lock) {
                if (progressListener === current) progressListener = null
            }
        }
    }

    override fun releaseResources() {
        val sessionToDrop: CaptureSession?
        val codeToCancel: Int?
        val deferredToCancel: CompletableDeferred<VoicePermission>?
        synchronized(lock) {
            progressListener = null
            sessionToDrop = activeSession
            activeSession = null
            codeToCancel = pendingPermissionCode
            pendingPermissionCode = null
            deferredToCancel = pendingPermissionDeferred
            pendingPermissionDeferred = null
        }
        if (codeToCancel != null) pendingPermissions.remove(codeToCancel)
        deferredToCancel?.cancel()
        if (sessionToDrop != null) {
            teardownDetached(sessionToDrop, stopRecorder = sessionToDrop.state != SessionState.PREPARED)
        }
    }

    private data class PendingPermission(
        val deferred: CompletableDeferred<VoicePermission>,
        val shouldShowRationale: () -> Boolean,
        val onSettled: () -> Unit,
    )

    companion object {
        private val nextPermissionRequestCode = AtomicInteger(9400)
        private val pendingPermissions = ConcurrentHashMap<Int, PendingPermission>()

        /**
         * Forward from the host Activity's `onRequestPermissionsResult` so explicit
         * `VoiceCapture.permission(true)` calls settle with the user's decision.
         */
        @JvmStatic
        fun onRequestPermissionsResult(
            requestCode: Int,
            permissions: Array<out String>,
            grantResults: IntArray,
        ): Boolean {
            val pending = pendingPermissions.remove(requestCode) ?: return false
            pending.onSettled()
            val idx = permissions.indexOf(Manifest.permission.RECORD_AUDIO)
            val granted = if (idx >= 0 && idx < grantResults.size) {
                grantResults[idx] == PackageManager.PERMISSION_GRANTED
            } else {
                grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            }
            val canAskAgain = if (granted) true else pending.shouldShowRationale()
            pending.deferred.complete(VoicePermission(granted = granted, canAskAgain = canAskAgain))
            return true
        }
    }
}

private tailrec fun Context.unwrapActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.unwrapActivity()
    else -> null
}

// --- Pure local file URI and cache-dir confinement ---

internal fun resolveCacheOutputFile(
    rawUri: String,
    cacheDir: File,
    isWindows: Boolean = File.separatorChar == '\\',
): File {
    if (!BakeFileAddress.isAddress(rawUri)) {
        throw IllegalArgumentException("Expected a local file URI")
    }
    if (rawUri.endsWith('/')) {
        throw IllegalArgumentException("Output file URI must not name a directory")
    }
    val rawPath = BakeFileAddress.path(rawUri)
    if (rawPath.endsWith('/')) {
        throw IllegalArgumentException("Output file URI must not name a directory")
    }
    val normalizedPath = if (isWindows && rawPath.length >= 3 && rawPath[0] == '/' &&
        (rawPath[1] in 'a'..'z' || rawPath[1] in 'A'..'Z') && rawPath[2] == ':'
    ) {
        rawPath.substring(1)
    } else {
        rawPath
    }
    val target = File(normalizedPath)
    val canonicalCacheRoot = cacheDir.canonicalFile.toPath()
    val resolvedTarget = resolveCanonicalPathWithMissingTail(target.toPath())
    if (!resolvedTarget.startsWith(canonicalCacheRoot) || resolvedTarget == canonicalCacheRoot) {
        throw IllegalArgumentException("Output URI must stay inside the app cache directory")
    }
    return resolvedTarget.toFile()
}

private fun resolveCanonicalPathWithMissingTail(path: Path): Path {
    val normalized = path.toAbsolutePath().normalize()
    val missing = ArrayList<String>()
    var cursor: Path? = normalized
    while (cursor != null && !cursor.toFile().exists()) {
        val fileName = cursor.fileName ?: throw IllegalArgumentException("Invalid output path")
        missing.add(fileName.toString())
        cursor = cursor.parent
    }
    val existing = cursor ?: throw IllegalArgumentException("Invalid output path")
    var canonical = existing.toFile().canonicalFile.toPath()
    for (i in missing.lastIndex downTo 0) {
        canonical = canonical.resolve(missing[i])
    }
    return canonical.normalize()
}
