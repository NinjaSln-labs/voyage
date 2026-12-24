# 运维判读 SOP（2026-11-22 立项）

> 目的：把散在交接台账里的坑，收敛成**一页可执行口径**＋**固定入口脚本**，让同一类错误不再复发第二次。
> 判据来源：`impl/m5/src/model/model-api.js`（parseStructured／classifyProviderError）、`impl/m5/scripts/chat-response.js`（失败分桶）、生产 `sim.log`／`access.jsonl`／`provider-health.jsonl`。
> 相关：`impl/m5/DEPLOY-oracle-arm-1.md`（部署与供应商链实况）、`.handoff/`（坑 p0000xx 的原始取证）。

## 0. 工具入口（先用工具，别手搓）

| 场景 | 唯一入口 | 治哪条坑 |
|------|----------|----------|
| 判某模型/某供应商能不能用 | `impl/m5/scripts/probe-model.js`（三模式必测） | p000056 / p000062 / p000065 / p000067 / p000073 / p000075 |
| 跑三集门禁并取汇总 | `impl/m5/scripts/run-gate.sh` | p000049 / p000050 |
| 生产健康巡检 | `impl/m5/scripts/health-check.sh` | p000070 / p000071 |
| 轮换供应商 Key | `impl/m5/scripts/rotate-provider-key.sh` | p000060 / p000065 |
| 模型健康度（死模型） | `impl/m5/scripts/collect-metrics.js` 的 `modelHealth` | p000061 / p000056 |

探针用法（凭据必须经 jinteng 注入，脚本不打印明文）：

```bash
jinteng run -e VOYAGO_SENSENOVA=VOYAGO_SENSENOVA -- \
  node impl/m5/scripts/probe-model.js \
    --base https://token.sensenova.cn/v1 \
    --model sensenova-6.8-flash-lite \
    --key-env VOYAGO_SENSENOVA \
    --modes prompt_only,json_object,json_schema --n 6
```

## 1. 模型可用性判读（最常误判的一类）

**禁止的判据**（三条老坑都栽在这）：

- ❌「`/models` 目录里有这个 id」 ⇒ 不代表可调用（p000056 / p000073）。
- ❌「探针失败 2 次」 ⇒ 不代表模型死，可能只是撞上限流窗口（p000067）。
- ❌「探针只带提示词失败」 ⇒ 不代表模型不可用，可能只是该端点不支持 `json_object`（p000062）。

**正确判据（三条同时成立才算死）**：

1. **原样实调**：用生产同款适配器、**生产池子里的原样 ID 全串**（前缀写错会得到 400/404 而误判下架）、带入口系统提示词。
2. **三模式都测**：`prompt_only` / `json_object` / `json_schema` 分开记——某模式全 400 而另两模式通过 = 该模式不支持，**不是模型死**。
3. **看产出而非失败计数**：`sim.log` 里该模型的 `gen` 段**是否归零**。恒失败模型不进「N 轮 M 次成功」的分母，那种口径结构性看不见它（p000056 / p000061）。
4. **看尾部连续段，不只看整窗**（p000064）：整窗「零产出」对「窗口中途死掉但早前有产出」的模型不可见。判据＝**尾部连续**「该轮失败且零产出」的轮次数，**且尾部错误必须全是硬失败**（HTTP 4xx 且非 429；5xx/超时/内容层/空壳形态均排除——分别是可自愈、瞬时噪音、推理预算问题）。★「连败 N 轮」本身**不足以**判死：限流族尾部也能连败 5 轮（全 429）却仍偶有产出，按 p000067 不立案；真断供的尾部是同一种硬错误且从不产出。日聚合的 `modelHealth.tailStreak` 已自动化此判据（阈值 3 轮），`producedZero` 与 `tailStreak` 两清单并看。
5. **先分清「已摘除」与「正在死透」**（t000073）：上面两条判据都预设「该模型**仍被调用**」。模型一旦被主动摘除（`COARENA_ENABLED=false`、摘槽、换家），尾部计数会**冻结**，与「上游断供」在数据上完全同形——实测 GLM-5.2 于 12-16 摘除后 `tailStreak` 天天冻结在 12 报到 12-23 出窗为止；12-19 当天两清单里的**三个条目全是已摘除模型**（误报率 100%）。判据＝**该模型最后一次出现之后又过了 ≥3 轮** ⇒ 判「已摘除」，日聚合单列 `modelHealth.retired`（不静默丢弃，仍可查），**不进 `producedZero`/`tailStreak` 两清单**。依据：现网近 40 轮在册模型集合**逐轮完全稳定**（恒 11 个），唯一变动就是摘除那一刻 ⇒ 缺席即被摘除，不是抖动。★真死模型在**被摘除前**仍会照旧报出（实测 luna/gemini 12-01、ernie 12-07、GLM-5.2 12-15 均当日即报），退役判据不吞真信号。

