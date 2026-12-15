/**
 * Sunday Dinner form relay (Google Apps Script web app).
 *
 * The form on the site posts here. This checks the post and hands it to GitHub
 * as a repository_dispatch event; GitHub Actions then draws the print and puts
 * the dinner on the page (scripts/add_dinner.py). The GitHub key stays in this
 * script's properties, out of sight of anyone using the form.
 *
 * It also reads the "Tell us about the dinner" box: a sentence or two goes to a
 * small OpenAI model and comes back as the form's fields, for the person to
 * check before sending. And on Sunday nights it emails Michelle her link.
 *
 * Script properties (Project Settings > Script properties):
 *   GITHUB_TOKEN    fine-grained token, this repository only, Contents: read and write
 *   FORM_KEY        the secret in Michelle's link (…/add/#FORM_KEY); lets her change or remove a dinner
 *   OPENAI_API_KEY  for the description box
 *   REMINDER_TO     who gets the Sunday email, e.g. michelle@example.com (commas for more than one)
 * Deploy > New deployment > Web app: execute as Me, access Anyone.
 * Then run setUpReminder once from the editor (Run menu) to start the Sunday email.
 */
const REPO = 'aaryaa8/sunday-dinner';
const SITE = 'https://michellesundaydinner.aaryaakamdar.com/';
const SENDS_PER_HOUR = 30;
const READS_PER_HOUR = 60;
const TEXT_MODEL = 'gpt-5.4-mini';
const TIME_ZONE = 'America/Los_Angeles';
const REMINDER_HOUR = 21;   // Sunday, 9 to 10pm in San Francisco
// Michelle's key, if it isn't set as the FORM_KEY script property. Left empty in the public copy.
const FORM_KEY_FALLBACK = '';

function doPost(e) {
  let out;
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    out = handle(body, appsScriptEnv());
  } catch (err) {
    out = { ok: false, error: "That didn't go through. Try again in a minute." };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}

function appsScriptEnv() {
  const props = PropertiesService.getScriptProperties();
  return {
    token: props.getProperty('GITHUB_TOKEN') || '',
    openaiKey: props.getProperty('OPENAI_API_KEY') || '',
    formKey: props.getProperty('FORM_KEY') || FORM_KEY_FALLBACK,
    cache: CacheService.getScriptCache(),
    fetch: (url, opts) => {
      const r = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true }, opts));
      return { status: r.getResponseCode(), text: r.getContentText() };
    },
  };
}

function handle(body, env) {
  const no = (error) => ({ ok: false, error: error });
  const trusted = !!env.formKey && typeof body.key === 'string' && body.key === env.formKey;

  if (!trusted) {
    if (String(body.website || '').trim()) return no("That didn't go through.");
    if (!(Number(body.typing_ms) >= 3000)) return no('That was quick. Check the form and press the button again.');
  }

  const gh = { Authorization: 'Bearer ' + env.token, Accept: 'application/vnd.github+json',
               'X-GitHub-Api-Version': '2022-11-28' };
  const dispatch = (payload) => env.fetch('https://api.github.com/repos/' + REPO + '/dispatches', {
    method: 'post', contentType: 'application/json', headers: gh,
    payload: JSON.stringify({ event_type: 'add-dinner', client_payload: payload }),
  });

  if (body.read === true) return read(body, env, trusted);

  if (body.remove === true) {
    if (!trusted) return no('Only Michelle can remove a dinner.');
    const date = String(body.date || '');
    if (!/^20\d\d-\d\d-\d\d$/.test(date)) return no('Pick a date.');
    const r = dispatch({ remove: true, date: date, trusted: true });
    if (r.status !== 204) return no("That didn't go through (GitHub said " + r.status + '). Tell Aaryaa.');
    return { ok: true, date: date, removed: true };
  }

  const d = clean(body.dinner || {});
  if (typeof d === 'string') return no(d);

  const hour = 'sends-' + new Date().toISOString().slice(0, 13);
  const sent = Number(env.cache.get(hour) || 0);
  if (!trusted && sent >= SENDS_PER_HOUR) return no('Lots of dinners sent this hour. Try again later.');

  if (!trusted) {
    const r = env.fetch('https://api.github.com/repos/' + REPO + '/contents/data/dinners.json?ref=main',
                        { headers: Object.assign({}, gh, { Accept: 'application/vnd.github.raw+json' }) });
    if (r.status !== 200) return no("That didn't go through. Try again in a minute.");
    if ((JSON.parse(r.text).dinners || []).some((x) => x.date === d.date)) {
      return no(human(d.date) + ' already has a dinner on the page. Only Michelle can change it.');
    }
  }

  const r = dispatch({ dinner: d, trusted: trusted, new_print: body.new_print === true });
  if (r.status !== 204) return no("That didn't go through (GitHub said " + r.status + '). Tell Aaryaa.');
  env.cache.put(hour, String(sent + 1), 3600);
  return { ok: true, date: d.date };
}

