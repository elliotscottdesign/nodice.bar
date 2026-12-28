/**
 * No Dice CRM — email enquiry scanner (Google Apps Script)
 * =====================================================================
 * Runs on Google's servers every 5 minutes, with no manual work, and turns
 * genuine new enquiry emails into enquiries on the CRM board
 * (team: No Dice Admin -> Enquiries). This ONE script, installed on the
 * elliot@nodice.bar account, covers BOTH inboxes, because info@nodice.bar
 * AND info@plonkgolf.co.uk mail both land in that account.
 *
 * It is deliberately careful:
 *  - It ALSO checks the Spam folder, and rescues a genuine enquiry back into
 *    the inbox (Google sometimes mis-files real ones there).
 *  - It syncs the FULL conversation onto each enquiry's thread: staff replies
 *    typed straight into Gmail (incl. a reply from elliot@ CC'd to info@) AND
 *    the customer's follow-up emails — not just the very first message.
 *  - When CREATING a new enquiry it ignores your own replies (your addresses);
 *    for the thread sync your replies are logged as outbound, theirs as inbound.
 *  - It handles FORWARDED enquiries (Fwd: ...) by pulling the real
 *    enquirer's name/email out of the forwarded text.
 *  - It skips automated / bulk / no-reply senders and promo/social tabs.
 *  - Everything it logs gets a "CRM Logged" Gmail label and a server-side
 *    dedupe, so nothing is ever posted twice.
 *
 * ONE-TIME SETUP (do it once, then never again):
 *   1. In the Apps Script editor, click in the code, Select All, Delete.
 *   2. Paste ALL of this. (Nothing to fill in — it's ready as-is.)
 *   3. Save, then Run the function "setup" once. (If it asks to authorise,
 *      allow it — it's your own script reading your own mail.)
 *   That's it. It then runs itself every 5 minutes.
 * =====================================================================
 */

// ---- CONFIG ----------------------------------------------------------
var ENDPOINT = "https://rntcujcpsozvuxvmlejv.supabase.co/functions/v1/email-enquiry";
// Where thread messages (staff replies + customer follow-ups) are appended onto
// the CRM thread. Matched to an enquiry by Gmail thread, deduped server-side.
var SENT_ENDPOINT = "https://rntcujcpsozvuxvmlejv.supabase.co/functions/v1/enquiry-sent-sync";
// Public anon key (safe to embed — same key the website uses).
var ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJudGN1amNwc296dnV4dm1sZWp2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA0Nzk0MDIsImV4cCI6MjA5NjA1NTQwMn0.cUMy2GWme7quwDKns_sXq8OY-9SqWaIuZqhYSz3ZwrY";
// Fixed tag the CRM expects. Baked in — nothing to fill in or change.
var APP_TAG = "nodice-crm-scanner";

var LABEL_NAME = "CRM Logged";
var LOOKBACK = "newer_than:3d"; // how far back each run looks (new enquiries)
var MAX_THREADS = 50;           // safety cap per run

// Thread sync (the FULL back-and-forth: staff replies + customer follow-ups).
// Each run re-reads recent conversations and appends any message the CRM hasn't
// logged yet. The server matches by Gmail thread and dedupes, so re-reading is
// cheap and safe.
var SYNC_LOOKBACK = "newer_than:21d"; // active conversations
var MAX_SYNC_THREADS = 60;            // safety cap per run
// One-off backfill (run backfillThreads() once from the editor) looks back
// further so existing threads fill in. It self-continues until done.
var BACKFILL_LOOKBACK = "newer_than:180d";
var BACKFILL_BATCH = 80;

// YOUR OWN addresses — mail sent FROM these is never logged as an enquiry
// (they're your replies), but a Fwd: from one of them IS read for the
// original enquirer inside it. Add any other staff "send as" addresses here.
var SELF_ADDRESSES = [
  "info@nodice.bar",
  "info@plonkgolf.co.uk",
  "elliot@nodice.bar",
  "rhys@nodice.bar"
];

