# Blue Dragon Studio

See [Talk and Apps](PERSONAL.md) for personal voice conversations, reviewable account actions, document search, camera questions, local memory and comparisons between local coding models.

Studio runs locally on the device that owns your project. This guide covers the draft branch. A normal released installer can still give you an older executable.

## Start from this checkout

Use the stable Rust toolchain and the platform prerequisites for this repository. From the checkout in Bash, build once and open the current project.

```bash
cargo build --locked --release
./target/release/blue-dragon studio --no-open
```

On Windows use `.\target\release\blue-dragon.exe`. On Android use Termux with the Android ARM64 executable built from this branch in your private home directory. The following commands assume that version of `blue-dragon` is on your PATH. Pick one mode per process.

```bash
blue-dragon studio --no-open
blue-dragon --read-only studio --offline --no-open
blue-dragon --root "$HOME/my-project" studio --offline --no-open
```

Open the full address printed by the process in a browser on the same device. Keep that terminal running. Anyone with the link and access to that loopback port could act as you. Never post the link or record it in a screenshot. Stop the server with Ctrl+C when finished. Closing a tab alone leaves the server running.

**على أندرويد** شغّل نسخة الفرع من داخل مجلد مشروعك في Termux. افتح الرابط الخاص بنفس الموبايل وخلي جلسة Termux شغّالة. جرّب وضع القراءة فقط أول مرة. للتراجع افتح الملف من Files واختَر Diff لمراجعة الفرق، ثم Restore وراجع التعديل قبل الموافقة. احفظ ملاحظاتك قبل تبديل المشروع.

## Choose what the model receives

- **Agent** uses the configured provider. In writable Studio and TUI sessions a new task asks for permission to send the prompt and make direct edits for that task. A refusal ends the request. Other operations retain separate permission checks. Read-only mode restricts edits and still allows the selected provider to receive messages.
- **Local only** starts with `--offline`. File editing, notes, comparisons and exports work without a model. For text generation run a trusted Ollama service on `127.0.0.1:11434` with the model already installed. Type its exact ID in Chat or supply `--model` before `studio`. Blue Dragon sends a single explicit prompt and optionally selected images to `/api/generate`. It disables redirects, HTTP proxies, the agent tool loop, model rotation and hosted fallback on this path. Check the local runtime's own networking policy separately.
- Each local request is independent. Slash commands sent through this chat are plain prompt text. Local replies live in the current view. Pin useful replies to notes or export a handoff before leaving. Standard agent sessions can be reopened under **Sessions**. Save unsaved work before switching.

## Edit and restore a file

Open **Files**, filter by path and choose an existing UTF-8 document up to 128 KiB. The listing stops at 300 entries. The HTML preview keeps a small set of structural elements and removes attributes, styles, scripts and links.

1. Choose **Checkpoint** to capture the on-disk version. Edit the text and choose **Review edit**.
2. Read the diff. Deny leaves your draft open. Approve checks that the file still matches the original. If it changed, preserve your draft elsewhere and reopen it before retrying.
3. Choose **Diff** beside a version to compare it with disk or a second checkpoint. **Export patch** saves the displayed unified diff, which may contain private code. **Restore** proposes writing the selected text. **Undo edit** proposes the most recent pre-edit version.

Studio keeps up to 64 checkpoints per workspace, including versions saved before direct writes to existing files. A restore also captures the previous version, so repeated Undo can alternate between versions. Choose a specific checkpoint for a longer rollback. Keep a separate backup for file creation, deletion, binary files, permissions and changes made by external commands.

In interactive `chat` or `tui`, replace the placeholders below with a project path or IDs from `/history`. Use a checkpoint to start recording subsequent direct edits for that session. The existing bare `/checkpoint` command displays the session summary.

```text
/checkpoint src/main.rs
/history
/diff FIRST_ID
/diff FIRST_ID SECOND_ID
/restore FIRST_ID
/undo src/main.rs
/skills install documentation
```

## Memory, code and images

