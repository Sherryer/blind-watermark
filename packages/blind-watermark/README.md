# blind-watermark

[English](https://github.com/Sherryer/blind-watermark/blob/master/packages/blind-watermark/README.md) · [简体中文](https://github.com/Sherryer/blind-watermark/blob/master/packages/blind-watermark/README.zh-CN.md)

Hide a short ID, such as an order number or user ID, inside an image. The marked image still looks like the original. Later, you can read the ID back from the received image alone.

[Try it online](https://sherryer.github.io/blind-watermark/) · Images stay in your browser

![After a 60% crop, the hidden text is still recovered](https://raw.githubusercontent.com/Sherryer/blind-watermark/master/docs/lab-crop.png)

The left side is the marked image. The right side keeps only the center. The text is still recovered in full: `Sherry Watermark`.

## When to use it

- Match a distributed image back to an order, a user, or a file ID
- Read the ID again after the image has been cropped, rotated, or scaled
- Use the same `embed` and `extract` calls in the browser and in Node.js

## Get started

```sh
npm install blind-watermark
```

Node.js also needs:

```sh
npm install sharp
```

```js
import { embed, extract } from 'blind-watermark';

const marked = await embed(image, 'ORDER-1024');
const result = await extract(marked);
```

In the browser, `image` can be a file chosen by the user. `marked` is a PNG `Blob`. Decode `result` with `new TextDecoder().decode(result)`.

In Node.js, `image` can be a file path or a Buffer. `result.toString('utf8')` is the text you wrote.

If a complete watermark cannot be read, `extract` throws.

## Optional: hide the text with a short password

From 3.1, pass the same password when writing and reading:

```js
const options = { password: 'Ab1234' };
const marked = await embed(image, 'ORDER-1024', options);
const result = await extract(marked, options);
```

Use 4–8 letters or digits. The password is case-sensitive and does not use watermark capacity. Omit `password` when you do not need it. In the browser, a password requires HTTPS or localhost.

**This is obfuscation, not encryption.** A missing or wrong password still returns bytes, and the library cannot tell whether the password was correct. Encrypt sensitive content yourself before writing it.

## After the image is changed

Reading needs only the current image. You do not need the original, the original size, or the transform that was applied.

On a set of test images written with a longer payload and then read blindly:

- Cropped to about one quarter of the area: all recovered
- Rotated, scaled, or stretched: most recovered
- Mild perspective: most recovered
- Cropped, then compressed as stronger JPEG: often fails

Keep a color PNG when you can. Shorter IDs are more reliable; 16 bytes or less, such as an order number, is a good default.

These are software tests. Phone photos of a screen, heavy compression, and conversion to grayscale can all make reading fail.

## How much can you write?

Capacity depends on the shorter side of the image:

- Under 128 pixels: cannot write
- 128–255 pixels: up to 16 bytes
- 256 pixels and above: up to 64 bytes

16 bytes is about 16 ASCII characters, or 5 common Chinese characters. A larger image repeats the same content so a crop still has a chance to recover it.

To check the limit before writing:

```js
import { capacity } from 'blind-watermark';

capacity(512, 512) / 8; // 64 bytes
```

## Speed

Ordinary sizes are fast. These numbers cover writing and reading only:

- 512×512: about 2 ms to write, 1 ms to read
- 1920×1080: about 12 ms to write, 3 ms to read

Real time also includes opening the image and saving the PNG. Reading a cropped or rotated image takes extra time to realign it.

## Before you use it

- Keep the color. Converting to grayscale removes the mark.
- A successful read does not prove who owns the image. Check important IDs against your own records.
- 3.1 uses the 3.0 watermark format, so existing 3.0 images do not need to be rewritten. Read 1.x or 2.x images with the version that wrote them.

## Requirements

- Node.js 22 or later
- A modern browser with current image APIs

The defaults are enough for normal use. If your bundler cannot load WASM, pass `{ engine: 'js' }` when writing and reading.
