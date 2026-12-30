# CodeNode

[English](README.md) · [简体中文](README.zh-CN.md)

CodeNode 是一个桌面工作台。打开本地代码仓库，让编程 Agent 查代码、改文件、跑测试。你可以在画布上跟进每一步，再对照文件差异和测试输出决定是否接受改动。

![代码审查画布：左侧确定范围，中间并行检查实现、测试和边界，右侧汇总意见](docs/screenshots/code-review-workbench.png)

*2026-11-28 实拍。沿连线从左向右读：确定本次审查范围，分别核对实现逻辑、测试覆盖和边界条件，最后汇总审查意见。* [打开示例工作流](docs/examples/code-review.cnode)

## 为什么使用 CodeNode

假设用户报告“工程保存后，重启就打不开”。修复可能涉及保存和加载两处代码。你需要知道 Agent 查到了哪一步、最后改了哪些文件，以及它有没有实际跑过重开工程的测试。

- **看进度。** 画布显示任务的先后关系，目标总览列出阻塞项和需要你复核的步骤。
- **核对改动。** 在对话里展开文件差异和工具结果，检查改的是哪几行、测试跑的是哪个场景。
- **中断后接着做。** 打开“工作流运行”查看续跑计划。已经确认的写入可以跳过，结果不确定的操作会列出来让你先复核。

## 快速上手

准备有桌面环境的电脑、Git 和 Node.js 22.12 或更高版本。在终端执行以下命令。开发脚本会启动 Vite，再打开 Electron 窗口，请确保本机端口 5173 可用。

```sh
git clone https://github.com/yimi528/CodeNode.git
cd CodeNode
npm ci
npm run dev
```

1. **打开仓库。** 点项目侧栏的“打开文件夹”，选刚克隆的 `CodeNode` 目录。
2. **连接模型。** 使用内置 CodeNode 时，点输入框旁的“配置模型连接”，按需填写 Base URL 和 API Key，点“连接并获取模型”，选定模型后点“保存并使用”。使用外部 Agent 时，先安装对应的 CLI 或适配器，再从对话顶部切换。输入栏会显示可获取的模型名称，点开即可选择模型，无需在这里填写连接凭据。[后端配置](docs/backends.zh-CN.md)
3. **发出第一个任务。** 在对话里粘贴下面这句话。

   > 在这个仓库里找到“适应画布”按钮。点击时调用哪个函数，传了什么参数？给我文件路径。

4. **核对答案。** 打开 [CanvasActions.tsx](src/components/CanvasActions.tsx)，找到 `label="适应画布"`。点击事件调用 `fitView({ padding: 0.2 })`。对照 Agent 给出的路径和参数，你就完成了第一次源码核查。

下一次处理跨文件修复时，可以用 `/plan 任务描述` 拆步骤，在画布上跟进依赖。完成后，展开本次文件差异和测试输出。要跨多次运行跟踪同一件事，可以在“项目目标”中记录目标和验收条件。[画布与目标](docs/canvas-and-goals.zh-CN.md)

### 一次修复怎么走

```mermaid
flowchart TD
    A[提交问题和预期行为] --> B[定位相关代码]
    B --> C[修改并运行相关测试]
    C --> D{检查差异和测试输出}
    D -->|还需修改| C
    D -->|满足预期| E[接受改动]
```

例如修复“重启后打不开工程”，最后要看测试是否真的保存并重新打开了工程。

<details>
<summary>查看计划执行时的界面</summary>

![计划节点显示当前步骤，Agent 在右侧对话面板等待用户选择验证范围](docs/screenshots/plan-main-20261127.png)

界面回归示例中，计划节点分别标明已完成、进行中和待办。Agent 同时在右侧询问先验证哪部分。

</details>

![目标总览列出需复核的任务和各目标的完成进度](docs/screenshots/goals-main-20261127.png)

*当前版本的目标总览，使用界面回归的示例数据。上方提示哪项任务需要复核，下方卡片显示各目标完成了多少任务。*

