# 混合水印：新上下文接手指南

你在一个新会话里。不要依赖聊天记录，也不要去系统临时目录找结论。

## 先记住这 6 件事

1. 正式包是 `blind-watermark@3.1.1`。默认算法仍是 3.1 色差格式。
2. 本方向状态是 `Validated / Paused`。先读档案，不要先改生产代码。
3. 实验代码在 `packages/benchmark/`，不在 `packages/core/src` 的默认路径里。
4. 当前工作区里这些实验文件可能还没提交。先看 `git status`，不要 `git add` / `reset`，除非用户明确要求。
5. `example.png` 缺失。探索脚本用 26 张图。
6. 用户若只是问“现在怎样”，先给结论，不要自动开始 3.2。

## 30 秒结论

混合 7/3 写入 + 分阶段联合读取，提高了裁剪后 JPEG 恢复，但透视压缩和部分截图缩放场景不如 3.1。画质接近。值得保留，不值得替换默认算法。

对照数字：

- 3.1 合计 556/988，混合 679/988
- 裁剪 + Q80：22/156 → 87/156
- 透视 + Q90：41/52 → 30/52
- 无损分阶段读取 P95：5.82 ms；穷尽联合是 453.79 ms

## 阅读顺序

1. [README.md](README.md)
2. [tradeoffs.md](tradeoffs.md)
3. [experiments.md](experiments.md)
4. [design.md](design.md)
5. 若用户要求产品化，再读 [implementation.md](implementation.md)

数据目录：[results/](results/)

## 关键文件

| 路径 | 作用 |
| --- | --- |
| `packages/core/src/v3.ts` | 正式 3.1 读写，不要为探索去改它 |
| `packages/benchmark/carriers.mjs` | 实验写入和固定混合读取 |
| `packages/benchmark/fusion.mjs` | `readHybrid` 穷尽联合，`readStaged` 分阶段 |
| `packages/benchmark/compare-carriers.mjs` | `--fusion` / `--staged` / `--perf` |
| `packages/benchmark/diagnose-31.mjs` | 3.1 失败分类；裁剪已知相位有 `(3,7)` 错误 |
| `packages/benchmark/diagnose-payload.mjs` | 正确相位 `(5,1)` 的投票和 FEC 分解 |
| `packages/benchmark/cases.mjs` | 26/32 张输入、`warp()`、缺图跳过 |
| `packages/benchmark/tests/fusion.test.mjs` | 分阶段、冲突、黑边、几何回退 |
| `packages/benchmark/tests/carriers.test.mjs` | 各载体盲读和裁剪 |

## 复现命令

在仓库根目录：

```sh
npm run build:core
node --test packages/benchmark/tests/fusion.test.mjs packages/benchmark/tests/carriers.test.mjs packages/core/tests/channel.test.mjs packages/core/tests/geometry.test.mjs
node packages/benchmark/compare-carriers.mjs --staged --smoke
node packages/benchmark/compare-carriers.mjs --perf
```

全量对照，耗时数分钟：

```sh
node packages/benchmark/compare-carriers.mjs
node packages/benchmark/compare-carriers.mjs --fusion
node packages/benchmark/compare-carriers.mjs --staged
```

诊断：

```sh
node packages/benchmark/diagnose-31.mjs
node packages/benchmark/diagnose-payload.mjs
```

`diagnose-payload.mjs` 仍输出 `/tmp/diagnose-payload.json`。档案里已有副本。`diagnose-31.mjs` 把 JSON 打到 stdout。

不要跑依赖 `example.png` 的旧 `packages/benchmark/tests/benchmark.test.mjs` 全量，它会因缺图失败。

## 已知陷阱

- 裁剪 `(51,79)` 的读取相位是 `(5,1)`。`(3,7)` 只是窗口原点模 8。
- 第一轮亮度数字必须用黑边修正后的结果。修正前旋转是 9/52。
- `readHybrid` 是诊断读法，会穷尽失败支路。产品候选是 `readStaged`。
- `readStaged` 早停后，看不到后续阶段的第二条冲突正文。
- Worker 不继承主进程 `argv`。`compare-carriers.mjs` 已通过 `workerData` 传递模式。
- 并行跑出来的 `medianMs` 不能当延迟。延迟看 `--perf`。
- 3.1、亮度、混合是不同格式，不能拿 A 的读取器去读 B 的图再比较。
- 透视诊断 104 次和对照里的 `perspective90` 52 次不是同一组攻击。
- 根 README 提到的 `docs/showcase.md` 当前不在仓库里。

## 若用户要继续，按这个顺序问或做

1. 只是保存经验：档案已经在，不必重跑全量。
2. 要验证某条结论：先跑 smoke 和相关单测，再决定是否全量。
3. 要做 3.2：先读 `implementation.md`，默认路径保持 3.1，混合做可选模式。
4. 要做灰度：先读 [../grayscale/README.md](../grayscale/README.md)，不要直接改 3.1，也不要先重开 SVD。
5. 要提交：等用户明确说提交。提交前把实验代码和本档案分开说明。

## 未完成

- 生产级内存和 WASM
- 自动兼容 3.1 / 混合
- 真实截图与传播链
- 灰度去色
- 透视压缩专项：定位偏差、重采样、正文不足三者还没在混合格式上拆开
- 对外文档和版本号

在这些完成前，不要把探索结果写进 3.1.1 的用户文档。
