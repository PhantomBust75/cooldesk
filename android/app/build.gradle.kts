import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
}

// Push notifications need the Firebase config file. Without it the app still builds and runs; it just never
// receives pushes. Download it from the Firebase console for com.cooldesk.technician (it is git-ignored).
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}

// Where the app finds the CoolDesk API. Set api.base.url in android/local.properties (or -PapiBaseUrl=...).
// Debug builds default to the host machine as seen from the emulator.
val localProps =
    Properties().apply {
        val file = rootProject.file("local.properties")
        if (file.exists()) file.inputStream().use { load(it) }
    }
val configuredApiUrl: String? =
    (project.findProperty("apiBaseUrl") as String?) ?: localProps.getProperty("api.base.url")

fun String.asBuildConfigString(): String = "\"" + trimEnd('/') + "/\""

android {
    namespace = "com.cooldesk.technician"
    // Current libraries require compiling against API 37; the app still targets 36 and runs on Android 9+.
    compileSdk {
        version =
            release(37) {
                minorApiLevel = 2
            }
    }

    defaultConfig {
        applicationId = "com.cooldesk.technician"
        minSdk {
            version = release(28)
        }
        targetSdk {
            version = release(36)
        }
        // The server compares versionCode with app_releases to offer or require updates, so raise it on every release.
        versionCode = (project.findProperty("versionCode") as String?)?.toInt() ?: 1
        versionName = "1.0.0"
    }

    // APKs are shared directly, so every release must be signed with the SAME key or phones refuse the update.
    // Put the key details in android/keystore.properties (git-ignored): storeFile, storePassword, keyAlias, keyPassword.
    val keystoreFile = rootProject.file("keystore.properties")
    val releaseKey =
        if (keystoreFile.exists()) {
            Properties().apply { keystoreFile.inputStream().use { load(it) } }
        } else {
            null
        }
    signingConfigs {
        if (releaseKey != null) {
            create("release") {
                storeFile = rootProject.file(releaseKey.getProperty("storeFile"))
                storePassword = releaseKey.getProperty("storePassword")
                keyAlias = releaseKey.getProperty("keyAlias")
                keyPassword = releaseKey.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        debug {
            buildConfigField("String", "API_BASE_URL", (configuredApiUrl ?: "http://10.0.2.2:3001").asBuildConfigString())
        }
        release {
            buildConfigField(
                "String",
                "API_BASE_URL",
                (configuredApiUrl ?: "https://api-url-not-set.invalid").asBuildConfigString(),
            )
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.core.splashscreen)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.ui.tooling.preview)
    debugImplementation(libs.androidx.compose.ui.tooling)
    implementation(libs.lucide)

    implementation(libs.retrofit)
    implementation(libs.retrofit.kotlinx.serialization)
    implementation(libs.okhttp)

    implementation(libs.androidx.room.runtime)
    implementation(libs.androidx.room.ktx)
    ksp(libs.androidx.room.compiler)
    implementation(libs.androidx.work.runtime)
    implementation(libs.androidx.biometric)

    implementation(libs.play.services.location)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)

    testImplementation(libs.junit)
}
