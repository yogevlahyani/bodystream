plugins {
    id("com.android.application")
}

// Whatever Samsung calls the file. The name in its download has a version in it.
val samsungSdk = fileTree("libs") { include("*.aar") }.files

fun setting(name: String, default: String): String =
    providers.gradleProperty(name).orElse(default).get()

android {
    namespace = "bodystream.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "io.github.yogevlahyani.bodystream"
        minSdk = 33
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // 10.0.2.2 is the computer that runs the emulator.
        val server = setting("bodystream.server", "http://10.0.2.2:3000")
        buildConfigField("String", "SERVER_URL", "\"$server\"")
    }

    flavorDimensions += "sensors"
    productFlavors {
        // Made-up signals, so that everything else can be tried on an emulator.
        create("demo") {
            dimension = "sensors"
            applicationIdSuffix = ".demo"
        }
        // The real sensors, through Samsung's SDK. See apps/watch/README.md for the file it needs.
        create("samsung") {
            dimension = "sensors"
            buildConfigField("boolean", "HAS_SAMSUNG_SDK", "${samsungSdk.isNotEmpty()}")
        }
    }

    // CI has no copy of Samsung's file. It checks the code against empty stand-ins for its classes.
    if (samsungSdk.isEmpty()) sourceSets["samsung"].java.directories += "src/samsungStubs/java"

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { buildConfig = true }
    lint { warningsAsErrors = false }
}

dependencies {
    implementation(project(":core"))
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.work:work-runtime-ktx:2.11.0")
    androidTestImplementation("androidx.test:core-ktx:1.7.0")
    androidTestImplementation("androidx.test:rules:1.7.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    "samsungImplementation"(files(samsungSdk))
}

// Such a build runs, but gets nothing from the heart, light, ECG and oxygen sensors. So nobody
// should make one by accident.
if (samsungSdk.isEmpty() && !providers.gradleProperty("bodystream.standIns").isPresent) {
    val libs = file("libs")
    tasks.matching { it.name.startsWith("preSamsung") }.configureEach {
        doFirst {
            throw GradleException(
                "Samsung's SDK is missing. Copy the .aar file from its download to $libs",
            )
        }
    }
}
