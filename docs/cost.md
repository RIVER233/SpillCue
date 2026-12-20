# 使用量与费用

[返回 README](../README.md)

把同一任务从第一条请求到最后一条响应算完。比较时保持模型、任务结果、价格档和工具权限一致。总输入包括缓存命中和写入。普通输入等于总输入减命中、5 分钟写入和 1 小时写入。每项乘对应的百万 token 单价，再加输出费。推理 token 已包含在输出时不再加一次。

## 命令行查询

可通过 `spillcue cost` 或源码中的 `node dsh/cli.mjs cost` 查看，支持在当前 DSH_HOME 下按 session:ID 查找已持久化的会话，也可传文件路径。两份输入时返回原始任务、剪枝后任务、节省金额和百分比。负数表示多花，基线为零时百分比为 null。只给一份输入则输出明细。

```bash
spillcue cost --list
spillcue cost deepseek-flash:peak session:BEFORE_ID session:AFTER_ID
spillcue cost deepseek-flash:peak '{"input":100000,"read":90000,"output":1000}' '{"input":70000,"read":40000,"output":1000}'
spillcue cost gpt-5.4-mini before.jsonl after.jsonl
spillcue cost claude-sonnet-4-6 path/to/session.v4.jsonl.zstd --ttl=5m
spillcue cost @my-rate.json before.jsonl after.jsonl
```

- 代码可从 `spillcue/pricing` 导入 `rates, normalize, estimate, compare`。命令行接受单行内联 JSON 对象、逐行对象文件、JSON 数组文件或 DSH 本地会话文件。每条用量只记一次，勿混入流式累计片段。示例自定义单价文件如下，币种支持 USD 和 CNY，每百万 token 的价格最多三位小数。

```json
{"currency":"USD","input":3,"read":0.3,"output":15,"write5m":3.75,"write1h":6}
```

**示例验算**　在 Flash 人民币高峰档，输入从 10 万降至 7 万，命中从 9 万降至 4 万，两边都输出 1,000。普通输入从 1 万增至 3 万，费用由 0.0316 元变成 0.0696 元。该例是假设数据。旧观察只记录了正文减少 4,956,473 字节，缺少请求级用量与命中，无法推算节省金额。

## 输入约定

| 来源 | 如何解释 |
|---|---|
| 手动 | `input` 是总输入，`output` 为总输出。可选 `read`、`write5m`、`write1h` 是输入的互斥子集 |
| DeepSeek Chat / OpenAI Chat 与 Responses | 可传原始 usage 对象或含 usage 的对象。命中取 prompt_cache_hit_tokens 或 token details 的 cached_tokens，只从总输入扣除一次 |
| Anthropic Messages | input_tokens 为普通输入，另加 cache_read_input_tokens 和 cache_creation_input_tokens。优先读取 cache_creation 中的 ephemeral_5m_input_tokens、ephemeral_1h_input_tokens |
| DSH 0.3.0-rc.2 的 pi-ai | inputTokens 为普通输入。另加 cacheReadTokens、cacheWriteTokens。无写入期限拆分且有写入时必须指定 --ttl，混合期限应从原始提供方分项导入 |

DSH 文件只读解压，最大解压量 256 MiB，提取 assistant/message 和 compaction/summary 的 data.usage。文件包含敏感原文，请勿公开。选择的费率统一应用于全部记录，跨时段或混合模型应先按实际费率分组。成功记录缺用量或合计不一致会报错，未记录的请求、失败重试和外部服务费可能遗漏。无命中字段时按零命中算，若供应商没有上报，请把结果当作假设。工具费、订阅、阶梯长上下文、批量、地区附加费与折扣均不在范围内。

## 费率来源

2026-12-21 北京时间核对，离线快照不自动变价。更新费率可用自定义文件覆盖。

- DeepSeek [人民币](https://api-docs.deepseek.com/zh-cn/quick_start/pricing) 与 [美元](https://api-docs.deepseek.com/quick_start/pricing) 分列。北京时间周一至周五 09–12 时、14–18 时为高峰，中国法定节假日和周末全天空闲。手动选档。[缓存字段](https://api-docs.deepseek.com/guides/kv_cache)
- OpenAI 标准文本价见 [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini)、[GPT-5 mini](https://developers.openai.com/api/docs/models/gpt-5-mini)、[GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini) 和 [缓存说明](https://developers.openai.com/api/docs/guides/prompt-caching)。
- Anthropic [文本、缓存读写价格](https://platform.claude.com/docs/en/about-claude/pricing) 覆盖 Opus 4.6、Sonnet 4.6、Haiku 4.5。
