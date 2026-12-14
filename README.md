# earmarked

saheb's books, comics & graphic novels. mumbai.

Everything on the site lives in one file: [`data/library.yaml`](data/library.yaml). Edit it (on github.com, from your phone is fine), commit, and the site rebuilds itself in about two minutes. You never touch anything else.

## Add a book

1. Open `data/library.yaml` on github.com and tap the pencil (✏️) to edit.
2. Scroll to the bottom and paste a new block:

   ```yaml
   - id: the-name-of-the-book
     title: The Name of the Book
     creator: Author Name
     type: book
     format: paperback
     status: to read
     isbn: "9780000000000"
   ```

3. Tap **Commit changes**.

That's it. The cover, page count, size and spine colour are looked up from the ISBN, and `date_added` is filled in for you. New things land on top of their cluster (reading, to read or finished) on the homepage, and the newest thing in **to read** sits on top of that pile.

- `id`: lowercase words joined with dashes. It must be unique and must never change once it's in use, because it's how the cover and position are remembered.
- `type`: `book`, `comic` or `graphic novel`.
- `format`: `paperback`, `hardcover`, `single issue`, `compact edition`, `paperback collection`, `hardcover collection` or `manga volume`.
- `status`: `reading`, `to read` (or `unread`) or `finished`.
- Optional: `note:` (a line in your words, handwritten on the library card), `pages:`, `trim: "5.5 x 8.25"` (inches), `cover_url:` (a direct link to a cover image).

Small slips are fixed for you on the next build: a title with a colon in it (`Title: Subtitle`) gets wrapped in quotes, and an id with capitals or spaces (`The Ball is Round`) becomes `the-ball-is-round`. The tidied version is saved back into the file.

If something else is wrong, the build stops and the site keeps showing the last good version. The error on the **Actions** tab names the item that's wrong.

## Change a status

Find the item in `data/library.yaml`, change its `status:` line (for example `to read` → `finished`) and commit. It lands on top of its new cluster, near the top of the page; nothing else on the page moves.

## Covers

Covers are fetched automatically on every push, but only for new or changed items. Everything else is cached.

- **Books** are looked up by ISBN (Open Library, Google Books, then Penguin Random House).
- **Comics** use `cover_url`.

Anything that fails or looks doubtful is listed in [`cover-report.md`](cover-report.md).

**Fix a wrong or missing cover:** upload an image named after the item's id (for example `antkind.jpg`) into the [`covers/manual`](covers/manual) folder. On github.com, open the folder, tap **Add file → Upload files**, and commit. Your own image always wins over anything fetched. Alternatively, put a direct image link in the item's `cover_url:`.

**Rerun covers:** on github.com go to **Actions → Build and deploy → Run workflow** and pick:

- *only new or changed* (the normal run)
- *everything that failed*
- *every single cover* (slow, about 3 minutes)

**Optional:** Google Books' shared free quota is usually used up. A free key from the Google Cloud console, saved as a repository secret called `GOOGLE_BOOKS_API_KEY` (Settings → Secrets and variables → Actions), switches it back on.

## Files you never edit

| File | What it is |
|---|---|
| `data/generated.json` | Covers, spine colours, sizes and page counts, each with its source |
| `data/layout.json` | Where each thing sits on the page, so adding a book never reshuffles anything |
| `covers/*.webp` | Processed covers |
| `cover-report.md` | What failed or looks uncertain |

`data/digital.yaml` holds the "also finished, read digitally" list. Edit it the same way if you like.

## Running it on a computer (optional)

```bash
npm install
node scripts/stamp-dates.mjs && npm run covers && npm run build && npm run serve
```

Then open http://localhost:4173. `npm run contact-sheet` makes `contact-sheet.jpg`, one image of every cover.
