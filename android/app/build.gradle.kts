plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val signingValues =
    listOf(
            "AZNIME_KEYSTORE_FILE",
            "AZNIME_KEYSTORE_PASSWORD",
            "AZNIME_KEY_ALIAS",
            "AZNIME_KEY_PASSWORD",
        )
        .associateWith { providers.environmentVariable(it).orNull }

require(
    signingValues.values.all { it == null } || signingValues.values.all { !it.isNullOrBlank() }
) {
    "Release signing requires all four AZNIME_KEYSTORE_* / AZNIME_KEY_* variables."
}

android {
    namespace = "com.aznime.app"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.aznime.app"
        minSdk = 26
        targetSdk = 35
        val releaseVersion = providers.environmentVariable("AZNIME_VERSION_NAME").orElse("1.0.6").get()
        require(Regex("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}").matches(releaseVersion))
        val parts = releaseVersion.split('.').map { it.toInt() }
        versionCode = parts[0] * 1000000 + parts[1] * 1000 + parts[2]
        versionName = releaseVersion
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "API_BASE_URL", "\"https://aznime.com/\"")
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    compileOptions {
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    if (signingValues.values.all { !it.isNullOrBlank() })
        signingConfigs {
            create("production") {
                storeFile = file(signingValues.getValue("AZNIME_KEYSTORE_FILE")!!)
                storePassword = signingValues.getValue("AZNIME_KEYSTORE_PASSWORD")
                keyAlias = signingValues.getValue("AZNIME_KEY_ALIAS")
                keyPassword = signingValues.getValue("AZNIME_KEY_PASSWORD")
            }
        }
    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("production")
            isMinifyEnabled = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
        create("preview") {
            initWith(getByName("release"))
            matchingFallbacks += "release"
            signingConfig = signingConfigs.findByName("production")
            isMinifyEnabled = true
            isShrinkResources = true
            isDebuggable = false
        }
        create("qa") {
            initWith(getByName("debug"))
            applicationIdSuffix = ".qa"
            matchingFallbacks += "debug"
            buildConfigField("String", "API_BASE_URL", "\"http://10.0.2.2:3000/\"")
        }
    }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
    testOptions { unitTests.isReturnDefaultValues = true }
    testBuildType = "qa"
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs_nio:2.1.5")
    implementation("org.jsoup:jsoup:1.24.1")
    implementation(platform("androidx.compose:compose-bom:2025.04.01"))
    androidTestImplementation(platform("androidx.compose:compose-bom:2025.04.01"))
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.ui:ui-tooling-preview")
    debugImplementation("androidx.compose.ui:ui-tooling")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.0")
    implementation("androidx.navigation:navigation-compose:2.9.0")
    implementation("androidx.datastore:datastore-preferences:1.1.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.10.2")
    implementation("com.squareup.retrofit2:retrofit:2.11.0")
    implementation("com.squareup.retrofit2:converter-gson:2.11.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("io.coil-kt:coil-compose:2.7.0")
    implementation("androidx.media3:media3-exoplayer:1.6.1")
    implementation("androidx.media3:media3-exoplayer-hls:1.6.1")
    implementation("androidx.media3:media3-exoplayer-dash:1.6.1")
    implementation("androidx.media3:media3-datasource-okhttp:1.6.1")
    implementation("androidx.media3:media3-ui:1.6.1")
    implementation("androidx.credentials:credentials:1.5.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.5.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    implementation(platform("com.google.firebase:firebase-bom:33.13.0"))
    implementation("com.google.firebase:firebase-messaging")
    implementation("androidx.browser:browser:1.8.0")
    implementation("androidx.webkit:webkit:1.13.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}

// Never distribute an APK with absent assets or the desktop-only verification transport.
val verifyWebsiteBundle by tasks.registering {
    doLast {
        val manifest = file("src/main/assets/site/build.json")
        require(manifest.isFile && file("src/main/assets/site/index.html").isFile) {
            "Build the shared website UI first: npm run build:android-ui"
        }
        require(manifest.readText().contains("\"development\":false")) {
            "Desktop verification assets cannot be packaged. Run npm run build:android-ui without --dev."
        }
    }
}
tasks.matching { it.name == "preBuild" }.configureEach { dependsOn(verifyWebsiteBundle) }
