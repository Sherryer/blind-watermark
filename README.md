# blind-watermark

这是 `blind-watermark` 的开发仓库。对外包为 `blind-watermark@3.1.1`，用法、容量和测试边界见英文 [`packages/blind-watermark/README.md`](packages/blind-watermark/README.md) 和中文 [`packages/blind-watermark/README.zh-CN.md`](packages/blind-watermark/README.zh-CN.md)。面向技术、产品和业务介绍能力的文章见 [`docs/showcase.md`](docs/showcase.md)。3.1 沿用 3.0 格式，不兼容 1.x 和 2.x。

## 开发工作区
使用 Node.js 22.12+ 和 npm 10，从仓库根目录执行：

```sh
npm ci
npm start
```

在 [本地实验室](http://127.0.0.1:8142/) 点击「一键生成并测试干扰」，拖动分隔线查看马赛克前后效果。默认加载 `tools/examplePic.jpeg`；点击「示例大图」才加载 `originBig.png`，也可直接拖放本地图片。其余命令：

```sh
npm test
npm run build
npm run perf
npm run bench
npm run release
```

发布只在仓库根目录执行 `npm run release`。它会先跑测试和构建，再检查打包文件，最后发布 `blind-watermark`。如果只想预演、不真正上传，执行 `npm run release -- --dry-run`。发布与账号检查固定使用 npm 官方源，不受依赖安装镜像影响。如需登录，执行 `npm login --registry=https://registry.npmjs.org/`。

- `packages/core`：一套 RGBA / 原始 bit 算法，分别编译为 JS 和 WASM。不单独对外发布。
- `packages/blind-watermark`：唯一对外包，提供浏览器和 Node 入口。
- `packages/benchmark`：批量测试图片、干扰、指标和 JS / WASM 对照。
- `examples/web`：React + Vite 测试台。需支持模块 Worker、OffscreenCanvas 和 createImageBitmap 的现代浏览器。
- `docs/explorations`：尚未进入正式版本的算法探索档案。混合水印方向见 [`docs/explorations/hybrid-watermark/resume.md`](docs/explorations/hybrid-watermark/resume.md)。正式包仍是 3.1.1。

根 `package-lock.json` 是工作区的安装依据。`review.md` 只保留在仓库内。

## GitHub Pages 静态体验页

在仓库根目录构建并预览（已安装依赖）：

```sh
npm run build:pages
npm run preview:pages
```

打开 [构建预览](http://127.0.0.1:4173/blind-watermark/)。`examples/web/dist/` 是完整站点，可部署到任意静态子目录。保留 `assets/`，通过 HTTP 或 HTTPS 访问，不能直接双击 `index.html`。浏览器加载页面、示例图、Worker 和按需加载的 WASM，不上传用户图片或水印正文。

首次发布到 GitHub Pages：

1. 在 [Settings → Pages](https://github.com/Sherryer/blind-watermark/settings/pages) 的 **Build and deployment → Source** 选择 **GitHub Actions**。
2. 将工作流及配套的 3.0 核心、示例和依赖变更推送到 `master`。后续相关文件更新会自动构建、测试并部署，也可在 [Actions → Watermark Lab Pages](https://github.com/Sherryer/blind-watermark/actions/workflows/pages.yml) 手动运行。
3. 部署成功后使用 Actions 输出的地址。当前体验页：`https://sherryer.github.io/blind-watermark/`。

工作流只上传 `examples/web/dist/`，不用提交构建产物，也不会触发 npm 发包。

## 浏览器测试
- 3.1 的可选口令由实验室和对外包共用 `packages/blind-watermark/src/payload.ts` 实现。在安全上下文中，对 `blind-watermark:mask:v1:` 加完整口令做 SHA-512，按正文长度异或。容量由核心决定，当前最多 64 字节；未来正文超出掩码长度时，从掩码开头循环使用。写入在分片和纠错前处理，提取在水印校验后还原。相同口令复用同一掩码，不提供保密或身份验证。实验室留空代表省略参数，API 显式传空字符串会报错。
- 默认 JS、自动并行、标准 PNG。保持图片和水印内容不变，每次只切换一个参数重新生成。页面保留各配置最近一次的时间、文件大小、PSNR 和误码数。首次包含线程启动、模块加载或编译，建议分别预热再比较。
- 自动模式在不少于 1,048,576 像素的图片上按完整块行分片，写入最多使用 4 个 Worker（含协调线程），按全图位置计算正文和导频相位。小图或不支持嵌套 Worker 时只用一个。提取仍由单个 Worker 完成。
- 标准 PNG 使用浏览器编码器。快速 PNG 直接封装 RGBA，不压缩数据，约每像素 4 字节，适合本地实验或延迟优先的场景。两者均无损，但标准路径多一次画布写回，半透明像素可能受预乘取整影响。
- 生成耗时从点击算到主线程收到可下载的 PNG Blob，不含事先选择图片、预览渲染和随后回读。Worker 分别统计初始化、解码绘制、像素读写、水印计算、PNG 编码。画质按原图与实际 PNG 回读的 RGB 计算，像素改动指任一 RGB 通道不同的像素比例，不代表抗干扰能力。
- 干扰从同一份水印 PNG 独立生成。几何变形默认同尺度并排显示，裁剪会框出保留区域；像素类干扰默认拖动分隔线对比。可切回原图、水印图或干扰图。预览、下载、盲读使用同一个干扰文件，即使提取失败也能下载。JPEG 使用浏览器编码器，透明处垫白。浏览器 Canvas 预乘 Alpha 可能损失透明区域的 RGB，与服务端结果不一定逐像素一致。
- 「仅提取」读取所选输入图，不会先写入。文本用 UTF-8。裁剪、旋转、等比缩放、横向拉伸、扭曲和混合攻击只用于生成干扰图，读取端不会收到干扰参数。

## WASM 构建
`npm start`、`npm test`、`npm run build` 都会先构建核心和对外包。修改 `packages/core/src` 后可单独运行 `npm run build:core`。`tsc` 和 AssemblyScript `asc` 共享 `src/chroma-kernel.ts` 的写入和分块投票。纠错、定位和几何重采样由两种引擎共用的 JS 实现。实验室通过 Vite 资源 URL 加载，对外包把 `watermark.wasm` 放在自己的 `dist/` 里。

优化构建关闭内核逐次数组边界检查，只通过带尺寸、类型和容量检查的 `bindKernel` 入口调用。每次跨边界传一帧或一个分片，绑定将输出复制到 JS 后再手动回收 WASM 临时对象。大图仍会占用多份 RGBA 缓冲。

## 核心接口
`npm run build:core` 后，工作区内部 ESM 代码可以继续直接使用核心：

```js
import { capacity, embed, extract } from '@watermark/core';

const image = { width: 512, height: 512, data: new Uint8ClampedArray(512 * 512 * 4).fill(128) };
const bits = Uint8Array.of(1, 1, 0, 0, 1, 0, 1, 1);
console.log(capacity(image.width, image.height)); // 512 bit
const marked = embed(image, bits);
const { bits: recovered } = extract(marked);
```

3.0 的入口是 `packages/core/src/v3.ts`。输入为行优先、未预乘的 8 位 RGBA，`embed` 返回新图。每个完整 8×8 块在 R−G 差值里写一位；蓝通道写入 16 像素间距、强度 2 的定位信号，最多改变 4 级。Alpha 不变。短边至少 128/256 像素时容量为 128/512 bit。

先直接读取原网格，失败再查找裁剪相位，然后尝试仿射、等比和透视定位。每一步都必须通过同步、纠错、长度和 CRC16 检查。一次搜索出现不同的有效正文时拒绝。校验不能证明来源或排除所有误读。

### 复测正式 3.0 格式

下列命令调用 `@watermark/core` 的默认 `embed` 和 `extract`，不预先指定读取路径。`exact` 要求逐位一致；`rejected` 表示拒绝；`wrong` 包含错误正文和无水印图误报。

```sh
npm run build:core
node packages/benchmark/periodic.mjs --v3 --full
node packages/benchmark/geometry.mjs --v3 --full --length=512
node packages/benchmark/affine.mjs --v3 --full --length=512
node packages/benchmark/perspective.mjs --v3 --full --length=512
node packages/benchmark/perspective.mjs --v3 --full --length=512 --jpeg
```

## 内部算法对照（不属于 npm API）
`src/experimental` 包含 3.0 复用的编码与几何模块，以及 SVD、重复编码、双频等对照。下文省略参数时指实验函数的默认值，不是 3.0 的配置。`@watermark/core/v2` 仅供仓库内基准和回归测试，旧 WASM 仅在核心测试前单独构建。

### 二维周期重复布局
`packages/core/src/experimental/periodic.ts` 的重复模式使用 `embedPeriodic` 写入、`extractPeriodic` 盲读。

每个正方形周期保留 32 块：14 个同步标记、10 位长度、8 位校验（覆盖长度和正文）。其余块循环存正文。1–224 bit 使用 128×128 像素周期，225–992 bit 使用 256×256 周期。解码只查找周期内的位置，不推测原图宽度或裁掉了多少行。校验用于拒绝损坏，不保证检出所有错误。

不缩放、不旋转时，保留 135×135 或 263×263 像素就能在任意起点容纳一个周期的完整块（最多跳过 7 个边缘像素）。这是几何条件，不保证信号足够清晰。尤其要区分无损截取、JPEG 重编码以及二者叠加。

从根目录执行 `npm run build:core`，再执行 `node packages/benchmark/periodic.mjs --full`，可在同一批 512×512 输入上比较两种格式。`exact` 表示逐位相同，`rejected` 表示提取报错，`wrong` 表示返回了错误内容。无水印组预期全部拒绝。

### 旋转与等比缩放实验
`packages/core/src/experimental/geometry.ts` 的 `embedWithPilot` 在周期水印上增加两条正交的定位信号（导频）。它只额外改变蓝色通道，每像素最多 2 个灰度级，不占正文位置。`extractTransformed` 只接收变换后的 RGBA 图像。它用中心区域的二维频谱估算网格方向、间距和起点，在原始块对应的位置重新采样，再用周期包的同步标记和校验区分四个可能方向。无几何变换的普通裁剪仍可用 `extractPeriodic` 读取。

`extractTransformed` 的频谱搜索约覆盖 0.65–1.6 倍等比缩放，并非恢复保证。重采样可能破坏正文，即使定位准确也会读取失败。非等比拉伸另见下方仿射实验。此实验未接入正式 2.0 接口。

构建核心后执行 `node packages/benchmark/geometry.mjs --full`。每张输入使用同一条 128 bit 消息，对比无导频（`edges`）、有导频（`pilot`）和未写入（`unmarked`）。`located` 只统计网格方向误差小于 0.1°（按 90° 取模）且相对缩放误差小于 0.2% 的次数，独立于逐位还原数 `exact`。`cropped` 先缩至 87.5%，旋转 −11.5°，再截取 368×352。PSNR 按整批图片的 RGB 总平方误差计算。

### 前向纠错实验
`packages/core/src/experimental/channel.ts` 提供可选的 `fec` 模式。写入和读取要选择相同的模式，例如 `embedWithPilot(image, bits, 'fec')` 和 `extractTransformed(received, 'fec')`。纯裁剪可直接用 `extractPeriodic(received, 'fec')`。读取不需要原图、长度或预期正文。省略模式仍使用原来的重复布局。

纠错模式保留 16 个同步位置，其余位置放卷积编码后的长度、正文、CRC16 和收尾位。读取时，Viterbi 解码器使用每块投票的方向和强弱，缺失的投票不计分。校验不通过则拒绝，不返回部分正文。代价是每个 128×128 周期最多容纳 128 bit，每个 256×256 周期最多 512 bit；重复模式分别是 224 和 992 bit。129–224 bit 的消息改用纠错模式后需要更大的截图。两种布局不能互解，纠错不能用于修复已经写入的旧图。

按 UTF-8 计算，纠错模式的短、长消息分别最多 16、64 字节，即 16、64 个 ASCII 字符，或 5、21 个常用汉字。`盲水印测试A` 正好 16 字节。混合文本请用 `new TextEncoder().encode(text).byteLength` 计算，不要用 `text.length`。图片变大增加的是副本数，不会把各周期的容量相加。

构建核心后可运行以下对照。`pilot` 和 `fec` 使用相同的图片、正文、定位导频和变换参数，`unmarked` 用纠错模式读取无水印图。

```sh
node packages/benchmark/geometry.mjs --coding --full --length=512
node packages/benchmark/geometry.mjs --cross --length=512
node packages/benchmark/periodic.mjs --coding --full
```

前两条可将长度替换为 64 或 128。`--cross` 使用另外四组角度和缩放比例、独立消息种子。最后一条测试无损裁剪、JPEG 90 和二者叠加。

### 色差调制实验
`embedWithPilot(image, bits, 'fec', 'chroma')` 将正文写入每个 8×8 块内红绿通道的加权平均差值，降低边缘像素的权重。旋转、缩放后用 `extractTransformed(received, 'fec', 'chroma')`，仅裁剪或 JPEG 重编码时可用 `extractPeriodic(received, 'fec', 'chroma')`。省略最后一个参数仍使用 SVD。两者使用相同的导频、纠错编码和容量，但正文调制方式不互通。

色差法适合保留颜色的几何变换。转为灰度会消除红绿差值；裁剪后再进行 JPEG 4:2:0 压缩也可能严重损伤正文。用下面的命令比较两种载波，第二条同时检查 JPEG 90 和 80。实验只在内部 JS 模块中提供。

```sh
node packages/benchmark/geometry.mjs --modulation --full --length=512
node packages/benchmark/periodic.mjs --modulation --full
```

### 仿射盲读实验
沿用 `embedWithPilot(image, bits, 'fec', carrier)` 写入的图片，`carrier` 可选 `'svd'` 或 `'chroma'`。调用 `extractAffine(received, 'fec', carrier)` 时只提供收到的图片和写入模式，不提供原图、原尺寸、变换参数或正文。未改写入强度、导频和容量。此读法不适用于无导频的 2.0 图片。

两个导频在频谱中可有不同的方向和间距。分别估计频率和相位后，将两个频率向量组成的矩阵求逆，得到原网格在收到的图片中的两条轴，再按此网格采样。导频无法区分镜像和轴的顺序，因此对同一组投票检查四种朝向及其镜像。这里只估计整张图共用的一次仿射变换，不处理透视和局部扭曲。

```sh
npm run build:core
node packages/benchmark/affine.mjs --control --length=512
node packages/benchmark/affine.mjs --full --length=128
node packages/benchmark/affine.mjs --full --length=512
node packages/benchmark/affine.mjs --full --stress --length=512
```

`--control` 增加等比定位器对照。常规组包含水平和垂直分别拉伸 2 倍、水平缩至一半、横向拉伸后旋转、斜切、镜像和组合裁剪。`--stress` 换用另一组正文和变换，包括先旋转再拉伸、横纵比例相差 4 倍、极端缩放及大斜切。`--full` 使用 32 组 512×512 输入，含同图派生样本和合成图。

`located` 要求两条轴的向量相对误差均小于 0.2%（允许交换或反向），不检查平移。`locatedRejected` 是其中未能读出正文的次数。两者只用于诊断，成功仅按 `exact` 逐位一致统计；略超定位阈值也可能读对。无水印组用两种读法分别检查同一批图，任何返回正文都记为 `wrong`。

### 平面透视盲读实验
同一张 `embedWithPilot` 实验图也可以用 `extractPerspective(received, 'fec', carrier)` 读取。它不需要原图、变形参数或四角坐标。在中心最多 512×512 的区域内，从 7×7 个重叠小窗估计局部网格，将其拟合为一个平面透视变换，再用两路导频的相位修正采样位置。任一边不足 224 像素会拒绝；达到该尺寸也不保证有足够的局部信号和正文副本。

```sh
npm run build:core
node packages/benchmark/perspective.mjs --full --control --length=512
node packages/benchmark/perspective.mjs --full --length=128
node packages/benchmark/perspective.mjs --full --cross --length=512
node packages/benchmark/perspective.mjs --full --jpeg --length=512
```

基准用双线性采样模拟水平、垂直、旋转叠加透视和非等比缩放叠加透视裁剪。`--control` 在同一批像素上对照仿射读法，`--cross` 更换变形参数和正文种子，`--jpeg` 在变形后再压缩一次（质量 90，4:2:0）。这是软件模拟，不包含屏幕摩尔纹、镜头畸变、曝光或对焦变化，不能当作真实手机拍屏结果。

### 透视与 JPEG：宽间距导频实验
`embedWithPilot(image, bits, 'fec', carrier, 16)` 每隔两个 8×8 块写入一周期定位信号。`extractTransformed`、`extractAffine`、`extractPerspective` 均可传入第四个参数 `16`。正文、容量和 Alpha 不变。16 像素间距默认强度 2，蓝通道最多改动 4 级；原 8 像素间距强度 1，最多改动 2 级。`--wide` 用于单独对照定位器，`--v3` 测试正式自动读取。

JPEG 4:2:0 会将色度在横纵方向各减半采样。较长的导频周期能保留更多色度采样点，但对未压缩的透视图不一定有利。宽间距读法在短边至少 320 像素时使用 5×5 个 256×256 窗口，其余仍使用 7×7 个 128×128 窗口。

```sh
node packages/benchmark/perspective.mjs --full --jpeg --wide
node packages/benchmark/perspective.mjs --full --jpeg --wide --cross
node packages/benchmark/perspective.mjs --full --jpeg --wide --strength=1
node packages/benchmark/perspective.mjs --full --jpeg --444
node packages/benchmark/perspective.mjs --full --jpeg --known-grid
```

`--strength=1`、`2`、`3` 可独立控制写入强度。`--444` 取消 JPEG 色度下采样。`--known-grid` 仅供诊断：直接给采样器真实变形参数，检查正文能否读回，不是盲读成功率。`psnr` 统计变形和 JPEG 之前的写入误差，不等于人眼感知的画质。

### 限制写入误差的双频导频实验
`packages/core/src/experimental/dual.ts` 的 `embedDualPilot(image, bits, 'fec', carrier, split)` 试验两种 8/16 像素导频组合。`split=false` 在每个像素上混合后取整；`split=true` 按 32×32 分区，约四分之一区域写较强的低频，其余写较弱的高频。两者都只替换蓝通道的导频，每像素最多改动 2 级，且每张图的蓝通道平方误差总和不超过该图的默认 8 像素方案。这并不保证人眼看不见局部纹理。

`extractDualPerspective(received, 'fec', carrier)` 不需要知道写入时是否分区。分别按两种间距定位，若读出不同正文则拒绝；两路都失败时再搜索成倍的频谱峰，先用低频相位对齐，再用高频微调。这比单频多做了定位和解码，未接入默认读法。

```sh
node packages/benchmark/perspective.mjs --full --dual
node packages/benchmark/perspective.mjs --full --dual --jpeg
node packages/benchmark/perspective.mjs --full --split
node packages/benchmark/perspective.mjs --full --split --jpeg
```

`only8`、`only16`、`both` 和 `paired` 分别表示只有一路成功、两路都成功、或仅联合定位成功的逐位还原数，合计为 `exact`。`blueMSE` 是蓝通道每像素平均平方误差。比较时应同时检查未压缩和 JPEG 两组，并区分默认 8 像素导频和写入误差更大的 16 像素强度 2 方案。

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