// (No longer used as a gate — the server now classifies EVERY inbound into a
// genre, so all real mail is captured and sorted. Kept for reference / fallback.)
var ENQUIRY_WORDS = [
  "party", "parties", "book", "booking", "reserve", "reservation",
  "event", "enquir", "inquir", "hire", "private", "function", "birthday",
  "celebrat", "christmas", "xmas", "corporate", "work do", "table",
  "group", "availab", "quote", "deposit", "tournament", "pool", "golf",
  "ping pong", "bingo", "dj", "hen", "stag", "leaving do", "anniversary"
];

// Senders we never turn into enquiries (automated / bulk).
var SKIP_FROM = [
  "no-reply", "noreply", "no_reply", "donotreply", "do-not-reply",
  "mailer-daemon", "postmaster", "notifications@", "notification@",
  "bounce", "newsletter", "mailchimp", "sendgrid", "stripe.com",
  "accounts.google", "calendar-notification", "resend.com", "squarespace"
];

// ---- ONE-TIME SETUP --------------------------------------------------
function setup() {
  getOrCreateLabel_();
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "scanInbox") {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger("scanInbox").timeBased().everyMinutes(5).create();
  Logger.log("Setup complete for " + whoAmI_() + " — scanning every 5 min.");
  scanInbox();
}

// ---- MAIN SCAN -------------------------------------------------------
function scanInbox() {
  var inbox = whoAmI_();
  var label = getOrCreateLabel_();
  var base = LOOKBACK + ' -label:"' + LABEL_NAME + '"';
  var logged = 0, skipped = 0;

  // 1) The inbox — the normal catch.
  var inboxThreads = GmailApp.search('in:inbox ' + base +
    ' -category:promotions -category:social -category:forums', 0, MAX_THREADS);
  for (var i = 0; i < inboxThreads.length; i++) {
    var r = processThread_(inboxThreads[i], label, inbox, false);
    if (r === "logged") logged++; else if (r === "skipped") skipped++;
  }

  // 2) SPAM — Google sometimes mis-files a genuine enquiry (we nearly lost 2).
  //    A real one found here is logged AND moved back into the inbox so it's
  //    visible in Gmail too; junk is left where it is.
  var spamThreads = GmailApp.search('in:spam ' + base, 0, MAX_THREADS);
  for (var j = 0; j < spamThreads.length; j++) {
    var r2 = processThread_(spamThreads[j], label, inbox, true);
    if (r2 === "logged") logged++; else if (r2 === "skipped") skipped++;
  }

  Logger.log("Scan done for " + inbox + " — " + logged + " logged, " + skipped +
    " skipped (inbox + spam).");

  syncThreads(SYNC_LOOKBACK, MAX_SYNC_THREADS);
  pingHeartbeat_(); // tell the CRM the scanner is alive (powers "Last synced")
}

// One heartbeat per trigger run — fires every time, whether or not anything
// synced, so the CRM board can show "Last synced — Xm ago". Best-effort.
function pingHeartbeat_() {
  try {
    UrlFetchApp.fetch(SENT_ENDPOINT, {
      method: "post",
      contentType: "application/json",
      headers: { "apikey": ANON_KEY, "Authorization": "Bearer " + ANON_KEY },
      payload: JSON.stringify({ app: APP_TAG, heartbeat: true }),
      muteHttpExceptions: true
    });
  } catch (e) {
    Logger.log("Heartbeat error: " + e);
  }
}

