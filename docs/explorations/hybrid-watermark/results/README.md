# 实验结果副本

这些文件从 2026-12-25 的临时目录复制或复算而来，避免依赖 `/tmp` 和 macOS `T/`。

| 路径 | 来源 | 内容 |
| --- | --- | --- |
| `diagnose-31.json` | `/tmp/diagnose-31.json` | 3.1 失败分类。原文件是两段拼接 JSON，这里收成一个对象。裁剪已知相位仍是脚本里的 `(3,7)`，解释时以 `diagnose-payload.json` 为准。 |
| `diagnose-payload.json` | `/tmp/diagnose-payload.json` | 正确相位上的投票、标记和 FEC 分解。含逐样本明细。 |
| `round1-carriers/` | `watermark-carriers-P06Zri` | 黑边修正后的四载体 summary / settings |
| `round1-carriers-before-black-mask/` | `watermark-carriers-6BRJ3l` | 修正前对照，只用于解释亮度旋转从 9 到 29 |
| `round2-fusion/` | `watermark-fusion-c0eBYz` | 同一张 7/3 图的六种读法 |
| `round3-staged/` | `watermark-staged-1u2Fwv` | 分阶段读取和 C4–C10 |
| `round3-clean-latency.json` | `watermark-perf-vf0dar/latency.json` | 无损单进程耗时 |
| `derived-group-counts.json` | 由当时仍在的逐样本 records 复算 | 照片组 / 合成组拆分 |
| `screenshot-chrome.json` | 终端汇总 | Chrome 截图 1,092 次检查。没有逐样本原始文件。 |

逐样本 records 体积大约数 MB，没有全部入库。若要重算分组，需要重新跑对应命令，而不是假设临时目录还在。
