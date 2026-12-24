# Changelog

## 2.0.0

全新实现，不兼容 1.x。

- 写入和提取只需图片与内容，不再传入长度或密钥
- 浏览器与 Node 使用同一套算法，可互相提取
- Node 直接收发 Buffer，不再依赖 Canvas 或 Base64
