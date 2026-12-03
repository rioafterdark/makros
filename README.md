# MAKROS

A personal macro tracker built as an offline-first PWA. It's the sibling of SANCTVM, using the same stack (plain HTML/CSS/JS, IndexedDB, service worker), with no build step and no backend.

## Features

- **Today**: tracks calories, protein, carbs, fat and fiber against your targets. Shows what's left for the day, a morning weigh-in field, and four meal slots (you can rename them).
- **Fast logging**: recent foods, favourites, your own foods, saved meals, barcode scanning, Open Food Facts search, quick-add for raw macros, copy yesterday or a single slot, and "save slot as meal".
- **Meals and recipes**: a *meal* logs several foods in one tap. A *recipe* takes its ingredients plus the cooked weight and turns them into a food you log by grams (or by portion).
- **History**: 7, 30 or 90 days, or all time. Includes averages, adherence, streak, a weight trend chart, intake vs. estimated maintenance, calories and protein against target, macro split, a weekly averages table, and a day list (tap a day to open it).
- **Adaptive coach**: a weekly check-in fits a line through your weigh-ins, compares it with what you logged, and back-calculates your real maintenance. It then proposes new targets: protein and fat stay fixed, and carbs absorb the change. You choose whether to apply them.
- **Built-in favourites**: `js/seed.js` holds your usual foods. Each one is added once per device as a favourite. Foods you delete stay deleted, and foods you already had are favourited rather than duplicated. To add more, append an entry with a new `id` and bump `VERSION` in `sw.js`.
- **Read a label from a photo**: Add → **Label** (or **Read label** in Foods / inside the food form). Take a photo or pick one from your library. Text recognition runs on the phone (Tesseract, in `js/vendor/ocr`, about 5 MB downloaded the first time it's used, then cached). It reads Portuguese, English and Spanish EU-style tables, takes the *per 100 g/ml* column, fixes the common "g read as 9" and dropped-decimal errors, and checks calories against the macros. The result opens as a pre-filled food so you can check it before saving.
- **History tab** in the add sheet: the last 15 things you logged that aren't favourites, with the amount you used. Tap to log again.
- **Add to today**: on any past day, tap an entry → **Add to today…** → pick the meal. You can change the amount first. The meal menu (⋯) on a past day has **Add this … to today** to copy the whole meal.
- **Units**: foods can be measured in grams or millilitres (drinks).
- **Backup**: JSON export and import (keep one before you change phones), plus CSV exports for Excel (semicolon-separated, with decimal commas).

All data stays on your device. Nothing is sent anywhere except Open Food Facts lookups when you search or scan.

## Deploy on GitHub Pages

1. Create a new repository on GitHub, for example `makros`. It can be private if your plan allows Pages on private repos; otherwise make it public.
2. Upload the contents of this folder to the repo root. `index.html` must sit at the top level.
   - Web upload: **Add file → Upload files**, drag everything in, then commit.
   - Or with git:
     ```bash
     git init && git add . && git commit -m "Makros v1.0.0"
     git branch -M main
     git remote add origin https://github.com/<you>/makros.git
     git push -u origin main
     ```
3. In the repo go to **Settings → Pages → Build and deployment → Source: Deploy from a branch**, then choose **main** and **/ (root)**, and save.
4. After a minute the app is live at `https://<you>.github.io/makros/`.
5. On your phone, open that URL. On iPhone use **Share → Add to Home Screen**; on Android use **Install app**. It now runs full-screen and works offline.

The camera (barcode scanning) only works over HTTPS. GitHub Pages provides HTTPS, so this is handled.

## Updating

After you change any file, bump `VERSION` in `sw.js` (for example `makros-v1.0.1`). If you skip this, installed copies keep serving the cached version. Open the app twice to pick up the update.

## Run locally

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Files

| Path | What |
|---|---|
| `index.html`, `css/app.css` | Shell and styles |
| `js/app.js` | Boot and tab routing |
| `js/db.js` | IndexedDB stores, settings, target history, backup |
| `js/coach.js` | Weight trend, expenditure estimate, check-in maths |
| `js/logic.js` | Logging, meals/recipes, copy, totals |
| `js/sheets.js` | Add food, amount, scan, quick add, food form, meal builder, check-in |
| `js/views/*` | Today, History, Foods, Settings |
| `js/charts.js` | Dependency-free SVG charts with tooltips |
| `js/label.js` | Label photo → text recognition → nutrition parser |
| `js/vendor/ocr/` | Tesseract engine + Portuguese/English language data (Apache-2.0) |
| `js/off.js` | Open Food Facts search, barcode lookup, scanner |
| `js/vendor/zxing.js` | Barcode reader for browsers without a native one (iOS) |
| `sw.js`, `manifest.webmanifest`, `icons/` | PWA plumbing |

## Credits

- Food data: [Open Food Facts](https://world.openfoodfacts.org), under the Open Database License. The data is crowd-sourced, so check it against the label.
- Barcode reading: ZXing (Apache-2.0).
- Label reading: Tesseract.js and tesseract.js-core (Apache-2.0), with tessdata_best_int language models (Apache-2.0).
- Fonts: UnifrakturMaguntia and Cormorant Garamond (SIL OFL).