- **Memory** stores up to 32 KiB of notes per workspace. Pin the last answer, review the text and choose **Save notes**. Revisions protect against replacing another tab's newer notes. **Add to draft** explicitly includes them in a prompt. Notes and checkpoint contents are ordinary local files under the application's `studio/<workspace hash>` directory. Keep that directory private. Moving a project changes its key.
- Preview the bundled Markdown guides for `python-review`, `frontend-design`, `documentation`, `video-scripts` and `arabic-writing`. Installation creates an application-level file under `skills` and refuses to replace an existing guide. **Use in draft** lets you review the guidance before sending. Guides contain text and grant no extra permissions.
- **Graph** rebuilds a bounded index. Select a file and follow possible incoming or outgoing calls. Click a symbol to jump to the corresponding line. A name match to a unique declaration is an inference. Aliases, dynamic dispatch and omitted files can change the actual relationship.
- **Compare** accepts PNG, JPEG or WebP up to 8 MB and five megapixels per image. Use equal dimensions to measure changed pixels. The slider adjusts the per-channel tolerance. For visual interpretation choose **Review with local model** in offline mode and review the draft before sending. This requires a vision-capable local model. Up to two resized JPEGs are sent to the local runtime, each limited to 512,000 bytes.

## Review and move work

**Review** rechecks the declared criteria against a bounded workspace snapshot. Expand a check to inspect its evidence. The labels have deliberately narrow meanings.

| Label | Meaning |
| --- | --- |
| VERIFIED | The task finished and all declared checks have matching evidence within the snapshot. The plan has no unfinished steps and coverage is unrestricted within that index. |
| PARTIAL | Some observations exist, with missing, stale or limited verification. |
| UNVERIFIED | The session has no qualifying observation for these checks. |
| FAILED | The last run reported failure. |
| BLOCKED | The run was blocked, cancelled or deferred. |
| INFERRED | A suggested source relationship on the Graph page. |

Usage covers the last request where counts are available. The client distinguishes reported counts from estimates. Enter both rates per million tokens to estimate cost. This calculation omits account-specific pricing and earlier requests. Device and browser memory figures depend on browser support.

Build a report or checkpoint log, edit the text and inspect the result before sharing. Common identifiers are masked on a best-effort basis. Exports include Markdown, standalone HTML, HTML slides separated by Markdown headings and the system print dialog for PDF where available. Patches use the original code.

**Transfer** encrypts the visible user and assistant messages, current draft, notes and plan in a `.bdst` file. This includes unsaved notes. The displayed transcript is bounded to 160 rows and 24,000 characters per row. Workspace files, private tool logs, credentials from client settings and approval grants are excluded. Text you paste into messages or notes can still contain sensitive details.

Choose a unique passphrase of 12 or more characters and keep it separately. The browser derives a key using PBKDF2-SHA-256 with 600,000 iterations and a random 16-byte salt. AES-256-GCM uses a fresh 12-byte nonce. The plaintext limit is 2 MB. On the other device open **Transfer**, select the file and decrypt. Inspect the text and choose which pieces to append to notes or a draft. No imported text executes or sends automatically. Copy your working tree separately if needed.

## Standalone Android build

See [Blue Dragon Mobile](../mobile/README.md) for the separate, self-contained Android workspace, build instructions and setup. It launches a packaged Rust library without a local server.

## Android Companion development build

The optional Android client connects to the private Studio URL on the same phone. The agent still runs in Termux. Build on Linux with a JDK supporting `--release 8`, Android SDK platform 35, current build-tools, `zip` and `ANDROID_HOME` or `ANDROID_SDK_ROOT` configured.

```bash
bash companion/build.sh
```

The script verifies a local debug APK at `target/companion/blue-dragon-companion-debug.apk`. Each build uses a temporary signing key. A previous development install signed by a different key may need to be removed after saving your drafts. There is no store upload or release signing step.

Paste the address and tap **Connect on this phone**. Use **Insert** to review shared text or **Compare** to select a shared image. Dictation uses the system speech service and requests offline recognition. The installed speech service controls where it runs. Alerts are optional while the client is connected. Open Studio to review each approval. Android can suspend the app in the background. **Disconnect** closes the WebView. Stop Termux separately.

## Repeatable checks

```bash
cargo test --locked
node --test scripts/test_studio.cjs
python3 scripts/bench_studio.py ./target/release/blue-dragon
python3 scripts/test_studio_ui.py /usr/bin/google-chrome
```

