plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

fun env(name: String): String? = providers.environmentVariable(name).orNull?.takeIf { it.isNotBlank() }

val releaseKeystore = env("VMON_KEYSTORE_FILE")

android {
    namespace = "dev.scyde.vmon"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "dev.scyde.vmon"
        minSdk = 29
        targetSdk = 37
        versionCode = env("VMON_VERSION_CODE")?.toInt() ?: 1
        versionName = "0.4.0"
    }

    signingConfigs {
        // Public on purpose: it only lets demo builds install over each other.
        // Debug builds have their own application id and never hold real access.
        getByName("debug") {
            storeFile = file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
        if (releaseKeystore != null) {
            create("release") {
                storeFile = file(releaseKeystore)
                storePassword = env("VMON_KEYSTORE_PASSWORD")
                storeType = "pkcs12"
                keyAlias = "vmon"
                keyPassword = env("VMON_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-demo"
            signingConfig = signingConfigs.getByName("debug")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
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

    // Demo builds show the same example that the gateway tests validate.
    sourceSets.getByName("debug").assets.srcDir(rootProject.file("contract/examples"))

    lint {
        warningsAsErrors = false
        abortOnError = true
    }

    testOptions.unitTests.isIncludeAndroidResources = true
}

tasks.withType<Test>().configureEach {
    systemProperty("robolectric.pixelCopyRenderMode", "hardware")
    systemProperty("vmon.contract", rootProject.file("contract/examples/state.json").path)
    val screenshots = layout.buildDirectory.dir("screenshots")
    systemProperty("vmon.screenshots", screenshots.get().asFile.path)
    // Without this a cached test run leaves no pictures behind.
    outputs.dir(screenshots)
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.material3)
    implementation(libs.compose.ui)
    implementation(libs.activity.compose)
    implementation(libs.core.ktx)
    implementation(libs.serialization.json)
    implementation(libs.okhttp)
    implementation(libs.code.scanner)
    implementation(libs.firebase.messaging)

    constraints {
        // Google's libraries bring one that is too old for permission requests.
        implementation(libs.fragment)
    }

    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.junit)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.robolectric)
    testImplementation(libs.test.core)
    debugImplementation(libs.compose.ui.test.manifest)
}
