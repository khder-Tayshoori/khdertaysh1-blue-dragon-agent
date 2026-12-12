# Blue Dragon Mobile release review

The pull request prepares candidates only. Production signing, account access, public hosting and store submission remain under the publisher's control. No upload runs on this workflow.

## Package inventory

| File | Purpose |
| --- | --- |
| Blue-Dragon-Mobile-preview.apk | Direct testing, separate package dev.bluedragon.mobile.preview |
| Blue-Dragon-Mobile-unsigned.apk | Sign locally for direct APK stores |
| Blue-Dragon-Mobile-unsigned.aab | Sign with the Play upload key for Google Play |
| SHA256SUMS.txt | Check each file after downloading and compare its fingerprint with the trusted build |
| store/icon.png and store/feature.png | 512 × 512 icon and 1024 × 500 feature artwork rendered by the catalog build |
| store/screenshots | Clean offline emulator with a dedicated catalog app ID and sample data |
| listing-ar.md and listing-en.md | Copy for the store and guidance for a reviewer |
| privacy.md | Draft notice for in-app and public use |

## Decisions before signing

- Confirm the unique package identifier `dev.bluedragon.mobile`, version 1.0.0 and version code 1. Increment the code for every update. Check the name and artwork rights. The launcher uses the existing repository asset `assets/dragon-head.webp`.
- Confirm the publisher identity and contact channel. Host the final privacy notice on a stable public URL under your control. Check provider terms, any payments, permitted users and the intended countries. Confirm the scope of your individual Composio configurations. Avoid sharing a broker project key as an application default.
- Review the Google Play [AI-generated content policy](https://support.google.com/googleplay/android-developer/answer/13985936) and content safeguards for each available provider. Activate in-app reporting, test delivery and set up moderation before public AI distribution. The unconfigured draft offers a GitHub issue link. It does not deliver in-app reports to a production service.
- For the included report receiver, configure a private Cloudflare Workers KV binding named `REPORTS`, a protected developer dashboard, rate limits, a TLS host and a 30-day retention policy. Use `mobile/feedback/worker.mjs` as the handler. It accepts a tiny JSON POST and has no public read route. The developer must monitor the reports and apply safety corrections. Check infrastructure logging and redaction. No service is provisioned by this draft.
- Rebuild using `-PdragonFeedbackUrl=https://YOUR-HOST/report` on the Gradle command and run `bash mobile/verify.sh` again. The endpoint is public configuration. Never put secrets in it. Review the host, privacy text and data handling together. Confirm a category and synthetic message arrive without conversation content. Check offline error handling.
- Fill the [Google Play Data safety form](https://support.google.com/googleplay/android-developer/answer/10787469) based on the final build and provider contracts. Review messages, code or documents, voice services, account identifiers, service actions, notifications and optional reports. The default local experience works without a developer account. OAuth and model services have their own accounts.
- Verify microphone denial, on-device speech language support, interrupt, picture review and keyboard fallback on physical ARM64 phones. Test linked service sign-in, read, draft creation and revocation with dedicated test accounts. Test fresh install, upgrade, process death, dataset reset, small screens, offline use, 16 KiB page sizes, accessibility and Arabic input. Keep private data out of store media.

## Distribution

Use [Android's signing guide](https://developer.android.com/studio/publish/app-signing) before choosing the first production identity. Preserve backups of the signing keys and certificate fingerprints away from the project. Use `bash mobile/sign.sh apk /private/app.jks ALIAS` or `bash mobile/sign.sh aab /private/upload.jks ALIAS` in the checkout. In an extracted archive run `bash sign.sh` with the same arguments. Review the certificate printed by the signing tools and verify it against your own records. Never use a preview key for production.

- [Uptodown](https://support.uptodown.com/hc/en-us/articles/360053260491-How-to-publish-an-app-on-Uptodown) accepts an APK. Provide the owner-signed APK, description, contact, original branding and real screenshots. Explain offline functionality and which services are optional. Publication depends on editorial review.
- [Google Play](https://developer.android.com/guide/app-bundle) requires an AAB for new apps. Use Play App Signing, provide policy declarations and contact details, and meet the testing and verification requirements shown in your Play Console.
- [Galaxy Store](https://seller.samsungapps.com/) requires a seller account and its own review. Verify device coverage, supported locations and signing settings with the seller console.

The app targets Android 16 (API 36). The candidate supports arm64-v8a and x86_64 from Android 8 (API 26). Before distribution review the current Android developer verification and store rules for each location. This checklist does not assert acceptance or grant publication permission.
