# Permanent owner release signing

The owner approved a new permanent release certificate because the old preview's ephemeral debug keystore was unavailable. The private PKCS#12 key and credentials are backed up privately outside this repository. Never commit that backup or publish it with an APK.

Certificate alias: `aznime-release`

Current certificate (rotated 2026-12-15, the earlier key below was lost):

SHA-1: `39:9A:F8:DB:35:28:E1:05:9B:5B:C8:93:51:08:56:F8:57:2B:04:8B`

SHA-256: `CE:DE:A4:87:51:20:70:15:7C:A7:7E:C7:27:B6:82:28:3D:66:FE:98:EF:82:6D:0C:D6:84:B3:46:64:2A:81:BD`

Retired certificate (1.0.2 and 1.0.3, private key no longer available):

SHA-1: `F3:C9:E4:F0:C6:3C:89:69:B1:1A:B4:51:98:DB:3D:FD:3B:C3:EB:C2`

SHA-256: `71:35:3A:23:C5:D4:69:C1:87:FB:D1:25:B5:EF:0D:3B:23:CD:8A:96:53:68:81:F5:06:A2:F5:7B:B5:1F:CA:FC`

Add this SHA-1 to Firebase project `jawcy-75c8b`, Android app `com.aznime.app`. Retain the previous preview fingerprint while existing installations sync their history. Verify Google login on a build signed by the new certificate.

Android cannot install a new certificate over the old preview with the same package name. The app does not delete or uninstall the older installation. Sync and verify existing history before the owner manually replaces it. A version-code increase alone cannot solve a signing mismatch.

Configure these existing GitHub Actions secrets privately before publishing an `android-v*` tag:

- `AZNIME_KEYSTORE_BASE64`: base64 of the private PKCS#12 file.
- `AZNIME_KEYSTORE_PASSWORD`: backup's store password.
- `AZNIME_KEY_ALIAS`: `aznime-release`.
- `AZNIME_KEY_PASSWORD`: backup's key password.

Local release builds require the equivalent `AZNIME_KEYSTORE_FILE`, `AZNIME_KEYSTORE_PASSWORD`, `AZNIME_KEY_ALIAS`, `AZNIME_KEY_PASSWORD` environment variables. Both release and preview use the permanent signing configuration when present. They no longer fall back to debug signing. Without owner signing variables a release remains unsigned and must not be distributed as an update.
