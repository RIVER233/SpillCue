# SpillCue

[English](README.md) · [版本下载](https://github.com/RIVER233/SpillCue/releases) · [npm](https://www.npmjs.com/package/spillcue) · [MIT](LICENSE)

**261 行测试日志里，购物车用例为什么失败？** SpillCue 保留用例、预期值、实测值和触发条件。需要第 156 行时，可以从这次运行的存档中取回，即使原日志已被覆盖。

```text
[extract 261 lines | recall <ref>]
[omit 1-249]
FAILED tests/cart.py::test_total
 Expected: 120 CNY
 Received: 100 CNY
 Condition: coupon applied
[omit 254-261]
```

[试跑这个例子](#先试试本地命令) · [Pi 扩展](#pi-编程助手) · [DeepSeek Harness 插件](#deepseek-harness) · [反馈问题](https://github.com/RIVER233/SpillCue/issues)

另一组 [Pi 合成测试](docs/portable.md)中，6,670 字节的输出生成了 211 字节摘录。重启后，同一会话仍能取回第 301 行。实际费用还取决于回查次数、模型和缓存。

| 使用方式 | 输入 | 回查 |
|---|---|---|
| 独立 CLI | 通过标准输入读取 UTF-8 或带 BOM 的 UTF-16 日志和 Markdown | 在同一目录用相同会话标识调用 `spillcue recall` |
| Node.js | 应用传入的工具结果 | SQLite 或宿主提供的存储，应用负责权限检查 |
| Pi | 成功返回的完整 Bash 文本 | 当前会话分支的 `spillcue_recall` |
| DSH | Bash 和 `web_fetch` | 通过 `evidence_recall` 读取 DSH spill |
| [Claude Code / OpenCode](https://github.com/RIVER233/SpillCue/tree/v0.6.4/plugins/spillcue-preview) | Bash 摘录适配器，试用版默认关闭 | 仅在可信的本地单用户环境使用 CLI 回查 |

先用合成日志离线试跑，无需模型或密钥。接入 Pi 或 DSH 时先用 `observe` 检查本机统计，保留完整的模型输入。

## 安装

使用 Node.js 24.9+。从 [npm](https://www.npmjs.com/package/spillcue) 安装后，用内置日志试跑。

```bash
npm install --global spillcue@0.6.4
spillcue qa fixture | spillcue preview --session demo
```

也可下载 [GitHub 发行包](https://github.com/RIVER233/SpillCue/releases/download/v0.6.4/spillcue-0.6.4.tgz)，用 `npm install --global ./spillcue-0.6.4.tgz` 从本机安装。

也可以在源码目录试用。以下函数只在当前 Bash 终端生效。

```bash
npm ci
npm run build
SPILLCUE_DIR="$PWD"
spillcue() { node "$SPILLCUE_DIR/cli.mjs" "$@"; }
```

## 先试试本地命令

以下示例离线生成一份合成日志。先查看预览，再用另一个进程取回第 156 行。无需任何模型、密钥或 Agent。

```bash
excerpt=$(spillcue qa fixture | spillcue preview --session demo)
printf '%s\n' "$excerpt"
ref=$(printf '%s\n' "$excerpt" | sed -n '1s/.*recall \([0-9a-f-]*\)\].*/\1/p')
spillcue recall --session demo "$ref" 156 156
```

回查应输出 `OMITTED_EVIDENCE_7294`。也可以直接复制摘录首行的完整引用。行号从 1 起算，包含首尾两行。

```bash
spillcue preview --session build --focus tests/cart.py::test_total --budget 1200 < test.log
spillcue preview --session docs --kind markdown --focus "Rate limits" < guide.md
```

- 加 `--json` 后，成功生成预览的结果为 ready，包含 reference、ranges 和 text。保留全文的结果为 keep，附带判断原因。
- shell 模式支持测试断言（包括 Pester 结果）、Python 异常堆栈和 VALUE、LIMIT、NOTE 记录。匹配时忽略 ANSI CSI/OSC 控制序列（7 位 ESC 或 8 位 C1）、CRLF 和行首 BOM。请传入完整输出，过滤器只读取文本。
- markdown 模式保留导言和完整二级章节，需要至少两个 `##` 标题。焦点可以包含空格，须唯一匹配。围栏代码、结构不明或存储校验失败时保留全文。
- 每次输入最多 4 MiB，须为有效 UTF-8；带 BOM 的 UTF-16 LE/BE（例如 Windows PowerShell 重定向）会先解码。超限或编码无效时以非零状态退出。预览预算默认 4,000 字节，可设为 512–8,000。每次可回查 1–80 行。

## Windows

支持 Pester 3–6 的结果行，包括开始标记、颜色码和收集到的 `[0]` 失败详情。匹配时忽略 CRLF 与行首 BOM。Windows 路径焦点可以使用正斜杠或反斜杠，且不区分大小写。带 UTF-16 LE/BE BOM 的输入（例如 Windows PowerShell 重定向）会先解码。

PowerShell 不支持 `<` 重定向；这种写法请在 `cmd.exe` 中运行，或在 PowerShell 7 中用 `Get-Content -Raw` 管道输入 UTF-8 文件。`spillcue pi` 和 `spillcue run` 会通过 `cmd.exe` 启动 npm 的 `.cmd` 包装脚本，参数中的空格、引号和百分号会原样保留。NUL、换行和其他控制字符（制表符除外）会被拒绝，因为 `cmd.exe` 会把其中一些当作语法；超长命令行也会在交给 `cmd.exe` 前被拒绝，避免截断改变参数。

Windows 推荐范围：原生 Windows 用于核心库和独立 CLI；Pi 与 DSH 宿主集成及评测脚本建议在 Linux/WSL2 中运行。Windows 上不会检查 POSIX 目录权限位；可用 NTFS 权限将存档目录收紧到当前用户：

```powershell
$dir = if ($env:SPILLCUE_HOME) { $env:SPILLCUE_HOME } else { Join-Path $HOME '.spillcue' }
New-Item -ItemType Directory -Force -Path $dir | Out-Null
icacls $dir /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F"
```

## 接入其他 Agent

将同一安装包安装到自己的 Node.js 项目时，省略 `--global`。示例使用进程内的临时数据库。

```js
import { Archive, preview } from 'spillcue/archive'

const db = new Archive(':memory:')
const scope = { workspace: 'project', session: 'run-1', branch: 'main', grant: 'local' }
try {
  const result = await preview(db, scope, {
    id: 'call-1', kind: 'shell', status: 'ok', complete: true, budget: 800,
    text: 'progress\n'.repeat(500) + 'FAILED cart\n Expected: 2\n Received: 1',
    focus: { intent: 'preview', epoch: '1', revision: '1' }
  }, { live: true, canRecall: () => true })
  if (result.action === 'ready') {
    console.log(result.text)
    console.log(await db.read(scope, result.reference, { first: 501, last: 503 }))
  }
} finally {
  db.close()
}
```

实际应用应从可信宿主获取会话、工作区、分支和权限。把示例中的固定回调替换为真实的回查可用性检查，每次读取重新授权。取回的文本仍应视为不可信数据。详见[核心和存储接口](docs/core.md)。

## Pi 编程助手

安装后默认观察。进入 Pi 后用 `/spillcue` 查看会话统计。

```bash
pi install npm:spillcue@0.6.4
```

要改用下方按次启动方式，先执行 `pi remove npm:spillcue@0.6.4`，避免重复加载。

系统能直接运行 `pi` 时，任选一条命令启动。Pi 和 DSH 的命令会使用现有的模型配置和工具权限，可能产生费用。

```bash
spillcue pi --observe
spillcue pi --on
spillcue pi --recover --session SESSION_ID
```

仅本次运行加载 Pi 扩展。默认观察，交互中运行 `/spillcue` 查看本次会话计数。观察模式在打印任务结束时把摘要写入标准错误。用 `[focus tests/cart.py::test_total]` 开头可以指定用例。

`--on` 筛选超过 4,000 字节的完整 Bash 文本。工具报错、截断、嵌套调用和混合内容保留原输出。显式指定 `--tools` 时需要包含 `bash` 和 `spillcue_recall`。回查检查工作目录、会话身份、启用的工具名称和当前分支上是否有对应摘录。`--recover` 只查已有引用。

## DeepSeek Harness

**安装到 headless 配置**。需要本机已有 DSH 和 pnpm。

```bash
dsh plugin --profile headless add spillcue@0.6.4
dsh --profile headless --dump-config | grep spillcue
```

这个插件默认只观察 Bash，保留全部输出，数字统计保存在 DSH 主目录的 `spillcue/counts.jsonl`。要试用下方按次启动的摘录和回查，请先执行 `dsh plugin --profile headless remove spillcue`，避免同一配置重复加载。

需要本机能直接运行 `dsh`。以下工具预设和自动策略专用于 DSH。

在可信项目中先观察一次。以下 `run` 会使用本机 DSH 的工具权限和模型配置，可能产生 API 费用。

```bash
spillcue use observe
spillcue run --json "运行测试并分析失败原因"
spillcue status
```

`status` 分别显示 Bash 和 WebFetch 可缩减的正文大小与已经减少的字节数。观察时保留全部结果，统计仅记录数字。根据自己的任务选择开关。

```bash
spillcue set bash on
spillcue set webfetch observe
spillcue run --session-id "$SESSION_ID" "再跑一次测试，核对优惠券生效条件"
```

SESSION_ID 使用首次 `--json` 输出的 sessionId。开关按 DSH_HOME 共享，在下次 `spillcue run` 生效。直接运行 `dsh` 沿用宿主设置。每个工具只启用一个改写插件。

### 选择策略

| 模式 | 适用场景 |
|---|---|
| `observe` | 首次试用。保留原文并统计候选量 |
| `on` | 连续调试或反复读文档。符合条件时生成预览 |
| `auto` | 长会话。首次成功自动摘要后处理后续新结果 |
| `adaptive` | 可选实验。用缓存命中情况和指定单价判断是否值得剪 |
| `off` | 需要逐字核对。跳过该工具的统计和剪枝 |

日常建议从 observe 开始，常用工具直接开 on。auto 等待的是 DSH 成功写入并应用的自动摘要，手动压缩和单独的原生剪枝会保持等待状态。

```bash
spillcue preset
spillcue use debug
spillcue set bash auto 2400
spillcue set webfetch on 6000
spillcue save my-work
spillcue use my-work
```

内置 observe、debug、research、auto 和 off。debug 开 Bash，research 开 WebFetch，另一项保持观察。每个工具可设 512–8,000 字节，含提示。Bash 默认 4,000，WebFetch 默认 6,000。自定义名称以小写字母开头，支持数字、下划线和短横线，最长 32 字符。

### 可选实验 · 缓存感知

```bash
spillcue cost --list
spillcue set bash adaptive deepseek-flash:peak
spillcue set webfetch adaptive deepseek-flash:peak 6000
spillcue status
```

请选本次任务的真实费率。所有内置预设默认关闭这项实验。它只做一次比较，**本次少发送的新输入预估费用，能否覆盖一次与刚才同价的额外模型调用？** 通过才剪枝。缓存读得越便宜，假设的额外调用成本通常越低。没有可靠的同一步缓存用量时保留原文。状态里可以查看通过、收益不足和用量不足的次数。

这个规则适合想试验回查成本的用户。它使用 DSH 的 token 估算和调用记录，不预测模型会不会回查，也不保证实际省钱。用 `spillcue set bash on` 即可切回固定策略。[查看判断方式和局限](docs/integration.md)

### 支持的证据和回查

- **Bash** 支持纯文本测试断言、Python 异常堆栈、带单位或条件的 VALUE、LIMIT、NOTE 记录。用 `[focus tests/cart.py::test_total]` 开头可指定用例。
- **WebFetch** 支持 DSH 返回的完整文本网页，正文至少含两个 Markdown 二级标题。保留网址、HTTP 状态、外部内容信任提示、导言和完整章节。用 `[focus Limits]` 开头可指定唯一标题。焦点使用单个无空格标识。
- **原文保护** 工具错误、图文、已标记截断的结果和存储校验失败的内容沿用原文。需要逐项核对复杂条件时可选择 observe。
- **续接** 原文先写入 DSH spill，校验后才替换。使用相同工作目录、顶层会话、权限和沙箱范围。每次取回 1–80 行，最多 6,000 字节。关闭剪枝后可以单独回查。

```bash
spillcue recover --session-id "$SESSION_ID" "核对上一条日志省略的第 156 行"
```

引用默认有效 24 小时。原文也保存在 DSH 会话中，清理跟随宿主策略。私有目录为 `$DSH_HOME/spillcue`，未设置时用 `~/.dsh/spillcue`。预设、累计计数和 SQLite 索引均保存在本地。请保护会话和 spill 文件，它们可能包含敏感内容。

## 本地存储与验证

独立 CLI 和 Pi 默认分别使用 `~/.spillcue/cli.sqlite` 与 `~/.spillcue/pi.sqlite`。可通过 `SPILLCUE_HOME` 指向当前用户的私有绝对路径。引用有效期 24 小时。CLI 的会话名用于区分同一用户的任务，不能用作多用户身份认证。请保护含有原始正文的数据库文件。

在 Linux / WSL、Node 24.23.0 下，使用 Pi 1.10.0 和 DSH 0.3.0-rc.2 真实进程配合本机模型替身验证了剪枝与回查。核心与独立 CLI 测试也在原生 Windows、Node 24.22.3 下通过。详见[跨宿主验证说明](docs/portable.md)。

安全性按本地单用户边界评估，不把 SpillCue 当作 Pi 或 DSH 的沙箱。请阅读[安全模型与独立审查指南](docs/threat-model.md)，并按 [SECURITY.md](SECURITY.md) 私下报告疑似漏洞。公开 CI 在 Linux/WSL 和原生 Windows 运行开源测试，包括 Windows 批处理参数保真与注入边界、控制字符和命令行长度拒绝、ANSI/路径解析以及失败开放行为的回归检查。这些测试只针对特定性质提供证据，不保证不存在绕过。范围更广的无害对抗语料以及针对维护者私有安装宿主的检查在独立私有 CI 中运行，不隐藏任何公开产品行为。

## 自己测一次

先检查答案，再看费用。用[五项问答自测](docs/self-test.md)对比同一任务的关键事实、遗漏行、回查次数和步骤费用。也可用自己的两份独立会话估算费用差额。

```bash
spillcue cost deepseek-flash:peak session:BEFORE_ID session:AFTER_ID
```

短任务多一次回查，可能比保留全文更贵。固定脚本中短任务的请求体增加了 23.8%，继续跑四步的任务减少了 14.2%。这是本机替身收到的字节量。自己的模型是否受益，请用自己的任务判断。

**维护方式**　这是一个按现状提供的实验工具。请固定已验证版本，自行评测和维护派生版本。项目没有持续适配计划，也不承诺答疑、修复时限或合并请求。测试数据可在本机保留，无需提交原始对话或日志。

[计费说明](docs/cost.md) · [验证记录](docs/integration.md) · [存储对照](docs/results.md) · [核心接口](docs/core.md)

## 许可证

需要长期追踪文档版次和过期引文，可查看另一个开源项目 [WarpBeam](https://github.com/RIVER233/WarpBeam)。

[MIT](LICENSE) © 2026 SpillCue contributors.
