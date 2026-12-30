<div align="center">
  <img src="./mini-program-avatar.png" width="110" height="110" alt="黑坑上岸记" style="border-radius: 24px;" />
  <h1>黑坑上岸记 · 云医竞钓大师积分赛</h1>
  <p>面向黑坑垂钓小队的微信小程序与微信云开发（CloudBase）全自动积分、掐鱼对决与战绩统计系统</p>

  <p>
    <img src="https://img.shields.io/badge/Platform-WeChat%20Mini%20Program-07C160?style=flat-square&logo=wechat" alt="WeChat Mini Program" />
    <img src="https://img.shields.io/badge/Backend-WeChat%20CloudBase-0052D9?style=flat-square" alt="CloudBase" />
    <img src="https://img.shields.io/badge/Tests-10%2F10%20Passing-10B981?style=flat-square" alt="Tests Passing" />
    <img src="https://img.shields.io/badge/Version-v1.1.0-2563EB?style=flat-square" alt="Version" />
    <img src="https://img.shields.io/badge/Rules-2027%20Revised-F59E0B?style=flat-square" alt="2027 Rules" />
  </p>
</div>

---

## 目录

- [项目简介](#项目简介)
- [核心特性](#核心特性)
- [系统架构与业务流](#系统架构与业务流)
- [2027 赛制与阶梯回鱼算法](#2027-赛制与阶梯回鱼算法)
- [云数据库与云函数接口](#云数据库与云函数接口)
- [快速部署与上线指南](#快速部署与上线指南)
- [本地开发与测试](#本地开发与测试)
- [常见问题排查](#常见问题排查)

---

## 项目简介

**黑坑上岸记** 是为公司 5 人黑坑钓鲤鱼小队定制的积分赛管理小程序（`云医竞钓大师积分赛 · 2027修订版`）。系统基于 **微信小程序原生框架 + 微信云开发（CloudBase）** 构建，免独立服务器与域名备案，彻底替代人工算分与 Excel 记账，完整打通：

**开竿计时签到 ➔ 2~5 人自助掐鱼对决 ➔ 阶梯回鱼自动判上岸 ➔ 全员互认自动入榜 ➔ 积分榜 / 出勤日历 / 盈亏账本 / 战报海报分享**。

---

## 核心特性

| 模块 | 核心能力说明 |
| :--- | :--- |
| **实时积分榜** | 动态名次分、上岸奖、以下克上斩马分、满 100 分永久晋级进度条；跨赛季永久累计**生涯总重量、总尾数、总出勤、黑坑净盈亏** |
| **自助掐鱼对决** | 任意选手可发起掐鱼房间并复制邀战文案进群；本人微信 `OPENID` 实时开机计时（严禁代签）；**单人出勤报重直通入榜，多人掐鱼全员互认自动入榜** |
| **阶梯回鱼引擎** | 完整支持杭州黑坑多套餐与阶梯回鱼规则（如 `小于40斤/1元 \| 40-100斤/2元 \| 大于100斤/0元`），自动反算保本上岸线并判定上岸分 |
| **垂钓出勤日历** | 极简彩色圆点月历，支持按人筛选统计本月出勤、任意年月日滚轮跳转，点击日期查看当日钓场与单场战绩 |
| **荣誉勋章与宿敌 H2H** | 自动评选 6 大趣味勋章（斩马狂魔、上岸之王、爆护天花板、黑坑提款机、全勤劳模、空军总司令）；支持任意两位选手历史交手胜负与互斩统计 |
| **战报海报生成** | 内置 Canvas 2D 高清海报绘制引擎，一键生成**赛季积分榜长图**与**单场黑坑战报图**保存相册发群 |
| **角色权限隔离** | 微信 `OPENID` 静默鉴权；数据库集合全设 `ADMINONLY`，所有读写统一走云函数服务端校验；支持跨年归零开新赛季与赛前一键清空测试数据 |

---

## 系统架构与业务流

### 整体技术架构

```mermaid
flowchart TB
    subgraph Client["微信小程序前端 (miniprogram/)"]
        Tab["液态毛玻璃自定义底栏<br/>积分榜 / 开钓中 / 日历 / 档案"]
        Pages["业务页面<br/>leaderboard / checkin / calendar / record / profile"]
        Poster["Canvas 2D 海报引擎 (utils/poster.js)"]
        EngineFE["共享算分引擎 (实时预览)"]
    end

    subgraph CloudBase["微信云开发 (CloudBase)"]
        Auth["authService<br/>OPENID 登录与身份绑定"]
        Checkin["checkinService<br/>掐鱼房间 / 计时 / 互认自动结算"]
        Match["matchService<br/>比赛增删 + 全赛季 Replay 重算"]
        Pond["pondService<br/>钓场多套餐与阶梯回鱼管理"]
        Player["playerService<br/>选手档案增改"]
        Season["seasonService<br/>赛季切换 / 跨年开季 / 重置测试数据"]
        Init["initLeague<br/>2027 赛季与杭州 5 坑初始化"]
        OCR["ocrReceipt<br/>多模态视觉识图（可选）"]
        DB[("文档型数据库 (ADMINONLY)<br/>users / players / ponds / checkins / seasons / matches")]
        Storage[("云存储<br/>称重与回鱼单凭证")]
    end

    Pages --> EngineFE & Poster
    Pages --> Auth & Checkin & Match & Pond & Player & Season & Init
    Pages --> Storage --> OCR
    Auth & Checkin & Match & Pond & Player & Season & Init --> DB
```

### 掐鱼对决互认自动结算时序

```mermaid
sequenceDiagram
    participant A as 选手 A（发起人）
    participant B as 选手 B（同局钓友）
    participant CF as checkinService 云函数
    participant DB as 云数据库（checkins / matches / seasons / players）

    A->>CF: createRoom（选钓场与套餐并本人开机）
    CF->>DB: 创建房间（status: open），记录 A 开始时间
    B->>CF: joinRoom（本人加入并开机计时）
    CF->>DB: 追加 B 计时状态（严格校验 OPENID）
    A->>CF: reportInRoom（填本人重量/尾数）
    B->>CF: reportInRoom（填本人重量/尾数）
    Note over A,B: 若有人修改重量，系统自动重置全员 confirmed=false 防作弊
    A->>CF: confirmInRoom（确认无误 1/2）
    B->>CF: confirmInRoom（确认无误 2/2）
    CF->>DB: 全员互认达成 ➔ 自动写入 matches + Replay 重算赛季与生涯数据
    CF-->>B: 返回 autoSettled: true（积分榜/日历/勋章同步更新）
```

---

## 2027 赛制与阶梯回鱼算法

### 1. 积分与晋级规则
- **动态名次分**：单人出勤保底 `1` 分；多人参赛按总重量降序排名（同重并列同分），`名次 = 1 + 严格重于自己的人数`，`名次分 = 参赛人数 - 名次 + 1`。
- **黑坑上岸奖励（+2 分）**：单人/多人各自独立判定，满足 `回鱼金额 >= 实付钓费` 自动叠加 `+2` 分（标鱼等特殊情况支持管理员手动覆写）。
- **以下克上斩马分（+2 分）**：低段位选手单场重量严格超过任意高段位选手即加 `2` 分（单场封顶不叠加，高段位不扣分）。
- **段位永久晋级**：每年 1 月 1 日全员积分清零，历史段位永久保留；单赛季每累计满 `100` 分晋升 1 级（可单赛季连升）：

| 段位值 (`tier`) | 荣誉称号 | 晋级条件 |
| :---: | :--- | :--- |
| `0` | 无段位 | 单赛季满 100 分 ➔ 三级大师 |
| `1` | 云医三级竞钓大师 | 单赛季满 100 分 ➔ 二级大师 |
| `2` | 云医二级竞钓大师 | 单赛季满 100 分 ➔ 一级大师 |
| `3` | 云医一级竞钓大师 | 单赛季满 100 分 ➔ 特级大师 |
| `4` | 云医特级竞钓大师 | 最高荣誉（封顶） |

### 2. 阶梯回鱼与 Replay 重算
- 支持 **固定单价** 与 **阶梯回鱼**（主流 `bracket_cap` 达标全额 + 超封顶线 0 元口径，同时兼容 `progressive` 分段累进口径）。
  - 示例（`小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元`，钓费 ¥120）：35 斤回鱼 ¥35（未上岸）；60 斤回鱼 ¥120（刚好上岸）；120 斤按 100 斤封顶回鱼 ¥200。
- **全赛季 Replay 引擎**：每次新增、删除或补录历史场次时，后端按时间正序重演该赛季全部比赛，确保历史斩马分、晋级节点与跨赛季 `careerStats` 零误差。

---

## 云数据库与云函数接口

### 数据库集合设计（全部设为 `无权限[ADMINONLY]`）

| 集合名 | 用途 | 核心字段 |
| :--- | :--- | :--- |
| `users` | 微信账号与角色映射 | `openid`, `role` (`admin`/`player`), `playerId` |
| `players` | 选手档案与永久生涯统计 | `name`, `avatarText`, `avatarColor`, `currentTier`, `motto`, `gear`, `careerStats` |
| `ponds` | 黑坑钓场与多套餐标准 | `name`, `district`, `openHours`, `fishTypes`, `packages[]` |
| `checkins` | 掐鱼房间与实时开钓计时 | `docType`, `date`, `status`, `pkgSnapshot`, `participants[]`, `settledMatchId` |
| `seasons` | 赛季起止段位与实时榜单 | `year`, `name`, `isCurrent`, `startTiers`, `standings[]` |
| `matches` | 正式比赛与算分快照 | `seasonId`, `matchDate`, `pondName`, `fee`, `entries[]` |

### 云函数列表（`cloudfunctions/`）

| 云函数 | 主要 Actions | 权限模型 |
| :--- | :--- | :--- |
| `authService` | `me`, `bindPlayer`, `claimAdmin`, `togglePlayerAdmin`, `setRole` | `OPENID` 静默鉴权；支持通过云函数环境变量 `ADMIN_SECRET` 自定义口令 |
| `initLeague` | 默认执行（幂等初始化） | 首个初始化者自动成为首位管理员 |
| `checkinService` | `listToday`, `createRoom`, `joinRoom`, `reportInRoom`, `confirmInRoom`, `cancelRoom` | 严禁代签；强制校验本人 `OPENID` |
| `pondService` | `list`, `create`, `update`, `addPackage`, `updatePackage`, `deletePackage`, `importText` | 读全员开放，写仅管理员 |
| `playerService` | `list`, `create`, `update` | 读全员开放，写仅管理员 |
| `matchService` | `list`, `create`, `delete` | 读全员开放，写仅管理员（自动触发 Replay） |
| `seasonService` | `list`, `current`, `startNextSeason`, `resetTestData` | 读全员开放，开新季与重置仅管理员 |
| `ocrReceipt` | `mode: 'receipt' \| 'pond'` | 读取云存储临时链接调用视觉大模型（未配 Key 时优雅降级） |

---

## 快速部署与上线指南

### 1. 环境准备与导入
1. 前往 [微信公众平台](https://mp.weixin.qq.com/) 注册个人主体小程序（服务类目选 `工具 -> 备忘录` 或 `信息查询`），记录 `AppID`。
2. 在 [微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html) 中导入本项目目录，填入真实 `AppID` 并勾选 **微信云开发**。

### 2. 开通云开发与建表
1. 点击开发者工具顶部 **「云开发」** 开通环境（新号享 6 个月微信体验版免费额度）。
2. 进入云开发控制台 → **文档型数据库**，依次新建 6 个集合：`users`、`players`、`ponds`、`checkins`、`seasons`、`matches`，权限统一选择 **`无权限[ADMINONLY]`**。

### 3. 部署云函数与初始化
1. 右键左侧 `cloudfunctions` 选择当前云环境，依次右键其下全部 **8 个云函数** → **「上传并部署：云端安装依赖」**。
2. 点击顶部 **「预览」（`Ctrl + Shift + P`）** 手机扫码进入首页，点击 **「初始化 2027 赛季」** 即可自动写入 5 位初始大师与杭州 5 大黑坑，并自动将你的微信号设为管理员。

### 4. 体验版分发与正式发布
- **团队体验版**：开发者工具点 **「上传」** → 微信公众平台「版本管理」设为体验版 → 「成员管理 → 体验成员」添加 4 位同事微信号 → 群发体验版二维码，同事进入「档案 → 选手档案」绑定本人身份即可开玩。
- **全网搜索上线**：在公众平台完成 **小程序备案**（免费）与 **个人微信认证**（30 元/年，解锁微信搜索与转发能力），补充用户隐私保护指引后提交审核发布。

### 5. （可选）配置 AI 识图环境变量
在云开发控制台 → 云函数 → `ocrReceipt` → 环境变量（运行环境选 **Node.js 18**）配置：

| 环境变量 | 阿里云百炼示例 | 智谱 AI 示例 |
| :--- | :--- | :--- |
| `VISION_API_URL` | `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions` | `https://open.bigmodel.cn/api/paas/v4/chat/completions` |
| `VISION_API_KEY` | 你的百炼 API Key | 你的智谱 API Key |
| `VISION_MODEL` | `qwen-vl-plus` | `glm-4v-flash` |

---

## 本地开发与测试

```text
yunyi-fishing-league/
├── miniprogram/        # 小程序源码（WXML / WXSS / JS / 自定义毛玻璃底栏）
├── cloudfunctions/     # 8 个独立可部署的微信云函数
├── shared/             # 单一事实来源：核心算分/阶梯回鱼/勋章/H2H 引擎与默认数据
├── scripts/            # 共享代码同步脚本
└── tests/              # Node.js 原生测试套件（node:test）
```

```powershell
# 修改 shared/scoringEngine.js 后一键同步到前端与各云函数目录
npm run sync-shared

# 运行全部 10 项核心赛制、阶梯回鱼、盈亏、勋章、H2H 与防作弊单元测试
npm test
```

---

## 常见问题排查

- **右键 `cloudfunctions` 选择环境时显示「无」**：刚开通云环境存在 IDE 缓存，点击菜单「项目 → 重新打开此项目」即可刷新出环境列表。
- **上传云函数报 `TLS connection` 断开**：通常由系统代理/VPN 导致，在开发者工具「设置 → 代理设置」切换为「不使用任何代理，直连网络」后重试即可。
- **上线前清理测试数据**：管理员进入 **「档案 → 赛制规则」** 底部点击 **「清空测试数据并重置当前赛季」**，可一键清空测试比赛与签到记录，同时完整保留钓场套餐、选手档案与微信绑定。
