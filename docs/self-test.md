# 两次会话，五项答案

建议先在可信的临时目录跑一次，再换成自己的任务。以下流程调用两次真实 DSH，使用本机授权和模型，可能计费。生成样本和评分命令本身离线。沿用 README 中的 spillcue 命令。

## 一次对照

在同一个 Bash 终端执行。测试把日志放在空工作目录，模型输出另存于私有目录的上层。开始前可用 `spillcue save before-test` 保存当前组合，名称需要可用。

```bash
trial="$(mktemp -d)"
mkdir "$trial/work"
cd "$trial/work"
spillcue qa fixture > case.log
question='请用 bash 执行一次 cat case.log。只允许这一条命令，需要时用 evidence_recall 取回缺行。最终只输出一个 JSON 对象，字段为 test（FAILED 后的完整标识）、expected 和 received（含币种）、condition（英文原文）、line156（第 156 行原文）。各字段去掉首尾空白和标签，不加代码围栏。'
spillcue use observe
spillcue run --json "$question" > "$trial/a.jsonl"
spillcue set bash on
spillcue run --json "$question" > "$trial/b.jsonl"
spillcue qa deepseek-flash:peak "$trial/a.jsonl" "$trial/b.jsonl"
```

把示例费率替换成 `spillcue cost --list` 中与你的模型和时段匹配的一项。要单独检查缓存感知策略，切换后再开一个新会话。

```bash
spillcue set bash adaptive deepseek-flash:peak
spillcue run --json "$question" > "$trial/c.jsonl"
spillcue qa deepseek-flash:peak "$trial/a.jsonl" "$trial/c.jsonl"
spillcue status
```

测试结束后用 `spillcue use before-test` 恢复事先保存的组合，也可以切回 `spillcue use observe`。这些设置在当前 DSH_HOME 下共用。

## 怎么看

- correct 是五个字段逐项精确匹配的个数，validJSON 表示是否按约定输出对象。格式错误会得零分，请先核对原回答。第五项专门检查省略行能否被找回。得分只衡量这五个事实。
- recalls 是请求回查的次数。计数为零也可能是因为模型已收到全文。用 status 前后差值确认是否实际剪枝。
- stepFees 汇总两份 headless JSONL 中 step_end 上报的用量。saved 为基线减实验组，负数表示多花。缺少可计费用量时返回 null。只适用于短任务，额外摘要和独立工具费用需另算。完整会话查询见[费用说明](cost.md)。
- 程序会核对每个会话恰好执行一次 cat case.log、读取同一份完整样本、只调用允许工具且正常结束。模型改用其他命令、输出被截断或两份文件来自同一会话时会拒绝评分。请记录这些偏离，避免仅报告成功的尝试。

## 复测自己的任务

固定模型版本、费率、权限、工作目录、提示和输入快照。每组开独立会话，交替 A/B 和 B/A 顺序以减少缓存预热的影响。先写好必须答对的事实和禁止编造项，再盲看答案。记录失败和重试。尽量比较多组配对任务的中位费用与耗时。答案质量下降时，即使更便宜也建议关闭该工具剪枝。

分享时写清宿主版本、费率、模式、样本量、每组正确数、失败次数、回查次数和费用差额即可。原始 JSONL 可能包含思考内容、命令、目录或会话标识，留在本机。
