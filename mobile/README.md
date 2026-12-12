# Blue Dragon Mobile

An Android application for personal planning and small, reviewable coding tasks. This folder contains the standalone app. The separate [Companion](../docs/STUDIO.md) continues to support an external Studio process.

## تجربة النسخة على أندرويد

من فحص **Blue Dragon Mobile** على المسودة، نزّل حزمة الاختبار من قسم **Artifacts** بعد تسجيل الدخول إلى GitHub. فك الضغط وافتح `Blue-Dragon-Mobile-preview.apk`. راجع بصمة الملف قبل تثبيته. هذه نسخة تجربة منفصلة عن الإصدار العام.

- اضغط **افتح الاستوديو**. تبدأ صفحة المهام دون إنشاء حساب. جرّب إضافة «اجتماع بكرا ١٤:٣٠» واحفظه.
- من **Files** اختر **Example** أو **Import text** ثم **Compare with disk** و**Review and apply**. راجع التغيير ووافق عليه. الملفات محفوظة في مساحة التطبيق الخاصة. احتفظ بنسخة خارجية قبل إزالة التطبيق.
- من **إعدادات النموذج** اختر مزوّدك. جرّب **Kilo** إن توفّر لديك، أو أدخل معرّف النموذج ومفتاحك الخاص لدى **OpenAI** أو **OpenRouter**. قبل الإرسال تأكّد من النص ومحتوى الملفات. يختلف توفر الخدمة حسب المزوّد والمنطقة.
- اختر **احكِ مع دراغن** ثم اللغة والصوت. وافق على الميكروفون عند الحاجة. الأوامر المحلية مثل «شو عندي اليوم؟» تعمل دون توليد. للإجابات المفتوحة استخدم مزوّداً متصلاً أو محرّك نماذج محلياً متوافقاً.
- للربط افتح **الحسابات المرتبطة**. أدخل إعدادات مشروعك في Composio ثم افتح **Apps** في الوضع المتصل. اختر خدمة وسجّل الدخول في متصفح النظام. لا تضع كلمات مرور البريد في التطبيق. افصل الخدمات قبل حذف الإعدادات.

## Install and use

The app embeds the Rust workspace as a shared library and loads packaged Studio resources in an isolated WebView. The JNI interface accepts typed Studio operations and restricts project selection to private app directories. A user cannot pass the engine a workspace path through the web UI. Text prompts cannot start a shell, invoke the command-line tool loop or drive a browser. Model proposals enter editable drafts. Inspect the diff, approve file changes and run project tests in your normal environment.

Android 8.0 or later on ARM64 or x86_64 is required. Use an up-to-date Android System WebView. Voice quality depends on installed language packs. Offline speech recognition requires Android 12 or newer and an installed on-device recognizer. The app includes no model weights. Local AI, image interpretation and semantic search need a separately installed compatible Ollama runtime on the same phone. Local project editing, tasks, keyboard input, keyword search and the planner have no such dependency. The Android app needs no Termux installation, port forwarding or developer mode.

**Home** manages projects, AI providers, connection settings, privacy, feedback and local data deletion. The main navigation and tools in Studio use English, with RTL input and Arabic task parsing. **Changes** accepts up to four files, 4 KiB per version and 16 KiB combined. Imports stage a new short text file. For existing files use **Files**. **Export text** writes a copy using Android's document picker. There is no shared-storage permission. Remember to save before leaving Studio. The preview uses a separate app ID and temporary signing key. Updating an unrelated preview build may require uninstalling it and losing its local data.

Settings use Android Keystore and AES-GCM. Neither a shared AI key nor a developer's connection key is included. Each installation needs its own broker setup for linked services. See [supported operations and consent flow](../docs/PERSONAL.md#link-a-service). On Mobile use Home's settings instead of creating configuration files. External writes are off by default. Optional writes require a second explicit review. Service access, quotas and OAuth availability must be tested with accounts controlled by the operator.

## Build on Linux

Prerequisites include JDK 17, Gradle 8.13, Android SDK platform 36, SDK Build Tools 36, a current Android NDK (r28 or newer recommended), stable Rust, Python 3 and a checkout containing all repository assets. Set `ANDROID_HOME` and `ANDROID_NDK_HOME` to installed locations. From the repository root, run

```sh
rustup target add aarch64-linux-android x86_64-linux-android
bash mobile/native.sh arm64-v8a x86_64
gradle --no-daemon -p mobile :app:assembleDebug :app:assembleCatalog :app:assembleRelease :app:bundleRelease
bash mobile/verify.sh
node --test scripts/test_studio.cjs mobile/feedback/test.mjs
```

The Android build compiles the locked Rust source into `libdragon_studio.so`. It sets a 16 KiB ELF alignment, verifies load segments and checks the APK's packaged library alignment. The glue library uses UTF-8 byte arrays. Release settings prohibit cleartext WebView networking. The dedicated catalog build exists only for screenshots with synthetic data in a fresh emulator. Never enter a real key or connect a personal service in the catalog build. The public and test APKs use screen protection.

The pull request workflow builds candidates and tests offline launch, navigation and restart on a disposable emulator. These are time-limited GitHub Actions artifacts. They do not create a GitHub Release or upload anything to an app store.

## Prepare an owner-signed release

Use [the release checklist](store/release-checklist.md). Ensure you control all keys. Do not send a signing password, keystore, API key or service credential in chat. The unsigned files cannot be installed on a device. The preview is for testing and cannot be upgraded to production in place.

The following commands are interactive and operate only on local files. Run them from a trusted build host with `mobile/candidates` from the verified workflow or local build. Supply only the keystore path and alias on the command line. For stores requiring a directly signed APK, use the Android app signing key. For a Play App Bundle use the Play upload key. Keep the signing strategy consistent across stores when required.

```sh
bash mobile/sign.sh apk /absolute/private/path/app-signing.jks mobile
bash mobile/sign.sh aab /absolute/private/path/play-upload.jks upload
```

If no key exists, create it in a private directory outside this checkout using Android Studio's signing wizard or `keytool -genkeypair` on a trusted computer. Retain offline backups and the public signing certificate fingerprint. The test workflow uses ephemeral throwaway keys for a signing rehearsal. It never exports them. No globally trusted signing identity is supplied by this repository.
