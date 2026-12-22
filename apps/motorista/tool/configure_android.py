"""Customize the Flutter-generated Android host; fail loudly on template drift."""
from pathlib import Path
import json, os, re, shutil
root = Path(__file__).resolve().parents[1]
repo = root.parents[1]
android = root / "android"
app = android / "app"
settings = android / "settings.gradle.kts"
gradle = app / "build.gradle.kts"
wrapper = android / "gradle/wrapper/gradle-wrapper.properties"
def replace(path, pattern, value):
    s, n = re.subn(pattern, lambda _: value, path.read_text())
    if n != 1: raise RuntimeError(f"{path}: expected one template match for {pattern}, got {n}")
    path.write_text(s)
replace(settings,r'id\("com.android.application"\) version "[^"]+"','id("com.android.application") version "9.4.1"')
replace(settings,r'id\("org.jetbrains.kotlin.android"\) version "[^"]+"','id("org.jetbrains.kotlin.android") version "2.4.20"')
replace(wrapper,r'gradle-[\d.]+-\w+\.zip','gradle-9.8.0-bin.zip')
replace(gradle,r'compileSdk\s*=\s*flutter.compileSdkVersion','compileSdk = 37')
replace(gradle,r'minSdk\s*=\s*flutter.minSdkVersion','minSdk = 24')
replace(gradle,r'targetSdk\s*=\s*flutter.targetSdkVersion','targetSdk = 37')
manifest = app / "src/main/AndroidManifest.xml"
release = bool(os.environ.get("MOTORISTA_KEYSTORE_PATH"))
replace(manifest,r'android:label="[^"]+"','android:label="Motorista Union"'+('' if release else ' android:allowBackup="false"'))
if release:
    replace(manifest,r'android:label="Motorista Union"','android:label="Motorista Union" android:allowBackup="false"')
replace(manifest,r'<application','<uses-permission android:name="android.permission.INTERNET"/>\n    <application')
if not release:
    replace(gradle,r'applicationId\s*=\s*"[^"]+"','applicationId = "br.com.unionworld.motorista_union.pilot"')
else:
    # Signing key stays outside the repo. Never put passwords/keys in Gradle text.
    replace(gradle,r'buildTypes\s*\{','''signingConfigs {
        create("unionRelease") {
            storeFile = file(System.getenv("MOTORISTA_KEYSTORE_PATH"))
            storePassword = System.getenv("MOTORISTA_STORE_PASSWORD")
            keyAlias = System.getenv("MOTORISTA_KEY_ALIAS")
            keyPassword = System.getenv("MOTORISTA_KEY_PASSWORD")
        }
    }
    buildTypes {''')
    replace(gradle,r'signingConfig\s*=\s*signingConfigs.getByName\("debug"\)','signingConfig = signingConfigs.getByName("unionRelease")')
# Existing company icon, not a placeholder Flutter mark.
for icon in (app / "src/main/res").glob("mipmap-*/ic_launcher.png"):
    shutil.copyfile(repo / "public/favicon/android-chrome-192x192.png", icon)
source = (repo / "utils/supabase/info.tsx").read_text()
project = re.search(r'projectId\s*=\s*"([^"]+)"',source).group(1)
key = re.search(r'publicAnonKey\s*=\s*"([^"]+)"',source).group(1)
(root / "build-config.json").write_text(json.dumps({"SUPABASE_URL":f"https://{project}.supabase.co","SUPABASE_ANON_KEY":key}))