// ---- THREAD SYNC -----------------------------------------------------
// The whole point of the CRM thread: show the FULL conversation. For every
// recent Gmail conversation (Sent + Inbox), this posts each message so the CRM
// can append:
//   • staff replies typed straight into Gmail (from one of our addresses) as
//     OUTBOUND — including a reply you send from elliot@ and CC info@, and
//   • the customer's follow-up emails in an existing thread as INBOUND
//     (scanInbox only ever creates the FIRST email; follow-ups land here).
// The server matches each message to its enquiry by the Gmail thread, dedupes by
// message id, and never re-adds the original email — so this is safe to run
// every time. Threads with only one message are left to scanInbox (new enquiry).
function syncThreads(lookback, cap) {
  try {
    var threads = GmailApp.search('(in:inbox OR in:sent) ' + lookback, 0, cap);
    var items = buildThreadItems_(threads);
    if (!items.length) { Logger.log("Thread sync — nothing to append."); return 0; }
    postThreadItems_(items, "Thread sync");
    return items.length;
  } catch (e) {
    Logger.log("Thread sync error: " + e);
    return 0;
  }
}

// Turn a set of Gmail threads into sync items (one per message in a multi-
// message conversation). from one of our addresses => 'out', else => 'in'.
function buildThreadItems_(threads) {
  var items = [];
  for (var t = 0; t < threads.length; t++) {
    var msgs = threads[t].getMessages();
    if (msgs.length < 2) continue; // a lone email is a new enquiry (scanInbox)
    var threadMsgIds = [];
    for (var k = 0; k < msgs.length; k++) {
      if (msgs[k].isDraft()) continue; // drafts are not real messages — skip
      threadMsgIds.push(msgs[k].getId());
    }
    for (var m = 0; m < msgs.length; m++) {
      var msg = msgs[m];
      if (msg.isDraft()) continue; // never log Gmail drafts (unsent auto-saves)
      var when = msg.getDate();
      if (!when) continue;
      var from = parseEmail_(msg.getFrom());
      var fromLc = (from.email || "").toLowerCase();
      var dir, toEmail;
      if (isSelfAddress_(fromLc)) {
        dir = "out";
        toEmail = firstCustomerRecipient_(msg); // the customer (To, then Cc)
      } else {
        if (shouldSkipSender_(fromLc)) continue; // automated/bulk — never log
        dir = "in";
        toEmail = "";
      }
      items.push({
        gmail_message_id: msg.getId(),
        direction: dir,
        from_email: fromLc,
        to_email: toEmail,
        thread_message_ids: threadMsgIds,
        sent_at: when.toISOString(),
        subject: msg.getSubject() || "",
        body: (msg.getPlainBody() || "").slice(0, 4000)
      });
    }
  }
  return items;
}

// First recipient (To, then Cc) that is the customer — not one of our own
// addresses and not an automated/bulk address.
function firstCustomerRecipient_(msg) {
  var all = ("" + (msg.getTo() || "") + "," + (msg.getCc() || "")).split(",");
  for (var i = 0; i < all.length; i++) {
    var e = parseEmail_(all[i]).email;
    if (!e) continue;
    var lc = e.toLowerCase();
    if (isSelfAddress_(lc) || shouldSkipSender_(lc)) continue;
    return e;
  }
  return "";
}

// POST a batch of items to the sync endpoint (chunked so one call never gets
// too big). Logs the server's logged/skipped tally.
function postThreadItems_(items, tag) {
  var posted = 0;
  for (var i = 0; i < items.length; i += 200) {
    var chunk = items.slice(i, i + 200);
    try {
      var res = UrlFetchApp.fetch(SENT_ENDPOINT, {
        method: "post",
        contentType: "application/json",
        headers: { "apikey": ANON_KEY, "Authorization": "Bearer " + ANON_KEY },
        payload: JSON.stringify({ app: APP_TAG, items: chunk }),
        muteHttpExceptions: true
      });
      posted += chunk.length;
      Logger.log(tag + " — posted " + chunk.length + " → " + res.getResponseCode() + " " + res.getContentText());
    } catch (e) {
      Logger.log(tag + " post error: " + e);
    }
  }
  return posted;
}

