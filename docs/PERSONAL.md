# Talk and Apps in Blue Dragon Studio

These features are on the draft branch. Build the current checkout before testing. Use a private device and a trusted workspace. The personal pages are part of Studio. The terminal, the regular GUI and earlier releases do not expose these pages.

## البدء على الهاتف

شغّل نسخة المسودة من داخل Termux وافتح العنوان الخاص على نفس الهاتف بمتصفحك أو بتطبيق Companion المبني من نفس الفرع. لا تشارك العنوان. افتح **Talk** واختر اللغة والصوت واضغط **Start talking**. لتسمع الرد وتكمل الحوار فعّل خيار الاستماع بعد كل جواب. زر **Interrupt** يقطع الصوت، وزر **End** ينهي الجلسة الصوتية. لحذف النص الظاهر اضغط **Clear conversation**.

جرّب «شو عندي اليوم؟» أو «ذكّرني بكرا ١٤:٣٠ اجتماع». راجع الموعد واحفظه في **Today**. عبارة «افتح البريد» تنقلك لشاشة المراجعة بعد إعداد الخدمة. ربط الحسابات يحتاج إعداداً منفصلاً ثم موافقة مالك الحساب عند مزوّد الخدمة. لا تضع كلمات السر أو مفاتيح الربط في المحادثة.

## Start a session

```sh
cargo build --locked --release
./target/release/blue-dragon studio --no-open
```

Use **Talk** for conversation and **Apps** for service requests. In an online session the chosen provider receives your message and recent conversation when you press **Ask** or finish a spoken question. Your system or browser speech service may process audio and spoken replies remotely. Studio never needs a provider password in chat. Keep the private loopback URL to yourself.

For local generation, use a trusted Ollama runtime on this device with an installed local model. Review the runtime's own network settings and model provenance. Run the following command and enter the installed model name in **Talk**.

```sh
./target/release/blue-dragon studio --offline --no-open
```

Local mode disables account requests. Studio sends inference requests only to loopback, disallows redirects and proxies for local inference, and rejects model names containing `cloud`. The browser or Android speech engine must offer local recognition. If local recognition or synthesis is unavailable, use typing or read the answer. A local runtime is a separate process. Ensure it also stays offline when required.

### Voice and review

- Select Arabic (Syrian, Egyptian or Saudi locale), English, German or French. Actual language models, pronunciation and offline support depend on the installed voices. Companion uses the native recognizer and text-to-speech engine. Local speech recognition requires Android 12 or newer plus a suitable on-device recognition service. The browser uses its speech APIs where available.
- Start a turn with **Start talking**. Grant microphone access only if you want to speak. **Listen again** alternates listening and playback. Use **Interrupt** to speak again. No background wake word or continuous full-duplex call runs. Going to another page or hiding Studio stops the current voice session. End stops local playback and listening. A request that reached the provider may still finish.
- A spoken turn sends its transcript immediately. Use the text box to review sensitive content before submitting. Speech playback reads up to 12,000 characters. **Clear conversation** resets the visible chat, draft and picture in the tab. It cannot retract previously submitted data. Clear memory and document selections separately.
- Talk has no agent tools, code context or access to connected accounts. It keeps recent text pairs in the tab, with at most 15 messages per request and a byte limit. Agent history and Studio transfers omit Talk. A provider can retain the content you send under its own policies.
- Say **my day**, **open mail**, **calendar**, **end call** or **remind me tomorrow 14:30 project review**. A reminder becomes a task draft. Review the parsed day and time before saving. Account shortcuts open a form. A voice response cannot approve actions.

### Memory, daily work and pictures

- **My personal memory** stores up to 8 KiB of notes and reusable prompts in the local data home. Use **Pin answer**, review the edited note and save. **Add to message** copies notes into a draft. To save a reusable prompt, give it a name, include `{{input}}` where the current draft belongs, and save it. Selecting a prompt produces editable text. Remove its `@prompt` line and save to delete one. **Erase** clears saved notes and prompts. Keep confidential data out of this plaintext file.
- **My day** reads this workspace's Today board. With morning checks enabled, the open tab checks once a minute, prepares the daily plan after the chosen time, and flags fixed appointments within ten minutes. Desktop notifications need permission and can display task names. Background suspension may delay alerts. For reminders outside Studio export an ICS file from **Today**. The tab does not poll external mail or calendars.
- **Meeting notes** and **Content brief** create editable prompts. Add the notes, a transcript or other selected text and press **Ask**. Use **To tasks** to review a checklist. **To email draft** opens a Gmail draft form if enabled. Review the fields and recipient.
- Local mode accepts one image from a file or camera picker. Companion also offers a one-shot camera thumbnail through the system camera. Browsers supporting screen capture can grab one frame and stop sharing. Drag a box to mark a region. Use **Remove** to discard it or **Ask** to send the visible frame once to a local vision model. There is no continuous camera stream. Screen sharing can be unavailable on mobile.

### Local document search

Select up to 20 TXT, Markdown, CSV or `.bdnotes` files, 2 MB combined. Search words locally, inspect the source label and choose **Add excerpt**. Pressing **Ask** sends the selected text with your message. Clear the document list to release the in-tab index. Clear drafts and conversation separately if you already added text.

