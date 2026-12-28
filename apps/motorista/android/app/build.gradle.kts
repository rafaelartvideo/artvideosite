plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Notificações push: a configuração do Firebase não fica no repositório; a CI grava o arquivo
// quando o segredo existe. Sem ele o APK é gerado normalmente, sem push.
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}

// A chave de distribuição nunca fica no repositório: a CI a restaura em arquivo temporário
// e informa o caminho e as senhas por variáveis de ambiente. Sem chave, o APK é de "piloto":
// assinatura de depuração e outro applicationId, para nunca colidir com o aplicativo oficial.
val releaseKeystore: String? = System.getenv("MOTORISTA_KEYSTORE_PATH")?.takeIf { it.isNotBlank() }

android {
    namespace = "br.com.unionworld.app"
    // O SDK de rastreamento do Traccar exige compileSdk 37 ou superior.
    compileSdk = 37
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "br.com.unionworld.app"
        minSdk = 24
        targetSdk = flutter.targetSdkVersion
        // versionName vem do pubspec.yaml; versionCode vem de --build-number (número da execução da CI).
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (releaseKeystore != null) {
            create("unionRelease") {
                storeFile = file(releaseKeystore)
                storePassword = System.getenv("MOTORISTA_STORE_PASSWORD")
                keyAlias = System.getenv("MOTORISTA_KEY_ALIAS")
                keyPassword = System.getenv("MOTORISTA_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            if (releaseKeystore != null) {
                signingConfig = signingConfigs.getByName("unionRelease")
            } else {
                applicationIdSuffix = ".pilot"
                versionNameSuffix = "-piloto"
                signingConfig = signingConfigs.getByName("debug")
            }
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

// Codec nativo Android, sem enviar mídia a um serviço externo.
dependencies {
    implementation("androidx.media3:media3-transformer:1.8.0")
    implementation("androidx.media3:media3-effect:1.8.0")
}