// ---- ONE-OFF BACKFILL ------------------------------------------------
// Run backfillThreads() ONCE from the editor to fill in existing threads now
// (so conversations already on the board get their full history). It looks back
// further than the every-5-min sync and self-continues in 1-min steps until the
// whole window is swept, then stops. Safe to re-run — the server dedupes.
function backfillThreads() {
  removeBackfillTriggers_();
  PropertiesService.getScriptProperties().setProperty("backfill_cursor", "0");
  ScriptApp.newTrigger("backfillStep").timeBased().everyMinutes(1).create();
  Logger.log("Backfill started on " + whoAmI_() + " — will run itself until complete.");
  backfillStep();
}
function backfillStep() {
  var props = PropertiesService.getScriptProperties();
  var cursor = parseInt(props.getProperty("backfill_cursor") || "0", 10);
  var threads = GmailApp.search('(in:inbox OR in:sent) ' + BACKFILL_LOOKBACK, cursor, BACKFILL_BATCH);
  if (!threads.length) {
    removeBackfillTriggers_();
    props.deleteProperty("backfill_cursor");
    Logger.log("BACKFILL COMPLETE on " + whoAmI_() + " — swept " + cursor + " threads.");
    return;
  }
  var items = buildThreadItems_(threads);
  if (items.length) postThreadItems_(items, "Backfill");
  cursor += threads.length;
  props.setProperty("backfill_cursor", String(cursor));
  Logger.log("Backfill step — " + threads.length + " threads (cursor " + cursor + "), " +
    items.length + " messages posted. Continuing next minute…");
}
function removeBackfillTriggers_() {
  var trs = ScriptApp.getProjectTriggers();
  for (var i = 0; i < trs.length; i++) {
    if (trs[i].getHandlerFunction() === "backfillStep") ScriptApp.deleteTrigger(trs[i]);
  }
}

