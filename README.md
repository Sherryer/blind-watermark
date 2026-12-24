# blind-watermark

blindWatermark 是一个用于给图片嵌入数字水印的前端库。解水印 **不需要原图** 。

## 开发工作区
使用 Node.js 22.12+ 和 npm 10，从仓库根目录执行：

```sh
npm ci
npm start
```

在 [本地实验室](http://127.0.0.1:8142/) 点击「生成并验证水印」。默认加载 `originBig.png`，也可拖放图片。其余命令：

```sh
npm test
npm run build
npm run perf
npm run bench
```

- `packages/core`：一套 RGBA / 原始 bit 算法，分别编译为 JS 和 WASM。
- `packages/node`：服务端图片编解码适配器，直接收发 Buffer。
- `packages/benchmark`：批量测试图片、干扰、指标和 JS / WASM 对照。
- `examples/web`：React + Vite 测试台。需支持模块 Worker、OffscreenCanvas 和 createImageBitmap 的现代浏览器。

根 `package-lock.json` 是工作区的安装依据。

## 浏览器测试
- 默认 JS、自动并行、标准 PNG。保持图片和水印内容不变，每次只切换一个参数重新生成。页面保留各配置最近一次的时间、文件大小、PSNR 和误码数。首次包含线程启动、模块加载或编译，建议分别预热再比较。
- 自动模式在不少于 1,048,576 像素的图片上按完整块行分片，写入最多使用 4 个 Worker（含协调线程），按全图位置计算长度块和内容块。小图或不支持嵌套 Worker 时只用一个。提取仍由单个 Worker 完成。
- 标准 PNG 使用浏览器编码器。快速 PNG 直接封装 RGBA，不压缩数据，约每像素 4 字节，适合本地实验或延迟优先的场景。两者均无损，但标准路径多一次画布写回，半透明像素可能受预乘取整影响。
- 生成耗时从点击算到主线程收到可下载的 PNG Blob，不含事先选择图片、预览渲染和随后回读。Worker 分别统计初始化、解码绘制、像素读写、水印计算、PNG 编码。画质按原图与实际 PNG 回读的 RGB 计算，像素改动指任一 RGB 通道不同的像素比例，不代表抗干扰能力。
- 干扰从同一份水印 PNG 独立生成，可下载并查看误码。JPEG 使用浏览器编码器，透明处垫白。浏览器 Canvas 预乘 Alpha 可能损失透明区域的 RGB，与服务端结果不一定逐像素一致。
- 「仅提取」读取所选输入图，不会先写入。文本用 UTF-8。长度由水印图中的固定长度块恢复，无需再填写 bit 数。

## Node 图片入口
先运行 `npm run build:core`。以下为工作区 ESM 示例，无需 DOM、Canvas 或 Base64：

```js
import { readFile, writeFile } from 'node:fs/promises';
import { embed, extract } from '@watermark/node';

const png = await embed(await readFile('originBig.png'), 'Sherry Watermark');
await writeFile('marked.png', png);
const payload = await extract(png);
console.log(payload.toString('utf8'));
```

`embed` 接受字符串或字节。字符串按 UTF-8 写入；如果调用方需要保密，应先自行加密，再把密文字节交给 `embed`。`extract` 返回 Buffer。`sharp` 负责编解码和 EXIF 方向归一化，输出 PNG Buffer。写入可选 `fastPng: true` 使用压缩级别 0。需要 Base64 时自行调用 `png.toString('base64')`。Node 的核心计算是同步的，高并发服务应在自己的 worker_threads 池内调用。

内容最长为完整 8×8 块数的 1/8，超长会报错。图片太小、无法放下长度头时也会报错。大约 256×256 及以上才能稳定使用。

## WASM 构建
`npm start`、`npm test`、`npm run build` 都会先构建核心。修改 `packages/core/src` 后可单独运行 `npm run build:core`。`tsc` 和 AssemblyScript `asc` 共享 `src/kernel.ts`，后者生成 `dist/watermark.wasm` 和 raw ESM 绑定。浏览器通过 Vite 资源 URL 加载，Node 通过文件 URL 读取，统一交给 `createWasmEngine`。无需 Emscripten 或手改任何生成文件。

优化构建关闭内核逐次数组边界检查，只通过带尺寸、类型和容量检查的 `bindKernel` 入口调用。每次跨边界传一帧或一个分片，绑定将输出复制到 JS 后再手动回收 WASM 临时对象。大图仍会占用多份 RGBA 缓冲。

## 核心接口
`npm run build` 后，在工作区的 ESM 代码中：

```js
import { capacity, embed, extract } from '@watermark/core';

const image = { width: 512, height: 512, data: new Uint8ClampedArray(512 * 512 * 4).fill(128) };
const bits = Uint8Array.of(1, 1, 0, 0, 1, 0, 1, 1);
console.log(capacity(image.width, image.height)); // 512 bit
const marked = embed(image, bits);
const { bits: recovered, scores } = extract(marked);
```

输入为行优先、未预乘的 8 位 RGBA，`embed` 返回新图。每个完整 8×8 像素区域取 R、G 两通道，各自计算一级二维 Haar 的 4×4 LL，两个通道重复写同一位。只处理完整区域，不改变 B、Alpha 和边缘。透明像素的 RGB 在其他图像处理工具中可能丢失。

使用定长单边 Jacobi SVD，最近邻量化步长 32/18，保持奇异值顺序；退化块不强行注入第二方向。以低秩增量写回，对严重截断、回读信号弱的块尝试一次相邻中心。长度和校验写入按图片尺寸均匀分布的固定块，每个长度 bit 重复 32 次。其余块按真实内容长度循环，完整副本逐次错开约四分之一行。提取先恢复长度头，再读取内容。没有 DCT、密码或几何还原。

`capacity` 返回该图允许的最大内容 bit 数。内容过长、图片过小或长度头校验失败时抛出错误。`scores` 为 [-1, 1] 的平均投票，不是概率。长度头校验只能发现明显损坏，**不能据此确认水印存在或版权归属**。新旧格式不可互解。

## 基准与报告
默认 `npm run bench` 只跑新版 JS，输出 `artifacts/baseline/index.html`、`results.json`、原图和各组 PNG。用浏览器打开 HTML，切换样本或勾选差异放大。相同 `--out` 会覆盖同名报告，保存对照时使用不同名称。

```sh
# 比较同一套算法两种执行方式的画质和误码
npm run bench -- --engines core,wasm --out current
# 32 个输入 × 2 种长度，单独测试新核心
npm run bench -- --engines core --full --lengths 128,512 --out core-4x4
# 自选输入、长度、种子
npm run bench -- --engines core --images origin,document --lengths 128 --seeds 42,99,1234 --out repeat
```

- 默认将仓库的四张图片、合成文字和渐变图统一为 512×512；128/512 bit，种子 42。`--full` 加入原图派生版本、纯色、棋盘、透明和纹理，共 32 个输入，并默认覆盖 32/64/128/256/512 bit。派生图不是独立样本，文字渲染受系统字体影响。
- `--pattern random|zeros|ones|alternating|zh|en`；后两项将固定 UTF-8 字节流循环截成指定位数，仅测试 bit 分布。随机载荷使用确定性 LCG。建议用多个种子检查稳定性。
- 每个实现使用同一输入和原始消息。当前对照的是同一套新核心的 JS / WASM。
- 写入后实际 PNG 回读，分别施加 JPEG 4:2:0、亮度 ×0.9/1.1、中心 25% 白色遮挡和像素化。`--full` 另测更多 JPEG 档位、模糊、噪声和亮度后 JPEG。画质按写入图的 RGB PSNR 和亮度 8×8 非重叠窗口平均 SSIM 计算，另报峰值通道偏差和 Alpha 改动数。长度头失败或长度不符直接记失败，BER 记 `null`。
- `npm run perf` 单独计新核心 RGBA 到 RGBA、RGBA 到原始 bit 的时间，不含图像编解码和文件 I/O。预热 2 轮，取 7 轮中位数，每轮验证回读。
