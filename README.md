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

## Admin page

`admin.html` (at `https://danspengeman-creator.github.io/nolan_birthday/admin.html`) shows totals and a per-family list. It is not linked from the party page and is marked noindex.

The page holds no secret. It asks for a passcode and sends it to the Apps Script, which compares it to a Script Property and only then returns the RSVPs. To set up:

1. In Apps Script, update the code with the latest `apps-script/Code.gs`.
2. Project Settings, Script Properties, add `ADMIN_PASSCODE` with a passcode of your choice.
3. Deploy a new version of the existing deployment (Deploy, Manage deployments, pencil icon, New version).

Five wrong tries in a row lock the admin view for 10 minutes.
