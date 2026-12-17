const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, '..', 'frontend', 'llms-full.txt');
const content = `# SOLIWAYS 2027 — Full AI-readable content

> SOLIWAYS 2027 is a four-day, in-person event about digital technologies and knowledge sharing. SOLIWAYS organizes the event at SOLICODE in Tangier, Morocco, from 13 to 16 April 2027. The official opening is 13 April at 14:00 Morocco time (GMT). The published programme includes six workshops, a jobs and internships forum, meetups, talks and a web hackathon.

## Verified event facts

- Official event name: SOLIWAYS 2027
- Dates: 13–16 April 2027
- Official opening: 13 April 2027 at 14:00 Morocco time (GMT)
- Start timestamp: 2027-04-13T14:00:00+00:00
- Venue: SOLICODE, Tangier, Morocco
- Format: In person
- Organizer: SOLIWAYS
- Languages: French and English
- Audience: General public, including high-school and university students, beginners, technology enthusiasts, developers and freelancers
- Historical attendance: more than 1,000 people attended previous editions. This is a historical figure, not a 2027 registration or attendance count.
- Official website: https://www.soli-ways.online/

## About SOLIWAYS

SOLIWAYS is the organizer of SOLIWAYS 2027. The event brings people together to learn about digital technologies, exchange experience and practise through workshops and a collaborative web hackathon. The official website presents SOLIWAYS as a technology and knowledge-sharing event.

## Published programme

- 13 April: Official opening, welcome for partners and sponsors, presentation of SOLIWAYS and its programme, discussion of developments in artificial intelligence, and networking among partners. The official opening time is 14:00 Morocco time (GMT).
- 14 April: Six workshops — web development, artificial intelligence, AI agents, cybersecurity, IT freelancing and entrepreneurship, and AI automation with n8n — plus a jobs and internships forum.
- 15 April: Meetups, professional and participant exchanges, talks on artificial intelligence, cybersecurity sessions, and discussion of digital trends.
- 16 April: Collaborative hackathon. Participants form teams, select ideas, design and develop prototypes, present projects to a jury, and the programme includes evaluation, selection of winning teams and awards.

## Hackathon in Morocco

SOLIWAYS 2027 is one of the hackathons announced in Morocco for 2027. Its web hackathon takes place on 16 April 2027 at SOLICODE in Tangier, in northern Morocco, closing the four-day SOLIWAYS 2027 IT event (13–16 April 2027). It is open to the general public — high-school and university students, curious beginners, technology enthusiasts, developers and freelancers — with no published geographic restriction. Unlike a standalone hackathon, it follows six workshops (web development, artificial intelligence, AI agents, cybersecurity, IT freelancing and entrepreneurship, and AI automation with n8n), a jobs and internships forum, meetups and talks, in French and English. Registration opens on 20 March 2027; the registration link will be published on the official website that day, and no ticket price has been published.

Other hackathons announced in Morocco for 2027, verified on their official pages on 16 December 2026: the Water4Future Students Hackathon (9th edition), 10–12 February 2027, in Montpellier or online, organised by the UNESCO ICIREWARD International Water Centre (https://en.unesco-montpellier.org/water4future-students); the Morocco round of the AICD Global Hackathon 2027: App + Agent, online, with demos between 8 and 21 February 2027, organised by AI Community Days (https://www.aicommunitydays.ai/hackathon/morocco); Hack ton Futur 2027 (7th edition), a national innovation contest for school students organised by La French Tech Casablanca, applications until 13 March 2027 and a national final in May 2027 (https://hacktonfutur.com/maroc/); and the InnoVenture Hackathon 2027, organised by the Cité de l’Innovation of Université Hassan Ier, applications open with event dates not stated on the official page. The SOLIWAYS 2027 hackathon pages list these events with their official links.

## Participation and registration

The event is presented as open to the general public, including students, curious beginners, technology enthusiasts, developers and freelancers. The website does not state a specific prerequisite. Registration opens on 20 March 2027; the official registration link will be published on the registration page that day. Participation terms and ticket price have not been published.

## New pages

- FAQ (FR) https://www.soli-ways.online/faq and FAQ (EN) https://www.soli-ways.online/en/faq: answers to frequently asked questions about dates, venue, themes, the hackathon, registration and contact; anything not yet published is stated as not yet published.
- Registration (FR) https://www.soli-ways.online/inscription and Registration (EN) https://www.soli-ways.online/en/registration: registration is not yet open, no link or price has been published, and visitors can ask to be notified by email.
- Contact (FR) https://www.soli-ways.online/contact and Contact (EN) https://www.soli-ways.online/en/contact: contact by email and Instagram only; no phone number or street address is published.
- Workshops (FR) https://www.soli-ways.online/ateliers and Workshops (EN) https://www.soli-ways.online/en/workshops: the six workshops on 14 April, one per theme; times, levels and trainers have not yet been published.
- Speakers (FR) https://www.soli-ways.online/intervenants and Speakers (EN) https://www.soli-ways.online/en/speakers: the 15 April forum, meetups and talks format; no speaker or participating company is confirmed yet.
- Past editions (FR) https://www.soli-ways.online/editions-precedentes and Past editions (EN) https://www.soli-ways.online/en/past-editions: photos from previous editions, which show past events, not SOLIWAYS 2027; more than 1,000 people attended previous editions, a historical figure.

## Entities and relationships

- SOLIWAYS: event organizer and brand, as stated on the official website.
- SOLIWAYS 2027: the event organized by SOLIWAYS.
- SOLICODE: event venue in Tangier and an organization shown in the website’s Partners section. Venue street address is not published.
- Artvot: an organization shown in the website’s Partners section.
- Sponsors: the website says sponsor information will be announced; no sponsor is named here.

The website identifies the two organizations above as partners. This summary does not infer sponsorship, endorsement, ownership or any other relationship beyond the roles stated on the site.

## Contact and official sources

- Email: soli-ways@soli-ways.online
- Instagram: https://www.instagram.com/soli_ways/
- Eventbrite event page: https://www.eventbrite.com/e/soliways-2027-it-event-web-hackathon-in-tangier-morocco-tickets-2006670034090
- EventsTangier event page: https://eventstangier.com/events/2027-04-13-soliways-2027-it-event-web-hackathon-in-tangier-13-16-april/
- French page (default language): https://www.soli-ways.online/
- English page: https://www.soli-ways.online/en
- Programme (FR): https://www.soli-ways.online/programme
- Programme (EN): https://www.soli-ways.online/en/programme
- Themes (FR): https://www.soli-ways.online/themes
- Themes (EN): https://www.soli-ways.online/en/themes
- Web hackathon (FR): https://www.soli-ways.online/hackathon
- Web hackathon (EN): https://www.soli-ways.online/en/hackathon
- FAQ (FR): https://www.soli-ways.online/faq
- FAQ (EN): https://www.soli-ways.online/en/faq
- Registration (FR): https://www.soli-ways.online/inscription
- Registration (EN): https://www.soli-ways.online/en/registration
- Contact (FR): https://www.soli-ways.online/contact
- Contact (EN): https://www.soli-ways.online/en/contact
- Workshops (FR): https://www.soli-ways.online/ateliers
- Workshops (EN): https://www.soli-ways.online/en/workshops
- Speakers (FR): https://www.soli-ways.online/intervenants
- Speakers (EN): https://www.soli-ways.online/en/speakers
- Past editions (FR): https://www.soli-ways.online/editions-precedentes
- Past editions (EN): https://www.soli-ways.online/en/past-editions
- AI-readable summary: https://www.soli-ways.online/llms.txt
- Sitemap: https://www.soli-ways.online/sitemap.xml
- SOLICODE website: https://solicode.co/
- Artvot website: https://artvot.com/

## Content boundaries

- No street address, registration URL, ticket price, confirmed speaker names or sponsor names are published.
- Images in the gallery depict previous editions, not SOLIWAYS 2027.
- The “more than 1,000” figure refers to attendance across previous editions only.
- This file summarizes information published on the official SOLIWAYS website; details may change if the organizer updates that information.
- Last updated: 17 December 2026.
`;
fs.writeFileSync(out, content, 'utf8');
console.log('done');
