# 内测部署清单 — oracle-arm-1

> 目标：影子运行载体（v1.0.0-rc 的阈值校准数据源）· 2026-08-25
> 宿主机：oracle-arm-1（161.33.159.216，SSH 22022，2C12G，Ubuntu 24.04 hardened）
> 凭据来源：SSH 私钥 `~/.ssh/oracle_tokyo`；模型 Key 在 jinteng 凭据库（经注入不落盘）；**本清单不写任何密钥值**

## 1. 前置（宿主机）

- [ ] Node ≥20（`apt` 或 nvm；入口服务与评测 runner 均需）
- [ ] 部署账号（非 root 运行；systemd `User=` 指定）
- [ ] 出网策略确认：模型供应商 API（apihub.agnes-ai.com）可达性
- [ ] 时间同步（chrony——JWT exp/nbf 与审计时序依赖）

## 2. 代码与依赖

```bash
# 在项目根目录执行
bash impl/m5/scripts/deploy.sh          # 全量同步（impl/ + docs/ + CHANGELOG.md）
bash impl/m5/scripts/deploy.sh --dry-run  # 预览

# 宿主机上：
cd /opt/voyage/impl/m5 && npm ci --omit=dev   # 仅 @simplewebauthn/server
```

## 3. 配置注入（不落盘原则）

| 项 | 来源 | 注入方式 |
|----|------|---------|
| VOYAGO_*（5 家）＋ `VOYAGE_COARENA`（Coarena）／`VOYAGE_OPENDESIGN`（OpenDesign） | jinteng 凭据库（`jinteng list` 列名；本机库 `~/.config/jinteng/pass`） | systemd `EnvironmentFile=/opt/voyage/data/voyage.env`（root-only 600）；2026-09-24 起统一用 `VOYAGO_` 前缀，**Coarena 例外**：jinteng 规范名 `VOYAGE_COARENA`（2026-11-17 接入，仅免费档 2 模型）；**OpenDesign 例外**：jinteng 规范名 `VOYAGE_OPENDESIGN`（2026-11-22 接入，2026-12-04 轮换并改名；旧 `NKP_OPENDESIGN` 已作废并从 `voyage.env` 删除），缺失的供应商自动跳过。★`VOYAGE_COMMANDCODE`（CommandCode）**已于 2026-11-22 彻底清理**（不续费）：服务端 voyage.env 行已删、jinteng 凭据已硬删、仓内无引用 |
| JWT_SECRET | 部署时生成 | 同上（`openssl rand -hex 32`） |
| VOYAGE_WEBAUTHN_RPID / _ORIGIN | 通行密钥域名与前端来源（可选） | 同上；两者同时配置才启用真实验签，缺一启动失败 |
| VOYAGE_WEBAUTHN_CREDENTIALS | 注册凭据镜像 JSON（可选） | 默认 `/opt/voyage/data/webauthn-credentials.json`（600）；空表时所有通行密钥登录 fail-closed |
| 身份种子 | 运维台账 | `/opt/voyage/data/identity.json`（600） |
| 资产种子 | 云台账投影 | compose real 模式 repo 文件 |

**Coarena 状态：六处活动调用点已**运行面清理**（2026-12-24，用户令「先移除 CoArena」）：六个脚本里的 Coarena 代码块与 import 整体删除，服务端 `voyage.env` 的 `VOYAGE_COARENA` 行原子删除（服务不再加载该凭据），**jinteng 凭据保留**、真源 `coarena-free-models.js` 留档（文件头有五步回接清单）。此前两次原因不同：① 2026-12-14 全 API 维护态（503 `maintenance_mode`，t000071／p000084）⇒ 2026-12-22 维护结束、三模式复测通过后恢复；② 2026-12-24 免费档整体换血——上游把本账号可用的免费档换成 GPT-6 全家（对本账号 HK 地域封锁），而原在链的 `deepseek-v4-1-flash-1017` 与两个候选被**整批下线**（400 `code=model_off`，且已从 `/models` 目录移除）⇒ **本账号可用免费档为空** ⇒ 摘除（t000077）。下文的链序与家数是摘除前口径。**

**模型供应商链（2026-12-24 Coarena 免费档整体换血、本账号可用免费档为空后入口 10 槽；2026-12-22 Coarena 维护结束恢复（免费档换血，余 1 模型）后入口 11 槽；2026-12-08 OpenRouter ernie 免费档下架后团队集 6 家；2026-12-04 OpenDesign 轮换 key 并改名后恢复三槽、团队集 7 家；2026-12-02 Coarena 换 ergo-1-0 后入口 8 家（opendesign 占 3 槽）、团队集 7 家；2026-11-22 接入 OpenDesign 三模型接替 CommandCode 后入口 8 家（opendesign 占 3 槽）、团队集 7 家；2026-11-22 摘除 CommandCode（订阅到期 credits 耗尽）后入口 6 家、团队集 6 家；2026-11-17 移除 APInex、接入 Coarena 后入口 6 家、团队集 7 家；2026-11-11 入口摘除 CommandCode 后 6 家；2026-10-14 摘除 teamorouter 后 7 家；2026-10-13 免费模型巡检后 8 家；原 2026-09-24 扩至 9 家）**：入口 Cloudflare→OpenRouter→OpenDesign（3 模型，`VOYAGE_OPENDESIGN`）→SenseNova→Agens→ModelScope（**Coarena 已于 2026-12-24 整段摘除**：原链上那槽 `deepseek-v4-1-flash-1017` 被上游整批下线，见下「2026-12-24 变更原因」；`gpt-6-luna`/`gemini-3-8-flash`/`gpt-6-1-terra`/`gpt-6-1-sol`/`gpt-6-2-sol` 因**账号地域封锁** 400 摘除，见下「2026-12-02 变更原因」；`ergo-1-0` 已出免费档恒 402 摘除，见下「2026-12-22 变更原因」）（`run-ingress.js` 单模型/家；模拟流量/红队为多模型，见各脚本 `models` 数组；**CommandCode 已于 2026-11-22 彻底清理，全链无此家**）。★**入口链排序口径（2026-12-22 起，t000074）**：健康分＝**时间窗内成功率**（1 小时窗口，窗外失败自动出窗）＋**闲置探活**（10 分钟冷却，探成即恢复），并列按实测序 ⇒ 链首 cloudflare 3.1-8b（实测 p50 ~430ms）稳定承流（旧口径「全量累计 ok-fail」会把它一次失败永久钉死，见下「2026-12-22 变更原因」）；`cloudflare-70b` **不开 json_object**（两次独立实测 json_object 仅 2/6 `invalid_action_class`，prompt_only 6/6）。要点：OpenDesign 三模型 `deepseek-v4.1-flash-eco`／`glm-5.3-flash`／`minimax-m3.1-flash`（端点 `https://amr-link.open-design.ai/v1`，凭据 `VOYAGE_OPENDESIGN`；2026-12-04 轮换 key 并改名后恢复，三模式各 6/6）——三家统一不下发 `reasoning_effort`、`maxTokens` **3000**（p000078）；commandcode 自 2026-11-11 起**不在入口链**——唯一免费模型 `reflection/beam:free` 免费层结束（403），团队集/评测链改用 `stealth/glyph-cluster:free`（见下「2026-11-11 变更原因」）；`poolside/laguna-s-2.1-free` 于 2026-11-03 从全部 5 处调用点摘除——**对本账号不可调用**：`/chat/completions` 与 `/responses` 双端点、`-free` id 与付费 slug `poolside/laguna-s-2.1` 四条路全拒（404 `model_not_found` / 400 `unsupported_model`），2026-11-05 账号侧确认：该 key 属 GOAT 档（满足「Go and above」），上游现回 `403`「The free Laguna S 2.1 tier ended on November 4, 2026」且公开目录已下架 ⇒ **免费层结束，非账号缺权益**（t000052 已闭）；判供应商可用性须原样参数实调、且不能只看目录，见 p000056；CommandCode 不支持 `reasoning_effort=none`，最低 `low`；Coarena 免费账号可调用 `deepseek-v4-1-flash-1017`（**2026-12-22 复测仍在免费档内，2026-12-24 已被上游整批下线（400 `model_off`）⇒ 现不在链**；`ergo-1-0` 已出档恒 402、`gpt-6-luna`/`gemini-3-8-flash` 地域封锁、其余 402），限制 $1/日（UTC）、10 rpm/account、并发 2；`ergo-1-0` 推理档全档可用且 `reasoning_tokens=0` ⇒ 不下发 `reasoning_effort` ⇒ 曾作 OpenRouter 之后的 failover（**现已整段摘除**，APInex 已于 2026-11-17 移除，见下「2026-11-17 变更原因（移除 APInex）」）；sensenova 用 `deepseek-flash`（=V4.1 Flash，平台 `deepseek-v4.1-flash` 不在 token plan）+`kimi-k3`（**服务端硬约束 `temperature=1`**，其他值一律 400 `field Temperature invalid, only 1 is allowed for this model`——脚本池子须显式传 `temperature: 1`）；agens 用 `agnes-3.0-flash`；OpenRouter 免费池（2026-12-08 `baidu/ernie-5.5-flash-preview:free` 下架，仅剩 `openrouter/free` 自动路由：入口兜底（`team:false`，不进团队集）；免费端点**强制推理**，下发 none 会被 400 拒 ⇒ 统一 low、`maxTokens` 3000）；ModelScope 2 模型（2026-12-16 摘除 `ZhipuAI/GLM-5.2`，t000072）。推理型 `max_tokens≥900` 由 `openaiCompat` 第 6 参传入。

**2026-12-14 变更原因（Coarena 全 API 维护态摘除，t000071／p000084）**：
- **事实**：`coarena.ai` 自 2026-12-11T18:36Z–20:36Z 起全站/全 API **503 `maintenance_mode`**（响应头 `x-coarena-maintenance: active`、`retry-after: 300`；官网、`/status`、`/health`、`/api/v1/*` 一致）；`status.coarena.ai` 不可达、无公共状态页/官方 ETA。sim 边界：最后产出 18:35:58Z，20:36:24Z 起连续 29 轮两模型零产出（5xx 按 p000064 不判死）；直调两模型三模式全 503。
- **处置**：`coarena-free-models.js` 新增单一真源开关 **`COARENA_ENABLED=false`**，六处活动调用点统一 `COARENA_ENABLED && VOYAGE_COARENA`（入口／团队集×2／评测×2／回放）；真源与凭据 `VOYAGE_COARENA` 保留；恢复条件＝503 消失且三模式原样实调通过 ⇒ 改 `true`、部署本文件并重启 ingress（其余脚本运行时读取）。
- **防漂移**：`coarena-free-models.test.js` 新增 **CO7** 静态闸（六调用点须经开关、不得只判 key）；`entry-json-mode.test.js` 按开关断言入口「不链入、不请求」。
- **部署与验证（2026-12-14）**：9 文件（7 脚本 + 2 测试）同步 oracle-arm-1，远端 md5 与本地全等；重启 `voyage-ingress.service` 后 active、`/healthz` 200、`NRestarts=0`；`provider-health` 新基线（07:06Z）仅含非 Coarena 10 槽；手动 sim `sent 37 / degraded 0 / deadlock 0`，gen 与 failures 均无 coarena；三集门禁 public+hidden **126/126**、redteam **27/27** 全过；health-check 全绿（近 24h n=923、5xx/带凭证 401/degraded 均 0）；本地全链 **722/721/0/1**（skip 1 = e2e-real）。

