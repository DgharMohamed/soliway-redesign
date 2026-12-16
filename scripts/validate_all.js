/**
 * Static SEO / AI-readability checks for the deployed `frontend/` directory.
 * Run with: node scripts/validate_all.js
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const frontend = path.join(root, 'frontend');
const errors = [];
const warnings = [];

const read = (file) => fs.readFileSync(path.join(frontend, file), 'utf8');
const check = (condition, message) => {
  if (!condition) errors.push(message);
};

// --- HTML pages -----------------------------------------------------------
const pages = [
  {
    file: 'index.html',
    lang: 'fr',
    canonical: 'https://www.soli-ways.online/',
    ogUrl: 'https://www.soli-ways.online/',
    startDate: '2027-04-13T14:00:00+00:00',
    endDate: '2027-04-16',
    breadcrumb: false
  },
  {
    file: 'en.html',
    lang: 'en',
    canonical: 'https://www.soli-ways.online/en',
    ogUrl: 'https://www.soli-ways.online/en',
    startDate: '2027-04-13T14:00:00+00:00',
    endDate: '2027-04-16',
    breadcrumb: true
  }
];

const linkTargets = new Set();
const fragmentTargets = new Map();

for (const page of pages) {
  const html = read(page.file);
  const label = page.file;

  check(/^<!doctype html>/i.test(html), `${label}: missing HTML5 doctype`);
  check(/<head\b[\s\S]*?<\/head>/i.test(html), `${label}: missing complete head element`);
  check(/<body\b[\s\S]*?<\/body>/i.test(html), `${label}: missing complete body element`);
  check(new RegExp(`<html lang="${page.lang}"`).test(html), `${label}: html lang must be ${page.lang}`);
  check(/<meta name="viewport" content="width=device-width/i.test(html), `${label}: missing mobile viewport metadata`);
  check(/<meta name="robots" content="index, follow">/.test(html), `${label}: page must be indexable`);

  const title = html.match(/<title>([^<]+)<\/title>/);
  check(title, `${label}: missing <title>`);
  if (title) {
    check(title[1].length >= 30 && title[1].length <= 65, `${label}: title length ${title[1].length} (expected 30-65)`);
  }

  const description = html.match(/<meta name="description" content="([^"]+)"/);
  check(description, `${label}: missing meta description`);
  if (description) {
    check(
      description[1].length >= 70 && description[1].length <= 165,
      `${label}: description length ${description[1].length} (expected 70-165)`
    );
  }

  check(html.includes(`<link rel="canonical" href="${page.canonical}">`), `${label}: canonical must be ${page.canonical}`);
  for (const [language, url] of Object.entries({
    fr: 'https://www.soli-ways.online/',
    en: 'https://www.soli-ways.online/en',
    'x-default': 'https://www.soli-ways.online/'
  })) {
    check(
      html.includes(`<link rel="alternate" hreflang="${language}" href="${url}">`),
      `${label}: missing or incorrect ${language} hreflang alternate`
    );
  }
  check(html.includes(`<meta property="og:url" content="${page.ogUrl}">`), `${label}: og:url must be ${page.ogUrl}`);
  for (const property of ['og:type', 'og:title', 'og:description', 'og:site_name', 'og:locale', 'og:image:alt']) {
    check(html.includes(`property="${property}"`), `${label}: missing ${property} metadata`);
  }
  check(html.includes('og:image" content="https://www.soli-ways.online/assets/img/og-soliways-2027.png"'), `${label}: OG image must be the PNG`);
  check(html.includes('property="og:image:width" content="1200"') && html.includes('property="og:image:height" content="630"'), `${label}: OG image dimensions must be 1200x630`);
  for (const name of ['twitter:card', 'twitter:title', 'twitter:description', 'twitter:image', 'twitter:image:alt']) {
    check(html.includes(`name="${name}"`), `${label}: missing ${name} metadata`);
  }
  check(html.includes('name="twitter:card" content="summary_large_image"'), `${label}: Twitter card must use summary_large_image`);
  check(html.includes('rel="manifest"'), `${label}: missing web manifest`);

  const h1s = html.match(/<h1\b/g) || [];
  check(h1s.length === 1, `${label}: expected exactly one h1, found ${h1s.length}`);
  const headings = [...html.matchAll(/<h([1-6])\b[^>]*>/gi)].map((match) => Number(match[1]));
  for (let index = 1; index < headings.length; index += 1) {
    check(headings[index] <= headings[index - 1] + 1, `${label}: heading hierarchy skips from h${headings[index - 1]} to h${headings[index]}`);
  }

  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  const idSet = new Set(ids);
  check(idSet.size === ids.length, `${label}: duplicate id attributes found`);
  const fragments = [...html.matchAll(/\bhref="#([^"]+)"/g)].map((match) => match[1]);
  const brokenFragments = [...new Set(fragments.filter((id) => !idSet.has(id)))];
  check(brokenFragments.length === 0, `${label}: broken fragment links: ${brokenFragments.join(', ')}`);
  fragmentTargets.set(label, fragments.length);

  const jsonLdBlocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  check(jsonLdBlocks.length === 1, `${label}: expected one JSON-LD block, found ${jsonLdBlocks.length}`);
  for (const block of jsonLdBlocks) {
    let data;
    try {
      data = JSON.parse(block[1]);
    } catch (error) {
      errors.push(`${label}: invalid JSON-LD (${error.message})`);
      continue;
    }
    const graph = data['@graph'] || [data];
    const types = graph.map((node) => node['@type']);
    for (const required of ['Organization', 'WebSite', 'WebPage', 'Event', 'FAQPage']) {
      check(types.includes(required), `${label}: JSON-LD missing ${required}`);
    }
    if (page.breadcrumb) check(types.includes('BreadcrumbList'), `${label}: JSON-LD missing BreadcrumbList`);
    const event = graph.find((node) => node['@type'] === 'Event');
    const organization = graph.find((node) => node['@id'] === 'https://www.soli-ways.online/#organization');
    const schemaPage = graph.find((node) => node['@type'] === 'WebPage');
    const schemaIds = graph.map((node) => node['@id']).filter(Boolean);
    check(new Set(schemaIds).size === schemaIds.length, `${label}: JSON-LD contains duplicate entity @id values`);
    check(schemaPage && schemaPage.url === page.canonical && schemaPage.inLanguage === page.lang, `${label}: WebPage URL/language must match its canonical page`);
    check(schemaPage && schemaPage.about && schemaPage.about['@id'] === 'https://www.soli-ways.online/#event', `${label}: WebPage must reference the shared Event entity`);
    check(event && event.startDate && event.endDate, `${label}: Event needs startDate and endDate`);
    check(event && event['@id'] === 'https://www.soli-ways.online/#event', `${label}: Event must use the shared event @id`);
    check(event && event.startDate === page.startDate, `${label}: Event startDate must be ${page.startDate}`);
    check(event && event.endDate === page.endDate, `${label}: Event endDate must not include an unconfirmed time`);
    check(event && event.url === 'https://www.soli-ways.online/', `${label}: shared Event URL must use the canonical event URL`);
    check(event && event.location && event.location['@id'] === 'https://www.soli-ways.online/#solicode-venue', `${label}: Event venue must reference the shared SOLICODE Place entity`);
    check(event && event.organizer && event.organizer['@id'] === 'https://www.soli-ways.online/#organization', `${label}: Event organizer must resolve to SOLIWAYS`);
    check(graph.some((node) => node['@id'] === 'https://www.soli-ways.online/#solicode-venue' && node['@type'] === 'Place' && node.sameAs === 'https://solicode.co/' && node.address && node.address.addressCountry === 'MA'), `${label}: shared venue Place must resolve to SOLICODE in Morocco`);
    check(organization && !organization.alternateName, `${label}: Event name must not be represented as an alternate name of the SOLIWAYS organization`);
    const mentions = (schemaPage && schemaPage.mentions || []).map((entity) => entity['@id']);
    check(mentions.includes('https://www.soli-ways.online/#solicode') && mentions.includes('https://www.soli-ways.online/#artvot'), `${label}: WebPage must reference the listed partner entities`);
    check(graph.some((node) => node['@id'] === 'https://www.soli-ways.online/#solicode' && node.url === 'https://solicode.co/'), `${label}: SOLICODE entity is missing its verified website`);
    check(graph.some((node) => node['@id'] === 'https://www.soli-ways.online/#artvot' && node.url === 'https://artvot.com/'), `${label}: Artvot entity is missing its verified website`);

    const faq = graph.find((node) => node['@type'] === 'FAQPage');
    check(faq && Array.isArray(faq.mainEntity) && faq.mainEntity.length === 8, `${label}: FAQPage must contain the 8 visible event questions`);
    if (faq && Array.isArray(faq.mainEntity)) {
      const visibleHtml = html.replace(jsonLdBlocks[0][0], '');
      for (let index = 0; index < faq.mainEntity.length; index += 1) {
        const question = faq.mainEntity[index];
        check(visibleHtml.includes(question.name), `${label}: FAQ question is missing from visible content: ${question.name}`);
        check(visibleHtml.includes(question.acceptedAnswer && question.acceptedAnswer.text), `${label}: FAQ answer does not match visible content for: ${question.name}`);
        const prefix = page.lang === 'en' ? 'en-' : '';
        check(visibleHtml.includes(`id="${prefix}faq-trigger-${index + 1}"`) && visibleHtml.includes(`id="${prefix}faq-panel-${index + 1}"`), `${label}: FAQ question/answer ARIA linkage is incomplete for item ${index + 1}`);
      }
      check(event && faq.mainEntity[0] && event.description === faq.mainEntity[0].acceptedAnswer.text, `${label}: Event description must match the visible direct event answer`);
    }
  }

  const images = [...html.matchAll(/<img\b[^>]*>/g)].map((match) => match[0]);
  for (const image of images) {
    check(/\balt="/.test(image), `${label}: image without alt: ${image.slice(0, 80)}`);
    check(/\bwidth="/.test(image) && /\bheight="/.test(image), `${label}: image without width/height: ${image.slice(0, 80)}`);
  }

  for (const match of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const target = match[1];
    if (!target.startsWith('/') || target.startsWith('//')) continue;
    if (target.startsWith('/#')) continue;
    if (target.startsWith('/ui-kit')) continue;
    linkTargets.add(target.split('#')[0].split('?')[0] || '/');
  }
  for (const match of html.matchAll(/\bsrcset="([^"]+)"/g)) {
    for (const candidate of match[1].split(',')) {
      const target = candidate.trim().split(/\s+/)[0];
      if (!target.startsWith('/') || target.startsWith('//')) continue;
      linkTargets.add(target.split('#')[0].split('?')[0]);
    }
  }
}

// --- Dedicated content pages (programme / themes / hackathon, FR+EN) -------
const contentPages = [
  { file: 'programme.html', lang: 'fr', canonical: 'https://www.soli-ways.online/programme', alt: 'https://www.soli-ways.online/en/programme' },
  { file: 'themes.html', lang: 'fr', canonical: 'https://www.soli-ways.online/themes', alt: 'https://www.soli-ways.online/en/themes' },
  { file: 'hackathon.html', lang: 'fr', canonical: 'https://www.soli-ways.online/hackathon', alt: 'https://www.soli-ways.online/en/hackathon' },
  { file: 'en/programme.html', lang: 'en', canonical: 'https://www.soli-ways.online/en/programme', alt: 'https://www.soli-ways.online/programme' },
  { file: 'en/themes.html', lang: 'en', canonical: 'https://www.soli-ways.online/en/themes', alt: 'https://www.soli-ways.online/themes' },
  { file: 'en/hackathon.html', lang: 'en', canonical: 'https://www.soli-ways.online/en/hackathon', alt: 'https://www.soli-ways.online/hackathon' },
  { file: 'faq.html', lang: 'fr', canonical: 'https://www.soli-ways.online/faq', alt: 'https://www.soli-ways.online/en/faq' },
  { file: 'inscription.html', lang: 'fr', canonical: 'https://www.soli-ways.online/inscription', alt: 'https://www.soli-ways.online/en/registration' },
  { file: 'contact.html', lang: 'fr', canonical: 'https://www.soli-ways.online/contact', alt: 'https://www.soli-ways.online/en/contact' },
  { file: 'ateliers.html', lang: 'fr', canonical: 'https://www.soli-ways.online/ateliers', alt: 'https://www.soli-ways.online/en/workshops' },
  { file: 'intervenants.html', lang: 'fr', canonical: 'https://www.soli-ways.online/intervenants', alt: 'https://www.soli-ways.online/en/speakers' },
  { file: 'editions-precedentes.html', lang: 'fr', canonical: 'https://www.soli-ways.online/editions-precedentes', alt: 'https://www.soli-ways.online/en/past-editions' },
  { file: 'en/faq.html', lang: 'en', canonical: 'https://www.soli-ways.online/en/faq', alt: 'https://www.soli-ways.online/faq' },
  { file: 'en/registration.html', lang: 'en', canonical: 'https://www.soli-ways.online/en/registration', alt: 'https://www.soli-ways.online/inscription' },
  { file: 'en/contact.html', lang: 'en', canonical: 'https://www.soli-ways.online/en/contact', alt: 'https://www.soli-ways.online/contact' },
  { file: 'en/workshops.html', lang: 'en', canonical: 'https://www.soli-ways.online/en/workshops', alt: 'https://www.soli-ways.online/ateliers' },
  { file: 'en/speakers.html', lang: 'en', canonical: 'https://www.soli-ways.online/en/speakers', alt: 'https://www.soli-ways.online/intervenants' },
  { file: 'en/past-editions.html', lang: 'en', canonical: 'https://www.soli-ways.online/en/past-editions', alt: 'https://www.soli-ways.online/editions-precedentes' }
];
for (const contentPage of contentPages) {
  const html = read(contentPage.file);
  const label = contentPage.file;
  check(/^<!doctype html>/i.test(html), `${label}: missing HTML5 doctype`);
  check(new RegExp(`<html lang="${contentPage.lang}"`).test(html), `${label}: html lang must be ${contentPage.lang}`);
  check(/<meta name="robots" content="index, follow">/.test(html), `${label}: page must be indexable`);
  const contentTitle = html.match(/<title>([^<]+)<\/title>/);
  check(contentTitle && contentTitle[1].length >= 30 && contentTitle[1].length <= 65, `${label}: title length must be 30-65`);
  const contentDescription = html.match(/<meta name="description" content="([^"]+)"/);
  check(contentDescription && contentDescription[1].length >= 70 && contentDescription[1].length <= 165, `${label}: description length must be 70-165`);
  check(html.includes(`<link rel="canonical" href="${contentPage.canonical}">`), `${label}: canonical must be ${contentPage.canonical}`);
  check(html.includes(`<link rel="alternate" hreflang="${contentPage.lang}" href="${contentPage.canonical}">`), `${label}: missing self hreflang`);
  check(html.includes(`<link rel="alternate" hreflang="${contentPage.lang === 'fr' ? 'en' : 'fr'}" href="${contentPage.alt}">`), `${label}: missing alternate-language hreflang`);
  check(html.includes(`<meta property="og:url" content="${contentPage.canonical}">`), `${label}: og:url must be ${contentPage.canonical}`);
  const contentH1s = html.match(/<h1\b/g) || [];
  check(contentH1s.length === 1, `${label}: expected exactly one h1, found ${contentH1s.length}`);
  const contentJsonLd = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  check(contentJsonLd.length === 1, `${label}: expected one JSON-LD block, found ${contentJsonLd.length}`);
  if (contentJsonLd.length === 1) {
    let contentData;
    try { contentData = JSON.parse(contentJsonLd[0][1]); } catch (error) { errors.push(`${label}: invalid JSON-LD (${error.message})`); }
    if (contentData) {
      const contentGraph = contentData['@graph'] || [contentData];
      const contentTypes = contentGraph.map((node) => node['@type']);
      check(contentTypes.includes('WebPage') && contentTypes.includes('Event') && contentTypes.includes('BreadcrumbList'), `${label}: JSON-LD must include WebPage, Event and BreadcrumbList`);
      const contentPageNode = contentGraph.find((node) => node['@type'] === 'WebPage');
      check(contentPageNode && contentPageNode.url === contentPage.canonical && contentPageNode.inLanguage === contentPage.lang, `${label}: WebPage URL/language must match its canonical page`);
      const contentEvent = contentGraph.find((node) => node['@type'] === 'Event');
      check(contentEvent && contentEvent['@id'] === 'https://www.soli-ways.online/#event' && contentEvent.startDate === '2027-04-13T14:00:00+00:00' && contentEvent.endDate === '2027-04-16', `${label}: Event must use the shared event entity and official dates`);
      // FAQ pages must carry a FAQPage whose questions/answers match the visible HTML verbatim.
      if (contentPage.file === 'faq.html' || contentPage.file === 'en/faq.html') {
        const contentFaq = contentGraph.find((node) => node['@type'] === 'FAQPage');
        check(contentFaq && Array.isArray(contentFaq.mainEntity) && contentFaq.mainEntity.length === 10, `${label}: FAQPage must contain the 10 visible FAQ questions`);
        if (contentFaq && Array.isArray(contentFaq.mainEntity)) {
          const visibleHtml = html.replace(contentJsonLd[0][0], '');
          for (const question of contentFaq.mainEntity) {
            check(question['@type'] === 'Question' && visibleHtml.includes(question.name), `${label}: FAQ question is missing from visible content: ${question.name}`);
            check(question.acceptedAnswer && question.acceptedAnswer['@type'] === 'Answer' && visibleHtml.includes(question.acceptedAnswer.text), `${label}: FAQ answer does not match visible content for: ${question.name}`);
          }
        }
      }
    }
  }
  for (const match of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const target = match[1];
    if (!target.startsWith('/') || target.startsWith('//') || target.startsWith('/#')) continue;
    linkTargets.add(target.split('#')[0].split('?')[0] || '/');
  }
}

// agenda.html was deleted on 2026-11-30 as a duplicate of /programme
// (noindex, FR-only, unlinked); there is no standalone agenda page anymore.

// Resolve clean URLs the same way Vercel does.
function resolveTarget(target) {
  const clean = decodeURIComponent(target.split('#')[0].split('?')[0]);
  if (clean === '/' || clean === '') return path.join(frontend, 'index.html');
  const file = path.join(frontend, clean);
  if (path.extname(clean)) return file;
  return `${file}.html`;
}

for (const target of linkTargets) {
  check(fs.existsSync(resolveTarget(target)), `broken internal target: ${target}`);
  if (target.endsWith('.html')) warnings.push(`internal link uses .html and will redirect: ${target}`);
}

// --- Canonical host consistency ------------------------------------------
// Canonical host is www: apex 308-redirects to www (verified live 2026-11-30).
// No live file may contain an apex-host URL.
for (const file of ['index.html', 'en.html', 'programme.html', 'themes.html', 'hackathon.html', 'faq.html', 'inscription.html', 'contact.html', 'ateliers.html', 'intervenants.html', 'editions-precedentes.html', 'en/programme.html', 'en/themes.html', 'en/hackathon.html', 'en/faq.html', 'en/registration.html', 'en/contact.html', 'en/workshops.html', 'en/speakers.html', 'en/past-editions.html', '404.html', 'robots.txt', 'sitemap.xml', 'llms.txt', 'llms-full.txt']) {
  const content = read(file);
  check(!/https:\/\/soli-ways\.online/.test(content), `${file}: contains apex host, must use www.soli-ways.online`);
  check(content.includes('www.soli-ways.online') || file === '404.html', `${file}: missing www host`);
}

// --- robots.txt -----------------------------------------------------------
const robots = read('robots.txt');
for (const bot of ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'Claude-SearchBot', 'PerplexityBot', 'GPTBot', 'ClaudeBot']) {
  check(robots.includes(`User-agent: ${bot}`), `robots.txt: missing ${bot}`);
}
check(robots.includes('Sitemap: https://www.soli-ways.online/sitemap.xml'), 'robots.txt: sitemap must use the canonical host');

// --- sitemap.xml ----------------------------------------------------------
const sitemap = read('sitemap.xml');
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
check(locs.length === 20, `sitemap.xml: expected 20 URLs, found ${locs.length}`);
check(locs.includes('https://www.soli-ways.online/'), 'sitemap.xml: missing homepage');
check(locs.includes('https://www.soli-ways.online/en'), 'sitemap.xml: missing /en');
check(locs.includes('https://www.soli-ways.online/programme'), 'sitemap.xml: missing /programme');
check(locs.includes('https://www.soli-ways.online/themes'), 'sitemap.xml: missing /themes');
check(locs.includes('https://www.soli-ways.online/hackathon'), 'sitemap.xml: missing /hackathon');
check(locs.includes('https://www.soli-ways.online/en/programme'), 'sitemap.xml: missing /en/programme');
check(locs.includes('https://www.soli-ways.online/en/themes'), 'sitemap.xml: missing /en/themes');
check(locs.includes('https://www.soli-ways.online/en/hackathon'), 'sitemap.xml: missing /en/hackathon');
check(locs.includes('https://www.soli-ways.online/faq'), 'sitemap.xml: missing /faq');
check(locs.includes('https://www.soli-ways.online/inscription'), 'sitemap.xml: missing /inscription');
check(locs.includes('https://www.soli-ways.online/contact'), 'sitemap.xml: missing /contact');
check(locs.includes('https://www.soli-ways.online/ateliers'), 'sitemap.xml: missing /ateliers');
check(locs.includes('https://www.soli-ways.online/intervenants'), 'sitemap.xml: missing /intervenants');
check(locs.includes('https://www.soli-ways.online/editions-precedentes'), 'sitemap.xml: missing /editions-precedentes');
check(locs.includes('https://www.soli-ways.online/en/faq'), 'sitemap.xml: missing /en/faq');
check(locs.includes('https://www.soli-ways.online/en/registration'), 'sitemap.xml: missing /en/registration');
check(!locs.includes('https://www.soli-ways.online/agenda'), 'sitemap.xml: noindex agenda must not be listed');
check(!locs.includes('https://www.soli-ways.online/checkin') && !locs.includes('https://www.soli-ways.online/admin'), 'sitemap.xml: staff pages must not be listed');
check(locs.includes('https://www.soli-ways.online/en/contact'), 'sitemap.xml: missing /en/contact');
check(locs.includes('https://www.soli-ways.online/en/workshops'), 'sitemap.xml: missing /en/workshops');
check(locs.includes('https://www.soli-ways.online/en/speakers'), 'sitemap.xml: missing /en/speakers');
check(locs.includes('https://www.soli-ways.online/en/past-editions'), 'sitemap.xml: missing /en/past-editions');
check(new Set(locs).size === locs.length, 'sitemap.xml: duplicate URL entries found');
check(!sitemap.includes('/en.html'), 'sitemap.xml: must not contain /en.html');
check((sitemap.match(/hreflang="en"/g) || []).length === 20, 'sitemap.xml: expected hreflang alternates on all 20 URLs');
check((sitemap.match(/hreflang="fr"/g) || []).length === 20, 'sitemap.xml: expected French hreflang alternates on all 20 URLs');
check((sitemap.match(/hreflang="x-default"/g) || []).length === 20, 'sitemap.xml: expected x-default alternates on all 20 URLs');
check(sitemap === fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8'), 'root and deployed sitemap copies must match');
const lastmods = [...sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((match) => match[1]);
const today = new Date().toISOString().slice(0, 10);
check(lastmods.length === 20 && lastmods.every((date) => date <= today), `sitemap.xml: lastmod must not be in the future (${lastmods.join(', ')})`);

// --- llms.txt -------------------------------------------------------------
const llms = read('llms.txt');
check(/^# SOLIWAYS 2027/m.test(llms), 'llms.txt: missing H1');
check(llms.includes('14:00 Morocco time (GMT)'), 'llms.txt: missing official event start time');
check(llms.includes('more than 1,000 people attended previous editions'), 'llms.txt: missing historical attendance context');
check(llms.includes('soli-ways@soli-ways.online'), 'llms.txt: missing contact email');
check(llms.includes('https://www.instagram.com/soli_ways/'), 'llms.txt: missing Instagram');
check(llms.includes('https://www.soli-ways.online/en'), 'llms.txt: missing English page');
check(llms.includes('https://www.soli-ways.online/programme'), 'llms.txt: missing programme page');
check(llms.includes('https://www.soli-ways.online/themes'), 'llms.txt: missing themes page');
check(llms.includes('https://www.soli-ways.online/hackathon'), 'llms.txt: missing hackathon page');
check(llms.includes('https://www.soli-ways.online/faq'), 'llms.txt: missing FAQ page');
check(llms.includes('https://www.soli-ways.online/en/faq'), 'llms.txt: missing English FAQ page');
check(llms.includes('https://www.soli-ways.online/inscription'), 'llms.txt: missing registration page');
check(llms.includes('https://www.soli-ways.online/en/registration'), 'llms.txt: missing English registration page');
check(llms.includes('https://www.soli-ways.online/contact'), 'llms.txt: missing contact page');
check(llms.includes('https://www.soli-ways.online/en/contact'), 'llms.txt: missing English contact page');
check(llms.includes('https://www.soli-ways.online/ateliers'), 'llms.txt: missing workshops page');
check(llms.includes('https://www.soli-ways.online/en/workshops'), 'llms.txt: missing English workshops page');
check(llms.includes('https://www.soli-ways.online/intervenants'), 'llms.txt: missing speakers page');
check(llms.includes('https://www.soli-ways.online/en/speakers'), 'llms.txt: missing English speakers page');
check(llms.includes('https://www.soli-ways.online/editions-precedentes'), 'llms.txt: missing past editions page');
check(llms.includes('https://www.soli-ways.online/en/past-editions'), 'llms.txt: missing English past editions page');
check(!/^\s*MUST|TBD|TODO/im.test(llms), 'llms.txt: contains placeholder text');

const llmsFull = read('llms-full.txt');
check(llmsFull.includes('2027-04-13T14:00:00+00:00'), 'llms-full.txt: incorrect or missing event start');
check(llmsFull.includes('more than 1,000 people attended previous editions'), 'llms-full.txt: missing historical attendance context');
check(!llmsFull.includes('2027-04-13T09:00:00') && !llmsFull.includes('2027-04-16T18:00:00'), 'llms-full.txt: contains unconfirmed event times');
for (const newUrl of ['https://www.soli-ways.online/faq', 'https://www.soli-ways.online/en/faq', 'https://www.soli-ways.online/inscription', 'https://www.soli-ways.online/en/registration', 'https://www.soli-ways.online/contact', 'https://www.soli-ways.online/en/contact', 'https://www.soli-ways.online/ateliers', 'https://www.soli-ways.online/en/workshops', 'https://www.soli-ways.online/intervenants', 'https://www.soli-ways.online/en/speakers', 'https://www.soli-ways.online/editions-precedentes', 'https://www.soli-ways.online/en/past-editions']) {
  check(llmsFull.includes(newUrl), `llms-full.txt: missing ${newUrl}`);
}

const appJs = fs.readFileSync(path.join(frontend, 'assets', 'js', 'app.js'), 'utf8');
check(appJs.includes("Date.parse('2027-04-13T14:00:00+00:00')"), 'countdown: target must be the official event opening time');
check(new Date(Date.parse('2027-04-13T14:00:00+00:00')).toISOString() === '2027-04-13T14:00:00.000Z', 'countdown: official Morocco time offset does not resolve correctly');

// --- OG image -------------------------------------------------------------
const ogPath = path.join(frontend, 'assets', 'img', 'og-soliways-2027.png');
check(fs.existsSync(ogPath), 'missing OG PNG');
if (fs.existsSync(ogPath)) {
  const buffer = fs.readFileSync(ogPath);
  const isPng = buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  check(isPng, 'OG image is not a PNG');
  if (isPng) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    check(width === 1200 && height === 630, `OG image is ${width}x${height}, expected 1200x630`);
  }
}

// --- vercel.json ----------------------------------------------------------
let vercel;
try {
  vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
} catch (error) {
  errors.push(`vercel.json is invalid JSON (${error.message})`);
}
if (vercel) {
  check(vercel.outputDirectory === 'frontend', 'vercel.json: outputDirectory must be frontend');
  check(vercel.cleanUrls === true, 'vercel.json: cleanUrls must be true');
  check(vercel.trailingSlash === false, 'vercel.json: trailingSlash must be false');
  check(Array.isArray(vercel.headers) && vercel.headers.length > 0, 'vercel.json: missing security/cache headers');
  check(
    vercel.routes && vercel.routes.some((route) => String(route.src).includes('ui-kit')),
    'vercel.json: missing /ui-kit block'
  );
  const redirects = JSON.stringify(vercel.redirects || []);
  check(!redirects.includes('soli-ways.online'), 'vercel.json: host redirects must be configured in the Vercel dashboard to avoid loops');
}

// --- Report ---------------------------------------------------------------
for (const warning of warnings) console.warn(`warn: ${warning}`);
if (errors.length) {
  for (const error of errors) console.error(`error: ${error}`);
  process.exit(1);
}
console.log(`ok: ${pages.length + contentPages.length} pages, ${linkTargets.size} internal targets, ${[...fragmentTargets.values()].reduce((total, count) => total + count, 0)} fragment links, sitemap ${locs.length} URLs`);
