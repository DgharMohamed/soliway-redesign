// DOM smoke test for the staff pages (Task 12). DEV-ONLY: drives the
// real /checkin and /admin pages in jsdom against scripts/dev-api.mjs
// (fake db seeded with staff + registrations, DEV_NOW pinned to
// Day 1). Not wired into `npm test` — jsdom is not a project
// dependency.
//
// How to run:
//   npm install --no-save jsdom
//   node scripts/smoke-staff.mjs
// (A jsdom installed under /tmp/node_modules is also picked up.)
//
// Covers: PIN login errors, check-in role without day override,
// scan welcome/already_in/re-entry/wrong_day/cancelled/TEST/invalid,
// manual search fallback with camera unavailable, walk-in create +
// duplicate, admin day-override rehearsal scan, admin stats/table/
// export/outbox/anonymize/purge, and the admin-required view for a
// check-in session.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { signQrToken } from '../api/_lib/tokens.js';

let JSDOM;
let VirtualConsole;
try {
  ({ JSDOM, VirtualConsole } = await import('jsdom'));
} catch {
  const fallback = await import('/tmp/node_modules/jsdom/lib/api.js');
  ({ JSDOM, VirtualConsole } = fallback.default ?? fallback);
}

const vc = new VirtualConsole();
vc.on('jsdomError', (e) => console.log('JSDOMERR', e.detail?.message ?? e.message));
vc.on('error', (...a) => console.log('PAGEERR', ...a));

const WT = fileURLToPath(new URL('..', import.meta.url));
const BASE = 'http://127.0.0.1:4176';
let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`);
  if (!cond) failures += 1;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const doorUrl = (reference) =>
  `https://www.soli-ways.online/checkin?t=${reference}.${signQrToken(reference, 'dev-qr-secret')}`;

function startServer() {
  const child = spawn('node', ['scripts/dev-api.mjs', '4176'], {
    cwd: WT,
    env: { ...process.env, REGISTRATION_OPEN: '1', DEV_NOW: '2027-04-13T09:00:00Z' },
    stdio: 'pipe',
  });
  return new Promise((resolve) => {
    child.stdout.on('data', () => resolve(child));
    setTimeout(() => resolve(child), 1500);
  });
}

// Cookie-aware fetch wrapper: Node fetch keeps no jar, so capture
// Set-Cookie from login responses and replay it like a browser.
function makeFetch(jar) {
  return async (u, opts = {}) => {
    if (String(u).includes('/api/checkin/scan')) jar.scanPosts = (jar.scanPosts || 0) + 1;
    const headers = new Headers(opts.headers || {});
    if (jar.cookie) headers.set('cookie', jar.cookie);
    const res = await fetch(new URL(u, BASE), { ...opts, headers });
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const pair = sc.split(';')[0];
      const name = pair.split('=')[0];
      const rest = (jar.cookie || '')
        .split('; ')
        .filter((p) => p && !p.startsWith(name + '='));
      if (!/max-age=0/i.test(sc)) rest.push(pair);
      jar.cookie = rest.join('; ');
    }
    return res;
  };
}

async function loadPage(path, jar, beforeParseExtra) {
  const dom = await JSDOM.fromURL(BASE + path, {
    resources: 'usable',
    runScripts: 'dangerously',
    virtualConsole: vc,
    pretendToBeVisual: true,
    beforeParse(window) {
      window.confirm = () => true;
      window.fetch = makeFetch(jar);
      window.URL.createObjectURL = () => 'blob:fake-download';
      window.URL.revokeObjectURL = () => {};
      if (beforeParseExtra) beforeParseExtra(window);
    },
  });
  await sleep(2200);
  return dom;
}