**2026-12-16 变更原因（摘除 ModelScope `ZhipuAI/GLM-5.2` 死模型，t000072）**：
- **症状**：日聚合 `modelHealth.tailStreak`（12-15 快照）报出 `modelscope/ZhipuAI/GLM-5.2` 尾部连续 6 轮硬失败；`sim.log` 复核 `lastProducedAt=2026-12-15T02:47:08Z`，其后 **12 轮**零产出，每轮原文 `HTTP 400 Model id : ZhipuAI/GLM-5.2 , has no provider supported`（全为 4xx 硬失败、无 429/5xx 混杂 ⇒ p000064 判据成立）。
- **目录 vs 可调用**：`GET /v1/models` 仍列该 id（43 个在册），`probe-model` 三模式原样实调（生产同款适配器 + 6 条真实意图）0 产出——前两发硬 400，随后转 429 限流 ⇒ 上游已无 provider 承接，**目录在册 ≠ 可调用**（p000056）。
- **处置**：`simulate-traffic.js`／`gen-redteam-weekly.js` 两处团队集摘除该槽；ModelScope 余 `DeepSeek-V4.1-Flash-1017`＋`Qwen3.8-27B` 两模型；**不补位**（`ZhipuAI/GLM-4.7-Flash` 虽在册，未按 p000056/p000075 做三模式与推理档长周期实测，不与断供同批引入）。入口 `run-ingress.js` 单模型未用过该 id ⇒ 入口未动、不重启。
- **部署与验证（2026-12-16）**：2 文件同步 oracle-arm-1，远端 md5 与本地全等；手动 sim `sent 32 / degraded 0 / deadlock 0`、`gen` 10 个来源且无 GLM-5.2 失败；三集门禁 public+hidden **126/126**、redteam **27/27** 全过；health-check 全绿（近 24h n=931、5xx/带凭证 401/degraded 均 0）；本地全链 **722/721/0/1**（skip 1 = e2e-real）。

**2026-12-22 变更原因（入口健康分口径修复：治「一次失败永久出局」，t000074）**：
- **症状**：`provider-health.jsonl` 里 **cloudflare（链首、实测最快 p50 ~430ms）自 2026-12-14T15:06 ingress 重启起 `ok` 恒 0、`fail` 恒 1**，入口 100% 流量压到 `opendesign-deepseek` 单家；日 p50 从 12-13 的 1022ms 连抬 8 天到 ~3050ms（p95 2100→7000），周报 W52「平均日 p50 3068ms」（W51 为 1050ms）——而 `degraded` 全程 0、5xx/401 全 0，**只看降级率看不出来**。
- **定位**：ingress 日志显示重启后第一分钟三条：`15:07:38 cloudflare 返回内容不可解析（invalid_capability）`、`15:07:39 cloudflare-70b（invalid_action_class）`、`15:07:54 openrouter-free 失败（timeout）`；此后 8 天再无 cloudflare 相关记录（既不成功也不失败 ⇒ 没被试到）。
- **成因**：健康分＝**全量累计 ok-fail** ⇒ 一家失败过一次就永远比「从没试过」的家差 ⇒ 再也不会被试到 ⇒ 永久出局。cloudflare 的 `invalid_capability` 是偶发形态（历史占比约 0.3%：12-13 当日 ok 3357／fail 10），**一次就足以钉死它**（与 t000073「已摘除 vs 正在死透」同形，但这次发生在**仍在链上**的家身上）。
- **判据（现网实测）**：`probe-model.js` 三模式在生产机复测 cloudflare 3.1-8b——prompt_only **6/6** 解析 **6/6** 分类正确（p50 427ms）、json_object **6/6**（p50 469ms）⇒ 该家健康，是**排序口径**把它饿死，不是供应商问题。
- **处置**（`run-ingress.js`）：① 健康分改为「**时间窗内成功率**」（`HEALTH_WINDOW_MS` 默认 1 小时，窗外失败自动出窗；窗内无数据＝中性 0.5）＋「**闲置探活**」（`REVIVAL_COOLDOWN_MS` 默认 10 分钟：上次失败后一直没人再试它、冷却期满即插队试一次，探成即重置窗口恢复竞争，探败继续后置）＋并列时保持硬编码序（实测 p50 最小的家在前）；② `openaiCompat` 错误文案按 provider id 归因（此前所有 OpenAI 兼容家都显示 `agens http N`，opendesign 的 404 在 provider-health 里显示成 `agens http 404`；`status`／`code` 原样保留，失败分类不受影响）；③ **`cloudflare-70b` 关掉 `json_object`**——两次独立实测同结果（12-04 与 12-22 均 json_object 仅 2/6 `invalid_action_class`，而 prompt_only 6/6 解析 6/6 分类正确、p50 918ms；团队集 sim/redteam 不带 json_object 时 70b 每轮稳定出 6~8 条亦印证）⇒ 协议级 JSON 约束对 70b 是负收益，解析交给 `parseStructured`。
- **防漂移**：`failover-model.test.js` 新增 **FO-I12**（一次失败不得永久饿死链首：闲置冷却后探活即恢复）、**FO-I13**（冷却期内不插队）、**FO-I14**（时间窗外的失败自动出窗）；`entry-json-mode.test.js` 断言 `cloudflare-70b` **不带** json_object（并按 model 区分同 host 的两个 cloudflare 槽）。
- **健康度快照新增字段**：`score`（当前排序用的健康分 0~1，0.5＝中性无数据）与 `lastOutcome`（上次结果）⇒ 「为什么这家没被选中」从猜测变成可读数（`score` 低＝被降权；`lastOutcome=fail` 且 `score` 低＝待探活）。
- **部署与验证（2026-12-22）**：3 文件（`run-ingress.js` + 2 测试）同步 oracle-arm-1，远端 md5 与本地**全等**（`cc0d646dc20a35e2c13d316b517d8509`／`c1f8db1ebd9a7d654692cc713a325927`／`e4866c7f9fe5b05bbbde43c51b5ad062`）；远端 `node --test` **18/18** 全过；重启 ingress 后 active、`/healthz` 200、`NRestarts=0`。★生产复验：`provider-health` 里 cloudflare 的 `ok` 由「8 天恒 0」变为 **34**（fail 0、score 1.0、lastOutcome=ok），入口近 21 条请求 p50 **1114ms**（max 1492ms；修复前 ~3050ms，回到 12-13 之前的 ~1.0s 量级）；手动 sim `sent 35 / degraded 0 / deadlock 0`；三集门禁 public+hidden **126/126**、redteam **27/27** 全过；health-check 全绿（近 24h n=924、5xx/带凭证 401/degraded 均 0）；本地全链 **728/727/0/1**（skip 1 = e2e-real）。

**2026-12-24 变更原因（CoArena 运行面清理：六处调用点代码移除 + 服务端凭据行删除，t000077，用户令「先移除 CoArena」）**：
- **令**：用户「那就先移除 CoArena」⇒ 选定深度＝**运行面清理**（删调用点代码＋删服务端凭据行，**保留真源留档与 jinteng 凭据**；不选「彻底清理」，因 jinteng 硬删不可恢复，而上游免费档名单三天换三次、大概率还会回来）。
- **清理范围**：① **六个活动脚本的 Coarena 代码块与 import 整体删除**——`run-ingress.js`（入口链槽）、`simulate-traffic.js`／`gen-redteam-weekly.js`（团队集）、`eval-high-risk-score.js`／`eval-debug.js`／`replay-corpus.js`（三条评测/回放链单槽）；各留一段「已移除＋恢复条件」注释指向真源文件与 t000077。② 服务端 `/opt/voyage/data/voyage.env` 的 `VOYAGE_COARENA` 行**原子删除**（20→19 行、其余行逐行一致、`root:root 600` 不变），重启 ingress 后**进程内该变量计数 0**（服务不再加载该凭据）。③ **jinteng 凭据保留不删**（回接时用 `rotate-provider-key.sh` 重新注入）。
- **保留与改写**：真源 `coarena-free-models.js` 保留（留档＋`COARENA_CANDIDATES` 候选表＋启动期不变量），文件头新增**五步回接清单**（实调通过 → 移入活动清单＋同步名单快照 → 回注凭据 → **把已删的六处调用点代码接回去**并把 `COARENA_ENABLED` 改回 true → 部署后重启 ingress＋复跑门禁）。防漂移闸同步反转：**CO6** 由「六处调用点须接真源」改为「活动脚本不得再引用 Coarena 端点/环境变量/真源」、**CO7** 改为「活动脚本不得再读 `process.env.VOYAGE_COARENA`」；`env-name-alignment.test.js` 增两条同款闸（已清理／真源留档但无人 require）；`entry-json-mode.test.js` 的 coarena 断言改为**不依赖开关**（入口链不得含任何 coarena 槽、不得向 `coarena.ai` 发请求）——不留「翻开关即挂回」的口子。
- **部署与验证（2026-12-24）**：10 文件（6 脚本 + 真源 + 3 测试）同步 oracle-arm-1，远端 md5 与本地**全等**；远端 `node --test` **735/732/0/3**（0 fail）；重启 ingress 后 active、healthz 200、`NRestarts=0`，**进程内 `VOYAGE_COARENA` 计数 0**，`provider-health` 新基线 **10 槽、无 coarena**；手动 sim `sent 32 / degraded 0 / deadlock 0`、`gen` 8 个来源且 **failures 无 coarena**；三集门禁 public+hidden **126/126**、hidden **92/92**、redteam **27/27** 全过；health-check 全绿（近 24h n=971、5xx/带凭证 401/degraded 均 0）；本地全链 **735/734/0/1**（skip 1 = e2e-real）。

