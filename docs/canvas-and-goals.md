# Canvas, workflows and goals

[English](canvas-and-goals.md) · [简体中文](canvas-and-goals.zh-CN.md)

The canvas is a real workflow engine, not a sketch pad: execution state is persisted by the main process, and the same project file carries the graph, the sessions and the Goal records.

## The canvas

Use Shift+A or the toolbar to add nodes. The canvas supports editing, moving, connecting, deleting and arranging nodes directly.

The [vector drawing plugin](../plugins/vector-editor/README.md) is enabled by default. Under **Settings → 常规与界面 → 更多偏好 → 画布**, choose **矢量编辑器** in the **调整画布** menu. Turning it off leaves drawings intact.

Settings → 常规与界面 → `帮助与教程` permanently provides the tutorial and shortcut reference. Lessons cover creating, editing and connecting nodes, canvas navigation and embedded drawing tools. Search finds lessons and shortcuts by action or key. Exercises use isolated examples; returning preserves the graph, conversation and input draft, and tutorial key presses do not modify the background canvas. Drawing shortcuts apply inside the embedded canvas node. Keyboard combinations display Ctrl or ⌘ for the current platform; mouse combinations retain Ctrl.

![CodeNode workflow canvas](screenshots/codenode-canvas.png)

- The visible graph layer uses Canvas 2D; node selection, dragging, connection hit-testing, zooming and keyboard operations stay on a transparent interaction layer.
- Selecting an image, object, scope or embedded vector-canvas node shows its editing controls temporarily above the layer.
- The saved format remains node and edge data and does not depend on screen pixels. `显示全部节点` (View → show all nodes) fits every node into the canvas viewport.
- Press **Shift+A** on an empty canvas to add a node; the minimal runnable chain is `start → task → end`. Select a node, fill in its goal and connect from its ports.
- The toolbar **✦ 画布节点** button and the canvas-node entry in the Shift+A menu are one and the same path: they ignore the cursor, place the node at the centre of the visible canvas and zoom out one step so the whole canvas node stays visible (a canvas node is 1040×640 by default — larger than most viewports).
- The **Run** button on top opens the bottom panel — start the workflow from the "Continuous execution" tab. "Data flow" only computes node inputs and outputs.

A canvas workflow orders execution by node connections; a chat task is executed by the agent against the current project and available tools. Both live in the same workbench, but drawing a `stage` node does not start a subagent. Node execution goes through the same run chain as chat (see [run safety and recovery](run-recovery.md)): a node is persisted as `prepared` before it runs, with a compare-and-swap on the graph revision.

## Planning a workflow

Typing `/plan <task goal>` makes CodeNode use its built-in planning model to generate read-only steps and create editable task nodes with dependency edges in the current canvas. Review the result and click "Continuous execution" to run it.

An existing agent `update_plan` plan can also be imported once from the plan card with "Generate editable workflow"; later canvas edits are never overwritten by the plan card.

## Cross-project task inbox

Choose **任务收件箱** in the left rail to see a single list of decisions, blockers and work awaiting acceptance. Click the title to filter by status or select a project. Use ⌘F / Ctrl+F to search titles, run IDs and files. Select a task to open the reader, then expand the handoff or evidence. Opening one closes the other. Use the arrows to move between tasks and Esc to return to the list. The inbox keeps project switching disabled while an agent is busy.

The inbox refreshes visible recent projects every 30 seconds while open. To refresh manually, choose **… → 刷新**. It reads goals, journals, checkpoints and saved summaries without starting recovery. It limits each project to 500 tasks or empty goals and 150 recent runs. Priorities account for urgency, distinct downstream dependants, waiting time and direct requests. CodeNode compares current file fingerprints and criterion versions across all required checks. It flags stale and incomplete evidence without rerunning any commands. Each refresh compares up to 16 standalone acceptance proofs per project.

**需留意** flags stale activity without a live request, three consecutive matching tool inputs and results, and potentially overlapping independent tasks with the same title. Disjoint write scopes are excluded. **全部任务** includes cancelled work, routine waits and older standalone changes with no configured acceptance checks. Those changes leave the main queue after seven days. Hiding a reminder affects only the current window.