// "Tell us about the dinner": the description box, turned into the form's fields.
// Nothing is saved here; the form fills in and the person checks it and sends it as usual.
const READ_PROMPT = [
  "You turn a host's quick description of one Sunday dinner into the fields of a form.",
  "Read what they wrote and answer JSON only, with exactly these keys:",
  "{\"skipped\": false, \"menu\": [], \"people\": null, \"bottles\": null, \"note\": \"\"}",
  "",
  "- skipped: true only if they say there was no dinner this week.",
  "- menu: each dish or dessert that was cooked or brought, one per item, in the order written.",
  "  Keep their words and any name attached (\"Keira's salad\"). Capitalise the first letter only.",
  "  Fix obvious typos and write out shorthand (\"w\" -> \"with\", \"+\" -> \"and\").",
  "  Split lists, also ones written without commas: \"pasta and two salads\" -> \"Pasta\", \"Two salads\";",
  "  \"olives cheese bread\" -> \"Olives\", \"Cheese\", \"Bread\". Keep one dish's parts together:",
  "  \"chicken with lemons and potatoes\" stays one line.",
  "  Leave out drinks, counts of people or bottles, and anything that is not food.",
  "- people: how many people came, as a whole number. \"About 15\" -> 15, \"12 or 13\" -> 13,",
  "  a range -> its middle, rounded. null if they don't say.",
  "- bottles: how many bottles of wine were drunk, as a whole number, the same way. null if not said.",
  "- note: the one memorable thing about the night, in their own words, at most 160 characters,",
  "  lower case is fine. A spill, a fire, a birthday, a first visit, who did the dishes.",
  "  Never invent anything. Leave it \"\" if there is nothing beyond food and numbers.",
].join('\n');

function read(body, env, trusted) {
  const no = (error) => ({ ok: false, error: error });
  const text = String(body.text || '').trim().slice(0, 1200);
  if (!text) return no('Write a line or two about the dinner first.');
  if (!env.openaiKey) return no("The description box isn't switched on yet. Fill in the form below.");
  const hour = 'reads-' + new Date().toISOString().slice(0, 13);
  const done = Number(env.cache.get(hour) || 0);
  if (!trusted && done >= READS_PER_HOUR) return no('Lots of descriptions read this hour. Fill in the form below.');
  env.cache.put(hour, String(done + 1), 3600);

  const r = env.fetch('https://api.openai.com/v1/chat/completions', {
    method: 'post', contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + env.openaiKey },
    payload: JSON.stringify({ model: TEXT_MODEL, response_format: { type: 'json_object' },
                              messages: [{ role: 'system', content: READ_PROMPT }, { role: 'user', content: text }] }),
  });
  let got;
  try {
    if (r.status !== 200) throw new Error(r.status);
    got = JSON.parse(JSON.parse(r.text).choices[0].message.content);
  } catch (e) {
    return no("Couldn't read that just now. Fill in the form below instead.");
  }
  const count = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 1 && n <= 200 ? n : null; };
  const menu = (Array.isArray(got.menu) ? got.menu : []).map((m) => String(m).trim().slice(0, 80)).filter(Boolean).slice(0, 12);
  return { ok: true, read: {
    skipped: got.skipped === true,
    menu: got.skipped === true ? [] : menu,
    people: count(got.people),
    bottles: count(got.bottles),
    note: String(got.note || '').trim().slice(0, 160),
  } };
}