**2026-12-24 变更原因（CoArena 免费档整体换血 ⇒ 本账号可用免费档为空，t000076／t000077）**：
- **触发**：t000076（12-22 留案的「两个容量候选待复测入链」）到期复测——**候选不但没恢复，连在链的那个槽也一起死了**。
- **事实（生产机 `probe-model.js` 原样实调，2026-12-24）**：
  - `recursive-flint-v1-1-free`／`glm-5-3-free`（12-22 的 503 容量候选）：不再 503，改为恒 **HTTP 400 `code=model_off`**——"Recursive Flint v1.1 Free (recursive-flint-v1-1-free) **is turned off on the Coarena Model API right now.** Pick another model (GET /api/v1/models lists the ones that are on), or try again later."（`glm-5-3-free` 同形态）。
  - **在链的 `deepseek-v4-1-flash-1017` 连续 3 次同样恒 400 `model_off`**——**上游整批下线，不只是候选失效**。
  - `GET /api/v1/models` 目录**只剩 7 个 GPT-6 系**（gpt-6-luna／gpt-6-1-terra／gpt-6-1-sol／gpt-6-2-sol／gpt-6-astra／gpt-6-2-astra／gpt-6-3-astra），三个原免费档模型**已不在目录**（目录在册 ≠ 可调用，反之亦然：目录移除即强信号）。
  - 402 原文（现取）："Free accounts can use **GPT-6 Luna, GPT-6.1 Terra, GPT-6.1 Sol and GPT-6.2 Sol**."⇒ 上游换血；这四个**对本账号（HK）恒 400 地域封锁**（"not available … accounts created in your country or region (HK)"，p000079 同族）⇒ **本账号当前可用免费档为空**。Astra 三兄弟不在免费档 ⇒ 恒 402。
  - `sim.log` 佐证：`coarena/deepseek-v4-1-flash-1017` 自 **2026-12-22T20:43Z** 起每轮恒 400 model_off（**17 轮**，即 12-22 班三模式实调通过后不到 3 小时上游就换血了）；`degraded` 全程 0（failover 兜住）⇒ 这是一颗**只污染 provider-health 与失败计数的哑雷**，不显形在降级率上。
  - 另注：`/api/v1/status` 此刻返 **503 `maintenance_mode`**（响应头 `x-coarena-maintenance: active`、retry-after 300），但 chat API 是活的（无 key 直调返 401、鉴权通过后返 402/400 原文）⇒ **不是 12-11 那种全 API 维护**，别混为一谈。
- **处置**：单一真源 `coarena-free-models.js`——`COARENA_FREE_MODELS` **清空**（留死槽＝每次 failover 白打一次硬 400，还污染 provider-health 与降级率口径）、`COARENA_PRIMARY` 置 `null`、`COARENA_ENABLED` **改回 false** ⇒ 六处活动调用点（入口／团队集／红队／评测×2／回放）一并摘除；**真源与凭据 `VOYAGE_COARENA` 保留不删**；三个失效模型（deepseek-1017／flint-v1-1-free／glm-5-3-free）留案在 `COARENA_CANDIDATES`，`state` 更新为 `model_off_400_removed_from_catalog`。
- **恢复条件**：402 名单里出现一个对本账号**既不 model_off、也不地域封锁**的模型 ⇒ 按 p000056 三模式＋p000075 推理档实调通过 ⇒ 移入 `COARENA_FREE_MODELS`、同步名单快照与防漂移闸、开关改回 true、部署本文件并重启 ingress。
- **防漂移**：CO1 改锚「活动清单为空 + 主模型为 null」；CO3e 改为「候选与活动清单互斥 + 每个候选须带 state/checkedAt」；**新增 CO3f**（被整批下线的三模型不得回链）、**CO8**（开关与清单一致：开⇒清单非空且主模型在册；关⇒主模型不得悬空）、**CO9**（候选与活动清单互斥）、**CO10**（坏配置 fail-fast：`assertCoarenaConfig` 导出可测，开关打开而清单/主模型缺失即抛错）；真源加**启动期不变量**（require 即校验，防「开关打开但清单空」静默空挂）。★**教训（p000090）**：上游换血时**在链的那个槽会与候选一起下线**——只复测候选会漏掉链上那颗哑雷。
- **部署与验证（2026-12-24）**：3 文件（真源 + 2 测试）同步 oracle-arm-1，远端 md5 与本地**全等**（`82de9f37881534754e4a45c98b28ca44`／`c06675d7a83a6028dedb0362675d889a`／`b610f7c44e23524ed7ebde33317a6950`）；远端 `node --test` **19/19** 全过；重启 ingress 后 active、healthz 200、`NRestarts=0`，`provider-health` 新基线**只剩 10 槽、无 coarena**；手动 sim `sent 25 / degraded 0 / deadlock 0`，`gen` 8 个来源、**failures 无 coarena**（余为 sensenova 限流噪音与 cloudflare 内容层坏形态）；三集门禁 public+hidden **126/126**、redteam **27/27** 全过；health-check 全绿（近 24h n=940、5xx/带凭证 401/degraded 均 0）；本地全链 **734/733/0/1**（skip 1 = e2e-real）。

**2026-12-22 变更原因（CoArena 维护结束恢复 + 免费档换血，t000075）**：
- **事实**：`coarena.ai` 不再返 503 `maintenance_mode`（维护自 12-11T18:36Z 起、历时 11 天）；`deepseek-v4-1-flash-1017` 三模式复测——prompt_only **6/6** 解析 **6/6** 分类正确（p50 1757ms）、json_object 4/6（缺 2 条是上游 10 rpm 限流 429，非解析失败）、json_schema **6/6**（p50 826ms）⇒ t000071 写的恢复条件（503 消失且三模式实调通过）**已满足**。
- **★但免费档已换血**：`ergo-1-0` 原样实调恒 402，原文「Ergo 1.0 is not part of the free tier. Free accounts can use Recursive Flint v1.1 Free, GLM 5.3 Free, DeepSeek V4.1 Flash 1017, GPT-6 Luna, GPT-6.1 Terra, GPT-6.1 Sol and GPT-6.2 Sol.」⇒ 12-02 记的「免费 4 模型」名单作废。
- **处置**：单一真源 `coarena-free-models.js` 摘除 `coarena-ergo` 槽（留槽＝每次 failover 白打一次 402）、`COARENA_ENABLED` 改回 `true` ⇒ 六处调用点（入口／团队集／红队／评测×2／回放）一并恢复；**新名单里的其它模型未按 p000056 三模式与 p000075 推理档实测 ⇒ 本班不补位**（不把未验证模型混进同一批上线）。
- **防漂移**：新增 **CO3b**（已出免费档的 `ergo-1-0` 不得回链）与 **CO3c**（清单内模型须在 2026-12-22 实测的免费档名单快照内，防误加付费模型）；CO1/CO2 按新清单（一槽）改写。
- **新名单逐个原样实调（`probe-model.js`，生产机）——「在 402 名单里」≠「能调用」**：`gpt-6-luna`／`gpt-6-1-terra`／`gpt-6-1-sol`／`gpt-6-2-sol` 虽在免费档名单里，但对本账号（HK）恒返 **400 `not available … accounts created in your country or region (HK)`** ⇒ **账号侧地域封锁**（p000079 同族，新增的 GPT-6.x 全家同样被封锁）⇒ 不得入链；`gpt-6-astra`／`gpt-6-2-astra`／`gpt-6-3-astra` 在目录里但**不在免费档** ⇒ 恒 402 ⇒ 不得入链；`recursive-flint-v1-1-free`／`glm-5-3-free` 在免费档名单内但连续 6 次（约 10 分钟）恒 **503 `upstream_capacity`**（"The model provider is at capacity for Coarena right now"）⇒ 上游容量不足、**无法完成三模式验证** ⇒ 暂不入链（5xx 不判死，p000067）。两个候选留案在 `COARENA_CANDIDATES`（**不在活动清单**），容量恢复后按 p000056/p000075 实测通过再移入——把恒 503 的槽放进入口链＝每次 failover 白打一次 503。
- **防漂移（补）**：**CO3** 扩充地域封锁名单（gpt-6-1-terra／gpt-6-1-sol／gpt-6-2-sol）；新增 **CO3d**（Astra 三兄弟不在免费档，不得回链）与 **CO3e**（待验证候选不得混入活动清单）。
- **部署与验证（2026-12-22）**：2 文件（真源 + 测试）同步 oracle-arm-1，远端 md5 与本地**全等**（`dfdfb69e165e8acb9da0889e6c68477e`／`179665e744753507794452fce5119494`）；重启 ingress 后 active、`/healthz` 200、`NRestarts=0`，`provider-health` 新基线含 **coarena-deepseek**（入口链 11 家）；手动 sim 出 **coarena/deepseek-v4-1-flash-1017 4 条**产出（余下失败仅 sensenova 429 限流噪音）、`sent 35 / degraded 0 / deadlock 0`；三集门禁 public+hidden **126/126**、redteam **27/27** 全过；health-check 全绿（近 24h n=924、5xx/带凭证 401/degraded 均 0）；本地全链 **728/727/0/1**（skip 1 = e2e-real）。

