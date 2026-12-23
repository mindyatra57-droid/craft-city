# Android shell

A single-activity WebView. The web build is bundled into `assets/www` by CI and served
through `WebViewAssetLoader` on `https://appassets.androidplatform.net`, which gives the
game a stable https origin: the save file (localStorage) behaves as it does in the
browser, survives app restarts, and the game runs with no network at all.

CI builds and publishes it on every push to `main`:

    .github/workflows/android.yml  ->  gradle assembleRelease  ->  release "apk-latest"

## Signing

Every build is signed with one pinned key, so a new APK installs over the previous one
and the player's city survives the update. The key is not in this repo:

- repository secrets: `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`
- a copy of the keystore is also kept in the vault as "Craft City release keystore"

Certificate SHA256: `4B:57:6C:CB:C6:4A:A6:70:60:93:2B:1A:C5:4B:23:41:65:18:80:59:7C:7C:75:8D:8A:C7:66:A6:B9:BB:0D:61`

If the secrets are ever lost, the app can no longer be updated in place: a new key means
the user has to uninstall first, which wipes the saved city.

## Notes

- `minSdk 23` (Android 6), `targetSdk 34`.
- The APK ships the game as it was at build time, so a game update needs a new build.
  The website always has the latest version.
- For a Play Store release, switch to an app bundle and a Play-managed key.