// Fake door camera: getUserMedia returns a track whose stop() is
// counted, and BarcodeDetector drains a test-controlled queue, so
// the real camera loops run in jsdom (foreign-QR filtering, walk-in
// camera stop/restart).
function installFakeCamera(window) {
  window.__fakeCam = { queue: [], stopped: 0, gum: 0 };
  Object.defineProperty(window.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: async () => {
        window.__fakeCam.gum += 1;
        return {
          getTracks: () => [
            {
              stop() {
                window.__fakeCam.stopped += 1;
              },
            },
          ],
        };
      },
    },
  });
  window.BarcodeDetector = class {
    async detect() {
      const v = window.__fakeCam.queue.shift();
      return v ? [{ rawValue: v }] : [];
    }
  };
  window.HTMLMediaElement.prototype.play = () => Promise.resolve();
  Object.defineProperty(window.HTMLMediaElement.prototype, 'srcObject', {
    configurable: true,
    get() {
      return this._fakeSrcObject || null;
    },
    set(v) {
      this._fakeSrcObject = v;
    },
  });
}

async function login(dom, staffId, pin) {
  const doc = dom.window.document;
  doc.getElementById('staff-picker').value = staffId;
  doc.getElementById('pin-input').value = pin;
  doc.getElementById('login-btn').click();
  await sleep(900);
}

