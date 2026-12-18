// ============================================================
// Nolan's 7th Birthday Park Day: Google Apps Script backend
//
// What it does:
//   1. Logs every RSVP to a Google Sheet (color coded: green yes, red no)
//   2. Emails the guest a confirmation when they RSVP yes
//   3. Emails Dan a notification for EVERY RSVP, with running totals
//   4. Sends a one-week and a one-day reminder to guests who said yes
//   5. Handles Maybe: emails the party details but does NOT record an RSVP
//   6. Attaches a calendar (.ics) event to the confirmation and Maybe emails
//   7. A repeat RSVP from the same email updates the existing row (no double counting)
//
// Setup: see README.md in the repo.
// ============================================================

const SPREADSHEET_ID = 'YOUR_SPREADSHEET_ID_HERE';
const SHEET_NAME = 'RSVPs';
const OWNER_EMAIL = 'danspengeman@gmail.com';
const SENDER_NAME = "Nolan's Birthday";

const EVENT = {
  title: "Nolan's 7th Birthday Park Day",
  dateText: 'Sunday, December 20th, 2026',
  timeText: 'Starts at 2:00 PM',
  placeName: 'Shark River Park',
  addressText: '1101 Schoolhouse Road, Wall, NJ 07753',
  mapUrl: 'https://maps.google.com/?q=Shark+River+Park+1101+Schoolhouse+Road+Wall+NJ+07753',
  siteUrl: 'https://spengeman.com/nolan_bday'
};

const HEADERS = ['Timestamp', 'Names', 'Going', 'Guests', 'Email'];

