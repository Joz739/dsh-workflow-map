# dsh-workflow-map

[**English**](README.en.md) · 简体中文

DeepSeek Harness 插件：把当前会话渲染为一张可交互的分步工作流地图。

https://github.com/deepseek-ai/deepseek-harness/discussions/11660

>  **宿主适配要求（Host requirement）**
> - **DSH 内核**：`engines.dsh` = `>=0.2.1-rc.1 <0.3.0-0 || >=0.2.2-rc.1 <0.3.0-0`，覆盖 `0.2.1` 全系列（`0.2.1-rc.1` 至 `0.2.1-rc.5`）与 `0.2.1` 正式版，并显式覆盖 `0.2.2` 预发布链（已实测 `0.2.2-rc.1`）。
> - **Node.js**：`>=20`（`engines.node`）。
> - 宿主包以 `peerDependencies` 声明（均为可选 peer，区间与 `engines.dsh` 一致），不打包宿主；低于 `0.2.1-rc.1` 或 `0.3.0` 及以上的宿主不在声明范围内。
> - 区间写法：两段并集。第一段 `>=0.2.1-rc.1 <0.3.0-0` 在 `0.2.1` 元组上带显式预发布标签，用于匹配 `0.2.1-rc.x`；第二段 `>=0.2.2-rc.1 <0.3.0-0` 让 **npm / pnpm 默认的 engines 判据**也接受 `0.2.2-rc.x`（单段 `>=0.2.1-rc.1 <0.3.0-0` 在默认判据下会静默排除其它元组的预发布版本，DSH 自身闸门带 `includePrerelease` 则不受影响）。上界 `<0.3.0-0` 小于 `0.3.0` 的任何预发布版本，因此整条 `0.3` 线（含 `0.3.0-rc.1`）都在区间外。

逐版本核验方式与结论：

| 宿主版本 | 核验方式 | 结论 |
|---|---|---|
| `0.2.1-rc.3` | 实机运行：插件加载、面板注入、视图路由 | 基线版本 |
| `0.2.1-rc.1` / `0.2.1-rc.2` / `0.2.1-rc.4` / `0.2.1-rc.5` | 跨版本契约核验：闭包元数据、逐文件 SHA-256、契约锚点窗口 | 九个契约点未变 |
| `0.2.2-rc.1` | 新内核实机核验：插件启用态、宿主半 ESM 链接、九个契约点、活体 `workflowView` 投影写入 | 适配，加载期无硬失败 |

契约核验不等于实机运行：`0.2.1` 那四个版本只处理已发布的产物与契约锚点，未启动宿主。`0.2.2-rc.1` 是 2026-11-06 在升级后的宿主内核上做的实机核验（声明区间、加载链、运行投影三层），方法与证据见 [`docs/host-compatibility.md`](docs/host-compatibility.md)。

三个入口共用同一份数据与同一套组件：侧边栏面板项（`sidebar.panellist`）、主内容区（`main`）、
会话标签栏（`conversation.view`）。面板将会话事件折叠为分步序列，展示每步的状态、进度、
工具调用与文件操作，并支持在会话运行中向其下一步注入提示词。

![工作流地图主界面（深色主题）：串行主流程 + 两侧类型接口 + 右页详情](docs/screenshots/01-main-dark.png)

*主界面（深色）：中为串行主流程（每步一张单元卡，两侧圆形接口为工具/文件类型），右为分步详情；
页头依次为刷新、热注入、GitHub Star 与设置。*

### 界面截图（完整预览）

| | |
|---|---|
| ![热注入界面：把提示词排入下一步队列](docs/screenshots/05-hot-inject.png) | ![设置面板：配色、动效、详情深度与导出](docs/screenshots/06-settings.png) |
| **热注入**：提示词排入下一步执行队列，被取用前可撤回 | **设置**：配色、动效、详情深度、节点上限与导出 |