// Process one thread. fromSpam=true means it came from the Spam folder — a
// genuine enquiry found there is rescued back into the inbox. Returns
// "logged", "skipped" or "none".
function processThread_(thread, label, inbox, fromSpam) {
  var messages = thread.getMessages();
  if (!messages.length) { if (!fromSpam) thread.addLabel(label); return "none"; }

  var picked = pickEnquiryMessage_(messages);
  // Only tag junk that's in the inbox — never label things sitting in spam.
  if (!picked) { if (!fromSpam) thread.addLabel(label); return "skipped"; }

  var subject = picked.msg.getSubject() || "";
  var body = (picked.msg.getPlainBody() || "").slice(0, 8000);
  // No keyword gate any more: EVERY real inbound (a human sender, not one of our
  // own addresses and not an automated/bulk sender) is posted. The server
  // classifies each into a genre — enquiries / operations / partnerships /
  // advertising / spam — so nothing is lost: non-enquiries are still recorded
  // and labelled, just filtered out of the CRM's default view. Automated/bulk
  // and our own replies were already dropped by pickEnquiryMessage_ above.

  var payload = {
    app: APP_TAG,
    gmail_message_id: picked.msg.getId(),
    from_name: picked.name,
    from_email: picked.email,
    subject: subject,
    body: body,
    received_at: picked.msg.getDate().toISOString(),
    source_inbox: inbox
  };

  try {
    var res = UrlFetchApp.fetch(ENDPOINT, {
      method: "post",
      contentType: "application/json",
      headers: { "apikey": ANON_KEY, "Authorization": "Bearer " + ANON_KEY },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    if (code >= 200 && code < 300) {
      // Apply the genre label the server chose (CRM/Enquiries, CRM/Spam, …).
      applyGenreLabel_(thread, res);
      // Rescue a genuine enquiry out of spam into the inbox.
      if (fromSpam) { try { thread.moveToInbox(); } catch (e3) {} }
      thread.addLabel(label);
      return "logged";
    }
    Logger.log("Post failed (" + code + "): " + res.getContentText());
    return "none";
  } catch (e) {
    Logger.log("Error posting: " + e);
    return "none";
  }
}

// ---- PICK THE RIGHT MESSAGE -----------------------------------------
// Returns { msg, name, email } for the enquiry in a thread, or null to skip.
// Rules:
//  - A Fwd: from one of YOUR addresses => read the ORIGINAL enquirer from the
//    forwarded body ("From: Name <email>"). That's a real enquiry you passed on.
//  - Otherwise => the first message from an EXTERNAL sender (not one of yours,
//    not an automated/bulk sender).
//  - A thread that is only your own non-forwarded replies => skip.
function pickEnquiryMessage_(messages) {
  for (var i = 0; i < messages.length; i++) {
    var m = messages[i];
    var from = parseEmail_(m.getFrom());
    var fromLc = (from.email || "").toLowerCase();
    var subj = (m.getSubject() || "");
    var isSelf = isSelfAddress_(fromLc);

    if (isSelf) {
      // Only interesting if it's a forward carrying someone else's enquiry.
      if (/^\s*fwd:/i.test(subj)) {
        var orig = parseForwardedSender_(m.getPlainBody() || "");
        if (orig && !isSelfAddress_(orig.email.toLowerCase()) &&
            !shouldSkipSender_(orig.email)) {
          return { msg: m, name: orig.name, email: orig.email };
        }
      }
      continue; // your own reply — ignore
    }

    if (shouldSkipSender_(fromLc)) continue; // automated/bulk
    return { msg: m, name: from.name, email: from.email };
  }
  return null;
}

// ---- HELPERS ---------------------------------------------------------
function whoAmI_() {
  return Session.getActiveUser().getEmail() ||
         Session.getEffectiveUser().getEmail() || "unknown";
}
function getOrCreateLabel_(name) {
  var n = name || LABEL_NAME;
  return GmailApp.getUserLabelByName(n) || GmailApp.createLabel(n);
}
// Apply the genre label the server chose for this thread (e.g. "CRM/Enquiries"),
// nested under "CRM/". Reads gmail_label off email-enquiry's JSON response.
function applyGenreLabel_(thread, res) {
  try {
    var data = JSON.parse(res.getContentText() || "{}");
    var name = data && data.gmail_label;
    if (name && typeof name === "string" && name.indexOf("CRM/") === 0) {
      thread.addLabel(getOrCreateLabel_(name));
    }
  } catch (e) {
    Logger.log("Genre label error: " + e);
  }
}
function parseEmail_(fromHeader) {
  var m = (fromHeader || "").match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: (m[1] || "").trim(), email: (m[2] || "").trim() };
  return { name: "", email: (fromHeader || "").trim() };
}
// Find the first "From: Name <email>" inside a forwarded message body.
function parseForwardedSender_(body) {
  var m = (body || "").match(/From:\s*"?([^"<\n]*?)"?\s*<([^>\s]+@[^>\s]+)>/i);
  if (m) return { name: (m[1] || "").trim(), email: (m[2] || "").trim() };
  // Fallback: a bare "From: someone@x.com"
  var m2 = (body || "").match(/From:\s*([^\s<]+@[^\s>]+)/i);
  if (m2) return { name: "", email: m2[1].trim() };
  return null;
}
function isSelfAddress_(email) {
  var e = (email || "").toLowerCase();
  for (var i = 0; i < SELF_ADDRESSES.length; i++) {
    if (e === SELF_ADDRESSES[i].toLowerCase()) return true;
  }
  return false;
}
function shouldSkipSender_(email) {
  var e = (email || "").toLowerCase();
  if (!e) return true;
  if (isSelfAddress_(e)) return true;
  for (var i = 0; i < SKIP_FROM.length; i++) {
    if (e.indexOf(SKIP_FROM[i]) !== -1) return true;
  }
  return false;
}
function looksLikeEnquiry_(text) {
  if (!ENQUIRY_WORDS.length) return true;
  var t = (text || "").toLowerCase();
  for (var i = 0; i < ENQUIRY_WORDS.length; i++) {
    if (t.indexOf(ENQUIRY_WORDS[i]) !== -1) return true;
  }
  return false;
}