// Sunday night: email Michelle her link, unless that Sunday's dinner is already on the page.
function sundayReminder() { remind(false); }

// Run this from the editor to see the email now, whatever is on the page.
function sendTestReminder() { remind(true); }

function remind(always) {
  const props = PropertiesService.getScriptProperties();
  const to = props.getProperty('REMINDER_TO') || '';
  if (!to) throw new Error('Set the REMINDER_TO script property to the address(es) to email.');
  const key = props.getProperty('FORM_KEY') || FORM_KEY_FALLBACK;
  const date = Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd');
  if (!always) {
    const r = UrlFetchApp.fetch('https://api.github.com/repos/' + REPO + '/contents/data/dinners.json?ref=main', {
      muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + props.getProperty('GITHUB_TOKEN'), Accept: 'application/vnd.github.raw+json' },
    });
    if (r.getResponseCode() === 200 && (JSON.parse(r.getContentText()).dinners || []).some((d) => d.date === date)) return;
  }
  const m = reminderEmail(date, key);
  MailApp.sendEmail({ to: to, subject: m.subject, body: m.body, htmlBody: m.html, name: 'Sunday Dinner' });
}

function reminderEmail(date, key) {
  const link = SITE + 'add/?date=' + date + (key ? '#' + encodeURIComponent(key) : '');
  const example = 'pasta, Keira’s salad, three pies, about 15 people, 9 bottles, Hank spilled wine on the runner';
  const subject = 'How was Sunday dinner? (' + human(date) + ')';
  const body = 'How was dinner tonight?\n\nA line or two is enough, for example: ' + example + '.\n\n' +
    'Add it here: ' + link + '\n\nNo dinner this week? Open the link and tick "No dinner this week".';
  const html = '<div style="font-family:Georgia,serif;font-size:17px;line-height:1.5;color:#181B2E">' +
    '<p>How was dinner tonight?</p>' +
    '<p>A line or two is enough, for example: <i>' + example + '</i>.</p>' +
    '<p><a href="' + link + '" style="color:#364D8E">Add ' + human(date) + '</a></p>' +
    '<p style="color:#3A3D4C;font-size:15px">No dinner this week? Open the link and tick “No dinner this week”.</p></div>';
  return { subject: subject, body: body, html: html, link: link };
}

// Run once from the editor: emails every Sunday between 9 and 10pm, San Francisco time.
function setUpReminder() {
  ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === 'sundayReminder')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sundayReminder').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(REMINDER_HOUR).inTimezone(TIME_ZONE).create();
}

// The same limits as pipeline/dinner.py, so a mistake shows on the form straight away.
function clean(b) {
  const date = String(b.date || '');
  if (!/^20\d\d-\d\d-\d\d$/.test(date)) return 'Pick a date.';
  const t = new Date(date + 'T12:00:00Z');
  if (isNaN(t) || t.toISOString().slice(0, 10) !== date) return "That date doesn't exist.";
  const d = { date: date };
  if (b.skipped === true) {
    d.skipped = true;
  } else {
    const menu = (Array.isArray(b.menu) ? b.menu : String(b.menu || '').split('\n'))
      .map((m) => String(m).trim().slice(0, 80)).filter(Boolean);
    if (menu.length > 12) return 'Twelve dishes at most.';
    d.menu = menu;
    for (const k of ['people', 'bottles']) {
      if (b[k] === undefined || b[k] === null || b[k] === '') continue;
      const v = Number(b[k]);
      if (!Number.isInteger(v)) return 'The number of ' + k + ' should be a number.';
      if (v < 1 || v > 200) return "That number doesn't look right.";
      d[k] = v;
    }
  }
  const note = String(b.note || '').trim().slice(0, 160);
  if (note) d.note = note;
  if (!d.skipped && !(d.menu && d.menu.length) && !note) return 'Add at least one dish or a note.';
  return d;
}

function human(iso) {
  const M = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
             'August', 'September', 'October', 'November', 'December'];
  const p = iso.split('-').map(Number);
  return p[2] + ' ' + M[p[1] - 1] + ' ' + p[0];
}

if (typeof module !== 'undefined') module.exports = { handle, clean, read, reminderEmail, READ_PROMPT };
