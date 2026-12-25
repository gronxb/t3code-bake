// The BakeNative runtime comes from the published `bake-native` package in ../node_modules. BAKE_ANDROID_MAVEN or
// -Pbakenative.maven names another Maven directory or HTTPS repository.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

val runtimeRepository = providers.gradleProperty("bakenative.maven")
    .orElse(providers.environmentVariable("BAKE_ANDROID_MAVEN")).orNull?.trim()?.ifEmpty { null }
    ?: rootDir.resolve("../node_modules/bake-native/android").canonicalPath

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        exclusiveContent {
            forRepository { maven { url = uri(runtimeRepository) } }
            filter { includeModule("com.bakenative", "bakenative") }
        }
        google()
        mavenCentral()
    }
}

rootProject.name = "threaddesk"
include(":app")