**Match by meaning** requires offline Studio and an installed embedding model. It submits the query and up to 32 excerpts (64 KB total) to the local [Ollama embedding endpoint](https://docs.ollama.com/api/embed). It ranks by cosine similarity and keeps the top five results. Vectors are discarded after the request. Keywords work without a model.

To prepare an optional index from trusted PDF, DOCX or XLSX files, use a Python environment on your own device.

```sh
python3 -m pip install pypdf python-docx openpyxl
python3 scripts/prepare_documents.py minutes.docx plan.xlsx report.pdf -o meeting.bdnotes
```

Choose a fresh output path outside your repository. An index contains extracted plaintext including file names, page, paragraph or row labels. Review it before sharing. The importer skips hidden worksheets, reads cached spreadsheet results and does not run macros or OCR. Hidden rows and columns in a visible sheet may still be included. Keep this input limited to documents you trust.

## Link a service

**Apps** uses an optional external [Composio connection broker](https://docs.composio.dev/docs/authentication/manually-authenticating). You need a Composio project and a compatible auth configuration for each enabled toolkit. Provider scopes, permitted users, fees and production approval depend on your project and the service. Start with minimal read scopes and a test account.

1. Choose a dedicated, private Blue Dragon data home per user. One local profile supports one linked account per toolkit across projects. Anyone with access to the Studio session can operate that profile. Keep the service on loopback. Never share the data home, expose it as a project, or use this as a multi-user hosted service.
2. Create a private JSON file named `.env.blue-dragon-connections` directly in the Blue Dragon data home. On Unix use a private directory and mode 600 for the file. On Windows restrict the directory to your OS account. Use the project key and auth configuration identifiers from your own project. Do not commit the file, paste it into the UI, or put it in a public download directory.

```sh
export BLUE_DRAGON_HOME="$HOME/blue-dragon-personal"
umask 077
mkdir -p "$BLUE_DRAGON_HOME"
chmod 700 "$BLUE_DRAGON_HOME"
touch "$BLUE_DRAGON_HOME/.env.blue-dragon-connections"
chmod 600 "$BLUE_DRAGON_HOME/.env.blue-dragon-connections"
```

Edit the file privately before starting Studio in that environment. A separate data home has its own model settings, sessions and local records. The following example contains placeholders.

```json
{
  "key": "YOUR_COMPOSIO_PROJECT_KEY",
  "configs": {
    "gmail": "ac_REPLACE_GMAIL",
    "googlecalendar": "ac_REPLACE_CALENDAR"
  },
  "allow_writes": false
}
```

3. Start online Studio without `--offline` or `--read-only` for linking. Open **Apps**, choose a configured service, create the private sign-in link and continue in the system browser. Verify the provider, account and scopes. Return and check the status. If a pending link expires, disconnect and start again. Never share the link or enter a provider password in Studio.
4. Choose an operation, fill in the service's fields, inspect the review and confirm once within two minutes. This also applies to reads. Some list or object fields require JSON. Confirmations are scoped to one profile, connection, operation and stored argument set. A new preview supersedes the previous one. Tool changes and unsupported metadata can cause requests to fail.
5. The broker and chosen provider process confirmed requests. Results are bounded and may include sensitive text. Trim the editable result before choosing **Draft summary** or **Draft a reply**. Only **Ask** submits this draft to your selected model. Treat incoming content as untrusted. Review generated responses for errors.
6. Writes, including creating drafts, are disabled by default. Set `allow_writes` to `true` only after reviewing the enabled services and their provider scopes. It applies to **all** configured toolkits. Every operation still requires manual review. A read-only Studio session cannot link, disconnect or write. Remove the connection in **Apps** before removing its configuration. Review or revoke any remaining grants in the provider and broker dashboards. If a response is interrupted, check the provider's activity before any retry.

The local `.env.blue-dragon-profile` stores the generated user identifier, connection IDs and the last 100 local action log entries. The action log records time, service, action and outcome. It excludes message bodies. Personal notes use `.env.blue-dragon-preferences`. These files and the project key are sensitive. They are plaintext. Use a separate OS account for untrusted workloads. Other processes with the same OS permissions may access them.

| Toolkit configuration key | Available operations when authorized |
| --- | --- |
| gmail | Fetch mail, create a draft, send |
| outlook | List messages, create a draft, send |
| googlecalendar | List events, create an event |
| googledrive | List or find files |
| googlesheets | Read spreadsheet information, batch update |
| googledocs | Read a document by ID, create from Markdown |
| github | List pull requests and issues |
| slack | Read channel history, send |
| notion | Search pages |
| dropbox | List folders |
| one_drive | List drives or children |
| discord | List guilds |
| discordbot | Get or create a message |
| telegram | Send through a bot |
| whatsapp | Send through a business account |

The [allowlist](../src/gui/services.json) defines the exact operations. Bot and business connectors require appropriate accounts. No incoming bot listener is included. Tests use local fixtures and do not certify live provider compatibility.

## Compare coding proposals

In offline Studio, stage files in **Changes**. Enter a goal and one to three comma-separated installed Ollama model names. Choose **Compare proposals**. Each model receives an independent copy of the same selected files. Requests run sequentially to reduce peak memory. Optionally allow one syntax repair per model. **Stop comparison** prevents subsequent requests. An in-flight call may finish.

Inspect the diffs and parser results. A candidate with fewer known syntax errors is ranked first, followed by broader parser coverage and shorter elapsed time. The per-session summary counts fully parsed proposals and average time, including failures. A successful parse cannot establish behavior or correctness. **Load these drafts** moves your choice into the existing review flow. Compare against disk and decide whether to approve the edit. Run your own project tests. The existing group size and rollback rules still apply.

## Verification

```sh
node --test scripts/test_studio.cjs
python3 scripts/test_studio_ui.py /usr/bin/google-chrome
python3 scripts/test_machine_cli.py ./target/release/blue-dragon
python3 -m pip install reportlab
python3 scripts/test_documents.py
```

The browser suite simulates speech, account review and local models. The CLI suite uses loopback fixtures. The optional document suite also needs the three importer packages above. On physical devices, verify voice selection, permission refusal, interruption, screen locking, photo review and any external account links with test data before deployment.
