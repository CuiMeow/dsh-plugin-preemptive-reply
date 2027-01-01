# dsh-plugin-preemptive-reply

为 **DeepSeek Harness（dsh）** 提供“实时预判 + 预知未来抢答”的插件。

在聊天输入框打字时，插件会带防抖地把草稿交给**判断模型**：如果草稿完整且属于简单问题（问候、试问、玩梗等），就用**快速输出模型**在后台静默生成回答并缓存在内存中。停止输入达到设定的**自动显示回答停顿时间**（默认 1500ms）后，回答会自动写入会话并显示；之后按下 Enter，再把提问追加到回答下方，且**不启动常规模型回复循环**。

> **提示：总开关默认关闭。开启期间草稿会被发送给模型，即使最终没有发送，也会消耗 token / 占用速率限制。需要玩梗或演示时再在设置里打开。**

```text
用户输入草稿（停止输入达到 debounceMs 开始预判）
   │
   ├─ 草稿 ≤60 字 → 判断模型返回 {"isComplete":boolean,"isSimple":boolean}
   │     ├─ 完整且简单 → 快速输出模型生成纯文本回答
   │     └─ 未完成 / 复杂 / 失败 → 不缓存
   └─ 草稿超过 60 字 → 直接判复杂，不调用任何模型
         │
         └─ 停止输入达到 revealDelayMs
               ├─ 已缓存 → 立即写入 Assistant 回答（完整 turn）──────► 显示在上方
               ├─ 还在生成 → 生成完成后立刻显示
               └─ 未命中 → 不显示，Enter 仍走原生发送

之后用户按 Enter（回答已显示、且草稿仍是生成回答时的那句）
   ├─ 有待发送回答 → 追加 User 提问 ──────────────────────────────► 显示在下方
   │                  └─ 不启动 dsh 的模型回复循环
   ├─ 草稿已改成别的问题 → 旧回答保留在会话里，待发送标记作废；
   │                  新草稿可以重新预判并抢先回答（如“现在几点了”“天气如何”），
   │                  Enter 走原生发送或新回答的匹配流程
   └─ 没有待发送回答 → 回退到 dsh 原生发送与模型回复流程
```

最终视觉顺序是 **“AI 回答在上、用户提问在下”**。

---

## 功能特性

- **仅监听 DSH 聊天输入框**：基于会话级输入状态与 `AbortController`，不监听、不读取其它程序。
- **IME 拼音保护**：拼音未上屏不预判；候选确认的 Enter 不会被当成发送。
- **防抖与取消**：默认停止输入 300ms 后开始预判；继续输入、删除内容或切换关闭会立刻中止上一轮请求。
- **双模型判断与生成**：判断模型判断草稿是否完整且简单，快速输出模型生成纯文本回答；两者都从 dsh 已注册模型目录下拉选择，留空即跟随默认模型；**没有 API Endpoint / API Key 输入项**。
- **问题类型全部交给判断模型**：代码里不再列举“你好”“现在几点”“天气如何”“讲个笑话”等简单问题；所有 ≤60 字草稿都先过判断模型，由它返回是否完整、是否简单。
- **长度硬门槛**：草稿超过 60 字直接判为复杂，不调用判断模型，也不预判。
- **路由提示词说明简单问题类型**：在判断模型的提示词里用示例列出寒暄、玩梗、身份、时间、天气等属于简单问题；多条内容、多个问号、操作指令（简述 / 证明 / 推导 / 解释 / 帮我写）或顺带提及“预测未来”判为复杂。
- **净化回答**：后台请求固定 `tools: []`，优先选用模型支持的最低推理档位，响应只保留文本块并清洗 `<think>` 等标签；意外返回工具调用块时整次预判作废。
- **自动显示回答**：`revealDelayMs` 可调（默认 1500ms，范围 300–10000ms，设置页滑条实时生效）。
- **先答后问**：回答先写成一个完整合法的 turn（`turn/start → step/start → assistant/message → step/end → turn/end`）；按 Enter 时再追加一条独立的 `user/message` 提问。不调用 `agent.followup()`/`steer()`/`inject()`。
- **回答只绑定生成它的那句草稿**：回答显示后如果用户把草稿改成新的问题（例如看到预言回答后改问“现在几点了”“天气如何”试探），旧回答保留在会话中，待发送标记立即作废，新草稿照常预判并在停顿后自动显示回答；按 Enter 时只有与草稿匹配的回答才追加提问，否则回退原生发送。
- **会话设定：全能 AI 通过计算预测未来**：默认快速提示词把“预测未来”写成人设设定——你是全能的 AI，能通过计算与推演预测未来，回答玩梗问题时肯定、自信、俏皮，被追问原因时也按同一设定回应，不解释实现细节。默认提示词不含“插件 / 抢答 / 预设台词 / 提前生成”之类的机制措辞。
- **设定延续**：Host 会在回答显示后的下一次普通模型回合注入一条合成的 `user/message`（`source.kind = 'conversation-setting'`、`form: 'notice'`，摘要为“会话设定：保持前文回答风格”），内容以“[会话设定]”口吻说明之前的回答遵循同一人设；同一会话后续的快速回答系统提示词里也会附带同样的设定说明，换了模型也能接住话。
- **本机时间上下文**：草稿询问时间 / 日期时，快速回答的系统提示词会附带 Host 的本机时间（`YYYY-MM-DD HH:mm` + 星期），避免编造；天气、新闻等实时数据无法获取时要求如实说明。
- **平滑降级**：回答显示前按 Enter 直接走原生发送；会话忙碌时不拦截。
- **原生风格设置面板**：注册到 `settings.section`，使用 `--dsw-alias-*` 主题令牌；输入框不显示任何状态提示或徽章。