## 技术架构

React 渲染进程负责对话、画布和目标视图，通过 preload 暴露的 IPC 接口把请求交给 Electron 主进程。以内置后端为例，主进程驱动模型请求、工具执行和运行记录，再将文本增量、工具结果和状态变化送回界面。

### 单 Agent 的 ReAct 循环

![单 Agent 架构图，包含模型决策、工具执行、用户审批、终态与断点恢复](docs/architecture/single-agent-react-state.png)

[矢量图](docs/architecture/single-agent-react-state.svg) · [可编辑源图（draw.io）](docs/architecture/single-agent-react-state.drawio)

以查找“适应画布”按钮为例。模型在 `RUNNING` 决定搜索源码，运行器进入 `WAITING_TOOL`，校验参数并执行搜索，把命中位置写回上下文。下一轮模型可以读取命中的文件，再用文件内容回答。工具需要审批或补充信息时进入 `WAITING_USER`，用户答复后继续处理。最终答复、预算耗尽、运行错误和用户取消各有独立的终态。

中断后，恢复逻辑读取检查点和副作用账本，判断哪些步骤可以继续、哪些结果需要人核对。继续执行会创建新的运行，原运行仍可追溯。[运行循环源码](electron/agent.cjs) · [运行状态与恢复](docs/run-recovery.zh-CN.md)

### 一次源码查询的调用顺序

以快速上手中的按钮问题为例。模型可以多次请求搜索或读取文件，每次工具返回的内容都会成为下一轮判断的依据。

```mermaid
sequenceDiagram
    participant U as 对话界面
    participant A as 内置 Agent
    participant M as 模型
    participant T as 仓库工具
    U->>A: 提交问题和项目目录
    loop 搜索或读取源码
        A->>M: 发送当前上下文
        M-->>A: 请求工具调用
        A->>T: 执行搜索或读取
        T-->>A: 返回匹配位置或文件内容
    end
    A->>M: 发送工具结果
    M-->>A: 给出文件路径和函数
    A-->>U: 显示答复
```