const server = await startServer();
try {
  // --- check-in page, check-in role ---
  const jar = { cookie: '' };
  const dom = await loadPage('/checkin', jar, installFakeCamera);
  const doc = dom.window.document;
  const fakeCam = dom.window.__fakeCam;
  Object.defineProperty(doc.getElementById('camera-video'), 'readyState', {
    get: () => 4,
    configurable: true,
  });
  check('checkin: login view first', doc.getElementById('login-view').hidden === false);
  check('checkin: picker lists both staff', doc.querySelectorAll('#staff-picker option').length === 2);

  await login(dom, 'staff-door', '0000');
  check('checkin: wrong PIN error', doc.getElementById('login-error').textContent.includes('PIN incorrect'));
  check('checkin: still on login after wrong PIN', doc.getElementById('main-view').hidden === true);

  await login(dom, 'staff-door', '5678');
  check('checkin: main view after login', doc.getElementById('main-view').hidden === false);
  check('checkin: staff chip shows accueil', doc.getElementById('staff-chip').textContent.includes('accueil'));
  check('checkin: day override hidden for check-in role', doc.getElementById('day-override-wrap').hidden === true);
  check('checkin: fake camera active after login', doc.getElementById('camera-status').textContent.includes('Caméra active'));
  check('checkin: camera stream running', dom.window.__swCheckin.getState().cameraActive === true);
  check('checkin: manual search visible despite camera', doc.getElementById('search-input') !== null);

  const scan = (raw) => dom.window.__swCheckin.handleScanText(raw);
  await scan(doorUrl('SLW-2027-DEV001'));
  await sleep(700);
  check('scan: welcome panel', doc.getElementById('result-title').textContent === 'Bienvenue !');
  check('scan: welcome name', doc.getElementById('result-name').textContent === 'Amina El Amrani');
  check('scan: welcome tone', doc.getElementById('result-panel').className.includes('tone-welcome'));
  check('scan: no TEST badge for real registration', doc.getElementById('result-test-badge').hidden === true);

  // Foreign QRs in frame (poster, Wi-Fi code, misread) must not
  // touch the panel, beep an invalid, or POST anything.
  fakeCam.queue.push('https://example.com/poster-qr', 'WIFI:S:cafe;;', 'hello');
  await sleep(1200);
  check('camera: foreign QRs ignored, welcome panel untouched', doc.getElementById('result-title').textContent === 'Bienvenue !' && doc.getElementById('result-name').textContent === 'Amina El Amrani');
  check('camera: foreign QRs caused no scan POST', jar.scanPosts === 1);

  await sleep(3200); // identical-code debounce window
  await scan(doorUrl('SLW-2027-DEV001'));
  await sleep(700);
  check('scan: second scan already_in', doc.getElementById('result-title').textContent === 'Déjà entré');
  check('scan: re-entry button shown', doc.getElementById('reentry-btn').hidden === false);
  doc.getElementById('reentry-btn').click();
  await sleep(700);
  check('re-entry: counter updated', doc.getElementById('result-lines').textContent.includes('Réentrées enregistrées : 1'));

  await scan(doorUrl('SLW-2027-DEV002'));
  await sleep(700);
  check('scan: wrong_day panel', doc.getElementById('result-title').textContent === 'Pas inscrit pour aujourd’hui');
  check('scan: wrong_day lists booked day', doc.getElementById('result-lines').textContent.includes('15 avril'));

  // A t-shaped payload from the camera still reaches the API,
  // whose invalid is the door answer for an unknown code.
  fakeCam.queue.push('SLW-2027-NOPE99.badtoken');
  await sleep(900);
  check('camera: t-shaped unknown code -> API invalid panel', doc.getElementById('result-title').textContent === 'Code invalide');

  await scan(doorUrl('SLW-2027-DEV003'));
  await sleep(700);
  check('scan: cancelled panel', doc.getElementById('result-title').textContent === 'Inscription annulée');

  await scan(doorUrl('SLW-2027-DEV004'));
  await sleep(700);
  check('scan: test registration welcomed with TEST badge', doc.getElementById('result-title').textContent === 'Bienvenue !' && doc.getElementById('result-test-badge').hidden === false);

  await scan('hello world');
  await sleep(400);
  check('paste: garbage code invalid', doc.getElementById('result-title').textContent === 'Code invalide');

  // manual search fallback
  const searchInput = doc.getElementById('search-input');
  searchInput.value = 'Omar';
  searchInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  await sleep(1100);
  const omarBtn = doc.querySelector('#search-results .search-result');
  check('search: Omar found', omarBtn !== null && omarBtn.textContent.includes('Omar Farouk'));
  check('search: already-entered marker', omarBtn !== null && omarBtn.textContent.includes('Déjà entré'));
  omarBtn.click();
  await sleep(700);
  check('search: tap gives already_in', doc.getElementById('result-title').textContent === 'Déjà entré');

  // walk-in: new participant (camera must stop while the form is open)
  doc.getElementById('walkin-toggle').click();
  await sleep(400);
  check('walk-in: form shown', doc.getElementById('walkin-section').hidden === false);
  check('walk-in: camera stopped while form open', dom.window.__swCheckin.getState().cameraActive === false && fakeCam.stopped >= 1);
  fakeCam.queue.push(doorUrl('SLW-2027-DEV002')); // would be wrong_day if it scanned
  await sleep(900);
  check('walk-in: QR presented during form entry does not scan', doc.getElementById('result-title').textContent === 'Déjà entré');
  fakeCam.queue.length = 0;
  const gumBeforeBack = fakeCam.gum;
  doc.getElementById('walkin-back').click();
  await sleep(600);
  check('walk-in: Retour au scan restarts camera', dom.window.__swCheckin.getState().cameraActive === true && fakeCam.gum > gumBeforeBack);
  doc.getElementById('walkin-toggle').click();
  await sleep(400);
  check('walk-in: camera stopped again on reopen', dom.window.__swCheckin.getState().cameraActive === false);
  doc.getElementById('wi-first_name').value = 'Nadia';
  doc.getElementById('wi-last_name').value = 'Cherif';
  doc.getElementById('wi-email').value = 'nadia@example.ma';
  doc.getElementById('wi-phone').value = '+212611111111';
  doc.getElementById('wi-city').value = 'Tanger';
  doc.getElementById('wi-profile').value = 'developer';
  doc.getElementById('wi-day-2027-04-13').checked = true;
  const day2 = doc.getElementById('wi-day-2027-04-14');
  day2.checked = true;
  day2.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  const webRadio = [...doc.querySelectorAll('#wi-workshop-am-options input')].find((r) => r.value === 'w-web');
  check('walk-in: workshop radios rendered with counts', webRadio !== undefined && doc.getElementById('wi-workshop-am-options').textContent.includes('inscrits'));
  webRadio.checked = true;
  doc.getElementById('wi-consent').checked = true;
  doc.getElementById('walkin-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(1200);
  check('walk-in: welcome after registration', doc.getElementById('result-title').textContent === 'Bienvenue !');
  check('walk-in: reference shown', /Inscription créée — référence SLW-2027-/.test(doc.getElementById('result-lines').textContent));
  check('walk-in: back to scan view', doc.getElementById('scan-section').hidden === false);

  // walk-in: duplicate email admits against the existing booking
  doc.getElementById('walkin-toggle').click();
  await sleep(300);
  doc.getElementById('wi-first_name').value = 'Amina';
  doc.getElementById('wi-last_name').value = 'El Amrani';
  doc.getElementById('wi-email').value = 'amina.dev@example.ma';
  doc.getElementById('wi-phone').value = '+212600000000';
  doc.getElementById('wi-city').value = 'Tanger';
  doc.getElementById('wi-profile').value = 'student';
  doc.getElementById('wi-day-2027-04-13').checked = true;
  doc.getElementById('wi-consent').checked = true;
  doc.getElementById('walkin-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(1200);
  check('walk-in duplicate: already_in outcome', doc.getElementById('result-title').textContent === 'Déjà entré');
  check('walk-in duplicate: already-registered note', doc.getElementById('result-lines').textContent.includes('Déjà inscrit'));

  // walk-in: hackathon team (Day 4 reveals the team section)
  doc.getElementById('walkin-toggle').click();
  await sleep(300);
  check('walk-in team: section hidden before Day 4', doc.getElementById('wi-team-section').hidden === true);
  const day4 = doc.getElementById('wi-day-2027-04-16');
  day4.checked = true;
  day4.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  check('walk-in team: section shown with Day 4', doc.getElementById('wi-team-section').hidden === false);
  check('walk-in team: third member hidden at size 2', doc.getElementById('wi-member-1').hidden === true);
  const size3 = doc.getElementById('wi-team-size-3');
  size3.checked = true;
  size3.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  check('walk-in team: third member shown at size 3', doc.getElementById('wi-member-1').hidden === false);
  const size2 = doc.getElementById('wi-team-size-2');
  size2.checked = true;
  size2.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  doc.getElementById('wi-first_name').value = 'Sara';
  doc.getElementById('wi-last_name').value = 'Leader';
  doc.getElementById('wi-email').value = 'sara.leader@example.ma';
  doc.getElementById('wi-phone').value = '+212622222222';
  doc.getElementById('wi-city').value = 'Tanger';
  doc.getElementById('wi-profile').value = 'developer';
  doc.getElementById('wi-day-2027-04-13').checked = true;
  doc.getElementById('wi-team-name').value = 'Smoke Team';
  doc.getElementById('wi-m0-first_name').value = 'Karim';
  doc.getElementById('wi-m0-last_name').value = 'Mate';
  doc.getElementById('wi-m0-email').value = 'karim.mate@example.ma';
  doc.getElementById('wi-m0-phone').value = '+212633333333';
  doc.getElementById('wi-m0-city').value = 'Tanger';
  doc.getElementById('wi-m0-profile').value = 'student';
  doc.getElementById('wi-consent').checked = true;
  doc.getElementById('walkin-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(1500);
  check('walk-in team: leader welcome', doc.getElementById('result-title').textContent === 'Bienvenue !');
  check('walk-in team: team line shown', doc.getElementById('result-lines').textContent.includes('Smoke Team'));
  check('walk-in team: member line shown', doc.getElementById('result-lines').textContent.includes('Karim Mate'));

  doc.getElementById('logout-btn').click();
  await sleep(600);
  check('checkin: logout returns to login', doc.getElementById('login-view').hidden === false);

  // --- check-in page, admin rehearsal day override ---
  await login(dom, 'staff-admin', '1234');
  check('admin on checkin: day override visible', doc.getElementById('day-override-wrap').hidden === false);
  const daySelect = doc.getElementById('day-select');
  daySelect.value = '2027-04-14';
  daySelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  await scan(doorUrl('SLW-2027-DEV001'));
  await sleep(800);
  check('rehearsal Day 2: welcome', doc.getElementById('result-title').textContent === 'Bienvenue !');
  check('rehearsal Day 2: morning workshop shown', doc.getElementById('result-lines').textContent.includes('Développement Web'));
  check('rehearsal Day 2: afternoon workshop shown', doc.getElementById('result-lines').textContent.includes('AI Automation — n8n'));
  dom.window.close();

  // --- admin page ---
  const adminJar = { cookie: '' };
  let downloadName = '';
  const adom = await loadPage('/admin', adminJar, (window) => {
    window.HTMLAnchorElement.prototype.click = function () {
      downloadName = this.download || '';
    };
  });
  const adoc = adom.window.document;
  const pickerText = adoc.getElementById('staff-picker').textContent;
  check('admin: picker lists admins only', pickerText.includes('Admin Démo') && !pickerText.includes('Accueil Démo'));

  await login(adom, 'staff-admin', '9999');
  check('admin: wrong PIN error', adoc.getElementById('login-error').textContent.includes('PIN incorrect'));

  await login(adom, 'staff-admin', '1234');
  await sleep(800);
  check('admin: main view after login', adoc.getElementById('main-view').hidden === false);
  check('admin: active count excludes test', adoc.getElementById('stat-active').textContent === '6');
  check('admin: cancelled count', adoc.getElementById('stat-cancelled').textContent === '1');
  check('admin: by-day lists Jour 1', adoc.getElementById('stats-by-day').textContent.includes('Jour 1'));
  check('admin: workshops list Développement Web', adoc.getElementById('stats-workshops').textContent.includes('Développement Web'));
  check('admin: attendees include Amina', adoc.getElementById('attendees-body').textContent.includes('Amina El Amrani'));
  check('admin: test rows hidden by default', !adoc.getElementById('attendees-body').textContent.includes('Test Participant'));

  // --- check-in log (fix wave item 9) ---
  check('admin: journal defaults to Jour 1 listing Omar', adoc.getElementById('checkins-body').textContent.includes('Omar Farouk') && /[1-9]\d* entrée\(s\)/.test(adoc.getElementById('checkins-count').textContent));
  const checkinsDay = adoc.getElementById('checkins-day');
  checkinsDay.value = '2027-04-14';
  checkinsDay.dispatchEvent(new adom.window.Event('change', { bubbles: true }));
  await sleep(900);
  const journalText = adoc.getElementById('checkins-body').textContent;
  check('admin: journal lists the door entry with staff name', journalText.includes('Amina El Amrani') && journalText.includes('Admin Démo'));
  check('admin: journal shows the réentrée', journalText.includes('SLW-2027-DEV001'));
  check('admin: journal count for Jour 2', /[1-9]\d* entrée\(s\)/.test(adoc.getElementById('checkins-count').textContent));

  const toggle = adoc.getElementById('include-test');
  toggle.checked = true;
  toggle.dispatchEvent(new adom.window.Event('change', { bubbles: true }));
  await sleep(700);
  check('admin: test rows shown with toggle + TEST badge', adoc.getElementById('attendees-body').textContent.includes('Test Participant') && adoc.getElementById('attendees-body').textContent.includes('TEST'));
  check('admin: active count includes test with toggle', adoc.getElementById('stat-active').textContent === '7');
  toggle.checked = false;
  toggle.dispatchEvent(new adom.window.Event('change', { bubbles: true }));
  await sleep(700);

  const attSearch = adoc.getElementById('att-search');
  attSearch.value = 'Nadia';
  attSearch.dispatchEvent(new adom.window.Event('input', { bubbles: true }));
  await sleep(1100);
  check('admin: search filters to Nadia', adoc.getElementById('attendees-body').textContent.includes('Nadia Cherif') && !adoc.getElementById('attendees-body').textContent.includes('Amina'));
  attSearch.value = '';
  attSearch.dispatchEvent(new adom.window.Event('input', { bubbles: true }));
  await sleep(1100);

  adoc.getElementById('export-btn').click();
  await sleep(900);
  check('admin: CSV download triggered with server filename', /^soliways-registrations-\d{4}-\d{2}-\d{2}\.csv$/.test(downloadName));

  adoc.getElementById('outbox-btn').click();
  await sleep(900);
  check('admin: outbox result reported', adoc.getElementById('outbox-result').textContent.includes('envoyés'));

  const omarRow = [...adoc.querySelectorAll('#attendees-body tr')].find((tr) => tr.textContent.includes('Omar Farouk'));
  check('admin: Omar row present', omarRow !== undefined);
  omarRow.querySelector('.anonymize-btn').click();
  await sleep(1200);
  check('admin: anonymize scrubs email', adoc.getElementById('attendees-body').textContent.includes('anon-SLW-2027-DEV005@deleted.invalid'));
  check('admin: anonymize kills name', !adoc.getElementById('attendees-body').textContent.includes('Omar Farouk'));

  adoc.getElementById('purge-btn').click();
  await sleep(1200);
  check('admin: purge reports deletion', adoc.getElementById('purge-result').textContent.includes('1 inscription(s) de test supprimée(s)'));
  toggle.checked = true;
  toggle.dispatchEvent(new adom.window.Event('change', { bubbles: true }));
  await sleep(900);
  check('admin: test participant gone after purge', !adoc.getElementById('attendees-body').textContent.includes('Test Participant'));

  // --- admin launch batch sends (Task 13) ---
  adoc.getElementById('reminders-btn').click();
  await sleep(1200);
  const remindersFirst = adoc.getElementById('reminders-result').textContent;
  check('admin: reminders enqueued for active registrations', /Rappels : [1-9]\d* mis en file/.test(remindersFirst));
  adoc.getElementById('reminders-btn').click();
  await sleep(1200);
  check('admin: reminders second run enqueues nothing (idempotent)', adoc.getElementById('reminders-result').textContent.includes('Rappels : 0 mis en file'));

  const notifyCsv = 'email,locale\nnotify1@example.ma,fr\nnotify2@example.ma,en\nNOTIFY1@example.ma,fr\nbad-row\n';
  const fileInput = adoc.getElementById('announcement-file');
  const notifyFile = new adom.window.File([notifyCsv], 'notify.csv', { type: 'text/csv' });
  Object.defineProperty(fileInput, 'files', { value: [notifyFile], configurable: true });
  adoc.getElementById('announcement-btn').click();
  await sleep(1200);
  const announcementFirst = adoc.getElementById('announcement-result').textContent;
  check('admin: announcement enqueues 2 unique addresses', announcementFirst.includes('Annonce : 2 adresses mises en file'));
  check('admin: announcement reports duplicate + invalid', announcementFirst.includes('1 déjà servies') && announcementFirst.includes('1 lignes invalides'));
  adoc.getElementById('announcement-btn').click();
  await sleep(1200);
  check('admin: announcement second run enqueues nothing', adoc.getElementById('announcement-result').textContent.includes('Annonce : 0 adresses mises en file'));
  adom.window.close();

  // --- admin page with a check-in session -> admin-required view ---
  const doorJar = { cookie: '' };
  const doorFetch = makeFetch(doorJar);
  await doorFetch('/api/staff/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ staff_id: 'staff-door', pin: '5678' }),
  });
  const ddom = await loadPage('/admin', doorJar);
  check('admin: check-in session sees admin-required view', ddom.window.document.getElementById('admin-required-view').hidden === false);
  check('admin: check-in session cannot see main view', ddom.window.document.getElementById('main-view').hidden === true);
  ddom.window.close();
} finally {
  server.kill();
}

console.log(failures === 0 ? 'SMOKE OK' : `SMOKE ${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