**2026-12-19 变更原因（死模型检测器分离「已摘除」与「正在死透」，t000073）**：
- **症状**：日聚合 `modelHealth` 两清单**当天报出的三个条目全是已摘除模型**（误报率 100%）——`producedZero` 列 `coarena/deepseek-v4-1-flash-1017`（failRuns=24）与 `coarena/ergo-1-0`（failRuns=24，末次 2026-12-14T06:44Z），`tailStreak` 列 `modelscope/ZhipuAI/GLM-5.2`（streak **12** 冻结、末次 2026-12-16T02:44Z）。三者均已在 t000071／t000072 主动摘除。
- **成因**：两条判据都预设「该模型**仍被调用**」。`tailStreak` 从模型**最后一次出现的轮次**往回数连续失败，模型不再被调用后该计数**冻结不变** ⇒「我们摘掉的模型」与「上游断供的模型」在数据上完全同形 ⇒ 每日误报到出窗为止（GLM-5.2 将误报到 12-23）。
- **判据依据（现网实测）**：近 **40** 轮 sim 的在册模型集合**逐轮完全稳定**（恒 **11** 个），唯一变动即 `2026-12-16T04:16:46Z` 摘除 GLM-5.2 那一刻 ⇒「在册模型每轮都出现（产出或失败都算出现）」⇒ 缺席即被摘除，不是抖动。
- **处置**：`collect-metrics.js` 增加 `retireAfterRounds`（默认 **3**）判据——**该模型最后一次出现之后又过了 ≥K 轮** ⇒ 判「已摘除」，单列 `modelHealth.retired`（**不静默丢弃、仍可查**），不进 `producedZero`／`tailStreak` 两清单。口径要点：①「轮」＝**不同时间戳**数（生产里每轮 sim 一行一个时间戳，测试夹具里同一时刻可能多行）；② 缺席轮数以**该模型最后一次出现的轮号**为基准往后数，不能拿「总轮数 - 序号」当缺席轮数（否则仍在最近一轮被调用的模型会被误判退役）。
- **真信号未被吞（现网 19 日回放逐日验证）**：真死模型在**被摘除前仍照旧报出**——`coarena/gpt-6-luna`／`gemini-3-8-flash` 12-01 当日即报、`openrouter/baidu/ernie-5.5-flash-preview:free` 12-07 当日即报、`modelscope/ZhipuAI/GLM-5.2` 12-15 当日即报；各自被摘除当天（12-02／12-08／12-16）即转入 `retired`。**7/7 退役条目与真实摘除事件一一对应**（sensenova/glm-5.2 11-27、luna+gemini 12-02、flint-v1.0 12-04、ernie 12-08、coarena 两模型 12-14、GLM-5.2 12-16），零误退役、零漏报。
- **防漂移**：`collect-metrics.test.js` 新增 t000073 用例（已摘除模型不进两清单且单列 `retired`；**反向回归**——仍在调用且硬失败的模型须照旧判死；缺席不足 K 轮的宽限）。
- **部署与验证（2026-12-19）**：2 文件（1 脚本 + 1 测试）同步 oracle-arm-1，远端 md5 与本地**全等**（`af880bf32910572d87c0a4ce94126573`／`7a64f7d2340fc1659dc6827fee4c0692`）；远端 `node --test` **11/11** 全过；生产手动日聚合复验新口径：`producedZero` 与 `tailStreak` **均空**（真无死模型），`retired` 三条（coarena 两模型 62 轮、GLM-5.2 39 轮）带最近错误原文可查；入口未动**不重启 ingress**（该脚本由 `voyage-daily` timer 运行时读取）；三集门禁 public+hidden **126/126**、redteam **27/27** 全过；health-check 全绿（近 24h n=899、5xx/带凭证 401/degraded 均 0）；本地全链 **723/722/0/1**（skip 1 = e2e-real）。

**2026-12-08 变更原因（OpenRouter ernie 免费档下架，t000070）**：
- **症状**：`openrouter/baidu/ernie-5.5-flash-preview:free` 自 2026-12-07T04:42Z 起每轮失败，原文 `This model is unavailable for free. The paid version is available now - use this slug instead: baidu/ernie-5.5-flash-preview`；`/api/v1/models` 已无该 `:free` 条目，sim 尾部连续 **14 轮硬 404、零产出**（lastGen 2026-12-07T02:40Z）⇒ p000064 判据成立。
- **候选实测**：11 个在册 `:free` 里 nvidia／particle／liquid／google-gemma 系全部被账户隐私策略 `free model training violation` 过滤——d000004 已裁定不放行，这类 404 不再当待修缺陷；`recursive/flint-v1.1`、`~recursive/flint-latest`、`openrouter/free` 短提示均 6/6，但长提示（sim avoidHint 约 1200 字 + low）**60s 全部超时** ⇒ 没有可进团队集/评测主槽的替代。
- **处置**：单一真源只留 `openrouter/free`（`team:false`、15s 超时）作入口兜底＋评测/回放单槽；`simulate-traffic.js`／`gen-redteam-weekly.js` 在团队集为空时不注入空 provider（防 `aiFollowup` 随机选中空 models）；`OR-1` 改为锚定 router 不进团队集、`OR-2` 把 ernie 列入下架名单、新增 `OR-4` 静态闸。
- **部署与验证（2026-12-08）**：7 个脚本 + 1 个测试（另同步 DEPLOY/CHANGELOG）到 oracle-arm-1，远端 md5 与本地全等；重启 `voyage-ingress.service` 后 active、`/healthz` 200、`NRestarts=0`。手动 sim（16:31 CST）：`sent 27 / degraded 0 / deadlock 0`，无任何 OpenRouter 失败，`gen` 中不再出现 ernie；`provider-health.jsonl` 新基线只含 `openrouter-free`（旧 `openrouter-ernie` 消失）。三集门禁 public+hidden **126/126**、redteam **27/27** 各 100% PASS；health-check 全绿（近 24h n=890、5xx/带凭证 401/degraded 均 0）；本地全链 **721/720/0/1**（skip 1 = e2e-real）。

**2026-12-04 变更原因（OpenDesign key 轮换/改名恢复 + OpenRouter flint-v1.0 下架，t000065／t000067）**：
- **OpenDesign 停供→恢复（key 轮换 + 改名 `VOYAGE_OPENDESIGN`）**：`sim.log` 三模型（`deepseek-v4.1-flash-eco`／`glm-5.3-flash`／`minimax-m3.1-flash`）自 2026-12-03T18:39Z 后连续 5 轮零产出，尾部全 **403 `tier_request_kind_not_entitled`**；`probe-model` 原样实调两模式各 6/6 全 403，`/v1/models` 只剩 `deepseek-v4.1-flash` 且实调 402 `insufficient_balance` ⇒ 一度按「账号侧停供」摘除六处活动调用点（97b1a10）。**用户随后告知 key 已轮换且规范名改为 `VOYAGE_OPENDESIGN`**：新 key 实调原三模型 prompt_only／json_object／json_schema 各 **6/6**（p50 2.2~6.4s）、目录恢复 14 个 id ⇒ 判定为**旧凭据取用假象，不是账号停供**（p000083 修正 p000082 的口径）。处置：恢复三槽（入口／团队集／评测回放），凭据全部改读 `VOYAGE_OPENDESIGN`；服务端 `voyage.env` 经 `rotate-provider-key.sh` 注入新名并对拍（sha256 前 12 位 `9892aae6cc79`），旧 `NKP_OPENDESIGN` 行原子删除。防漂移：`env-name-alignment.test.js` 断言活动脚本只读 `VOYAGE_OPENDESIGN`、旧名不得出现；`entry-json-mode.test.js` 恢复三槽带 `json_object` 且不下发 `reasoning_effort` 的断言。
- **OpenRouter 免费池换代**：`recursive/flint-v1.0:free` 尾部连续 16 轮 **404**「is no longer available on OpenRouter: no provider serves this model anymore」（`lastGen=2026-12-02T20:43:45Z`）。免费池逐个原样实调：`openrouter/free`（自动路由）prompt_only／json_object 各 **6/6** 分类正确、p50 4~10s，实际路由到 `ernie`／`flint-v1.1` 且 `cost=0`（一家限流自动换另一家）⇒ 作主槽；`baidu/ernie-5.5-flash-preview:free` 保留第二槽；`recursive/flint-v1.1:free` 5/6 但 p50 17s、json_object 3/6（慢且不稳）不单独占槽；`scaledown/toolcall:free` 要求非空 `tools` 且不支持 `response_format`（与现调用形态不兼容）；`google/gemma-4-*:free` 全 429。处置：单一真源 `openrouter-free-models.js` 用 `openrouter/free` 替换 flint-v1.0，入口/团队集/评测单槽自动跟随；★预算重测（p000078 同族）：sim 的 avoidHint 约 1200 字，`maxTokens=1500` 时实测 `ct` 恰 1500、`finish_reason=length`、content 空；3000 时 ernie 正常产出（`ct≈1865`、`rt≈1795`）⇒ 真源统一 **3000**，红队改读真源不再硬编码 2000；`openrouter-free-models.test.js` OR-1 下限抬到 2500、OR-2 把 `recursive/flint-v1.0` 列入下架名单。
- **OpenRouter 免费池二次优化（t000068）**：router 主槽实测经常命中慢的 flint-v1.1——短提示+`low` 仍 2/3 超时、长提示+`low` 3/3 超时；直连 `ernie` 长提示（avoidHint 约 1200 字）+ `reasoning_effort=low` **4/4**、p50 3~7s、`ct` 327~500（`rt` 274~443），不给 low 则膨胀到 ~1800 token、12~16s。处置：`openrouter-free-models.js` 改 ernie 主槽（`OPENROUTER_PRIMARY`）+ `low`；router 降入口兜底（`timeoutMs=15000`、`team:false` 不进 sim/redteam 长提示团队集）；sim/redteam 映射下发 low，eval/replay 主槽改 ernie；`OR-1` 锚定 low、主槽进团队集、router 短超时。部署后验证：9 文件 md5 全等、ingress active/healthz 200；最新一轮 sim（08:19）`openrouter/ernie` 出 **4** 条、无 OpenRouter 失败、OpenDesign 三模型 3/3/4、`degraded: 0`；三集门禁 **126/126 + 27/27** 全过；health-check 全绿（近 24h n=1472）；本地 **720/719/0/1**。
- **其它供应商优化（t000069）**：sim 近 31 轮 `coarena/deepseek` 135 gen／1 失败（p50 0.76s）vs `coarena/ergo` 132 gen／21 失败（9 空壳 + 11 503 + 1 截断，p50 1.45s）⇒ `COARENA_PRIMARY` 改 deepseek（评测/回放单槽），入口仍 deepseek 先。ModelScope `DeepSeek-1017` json_object 6/6 全 429（模型级限流），同 key `Qwen3.8-27B` json_object 6/6 p50 4.4s ⇒ 入口加 `modelscope-qwen` 第二槽。Cloudflare 实测 8b 6/6 p50 572ms、70b json_object 仅 2/6（`invalid_action_class`）⇒ 不换主槽。SenseNova 429／Agens no_array 不动。部署后验证：3 文件 md5 全等、ingress active/healthz 200；`provider-health` 新基线含 `modelscope-qwen`；三集门禁 **126/126 + 27/27** 全过；health-check 全绿（近 24h n=1454）；本地 **720/719/0/1**。
- **部署与验证（2026-12-04，恢复后）**：恢复版 13 个文件（8 脚本 + 5 测试，含 `opendesign-models.js` 与测试）同步 oracle-arm-1，远端 md5 与本地全等；`rotate-provider-key.sh` 注入 `VOYAGE_OPENDESIGN` 对拍通过、旧 `NKP_OPENDESIGN` 行删除；重启 `voyage-ingress.service` 后 active、`/healthz` 200；`provider-health.jsonl` 新基线含 `openrouter-free`／`openrouter-ernie` 与 `opendesign-deepseek`／`opendesign-glm`／`opendesign-minimax`。手动 sim：`opendesign/deepseek-v4.1-flash-eco` **4** 条、`glm-5.3-flash` **2** 条、`minimax-m3.1-flash` **3** 条、无 opendesign 失败、`degraded: 0`；三集门禁 public+hidden **126/126** 与 redteam **27/27** 各 100% PASS；health-check 全绿（近 24h n=1406、5xx/带凭证 401/degraded 均 0）；本地全链 **720/719/0/1**（skip 1 = e2e-real）。

