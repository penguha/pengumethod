# Pengu Method (mobile web)

Upload a video, choose a method, apply it, download the patched MP4.
Black and white, mobile only (screens wider than 820px see a "Mobile only" page).

## Deploy to Vercel

Static site, no build step.

1. Push this folder to a Git repo and import it in Vercel, or run `npx vercel --prod` inside it.
2. Framework preset: **Other**. Leave build command and output directory empty.

## Methods

- **Editing News (OBX)**: bundled in `lib/obx.mjs`, runs fully on the device.
- **Pengu Method (Patchbox)**: loaded at runtime from `https://compressbase.com/method-api/client.mjs`, needs internet.

## Layout

- `index.html`, `style.css`, `app.js`: the 3-step UI
- `lib/`: patch engine modules taken from the extension
- `vercel.json`: security headers only

Powered by [CompressBase](https://compressbase.com/). Keep the credit in the footer visible.
