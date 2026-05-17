# PDF 彩页统计

一个纯静态 WebApp，用 Ghostscript WASM 的 `inkcov` 设备在浏览器内统计 PDF 彩色页面数量。

## 功能

- 拖放或选择本地 PDF 文件
- 按 C/M/Y 覆盖率阈值判断彩色页面
- 可用 `1-3,8,10-12` 这类页码范围只统计部分页面
- 显示总页数、彩页数、黑白页数和彩页页码
- 展示每页 CMYK 覆盖率明细
- 复制彩页页码或下载 CSV 结果

默认判定逻辑与 Ghostscript 命令一致：

```bash
gs -q -dNOPAUSE -dBATCH -sDEVICE=inkcov -o - input.pdf
```

当某页的 `C`、`M`、`Y` 任意一项大于阈值时，该页被判定为彩色页。默认阈值为 `0.0001`。

## 本地开发

```bash
pnpm install
pnpm dev
```

生产构建：

```bash
pnpm build
```

## 部署

项目包含 GitHub Pages workflow。推送到 `main` 后，GitHub Actions 会构建 `dist` 并发布到 Pages。

在仓库 Settings 中确认 Pages 的 Source 使用 `GitHub Actions`。
