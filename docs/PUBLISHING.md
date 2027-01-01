# Publishing

Three destinations: the source on GitHub, and the packaged extension in the Chrome Web Store and
on addons.mozilla.org. The first submission to each store is done by hand (sections 2 and 4); after
that merging a new version into `main` releases everything automatically (section 3).

Requirements below were checked against Google's documentation in December 2026; follow the
links for the current wording.

## 0. Before either

- [ ] Load `extension/` unpacked once and click through it on menuelounge.com: ratings,
      one "Order now" on a day you want to order anyway, the popup's weekday toggles,
      "Check now" and "Test notification", and one manual login with "Save and sign in automatically".
- [ ] `npm run verify && npm run test:e2e`
- [ ] `LICENSE` names Frederik Kriewitz as the copyright holder. If the extension was written
      at work or for an employer, check who the holder really is.

## 1. GitHub

The repository is <https://github.com/freddy36/better-hofmann-menuelounge>.

```sh
git init -b main
git add .
git commit -m "better Hofmann MenueLounge 3.7.0"
git remote add origin https://github.com/freddy36/better-hofmann-menuelounge.git
git push -u origin main
```

- [ ] Add a description and topics (`chrome-extension`, `manifest-v3`) on the repository page.
- [ ] Check that the **Actions** tab shows the CI run as green.
- [ ] Make the repository public when you are ready (Settings → General → Danger zone). The
      store listing links to the source, and the privacy policy needs a public URL:
      `https://github.com/freddy36/better-hofmann-menuelounge/blob/main/PRIVACY.md`.
- [ ] Optional: add `"homepage_url": "https://github.com/freddy36/better-hofmann-menuelounge"`
      to `extension/manifest.json`; it becomes the "website" link on `chrome://extensions`.

What is in the repository for this: `LICENSE` (MIT), `README.md`, `PRIVACY.md`,
`CHANGELOG.md`, CI (`.github/workflows/ci.yml`), the release workflow
(`.github/workflows/release.yml`) and monthly dependency updates (`.github/dependabot.yml`).

## 2. Chrome Web Store: the first submission