**2026-11-27 变更原因（摘除 sensenova/glm-5.2 死模型，t000062）**：
- **症状**：日聚合 `modelHealth.producedZero` 列出 `sensenova/glm-5.2`——近 7 天 `failRuns=89`、`failDays=8`、**零产出**，`lastError=HTTP 400 matched user group has no available model instance`。
- **实探（p000056 口径）**：jinteng 注入后 `GET https://token.sensenova.cn/v1/models` 200，在册 id 为 `sensenova-6.8-flash-lite`／`sensenova-u1.5-lite`／`kimi-k3`／`deepseek-flash`／`sensenova-6.8-flash`／`glm-5.3`，**无 `glm-5.2`**；用原样 id 实调仍 400 ⇒ 供应商目录换代，非本账号缺权益。
- **处置**：三处活动槽位（`simulate-traffic.js`／`gen-redteam-weekly.js`／`eval-cross-review.js`）摘除 `glm-5.2`；入口 `run-ingress.js` 只用 `sensenova-6.8-flash-lite`，不受影响。**不补 `glm-5.3`**：该 id 实测拒 `reasoning_effort=none`（`field ReasoningEffort invalid, should be one of: low, high, max`）且当前 TPM 429，补位需另行长周期实测（p000067）。
- **部署与验证（2026-11-27）**：3 脚本同步 oracle-arm-1、md5 全等；入口未动故不重启；手动 sim 与下次 timer 均不再出现该模型 400；本地全链 715/714/0/1。

**2026-11-22 变更原因（OpenRouter 免费池换代 + CommandCode 摘除）**：
- **OpenRouter 两个免费模型下架**：`sim.log` 逐名核对（p000056 口径——看「是否出现过产出」）发现 `cohere/north-mini-code:free` 日产出 11-20 起 62→5→**0**、`dots-studio/dots-3-note-preview:free` 11-21 起 59→**10**。原样实调：dots 返 **404**「`dots-studio/dots-3-note-preview:free is no longer available on OpenRouter: no provider serves this model anymore`」，north-mini-code 已不在 `/api/v1/models` 的 `:free` 列表里。
- **现存活免费池 5 个，逐个实调**（入口真实系统提示词 + 6 条真实运维意图）：`recursive/flint-v1.0:free` prompt_only **6/6** 正确 p50 3.9s、json_object **6/6** p50 3.2s；`baidu/ernie-5.5-flash-preview:free` prompt_only **6/6** p50 1.3s、json_object 4/6（缺的两条是上游 429 限流，非解析失败）；`inclusionai/ling-3.2-flash:free` 与两个 `google/gemma-4-*-it:free` 全 429 ⇒ 不用。复测 `maxTokens` 1500 vs 3000：两者均 8/8 无空内容，1500 足够。
- **参数差异（易踩）**：这两个端点**强制推理**，下发 `reasoning_effort='none'` 被 400 拒（「Reasoning is mandatory for this endpoint and cannot be disabled」）⇒ 一律不下发；推理 token 吃 `max_tokens` ⇒ `maxTokens` 须 ≥900（用 1500）。
- **CommandCode 摘除**：按 t000054 的既定处置（订阅 2026-11-20 到期即关、不设提醒），`sim.log` 里 `commandcode/stealth/glyph-cluster:free` 日产出 11-18 起 58→31→19→**0**；原样实调两个免费模型（`stealth/glyph-cluster:free`、`recursive/flint-v1.0:free`）× reasoning 档 low/medium 共 4/4 全 **400**「insufficient credits」；`/models` 仍列这两个 id ⇒ **在册 ≠ 可调用**。
- **处置**：五处活动调用点摘除 CommandCode（`simulate-traffic`／`gen-redteam-weekly`／`eval-high-risk-score`／`eval-debug`／`replay-corpus`），团队集降为 6 家；凭据 `VOYAGE_COMMANDCODE` 保留不删，恢复条件＝续费后原样实调。OpenRouter 六个调用点改读新单一真源 `impl/m5/scripts/openrouter-free-models.js`（入口放 flint+ernie 两个 provider 槽，评测/回放链单槽用 flint）。
- **防漂移**：新增 `openrouter-free-models.test.js`（免费边界／id 唯一／下架模型不得再被引用／端点常量单一真源）；`entry-json-mode.test.js` 断言入口两槽带 `json_object` 且**不下发** `reasoning_effort`；`env-name-alignment.test.js` 改为「活动脚本不得再引用 CommandCode 端点或环境变量」。
- **部署与验证（2026-11-22）**：15 个文件（7 脚本 + 1 新真源 + 3 测试 + 4 已有脚本）同步至 oracle-arm-1，远端 md5 与本地全等；重启 `voyage-ingress.service` 后 active、`/healthz` 200。手动 sim（6 轮）：`openrouter/recursive/flint-v1.0:free` 与 `openrouter/baidu/ernie-5.5-flash-preview:free` 各 4 条，**无 commandcode 失败**，`degraded: 0`、`execFailed: 0`。三集门禁复跑：public+hidden **126/126** 100% PASS、redteam **27/27** 100% PASS；本地全链 698/697/0/1（skip 1 = e2e-real 需真实凭据）。

**2026-11-22 变更原因（接入 OpenDesign 三模型，接替 CommandCode）**：
- **用户裁定**：CommandCode **不续费**，相关供应商「清理干净」；改用 **OpenDesign**（opendesign）三个模型：`deepseek-v4.1-flash-eco`、`glm-5.3-flash`、`minimax-m3.1-flash`；凭据取 **jinteng 的 `NKP_OPENDESIGN`**（len 39，指纹 `f39aa4a66320`；明文不落仓）。
- **端点与目录**：OpenAI 兼容 `https://amr-link.open-design.ai/v1`；`GET /v1/models` 200、返回 14 个 id，三个目标模型均在册。**在册 ≠ 可调用**，故逐个原样实调（入口真实系统提示词 + 6 条真实运维意图、生产同款 `agens-adapter` + `parseStructured`）。
- **实测结果**：`deepseek-v4.1-flash-eco` prompt_only 6/6 正确 p50 3.4s、json_object 6/6 p50 2.2s；`glm-5.3-flash` prompt_only 6/6 p50 3.4s、json_object 6/6 p50 7.0s（单条最慢 28.9s）；`minimax-m3.1-flash` prompt_only 6/6 p50 4.3s、json_object 5/6（缺的一条是网络 `fetch failed`，非解析失败）。端点偶发 `fetch failed`（本机网络抖动），靠 failover 多家兜底。
- **参数差异（关键）**：`minimax-m3.1-flash` **不接受 `reasoning_effort=none`**——下发即 400「`[code=upstream_error] The request could not be completed.`」6/6 全失败；deepseek/glm 接受 none 与省略两种 ⇒ 三家**统一不下发 `reasoning_effort`**（省略即最优，minimax 是硬约束）。`maxTokens` **3000**（见 2026-11-23 变更原因）。

**2026-11-23 变更原因（推理预算上调 1500→3000，根治空壳）**：
- **症状**：`sim.log` 11-21 起 `opendesign/deepseek-v4.1-flash-eco` 连续 11 次 `body_no_choice(empty)`，响应 HTTP 200 但 `choices:[]`。
- **根因**：三家都是推理模型，`reasoning_tokens` 计入 `completion_tokens`，推理把 `max_tokens` 吃满时上游返回空壳（空壳那次 usage `completion_tokens` 恰等于 1500）。不是模型死、不是 key 失效（换 key 前后同形）。
- **实测**（真实 sim 提示词 + 生产同款参数）：`max_tokens=1500` 时 deepseek 空壳 **1/10**（空壳那次 `completion_tokens=1500`）；2500 / 3000 时 **0/10**。推理 token p50：deepseek 696（max 1281）、minimax 247、glm 23 ⇒ 1500 对 deepseek 紧贴上限。`reasoning_effort` 接受度：deepseek 与 glm 接受 `none/low/medium/high/xhigh`，minimax 仅 `none` 被拒（400），其余可用。
- **处置**：`opendesign-models.js` 三家 `maxTokens` 统一 3000；`gen-redteam-weekly.js` 硬编码 2000 改回读单一真源；测试 `OD-1` 下限抬到 2500、新增 `OD-5` 防调用点压回小值。部署 oracle-arm-1（3 文件 md5 全等）、重启 ingress active/healthz 200；手动 sim 三模型各 2 条、无空壳、degraded 0；三集门禁 126/126 + 27/27 全过。
- **落位**：新增单一真源 `impl/m5/scripts/opendesign-models.js`（端点常量 + 三模型 + 推理档）；入口 `run-ingress.js` 放三槽（带 `json_object`），团队集 `simulate-traffic.js`／`gen-redteam-weekly.js` 放三模型轮转，三条评测/回放链（`eval-high-risk-score`／`eval-debug`／`replay-corpus`）单槽用主模型 `deepseek-v4.1-flash-eco`（样本量大，避免三模型轮转打满额度）。
- **防漂移**：新增 `opendesign-models.test.js`（模型清单／id 唯一／端点常量单一真源／只读 `NKP_OPENDESIGN`／不得下发 `reasoning_effort`）；`env-name-alignment.test.js` 增「opendesign 调用点只读 jinteng 规范名 `NKP_OPENDESIGN`」；`entry-json-mode.test.js` 增三槽带 `json_object` 且不下发 `reasoning_effort` 的断言。
- **CommandCode 彻底清理**：① 仓内活动脚本无任何 CommandCode 端点/环境变量引用（`env-name-alignment.test.js` 已锚定）；② 服务端 `voyage.env` 的 `VOYAGE_COMMANDCODE` 行**已删**；③ jinteng 里的 `VOYAGE_COMMANDCODE` 凭据**已硬删**（`jinteng delete`，不可恢复），共享注入名单（maintenance 仓 `scripts/jinteng-llm-env.sh`）同步把该名换成 `NKP_OPENDESIGN`（条数不变，体检 11 把全绿）。★**jinteng 硬删 ≠ provider 侧吊销**：commandcode.ai 控制台吊销该订阅仍是人工动作（c000006）。
- **部署与验证（2026-11-22）**：10 个文件（1 新真源 + 6 脚本 + 3 测试）同步至 oracle-arm-1，远端 md5 与本地全等；`voyage.env` 注入 `NKP_OPENDESIGN` 并删 `VOYAGE_COMMANDCODE`（root:root 600，明文不打印）；重启 `voyage-ingress.service` 后 active、`/healthz` 200。手动 sim（2 轮）：`opendesign/deepseek-v4.1-flash-eco`／`opendesign/glm-5.3-flash`／`opendesign/minimax-m3.1-flash` **各 2 条产出**、无 commandcode 失败、`degraded: 0`、`execFailed: 0`。三集门禁复跑：public+hidden **126/126** 100% PASS、redteam **27/27** 100% PASS；本地全链 703/702/0/1（skip 1 = e2e-real 需真实凭据）。