---

## 判断模型与简单问题

[src/core.ts](src/core.ts) 不再保存任何“简单问题清单”正则。草稿 ≤ 60 字时一律调用判断模型，只返回 `{"isComplete":boolean,"isSimple":boolean}`；超过 60 字直接按复杂处理，不调用模型。

判断模型的提示词里用示例说明哪些属于简单问题（你好、讲个笑话、你能预知未来吗、现在是几点、今天星期几、天气如何、你是谁），并规定多条内容、多个问号、操作指令、顺带提及“预测未来”等判为复杂。

| 判断结果 | Host 状态 | 是否调用快速输出模型 | 是否缓存 | 是否自动显示 |
|---|---|---|---|---|
| `isComplete=false` | `incomplete` | 否 | 否 | 否 |
| `isComplete=true, isSimple=false` | `complex` | 否 | 否 | 否 |
| 草稿 > 60 字 | `complex` | 否 | 否 | 否 |
| 两者都是 `true` | 进入生成 | 是 | 成功即缓存 | 达到 `revealDelayMs` 后显示 |
| JSON 解析失败 / 模型不可用 | `error` | 否 | 否 | 否 |
| 会话忙碌 / 相同草稿已有待发送回答 | `busy` | 否 | 否 | 否 |

判断模型和快速输出模型留空时跟随 DSH 默认模型；每次预判都是不带会话历史的独立调用，判断模型与输出模型各调用一次。

---

## 项目结构

```text
dsh-plugin-preemptive-reply/
├─ package.json                  # 包清单、dsh.bundle / dsh.client 声明、构建脚本
├─ tsconfig.json                 # Host 侧 TypeScript 编译配置
├─ tsconfig.client.json          # Client 侧 TypeScript 类型检查配置
├─ cordis.patch.yml              # 向 DSH 组合插入插件条目
├─ icon.svg                      # 插件图标
├─ locale/
│  ├─ en.json                    # 插件管理页英文元数据
│  └─ zh.json                    # 插件管理页中文元数据
├─ docs/
│  └─ DETAIL.md                  # 插件详情页文档
├─ src/
│  ├─ core.ts                    # 纯逻辑：路由提示词、缓存、时间上下文、回答提示词组装
│  └─ index.ts                   # Host 插件：模型调用、Remote 方法、会话写入、上下文注记
├─ client/
│  ├─ index.tsx                  # 浏览器入口：挂载 Remote、Locale、样式与 Slot
│  ├─ remote.ts                  # 本插件 Remote 的浏览器贡献与调用封装
│  ├─ shared.ts                  # 线协议类型、默认配置副本、草稿归一化
│  ├─ locales.ts                 # 界面中英文字典
│  ├─ composition.ts             # IME composition 跟踪
│  ├─ StatusDock.tsx             # 无界面预判控制器 + Enter/发送按钮拦截
│  ├─ SettingsSection.tsx        # 设置面板
│  ├─ useConfigForm.ts           # ConfigForm 订阅 Hook
│  └─ styles.ts                  # 作用域 CSS（仅使用 dsh 主题变量）
├─ scripts/
│  └─ build-client.mjs           # 用 esbuild 打包为 window.__ModuleLoader__ 格式
├─ lib/                          # 构建产物
│  ├─ index.js
│  ├─ core.js
│  └─ client.js
├─ tests/
│  ├─ core.test.mjs              # 纯逻辑单元测试
│  └─ flow-format.test.mjs       # 会话格式与流程回归测试（真实 Host + DSH 校验器）
├─ README.md
└─ LICENSE
```

