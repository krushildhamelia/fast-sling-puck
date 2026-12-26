# Releasing Fast Sling Puck 3D

See also: [README.md](./README.md) and [COMPLIANCE_AND_MONETIZATION.md](./COMPLIANCE_AND_MONETIZATION.md).

## Everyday Development Workflow

```bash
# 1. Create a feature branch (optional for solo work)
git checkout -b feat/new-board-theme

# 2. Verify physics & production build
npm run test:physics
npm run build

# 3. Commit with a clear prefix (feat:, fix:, chore:, docs:, perf:)
git add -A
git commit -m "feat: add new wooden board finish"
git push origin main
```

Every push to `main` automatically runs `.github/workflows/pages.yml` to test, build, and publish the live web app on GitHub Pages.

## Local Android Sync

```bash
npm run build
npx cap sync android
# Optional: open in Android Studio
npx cap open android
```

## Building an Android APK Manually (GitHub Actions)

From the GitHub **Actions** tab, select **Build Android APK → Run workflow**, or via CLI:

```bash
gh workflow run build-apk.yml -f release_type=debug -f create_release=true
```

When the 4 signing secrets are **not** configured, the workflow automatically builds an installable **debug APK** and attaches it to the release so CI works out of the box.

## Version Bump & Release Flow

1. Go to **Actions → Bump Version & Release → Run workflow**.
2. Choose `patch`, `minor`, or `major` and `release_type` (`debug` or `release`).
3. The workflow runs `npm version`, increments `versionCode` and `versionName` in `android/app/build.gradle`, commits `chore(release): vX.Y.Z`, tags `vX.Y.Z`, pushes `main --follow-tags`, creates the GitHub Release, and chains `build-apk.yml`.

```bash
gh workflow run bump-and-release.yml -f bump=patch -f build_apk=true -f release_type=debug
```

## Signing Release Builds (Keystore Setup)

Generate an upload keystore **once** and store it safely outside git:

```bash
keytool -genkey -v -keystore fast-sling-puck.keystore -alias fsp-key -keyalg RSA -keysize 2048 -validity 10000
base64 -w 0 fast-sling-puck.keystore > keystore.b64
```

Add these 4 repository secrets under **Settings → Secrets and variables → Actions**:
- `ANDROID_KEYSTORE_BASE64` — contents of `keystore.b64`
- `ANDROID_KEYSTORE_PASSWORD` — keystore password
- `ANDROID_KEY_ALIAS` — `fsp-key`
- `ANDROID_KEY_PASSWORD` — key password

> Never commit `*.keystore`, `*.jks`, or `keystore.b64`. They are excluded in `.gitignore`.

## Google Play Store Checklist

- Set `GAME_CONFIG.adminSandboxAllowed = false` in `src/game/config.js` before production submission.
- Build a signed `.aab` (`./gradlew bundleRelease`) inside Android Studio or CI.
- Supply final launcher icons, adaptive splash screens, feature graphic, and hosted Privacy Policy URL.
- Complete Play Console **Ads**, **Content rating (IARC)**, **Target audience**, and **Data safety** declarations.
- Run internal testing track verification on physical Android phones & tablets.

## Troubleshooting

- **Push rejected due to branch protection:** push to a feature branch and merge via PR.
- **`npm ci` fails in CI:** run `npm install` locally and commit the updated `package-lock.json`.
- **Signature mismatch installing APK over an older build:** uninstall the previous debug/release APK from the device before installing one signed with a different key.
- **GitHub Actions SDK mismatch:** keep `platforms;android-XX` and `build-tools;XX.0.0` in `build-apk.yml` matched to `compileSdkVersion` inside `android/variables.gradle`.
