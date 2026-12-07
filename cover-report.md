# Cover report

Generated 2026-12-07 19:02 UTC by `scripts/covers.mjs`. Nothing here is invented: every value says where it came from in `data/generated.json`.

**136 items.** 136 have a cover, 0 don't. 0 of the covers are the old fallback images because every fetch failed.

Covers by source: Penguin Random House 18 · Open Library 3 · sheet cover url 85 · your image (covers/manual) 30

## No cover (0)

None.

## Using an old fallback image (0)

Every fresh fetch failed, so these use the rough images from the handoff. Worth replacing.

None.

## Variants and printings to eyeball (9)

League of Comic Geeks is behind a bot check, so variant covers could not be matched there. These came from the sheet's cover url. Check each matches your copy.

- **DC / Marvel: Superman / Spider-Man #1 Cover G Gabriele Dell'Otto Variant** (`dc-marvel-superman-spider-man-1-cover-g-`): from sheet cover url
- **Daredevil #1 NetEase Games Marvel Rivals Blind Bag Variant** (`daredevil-1-netease-games-marvel-rivals-`): from sheet cover url. **Blind bag: check it is the Marvel Rivals cover you own.**
- **God is Dead #6 Rafael Ortiz Carnage Wraparound Variant** (`god-is-dead-6-rafael-ortiz-carnage-wrapa`): from sheet cover url
- **Immortal Legend Batman #1 2nd Printing** (`immortal-legend-batman-1-2nd-printing`): from sheet cover url
- **Immortal Legend Batman #2 Cover C Serg Acuña Variant** (`immortal-legend-batman-2-cover-c-serg-ac`): from sheet cover url
- **Marvel / DC: Spider-Man / Superman #1 Ryan Stegman Variant** (`marvel-dc-spider-man-superman-1-ryan-ste`): from your image (covers/manual)
- **Marvel Team-Up Facsimile Edition #14 Cover D Todd McFarlane Variant** (`marvel-team-up-facsimile-edition-14-cove`): from sheet cover url
- **Teenage Mutant Ninja Turtles #133 Cover B Kevin Eastman Variant** (`teenage-mutant-ninja-turtles-133-cover-b`): from sheet cover url
- **Ultimate Spider-Man #1 Facsimile Edition 2025** (`ultimate-spider-man-1-facsimile-edition-`): from sheet cover url

## Other things that look uncertain (6)

- **Dear Historian** (`historian`): graphic novel in hardcover: no publisher size found, used the collection size; cover shape differs from trim size by 11% (wrong image or wrong size?)
- **Absolute Jafar TP** (`absolute-jafar`): cover shape differs from trim size by 26% (wrong image or wrong size?)
- **God is Dead #6 Rafael Ortiz Carnage Wraparound Variant** (`god-is-dead-6-rafael-ortiz-carnage-wrapa`): wraparound: kept the right (front) half
- **In: A Graphic Novel HC** (`in-a-graphic-novel`): cover shape differs from trim size by 25% (wrong image or wrong size?)
- **Soma TP** (`soma`): cover shape differs from trim size by 9% (wrong image or wrong size?)
- **These Savage Shores: Compact TP** (`these-savage-shores-compact`): compact edition that isn't DC/Oni: used the DC/Oni compact size

## Low resolution (fine on the collage, soft when opened) (17)

No source had a cover at least 700px tall. A better `cover_url:` fixes any of these.

- **The Dungeon Anarchist's Cookbook** (`dcc3`): (260×373) from Penguin Random House
- **The Collected Short Stories** (`ray-stories`): (327×500) from Open Library
- **Still in a Dream** (`dream`): (260×400) from Penguin Random House
- **Dungeon Crawler Carl** (`dcc1`): (248×378) from Penguin Random House
- **Carl's Doomsday Scenario** (`dcc2`): (241×371) from Penguin Random House
- **Bleeding Hearts #2** (`bleeding-hearts-2`): (450×692) from sheet cover url
- **DCeased: DC Compact Comics Edition TP** (`dceased-dc-compact-comics-edition`): (449×671) from Penguin Random House
- **Daredevil #2** (`daredevil-2`): (287×444) from your image (covers/manual)
- **Exquisite Corpses Vol. 2 TP** (`exquisite-corpses-vol-2`): (260×388) from Penguin Random House
- **Far Sector: DC Compact Comics Edition TP 2nd Printing** (`far-sector-dc-compact-comics-edition-2nd`): (448×670) from Penguin Random House
- **Immortal Legend Batman #2 Cover C Serg Acuña Variant** (`immortal-legend-batman-2-cover-c-serg-ac`): (450×683) from sheet cover url
- **Marvel / DC: Spider-Man / Superman #1 Ryan Stegman Variant** (`marvel-dc-spider-man-superman-1-ryan-ste`): (443×692) from your image (covers/manual)
- **Superman: American Alien HC** (`superman-american-alien`): (314×500) from Open Library
- **The One Hand and the Six Fingers TP** (`the-one-hand-and-the-six-fingers`): (260×400) from Penguin Random House
- **The Uncanny Inhumans #17** (`the-uncanny-inhumans-17`): (362×534) from your image (covers/manual)
- **Wonder Man #17** (`wonder-man-17`): (400×615) from your image (covers/manual)
- **The Ball is Round: A Global History of Football** (`the-ball-is-round`): (324×500) from Open Library

## Prose trim sizes that are defaults (8)

No publisher dimensions were found for these ISBNs, so the brief's defaults were used.

- **The Dungeon Anarchist's Cookbook** (`dcc3`): 5.1×7.8 in (default for prose paperback)
- **The Collected Short Stories** (`ray-stories`): 5.1×7.8 in (default for prose paperback)
- **Still in a Dream** (`dream`): 5.1×7.8 in (default for prose paperback)
- **Antkind** (`antkind`): 5.1×7.8 in (default for prose paperback)
- **Siddhartha** (`siddhartha`): 5.1×7.8 in (default for prose paperback)
- **Dungeon Crawler Carl** (`dcc1`): 5.1×7.8 in (default for prose paperback)
- **Carl's Doomsday Scenario** (`dcc2`): 5.1×7.8 in (default for prose paperback)
- **The Ball is Round: A Global History of Football** (`the-ball-is-round`): 5.1×7.8 in (default for prose paperback)

## Page counts that are the 250 default (3)

- **Batman: Year One TP 15th Printing** (`batman-year-one-15th-printing`)
- **Nightwing Vol. 2: Back to Blüdhaven TP** (`nightwing-vol-2-back-to-bl-dhaven`)
- **Soma TP** (`soma`)

## How to fix

- Wrong or missing cover: add or change `cover_url:` on that item in `data/library.yaml` and push. Only that item is refetched.
- Or drop an image named `<id>.jpg` into `covers/fallback/`; it is used when fetching fails.
- Run `npm run covers -- --retry-failed` to retry everything that failed.