---

## 环境要求

- **DeepSeek Harness**：适配版本 `0.2.2-rc.5`。
- **Node.js**：构建时 `>= 22`。
- **运行依赖**：除 DSH 随包模块（`@deepseek-ai/cordis`、`@deepseek-ai/dsh-llm`、`@deepseek-ai/dsh-typert-protocol`、`@deepseek-ai/schemastery`，同时声明在 `peerDependencies` 与 `devDependencies`）外，没有第三方运行时依赖。

---

## 安装与挂载

### 1. 构建（开发目录）

```powershell
cd "<path-to-plugin>"
npm install
npm run check
```

`npm run check` 会依次执行 Host 编译、Client 打包、Client 类型检查和测试。

### 2. 挂载到 dsh

推荐使用 dsh 桌面版/网页版的插件管理器：

1. 打开 **设置 → 插件**（或 Plugins）。
2. 选择 **添加插件 / Add plugin**。
3. 选择本地的插件目录（插件根目录，不是其中的 `src` 或 `lib`）。
4. 重启 dsh（桌面版建议完全退出后重新打开），然后在 **设置 → 预判抢答** 中确认配置面板出现。

也可以使用 dsh 自带的命令行：

```powershell
# --profile 名称按实际使用的 profile 调整
dsh plugin --profile desktop add "<path-to-plugin>"
```

卸载/回滚：

```powershell
dsh plugin --profile desktop remove dsh-plugin-preemptive-reply
```

插件条目由 `cordis.patch.yml` 插入：

```yaml
- insert:
    - id: dsh-plugin-preemptive-reply
      name: dsh-plugin-preemptive-reply
```

### 3. 启用

- 在 **设置 → 插件** 中确认 `dsh-plugin-preemptive-reply` 对应行处于启用状态。
- 打开新的会话；输入框不会显示任何状态提示，预判在后台静默运行。
- 进入 **设置 → 预判抢答** 调整配置。总开关默认关闭，需要玩梗时再打开。

---

## 配置项

所有字段都声明为 `volatile()`，保存在当前 profile 的配置补丁中，修改后无需重启插件。

| 字段 | 默认值 | 说明 |
|---|---|---|
| `enabled` | `false` | 总开关；默认关闭。开启后才会预判与拦截，关闭后不预判、不拦截，也不产生模型调用。 |
| `reverseTiming` | `true` | 先答后问开关；关闭后同时停用预判与倒置。 |
| `revealDelayMs` | `1500` | `300~10000`，最后输入后超过该时间没有新字，就认为问题已定稿并自动显示回答。 |
| `debounceMs` | `300` | `80~2000`，打字停顿后开始预判的延迟。 |
| `routerProvider` / `routerModel` | 空 | 判断模型；留空时跟随 dsh 的默认模型，再退回模型目录中的第一个可用模型。 |
| `outputProvider` / `outputModel` | 空 | 快速输出模型；留空时同样跟随默认模型。 |
| `fastSystemPrompt` | 内置提示词 | 可自定义；留空回退内置提示词。内置提示词包含“全能 AI 通过计算预测未来”的人设设定、试探问题回应规则和实时数据限制。 |
| `hideThinking` | `true` | 请求侧优先选择 `off`/`none`/`disabled`/`minimal` 中模型支持的档位，并清洗回复里的思考标签。 |
| `cacheTtlMs` | `60000` | 内存预判缓存有效期（5~300 秒），仅配置文件可改。 |
| `maxDraftChars` | `2000` | 最大草稿长度（50~4000 字符），仅配置文件可改。 |

**模型列表来源**：Host 侧通过 `ctx.llm.listProviders()` + `ctx.llm.listModels(provider)` 读取实时目录；Client 侧的下拉框复用 dsh 原生的 `ctx.remote.session.modelCatalog()`。插件不保存任何 Endpoint 或 API Key。

---

## 使用与测试

### 1. 基本流程