[查看任务提交、工具审批与结果返回的时序图](docs/run-recovery.zh-CN.md#内置-agent-调用时序)

### 多 Agent 如何协作

![多 Agent 架构图，包含主 Agent 委派、角色调度、工作区隔离、证据核验与下游依赖](docs/architecture/multi-agent-collaboration.png)

[矢量图](docs/architecture/multi-agent-collaboration.svg) · [可编辑源图（draw.io）](docs/architecture/multi-agent-collaboration.drawio)

1. **拆任务。** 主 Agent 为每个子任务指定目标、角色和验收条件，可以声明依赖。例如，先让 Explorer 找出工程恢复入口，再由 Builder 修改，Verifier 运行回归，Reviewer 检查遗漏。Canvas 角色负责编辑画布。
2. **调度与隔离。** 每个子 Agent 都有自己的消息上下文、工具权限和预算，内部仍跑同一套 ReAct 循环。默认并发上限为 4。安全只读任务可以并行，共享工作区写任务独占执行。需要并行修改代码时，可使用独立 Git worktree。
3. **核验再交接。** 子 Agent 提交摘要、来源和产物。主 Agent 对照磁盘重算产物指纹，必要时让 Verifier 重跑测试。下游只接收已确认且仍有效的摘要。独立工作树的代码需经过合并预检和确认，发生冲突时保留工作树供复核。[调度器](electron/subagentScheduler.cjs) · [多 Agent 协作细节](docs/multi-agent.zh-CN.md)

[查看子任务委派、复核与交接的时序图](docs/multi-agent.zh-CN.md#子任务交接时序)

## Agent 评测

| 日期与条件 | 结果 | 如何解读 |
| --- | --- | --- |
| 2026-11-01，脚本化模型响应，真实工具与文件操作 | 14 个场景各跑 3 次，42/42 通过 | 检验编辑、恢复、取消和预算等框架行为。 |
| 2026-11-02，冻结源码，使用真实的 `deepseek-chat` | 11 个任务各跑 3 次，32/33 通过当时的断言，整体未达标 | 人工复核发现评分器放过了一次错误的词频答案。32/33 是该评分器的通过数，不能据此推算模型回答正确率。 |

**一个可复现的修复。** 2026-11-27 在合并后的版本上单独复跑了 `edit-then-run-tests`。示例工程里的加法函数误用了减号。每轮评测都让 CodeNode 读取源码、只修改 `pkg/math.cjs`，再执行原有测试。评分器比较工作区前后差异，并独立重跑测试，核对 `add(2, 3) === 5` 等断言。三个独立工作区均通过，测试文件保持原样。这三次都把改动限定在指定文件内，修复也通过了独立复测。模型决策使用离线脚本。[任务定义与评分条件](scripts/eval/agent-eval-tasks.cjs)

用以下命令复跑这个案例。

```sh
npm run eval:agent:repeat -- --mode=offline --task=edit-then-run-tests --trials=3
```

可以用 `npm run eval:agent:repeat -- --trials=3` 在当前检出版本重跑离线回归，检查每轮的运行记录与断言。[评测方法与历史结果](docs/agent-evals-anthropic.zh-CN.md)

## 代码开发规范

| 改动内容 | 放在哪里、怎样验证 |
| --- | --- |
| 界面与交互 | React / TypeScript 组件和状态放在 `src/`。渲染进程通过 preload 暴露的 IPC 接口请求文件或系统操作。改画布交互时，在 Electron 窗口中验证实际点击、键盘操作和最终状态。 |
| 主进程与 Agent 工具 | 窗口、IPC、运行循环放在 `electron/`，工具实现放在 `electron/tools/`。工具接入现有注册与执行流程，让参数校验、权限检查和运行记录覆盖新行为。 |
| 回归测试 | 无需显示环境的用例放在 `scripts/core/`，窗口交互用例放在 `scripts/ui/`。从正常入口执行，断言用户可观察的结果。例如测试编辑工具时，读取磁盘上的文件，再独立运行项目测试并检查退出码。 |

**代码格式。** 使用 UTF-8、LF 行尾，文件末尾保留换行。TypeScript、JavaScript 和 YAML 使用两个空格缩进。修改双语文档时，同步更新两版的步骤、命令和数据。[编辑器配置](.editorconfig) · [行尾规则](.gitattributes)

**分支与提交。** 工作分支按 `<性质>-YYYYMMDD-<内容>` 命名，日期取建分支当天，内容用短横线连接的小写英文词，例如 `docs-20261127-workbench-guide`。提交标题用 `feat:`、`fix:`、`refactor:`、`docs:` 或 `chore:` 标明性质，正文说明动机和验证方式。PR 面向 `main`，附上实际执行的命令与结果。提交前排除生成的评测报告、运行日志和临时构建产物。[PR 模板](.github/pull_request_template.md)

**开发日志。** 每次改动源码、配置、脚本、测试或文档，都在 `docs/development-log/YYYY-MM-DD.md` 追加本次记录。时间按上海时区写到秒，格式为 `YYYY-MM-DD HH:mm:ss CST`。分别填写“修复的 Bug”“更新内容”“验证结果”，没有对应内容时写“无”。[日志规范](docs/development-log/README.md)

**提交前验证。** 先用 `npm run test:list` 找到受影响的用例，再执行以下检查。涉及界面、画布或 Electron 窗口时，另跑 `npm run test:display`。

```sh
npm run test:development-log
npm run verify
```

`verify` 依次执行 `npm run build`、`npm run check:js` 和 `npm test`，分别覆盖渲染层构建、主进程与脚本静态检查、核心回归。[贡献指南](CONTRIBUTING.zh-CN.md) · [文档索引](docs/README.md)

## 许可证

[Apache License 2.0](LICENSE)
