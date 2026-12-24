# blind-watermark

给图片写入不易察觉的文字或二进制标识，输出 PNG。适合写入订单号、用户 ID 或图片编号。

**提取只需要收到的图片。** 即使图片被裁剪、旋转、缩放或横向拉伸，也可以直接调用 `extract()`。不需要原图、原尺寸、水印长度或变形参数。

3.0 使用新格式，与 1.x 和 2.x 的图片不互通。已有图片请使用写入时的版本提取。

## 能恢复到什么程度？

下面是 3.0 在 32 组 512×512 输入上写入 64 字节后，用同一个 `extract()` 盲读的结果。每次都要求长度和内容逐位一致：

- 从不同位置截取 263×263 像素（只剩约 26% 的面积）：128/128。
- 横向拉伸至 2 倍，纵向不变：29/32。再旋转 30°：29/32。
- 旋转、等比缩放及组合裁剪，六组测试合计：186/192。
- 模拟平面透视变形：120/128。变形后再压缩为 JPEG 90：94/128。
- 裁至 384×384 后再压缩为 JPEG 90：23/32；JPEG 80：0/32。

以上为软件测试，包含同图派生样本和合成图，不是对任意图片或手机拍屏的保证。尽量保留彩色 PNG，优先使用不超过 16 字节的短标识。转为灰度会消除水印信号，透明区域、强压缩、过小的截图也可能导致读取失败。

## 速度参考

Node.js 22.22.0、arm64、JS 引擎、64 字节，预热两次后取七次中位数：

- 512×512：写入 1.63 ms，提取 1.10 ms。
- 1920×1080：写入 11.77 ms，提取 3.25 ms。

以上仅计 RGBA 像素计算，不含图片解码、PNG 编码或文件读写。提取的是未经变形的水印图，几何校正需要额外时间。可在仓库根目录执行 `npm run perf` 复测。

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

没有读到通过校验的完整内容时，`extract` 会抛出 `RangeError`，不会返回残缺内容。读取成功不代表能证明图片归属，重要标识请和业务记录核对。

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

容量由图片短边决定，`capacity` 返回 **bit** 数：

- 不足 128 像素：不能写入。
- 128–255 像素：最多 16 字节，例如 16 个 ASCII 字符或 5 个常用汉字。
- 256 像素及以上：最多 64 字节，例如 64 个 ASCII 字符或 21 个常用汉字。更大的图片会增加重复副本。

```js
import { capacity } from 'blind-watermark';

const maxBytes = capacity(512, 512) / 8; // 64
const usedBytes = new TextEncoder().encode('盲水印测试A').byteLength; // 16
```

## 选项

- `engine`: `'wasm'`（默认）或 `'js'`。两者可以互相读取。浏览器默认模式需要打包工具能加载 `watermark.wasm`，也可以传入 `{ engine: 'js' }`。
- `fastPng`: `true` 时使用更快、体积更大的 PNG 编码
