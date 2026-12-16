plugins {
    id("com.android.application")
}

// The app bundles the web version of Mixerrr (index.html, css/, js/ from the repo root).
val webOut = layout.buildDirectory.dir("generated/webassets")
val copyWebApp by tasks.registering(Sync::class) {
    from(rootDir.parentFile) {
        include("index.html", "css/**", "js/**", "samples/*.mp3", "samples/index.json", "samples/LICENSE.txt")
    }
    into(webOut.map { it.dir("www") })
}

android {
    namespace = "com.mixerrr.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.mixerrr.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 5
        versionName = "1.4.0"
    }

    sourceSets["main"].assets.srcDir(webOut)

    buildTypes {
        release {
            isMinifyEnabled = false
            // Signed with the debug key so the APK installs directly (sideloading).
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

tasks.named("preBuild") { dependsOn(copyWebApp) }

dependencies {
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.core:core:1.1.0")
}