**供应商错误的分诊顺序**：

| 现象 | 先查 | 再查 |
|------|------|------|
| 400 | 参数（推理档／max_tokens／json 模式） | 模型 id 是否写对全串 |
| 400 且原文含 region/country/geo | **账号地域封锁**（p000079）——换模型/参数/端点/mode 全绕不过，技术侧无从解决 | 账号注册地区或联系供应商；补位另换模型 |
| 400 且 `code=model_off`（原文 "…is turned off on the … API right now"） | **上游整批下线**（2026-12-24 CoArena 实例）——不是参数错、不是容量不足（那是 503） | 查 `GET /api/v1/usage` 的 `switches.models_off`（平台侧关停名单）＋ `GET /models` 目录（消失＝强信号）；**在链的槽要连着查**（p000090） |
| 401/403 | **账号与权益**（是否需登录/激活，p000055） | key 是否轮换过（走 jinteng 取，p000065） |
| 403 且 `code=tier_request_kind_not_entitled` | **先核对凭据**：服务端 env 是否当前 jinteng 值（轮换/改名会让旧 key 报 403/402，2026-12-04 OpenDesign 即此假象，p000083）；再查账号套餐/权益（目录缩水、402 余额不足） | 轮换/改名后三模式原样实调；确认账号侧才充值/换家 |
| 402 | 账号余额/权益门槛（不是代码缺陷） | 402 原文点名的免费档名单（可能已增删，须按原文重核） |
| 429 | 限流窗口（**不是模型慢**，p000067） | 配额策略 |
| 503 且 `code=maintenance_mode`（或响应头 `x-coarena-maintenance: active`） | **供应商全局维护**（p000084）——摘除活动调用点、保留真源与凭据；failover 链照常 | 官方状态页/公告（无则按日志边界判；`retry-after` 是重试提示、不是 ETA） |
| 200 但内容坏 | 内容层解析（`parseStructured` fail-closed 走审核） | 是否该换家（failover 已按内容换家，p000063） |
| 200 但 `choices` 为空 | 一次性则**不判死**（p000077） | 连续多轮零产出再按 p000056 复核 |

> **「像 400 参数错」不等于参数错**：地域封锁（p000079）与参数错共享 400 状态码，但换任何参数/端点/模式都绕不过——此时继续按参数口径排查是纯浪费。识别信号：错误原文含 `region`/`country`/`geo`/`not available to accounts created in`，或响应带 `code=model_region_restricted`。

★**先看账号自述端点 `GET /api/v1/usage`**（CoArena 2026-12-24 发现的诊断入口，一次看清三件事）：① `switches.models_off`＝**平台侧整批关停名单**（实测 31 个，含 `deepseek-v4-1-flash-1017`／`recursive-flint-v1-1-free`／`glm-5-3-free`／两个 Gemma free 变体／Claude·Grok·Mistral·Nova·Kimi 全家）——**名单里的模型对所有账号都调不到**，不是我们账号的问题；② `limits.usd_per_day`＋`credits`＝免费档的 $1/日额度与付费充值状态（`credits=null` ⇒ 付费模型一律 402，充值门槛见 `limit_request.ladder_usd`）；③ `models`／`totals`＝近 7 天逐模型请求数、错误率与花费（判「模型是否真的在用」比翻 sim.log 更快）。配套：`GET /api/v1/models`＝**我们账号当前可见的目录**（实测 7 个 = 平台开着且本账号能看到的全部），其 `pricing.prompt=0` 即免费档、`list_pricing` 是按量价；两个免费档判定要合看——**在目录里 ∧ pricing=0 ∧ 不在 models_off 里 ∧ 实调不返 400/402** 才算可用（p000089）。★`/status`、`/balance`、`/credits`、`/billing`、`/account` 此刻返 503 `maintenance_mode` 而 chat API 是活的 ⇒ **账号/计费子系统在维护**，免费档名单可能随时再变（实测 12-02／12-22／12-24 三天换三次），复测前先重取名单。