以上三张为 demo 会话的真实截图，已裁剪去除侧边栏与会话列表；热注入输入框中的文字为示例，未发送。

![license](https://img.shields.io/badge/license-MIT-blue)
![platform](https://img.shields.io/badge/platform-DeepSeek%20Harness-brightgreen)
![node](https://img.shields.io/badge/node-%E2%89%A520-informational)
![version](https://img.shields.io/badge/version-1.1.1-success)

---

## 1. 它解决什么问题

长任务的会话日志会增长到上千条事件。定位「当前处于第几步」「这一步做了什么」「已经完成多少」
需要在日志中回溯。本插件把这三类信息呈现为一屏可读的视图，数据来源与判定规则全部可追溯。

### 界面结构

```
┌──────────────────────────────┬───────────────────┐
│ 当前会话            4/10 · 46%              ⚙ │
├──────────────────────────────┼───────────────────┤
│ ◯─┐  01/10  骨架与最小注册   │  第 5 步详情      │
│   │   ▓▓▓▓▓▓▓▓▓▓ 100%        │  ──────────────── │
│   │                        │  这一步骤调用的    │
│ ◯─┘  02/10  宿主投影与折叠   │  ● md 类型  4 处  │
│   │   ▓▓▓▓▓▓▓▓▓▓ 100%        │  ● js 类型  2 处  │
│   │                        │  ● pwsh类型 2 处  │
│ ◯─┐  05/10  浏览器壳与挂载点 ← 运行中（高亮） │
│   │   ▓▓▓▓▓░░░░░ ~58% 估算  │  第 5 步详情      │
│   │   3 分钟前估计          │  这一步骤交了什么 │
│   │                        │  ● 已完成         │
│ ◯─┘  06/10  分步卡片与进度条 │  12 工具 12 文件  │
│       ▓▓▓░░░░░░░ ~36% 估算  │  ──────────────── │
│                              │  热注入 [.......] │
└──────────────────────────────┴───────────────────┘
   主流程（每步一个单元，两侧圆点为类型接口）   右页（点击后打开）
```

> 示意图，非截图；实际界面见上方截图。

---

## 2. 核心能力

以下四块能力对应界面上的四个区域：注入（页头按钮与右页输入条）、进度（卡片下方轨道）、
布局（主流程与两侧接口）、状态编码（动画与配色）。

### 2.1 热注入（steer / unsteer）

**写入语义**：`POST /dsh-workflow/steer` 调用宿主的 `agent.steer(message)`，消息进入会话收件箱的
`next-step` 队列，在**当前轮次结束后**由下一步取用。调用不触发 `cancel`，因此不中断正在执行的轮次。

| 端点 | 方法 | 语义 |
|---|---|---|
| `/dsh-workflow/steer` | POST | 写入一条提示词到 `next-step`；响应返回本次生成的 `messageId` |
| `/dsh-workflow/unsteer` | POST | 按 `messageId` 调用 `agent.inbox.remove()`，把**尚未被取用**的消息移出收件箱 |

**状态判定**（三者互斥，均由日志派生，不由前端推测）：

| 状态 | 判定依据 |
|---|---|
| 待拾取 | 存在 `agent/inbox/spliced` 且无同 id 的 `user/message` |
| 已接下 | 存在同 id 的 `user/message`（轮次已 claim） |
| 已撤销 | 存在 `agent/inbox/spliced { outcome: "canceled" }` 且该 id 未被 claim |

HTTP 200 仅表示消息已进入收件箱，**不等价于**会话已读取；「待拾取」与「已接下」的区别由上述日志
事件区分。撤回的持久记录是 splice 的**位置**而非消息 id，因此折叠侧维护一份收件箱台账
（按宿主 `inboxProjectionDefinition` 的 splice 语义逐条重放）才能定位被移除的具体行。

失败语义：文档型错误一律返回 JSON，不向 HTTP 层抛出异常。常见状态码：`400` 缺字段 /
body 非 JSON，`404` 会话不存在，`409` 会话未在运行或消息已被取用，`413` 文本超 2000 字或
body 超 64 KiB，`503` 宿主未暴露相应能力。

### 2.2 进度估算

每步的百分比按以下**优先级**取值（`src/fold.mjs` 的 `percentFor`）：

| 优先级 | 状态 / 来源 | 计算规则 | 上限 |
|---|---|---|---|
| 1 | 完成 `closed` | 固定为 100% | 100 |
| 2 | 失败 | 保留最后一次自报或估算值及来源；无值时不显示数字 | — |
| 3 | 运行中 · 模型自报 `model` | 取该步最近一次 `stepProgress/report` 的百分比 | 99 |
| 4 | 运行中 · 时间基线 `baseline` | `elapsed / median(本会话已完步耗时) × 100` | 90 |
| 5 | 运行中 · 计划步序 `baseline:steps` | 尚无已完步耗时时，用 `当前步序 / 总步数 × 100` 冷启动（计划 ≥ 2 步且不是首步） | 90 |
| — | `none` | 无可用来源 | 不显示数字 |

约束：运行中的步不会显示 100%；完成步固定 100%；失败步保留最后一次数值；回合已结束、仍在等待下一回合的步不显示数字，
而不是填 100%。

**待办表的全局完成率不参与步级百分比。** 它是「已完成行 / 全部行」的会话级事实，不是这一步的测量值：把它填进某一步，
等于把整体数字交给局部，同一份半完成的清单里每一步都读到同一个值，且只在该表被重写时才变。在 167 份会话日志上实测，
38 个运行中的步里有 23 个显示的正是整场会话的完成率。模型自报与时间基线都是关于该步的量，因此只保留这两条来源；
高水位记录 `step.maxPercent` 仍写入，只作为两条推算来源的下限，不抬高自报值，也不参与完成步的计算。
`foldTodos` 将已结束行改回 `in_progress`、或降级为 `pending` 时，清空 `percent` 与 `maxPercent` 并重置
`startedAt`：已结束记录的数字属于那一次结束，不属于重新打开它的行。

**`awaitingNextTurn`**：待办表仍把该行写成 `in_progress`，但它所在的回合已由 `turn/end` 结束、且没有 `turn/start`
开启下一回合（PAE 会在下一回合继续这一步）。此时面板标「等待下一回合」，进度条不出数字。它是**步级**字段，
与会话级的 `view.running`（此刻有没有开着回合）是两个问题，视图同时发布两者。

进度条下方另有一行元信息：`N 分钟前估计`，即 `view.asOf − step.lastEstimateAt`。
该值描述数字的**陈旧程度**，用于区分「正在更新」与「长时间未更新」。字段缺失时整行不渲染。

### 2.3 模型自报工具

宿主提供 `tools` 服务时，本插件注册 `report_step_progress(percent, note?)`。模型在完成一段可观察的工作后调用它，
插件把 `{ percent, note }` 作为 `stepProgress/report` 事件写入当前会话；`percent` 取 0–100 的有限数值，`note` 最长 200 字。

注册是碰撞安全的：宿主中已存在同名工具时（例如伴生插件先注册），本插件跳过注册。面板设置卡片的「自报工具」一行
显示当前状态：`内置`（本插件注册）、`外置`（同名工具已存在）、`不可用`（宿主未提供 `tools` 服务或注册失败）。
无论工具是否可用，投影与视图路由都会正常挂载。

### 2.4 单页布局

一条纵向主流程，每步一个单元；单元左右两侧各挂若干**圆形接口**，每个接口对应一类工具或文件类型。

| 维度 | 规则 |
|---|---|
| 分侧依据 | 读取类（`read` / `grep` / `glob` / 路径查询）在左；写入与执行类（`edit` / `write` / `pwsh`）在右 |
| 每侧容量 | 2 个接口 |
| 溢出处理 | 超出部分不渲染，单元上标注「另有 N 类未画在两侧」 |
| 连接 | 接口与单元之间为直线 |
| 详情 | 点接口 → 右页展示该类调用清单；点单元 → 右页展示该步记录 |

选择单页而非多列的理由是上下文连续性：两列布局在切换分步时会同时改变两个滚动区的位置，
单页布局下主流程位置不随右页开合而变动。

### 2.5 视觉状态编码

运行中的单元及其唯一一条指向它的连接线使用流动渐变；其余单元即使状态为 `running`（例如已失焦）
也只做静态填充。动画时长与阈值定义在 `src/client/theme.js`：

| 元素 | 实现 | 周期 |
|---|---|---|
| 运行单元外框 | `::after` 多色线性渐变背景 + 位移动画 | 2.6 s |
| 运行单元状态环 | 不透明度脉动 | 1.6 s |
| 进度条填充 | 背景位移 | 1.5 s |
| 活动指示点 | 三点错相呼吸 | 1.2 s |

`data-motion="static"`（设置项「减少动效」，或系统 `prefers-reduced-motion: reduce`）会把面板内
所有动画置为 `none`，此时 `document.getAnimations()` 返回空集；`data-idle="1"`（会话空闲）
则将动画置为 `paused` 而保留当前帧，两者语义不同。

### 2.6 三入口一致性

三个入口注册的是同一个组件、同一份轮询与同一份偏好记录，不存在第二套实现。
会话标签栏入口额外携带一个无边盒标记，配合 `:has()` 规则在那一页收起宿主渲染的输入框；
切回对话页由宿主卸载该视图后自动恢复。

---

### 2.7 进度心跳（模型闹钟）

长任务中，待办表与进度条需要定期刷新；模型不主动上报时，进度会停在旧值。
本插件在宿主侧内置「模型闹钟」：每隔 N 分钟，对**正在执行**的会话（`agent.status === "running"`）
通过 `agent.steer(...)` 投递一条插件来源的提醒（在下一个 step 边界被接管，不打断当前工具调用），
要求模型刷新待办表并调用 `report_step_progress`，并显式要求**不要改变已规划好的路线、不要调整既定计划或思路**，只更新待办与进度。空闲会话不唤醒，避免无谓的整轮 token 消耗。

- **间隔可调**：面板齿轮（设置卡）里的「心跳间隔」= 关闭 / 3 / 5（默认）/ 10 / 20 分钟。选择会即时
  写入宿主并持久化到 `~/.dsh/workflow-map/heartbeat.json`，重启后保留。
- **只推进度、不改状态**：提醒本身只是一个 prompt；模型是否照做仍取决于它，但每 N 分钟会被系统
  叫醒一次，不再依赖它「记得」。
- **边界**：单次超长工具调用进行中无法插入（下一个 step 边界才被接管）；子会话默认跳过。
- 端点：`POST /dsh-workflow/heartbeat { "intervalMinutes": 0|3|5|10|20 }`。

---

## 3. 安装

> **市场安装的前提**：该入口要求同时满足两个条件。（1）`dsh-workflow-map` 已发布到 npm（当前版本见 `package.json` 的 `version` 字段）；
> （2）`awesome-dsh-plugin` 的 PR 已合并，且市场索引（`dsh-plugin-catalog`，经 jsDelivr 分发）已刷新收录该条目。
> 满足后在 **DSH 市场**（Plugins → Discover）搜索 `workflow` 即可安装，无需命令行；
> 若尚未收录，使用下面的命令行方式（3.2）安装同一个包，两者效果一致。

### 3.1 通过 agent 安装

```
用 plugin_manager 安装 dsh-workflow-map，路径是 <插件绝对路径>
```

返回 `application: applied` 表示已生效；其余取值均不代表生效。

### 3.2 命令行安装

```bash
cd "$HOME/.dsh/profiles/desktop"
pnpm add dsh-workflow-map
```

```powershell
# 一条命令装到 desktop profile（DSH 自带 CLI 会把余下参数转给该 profile 的 pnpm；未加进 PATH 时用全路径）
dsh plugin --profile desktop add dsh-workflow-map
```

随后把 `"dsh-workflow-map"` 追加到该目录 `package.json` 的 `dsh.profile.bundles` 数组末尾。

### 3.3 本地源码安装

```bash
cd "$HOME/.dsh/profiles/desktop"
pnpm add "dsh-workflow-map@link:/path/to/dsh-workflow-map"
```

`link:` 建立符号链接，源码改动即时反映到磁盘。

### 3.4 安装校验

```bash
# 1) 包已落盘
ls "$HOME/.dsh/profiles/desktop/node_modules/dsh-workflow-map"

# 2) 宿主视图端点可用（期望 HTTP 200 与 JSON body）
curl -i "http://127.0.0.1:<GUI端口>/dsh-workflow/state?sessionId=<会话ID>"

# 3) 界面：侧边栏图标可点、主内容区出现面板、会话标签栏出现同名页签
```

---

## 4. 生效机制

插件由两个半身组成，加载时机不同：

| 半身 | 包含 | 生效条件 | 原因 |
|---|---|---|---|
| 浏览器半 | `client.js`（由 `src/client/*.js` 构建） | **刷新页面（F5）** | 前端代码按请求加载 |
| 宿主半 | `lib/index.js`、`src/fold.mjs`、`src/route.js` | **重启 DSH 进程** | ESM 模块缓存，进程内不可替换 |

首次安装后需重启一次；此后仅调整界面无需重启。

**从 `0.3.x` 升级到 `1.0.0`**：检查点版本 `STATE_VERSION` 由 5 升到 6（新增步的事件区间字段），
旧检查点无法回溯计算节点归属，按既有契约丢弃并从会话日志重建。所以升级后**首次打开历史会话会重新
折叠一次**，期间地图可能短暂为空再出现；不需要任何手动操作，也不会丢失会话日志。详见
[CHANGELOG](CHANGELOG.md) 的 `[1.0.0]` 段。

---

## 5. 数据边界

### 5.1 读取范围

- **会话事件日志**：`todo/write`、`tool/call`、`tool/result`、`step/start|end`、`turn/start|end`、
  `stepProgress/report`、`user/message`、`assistant/message`、`approval/*`、`agent/inbox/*` 等。
  未列入的事件类型原样返回同一状态引用，不产生拷贝。
- **PAE 计划文件**：`<项目>/.pae/<会话ID>/orchestrator.json`。只读访问，以 `mtime:size` 为缓存键，
  仅在文件变化时重新解析；解析结果深冻结。文件缺失、写入中或字段异常时返回 `null` 并降级到
  仅用待办表，不抛出异常。

**节点归属与 `view.unassigned`**。每个事件按它所在的 seq 落到覆盖该 seq 的步（`windowStart` / `windowEnd`，多步覆盖时取最晚开始者）；PAE 计划的 `anchorSeqs` 存在时以锚点区间为准。不覆盖任何步的事件不回退到「当前运行步」或「最后一步」，而是计入 `view.unassigned.nodes`（首个落不下来事件的 seq 记在 `sinceSeq`）。该计数与 `counts.nodes`（已归属节点数）分开发布，两者不得相加当作会话总量之外的其他含义：只有相加才是该会话记录的全部活动。

### 5.2 不读取的内容

- **文件正文**。`content`、`old_str`、`new_str` 等字段不进入状态；
  写入体量不影响面板状态大小。
- **网络**。插件不发起任何外部请求；全部数据来自本地进程与本地文件。

### 5.3 截断与上限

| 项 | 上限 | 超出行为 |
|---|---|---|
| 参数 / 结果文本 | 各 200 字 | 界面标注「宿主上限 200 字」 |
| 单步节点数 | 300 | 保留首尾、中间丢弃，计入 `truncated.stepNodes` |
| 全会话节点数 | 1200 | 从节点最多的步开始淘汰，单步不会被清空 |
| 注入历史 | 40 条 | 保留最新 |
| 审批记录 | 40 条 | 保留最新 |
| 标题 | 120 字 | 截断并加省略号 |

淘汰策略刻意不从「最老」开始：最老的节点通常属于已完成的步，按时间淘汰会清空历史分步。

---

## 6. 交互

| 操作 | 结果 |
|---|---|
| 点单元 | 右页展示该步记录（报告、产物、统计） |
| 点圆形接口 | 右页展示该类调用的清单 |
| 点调用行 | 就地展开参数全文、结果与错误 |
| `Esc` | 关闭右页，不关闭面板 |
| 齿轮 | 打开设置：配色、动效、详情深度、节点上限 |
| `↻` | 立即重新读取当前会话的视图；读取成功后按钮短暂显示「已刷新」 |
| 复制控件 | 复制路径 / 命令 / 快照，1.5 秒后回执并复原 |

视图由轮询获得：页面可见时每 0.8 秒一次，隐藏时每 3 秒一次，条件请求（`If-None-Match`），
未变化时宿主返回 `304` 且无响应体。`↻` 只是触发同一请求的一个周期，用于自动轮询受阻时手动取一次，
不改变轮询节奏，也不构成第二条数据通道。

设置项：

| 项 | 取值 | 作用 |
|---|---|---|
| 配色 `palette` | `rainbow` / `brand` / `soft` | 切换强调色与渐变 |
| 动效 `motion` | `full` / `always` / `static` | `full` 随会话活动启停；`always` 空闲也播放；`static` 全部关闭 |
| 详情深度 `detail` | `summary` / `title` | `title` 隐藏进度条第二行 |
| 节点上限 `nodeLimit` | 30 / 60 / 120 / 0 | `0` 表示不限制 |

偏好写入单条 `localStorage` 记录；记录损坏或版本过旧时逐字段退化为默认值，不阻断渲染。

---

## 7. 导出

齿轮内提供四种导出：复制 / 下载 × Markdown / JSON。导出内容为当前视图快照，
含分步、状态、百分比来源、节点清单与报告产物路径，不含文件正文。

---

## 8. 兼容性与约束

- **DeepSeek Harness**：`engines.dsh` 声明的区间 `>=0.2.1-rc.1 <0.3.0-0 || >=0.2.2-rc.1 <0.3.0-0`（依赖会话投影与 `webServer` 路由注册）；`0.3.0` 及以后不支持。`0.2.2-rc.1` 已在实机核验，见 [`docs/host-compatibility.md`](docs/host-compatibility.md)。
- **Node.js** ≥ 20。
- 三个端点挂载在宿主既有端口上，**不新开监听**。
- 输入框（composer）由宿主渲染，不属于本插件。插件不替代、不覆盖该组件；仅在会话标签栏入口
  所在页通过样式规则使其让位。
- 折叠路径不读时钟：视图中所有时间量均来自事件时间戳，同一事件序列必得同一视图（可重放）。

---

## 9. 开发

```bash
# 修改 src/client/*.js 后必须重新生成浏览器半
node tools/build-client.mjs

# 离线自测（10 套，逐套输出通过数/总数与退出码）
node tools/selftest-fold.mjs          # 折叠语义
node tools/selftest-host.mjs          # 注册、schema、投影接线
node tools/selftest-orchestrator.mjs  # 计划文件读取与合并
node tools/selftest-shape.mjs         # 包骨架、配置、files 白名单
node tools/selftest-panel.mjs         # 渲染树、样式、交互
node tools/selftest-detail.mjs        # 节点与分步详情
node tools/selftest-effects.mjs       # 动画与动效降级
node tools/selftest-settings.mjs      # 设置与导出
node tools/probe-route.mjs            # HTTP 路由（真实 loopback）
node tools/probe-steer.mjs            # 注入 / 撤回通道

# 真实日志只读回归
node tools/check-real-injects.mjs     # 批量折叠历史日志，逐会话报告结果
node tools/audit-real.mjs             # 四项约束审计
```

浏览器量测（需一份 Chromium，脚本自动探测 Chrome / Edge；含浅色/深色主题对比检查）：

```bash
pwsh -File tools/measure-panel.ps1
pwsh -File tools/measure-timing.ps1
pwsh -File tools/measure-inject.ps1
pwsh -File tools/measure-dock.ps1
pwsh -File tools/measure-flow.ps1
pwsh -File tools/measure-effects.ps1
pwsh -File tools/measure-branches.ps1
pwsh -File tools/measure-detail.ps1
pwsh -File tools/measure-settings.ps1
pwsh -File tools/measure-main.ps1
```
浏览器对等检测（Edge 与 Chrome 各跑一次）：`node tools/check-browser.mjs`，退出码 0 仅当两个引擎的断言集合与逐项结论相同。
`client.js` 是构建产物（首行含 GENERATED 标记），不应手工修改。

---

## 10. 关键常量

所有阈值集中定义，并由自测直接引用，因此本表取值与实现取值同源：

| 常量 | 值 | 位置 | 含义 |
|---|---|---|---|
| `NODES_PER_STEP` | 300 | `src/fold.mjs` | 单步节点上限 |
| `NODES_TOTAL` | 1200 | `src/fold.mjs` | 全会话节点上限 |
| `TEXT_LIMIT` | 200 | `src/fold.mjs` | 参数与结果文本上限 |
| `TITLE_LIMIT` | 120 | `src/fold.mjs` | 标题上限 |
| `INJECT_LIMIT` | 40 | `src/fold.mjs` | 注入历史保留条数 |
| `APPROVAL_LIMIT` | 40 | `src/fold.mjs` | 待确认记录保留条数 |
| `WF_SIDE_SLOTS` | 2 | `src/client/theme.js` | 每侧接口容量 |
| `WF_STEP_RAIL` | 6 | `src/client/theme.js` | 进度轨高度（px） |
| `WF_FLOW_CAP` | 60 | `src/client/theme.js` | 调用清单默认窗口 |
| 请求体上限 | 2000 字 / 64 KiB | `src/route.js` | 注入请求限制 |

---

## 11. 计划文件与待办表的优先级

地图的分步有两个来源，优先级固定：

| 优先级 | 来源 | 作用 |
|---|---|---|
| 1 | 待办表 `todo/write` | 本轮分步的标题与状态，是当前会话的最新陈述 |
| 2 | 计划文件 `.pae/<sessionId>/orchestrator.json` | `phase` 为 `planning` / `scheduled` / `executing` / `paused` 时，其步骤标题、`statuses`、`anchorSeqs` 生效 |
| — | 同一文件的 `completed` / `aborted` | 计划已结束：步骤与报告仍发布给详情页，但不再修改任何行的标题与状态 |

计划文件写入后长期保留，不会被删除。若不加区分地读取，上一轮计划的标题与状态会覆盖本轮待办表刚建出的行，
面板与对话因此不一致。视图的计划段为此携带布尔 `terminal`，两侧（宿主与浏览器半）都以它为准。

---

## 12. 已知问题

0.3.0 记录过的两个缺陷均已关闭：

| 原编号 | 现象 | 状态 |
|---|---|---|
| 1 | 品牌配色下运行中单元的外框仍用默认渐变 | 已修（`8bf6f2c`）；`soft` 配色的同类残留同时修于 0.3.1 |
| 2 | 类型页副标题显示未替换的 `{count}` 占位符 | 已修（`8bf6f2c`） |

当前没有已知的功能性缺陷。宿主半的改动需要重启 DSH 进程，这属于生效机制，不算缺陷。

### 已知取舍

- **宿主晚注册 `tools` 时，进度工具不会补注册。** `apply` 只尝试注册一次；若宿主在 `apply`
  之后才提供 `tools` 服务，自报工具不会出现，`capabilities` 保持 `unavailable`。11 套自测
  全绿**不能**覆盖这一点——删掉注册那一行，测试仍然全绿。
- **节点上限只报页级总数。** 整页跨步累计被上限砍掉的节点数只出现在页头一条提示里；单位
  卡片不单独报"本步因上限少画几个"，以免同一单位出现两条计数。

### 未做（及原因）

- **侧边栏 `aria-label` 仍是硬编码中文**（`读取与查询` / `写入与工具`）。要新增两个词典键并
  同步 zh/en，属词典改动，本轮未做；英文界面下读屏器会读中文。
- **服务端错误文本仍是硬编码中文**（`会话未在运行，热注入不可用`、`该注入已被会话接下或不存在`）。
  正确做法是服务端返回错误码、由客户端 `say()` 渲染，属行为改动；且客户端是否直接显示
  `error` 文本尚未核实。

---

## 13. 目录

```
dsh-workflow-map/
├─ index.js                  包入口（再导出 lib/index.js）
├─ lib/index.js              宿主半：会话投影 + 三个 HTTP 端点
├─ src/
│  ├─ fold.mjs               事件 → 状态 → 视图（纯函数，无时钟、无 IO）
│  ├─ orchestrator.mjs       只读 PAE 计划文件
│  ├─ route.js               /state · /steer · /unsteer
│  └─ client/                浏览器半源码（构建时内联为单文件）
├─ client.js                 构建产物
├─ cordis.patch.yml          挂载声明
├─ locale/{zh,en}.json       词典
├─ docs/                     发布指南
└─ tools/                    自测 · 探针 · 浏览器量测
```

---

## 14. 常见问题

**能同时看多个会话吗？**
面板只展示当前会话。切换会话即切换内容；不合并、不并排。

**会不会拖慢 DSH？**
折叠是纯函数，无 IO；视图从状态派生，状态有硬上限（单步 300 节点、全会话 1200）。
轮询先比对 `rev`，未变化时直接返回 304，不重建视图。文件正文不进状态。

**为什么百分比有时长时间不动？**
自报只在模型重新上报该步时变化；时间基线随经过时间推高，封顶 90%，到顶后不再变化。
若这一步正等待下一回合（回合已结束、待办表仍标 `in_progress`），面板不出数字，只显示「等待下一回合」。
第二行的「N 分钟前估计」提示显示值有多旧。

**为什么未结束的步不会到 100%？**
运行中的步，自报封顶 99、时间基线封顶 90；完成步固定 100%；失败步保留最后一次自报或估算值。
这是为了避免「看起来快好了」与「已经好了」混淆。会话结束后仍在等待下一回合的步不显示数字，而不是填 100%。

**会把用户代码上传吗？**
不会。插件不发起任何网络请求；只读本地会话日志与 `.pae` 计划文件。

**可以只换界面、不装宿主半吗？**
不可以。两个半身属于同一个包，`dsh.profile.bundles` 注册的是宿主行，浏览器半由该行带起。

**能关掉动画吗？**
设置里动效选 `static`，或系统开启「减少动效」，会把面板内全部动画置为 `none`。

---

## 15. 许可

MIT。允许商用、修改与再分发，需保留版权声明。

---

## 16. 问题反馈

以下信息有助于定位问题：

1. DSH 版本与插件版本（`package.json` 的 `version`）；
2. `GET /dsh-workflow/state?sessionId=<id>` 的响应体（**其中包含任务标题与文件路径，
   提交前请自行删减**）；
3. 出现问题的面板截图；
4. 若与折叠有关，附上该会话日志中相关事件序列的片段。
