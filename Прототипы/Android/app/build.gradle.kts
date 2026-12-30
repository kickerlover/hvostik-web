plugins { id("com.android.application") }

android {
    namespace = "local.hvostik.trial"
    compileSdk = 35
    defaultConfig {
        applicationId = "local.hvostik.trial"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