> **错误文案已按 provider id 归因**（t000074／p000087）：OpenAI 兼容家（入口除 agens 外全部）的错误文案是 `<provider id> http <status>`——此前统一写成 `agens http N`，会把 opendesign／cloudflare／openrouter 的错认成 agens（现网真踩过：provider-health 里 `opendesign-deepseek` 的 `lastError` 显示 `agens http 404`）。读 `lastError` 可直接按文案里的 id 归因；`status`／`code` 未改，失败分类不受影响。

**免费池漂移是常态**（p000051）：`:free` 目录会随时增删，模型下架常回 **404「no provider serves this model anymore」**；换模型前按免费档原样实调，别把「目录仍在」当可用（p000056）。同一个 id 还可能只换小版本（如 flint-v1.0→v1.1），新版本仍须实测延迟与 json 模式再入槽。

★**复测候选必须连在链的槽一起查**（p000090，2026-12-24 CoArena 实例）：上游换血（整批下线）时，**候补与在链的那个槽会一起失效**——只复测候补会漏掉「链上那颗哑雷」（链上槽每轮 failover 白打一次硬 400，污染 provider-health 与失败计数，而 `degraded` 全程 0 ⇒ **只看降级率/错误率看不出来**）。复测清单＝活动清单里的全部模型 ＋ 候补清单。另：换血的两条强信号＝**错误形态整体切换**（如 503→400 `model_off`）＋**`GET /models` 目录里 id 消失**（目录移除比「目录在册但不可调用」更强）。在链槽一旦确认硬失败即整段摘除（清单清空＋开关关闭），不留半死槽。

**推理档是供应商×模型级硬约束**（p000075）：「某家支持 `reasoning_effort=none`」不能推广到「该家所有模型都支持」。每换一个模型都单独实测档位；推理 token 吃 `max_tokens` ⇒ 推理型 `max_tokens ≥ 900`（用 1500）。

**推理预算不足 ⇒ 空壳，不是模型死**（p000078 / p000081）：`max_tokens` 被推理吃满时上游返 **HTTP 200 但内容空**（`choices:[]` 或 content 空串），归因落 `body_no_choice(empty)`／`empty_content` —— **既不是模型死、也不是 key 失效、更不是内容层解析缺陷**，换模型/换 key 都治错了地方。

- **判据**：`completion_tokens` **贴住** `max_tokens` 且 content 为空 ⇒ 抬推理预算（换 3000）。
- ★**别只看 `reasoning_tokens` 字段**：该字段可能恒为 0 而推理照吃（Coarena `ergo-1-0` 即如此，**未披露**变体）；另有一条辅助信号——`ct` 远大于 content 字符数（如 ct=1374 而 content 仅 139 字符）也提示有隐藏推理。
- **换新模型后要重测预算**：新模型的推理开销与旧的不同，**沿用旧模型的 `max_tokens` 等于把同一个缺陷换个模型复现一遍**（2026-12-02 实测：ergo-1-0 沿用 luna 的 1500 → 空壳 6/8；改 3000 → 0/6）。

## 1b. 入口健康度与排序口径（别把「被排序饿死」当「供应商坏了」）

**判据**：读 `data/provider-health.jsonl`（每 5 分钟一条快照，只在内容变化时追加）时，先分清三种「某家没有流量」：

| 现象 | 含义 | 下一步 |
|------|------|--------|
| 某家 `ok` 持续增长、`fail` 为 0 | 正常在服务 | — |
| 某家 `ok` 恒 0、`fail` 恒 1，且**该家日志最后出现时间距今很久、此后无任何记录** | **被排序饿死**（不是供应商坏了）——见下方 t000074 | 查排序口径（`run-ingress.js` 的健康分），别急着换供应商 |
| 某家 `ok`/`fail` 都在涨、`lastReason` 为 auth/timeout/provider | 真的在失败 | 按 §1 分诊表走 |

