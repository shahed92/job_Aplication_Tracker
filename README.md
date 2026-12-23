# Job Application Tracker

Track applications, next actions, assessments, interviews and due dates in browser storage. Filter by status and export to Excel. The [public demo](https://shahed92.github.io/job_Aplication_Tracker/) supports manual tracking. Gmail sync runs on your computer.

## Connect Gmail on macOS or Linux

1. Install Node.js 22 or later. Clone this repository and open its directory in Terminal.
2. In a [Google Cloud project](https://console.cloud.google.com/), enable the [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com). Configure Google Auth Platform branding and audience. For a personal account in testing, add your job Gmail address as a test user. Under Data Access select Gmail read-only. Create a **Desktop app** OAuth client and download its JSON. See [Google's setup guide](https://developers.google.com/workspace/gmail/api/quickstart/nodejs).
3. Rename the download to credentials.json and keep it outside this repository. Run these commands from the tracker directory, replacing the example email.

```sh
mkdir -p "$HOME/.job-tracker"
chmod 700 "$HOME/.job-tracker"
mv "$HOME/Downloads/credentials.json" "$HOME/.job-tracker/credentials.json"
chmod 600 "$HOME/.job-tracker/credentials.json"
node server.mjs jobs@example.com
```

4. Open [the local tracker](http://127.0.0.1:4317/). Use a dedicated browser profile for this account. To migrate existing entries, use **Export for local tracker** in the updated public app in your original browser, then import that JSON locally before connecting. Keep backups private. Browser storage is separate for each origin.
5. Click **Connect Gmail** and authorize the configured account in Google. The local page checks for changes on opening, every 15 minutes while open, and on **Sync now**. Keep Terminal running. Stop with Ctrl+C and restart with the last command above. If Google expires access, connect again.

Excel export locally requires SheetJS. Stop the server and run the following in the repository once, then restart.

```sh
npm install --no-save --ignore-scripts https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz
```

## What sync does

- Searches a rolling 30 days of hiring-related subjects in the configured account. The first check after server restart rescans this window. Older saved rows remain. Read-only permission covers the mailbox. Gmail search narrows the messages the app fetches.
- Uses local English phrase matching and Gmail thread IDs. Separate threads may merge when employer and role match. Review multiple applications to the same role, ambiguous names, closed positions, and changed appointments against **Open Gmail**. A newer email can supersede a manual edit. Deleting a synced record hides its ID in that browser.
- Recognizes selected English month dates and ISO dates, and explicit Eastern interview times. Relative deadlines, attachments, some recruiter replies and other formats may be missed. Due soon uses Eastern calendar days through two days ahead. Verify deadlines in the original email.
- Runs independently of ChatGPT reminders. It reads Gmail directly and never sends replies. There is no shared cloud database, AI service or scheduled process when the local tracker is closed.
- Keeps the refresh token in a local file under ~/.job-tracker with owner-only permissions. Browser storage holds application data and Gmail links. Use a trusted computer. **Disconnect** removes the local token. To revoke the Google grant, use [Google account connections](https://myaccount.google.com/connections). Clear local site data separately to erase stored rows.

## Tests

Run `node --test test.mjs integration.test.mjs` while port 4317 is free. Tests use synthetic messages, a simulated DOM and mocked Google endpoints.
