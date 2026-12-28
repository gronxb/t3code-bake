import com.android.build.api.artifact.SingleArtifact
import java.util.Properties
import javax.xml.parsers.DocumentBuilderFactory

plugins {
    alias(libs.plugins.android.application)
}

// The baked bundle (`pnpm build:android` in the project root: dist/android) goes into the APK's
// assets as bakenative/app/{app.hbc, app.baked, app.css, manifest.json} with its images (assets/) and
// @font-face files (fonts/) and third-party notices (THIRD_PARTY_NOTICES.txt / .json).
// -Pthreaddesk.app=placeholder builds the one-line page in placeholder/ instead of the app.
val appDir = rootDir.resolve(providers.gradleProperty("threaddesk.app").getOrElse(".."))
val bundleDir = appDir.resolve("dist/android")
val nativeAppDir = bundleDir.resolve("native-app")
val registryDir = appDir.resolve(".bake/native/android/greenfield")
val appBranding = Properties().apply {
    providers.fileContents(layout.projectDirectory.file(nativeAppDir.resolve("app.properties").canonicalPath))
        .asText.orNull?.reader()?.use { load(it) }
}
val bundleAssets = layout.buildDirectory.dir("generated/bakenative-assets")
// The app's minSdk: android.minSdk in bake.config.ts, which `pnpm build:android` writes to
// ../.bake/native/android/min-sdk (29, the BakeNative host's minimum, before the first build).
val bakeMinSdk = providers.fileContents(layout.projectDirectory.file(appDir.resolve(".bake/native/android/min-sdk").canonicalPath))
    .asText.map { it.trim().toInt() }.getOrElse(29)
val copyBundle = tasks.register<Sync>("copyBakeNativeBundle") {
    // Local values, not the script's: the configuration cache cannot store a reference to the
    // build script object.
    val hbc = bundleDir.resolve("app.hbc")
    doFirst {
        check(hbc.isFile) { "$hbc is missing: run `pnpm build:android` in the project root" }
    }
    from(bundleDir) {
        include("app.hbc", "chunks/**/*.hbc", "*.baked", "frames/**/*.baked", "app.css", "manifest.json", "assets/**", "fonts/**", "THIRD_PARTY_NOTICES.*")
        into("bakenative/app")
    }
    into(bundleAssets)
}

android {
    namespace = "dev.bakenative.threaddesk"
    compileSdk = 37
    testOptions.unitTests {
        isIncludeAndroidResources = true
        // Robolectric closes the provider's ParcelFileDescriptor through java.io.FileDescriptor.
        all { it.jvmArgs("--add-opens=java.base/java.io=ALL-UNNAMED") }
    }

    defaultConfig {
        applicationId = appBranding.getProperty("appId", "dev.bakenative.threaddesk")
        manifestPlaceholders["bakeNativeName"] = appBranding.getProperty("name", "B3Code")
        manifestPlaceholders["bakeNativeIcon"] = appBranding.getProperty("icon", "@android:mipmap/sym_def_app_icon")
        manifestPlaceholders["bakeNativeTheme"] = appBranding.getProperty("theme", "@style/Theme.App")
        minSdk = bakeMinSdk
        targetSdk = 36
        versionCode = 2
        versionName = "0.1.0"
        // The ABIs of the APK: `bakenative.abis` in gradle.properties. The runtime also has armeabi-v7a and x86_64.
        ndk {
            abiFilters += providers.gradleProperty("bakenative.abis").get()
                .split(',').map { it.trim() }.filter { it.isNotEmpty() }
        }
    }

    sourceSets.getByName("main").res.directories += nativeAppDir.resolve("res").path
    sourceSets.getByName("main").kotlin.directories += registryDir.canonicalPath
    providers.fileContents(layout.projectDirectory.file(registryDir.resolve("sources.txt").canonicalPath))
        .asText.orNull?.lineSequence()?.map { it.trim() }?.filter { it.isNotEmpty() }?.forEach { dir ->
            sourceSets.getByName("main").kotlin.directories += dir
        }
    providers.fileContents(layout.projectDirectory.file(registryDir.resolve("jni-libs.txt").canonicalPath))
        .asText.orNull?.lineSequence()?.map { it.trim() }?.filter { it.isNotEmpty() }?.forEach { dir ->
            sourceSets.getByName("main").jniLibs.directories += dir
        }
    sourceSets.getByName("main").assets.directories += bundleAssets.get().asFile.path

    // Only an explicit local release run may fall back to the debug key.
    buildTypes.getByName("release") {
        if (providers.gradleProperty("bakenative.run").orNull == "true" && signingConfig == null) {
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    packaging {
        // Hermes and the core are loaded from the APK, page-aligned and uncompressed.
        jniLibs.useLegacyPackaging = false
    }
}

val permissions = nativeAppDir.resolve("AndroidManifest.xml")
if (permissions.isFile) {
    androidComponents.onVariants { variant ->
        variant.sources.manifests.addStaticManifestFile(permissions.absolutePath)
    }
}

tasks.named("preBuild") { dependsOn(copyBundle) }

// Reads the merged release manifest, so a library cannot open clear text either. From targetSdk 28 on, Android's
// default is HTTPS only; both attributes below could change that.
abstract class CheckHttpsOnly : DefaultTask() {
    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val manifest: RegularFileProperty

    @TaskAction
    fun check() {
        val file = manifest.get().asFile
        val root = DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }.newDocumentBuilder().parse(file)
        fun attribute(tag: String, name: String): String {
            val elements = root.getElementsByTagName(tag)
            check(elements.length == 1) { "$file has ${elements.length} <$tag>, expected 1" }
            return elements.item(0).attributes.getNamedItemNS("http://schemas.android.com/apk/res/android", name)?.nodeValue.orEmpty()
        }
        val clearText = attribute("application", "usesCleartextTraffic")
        check(clearText in listOf("", "false")) { "The release manifest permits clear text: usesCleartextTraffic=\"$clearText\"" }
        val config = attribute("application", "networkSecurityConfig")
        check(config.isEmpty()) { "The release manifest names a network security config, only debug may: $config" }
        val target = attribute("uses-sdk", "targetSdkVersion")
        check((target.toIntOrNull() ?: 0) >= 28) { "Clear text is off by default only from targetSdk 28 on, not at \"$target\"" }
        logger.lifecycle("The merged release manifest is HTTPS only (targetSdk $target).")
    }
}

androidComponents.onVariants(androidComponents.selector().withBuildType("release")) { variant ->
    val httpsOnly = tasks.register<CheckHttpsOnly>("checkReleaseHttpsOnly") {
        group = "verification"
        description = "Fails when the merged release manifest permits clear text."
        manifest.set(variant.artifacts.get(SingleArtifact.MERGED_MANIFEST))
    }
    tasks.matching { it.name in setOf("check", "assembleRelease", "bundleRelease") }.configureEach { dependsOn(httpsOnly) }
}

dependencies {
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    providers.fileContents(layout.projectDirectory.file(registryDir.resolve("maven.txt").canonicalPath))
        .asText.orNull?.lineSequence()?.map { it.trim() }?.filter { it.isNotEmpty() }?.forEach { coord ->
            implementation(coord)
        }
    val version = providers.gradleProperty("bakenative.version")
        .orElse(providers.environmentVariable("BAKE_ANDROID_VERSION")).getOrElse("0.13.0")
    implementation("androidx.recyclerview:recyclerview:1.3.2")
    implementation("com.bakenative:bakenative:$version")
}