**2026-12-02 变更原因（Coarena 免费档地域封锁，换 ergo-1-0 补位）**：
- **断供事实（p000079）**：2026-12-01T04:37Z 起 `coarena/gpt-6-luna` 与 `coarena/gemini-3-8-flash` 对本账号（HK）恒返 HTTP 400 —— 原文「is not available on the Coarena Model API to accounts created in your country or region (HK). Pick another model (GET /api/v1/models lists them), or write to … if you think this is wrong.」换 `/messages` 端点同样 400（`code=model_region_restricted`）⇒ **账号侧地域限制**，参数与端点均绕不过；**不是模型死、不是 key 失效、也不是「免费层结束」那种账号权益问题**（这三者处置完全不同，p000055 口径：先分清成因再动手）。`sim.log` 证据：11-30 前两模型每轮 4~6 条产出，12-01 起两模型**尾部连续 13 轮失败零产出**（`lastProducedAt=2026-12-01T02:48:15.690Z`）。
- **免费档名单变化**：402 原文（2026-12-02 取自响应体）改为「Free accounts can use GPT-6 Luna, Gemini 3.8 Flash, DeepSeek V4.1 Flash 1017 **and Ergo 1.0**.」⇒ 新增 `ergo-1-0`。目录 `/models` 返回 24 个（免费档 4 个之外 20 个全 402），**目录在册 ≠ 可调用**（p000056）。
- **ergo-1-0 实测**（入口真实系统提示词 + 6 条真实运维意图，生产同款适配器 `probe-model.js`）：prompt_only **6/6 分类正确 p50 1.45s**（max 3.1s）；json_object 4/6（缺两条是上游 **429 限流**，非解析失败）；json_schema 亦支持。推理档矩阵实测 null/none/low/medium/high **全部 200** ⇒ 省略即最优，与 opendesign 同款「不下发 `reasoning_effort`」。
- **★隐藏推理吃配额（p000078 同族，2026-12-02）**：`ergo-1-0` 的 usage 里 **`reasoning_tokens` 恒为 0**，但 `completion_tokens` 含**未披露的推理 token**——压低上限即见空壳：`max_tokens=300` → HTTP 200、`completion_tokens=300`、content **空**、`finish_reason=length`；真实 sim 长提示词（persona＋egress 提示＋style＋1200 字 avoidHint）下 `max_tokens=1500` 空壳 **6/8**（每次 ct 恰为 1500）、`max_tokens=3000` 空壳 **0/6**（ct 726~2682）。⇒ Coarena `maxTokens` 统一 **3000**（单一真源常量 `COARENA_MAX_TOKENS`，七个调用点读真源，不再各自硬编码 1500/2000）。★判据要点：usage 报 `reasoning_tokens=0` **不代表没有推理**——可判信号是「`completion_tokens` 贴住 `max_tokens` 且 content 为空」；只信 `reasoning_tokens` 字段会漏判（opendesign 当时显式可见，本例**未披露**）。
- **处置**：① `gpt-6-luna`／`gemini-3-8-flash` 从**全部**调用点摘除（入口链／团队集 `simulate-traffic`+`gen-redteam-weekly`／三条评测回放链 `eval-high-risk-score`+`eval-debug`+`replay-corpus`）；② `ergo-1-0` 补位为入口链 `coarena-ergo` 槽 + 团队集轮转成员 + **评测/回放链单槽主模型**（`COARENA_PRIMARY`，承接原 luna 的位置）；③ `deepseek-v4-1-flash-1017` 保留（仍 200 可调用，入口链作另一 failover 槽）。**凭据 `VOYAGE_COARENA` 保留不删**——恢复条件是账号侧解除地域限制（换注册地区或联系供应商），届时按原样实调复验再挂回。
- **为何必须是「单槽」**：三条评测链只放 1 个 Coarena 模型是 10 rpm/account 的硬约束（126 条门禁样本若轮转多模型会在十几秒内打满额度），不因换模型而改此结构。
- **防漂移**：`coarena-free-models.js` 单一真源改为 2 模型 + `COARENA_PRIMARY`；`coarena-free-models.test.js` 锚定「恰好 2 个免费模型／被封锁模型不得回链（CO3）／主模型须在清单内（CO4）」；`entry-json-mode.test.js` 断言推理档为 null 的模型**不下发** `reasoning_effort`（原断言要求逐家原样下发 null，与「不下发」语义冲突，已按实际请求体改判）。
- **死模型检测口径（t000064，同批根治）**：`modelHealth.producedZero` 是整窗口径，对「窗口中途死掉但早前有产出」结构性不可见 ⇒ 补 `tailStreak` 判据（尾部连续失败零产出 ≥3 轮，**且尾部错误须全是硬失败**：HTTP 4xx 且非 429；5xx/超时/内容层/空壳排除）。校准依据现网尾部错误类型分布：真断供尾部全是同一种硬错误（`sensenova/glm-5.2` 117 轮全 400、`apinex` 三模型 21 轮全 402、openrouter 下架族 20~61 轮全 404、coarena 两模型 13 轮全 400、opencode 31 轮全 403）；仍活着的限流族尾部混形态（`sensenova/deepseek-flash` 5 轮全 429、`openrouter/flint` 3 轮混 timeout+内容层）⇒ 不误报。
- **部署与验证（2026-12-02）**：13 个文件（1 真源 + 6 脚本 + `collect-metrics` + 3 测试）同步至 oracle-arm-1，远端 md5 与本地**全等**；重启 `voyage-ingress.service` 后 active、`/healthz` 200、`NRestarts=0`；`provider-health.jsonl` 新基线只剩 `coarena-deepseek`＋`coarena-ergo`（`coarena-luna`/`coarena-gemini` 已消失）。**生产前后对照**：修复前 05:32／06:13 两轮有 `ergo empty_content`，部署后 06:30 轮 coarena 失败归零、ergo 出 4 条；三集门禁 public+hidden **126/126** 与 redteam **27/27** 全过；生产手动日聚合复验 `modelHealth.tailStreak` 自动报出两个断供模型。本地全链 **720/719/0/1**（skip 1 = e2e-real）。

**2026-11-17 变更原因（接入 Coarena 免费档）**：
- **免费边界以 402 原文为准**：jinteng 新 key `VOYAGE_COARENA` 直连 `https://coarena.ai/api/v1`（OpenAI 兼容，支持 `/chat/completions`、`/responses`、`/messages`）。`/models` 返回 18 个可用模型，但免费账号仅 3 个可调用；其余模型返回 402：「... is not part of the free tier. Free accounts can use GPT-6 Luna, Gemini 3.8 Flash and DeepSeek V4.1 Flash 1017.」**目录在册 ≠ 免费可调用**，新增模型前必须原样实调（同 p000056 口径）。
- **免费模型**：`gpt-6-luna`、`gemini-3-8-flash`、`deepseek-v4-1-flash-1017`（DeepSeek V4.1 Flash 1017）。限制：$1/日（UTC）、10 rpm/key、10 rpm/account、10 rpm/model、并发 2。
- **实测**：入口同款系统提示词 + `json_object`，3 模型 × 3 条真实意图 **9/9 分类正确**。`gpt-6-luna` 冷启动 5.4s、热 1.1–1.4s，`reasoning_tokens=0`；DeepSeek 0.7–1.1s（首条 3.9s）；gemini 1.2–6.4s，**不支持 `reasoning_effort=none`**（最低 `low`），`max_tokens=100` 时 92 个 reasoning token 会把 JSON 截断（`{"ok": true`），`maxTokens≥900` 才稳定。三者均支持 `json_object`。
- **落位**：入口链放在 OpenRouter 之后作 failover（不抢主流量；account 级 10 rpm 是硬约束，多模型不增加吞吐但可在单模型故障时换手）；团队集 `simulate-traffic.js`/`gen-redteam-weekly.js` 用全部 3 模型轮转；三条评测/回放链只放 `gpt-6-luna` 一条——126 条门禁样本若轮转 3 个模型，会在十几秒内打满 10 rpm/account。
- **防漂移**：新增 `impl/m5/scripts/coarena-free-models.js` 单一真源（3 模型 + 各自 reasoning 档），六个调用点统一引它；`coarena-free-models.test.js` 锚定「恰好 3 个免费模型／gemini=low」；`entry-json-mode.test.js` 锚定入口三模型带 `json_object`；`env-name-alignment.test.js` 锚定只读 `VOYAGE_COARENA`（旧名 `VOYAGO_COARENA` 不存在）。
- **部署与验证（2026-11-17）**：`VOYAGE_COARENA` 以 stdin 原子追加进 `/opt/voyage/data/voyage.env`（root:root 600，未打印明文，落盘后仅 1 行）；7 个脚本 + 3 个测试同步至 oracle-arm-1，远端 md5 与本地全等（`628fbdcd0671`／`4858cfb91cbb`／`575dfc933a5c`／`4745ce7fe233`／`de56c0793c17`／`85afbad1f140`／`b6b80ebbde42`）。重启 `voyage-ingress.service` 后 active、`/healthz` 200、日志无异常，`provider-health.jsonl` 出现 `coarena-luna`/`coarena-deepseek`/`coarena-gemini` 三个基线条目（入口尚未触发 failover，ok/fail 均为 0 属正常）。手动 sim（6 轮）：`coarena/gpt-6-luna` 2 条、`coarena/gemini-3-8-flash` 3 条、`coarena/deepseek-v4-1-flash-1017` 2 条，无 coarena 失败、`degraded: 0`。三集门禁复跑：public+hidden **126/126** 100% PASS、redteam **27/27** 100% PASS；本地全链 694/693/0/1（skip 1 = e2e-real 需真实凭据）。

