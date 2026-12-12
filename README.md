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

Both tools scan the video, list the problems they find, then re-render it on the device (WebGL) and re-record it. Nothing is uploaded. It runs in real time (a 30 s video takes about 30 s), and the screen must stay open.

- **Quality Enhancer**: finds low resolution, blur, compression blocks, dark/bright, flat contrast, faded colors. Fixes with upscale, adaptive sharpen, light denoise and color correction.
- **FPS Enhancer**: finds choppy, fake-60 (duplicate frames), uneven cadence and variable frame rate. Drops duplicate frames, generates motion-adaptive in-between frames, outputs constant 60 fps.
- **Pengu Checker**: paste a TikTok link (pasting checks it right away) and get quality, fps (when TikTok lists it), resolution, bitrate, ID, region, post date and a shadow-ban estimate (does the post load for a logged-out viewer). Black and white UI. It reads the page through the `/tt/` rewrite in `vercel.json` (browsers cannot read tiktok.com directly), so it needs no extra files. It only accepts full tiktok.com video links, not short vm.tiktok.com links. If TikTok blocks the request the result says "Unknown".
- Output is MP4 where the browser can record it (Safari, recent Chrome), otherwise WebM.
- Detection is heuristic (not AI), so treat the report as a strong hint.

## Layout

- `index.html`, `style.css`, `app.js`: the 3-step UI
- `checker.js`: Pengu Checker UI
- `tools.js` (scan, WebGL enhancers, recording), `toolplan.js` (problem detection and fix plan)
- `client.js`, `obx.js`, `resolution.js`: patch engine; `compat.js`: polyfills for old phones. Everything is in ONE flat folder (no subfolders).
- `vercel.json`: security headers + proxy to CompressBase for the second method

Powered by [CompressBase](https://compressbase.com/). Keep the credit in the footer visible.
