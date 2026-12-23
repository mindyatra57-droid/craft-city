# Android shell

A single-activity WebView that loads the hosted game, with DOM storage on so the save
file works the same as in the browser. There is no Android build on the machine that
writes this repo, so CI builds it:

    .github/workflows/android.yml  ->  gradle assembleDebug  ->  release "apk-latest"

The APK is a debug build (signed with the debug key, fine to sideload, not for the Play
Store). If it should keep working offline, bundle the web build into
`app/src/main/assets/` and load it with `WebViewAssetLoader` instead of the remote URL.