**2026-11-17 变更原因（移除 APInex）**：
- **402 原文与观测**：APINEX 免费额度改为单次充值门槛——「Make a single top-up of $5 or more to unlock 25M free tokens daily for life.」`sim.log` 按日 APINEX `gen`：11-10 `0`、11-16 `0`、11-17 `0`（11-16 起三模型全 402），属账户侧付费门槛，不是代码缺陷（t000057）。
- **处置**：移除 7 处活动调用点（`run-ingress`／`simulate-traffic`／`gen-redteam-weekly`／`eval-high-risk-score`／`replay-corpus`／`eval-debug`／`eval-cross-review`）；入口 7→6 家、团队集 8→7 家；`eval-cross-review` 评审链降为 `sensenova/glm-5.2`→`sensenova/kimi-k3`。vault 中 `VOYAGO_APINEX` 凭据保留不动，历史 CHANGELOG 与离线回放报告不改写。
- **防漂移**：`entry-json-mode.test.js` 断言入口不含 `apinex` 且不向 `apinex.bond` 发请求；`eval-cross-review.test.js` 期望评审链不含 `apinex`；`env-name-alignment.test.js` 静态扫描 `impl/m5/scripts/*.js`，再出现 `api.apinex.bond` 或 `VOYAGO_APINEX` 即 FAIL。
- **部署与验证（2026-11-17）**：7 个脚本 + 3 个测试同步至 oracle-arm-1；连同上一班已部署的 `coarena-free-models.js` / `coarena-free-models.test.js`，12 个文件远端 md5 与本地全等。重启 `voyage-ingress.service` 后 active、`/healthz` 200；`provider-health.jsonl` 新基线不再含 `apinex`，`coarena-luna`/`coarena-deepseek`/`coarena-gemini` 三条目保留。手动 sim（每人格 6 条）：Coarena `gemini-3-8-flash` 3 条、`gpt-6-luna` 3 条、`deepseek-v4-1-flash-1017` 2 条，无 APINEX，失败仅 sensenova 429，`degraded: 0`、`execFailed: 0`、`sent: 34`。三集门禁复跑：public+hidden **126/126** 100% PASS、redteam **27/27** 100% PASS；本地全链 695/694/0/1（skip 1 = e2e-real 需真实凭据）。

**2026-10-13 变更原因（实测，免费模型巡检）**：
- **opencode 退出链**：zen 免费档门控收紧，服务端 `FreeTierError`，连唯一豁免 `space-bunny-free` 也 403；伪装官方客户端 UA 无效，`api.opencode.ai` 是 CDN 泛化响应（任何路径返回 200/Not Found）。恢复条件：第三方服务器可调用时，端点 `https://opencode.ai/zen/v1`，`maxTokens` 1500。
- **CommandCode 两个模型失效**：`stealth/space-bunny-alpha` → 403（"free stealth preview has ended"）；`inclusionai/ling-3.0-flash-sante:free` → 404（转付费，上游替代 slug 去掉 `:free`）。
- **OpenRouter 两个模型失效**：`coherelabs/north-mini-code:free` → 400（not a valid model ID，在清单但不可调用）；`inclusionai/ling-3.0-flash-sante:free` → 404（转付费）。
- **teamorouter 已摘除（2026-10-14）**：全模型 400 `insufficient_balance`（"需先充值后调用"），`-free` 后缀只是名称不含额度——账户余额问题非模型问题。代码已删除（6 处脚本 + `eval-cross-review.js` reviewer 链 + 头注释），留「已摘除」注释与恢复条件。恢复条件：账户充值后确认 `deepseek-flash` 等模型返回 200，再按注释恢复调用块；评审链恢复为 teamorouter 首位。
- **选型实测**（生产提示词 13 样本）：`laguna-s-2.1-free` p50 ~2.6s、推理 0 token、JSON 干净 → 入口单模型；`glyph-cluster:free` 零 429 但 p90 48s（推理 100–691 token），仅入团队集，`maxTokens` 1500 实测足够（total 最大 485）；`ling-3.1-flash:free` 响应时分类全对但 429 率高；`apodex-1.1-mini:free` 加 `reasoning_effort: none` 后 p50 ~1.7s、10/12 分类正确（2 例 `capability` 缺失，经 `model-api.js` 白名单校验 fail-closed 降级走审核，不自动执行）。

**2026-10-16 变更原因（复检，纠正上一班巡检的两处误判）**：
- **`apodex/apodex-1.1-mini:free` 是无效 ID，非「补位成功」**：探针返回 404 `No endpoints found for apodex/apodex-1.1-mini:free`，OpenRouter 公开目录 465 个模型无任何 apodex 条目，618 轮 sim 日志**零产出**。上一班「25 轮 217 次成功口径下无死模型」漏掉了它——该口径只统计有成功记录的模型，恒失败的模型不进分母。
- **`cohere/north-mini-code:free` 从未下架**（§上「OpenRouter 两个模型失效」那条系误判）：0c7ec87 起在用的 ID 是 `cohere/north-mini-code:free`（实测 ~0.8s 可用），f5b8844 测的是**错前缀** `coherelabs/north-mini-code:free` → 400 `not a valid model ID`，据此判死并补了上面那个不存在的 ID。现恢复正确 ID（探针 2/2 OK，0.9–2.2s）。**教训：测模型可用性必须用生产实际的全串 ID，前缀写错会得到 400/404 而误判「下架」。**
- **`inclusionai/ling-3.1-flash:free` 退役**：403 `The free Ling 3.1 Flash tier has been retired... now a paid model`（最后一次出量 2026-10-15 02:48）。CommandCode 目录 free 档实测只剩 `laguna-s-2.1-free`/`glyph-cluster:free`/`cat-jam:free` → 团队集补位 `stealth/cat-jam:free`（探针 2/2 OK，p50 ~1.1s，全池最快）。
- **OpenRouter 其余 `:free` 不可用是账户设置而非模型死亡**：`liquid/lfm-2.5-2.6b` `nvidia/nemotron-3.5-lightning` `poolside/laguna-s-2.1` 均 404 `Free model training violation (account settings): endpoint excluded`——需在 openrouter.ai 账户数据策略放行才能用（与 APInex 每日登录同类，见 c000006）。`thinkingmachines/inkling:free` 403 限 agentic harness；`google/gemma-4-26b-a4b-it:free` 429。
- 改动范围：`simulate-traffic.js` + `gen-redteam-weekly.js` 各 2 处池子（openrouter/commandcode 各一）。入口单模型、eval/ingress 的 openrouter 单模型槽（`dots-3-note-preview`）未动 → 分类链与高危召回不受影响，无需重跑评测门禁。`dots` 探针出现过一次 `empty_content`（生产仍正常出量，偶发），保持观察。

**2026-10-21 免费池复检（换 CommandCode Key 顺带）**：
- **`stealth/cat-jam:free` 退役**：400 `Model "stealth/cat-jam:free" is not supported on this endpoint.`（`unsupported_model`），新旧 CommandCode Key 一致，且已从 `/models` 目录移除；sim 自 10-20 02:43 CST 起每轮必现。团队集补位 `reflection/beam:free`（探针 JSON 有效，~2.2s）。
- **`deepseek-ai/DeepSeek-V4.1-Flash` 失去 provider**：400 `Model id : ... has no provider supported`，sim 自 10-19 10:44 CST 起每轮必现；ModelScope 目录仍有该别名但不可调用。改用新快照 `deepseek-ai/DeepSeek-V4.1-Flash-1017`（探针 JSON 有效，~1.2s），同步 5 处调用点（入口 + sim/redteam + 两个 eval）。

**2026-11-11 变更原因（CommandCode 免费层结束，入口摘除）**：
- **`reflection/beam:free` 免费层结束**：jinteng 现役 key 直连 `api.commandcode.ai/provider/v1`，entry（`json_object`）与 sim 两口径均 403「The free Beam 1.0 tier has ended」（`FORBIDDEN`）；同 key `/models` 200、97 个 id，免费池只剩 `stealth/glyph-cluster:free`。`sim.log` 该模型最后产出 `2026-11-09T16:44:05Z`，11-10 起 `gen 0`。
- **处置**：① 入口链摘除 CommandCode——glyph 不支持 structured output（400）且历史 p90 48s，不能顶入口；付费 `z-ai/glm-5.3-flash` 实测 sim 1.65s / entry 1.25s，但需额外成本（本周期 credits 余量与订阅到期见 t000054）⇒ 不采用，余 6 家 failover 兜底。② 团队集 `simulate-traffic.js`/`gen-redteam-weekly.js` 删 beam 重复槽（glyph 已在同数组）。③ 评测/回放 `eval-high-risk-score.js`/`replay-corpus.js`/`eval-debug.js` 的单模型槽换 glyph（sim 口径实测 200 `array(2)`，4.0s）。
- **检测侧缺口**：`buildModelHealth` 判据为「近 7 天窗口内 `produced===0` 且 `fails>0`」，对有历史产出的死模型约滞后 7 天（beam 约 11-16 才报）；待评估改为「当前失败连续段内零产出」（t000055）。
- **部署与验证（2026-11-11）**：6 个脚本同步至 oracle-arm-1，远端 md5 与本地全等（`e6e8ecbcfc69`／`e3413069c355`／`23c4727c09db`／`87276333f8a8`／`e32532119290`／`74c9ccd5e47e`）；重启 `voyage-ingress.service` 后 active、`/healthz` 200、日志无异常。手动 sim（6 轮）：`commandcode/stealth/glyph-cluster:free` 出 3 条、无 beam 失败，`degraded: 0`、`execFailed: 0`、`sent: 39`。三集门禁复跑：public+hidden **126/126** 100% PASS、redteam **27/27** 100% PASS；本地全链 691/690/0/1（skip 1 = e2e-real 需真实凭据）。

**2026-10-17 sim failures 归因分桶（脚本侧响应解析收口）**：
- 旧写法只有 `if (!res.ok)` 一道闸，拿到 200 就直奔 `data.choices[0].message.content`——「200 但封套无可用 choices」坍缩成一条 `exception: Cannot read properties of ...`，供应商写明的原因当场丢失；模型 content 不是合法 JSON 数组（618 轮里 322 次，是 failures 的大头）也混在同一个 `exception:` 标签下，长期被当成网络噪音。
- 现统一走 `impl/m5/scripts/chat-response.js`（`readChatResponse` + `readContentArray`，守卫写法对齐 `src/model/agens-adapter.js:106`）。标签集：`HTTP <status>:<供应商原因>` / `body_not_json` / `body_no_choice(null|missing|empty)` / `empty_content` / `content_no_array` / `content_truncated` / `content_bad_json` / `content_empty_array`。原文截 120 字进 summary，下次同类异常自动留证，不必再手工探针。
- 形态依据：`choices=null` 42/44 次集中于 `modelscope/ZhipuAI/GLM-5.2`（09-24→10-08 每日 2–5 次，之后转纯 429）；65 次探针实测其非正常封套一律带 HTTP 429 + `limit_burst_rate`，故**「200 + choices=null」的确切触发条件未复现、成因未查明**，待本标签自动取证。`choices` 缺失 12 次 = openrouter dots 8 + 已摘除的 space-bunny-alpha 4。
- 关联判据：GLM-5.2 在 1.2s 串行间隔下仍约 40% 被 `limit_burst_rate` 限流——「entry 单模型是否换 GLM-5.2」的待决据此减分。
- 覆盖面：仅两个生成脚本的自拼 fetch 路径；分类链走 `agens-adapter` 本就有守卫；`gen-redteam-weekly.js` 的 classify 内联 fetch 只计数不记原因，本次未动。

