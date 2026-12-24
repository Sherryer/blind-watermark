# blind-watermark

给图片写入盲水印。提取时不需要原图。

2.0.0 与 1.x 互不兼容。

## 安装

```sh
npm install blind-watermark
```

Node 还需要图片编解码库：

```sh
npm install sharp
```

需要 Node.js 22 或更新版本。浏览器需要支持 `createImageBitmap` 的现代环境。

## Node

```js
import { readFile, writeFile } from 'node:fs/promises';
import { embed, extract } from 'blind-watermark';

const png = await embed(await readFile('origin.png'), 'Sherry Watermark');
await writeFile('marked.png', png);

const payload = await extract(png);
console.log(payload.toString('utf8'));
```

`embed` 接受图片 Buffer 或本地路径，以及字符串或字节。字符串按 UTF-8 写入。`extract` 返回 Buffer。输出为 PNG。

如需保密，请先自行加密，再把密文字节交给 `embed`。

## 浏览器

```js
import { embed, extract } from 'blind-watermark';

const png = await embed(file, 'Sherry Watermark');
const payload = await extract(png);
console.log(new TextDecoder().decode(payload));
```

`embed` 接受 `File`、`Blob`、`ImageData` 或带 RGBA 像素的对象，返回 PNG `Blob`。`extract` 返回 `Uint8Array`。

也可以显式使用入口：

```js
import { embed, extract } from 'blind-watermark/browser';
import { embed as embedNode, extract as extractNode } from 'blind-watermark/node';
```

## 容量

内容最长为完整 8×8 块数的 1/8。超长、图片过小、或长度头无法恢复时会抛出错误。大约 256×256 及以上才能稳定使用。

```js
import { capacity } from 'blind-watermark';

capacity(512, 512); // 最大内容 bit 数
```

## 选项

- `engine`: `'wasm'`（默认）或 `'js'`
- `fastPng`: `true` 时使用更快、体积更大的 PNG 编码