The store's API cannot create an item or fill in its listing, so the first version goes in
by hand. [Docs](https://developer.chrome.com/docs/webstore/using-api)

### 2.1 Account (once)

- [ ] Register at the [developer dashboard](https://chrome.google.com/webstore/devconsole):
      accept the agreement and pay the one-time registration fee (US$5 at the time of writing;
      the dashboard shows the amount).
      [Docs](https://developer.chrome.com/docs/webstore/register)
- [ ] Turn on 2-Step Verification for that Google account; it is required to publish or update.
      [Docs](https://developer.chrome.com/docs/webstore/program-policies/two-step-verification)
- [ ] Declare whether you are a **trader or non-trader** (EU Digital Services Act). Every
      developer has to; a trader's name, address and phone number are shown on the listing.
      [Docs](https://developer.chrome.com/docs/webstore/program-policies/trader-disclosure)
- [ ] Verify the contact e-mail address in the Account tab.

### 2.2 Package

- [ ] `npm run build` → upload `dist/better-hofmann-menuelounge-extension-v<version>.zip`
      (**Add new item**). The manifest must be at the top level of the zip; the build takes
      care of that. The same zip is attached to every GitHub release. For an upload by hand,
      first delete the line `"key"` from the manifest in the zip: the store refuses it.
- [ ] Once the item exists, put its public key into `extension/manifest.json` as `key`, in one
      line (dashboard → _Package_ tab → **View public key**). Copies installed by hand then have
      the same ID as the version in the store and sync with it. The key is public and stays the
      same for all versions.
      [Docs](https://developer.chrome.com/docs/extensions/reference/manifest/key)

Things the store checks in the package, all handled in this repository and guarded by
`npm run check`:

- Manifest V3, no remotely hosted code
- `description` at most 132 characters
  ([docs](https://developer.chrome.com/docs/extensions/reference/manifest/description))
- a 128×128 icon in the zip

### 2.3 Store listing tab

- [ ] **Description** (German and English): texts in [`store/listing.md`](store/listing.md).
- [ ] **Category** and **language**: e.g. _Workflow & Planning_, German.
- [ ] **Graphics**
      ([docs](https://developer.chrome.com/docs/webstore/images)):
  - store icon 128×128: `extension/icons/icon128.png`
  - at least one screenshot, 1280×800 or 640×400 (up to five):
    `store/screenshot-1-katalog-1280x800.png` (German) and
    `store/screenshot-1-catalog-en-1280x800.png` (English) are a start. Take more yourself
    (order history with ratings, the popup). Screenshots show the site's own content and your
    account: hide your name and canteen, as done in the provided ones.
  - small promo tile 440×280: `store/promo-small-440x280.png` (German) or
    `store/promo-small-440x280-en.png` (English)
- [ ] **Privacy policy URL** (see section 1) and a support link (the GitHub issues page).

### 2.4 Privacy practices tab

Texts to paste are in [`store/listing.md`](store/listing.md).
[Docs](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)

- [ ] **Single purpose** description.
- [ ] **Permission justifications**: `alarms`, `notifications`, `storage`, host permission
      `https://menuelounge.com/*`.
- [ ] **Remote code**: "No, I am not using remote code".
- [ ] **Data usage**: tick _Authentication information_ (the optional stored login) and
      _Website content_ (order history and product names are read); nothing is sold or
      transferred; certify the three Limited Use statements.

### 2.5 Distribution tab

- [ ] **Visibility**
      ([docs](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution)):
  - _Public_: listed and searchable.
  - _Unlisted_: no listing, anyone with the link can install. A good fit for "my
    colleagues who use the same canteen".
  - _Private_: only trusted testers or a Google Group. Useful for a first round.

  All three go through the same review. Releases made through the API keep whatever is set
  here.

- [ ] **Regions**: Germany (or all).

### 2.6 Submit

- [ ] **Test instructions** (field on the submission page): reviewers have no menuelounge.com
      account. Say so, and describe what is visible without one (text in `store/listing.md`).
- [ ] Submit for review. Most submissions are reviewed within a few days, but it can take
      longer; if it is still pending after three weeks, contact support.
      [Docs](https://developer.chrome.com/docs/webstore/review-process)
- [ ] After approval: put the store link into `README.md`.

## 3. Automatic releases

### 3.1 What a release does

```sh
npm version minor --no-git-tag-version   # or: patch, major, 4.0.0
# Describe the release in CHANGELOG.md under "## 4.0.0 – <date>", commit, open a pull request.
```

`npm version` raises the version in `package.json` and in the extension. Every
commit on `main`, so every merge, starts
[`release.yml`](../.github/workflows/release.yml):

1. **Check and package** ([`package.yml`](../.github/workflows/package.yml), shared with CI):
   lint, consistency check, unit tests, build of the two packages, and the end-to-end tests of
   exactly these in Chrome and Firefox.
2. **GitHub release**: a version without a release yet becomes release `vX.Y.Z`, with the
   version's section of `CHANGELOG.md` as notes. Any other commit becomes a pre-release
   `vX.Y.Z-build.N` with notes generated by GitHub. The workflow creates the tag itself.
3. **Chrome Web Store**: the package for Chrome, without the `key` in its manifest, is uploaded
   and submitted for review with
   [`scripts/publish-chrome-web-store.mjs`](../scripts/publish-chrome-web-store.mjs). It goes
   live when the review has passed. Only a new version gets this far, and the job is skipped
   until the set-up below is done.
4. **addons.mozilla.org**, at the same time as 3 and under the same conditions: the package for
   Firefox is submitted with
   [`scripts/publish-firefox-add-ons.mjs`](../scripts/publish-firefox-add-ons.mjs), together with
   the notes for reviewers from [`store/listing-firefox.md`](store/listing-firefox.md). Its set-up
   is in section 4.2.

Running the workflow again for the same commit or tag is harmless: the release files are replaced,
and the store steps do nothing if that version is already live or waiting for review.

What stays manual: the first submission to each store and the store listings (texts, screenshots),
and for Chrome also the privacy practices form and the visibility. If a release changes what
happens to the user's data, update the texts in both stores before merging it, so that the review
sees both. Review times are the same as for a manual submission.

### 3.2 One-time set-up: access to the Chrome Web Store

The [Chrome Web Store API](https://developer.chrome.com/docs/webstore/api) has no API key. It
accepts a Google Cloud **service account** that you add to your publisher account.
[Docs](https://developer.chrome.com/docs/webstore/service-accounts)

- [ ] In the [Google Cloud console](https://console.cloud.google.com): create a project (or
      pick one), search for **Chrome Web Store API** and enable it.
- [ ] **IAM & Admin → Service Accounts → Create service account**, e.g. `cws-publisher`. It
      needs no roles. Note its e-mail address
      (`cws-publisher@<project>.iam.gserviceaccount.com`).
- [ ] In the [developer dashboard](https://chrome.google.com/webstore/devconsole), on the
      **Account** page (some versions of the dashboard call it _Publisher → Settings_): add
      that e-mail address as the service account. A publisher can have one. The same page
      shows your **publisher ID**.
- [ ] Find the item's **ID**: the 32 letters in its store URL, also shown on the item's
      _Package_ tab in the dashboard and, thanks to the `key`, for an unpacked copy on
      `chrome://extensions`.

Then give the repository a way to sign in as that service account. Pick one.

**Option A: a key file (five minutes).**

- [ ] In the service account: **Keys → Add key → Create new key → JSON**. A file is downloaded.
- [ ] Store its whole content as the repository secret `CWS_SERVICE_ACCOUNT_KEY`
      (`gh secret set CWS_SERVICE_ACCOUNT_KEY < key.json`), then delete the file.

The key does not expire. Anyone who has it can upload new versions of your extension, so
keep it nowhere else, and delete it in the Cloud console if it may have leaked. If your
Google Cloud organisation forbids key files, use option B.

**Option B: no key at all (Workload Identity Federation).** Google Cloud trusts tokens that
GitHub issues to this repository's workflow runs. Paste this into
[Cloud Shell](https://shell.cloud.google.com) after setting the project ID. The commands
follow the guide of
[google-github-actions/auth](https://github.com/google-github-actions/auth#indirect-wif);
they have not been run as part of this project.

```sh
PROJECT_ID="<your-project-id>"
REPO="freddy36/better-hofmann-menuelounge"
SERVICE_ACCOUNT="cws-publisher@$PROJECT_ID.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID"
gcloud services enable chromewebstore.googleapis.com iam.googleapis.com \
  iamcredentials.googleapis.com sts.googleapis.com

gcloud iam workload-identity-pools create "github" \
  --location="global" --display-name="GitHub Actions"
POOL=$(gcloud iam workload-identity-pools describe "github" \
  --location="global" --format="value(name)")

# Only workflow runs of this one repository are let in.
gcloud iam workload-identity-pools providers create-oidc "release" \
  --location="global" --workload-identity-pool="github" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" \
  --attribute-condition="assertion.repository == '$REPO'"

gcloud iam service-accounts add-iam-policy-binding "$SERVICE_ACCOUNT" \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/$POOL/attribute.repository/$REPO"

echo "CWS_SERVICE_ACCOUNT            = $SERVICE_ACCOUNT"
echo "GCP_WORKLOAD_IDENTITY_PROVIDER = $(gcloud iam workload-identity-pools providers \
  describe "release" --location="global" --workload-identity-pool="github" \
  --format="value(name)")"
```

- [ ] Store the two printed values as repository variables of the same names.

### 3.3 One-time set-up: the repository

Under **Settings → Secrets and variables → Actions**, as _repository_ variables and secrets
(the workflow decides whether to run the store job before an environment is loaded):

| Kind     | Name                             | Value                                                       | Needed for |
| -------- | -------------------------------- | ----------------------------------------------------------- | ---------- |
| variable | `CWS_EXTENSION_ID`               | the item's 32-letter ID; its presence switches the job on   | always     |
| variable | `CWS_PUBLISHER_ID`               | the publisher ID from the dashboard's Account page          | always     |
| secret   | `CWS_SERVICE_ACCOUNT_KEY`        | content of the JSON key file                                | option A   |
| variable | `CWS_SERVICE_ACCOUNT`            | e-mail address of the service account                       | option B   |
| variable | `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/…/workloadIdentityPools/github/providers/release` | option B   |
| variable | `CWS_ACTION`                     | `upload` to stop after the upload and submit by hand        | optional   |
| variable | `CWS_PUBLISH_TYPE`               | `STAGED_PUBLISH` to publish by hand after the review        | optional   |

```sh
gh variable set CWS_EXTENSION_ID --body "mpipmnkegcflcloghegikkalpeobnbpl"
gh variable set CWS_PUBLISHER_ID --body "<publisher id>"
```

- [ ] **Test it without uploading anything:** Actions → _Release_ → _Run workflow_, enter an
      existing tag and choose `status`. The job prints what the store has published and what
      is waiting for review, or says what is wrong with the access.

The same check works from your own machine: `npm run store:status` with the variables above
in the environment, and `npm run store:publish` uploads `dist/…zip` of the current version.

### 3.4 Good to know

- The store jobs install nothing from npm: each runs one script with Node's built-in modules,
  so no third-party code runs next to the store credentials. The GitHub Actions used are
  pinned to exact commits and updated by Dependabot.
- To require a manual approval before each upload, add `environment: chrome-web-store` to
  the `chrome-web-store` job and give that environment "Required reviewers" (environments
  need a public repository or a paid plan).
- A version number can be used once. If a release fails in review, fix it and release the
  next patch version.
- Messages of the Chrome Web Store job and what they mean:

  | Message                                         | Usual reason                                                                    |
  | ----------------------------------------------- | ------------------------------------------------------------------------------- |
  | `HTTP 403 PERMISSION_DENIED`                    | service account not added on the dashboard's Account page, or API not enabled   |
  | `HTTP 404 NOT_FOUND`                            | wrong publisher or item ID, or the item was never created in the dashboard      |
  | `Google did not accept the service account key` | key deleted or service account disabled; create a new key                       |
  | `The upload was refused: HTTP 400 …`            | the store's own reason follows, e.g. a version that is not higher than the last |
  | `… already has version X; version Y is older`   | an old tag was released again                                                   |

## 4. Firefox (addons.mozilla.org)

Firefox only installs extensions that Mozilla has signed, which happens with every upload. The
build makes the package for it, `dist/better-hofmann-menuelounge-firefox-v<version>.zip`, and every
GitHub release has it, too.

### 4.1 First submission, by hand

[Docs](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/)

- [ ] Sign in to the [Developer Hub](https://addons.mozilla.org/developers/) with a Mozilla account
      and click **Submit a New Add-on**.
- [ ] Choose **On this site** to be listed, or **On your own** to get a signed file back that you
      hand out yourself.
- [ ] Upload the zip. Mozilla's checker (`npx addons-linter <zip>`) finds no errors or warnings.
- [ ] Source code: **No**. Nothing in the package is minified, bundled or generated, except for the
      manifest.
- [ ] Listing: everything to paste is in [`store/listing-firefox.md`](store/listing-firefox.md).
      The notes for reviewers point to this repository, so push the source first.

Worth knowing:

- The ID `better-hofmann-menuelounge@kriewitz.eu` (`scripts/lib/firefox-manifest.mjs`) can never
  change once the first version has been uploaded. Sync and the automatic upload depend on it.
- The manifest says that the extension collects no data (`data_collection_permissions`), because
  nothing goes to the developer or to third parties. A stored login is only sent to the site it
  belongs to, and the extension asks before storing it. Mozilla's rules do not mention this case,
  so a reviewer may see it differently.

### 4.2 One-time set-up: automatic upload of later versions

- [ ] Create [API credentials](https://addons.mozilla.org/developers/addon/api/key/) with the
      Mozilla account that the extension belongs to. It needs two-factor authentication. The
      first time, Mozilla sends a link by e-mail; after that, **Generate new credentials** shows a
      _JWT issuer_ and a _JWT secret_, the secret only once.
- [ ] Store them in the repository under **Settings → Secrets and variables → Actions**:

  | Kind     | Name             | Value                                            |
  | -------- | ---------------- | ------------------------------------------------ |
  | variable | `AMO_API_KEY`    | the JWT issuer; its presence switches the job on |
  | secret   | `AMO_API_SECRET` | the JWT secret                                   |

- [ ] **Test it without uploading anything:** Actions → _Release_ → _Run workflow_, enter an
      existing tag and choose `status`.

Anyone who has the secret can upload new versions of your extension. If it may have leaked, revoke
it on the page where you created it.

The [API](https://mozilla.github.io/addons-server/topics/api/addons.html) is not frozen, so the job
may need a change one day. The script is tested against a stand-in that follows the reference and
the source of Mozilla's server.

## 5. Risks to decide on before going public

These are judgement calls rather than technical gaps.

1. **Third-party names.** "Hofmann" and "MenueLounge" are other companies' brands. Store
   policy forbids suggesting that a product is made or endorsed by someone else, and
   listings that may infringe a trademark can be limited or taken down, especially after
   a complaint.
   [Policy](https://developer.chrome.com/docs/webstore/program-policies/policies)
   The description, popup and consent dialog already say "inoffiziell". Consider a name
   that makes it obvious at first sight, e.g. _"Bestellhelfer für MenueLounge
   (inoffiziell)"_, and do not use the company's logo in icons or promo images.
2. **The site operator.** Auto-login and one-click ordering automate a site you do not run.
   Check its terms of use, or simply ask the operator; an _Unlisted_ listing keeps the
   audience small in the meantime.
3. **Stored passwords.** The store's user-data rules treat logins as sensitive data: a
   privacy policy, a clear in-product consent, encryption at rest and no public disclosure.
   [FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
   Since 3.6.0 the extension does all of that (3.5.4 stored the password as plain text). If
   review still objects, the fallback is to drop the stored login and rely on the site's own
   "angemeldet bleiben" plus the browser's password manager.
4. **One-click ordering spends money.** Say so plainly in the listing (the provided text
   does), so nobody is surprised.
5. **Automatic publishing.** With section 3 in place, whoever can get a new version
   into `main` can ship it to every user. Keep the list of collaborators short and protect
   the branch (Settings → Rules → Rulesets, target _branches_ `main`).