// ------------------------------------------------------------
// Web app entry point
// ------------------------------------------------------------
function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    if (p.action === 'rsvp') return json_(handleRsvp_(p));
    if (p.action === 'maybe') return json_(handleMaybe_(p));
    if (p.action === 'email') return json_(handleDetailsEmail_(p));
    if (p.action === 'admin') return json_(handleAdmin_(p));
    return json_({ success: false, error: 'Unknown action' });
  } catch (err) {
    console.error(err);
    return json_({ success: false, error: String(err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ------------------------------------------------------------
// RSVP handling
// ------------------------------------------------------------
function handleRsvp_(p) {
  const names = clean_(p.names, 200);
  const going = p.going === 'Yes' ? 'Yes' : 'No';
  const guests = going === 'Yes' ? Math.max(0, Math.min(20, parseInt(p.count, 10) || 0)) : 0;
  const email = clean_(p.email, 200);

  if (!names) return { success: false, error: 'Name required' };
  if (going === 'Yes' && !isEmail_(email)) return { success: false, error: 'Valid email required' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let totals;
  let previous = null;
  try {
    const sheet = getSheet_();
    const col = columnMap_(sheet);

    // Look for an earlier RSVP from the same person so a change replaces it
    let targetRow = 0;
    const existingLast = sheet.getLastRow();
    if (existingLast >= 2) {
      const values = sheet.getRange(2, 1, existingLast - 1, sheet.getLastColumn()).getValues();
      const emailKey = email.toLowerCase();
      const nameKey = names.toLowerCase();
      for (let i = values.length - 1; i >= 0; i--) {
        const rowEmail = String(values[i][col.Email] || '').trim().toLowerCase();
        const rowName = String(values[i][col.Names] || '').trim().toLowerCase();
        const sameEmail = emailKey && rowEmail === emailKey;
        const sameNameNoEmail = !rowEmail && rowName === nameKey;
        if (sameEmail || sameNameNoEmail) {
          targetRow = i + 2;
          previous = { going: values[i][col.Going], guests: Number(values[i][col.Guests]) || 0 };
          break;
        }
      }
    }

    const row = new Array(sheet.getLastColumn()).fill('');
    row[col.Timestamp] = new Date();
    row[col.Names] = names;
    row[col.Going] = going;
    row[col.Guests] = guests;
    row[col.Email] = email;

    let last;
    if (targetRow) {
      last = targetRow;
      sheet.getRange(last, 1, 1, row.length).setValues([row]);
    } else {
      sheet.appendRow(row);
      last = sheet.getLastRow();
    }
    sheet.getRange(last, 1, 1, sheet.getLastColumn())
      .setBackground(going === 'Yes' ? '#d4f5e2' : '#fde8e8');
    sheet.getRange(last, col.Timestamp + 1)
      .setNumberFormat('yyyy-mm-dd hh:mm AM/PM');
    SpreadsheetApp.flush();
    totals = getTotals_(sheet);
  } finally {
    lock.releaseLock();
  }

  // Emails are best effort: a mail problem must never lose an RSVP
  try {
    notifyOwner_(names, going, guests, email, totals, previous);
  } catch (err) {
    console.error('Owner notification failed: ' + err);
  }
  if (going === 'Yes') {
    try {
      sendGuestEmail_(email, firstName_(names), 'confirm');
    } catch (err) {
      console.error('Guest confirmation failed: ' + err);
    }
  }

  return { success: true };
}

// Maybe: email the party details, record nothing. A Maybe counts as a No.
function handleMaybe_(p) {
  const to = clean_(p.to || p.email, 200);
  if (!isEmail_(to)) return { success: false, error: 'Valid email required' };
  sendGuestEmail_(to, firstName_(clean_(p.names, 200)), 'maybe');
  return { success: true };
}

function handleDetailsEmail_(p) {
  const to = clean_(p.to, 200);
  if (!isEmail_(to)) return { success: false, error: 'Valid email required' };
  sendGuestEmail_(to, '', 'details');
  return { success: true };
}

// ------------------------------------------------------------
// Admin view (used by admin.html)
// The passcode is NOT in this file or the repo. Set it in the Apps Script
// editor under Project Settings, Script Properties, as ADMIN_PASSCODE.
// Five wrong tries in a row lock the admin view for 10 minutes.
// ------------------------------------------------------------
function handleAdmin_(p) {
  const expected = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSCODE');
  if (!expected) return { success: false, error: 'Admin passcode is not set up yet' };

  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('admin_fails') || 0);
  if (fails >= 5) return { success: false, error: 'Too many wrong tries. Wait 10 minutes and try again.' };

  const given = String(p.passcode || '');
  let diff = given.length === expected.length ? 0 : 1;
  for (let i = 0; i < expected.length; i++) {
    diff |= (given.charCodeAt(i) || 0) ^ expected.charCodeAt(i);
  }
  if (diff !== 0) {
    cache.put('admin_fails', String(fails + 1), 600);
    return { success: false, error: 'Wrong passcode' };
  }
  cache.remove('admin_fails');

  const sheet = getSheet_();
  const col = columnMap_(sheet);
  const lastRow = sheet.getLastRow();
  const rsvps = [];
  if (lastRow >= 2) {
    sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues().forEach(r => {
      const going = r[col.Going];
      if (going !== 'Yes' && going !== 'No') return;
      const ts = r[col.Timestamp];
      rsvps.push({
        timestamp: ts instanceof Date ? ts.toISOString() : String(ts || ''),
        names: String(r[col.Names] || ''),
        going: going,
        guests: Number(r[col.Guests]) || 0,
        email: String(r[col.Email] || '')
      });
    });
  }
  return { success: true, rsvps: rsvps, totals: getTotals_(sheet) };
}

// ------------------------------------------------------------
// Sheet helpers
// ------------------------------------------------------------
function getSheet_() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold').setBackground('#12355b').setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// Find columns by header name so reordering columns never breaks the script
function columnMap_(sheet) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const map = {};
  HEADERS.forEach(name => {
    let idx = headers.indexOf(name);
    if (idx === -1) {
      // Header missing: add it at the end
      idx = headers.length;
      sheet.getRange(1, idx + 1).setValue(name).setFontWeight('bold').setBackground('#12355b').setFontColor('#ffffff');
      headers.push(name);
    }
    map[name] = idx;
  });
  return map;
}

function getTotals_(sheet) {
  const col = columnMap_(sheet);
  const lastRow = sheet.getLastRow();
  let yesParties = 0, noParties = 0, yesPeople = 0;
  if (lastRow >= 2) {
    const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
    values.forEach(r => {
      if (r[col.Going] === 'Yes') {
        yesParties++;
        yesPeople += Number(r[col.Guests]) || 0;
      } else if (r[col.Going] === 'No') {
        noParties++;
      }
    });
  }
  return { yesParties: yesParties, noParties: noParties, yesPeople: yesPeople };
}

// ------------------------------------------------------------
// Email: notification to Dan
// ------------------------------------------------------------
function notifyOwner_(names, going, guests, email, totals, previous) {
  const coming = going === 'Yes';
  const updated = !!previous;
  const subject = (updated ? '🔄 RSVP updated to ' : (coming ? '🎉 RSVP ' : '😢 RSVP ')) + (coming ? 'Yes: ' : 'No: ') + names + (coming ? ' (' + guests + ')' : '');
  const body =
    '<div style="font-family:Arial,sans-serif;max-width:520px;color:#1c2a3a;">' +
    '<h2 style="color:#12355b;margin:0 0 12px;">' + (updated ? 'Updated RSVP' : 'New RSVP') + ' for Nolan\'s party</h2>' +
    '<table style="border-collapse:collapse;font-size:15px;">' +
    row_('Name(s)', names) +
    row_('Going', coming ? 'Yes' : 'No') +
    (updated ? row_('Previously', previous.going + (previous.going === 'Yes' ? ' (' + previous.guests + ')' : '')) : '') +
    (coming ? row_('Guests', String(guests)) : '') +
    (email ? row_('Email', email) : '') +
    '</table>' +
    '<div style="margin-top:18px;padding:14px 16px;background:#fff1de;border-radius:12px;font-size:15px;">' +
    '<strong>Running totals</strong><br>' +
    esc_(String(totals.yesPeople)) + ' people coming (' + esc_(String(totals.yesParties)) + ' RSVPs yes)<br>' +
    esc_(String(totals.noParties)) + ' RSVPs declined' +
    '</div>' +
    '<p style="margin-top:16px;"><a href="https://docs.google.com/spreadsheets/d/' + SPREADSHEET_ID + '">Open the RSVP sheet</a></p>' +
    '</div>';

  MailApp.sendEmail({
    to: OWNER_EMAIL,
    subject: subject,
    htmlBody: body,
    name: SENDER_NAME
  });
}

function row_(label, value) {
  return '<tr><td style="padding:4px 14px 4px 0;color:#5d6b7a;font-weight:bold;">' + esc_(label) +
    '</td><td style="padding:4px 0;">' + esc_(value) + '</td></tr>';
}

// ------------------------------------------------------------
// Email: guest messages (confirmation, reminders, details)
// ------------------------------------------------------------
function sendGuestEmail_(to, firstName, timing) {
  let subject, headerBg, line1, line2, intro, urgency = null;
  const hi = firstName ? 'Hi ' + esc_(firstName) + '! ' : 'Hi! ';

  if (timing === 'confirm') {
    subject = "You're on the list for Nolan's Park Day!";
    headerBg = '#ff7a1a';
    line1 = "You're on the list!";
    line2 = "We can't wait to celebrate with you.";
    intro = hi + 'Your RSVP is confirmed and we are so excited to see you at Nolan\'s 7th birthday park day. Here are all the details:';
  } else if (timing === 'week') {
    subject = "One week until Nolan's Birthday Park Day!";
    headerBg = '#2f80ed';
    line1 = 'One Week To Go!';
    line2 = 'The countdown is on!';
    intro = hi + 'Just a friendly reminder that Nolan\'s 7th birthday park day is ONE WEEK from today. Here are the details one more time:';
    urgency = { bg: '#dcebff', border: '#2f80ed', color: '#12355b', text: 'Only 7 days away! Think comfortable shoes and a change of clothes.' };
  } else if (timing === 'day') {
    subject = "TOMORROW! Nolan's Birthday Park Day";
    headerBg = '#3aa655';
    line1 = "It's Almost Park Day!";
    line2 = 'See you tomorrow!';
    intro = hi + 'The big day is TOMORROW and Nolan cannot wait. Here is everything you need:';
    urgency = { bg: '#dff4e4', border: '#3aa655', color: '#1f6a35', text: 'Tomorrow, starting at 2 PM. Wear comfortable shoes, dress warm, pack an umbrella or raincoat and bring a change of clothes. The lake can get muddy, so boots are a smart idea!' };
  } else if (timing === 'maybe') {
    subject = "Nolan's Park Day details (no RSVP recorded yet)";
    headerBg = '#2f80ed';
    line1 = 'Here Are the Details!';
    line2 = "Nolan's 7th Birthday Park Day";
    intro = hi + 'Thanks for your interest in Nolan\'s 7th birthday park day. Here is everything so you have it:';
    urgency = { bg: '#fff9e0', border: '#e6b800', color: '#6b5400', text: 'You chose Maybe, so your attendance has NOT been recorded and a Maybe counts as a No for now. If you can make it, go back to the party page and RSVP Yes and you will be counted as attending. Feel free to add the event to your calendar or delete this email.' };
  } else {
    subject = "Party Details: Nolan's 7th Birthday Park Day";
    headerBg = '#ff7a1a';
    line1 = "You're Invited!";
    line2 = "Nolan's 7th Birthday Park Day";
    intro = hi + 'Here are all the details for Nolan\'s 7th birthday park day:';
  }

  const attachCalendar = (timing === 'confirm' || timing === 'details' || timing === 'maybe');

  const urgencyHtml = urgency
    ? '<div style="background:' + urgency.bg + ';border:2px solid ' + urgency.border + ';color:' + urgency.color +
      ';border-radius:12px;padding:14px 16px;margin:16px 0;font-weight:bold;">' + esc_(urgency.text) + '</div>'
    : '';

  const html =
    '<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1c2a3a;">' +
    '<div style="background:' + headerBg + ';color:#ffffff;text-align:center;padding:28px 20px;border-radius:16px 16px 0 0;">' +
    '<div style="font-size:30px;font-weight:bold;">' + esc_(line1) + '</div>' +
    '<div style="font-size:16px;margin-top:6px;">' + esc_(line2) + '</div>' +
    '</div>' +
    '<div style="border:1px solid #eee;border-top:none;border-radius:0 0 16px 16px;padding:22px;">' +
    '<p style="font-size:15px;line-height:1.5;">' + intro + '</p>' +
    urgencyHtml +
    '<table style="border-collapse:collapse;font-size:15px;width:100%;">' +
    detailRow_('📅 Date', EVENT.dateText) +
    detailRow_('🕚 Time', EVENT.timeText) +
    detailRow_('📍 Where', EVENT.placeName + ', ' + EVENT.addressText) +
    detailRow_('🍕 Food', 'Food will be provided (most likely pizza and some snacks)') +
    detailRow_('👟 Wear', 'Comfortable shoes and a change of clothes. The kids may head down to the lake and it can get muddy, so a pair of boots would be smart to bring!') +
    detailRow_('🧥 Weather', 'It is December, so it can be cold and may bring a bit of precipitation. Dress in warm layers and pack an umbrella or raincoat to be safe.') +
    '</table>' +
    (attachCalendar ? '<p style="text-align:center;font-size:14px;color:#5d6b7a;margin-top:16px;">📅 A calendar event is attached. Tap it to add the party to your calendar.</p>' : '') +
    '<p style="text-align:center;margin:22px 0 6px;">' +
    '<a href="' + EVENT.mapUrl + '" style="background:#2f80ed;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold;display:inline-block;">Get Directions</a>' +
    '</p>' +
    '<p style="text-align:center;font-size:14px;color:#5d6b7a;margin-top:18px;">Everything is on the party page, including the RSVP and reminders:<br><a href="' + EVENT.siteUrl + '" style="color:#2f80ed;font-weight:bold;">spengeman.com/nolan_bday</a></p>' +
    '</div></div>';

  const mail = {
    to: to,
    subject: subject,
    htmlBody: html,
    name: SENDER_NAME,
    replyTo: OWNER_EMAIL
  };
  if (attachCalendar) {
    mail.attachments = [Utilities.newBlob(buildIcs_(), 'text/calendar', 'nolan-birthday-park-day.ics')];
  }
  MailApp.sendEmail(mail);
}

// ------------------------------------------------------------
// Calendar file (.ics) attached to confirmation and details emails.
// Starts 2:00 PM Eastern (19:00 UTC). The real end time is not set yet,
// so the event runs 2 hours as a placeholder and the description says so.
// ------------------------------------------------------------
function buildIcs_() {
  const description =
    'A relaxed day at the park! Starts at 2 PM (end time to be determined). ' +
    'Food will be provided (most likely pizza and some snacks). ' +
    'Wear comfortable shoes, bring a change of clothes and a pair of boots for the muddy lake area. ' +
    'Dress warm and pack an umbrella or raincoat. ' +
    'Party page: ' + EVENT.siteUrl;
  const stamp = Utilities.formatDate(new Date(), 'UTC', "yyyyMMdd'T'HHmmss'Z'");
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NolanBirthday//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:nolan-7th-birthday-20261220@spengeman.com',
    'DTSTAMP:' + stamp,
    'DTSTART:20261220T190000Z',
    'DTEND:20261220T210000Z',
    'SUMMARY:' + icsEscape_(EVENT.title),
    'DESCRIPTION:' + icsEscape_(description),
    'LOCATION:' + icsEscape_(EVENT.placeName + ', ' + EVENT.addressText),
    'URL:' + EVENT.siteUrl,
    'STATUS:CONFIRMED',
    'TRANSP:OPAQUE',
    'END:VEVENT',
    'END:VCALENDAR'
  ];
  return lines.map(foldIcsLine_).join('\r\n') + '\r\n';
}

function icsEscape_(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

// Lines in .ics files should be 75 characters or fewer; continuation lines start with a space
function foldIcsLine_(line) {
  const parts = [];
  let rest = line;
  while (rest.length > 74) {
    parts.push(rest.slice(0, 74));
    rest = ' ' + rest.slice(74);
  }
  parts.push(rest);
  return parts.join('\r\n');
}

function detailRow_(label, value) {
  return '<tr><td style="padding:8px 12px 8px 0;vertical-align:top;font-weight:bold;white-space:nowrap;">' + esc_(label) +
    '</td><td style="padding:8px 0;border-bottom:1px solid #f0f0f0;">' + esc_(value) + '</td></tr>';
}

// ------------------------------------------------------------
// Scheduled reminders (run setupReminderTriggers once to schedule them)
// ------------------------------------------------------------
function sendWeekReminder() { sendReminderToYes_('week'); }
function sendDayReminder() { sendReminderToYes_('day'); }

function sendReminderToYes_(timing) {
  const sheet = getSheet_();
  const col = columnMap_(sheet);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  const sent = {};
  values.forEach(r => {
    const email = String(r[col.Email] || '').trim();
    if (r[col.Going] === 'Yes' && isEmail_(email) && !sent[email.toLowerCase()]) {
      sent[email.toLowerCase()] = true;
      try {
        sendGuestEmail_(email, firstName_(String(r[col.Names])), timing);
      } catch (err) {
        console.error('Reminder failed for ' + email + ': ' + err);
      }
    }
  });
}

// Run this ONCE from the Apps Script editor. It schedules:
//   one-week reminder: Sunday, Dec 13, 2026 at about 8 AM
//   one-day reminder:  Saturday, Dec 19, 2026 at about 8 AM
// Set the project time zone to America/New_York first
// (Project Settings, "Time zone") so 8 AM means 8 AM Eastern.
function setupReminderTriggers() {
  ScriptApp.getProjectTriggers().forEach(t => {
    const fn = t.getHandlerFunction();
    if (fn === 'sendWeekReminder' || fn === 'sendDayReminder') ScriptApp.deleteTrigger(t);
  });
  // Months in JavaScript dates start at 0, so 11 means December
  ScriptApp.newTrigger('sendWeekReminder').timeBased().at(new Date(2026, 11, 13, 8, 0, 0)).create();
  ScriptApp.newTrigger('sendDayReminder').timeBased().at(new Date(2026, 11, 19, 8, 0, 0)).create();
}

// ------------------------------------------------------------
// Utilities
// ------------------------------------------------------------
function clean_(value, maxLen) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, maxLen);
}

function isEmail_(value) {
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(String(value || ''));
}

function firstName_(names) {
  return String(names || '').split(/[,&]|\band\b/i)[0].trim().split(/\s+/)[0] || '';
}

function esc_(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
