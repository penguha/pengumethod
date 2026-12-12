# Pengu Method (mobile web)

Upload a video, choose a method, apply it, download the patched MP4.
Black and white. Two categories:

- **Upload Method**: phones and tablets only (computers see a "Open on your phone" card).
- **Tools**: phones and PC. Opens by default on a computer, or via `/#tools`.

## Deploy to Vercel

Static site, no build step.

1. Push this folder to a Git repo and import it in Vercel, or run `npx vercel --prod` inside it.
2. Framework preset: **Other**. Leave build command and output directory empty.

## Methods

- **Editing News (OBX)**: bundled in `obx.js`, runs fully on the device.
- **Pengu Method (Patchbox)**: loaded at runtime from `https://compressbase.com/method-api/client.mjs`, needs internet.

## Tools

- **Pengu Checker**: paste a TikTok video link (pasting checks it right away) and get a preview, quality, fps (measured in the background), resolution, bitrate, ID, region, post date and a shadow-ban estimate (does the post load for a logged-out viewer). Black and white UI. It reads TikTok server-side through `middleware.js` (Vercel Routing Middleware, project root, route `/tt/lookup`), which asks TikTok like a desktop browser; a mobile user-agent made TikTok redirect cross-origin and phones showed "Load failed". Falls back to the `/tt/` rewrite. Short links (vt.tiktok.com, vm.tiktok.com) are resolved by the middleware (oEmbed is the fallback). If TikTok blocks the request the result says "Unknown".

## Layout

- `index.html`, `style.css`, `app.js`: the 3-step UI
- `checker.js`: Pengu Checker
- `client.js`, `obx.js`, `resolution.js`: patch engine; `compat.js`: polyfills for old phones. Everything is in ONE flat folder (no subfolders).
- `middleware.js`: Pengu Checker backend (short links + desktop-UA fetch)
- `vercel.json`: security headers + proxy to CompressBase for the second method

Powered by [CompressBase](https://compressbase.com/). Keep the credit in the footer visible.
