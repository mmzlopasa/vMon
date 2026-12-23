// AGP 9 has Kotlin support built in. This line selects the Kotlin version it uses,
// which must match the Compose and serialization compiler plugins.
buildscript {
    dependencies {
        classpath(libs.kotlin.gradle.plugin)
    }
}

plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
}
