# Pengu Method (mobile web)

Upload a video, choose a method, apply it, download the patched MP4.
Black and white, phones and tablets only (computers see a "Mobile only" page).

## Deploy to Vercel

Static site, no build step.

1. Push this folder to a Git repo and import it in Vercel, or run `npx vercel --prod` inside it.
2. Framework preset: **Other**. Leave build command and output directory empty.

## Methods

- **Editing News (OBX)**: bundled in `obx.js`, runs fully on the device.
- **Pengu Method (Patchbox)**: loaded at runtime from `https://compressbase.com/method-api/client.mjs`, needs internet.

## Layout

- `index.html`, `style.css`, `app.js`: the 3-step UI
- `client.js`, `obx.js`, `resolution.js`: patch engine; `compat.js`: polyfills for old phones. Everything is in ONE flat folder (no subfolders).
- `vercel.json`: security headers + proxy to CompressBase for the second method

Powered by [CompressBase](https://compressbase.com/). Keep the credit in the footer visible.