1. 在 **设置 → 预判抢答** 打开总开关（默认关闭），打开任意会话，在输入框输入 `你能预知未来吗`，**先不要按回车**。
2. 停止输入后，经过 `debounceMs` 开始预判：判断模型认定完整且简单后由快速输出模型生成回答；再经过 `revealDelayMs` 没有新字，回答自动以 Assistant 气泡出现。
3. 按 **Enter**：当前提问以 User 气泡出现在回答下方，输入框被清空，且不触发常规模型回复。
4. 回答出现**之前**按 Enter：不拦截，直接走 dsh 原生发送与模型回复。
5. **不发送、改问别的**：看到回答后如果全选改成 `现在几点了` 或 `天气如何`，旧回答保留；插件立刻作废旧待发送标记，对新草稿重新预判并在停顿后自动显示新回答。旧回答只属于原草稿，不会与新问题错误配对。
6. 回答出现后把草稿改了一点再按 Enter：若文本与原草稿不同，Enter 走原生发送；只有文本仍与原草稿一致（忽略首尾空白和换行差异）时才会把提问追加到回答下方。
7. 清空草稿、添加附件/引用或关闭开关会取消待发送标记，回到原生发送。
8. 刷新或重新打开会话：回答和提问都会从会话轨迹恢复。

### 2. 试探问题

- `现在几点了` / `今天星期几` 同样先过判断模型；快速回答的系统提示词会附带 Host 的本机时间，回答以该时间为准。
- `天气如何` 走判断模型；判为简单后会提前给出回答，但模型没有联网或工具能力，会如实说明无法获取实时天气，不会编造。
- `帮我简述一下 P=NP` 这类复杂问题由判断模型判 `isSimple=false`（或长度超限直接跳过），不会自动显示回答，按 Enter 走原生发送。

### 3. 设定延续

- 默认设定把 AI 描述为“全能的 AI，能通过计算与推演预测未来”。回答显示后，如果用户追问“你为什么能预测未来”，且该追问仍由快速模型提前回答，它的系统提示词会附带同一设定的说明，回答会继续以“通过计算与推演预测未来”的口吻进行，不推翻前文，也不解释机制。
- 如果追问改为普通模型回合（例如较长的问题），Host 会在该回合第一个 step 的 `agent/pre-step` 决策里追加一条合成 `user/message`（`source.kind = 'conversation-setting'`、`form = 'notice'`，摘要“会话设定：保持前文回答风格”），以“[会话设定]”的口吻说明之前的回答遵循同一人设；这条消息会随该 step 持久化进入历史。
- 默认提示词与设定说明中不含“插件 / 抢答 / 预设台词 / 提前生成”等机制措辞，模型看到的是人设与风格一致性要求。

### 4. IME 保护

1. 输入拼音让候选框保持打开：候选框内的 Enter 只确认候选，不触发发送/抢答。
2. 候选上屏后停顿 `debounceMs` 才进入预判；达到 `revealDelayMs` 后回答自动出现；再按一次 Enter（非组合状态）才把提问追加到回答下方。
3. `Shift+Enter` 换行、`Ctrl/Meta/Alt+Enter` 均不拦截。

### 5. 设置面板

- 应显示：总开关、先答后问开关、自动显示回答停顿时间滑条、打字停顿触发延迟滑条、判断模型下拉、快速输出模型下拉、系统提示词文本域、屏蔽思维链开关。
- 切换暗色/亮色主题，控件颜色跟随 dsh 主题令牌变化。

---

## 数据与隐私

1. **默认关闭**：总开关默认关闭，开启后才读取草稿、调用模型；点击关闭后不再读取草稿。
2. **草稿会发给模型**：一旦进入预判，草稿文本会通过 `ctx.llm` 发送给你在 DSH 中配置的模型提供方（路由/生成），即使最后没有发送。插件不另设 Endpoint、Key 或代理。
3. **只监听 DSH 输入框**：不监听其它程序、不安装全局键盘钩子、不打开额外端口。
4. **内存缓存**：尚未显示的草稿与回答只存在于 Host 内存中，TTL 到期或关闭/显示后清除；未触发的草稿不会写入会话或本地日志。
5. **显示后的持久化**：自动显示的回答、随后发送的提问，以及插件注入的上下文注记都会写入会话事件日志（会话恢复、fork、导出遵循 DSH 的策略）。
6. **不执行工具**：后台预生成请求始终 `tools: []`，不会触发终端、文件写入或代码沙盒。

---

## 实现说明与已知限制

### 1. Host 接口

- 服务名：`preemptiveReply`；Remote 方法：`activate`、`predict`、`reveal`、`finishQuestion`、`clearPending`。
- `predict(request, signal)` 的 `signal` 是 Gateway 注入的取消信号，浏览器 `AbortController` 会一路传到 `ctx.llm` 的流式请求。
- 模型调用通过 `ctx.llm.prepareCall()` + `prepared.stream()`，按模型元数据选择最低推理档位。

