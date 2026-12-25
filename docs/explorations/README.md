# 探索档案

这里保存尚未进入正式版本的算法探索。正式包仍是 `blind-watermark@3.1.1`，默认 `embed` / `extract` 行为不变。

新上下文请先读对应方向的 `resume.md`，不要从聊天记录或系统临时目录恢复结论。

## 方向

| 方向 | 状态 | 入口 |
| --- | --- | --- |
| 混合水印：色差 + 亮度，抗裁剪后 JPEG | Validated / Paused | [hybrid-watermark/resume.md](hybrid-watermark/resume.md) |
| 灰度 / 去色后的恢复 | 未验证 | [grayscale/README.md](grayscale/README.md) |

状态含义：

- `Exploring`：还在做实验
- `Validated`：已有可复核数据
- `Paused`：暂不产品化
- `Rejected`：已有证据表明不值得继续
- `Adopted`：已进入正式版本

## 阅读顺序

1. [hybrid-watermark/README.md](hybrid-watermark/README.md)：结论和边界
2. [hybrid-watermark/resume.md](hybrid-watermark/resume.md)：接手清单
3. [hybrid-watermark/implementation.md](hybrid-watermark/implementation.md)：若决定做 3.2，按此实施
4. [hybrid-watermark/design.md](hybrid-watermark/design.md)、[experiments.md](hybrid-watermark/experiments.md)、[tradeoffs.md](hybrid-watermark/tradeoffs.md)

实验代码留在 `packages/benchmark/`，这里只引用，不复制一份实现。

## 复现前注意

- 先执行 `npm run build:core`。
- `example.png` 当前缺失。探索脚本会跳过它，得到 26 张输入，而不是 README 基准里的 32 张。
- 原始逐样本 records 体积较大，档案只保存 summary、settings、诊断 JSON 和分组复算。数字以 [hybrid-watermark/results/](hybrid-watermark/results/) 为准。
