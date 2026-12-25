# 若重启：产品化实施方案

当前不要执行本文。正式版本保持 3.1.1。只有在明确要做 3.2，或用户要求把混合模式收进产品时，才按本文实施。

先读 [resume.md](resume.md) 和 [tradeoffs.md](tradeoffs.md)。

## 目标形态

建议的 3.2 不是替换默认算法，而是增加可选模式：

- 默认 `embed` / `extract` 继续写、读 3.1 格式
- 新增显式写入选项，例如 `mode: 'hybrid'`
- 提取端以自动兼容 3.1 与混合格式为目标
- 旧 3.1 客户端不保证读取混合图，文档必须写明

在自动兼容、内存和回退场景验收之前，不要改默认格式，不要升版本，不要改对外 README 的能力承诺。

## 不可破坏的行为

- 不传新选项时，`embed` / `extract` / `capacity` 与 3.1.1 一致
- 3.1 图继续能被默认读取
- 口令仍只做混淆，不提供校验
- 容量仍按短边 128/256 给出 128/512 bit
- Alpha 不变
- 未读到完整水印时失败，不返回部分正文
- 一次搜索出现不同有效正文时拒绝

## 建议实施顺序

### 1. 先把实验实现收成可维护模块

从这些文件搬逻辑，不要复制一份到文档目录：

- 写入：`packages/benchmark/carriers.mjs`
- 分阶段读取：`packages/benchmark/fusion.mjs` 的 `readStaged`
- 正式 FEC / 导频 / 几何：`packages/core/src/experimental/` 与 `v3.ts`

生产代码应进入 `packages/core`，同时提供 JS 与 WASM 可走的路径。实验脚本继续留在 benchmark，改为调用生产实现或保留为对照。

### 2. 先降内存，再谈大图

禁止在 4K 图上分配两份整图 `Float32` 投影。可选做法：

- 按块计算投票，不保留整图投影
- 或投影用更紧的标量缓冲，并在阶段结束后释放

验收：1920×1080 与 3840×2160 的峰值额外内存有测量记录。

### 3. 固定产品参数

除非有新的预注册实验，写入保持：

- 色差步长 7
- 亮度步长 3
- 导频仍走蓝通道 16 像素方案
- 读取走分阶段联合，不走穷尽 `readHybrid`

不要把 C4–C10 再扫一遍来“优化 0.1 dB”。

### 4. 读取 API

建议：

- `embed(image, bits, { mode: 'hybrid' })`
- `extract(image)` 自动尝试 3.1，失败再尝试混合；或提供显式 `mode`
- 两套都读出不同正文时拒绝

必须单独测量：

- 无水印图的误报
- 无水印图的耗时，因为失败路径可能跑两套搜索
- 3.1 图被混合读取器误读的情况
- 混合图被 3.1 读取器拒绝，而不是读出错误正文

### 5. 回归与对照

至少重跑：

```sh
npm run build:core
node --test packages/benchmark/tests/fusion.test.mjs packages/benchmark/tests/carriers.test.mjs packages/core/tests/channel.test.mjs packages/core/tests/geometry.test.mjs
node packages/benchmark/compare-carriers.mjs --staged --smoke
```

产品化前再跑全量 `--staged`，并与 [results/round3-staged/summary.json](results/round3-staged/summary.json) 的 C7 对照。允许实现误差，不允许无损、仅裁剪、无标拒绝回退。

另外补这些本轮没做完的验收：

- 短边 128–255 与 256 以上的容量边界
- 非 8 倍数尺寸，若正式 API 仍要求完整块，要保持 3.1 的同样限制
- 口令路径
- 浏览器与 WASM
- 真实截图工具，而不只是 Headless Chrome
- 透视 + JPEG 相对 3.1 的回退是否可接受

### 6. 文档和版本

只有验收通过后才：

- 升到 3.2.0
- 更新 CHANGELOG、中英文 README
- 写明默认仍是 3.1 格式
- 写明混合模式的收益和回退
- 写明旧客户端读不了新图

## 建议验收线

相对 3.1，混合模式至少同时满足：

- 默认路径 bit 级行为不变
- 无损和仅裁剪不差于 3.1
- 裁剪 + JPEG 80 明显高于 3.1
- 无标对照不出现错误正文
- 透视 + JPEG、缩放后再裁的回退被写进文档，而不是 silently 发布
- 512×512 无损读取不明显回到数百毫秒长尾
- 大图内存可接受

若产品不能接受透视压缩回退，就不要发布混合模式，即使裁剪 JPEG 更好。

## 明确不做

- 不把实验 `readHybrid` 穷尽搜索直接当生产 `extract`
- 不在未测自动兼容前宣称“用户不用选模式”
- 不为灰度去色重开 SVD，除非 [../grayscale/README.md](../grayscale/README.md) 的验证先做完
- 不把 benchmark 的 679/988 写成线上成功率
