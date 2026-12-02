<p align="center">
  <img src="resources/icon.png" alt="jobpilot" width="104">
</p>

<h1 align="center">jobpilot</h1>

<p align="center"><a href="README.md">English</a> ｜ <b>简体中文</b></p>

<p align="center">
  <a href="https://github.com/aaronzyf/jobpilot/stargazers"><img src="https://img.shields.io/github/stars/aaronzyf/jobpilot?style=flat-square" alt="Stars"></a>
  <a href="https://github.com/aaronzyf/jobpilot/commits/main"><img src="https://img.shields.io/github/last-commit/aaronzyf/jobpilot?style=flat-square" alt="Last commit"></a>
  <a href="https://github.com/aaronzyf/jobpilot/commits/main"><img src="https://img.shields.io/github/commit-activity/m/aaronzyf/jobpilot?style=flat-square" alt="Commit activity"></a>
  <a href="https://hits.sh/github.com/aaronzyf/jobpilot/"><img src="https://hits.sh/github.com/aaronzyf/jobpilot.svg?view=today-total&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMDI0IDEwMjQiIHdpZHRoPSIxMDI0IiBoZWlnaHQ9IjEwMjQiPgogIDxyZWN0IHg9IjAiIHk9IjAiIHdpZHRoPSIxMDI0IiBoZWlnaHQ9IjEwMjQiIHJ4PSIyMzIiIGZpbGw9IiM3MTMzZWEiLz4KICA8IS0tIOaPj%2Bi%2BueeahOe6uOmjnuacuu%2B8jOWwluerr%2BacneWPs%2BS4iu%2B8m%2BS4i%2BaWueS4gOmBk%2Ba1hee0q%2BW8p%2Be6v%2BihqOekuui1t%2Bmjnui9qOi%2FuSAtLT4KICA8ZyB0cmFuc2Zvcm09InRyYW5zbGF0ZSgyMzggMjc2KSBzY2FsZSgyMS42KSIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIgogICAgIHN0cm9rZS13aWR0aD0iMS42IiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBzdHJva2UtbGluZWNhcD0icm91bmQiPgogICAgPHBhdGggZD0iTTIyIDIgTDE1IDIyIEwxMSAxMyBMMiA5IFoiLz4KICAgIDxwYXRoIGQ9Ik0yMiAyIEwxMSAxMyIvPgogIDwvZz4KICA8cGF0aCBkPSJNMzE0IDgzMCBRNTExIDk1OCA3MDggODMwIiBmaWxsPSJub25lIiBzdHJva2U9IiNiYzliZmYiCiAgICAgICAgc3Ryb2tlLXdpZHRoPSIzMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8%2BCjwvc3ZnPgo%3D)" alt="Hits"></a>
</p>

求职助手桌面应用：把岗位发现、匹配评分、投递记录、沟通往来和面试邀约集中在一处管理。

无需账号、无需订阅：自己配置模型接口，数据只留在本机。

**官网** → [jobpilot 产品站（简体中文）](https://aaronzyf.github.io/jobpilot-website/)

## 功能

- **概览**：近 7 天的岗位发现、匹配、投递与沟通趋势，以及今日抓取分布
- **侧栏**：可折叠为纯图标窄栏，计数以角标气泡显示，渠道按品牌色块区分，折叠状态本地记忆
- **岗位池**：按渠道与岗位方向筛选（方向从简历的求职意向里提取，一份简历可对应多个方向），另支持工作方式、地区、雇佣类型、发布时间与匹配分数筛选；支持收藏与自定义视图
- **投递**：记录状态、简历快照与邮件正文，完整留痕
- **沟通**：按岗位归档往来邮件，支持未读标记与站内回复
- **面试邀约**：轮次、时间、形式、面试官与状态管理，提供列表、周历与月历三种看法；详情面板顶部可在面试预约、沟通记录与岗位信息之间切换，不必跳页
- **求职者**：多份简历，各自独立的匹配结果；点击简历文件名可直接预览解析后的简历正文
- **设置**：模型接口与分场景模型、主题、界面语言与文字大小档位、招聘渠道与本地数据管理；关于页展示版本、运行平台和更新入口

## 界面预览

以下为示例数据下的深色主题界面，支持中英双语与明暗主题切换。

<table>
  <tr>
    <td><img src="docs/screenshots/dashboard.png" alt="概览" width="420"></td>
    <td><img src="docs/screenshots/jobs.png" alt="岗位池" width="420"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/messages.png" alt="沟通" width="420"></td>
    <td><img src="docs/screenshots/interviews.png" alt="面试邀约" width="420"></td>
  </tr>
</table>

## 快速开始

需要 Node.js 与 pnpm。

```bash
pnpm install
pnpm dev          # 启动应用
pnpm typecheck    # 类型检查
pnpm build        # 构建到 src/apps/desktop/out
pnpm icons        # 从 icon.svg 重新生成 resources/icon.*
```

## 技术栈

Electron + React + TypeScript + Tailwind CSS + SQLite（better-sqlite3）+ Drizzle ORM；面试日历的横向长条用 `@tanstack/react-virtual` 做虚拟化渲染。支持 macOS / Windows。

## 数据存储

全部数据保存在系统用户数据目录下的单个 SQLite 文件里，首次启动自动建表。简历正文与沟通记录不出本机。

「设置 → 数据」里能看到这个路径，并提供一键备份、岗位池 CSV 导出和面试日程 `.ics` 导出。

## 模型接口

应用不自带模型服务。「设置 → 模型」里选择「配置自带接口」，填上 Base URL、API Key 与各场景的模型名即可，任何兼容 OpenAI chat-completions 协议的服务都能用。

密钥经系统钥匙串加密，不以明文入库。未配置接口时，依赖模型的操作会明确说明尚未配置，而不是假装跑完。

## 开发状态

处于早期开发阶段。界面与本地数据链路已经完整可用；岗位抓取、简历解析、模型调用与邮件收发这些依赖外部服务的环节尚未接通，界面上会明确说明原因和接下来的步骤，而不是假装成功。

## 打赏

如果这个项目帮你省了点时间，欢迎请我喝杯咖啡；不打赏也完全不影响使用，功能上没有任何区别。

<table>
  <tr>
    <td align="center" valign="top">
      <img src="docs/donate/wechat-reward.jpg" width="230" alt="微信赞赏码"><br>
      <sub>微信赞赏码 —— 需用微信「扫一扫」，<br>其他扫码工具无法识别</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/donate/alipay-qr.jpg" width="230" alt="支付宝收款码"><br>
      <sub>支付宝 —— 需用支付宝「扫一扫」，<br>其他工具无法识别</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/donate/usdt-trc20.jpg" width="230" alt="USDT TRC20"><br>
      <sub>USDT · TRON（TRC20）</sub>
    </td>
  </tr>
</table>

USDT 钱包地址 —— 仅限 TRON（TRC20），选错网络会直接丢失：

```
TTAKbHrPGPXXab8rUZL1HsGp5noxvs4zb6
```

