/**
 * Sunday Dinner form relay (Google Apps Script web app).
 *
 * The form on the site posts here. This checks the post and hands it to GitHub
 * as a repository_dispatch event; GitHub Actions then draws the print and puts
 * the dinner on the page (scripts/add_dinner.py). The GitHub key stays in this
 * script's properties, out of sight of anyone using the form.
 *
 * Script properties (Project Settings > Script properties):
 *   GITHUB_TOKEN  fine-grained token, this repository only, Contents: read and write
 *   FORM_KEY      the secret in Michelle's link (…/add/#FORM_KEY); lets her change or remove a dinner
 * Deploy > New deployment > Web app: execute as Me, access Anyone.
 */
const REPO = 'aaryaa8/sunday-dinner';
const SENDS_PER_HOUR = 30;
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

if (typeof module !== 'undefined') module.exports = { handle, clean };
