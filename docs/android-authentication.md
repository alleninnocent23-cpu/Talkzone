# Android Firebase authentication setup

The Android app uses Firebase's native Google and phone authentication. Configure these once before building an APK:

1. In the Firebase project used by `firebase-applet-config.json`, register an Android app with package name `com.talkzone.app`. Enable Google and Phone in **Authentication → Sign-in method**.
2. Create a persistent Android signing keystore. Add its SHA-1 and SHA-256 fingerprints to the Android app in **Project settings → Your apps**. Download the updated `google-services.json`.
3. Add these repository Actions secrets:
   - `ANDROID_GOOGLE_SERVICES_JSON`: the full contents of the downloaded file.
   - `ANDROID_KEYSTORE_BASE64`: the keystore encoded as one base64 string.
   - `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`: the matching keystore credentials.
4. Run the **Build TalkZone Android APK** workflow. It signs the debug APK with this same keystore so its certificate matches the fingerprints registered in Firebase.

Do not commit the keystore or its passwords. The workflow rejects a Firebase config for a different project or Android package.
