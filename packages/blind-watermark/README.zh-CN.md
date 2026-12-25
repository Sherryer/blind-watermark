# 盲水印

[English](https://github.com/Sherryer/blind-watermark/blob/master/packages/blind-watermark/README.md) · [简体中文](https://github.com/Sherryer/blind-watermark/blob/master/packages/blind-watermark/README.zh-CN.md)

给图片写入不易察觉的短标识，例如订单号或用户 ID。写完后看起来仍是原图；之后只拿到这张图，也能把标识读回来。

[在线试一下](https://sherryer.github.io/blind-watermark/) · 图片只在你的浏览器里处理

![图片被裁掉一圈后，仍读出原来的文字](https://raw.githubusercontent.com/Sherryer/blind-watermark/master/docs/lab-crop.png)

左边是写入后的图，右边只留下中间一块。文字仍然完整读出：`Sherry Watermark`。

## 适合这些场景

- 发出去的图，事后还能对上是哪一单、哪一个用户
- 对方裁剪、旋转、缩放后再传回来，仍有机会读出标识
- 网页和 Node 服务都能接入，写入用 `embed`，读取用 `extract`

## 三步接入

```sh
npm install blind-watermark
```

在 Node 里还需要：

```sh
npm install sharp
```

```js
import { embed, extract } from 'blind-watermark';

const marked = await embed(image, 'ORDER-1024');
const result = await extract(marked);
```

浏览器里，`image` 可以是用户选中的文件，`marked` 是 PNG，`result` 是字节，用 `new TextDecoder().decode(result)` 转成文字。

Node 里，`image` 可以是文件路径或 Buffer，`result.toString('utf8')` 就是写入的文字。

没有读到完整水印时，`extract` 会报错。

## 可选：用口令遮挡原文

不想让人直接读到订单号？从 3.1 起，写入和读取时可以传入同一个口令：

```js
const options = { password: 'Ab1234' };
const marked = await embed(image, 'ORDER-1024', options);
const result = await extract(marked, options);
```

口令用 4–8 位英文字母或数字，区分大小写，不占水印容量。不使用时省略 `password`。浏览器使用口令需要 HTTPS 或 localhost。

**混淆不是加密。** 漏填或填错口令仍会读出字节，程序无法判断口令是否正确。敏感内容请先自行加密。

## 图片被处理后

读取只需要当前这张图。不用原图，也不用告诉它图片被裁过、转过或缩过。

我们用多张图写入较长内容后直接读取，结果是：

- 裁到只剩大约四分之一画面：都能读回
- 旋转、缩放、拉伸：大多数能读回
- 轻微透视变形：多数能读回
- 裁剪后再做较强的 JPEG 压缩：经常失败

请尽量保存彩色 PNG。标识越短越稳，建议 16 字节以内，例如一个订单号。

这些是软件测试结果。手机拍屏、重度压缩、转成灰度，都可能读不出来。

## 能写多长

看图片短边：

- 小于 128 像素：写不进去
- 128 到 255 像素：最多 16 字节
- 256 像素及以上：最多 64 字节

16 字节大约是 16 个英文字母，或 5 个汉字。图更大时，同一段内容会重复写入，方便裁剪后读取。

需要在写入前检查长度时：

```js
import { capacity } from 'blind-watermark';

capacity(512, 512) / 8; // 最多 64 字节
```

## 速度

普通尺寸很快。下面只计算写入和读取本身：

- 512×512：大约 2 毫秒写入，1 毫秒读取
- 1920×1080：大约 12 毫秒写入，3 毫秒读取

实际耗时还会加上打开图片和保存 PNG 的时间。图片被裁剪、旋转后再读取，会多花一些校正时间。

## 使用前知道这几件事

- 请保留颜色。转成黑白后，标识会消失。
- 水印不能单独证明图片归属，重要标识请和业务记录核对。
- 3.1 沿用 3.0 水印格式，旧图无需重写。1.x 或 2.x 的图片请用写入时的版本读取。

## 环境

- Node.js 22 及以上
- 支持现代图片接口的浏览器

默认配置已经够用。如果打包工具加载不了 WASM，写入和读取时传入 `{ engine: 'js' }` 即可。
