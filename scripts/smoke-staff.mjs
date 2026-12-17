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
  // Direction C door: outcome card kind, reference line, next action.
  check('door: welcome kind class', doc.getElementById('result-panel').className.includes('kind-welcome'));
  check('door: welcome reference line', doc.getElementById('result-lines').textContent.includes('Référence SLW-2027-DEV001'));
  check('door: welcome next action', doc.getElementById('result-next-btn').hidden === false && doc.getElementById('result-next-btn').textContent.includes('suivant'));
  check('door: team-less welcome has no team line', doc.getElementById('result-team').hidden === true);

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
  check('door: already_in refuse action shown', doc.getElementById('result-refuse-btn').hidden === false);
  doc.getElementById('result-refuse-btn').click();
  await sleep(200);
  check('door: refuse dismisses the outcome card', doc.getElementById('result-panel').hidden === true);

  await scan(doorUrl('SLW-2027-DEV002'));
  await sleep(700);
  check('scan: wrong_day panel', doc.getElementById('result-title').textContent === 'Pas inscrit pour aujourd’hui');
  check('scan: wrong_day lists booked day', doc.getElementById('result-lines').textContent.includes('15 avril'));
  // Direction C door: wrong_day offers on-site registration, which
  // opens the walk-in form with only today pre-checked (today is
  // not an event day in dev, so no day is checked) and e-mail focus.
  check('door: wrong_day walk-in action shown', doc.getElementById('result-walkin-btn').hidden === false);
  doc.getElementById('result-walkin-btn').click();
  await sleep(400);
  check('door: wrong_day opens walk-in', doc.getElementById('walkin-section').hidden === false);
  check('door: walk-in e-mail focused', doc.activeElement === doc.getElementById('wi-email'));
  check('door: walk-in no guessed days', doc.getElementById('wi-day-2027-04-15').checked === false);
  doc.getElementById('walkin-back').click();
  await sleep(400);

  // A t-shaped payload from the camera still reaches the API,
  // whose invalid is the door answer for an unknown code.
  fakeCam.queue.push('SLW-2027-NOPE99.badtoken');
  await sleep(900);
  check('camera: t-shaped unknown code -> API invalid panel', doc.getElementById('result-title').textContent === 'Code invalide');

  await scan(doorUrl('SLW-2027-DEV003'));
  await sleep(700);
  check('scan: cancelled panel', doc.getElementById('result-title').textContent === 'Inscription annulée');
  // Review Focus 3: cancelled outcome shows the cancellation date.
  check('door: cancelled date line', doc.getElementById('result-lines').textContent.includes('Annulée le 2 avril 2027'));
  check('door: cancelled next action', doc.getElementById('result-next-btn').hidden === false && doc.getElementById('result-next-btn').textContent === 'Compris — suivant');

  await scan(doorUrl('SLW-2027-DEV004'));
  await sleep(700);
  check('scan: test registration welcomed with TEST badge', doc.getElementById('result-title').textContent === 'Bienvenue !' && doc.getElementById('result-test-badge').hidden === false);
  // Review Focus 3: the test team member's card shows TEST + team.
  check('door: team line on outcome card', doc.getElementById('result-team').hidden === false && doc.getElementById('result-team').textContent.includes('Dev Test Team · membre'));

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
  check('door: search row team chip', omarBtn !== null && omarBtn.textContent.includes('Dev Test Team · chef d’équipe'));
  check('door: search row reference chip', omarBtn !== null && omarBtn.textContent.includes('SLW-2027-DEV005'));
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
  check('door: walk-in workshops hidden before Day 2', doc.getElementById('wi-workshops-fieldset').hidden === true);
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
  const soloRefs = doc.getElementById('result-lines').textContent.match(/SLW-2027-[A-Z0-9]+/g) || [];
  check('walk-in: reference shown exactly once', soloRefs.length === 1);
  check('walk-in: confirmation e-mail note for the new solo registration', doc.getElementById('result-lines').textContent.includes('envoyés par e-mail à chaque personne'));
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
  check('walk-in: leader tag hidden without Day 4', doc.getElementById('wi-leader-tag').hidden === true);
  const day4 = doc.getElementById('wi-day-2027-04-16');
  day4.checked = true;
  day4.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  check('walk-in team: section shown with Day 4', doc.getElementById('wi-team-section').hidden === false);
  check('walk-in: leader tag shown with Day 4', doc.getElementById('wi-leader-tag').hidden === false);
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
  check('door: walk-in per-person result rows', doc.getElementById('result-lines').textContent.includes('Entré ✓'));
  check('door: walk-in reset action', doc.getElementById('result-next-btn').textContent === 'Scanner le suivant');

  // walk-in: 3-member team via the roster add slot
  doc.getElementById('walkin-toggle').click();
  await sleep(300);
  const day4b = doc.getElementById('wi-day-2027-04-16');
  day4b.checked = true;
  day4b.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  check('door: roster add slot shown at size 2', doc.getElementById('wi-add-member').hidden === false);
  const wiChip = doc.querySelector('[data-profile-for="wi-m0-profile"] [data-profile="student"]');
  check('door: walk-in member profile chips exist', Boolean(wiChip) && doc.getElementById('wi-m0-profile').classList.contains('visually-hidden'));
  if (wiChip) wiChip.click();
  check('door: walk-in chip sets hidden select + pressed', doc.getElementById('wi-m0-profile').value === 'student' && wiChip.getAttribute('aria-pressed') === 'true');
  check('door: segmented starts at 2 membres', doc.getElementById('wi-team-size-seg-2').getAttribute('aria-pressed') === 'true' && doc.getElementById('wi-team-size-seg-3').getAttribute('aria-pressed') === 'false');
  doc.getElementById('wi-team-size-seg-3').click();
  await sleep(200);
  check('door: segmented 3 reveals member 3 + focuses its first field', doc.getElementById('wi-member-1').hidden === false && doc.getElementById('wi-team-size-3').checked === true && doc.activeElement === doc.getElementById('wi-m1-first_name'));
  check('door: segmented 3 pressed state syncs', doc.getElementById('wi-team-size-seg-3').getAttribute('aria-pressed') === 'true' && doc.getElementById('wi-team-size-seg-2').getAttribute('aria-pressed') === 'false');
  doc.getElementById('wi-team-size-seg-2').click();
  await sleep(200);
  check('door: segmented 2 hides member 3 again', doc.getElementById('wi-member-1').hidden === true && doc.getElementById('wi-team-size-2').checked === true && doc.getElementById('wi-team-size-seg-2').getAttribute('aria-pressed') === 'true');
  doc.getElementById('wi-add-member').click();
  await sleep(200);
  check('door: add slot reveals member 3', doc.getElementById('wi-member-1').hidden === false && doc.getElementById('wi-team-size-3').checked === true);
  check('door: add slot syncs segmented state', doc.getElementById('wi-team-size-seg-3').getAttribute('aria-pressed') === 'true');
  check('door: add slot hidden at size 3', doc.getElementById('wi-add-member').hidden === true);
  doc.getElementById('wi-first_name').value = 'Lina';
  doc.getElementById('wi-last_name').value = 'Leader';
  doc.getElementById('wi-email').value = 'lina.leader@example.ma';
  doc.getElementById('wi-phone').value = '+212644444444';
  doc.getElementById('wi-city').value = 'Tanger';
  doc.getElementById('wi-profile').value = 'developer';
  doc.getElementById('wi-day-2027-04-13').checked = true;
  doc.getElementById('wi-team-name').value = 'Roster Team';
  doc.getElementById('wi-m0-first_name').value = 'Mouna';
  doc.getElementById('wi-m0-last_name').value = 'Mate';
  doc.getElementById('wi-m0-email').value = 'mouna.mate@example.ma';
  doc.getElementById('wi-m0-phone').value = '+212655555555';
  doc.getElementById('wi-m0-city').value = 'Tanger';
  doc.getElementById('wi-m0-profile').value = 'student';
  doc.getElementById('wi-m0-email').dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  check('door: roster member completion status', doc.getElementById('wi-m0-card-status').textContent.includes('complet ✓'));
  check('door: roster leader name mirrored', doc.getElementById('wi-leader-name').textContent.includes('Lina Leader'));
  doc.getElementById('wi-m1-first_name').value = 'Rami';
  doc.getElementById('wi-m1-last_name').value = 'Mate';
  doc.getElementById('wi-m1-email').value = 'rami.mate@example.ma';
  doc.getElementById('wi-m1-phone').value = '+212666666666';
  doc.getElementById('wi-m1-city').value = 'Tanger';
  doc.getElementById('wi-m1-profile').value = 'designer';
  doc.getElementById('wi-consent').checked = true;
  doc.getElementById('walkin-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(1500);
  const rosterText = doc.getElementById('result-lines').textContent;
  check('door: 3-member walk-in result rows', rosterText.includes('Lina Leader') && rosterText.includes('Mouna Mate') && rosterText.includes('Rami Mate'));
  check('door: 3-member walk-in entered labels', (rosterText.match(/Entré ✓/g) || []).length >= 3);
  check('door: all-new team note promises each person an e-mail', rosterText.includes('envoyés par e-mail à chaque personne'));
  doc.getElementById('result-next-btn').click();
  await sleep(200);
  check('door: reset returns to scanner', doc.getElementById('result-panel').hidden === true && doc.getElementById('scan-section').hidden === false);

  // walk-in team with a member who already belongs to another team
  // (Omar leads the seeded Dev Test Team): that member gets no door
  // e-mail, so the confirmation note must be scoped, never
  // "à chaque personne".
  doc.getElementById('walkin-toggle').click();
  await sleep(300);
  doc.getElementById('wi-first_name').value = 'Sara';
  doc.getElementById('wi-last_name').value = 'Nouvelle';
  doc.getElementById('wi-email').value = 'sara.nouvelle@example.ma';
  doc.getElementById('wi-phone').value = '+212677777777';
  doc.getElementById('wi-city').value = 'Tanger';
  doc.getElementById('wi-profile').value = 'student';
  doc.getElementById('wi-day-2027-04-13').checked = true;
  const day4Mixed = doc.getElementById('wi-day-2027-04-16');
  day4Mixed.checked = true;
  day4Mixed.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  doc.getElementById('wi-team-name').value = 'Mixed Team';
  doc.getElementById('wi-m0-first_name').value = 'Omar';
  doc.getElementById('wi-m0-last_name').value = 'Farouk';
  doc.getElementById('wi-m0-email').value = 'omar.dev@example.ma';
  doc.getElementById('wi-m0-phone').value = '+212688888888';
  doc.getElementById('wi-m0-city').value = 'Tanger';
  doc.getElementById('wi-m0-profile').value = 'developer';
  // Third member keeps the new team at 2 active (Omar stays with
  // Dev Test Team), so the admin below-minimum assertions below
  // keep their meaning.
  doc.getElementById('wi-add-member').click();
  await sleep(200);
  doc.getElementById('wi-m1-first_name').value = 'Imane';
  doc.getElementById('wi-m1-last_name').value = 'Nouvelle';
  doc.getElementById('wi-m1-email').value = 'imane.nouvelle@example.ma';
  doc.getElementById('wi-m1-phone').value = '+212612121212';
  doc.getElementById('wi-m1-city').value = 'Tanger';
  doc.getElementById('wi-m1-profile').value = 'designer';
  doc.getElementById('wi-consent').checked = true;
  doc.getElementById('walkin-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(1500);
  check('walk-in mixed team: leader welcome', doc.getElementById('result-title').textContent === 'Bienvenue !');
  const mixedText = doc.getElementById('result-lines').textContent;
  check('walk-in mixed team: other-team member line shown', mixedText.includes('Omar Farouk'));
  check('walk-in mixed team: mail note scoped (no promise to the other-team member)', !mixedText.includes('à chaque personne') && mixedText.includes('rattachées'));
  doc.getElementById('result-next-btn').click();
  await sleep(200);

  // walk-in no-entry: a new solo registration for another day only.
  doc.getElementById('walkin-toggle').click();
  await sleep(300);
  doc.getElementById('wi-first_name').value = 'Karim';
  doc.getElementById('wi-last_name').value = 'PlusTard';
  doc.getElementById('wi-email').value = 'karim.plustard@example.ma';
  doc.getElementById('wi-phone').value = '+212699999999';
  doc.getElementById('wi-city').value = 'Tanger';
  doc.getElementById('wi-profile').value = 'other';
  doc.getElementById('wi-day-2027-04-15').checked = true;
  doc.getElementById('wi-consent').checked = true;
  doc.getElementById('walkin-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(1500);
  check('walk-in no-entry: title Inscription créée', doc.getElementById('result-title').textContent === 'Inscription créée');
  check('walk-in no-entry: not-today line', doc.getElementById('result-lines').textContent.includes('Pas d’entrée aujourd’hui'));
  doc.getElementById('result-next-btn').click();
  await sleep(200);

  // walk-in no-entry: a teamless duplicate leader (DEV002, Day 3
  // only) attaches to a new Day-4 team — the card must say
  // "Déjà inscrit", not "Inscription créée".
  doc.getElementById('walkin-toggle').click();
  await sleep(300);
  doc.getElementById('wi-first_name').value = 'Yassir';
  doc.getElementById('wi-last_name').value = 'Test';
  doc.getElementById('wi-email').value = 'yassir.dev@example.ma';
  doc.getElementById('wi-phone').value = '+212600000001';
  doc.getElementById('wi-city').value = 'Tanger';
  doc.getElementById('wi-profile').value = 'developer';
  const day4Attach = doc.getElementById('wi-day-2027-04-16');
  day4Attach.checked = true;
  day4Attach.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  doc.getElementById('wi-team-name').value = 'Attach Team';
  doc.getElementById('wi-m0-first_name').value = 'Nour';
  doc.getElementById('wi-m0-last_name').value = 'Nouvelle';
  doc.getElementById('wi-m0-email').value = 'nour.nouvelle@example.ma';
  doc.getElementById('wi-m0-phone').value = '+212610101010';
  doc.getElementById('wi-m0-city').value = 'Tanger';
  doc.getElementById('wi-m0-profile').value = 'student';
  doc.getElementById('wi-consent').checked = true;
  doc.getElementById('walkin-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(1500);
  check('walk-in no-entry duplicate leader: title Déjà inscrit', doc.getElementById('result-title').textContent === 'Déjà inscrit');
  check('walk-in no-entry duplicate leader: leader line says already registered', doc.getElementById('result-lines').textContent.includes('Déjà inscrit — pas aujourd’hui'));
  doc.getElementById('result-next-btn').click();
  await sleep(200);

  doc.getElementById('logout-btn').click();
  await sleep(600);
  check('checkin: logout returns to login', doc.getElementById('login-view').hidden === false);

  // --- check-in page, admin rehearsal day override ---
  await login(dom, 'staff-admin', '1234');
  check('admin on checkin: day override visible', doc.getElementById('day-override-wrap').hidden === false);
  const daySelect = doc.getElementById('day-select');
  daySelect.value = '2027-04-14';
  daySelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  check('door: rehearsal chip visible with override', doc.getElementById('rehearsal-chip').hidden === false && doc.getElementById('rehearsal-chip').textContent.includes('Répétition'));
  check('door: day title follows override', doc.getElementById('door-day-title').textContent.includes('Jour 2'));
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
  // Audit M7: the public list is id+name only, so the picker lists
  // every staff account by name with no role labels.
  check('admin: picker lists staff names without roles', pickerText.includes('Admin Démo') && pickerText.includes('Accueil Démo') && !pickerText.includes('— admin') && !pickerText.includes('— accueil'));

  await login(adom, 'staff-admin', '9999');
  check('admin: wrong PIN error', adoc.getElementById('login-error').textContent.includes('PIN incorrect'));

  await login(adom, 'staff-admin', '1234');
  await sleep(800);
  check('admin: main view after login', adoc.getElementById('main-view').hidden === false);
  // 3 active seeds + Nadia + Sara/Karim + Lina/Mouna/Rami walk-ins
  // + Sara Nouvelle/Imane (Mixed Team) + Karim PlusTard + Nour
  // Nouvelle (fix-wave walk-ins; Omar and DEV002 already counted).
  check('admin: active count excludes test', adoc.getElementById('stat-active').textContent === '13');
  check('admin: cancelled count', adoc.getElementById('stat-cancelled').textContent === '1');
  check('admin: by-day lists Jour 1', adoc.getElementById('stats-by-day').textContent.includes('Jour 1'));
  check('admin: workshops list Développement Web', adoc.getElementById('stats-workshops').textContent.includes('Développement Web'));
  check('admin: attendees include Amina', adoc.getElementById('attendees-body').textContent.includes('Amina El Amrani'));
  check('admin: test rows hidden by default', !adoc.getElementById('attendees-body').textContent.includes('Test Participant'));

  // --- Direction C admin: day pills, team health, attendee chips ---
  const pill16 = [...adoc.querySelectorAll('#day-pills .pill')].find((b) => b.getAttribute('data-day') === '2027-04-16');
  check('admin: day pills rendered', pill16 !== undefined);
  pill16.click();
  await sleep(900);
  const day16Text = adoc.getElementById('attendees-body').textContent;
  check('admin: Jour 4 pill filters attendees', day16Text.includes('Omar Farouk') && day16Text.includes('Sara Leader') && !day16Text.includes('Amina El Amrani') && !day16Text.includes('Nadia Cherif'));
  check('admin: Jour 4 note names hackathon teams', adoc.getElementById('day-note').textContent.toLowerCase().includes('hackathon'));
  check('admin: check-ins card scoped to Jour 4', adoc.getElementById('stat-checkins-label').textContent.includes('Jour 4'));
  const pillAll = [...adoc.querySelectorAll('#day-pills .pill')].find((b) => b.getAttribute('data-day') === '');
  pillAll.click();
  await sleep(900);
  check('admin: Toutes pill restores attendees', adoc.getElementById('attendees-body').textContent.includes('Amina El Amrani'));

  const teamsText = adoc.getElementById('teams-body').textContent;
  check('admin: below-minimum team alerts (toggle off)', teamsText.includes('Dev Test Team') && teamsText.includes('Sous le minimum'));
  check('admin: duo team is à surveiller', teamsText.includes('Smoke Team') && teamsText.includes('À surveiller'));
  check('admin: teams count line names below-minimum', adoc.getElementById('teams-count-line').textContent.includes('sous le minimum'));
  check('admin: teams card sub-line names below-minimum', adoc.getElementById('stat-teams-sub').textContent.includes('sous le minimum'));
  const omarRowEarly = [...adoc.querySelectorAll('#attendees-body tr')].find((tr) => tr.textContent.includes('Omar Farouk'));
  check('admin: real leader chip truthful with toggle off', omarRowEarly !== undefined && omarRowEarly.textContent.includes('Dev Test Team · chef'));
  const saraRow = [...adoc.querySelectorAll('#attendees-body tr')].find((tr) => tr.textContent.includes('Sara Leader'));
  check('admin: walk-in leader chip shown', saraRow !== undefined && saraRow.textContent.includes('Smoke Team · chef'));
  const aminaRow = [...adoc.querySelectorAll('#attendees-body tr')].find((tr) => tr.textContent.includes('Amina El Amrani'));
  check('admin: team-less attendee shows Sans équipe', aminaRow !== undefined && aminaRow.textContent.includes('Sans équipe'));
  const teamsSearch = adoc.getElementById('teams-search');
  teamsSearch.value = 'smoke';
  teamsSearch.dispatchEvent(new adom.window.Event('input', { bubbles: true }));
  await sleep(300);
  check('admin: team search filters rows', adoc.getElementById('teams-body').textContent.includes('Smoke Team') && !adoc.getElementById('teams-body').textContent.includes('Dev Test Team'));
  teamsSearch.value = '';
  teamsSearch.dispatchEvent(new adom.window.Event('input', { bubbles: true }));
  await sleep(300);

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
  const testRow = [...adoc.querySelectorAll('#attendees-body tr')].find((tr) => tr.textContent.includes('Test Participant'));
  check('admin: test row chip truthful with toggle on', testRow !== undefined && testRow.textContent.includes('Dev Test Team') && testRow.textContent.includes('TEST'));
  check('admin: mixed team à surveiller with toggle on', adoc.getElementById('teams-body').textContent.includes('Dev Test Team') && !adoc.getElementById('teams-body').textContent.includes('Sous le minimum'));
  check('admin: active count includes test with toggle', adoc.getElementById('stat-active').textContent === '14');
  toggle.checked = false;
  toggle.dispatchEvent(new adom.window.Event('change', { bubbles: true }));
  await sleep(700);

  const attSearch = adoc.getElementById('att-search');
  attSearch.value = 'Nadia';
  attSearch.dispatchEvent(new adom.window.Event('input', { bubbles: true }));
  await sleep(1100);
  check('admin: search filters to Nadia', adoc.getElementById('attendees-body').textContent.includes('Nadia Cherif') && !adoc.getElementById('attendees-body').textContent.includes('Amina'));
  attSearch.value = 'zzzz';
  attSearch.dispatchEvent(new adom.window.Event('input', { bubbles: true }));
  await sleep(1100);
  check('admin: empty state on no search results', adoc.getElementById('att-empty').hidden === false && adoc.getElementById('attendees-body').textContent.trim() === '');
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
    // Staff POSTs require the first-party client header (audit M3).
    headers: { 'content-type': 'application/json', 'x-sw-client': '1' },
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