### 2. 自动显示回答与按 Enter 追加提问

```text
停止输入达到 revealDelayMs（无需 Enter）：
turn/start {turn: 下一个顺序编号}
step/start {turn, step: 1}
assistant/message {turn, step: 1, message: 纯文本 assistant 消息, stream: []}
step/end {turn, step: 1}
turn/end {turn, reason: {kind: 'completed'}}

之后用户按 Enter（草稿与生成回答时的草稿一致）：
user/message {role: 'user', content: 当前草稿, source: {kind:'user'}}   // 独立 surface 消息，不新建 turn
```

- 回答 turn 自动显示时立刻完整闭合，等待 Enter 期间日志始终合法。
- 回答 turn 使用 `turnBoundary.lastTurn + 1`；若会话已有空闲 `ReactLoopAgent`，会同步其内部 `lastTurn`，避免下一次真实对话复用编号。
- 待发送标记只对应生成回答时的草稿文本。`predict`、`reveal` 遇到旧标记指向别的草稿时会丢弃旧标记；`finishQuestion` 会校验文本，不一致时返回 `draft-changed` 并清除标记，客户端回退原生发送。
- 回答显示后继续编辑纯文本不会重新生成已经显示的回答；改成其他问题后会重新预判。
- 回答自动显示后即已作为完整 turn 写入会话，刷新或重启后仍会保留。
- DSH Chat 会在回答 turn 上方显示原生 Turn-process 行；回答节点本身只有纯文本。

### 3. 上下文注记

- 每次回答显示后，Host 在内存中记下该会话“有待注入注记”；下一次普通模型回合（`agent/pre-step` 的第一个 step）把合成的 `user/message` 追加到 step 消息列表末尾，然后清除标记（只注入一次）。
- 注记的 `source` 为 `{kind:'conversation-setting', form:'notice', summary:'会话设定：保持前文回答风格'}`，内容是一段以“[会话设定]”开头的设定说明文本，不含用户草稿。
- 同一 Host 进程内，只要会话出现过预判回答，后续快速回答的系统提示词都会附加同样的设定说明（`composeAnswerSystemPrompt`）。
- 注记只在 Host 内存中记录；Host 重启后，历史中已有的预判回答依靠前文本身的口吻延续，或用户自定义提示词可自行保留类似的人设说明。

### 4. 其他限制

- 只处理纯文本草稿；带附件、引用 chip 或 `/` 开头的命令不参与预判和自动显示。
- 仅在 Session 空闲、当前没有开放 turn 且没有待发送回答时预判/显示回答。
- 路由长度阈值（≤60 字）是固定常量，不提供设置项；超过 60 字的简单问题也不会提前回答。
- 判断模型仍可能把边界问题判错；提示词示例只是降低误判概率。每次预判都需要判断模型 + 输出模型各一次往返。
- 天气、新闻、股价等实时数据无法通过 `tools: []` 的后台请求获取，回答会如实说明。
- `syncIdleAgentTurn` 依赖当前 DSH `0.2.2-rc.5` 的 `ReactLoopAgent.phase` 编译属性；升级 DSH 后需要复查。

---

## 开发与验证

```powershell
cd "<path-to-plugin>"

npm run build:host        # Host 编译
npm run build:client      # 打包浏览器入口
npm run typecheck:client  # 浏览器 TSX 类型检查
npm test                  # 单元测试 + 会话格式与流程回归测试
npm run check             # 以上全部
```

客户端 bundle 只把 `react`、`react/jsx-runtime`、`zod` 保留为外部模块，由 dsh 的浏览器模块表提供。

---

## 许可证

本项目采用 **MIT + NO CLAUDE License（MITNC-1.0）**：保留 MIT 风格的广泛使用权，同时排除 Anthropic、PBC 及其关联方和代表其行事的 Claude 等自动化系统。完整法律文本见 [LICENSE](./LICENSE)；协议正文采用 [the-shop/mitnc](https://github.com/the-shop/mitnc) 的冻结版本 MITNC-1.0，仅将版权人替换为本项目贡献者。

- 除被排除方外，个人和组织可以自由使用、复制、修改、合并、发布、分发、再许可和销售本项目。
- 该协议包含对特定主体的使用排除，属于 **source-available（源码可用）**；GitHub 可能将其显示为 `Other`，它并非 OSI 认证的开源许可证。
- 第三方依赖保留各自许可证；本协议不改变上游依赖的授权条款。
