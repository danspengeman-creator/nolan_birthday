# Nolan's 7th Birthday Park Day

A one-off invitation site for Nolan's birthday get-together at Shark River Park on Sunday, December 20th, 2026, starting at 2 PM.

## How it's built

- `index.html` is the whole page (countdown, details, what to wear, weather, RSVP, calendar buttons)
- `apps-script/Code.gs` is the Google Apps Script backend (RSVP logging, emails, reminders)
- Hosted on GitHub Pages at `https://danspengeman-creator.github.io/nolan_birthday/`

## One-time setup

1. Create a Google Sheet (for example "Nolan's Birthday RSVPs"). Rename the first tab to `RSVPs`. The script creates the header row on the first RSVP.
2. Copy the sheet ID from its URL (the long string between `/d/` and `/edit`).
3. In the sheet go to Extensions, then Apps Script. Paste in all of `apps-script/Code.gs` and replace `YOUR_SPREADSHEET_ID_HERE` with the sheet ID.
4. In Project Settings set the time zone to `America/New_York`.
5. Deploy, then New deployment. Type: Web app. Execute as: Me. Who has access: Anyone. Authorize when prompted (it needs Sheets and Gmail send access).
6. Copy the web app URL and paste it into `APPS_SCRIPT_URL` near the top of the script block in `index.html`.
7. Back in Apps Script, run `setupReminderTriggers` once. It schedules the one-week reminder for Dec 13 and the one-day reminder for Dec 19, both around 8 AM.

Until step 6 is done, the RSVP form runs in demo mode (it shows the thank you message but saves nothing).

## What happens on each RSVP

- A color coded row is added to the sheet (green yes, red no)
- Dan gets an email with the RSVP and running totals
- Guests who say yes get a confirmation email (with a calendar event attached)
- A Maybe emails the party details but is NOT recorded (it counts as a No until they RSVP Yes)
- RSVPing again with the same email updates the existing row instead of adding a new one
- Guests who say yes get reminder emails one week and one day before

## Making changes

Edit `index.html` and push to `main` for content changes. For backend changes, update the Apps Script project and deploy a new **version of the existing deployment** (Deploy, Manage deployments, pencil icon, New version). That keeps the `/exec` URL the same so `index.html` needs no change.

## Host view (RSVP admin)

The party page has a small "Host login" link at the very bottom. It opens a passcode field, and after sign-in shows people coming, families yes and no, and a per-family list pulled live from the RSVP sheet. `admin.html` just redirects to `/#host`.

The page holds no data. It sends the passcode to the Apps Script (`action=admin`), which checks it and only then returns the RSVPs. The passcode defaults to `party` in `Code.gs`, or set a Script Property named `ADMIN_PASSCODE` to override it. Five wrong tries lock the view for 10 minutes.

To update the backend, paste the latest `apps-script/Code.gs` into Apps Script (keep your real spreadsheet ID) and deploy a new version of the existing deployment.