The binary benchmark uses disposable workspaces and reports cumulative milliseconds for each milestone, including a read-only run, 30 note revisions, approval, concurrent edits, restore and local model response handling. It only starts the synthetic model fixture if port 11434 is free. The browser test uses fixture data at narrow and wide viewport sizes. The Android job compiles, signs, verifies, installs and launches the debug app on an API 35 emulator.

For device acceptance, try the real Termux connection, edit and deny a change, save and restore it, test an image share, dictate a draft, verify an alert, export and import a bundle, and test printing. Repeat with an installed local vision model. Emulator launch and synthetic inference alone cannot validate those device-specific steps.

## Review a coordinated edit on your phone

Open **Files** and choose **Add to Changes** for each related file. If the editor has unsaved changes, confirm moving them into the group. **Changes** also accepts a project-relative path for a new text file in an existing directory. Drafts stay in this tab until applied or discarded.

- Edit the drafts individually or replace a literal string across the selection. **Revert last batch** undoes the last group transformation before applying it.
- For an offline model, fill in the goal and choose **Prepare request**. Review the complete source in Chat, then send it to your local model. Return to **Changes** and choose **Load last reply**. The client accepts replacements only for selected paths, ignores model-supplied hashes, and leaves the results in the editor. Check the proposed code yourself.
- Choose **Compare with disk**. The server binds the preview to the exact paths, old hashes and proposed text. **Review and apply** shows a combined diff in a separate approval dialog. Editing a draft expires its preview. The server checks all source versions again after approval.
- **Change history** shows the last 64 group journals. **Review rollback** requires another approval and matching file contents. Rolling back a newly created file removes it. Group journals store local before and after text separately from single-file checkpoints. Changes made outside Studio can invalidate a rollback.

The existing native proposal engine supports up to four UTF-8 text files, 4 KiB per version and 16 KiB combined old and new content. The displayed review is limited to 120 lines and 7,000 bytes. Split larger edits. Each write is checked separately. The group is not an atomic filesystem transaction. If an interruption leaves an unknown result, inspect the files and journal before making further changes. Readback checks the bytes on disk. Run the project's own tests to validate behavior.

## Plan the day without an account

Open **Today**. Pick a date, work hours and a default duration. Add one item per line, optionally with a priority (`!1` is highest), a date, a fixed time or a duration.

```text
Review the UI 45m !1
بكرا ١٤:٣٠ اجتماع ٣٠د
Write a change log tomorrow 25m
```

The selected task date applies unless a line contains `today`, `tomorrow`, `اليوم`, `بكرا`, `غداً` or an ISO date. Times use the device's local 24-hour clock. **Import open plan steps** and **Extract checkboxes** bring draft tasks from the current plan or the last assistant reply. Inspect and save them explicitly.

Use **Start after** to specify a prerequisite. The board rejects cycles, schedules flexible tasks around appointments, flags overlaps and lists deferred work. It computes one possible schedule and leaves fixed appointments in place. Use **All tasks** to edit completed, upcoming and deferred items. A workspace stores up to 200 tasks in its own local `agenda.json`. Switching the displayed day or work hours recomputes the schedule without changing the saved tasks.

**Daily brief** downloads Markdown. **Calendar** generates a local-time ICS file for scheduled blocks with five-minute reminder requests. Resolve overlaps and prerequisite conflicts first. Review the file and import it into your chosen calendar. Calendar support determines whether alarms fire. Re-export after changing your schedule. There is no automatic calendar synchronization. The agenda stays out of model prompts and encrypted transfers unless you explicitly put it in a draft.

## Inspect drafts before writing

Select **Check draft** in the single-file editor. A group preview runs the same checks on its changed files. The local parser supports Rust, Python, JavaScript, TypeScript, TSX and JSON. It compares the draft with the current on-disk version. For supported source files the result lists up to 24 added and removed declaration names each. When the parser provides a location, tap it to select the line. The panel marks unsupported formats and incomplete analyses. Compare again after an edit.

For a syntax error in offline mode, **Prepare local repair request** places the source and diagnostics in Chat for review. Only Send dispatches the request. Parsing does not run code, resolve types, or validate behavior. Always run relevant project tests before relying on the change.

**Focus** on an open task starts a timer across Studio tabs. Pause and resume as needed. Timer expiry leaves the task open until you mark it done. The timer lives in this page. Leaving Studio, changing the project or closing the tab stops the timer. For reminders outside the page, use the calendar export.