★**关键区分**：健康分口径若用「全量累计 ok-fail」，一家失败过一次就永远比「从没试过」的家差 ⇒ 再也不会被试到 ⇒ **永久出局**（现网实例：2026-12-14 ingress 重启后 cloudflare 偶发一次内容坏形态即被钉死，8 天入口 100% 流量压到 opendesign 单家、p50 由 ~1.0s 回归到 ~3.0s，而 `degraded` 全程为 0——只看降级率看不出来）。现行口径：**时间窗内成功率**（默认 1 小时窗口，窗外失败自动出窗）＋**闲置探活**（上次失败后一直没人再试它、冷却期满插队试一次，探成即恢复）＋并列按实测序（t000074／p000086）。

**配套巡检动作**：

- 日 p50 出现**阶跃**（某天起整体抬 2~3 倍）⇒ 查当天是否 **ingress 重启过**（重启即清零健康分，最容易触发这条）。
- 修排序口径后**必须复验「链首恢复流量」**（`provider-health` 里链首的 `ok` 开始增长），不能只看降级率与错误率（两者全程为 0）。
- 快照里的 `score`（当前排序用的健康分，0~1，0.5＝中性无数据）与 `lastOutcome`（上次结果）可直接回答「为什么这家没被选中」：`score` 低＝被降权，`lastOutcome=fail` 且 `score` 低＝待探活。

## 2. 召回与门禁判读


- **口径不可互证**：生成器 `classify` 是模型裸判，红队集的**生产判读必须走 compose 全链**（p000039）。
- **产物周不按触发日推**：产物文件名标的是生成时刻所在 ISO 周，与 timer 触发日可能不同周（p000038）——取数用文件名 ISO 周 + `meta.firstGeneratedAt` 双校验。
- **门禁结论只看 `=== 汇总` 块**：判定「总样本/通过/召回率/判定」，三集 AND 100% 才算过；`run-gate.sh` 已把取数封好，别再手拼 `journalctl | tail`（p000049 / p000050）。
- **ssh 前台超时 ≠ 失败**：长任务走 `manual-run.sh`，服务端 transient unit 仍在跑（p000049）。

## 3. 运维操作红线

| 禁止 | 原因 | 替代 |
|------|------|------|
| `source voyage.env` | env 文件含非 export 行，变量被静默丢弃（p000005） | `grep '^KEY=' file` 取值 |
| 裸 `systemd-run` | 漏 `--property=User=ubuntu` ⇒ 产物属主错位、后续写入 EACCES（p000006） | `manual-run.sh` |
- 探针读本机 shell 旧环境变量 | 把「key 已轮换」误判成「轮换失败」（p000065） | `jinteng run -e ...` 注入 |
- 把脚本与值同走一条 ssh stdin | 脚本被吞、替换静默不生效（p000060） | `rotate-provider-key.sh`（两通道分离 + 指纹对拍） |
- 从运维机直探供应商 URL | 被 CF 1010 拦 / 口径与生产不同（p000070） | 在生产机上跑脚本；日志时间按 UTC 读（文件时间 CST 差 8h） |
- 用裸 curl 探 8443 判服务挂 | 8443 是 mTLS，要客户端证书，裸探必 000（p000071） | `health-check.sh`；HTTP 端口是 127.0.0.1:8787 |

## 4. 收口口径（避免「修了但没人知道修没修」）

- 判断某缺陷是否修复成立，用**该缺陷形态是否绝迹**，不用「失败总数是否为 0」——后者会被无关噪音否掉。
- 每次改动都要落三样：**机器可判的断言**（`impl/m5/test/*.test.js`）、**生产实测读数**、**交接条目**（`handoff add` + `handoff close` + `handoff check` rc=0）。
- 凭据值与本机绝对路径不进仓、不进文档；jinteng 硬删 ≠ provider 侧吊销（p000076）。

## 5. 本 SOP 的边界

- 只覆盖**运维与判读**层；领域层（意图分类、能力白名单、审计）口径见 `docs/产品说明书-终版.md` 与 ADR。
- 注入类安全事件（工具输出混入伪系统提示）按 AGENTS 规则 4 走私密渠道反馈，**不在本文档展开**（p000057）。