**… → 连接 Codex（只读）** opts in to read-only syncing of up to 100 recent interactive threads from the current account using [Codex App Server](https://developers.openai.com/codex/app-server/). Requires a compatible installed CLI. Use the same menu to show only Codex threads (**只看 Codex**), restore all sources (**显示所有来源**) or disconnect (**断开 Codex**). For threads already in scope, the inbox checks the local turn index and verifies the identity of continuation segments. Missing or incompatible data leaves status unconfirmed. Each turn shows evidence from up to 24 operational items and five in-project paths. Use **回到 Codex** to return through the registered desktop handler. The app rechecks access before opening a thread.

The local handoff covers progress, evidence, why you are needed and the next action. Optionally attach up to 160 characters from the first line of the latest public assistant update in the selected turn. **复制交接** copies the handoff, including any displayed excerpt, to the clipboard without sending it.

Choose **… → 工作统计** for paired CodeNode responses, confirmed decisions, manual reviews, requests outstanding for at least 24 hours and evidence coverage. Incomplete records may undercount. Daily foreground time pauses on blur or after 60 seconds of inactivity. **已理清上下文** records foreground review time for the selected item. The median uses up to 100 local samples of at most 30 minutes each. Clear timings under **统计口径**. Acknowledging the timer leaves task status unchanged.

Use **更多操作 → 导入快照** for an [external task snapshot](canvas-and-goals.zh-CN.md#跨项目任务收件箱) in UTF-8 JSON, up to 512 KB and 500 tasks. A successful import replaces the previous snapshot in this window. Imported text cannot address a local workspace, run commands or connect to an external session.

## Goals

`/goal <description>` opens the goal form, asks for at least one verifiable acceptance condition and creates a Goal. CodeNode then generates a task-graph preview that you confirm before it is written into the Goal.

- The "Task graph" view in the goal details shows the Tasks and `dependsOn` from `.codenode/goals.json`, and you can add, edit and connect them by hand.
- A node can bind one of the Goal's acceptance conditions: intermediate tasks that carry no overall condition submit only their own stage evidence, while the final acceptance task takes the overall conditions.
- Click a node to see the agent's stage summary and the current acceptance evidence. Only Tasks that have not run and have no downstream dependency can be deleted; Tasks with a Run or evidence keep their history.
- "Start executing goal" persists execution intent in the main process and advances under the Goal's admission, budget, write-scope, settlement and evidence rules. Closing the editor, switching views or reloading the renderer retains that intent. Supplying valid evidence for the current Task allows the scheduler to reconsider its downstream Tasks.
- The main process checks time, GitHub Actions and Agent Eval waits. Resuming after a wait still requires Goal authorization and consumes its automatic-attempt allowance; revocation blocks a claimed continuation that has not started. "Stop subsequent stages" persists the stop request and allows the current Run to finish.
- Contract changes, failure and unknown results block continuation, with review reasons shown in the overview. Startup reconciles persisted Runs: unadmitted claims are not retried, unknown effects require review, and safe between-stage waits can resume when the project is bound again. Scheduling operates while the application has a live session window bound to the project.
- Acceptance evidence carries a source fingerprint, commit and environment; changing the files or the condition invalidates it. A Goal is never marked complete on a model's own claim.
- Automatic code verification records stage evidence only; it does not satisfy the Task's bound Goal criteria. After execution, select each applicable criterion under independent acceptance and run a command that checks it. The Task completes once all its bound criteria have valid evidence. Legacy local verification copied onto Goal criteria remains in history but no longer qualifies acceptance.
- Per-criterion regression and fixed-path package self-test results: [2026-10-12 validation](validation/goal-criterion-acceptance-2026-10-12.json).
- Independent acceptance commands are mutually exclusive with Agent writes. Evidence recording atomically checks the approved Goal contract: a passing command cannot certify criteria or scope revised while it was running.
- Main-process scheduling, renderer reload, waiting authorization and package results: [2026-10-13 validation](validation/goal-main-scheduler-2026-10-13.json). Deadline inputs use the device's local time zone; completed Goals with stale evidence are marked for recheck in the overview.
- The planning model and the execution backend are configured separately (see [backends](backends.md)).
- Each Goal Task request derives a fresh handoff from persisted project records: direct and earlier predecessors, latest Run outcomes and summaries, evidence freshness, relevant decisions and current acceptance criteria. Foreign Goals and unrelated branches are excluded; historical completion never upgrades stale evidence.
- Task owner labels are editable in the Task graph, persisted in the Goal execution contract and included for current and predecessor Tasks in Agent handoffs with secret-shaped text redacted. They document responsibility only; they do not change the selected backend or permissions. Changing an owner changes the execution contract, so an existing continuation plan must be reviewed and restarted.
- Goal plan proposals may suggest an owner label, show it in the review preview and retain it only after the user confirms the proposed Task graph; missing suggestions default to `main`.
- Handoffs are reference data. Long summaries, commands and results are explicitly marked excerpts; command previews are not complete executable commands. Optional handoff data is reduced to fit the existing dynamic context budget. Required criteria and rules retain their original text, and an oversized required context stops explicitly. Internal bounds are centralized in `config/goal.handoff.json`.
- Handoff, actual post-reload requests and fixed-path delivery results: [2026-10-13 handoff validation](validation/goal-handoff-2026-10-13.json).
- Acceptance and waiting-authorization holds affect their dependent branches; unrelated explicitly started stages may proceed. Failures and unknown outcomes still stop automatic continuation. A polling deadline alone does not release a waiting Task.
- Reaching a budget ceiling prevents new Runs. Already completed, verified work can complete a Goal at the ceiling when usage has not exceeded it and capped costs are known. Overspend or unknown capped costs remain blocking.
- Built-in model requests reserve estimated input and output against the remaining Goal allowance and lower the actual `max_tokens` accordingly; if the input cannot fit, the request is not sent. ACP v1 `usage_update.used/size` describes current session context occupancy rather than cumulative consumption ([ACP spec](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v1/prompt-turn.mdx#session-usage-updates)). CodeNode uses only an explicitly reported `total_tokens` value for token-overrun cancellation.
- When ACP reports cumulative USD session cost, CodeNode subtracts the last persisted value for the same session and charges the run delta, requesting cancellation if that delta exceeds the Goal allowance. Missing usage, cost baseline or USD currency marks the budget for review. A source-noted cumulative Token/USD reconciliation is required before another capped run; external cancellation still depends on timely provider reports.
- Fixed package checks for Goal token admission, USD session-cost deltas, request reservations, overruns and manual reconciliation: [2026-10-13 budget validation](validation/goal-budget-enforcement-2026-10-13.json).
- Token reconciliation requires a source note, cannot lower the already recorded usage floor, and is retained in Goal budget history.

### The overview page

The **Project Goals / Canvas** buttons at the top of the workbench switch between two independent pages. Overview shows a short project brief, pending items and a single-column goal list; with no goals it shows neither statistic cards nor a permanent form, and the editor opens only after you click "New" or a goal entry. The Conversation page keeps the canvas and the chat and shows a short goal hint only when a task is bound.

Overview and the Goal editor share one typed, user-owned follow-up projection for stale acceptance, Token/USD reconciliation, business decisions, unknown Runs, failed, cancelled or blocked tasks, and wait checks. It orders capped unknown usage and unknown Runs ahead of decisions and task retries, then due and future waits. Selecting an item opens its owning Goal and Task in either surface. Overview keeps the brief list to six items and provides a direct route to the complete Goal editor queue when more remain.

Both pages stay mounted, so switching back and forth preserves messages, input drafts, canvas, model and any unsaved goal form. The current page is persisted in the shared UI configuration and can also be set in **Settings → General → Default workbench**.

Task priority is edited in the task creation form or selected graph node and persisted in project Goal data. `config/goal.task-priorities.json` defines urgent, high, normal (default) and low. Eligible tasks run in that order; equal priorities retain their existing order. Priority does not bypass dependencies, accepted evidence, budget, wait observations or authorization. Changing it updates the execution contract and requires restarting a previously authorized execution. Planner suggestions are previewed and stored only after confirmation. The follow-up queue keeps risk categories first, then uses Task priority within each category.

Priority delivery evidence: [2026-10-13 validation](validation/goal-task-priority-2026-10-13.json), with [light](validation/goal-task-priority-preview/light.png) and [dark](validation/goal-task-priority-preview/dark.png) editor previews.

## Node deletion

To delete a node, click its title or border and press Delete / Backspace / X; Ctrl+Z undoes it.

- When a graphic inside the node is selected, Delete removes only that graphic; clicking inner blank space with only the outer node selected removes the whole node.
- Deleting a graphic clears the outer selection so repeated key presses cannot delete the node by accident, and a focused input or goal control never deletes canvas nodes.
- The bottom status bar shows the actual multi-selection count and the current deletion target, and adding, loading, undoing and redoing keep the visual selection in sync with the real one.

`npm run test:workspace-ux-ui` drives real mouse and keyboard events to verify this behaviour; the packaged acceptance evidence is in [acceptance.json](validation/workspace-ux-preview/acceptance.json). Skins: [night](validation/simple-overview-preview/dark.png) · [light](validation/simple-overview-preview/light.png).

## Retrieval and project storage

Local agentic RAG builds a BM25 index over project files, with optional vector backends (`memory` in-process by default, or SQLite/Milvus). A retrieval hit only helps you locate something; a citation still has to come from a source actually read in that turn. The settings entry is the "Retrieval settings" tab in the bottom workbench.

The `.cnode` container stores the canvas, sessions, workspace and integrity information; `.codenode/` stores project-level run records, indexes and scalar data. The model list lives in the Electron user data directory, and API keys require OS secure storage.
