# SpillCue

*Reversible previews for Bash logs and web pages in DeepSeek Harness. Keep the evidence and retrieve omitted lines on demand.*

**让 DSH 记住测试为什么失败，需要细节时再取回原文。**

SpillCue 是 DeepSeek Harness 的本地插件。它把新产生的 Bash 长日志和网页正文整理成带行号的摘录。DSH 保存原文，模型可以按行回查。同一会话重启后，仍能找到当时的输出。

例如，一次测试跑出了 500 行日志。模型先看到这几行，引用已缩写。

```text
[extract 501 lines | recall <ref>]
[omit 1-249]
FAILED tests/cart.py::test_total
 Expected: 120 CNY
 Received: 100 CNY
 Condition: coupon applied
[omit 254-500]
[exit code: 1]
```

需要第 156 行时，模型可以调用 `evidence_recall`，传入引用和行号。即使日志文件后来被覆盖，读到的仍是这次运行留下的记录。

## 快速试用

需要本机已有可用的 `dsh`。已验证 Linux / WSL、Node 24.23.0、DSH 0.3.0-rc.2 headless。下载发布包后，在存放文件的目录安装。

```bash
npm install --global ./spillcue-0.5.0.tgz
spillcue status
```

也可以在源码目录试用。以下函数只在当前 Bash 终端生效。

```bash
npm ci
npm run build
SPILLCUE_DIR="$PWD"
spillcue() { node "$SPILLCUE_DIR/dsh/cli.mjs" "$@"; }
spillcue status
```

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

## 选择策略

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

## 支持的证据和回查

- **Bash** 支持纯文本测试断言、Python 异常堆栈、带单位或条件的 VALUE、LIMIT、NOTE 记录。用 `[focus tests/cart.py::test_total]` 开头可指定用例。
- **WebFetch** 支持 DSH 返回的完整文本网页，正文至少含两个 Markdown 二级标题。保留网址、HTTP 状态、外部内容信任提示、导言和完整章节。用 `[focus Limits]` 开头可指定唯一标题。焦点使用单个无空格标识。
- **原文保护** 工具错误、图文、已标记截断的结果和存储校验失败的内容沿用原文。需要逐项核对复杂条件时可选择 observe。
- **续接** 原文先写入 DSH spill，校验后才替换。使用相同工作目录、顶层会话、权限和沙箱范围。每次取回 1–80 行，最多 6,000 字节。关闭剪枝后可以单独回查。

```bash
spillcue recover --session-id "$SESSION_ID" "核对上一条日志省略的第 156 行"
```

引用默认有效 24 小时。原文也保存在 DSH 会话中，清理跟随宿主策略。私有目录为 `$DSH_HOME/spillcue`，未设置时用 `~/.dsh/spillcue`。预设、累计计数和 SQLite 索引均保存在本地。请保护会话和 spill 文件，它们可能包含敏感内容。

## 自己测一次

先检查答案，再看费用。用[五项问答自测](docs/self-test.md)对比同一任务的关键事实、遗漏行、回查次数和步骤费用。也可用自己的两份独立会话估算费用差额。

```bash
spillcue cost deepseek-flash:peak session:BEFORE_ID session:AFTER_ID
```

短任务多一次回查，可能比保留全文更贵。固定脚本中短任务的请求体增加了 23.8%，继续跑四步的任务减少了 14.2%。这是本机替身收到的字节量。自己的模型是否受益，请用自己的任务判断。

**维护方式**　这是一个按现状提供的实验工具。请固定已验证版本，自行评测和维护派生版本。项目没有持续适配计划，也不承诺答疑、修复时限或合并请求。测试数据可在本机保留，无需提交原始对话或日志。

[计费说明](docs/cost.md) · [验证记录](docs/integration.md) · [存储对照](docs/results.md) · [核心接口](docs/core.md)

## License

[MIT](LICENSE) © 2026 SpillCue contributors.