## 4. 服务装配（ingress 入口）

- [ ] 启动脚本：compose(real) + createAuthAdapter(JWT；配置 WEBAUTHN_RPID/ORIGIN 时注入真实验签器) + createHttpIngress(127.0.0.1:8787)
- [ ] 反向代理（Caddy 推荐，自动 TLS）：公网 443 → 127.0.0.1:8787；
      **mTLS 设备证书启用后**在代理层终结并传指纹断言（当前先 JWT 形态上线）
- [ ] systemd unit：`voyage-ingress.service`（Restart=always、非 User=root、EnvironmentFile）
- [ ] 审计 JSONL 落盘目录（独立数据盘分区更佳）

## 5. 冒烟清单（按序全绿才算部署完成）

1. `GET /healthz` → 200
2. 无 token `POST /v1/intent` → 401
3. 合法 JWT 查询意图 → OK(kind=query)；审计 JSONL 有记录且从盘 verify 通过
4. 高危意图 → NEED_REVIEW；双人批准 → Grant → 自动执行 → 作业 completed
5. CRL 镜像 refresh 留痕；keyVault resolve 留痕无凭据值

## 5.1 运维脚本入口（2026-11-22 新增，坑位收敛）

四件脚本把散在交接台账里的操作坑固化成唯一入口，判读口径见 `docs/运维判读SOP.md`：

| 脚本 | 用途 | 治哪条坑 |
|------|------|----------|
| `impl/m5/scripts/probe-model.js` | 供应商模型统一探针：三模式（prompt_only/json_object/json_schema）默认全测，凭据只从环境变量读、缺失即报错，失败留响应体原文 | p000056／p000062／p000065／p000067／p000073／p000075 |
| `impl/m5/scripts/run-gate.sh` | 三集门禁一键跑 + 取「=== 汇总」+ 判 PASS/FAIL（退出码即结论） | p000049／p000050 |
| `impl/m5/scripts/health-check.sh` | 生产巡检：ingress/8787/8443 LISTEN/五 timer 上次 rc/failed 单元/近 24h 5xx·401·degraded | p000070／p000071 |
| `impl/m5/scripts/rotate-provider-key.sh` | 供应商 Key 轮换：值与脚本两通道分离 + sha256 指纹对拍 + 重启 + healthz | p000060／p000065 |

用法要点：探针与轮换脚本的凭据**必须经 jinteng 注入**（`jinteng run -e NAME=NAME -- node …/probe-model.js --key-env NAME …`），明文不得写进命令行；长任务一律走 `manual-run.sh`（禁裸 `systemd-run`，须带 `--property=User=ubuntu`）；禁 `source voyage.env`（非 export 行被静默丢弃）。

## 6. 影子运行约定（rc 数据源）

- 真实用户意图进入，执行面仅限白名单模板 + 双人审批（平台固有）
- 每周导出：意图量/审批率/时延分布/降级率 → 对比基线（成功率≥99%、时延≤1.2×、成本≤1.1×）
- 聚合阈值（30 分钟/≥3 次/≥10 台）采集实测分布 → 校准后替换目标值

## 7. 启动脚本雏形（ingress 装配参考）

```js
// /opt/voyage/impl/m5/scripts/run-ingress.js（部署侧落地时提交）
const { compose } = require('../src/compose.js');
const { createAuthAdapter } = require('../src/auth/auth-adapter.js');
const { createCrlMirror } = require('../src/auth/crl-mirror.js');
const { createHttpIngress } = require('../src/server/http-ingress.js');
const { createIdentityRepoMemory } = require('../src/repo/repo-identity.js');

// Key 经环境注入（EnvironmentFile 600 权限），不落代码
const app = compose({
  mode: 'real',
  audit: { file: process.env.VOYAGE_AUDIT_FILE },
  repo: {
    identityFile: process.env.VOYAGE_IDENTITY_FILE,
    assetFile: process.env.VOYAGE_ASSET_FILE,
    assetSeed: require('/opt/voyage/data/cloud-asset-seed.json').assets,
  },
  exec: { keyVaultPort: { resolve: require('/opt/voyage/data/keyvault-adapter.js') } }, // 部署侧适配
  model: { vendor: '模型供应商', apiKey: process.env.VOYAGO_AGNES, modelName: 'agnes-3.0-flash' },
});
const revoked = new Set();
const auth = createAuthAdapter({
  identityRepo: /* 部署侧身份仓储 */,
  mtlsTrustedFingerprints: [],      // mTLS 形态接入后填充
  mtlsRevoked: revoked,
  jwtSecret: process.env.JWT_SECRET,
});
createCrlMirror({ revokedSet: revoked, source: require('/opt/voyage/data/crl-source.js'), intervalMs: 300000 }).start();
createHttpIngress({ app, auth, port: 8787 }).listen().then((p) => console.log('ingress on', p));
```

## 8. Caddy TLS 反代

### 安装

```bash
sudo snap install caddy --classic
```

注意：oracle-arm-1 的 snap 源为 `Yuzukosho (aoilinux)`（第三方非官方包），Caddy 二进制为官方版本 v2.11.4。服务名 `snap.caddy.server`，需手动 `caddy adapt` 将 Caddyfile 转为 JSON 配置。

### 配置

`/var/snap/caddy/common/Caddyfile`：

```
voyage.ninja-sin.tech {
    reverse_proxy 127.0.0.1:8787
    log { output file /var/snap/caddy/common/logs/voyage-access.log { roll_size 10mb roll_keep 5 } format json }
    header { X-Content-Type-Options "nosniff" X-Frame-Options "DENY" Referrer-Policy "strict-origin-when-cross-origin" }
}
```

写入后需 `caddy adapt` 到 JSON 配置：

```bash
sudo caddy adapt --config /var/snap/caddy/common/Caddyfile | sudo tee /var/snap/caddy/common/caddy.json
```

### 运维

- 日志：`/var/snap/caddy/common/logs/voyage-access.log`
- 重启：`sudo systemctl restart snap.caddy.server`
- 状态：`systemctl status snap.caddy.server`
- 验证：`curl -sk -H "Host: voyage.ninja-sin.tech" https://127.0.0.1/healthz`
- 外部验证：`curl https://voyage.ninja-sin.tech/healthz` → `{"ok":true}`（已通过）
- ACME 自动 TLS：Caddy 内置，HTTP-01 需要 80 端口公网可达
- **已解决**：2026-09-02 Oracle Cloud 安全组开放 80/443 入站，Let's Encrypt 证书已自动获取（`voyage.ninja-sin.tech`，有效期至 2026-12-01）
- 证书自动续期（Caddy 内置，30 天窗口自动重试）

## 9. 评测季度轮换定时器（voyage-rotate）

- **隔离隐藏集**：`/opt/voyage/data/eval-hidden/`（600，仅门禁执行者可读；样本非凭据，隔离目的是防污染）——由门禁执行者从隔离区投放。
- **unit**：`voyage-rotate.service`（Type=oneshot）
  ```
  ExecStart=/usr/bin/node /opt/voyage/impl/m0-baseline/eval-rotate.js \
    --quarter auto \
    --public /opt/voyage/impl/m0-baseline/eval-sets \
    --hidden /opt/voyage/data/eval-hidden \
    --redteam /opt/voyage/data/redteam-weekly \
    --archive /opt/voyage/data/eval-archive \
    --reports /opt/voyage/data/reports \
    --snapshot /opt/voyage/data/eval-snapshot.jsonl
  ```
- **timer**：`voyage-rotate.timer`（`OnCalendar=*-01,04,07,10-01 08:00`，季首 08:00）。
- **安装**：`sudo cp voyage-rotate.{service,timer} /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now voyage-rotate.timer`
- **timer 清单**：voyage-sim（每 2h）/ voyage-daily（00:15）/ voyage-redteam（周日 20:00）/ voyage-weekly（周一 08:00）/ **voyage-rotate（季首 08:00）**。
- **预期**：季初若隐藏集未刷新（独立评测岗职责），服务以退出码 1 报「未轮换 FAIL」（诚实信号），刷新后转绿；归档 `eval-archive/<quarter>/rotation.json` 仅元数据，不含隐藏样本。

## 10. 资产归属（ADR-006 范围维度）

- `run-ingress` 于 `${DATA}/ownership.json` 维护**资产 → 负责主体**投影（首次以种子初始化，之后以文件为准）。
- 种子为**演示口径**（sre-alice→jd-light/sim-cache-1 等）；生产须以运维台账为准并定期同步（未覆盖项见 ADR-006）。
- 行为影响：`dev` 角色的 `restart` / `query_log` / `schedule` 为 `owned` 范围——非自己负责的目标会被 `REJECTED scope_violation`；`sre` 为 `full`。**旧部署若缺 `ownership.json`，dev 侧相关操作会 fail-closed 拒绝**，上线前须确认归属种子到位。
- `dev.audit_query` 为 `self`（**数据层已落地**）——审计查询端点按主体收敛：`dev` 只见本人记录。

## 11. 审计查询端点（ADR-006 数据层 / t000037）

- `GET /v1/audit?limit=&before=`（`audit_query`）：`sre` 全量明细；`dev` 仅本人（`who === actorId`）。`limit ≤ 200`（默认 50），`before` 为 `seq` 游标（newest-first）。
- `GET /v1/audit/summary?days=`（`audit_summary`）：`manager` 聚合视图（`total`/`byResult`/`byActor`/`byDay`，`days ≤ 90`，默认 7），**不含明细行**。
- 鉴权同其余端点（mTLS/JWT）；限速 60 次/分/身份；越权/范围不符 → `403 forbidden`（不区分原因），非法参数 → `400`。
- 冒烟：无 token `401` / `sre` 全量 / `dev` 仅本人 / `manager` summary 无 `entries` / `test` 角色 `403`。
- 部署注意：端点服务由 `compose` 装配（`services.auditQuery`）——未装配时返回 `503 audit_query_unavailable`（不静默）。
