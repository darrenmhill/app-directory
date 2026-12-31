# Manual screenshots: design

**Why:** automatic capture can't get a good picture of some apps (native games, apps behind a login), and an uploaded picture is overwritten by the next capture.

**What:** one screenshot per app. Its source is the first of these that applies:

1. Screenshot URL, if set: always captured from that URL.
2. An image the admin pasted, dropped or uploaded.
3. Automatic capture from the production URL.

**Behaviour**
- The edit page has one screenshot box: paste anywhere on the page, drag an image in, or choose a file. It saves immediately. Pasting text into a field still works.
- With a saved Screenshot URL, the box is replaced by a note saying to clear the URL first. The API refuses uploads too (409).
- Errors are shown. Images over 5MB are shrunk in the browser.
- The box says "Added by you" or "Captured automatically".
- "Screenshots", "Sync GitHub" and changing the production URL never replace the admin's image. A capture already running when an image is added doesn't replace it either.
- Removing the image lets automatic capture work again.
- An app with only a Screenshot URL is captured (previously skipped), and changing that URL triggers a capture.

**Data:** new column `Project.screenshotManual Boolean @default(false)`. Existing screenshots count as automatic. The column must exist in the live database before the new code is released.

**Not included:** several images per app, or changes to the public cards.

**Approaches considered**
- *Flag on the project (chosen):* one additive column, and simple rules.
- *No flag, uploads only for apps with no URL at all:* no database change, but apps behind a login have a production URL and could not have their own picture.
- *Separate screenshots table:* only needed for several images per app.
