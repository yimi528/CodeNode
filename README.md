# CodeNode

[English](README.md) · [简体中文](README.zh-CN.md)

**CodeNode is a desktop coding workspace built around a workflow canvas.** Work with a coding agent in your local repository, turn a fix into a graph of dependent tasks and inspect the edits and test results behind each run.

![Code review workflow with three parallel checks between a shared start and report](docs/screenshots/code-review-workbench.png)

*Code review workflow, captured December 30, 2026. The three branches check implementation, test coverage and edge cases before joining in a single report.* [Open the example project](docs/examples/code-review.cnode)

## Why use CodeNode?

A user reports that a saved project opens normally until the app restarts. Verifying the fix means connecting three things — where the app saved the file, how it found the file at startup and what the regression test actually exercised.

- **Trace the failure on the canvas.** Follow the save and load paths in separate tasks, then use both findings to reproduce the bug. The agent can ask in chat which sample to try first.
- **Verify the fix in the run history.** Inspect the patch and command output to see whether the test actually restarted the app. Reopen the conversation to revisit the recorded evidence.
- **Resume work from the inbox.** Find questions, failed runs and tasks awaiting review across projects. After an interruption, check the recovery plan for writes that may already have taken effect.

## Quickstart

On a computer with a desktop environment, install Git and Node.js 22.12 or later. Run the commands below in a terminal with local port 5173 available. The development script starts Vite and then opens the Electron window.

```sh
git clone https://github.com/yimi528/CodeNode.git
cd CodeNode
npm ci
npm run dev
```

1. **Open the repository.** Click Open Folder in the project sidebar and select the `CodeNode` directory you just cloned.
2. **Connect a model.** For the built-in CodeNode agent, open the model control beside the chat input, enter the base URL and API key as needed, fetch the model list, then select and save a model. For an external agent, install its CLI or adapter and select it at the top of chat. The composer shows the model name when available. Open it to change models without entering provider credentials here. [Backend configuration](docs/backends.md)
3. **Give the agent a task.** Paste this prompt into chat.

   > Find the Fit Canvas button (适应画布) in this repository. Which function runs when I click it, and what arguments does it receive? Give me the file path.

4. **Check the answer.** Open [CanvasActions.tsx](src/components/CanvasActions.tsx) and find `label="适应画布"`. Its click handler calls `fitView({ padding: 0.2 })`. Compare the path and arguments with the agent’s answer to finish your first source check.

For a change spanning several files, start with `/plan <task description>`. The built-in planner creates editable steps and dependencies on the canvas. Review them before clicking **连续执行** (run continuously). For work spanning multiple runs, record acceptance criteria in Project Goals. [Canvas and goals](docs/canvas-and-goals.md)

### Following a fix

```mermaid
flowchart TD
    A[Describe the problem and expected behavior] --> B[Locate the relevant code]
    B --> C[Edit and run relevant tests]
    C --> D{Review diff and test output}
    D -->|Needs more work| C
    D -->|Meets expectations| E[Accept the change]
```

For the reopening bug, look for the point where the test restarts the app. A passing test that saves and loads in the same process leaves startup recovery untested. [Inspecting run history (Chinese)](docs/task-delivery.zh-CN.md)

<details>
<summary>See a plan in progress</summary>

![Plan nodes showing step status beside an agent question in the conversation panel](docs/screenshots/plan-main-20261230.png)

The agent has found the save entry point and is checking startup recovery. In chat, it asks whether to test a project saved by the current version or an older one first.

</details>

![Project Goals with an expanded attention item and progress for two goals](docs/screenshots/goals-main-20261230.png)

*Project Goals. A change to the task or its acceptance criteria in another session paused execution for review. The two goals show 2 of 4 and 4 of 4 tasks complete.*

![Cross-project inbox with decisions, questions, failed runs and work awaiting review](docs/screenshots/inbox-main-20261230.png)

*Cross-project inbox. Filter by project on the left to see what needs attention. The optional read-only connection to local Codex shows session status and activity for the current account. To run tasks with Codex, [configure it as a backend](docs/backends.md).*

The plan, goals and inbox screenshots were captured in CodeNode 0.13.0 on December 30, 2026 using isolated sample data.

## Architecture

The React renderer handles chat, the canvas and goal views. It sends requests over IPC through the preload bridge. With the built-in backend, the Electron main process drives model calls, tools and run persistence, then streams text, tool results and state changes back to the UI.

### The single-agent ReAct loop

![Single-agent architecture showing model decisions, tool execution, approval, terminal states and recovery](docs/architecture/single-agent-react-state.png)

[Vector diagram](docs/architecture/single-agent-react-state.svg) · [Editable source (draw.io)](docs/architecture/single-agent-react-state.drawio)

Consider the Fit Canvas question. In `RUNNING`, the model requests a source search. The runner enters `WAITING_TOOL`, validates the arguments, executes the search and feeds the matches back into context. On the next turn the model can read the matching file and answer from its contents. An action requiring approval or more information enters `WAITING_USER` until the user responds. A final answer, an exhausted budget, a run error and cancellation each lead to a distinct terminal state.

After an interruption, checkpoints and the side-effect ledger determine which steps can proceed and which outcomes need review. Continuing creates a new run and preserves the original record. [Agent loop](electron/agent.cjs) · [Run states and recovery](docs/run-recovery.md)

### A source lookup, in sequence

For the Quickstart question, the model can request several searches or file reads. Each result becomes context for its next decision.

```mermaid
sequenceDiagram
    participant U as Chat UI
    participant A as Built-in agent
    participant M as Model
    participant T as Repo tools
    U->>A: Send question and project folder
    loop Search or read source
        A->>M: Send current context
        M-->>A: Request tool call
        A->>T: Search or read
        T-->>A: Return matches or file content
    end
    A->>M: Send tool results
    M-->>A: Identify file and function
    A-->>U: Display answer
```

[View the request, tool approval and reply sequence](docs/run-recovery.md#built-in-agent-request-sequence)

### How multiple agents collaborate

![Multi-agent architecture showing delegation, role scheduling, worktree isolation and result verification before handoff](docs/architecture/multi-agent-collaboration.png)

[Vector diagram](docs/architecture/multi-agent-collaboration.svg) · [Editable source (draw.io)](docs/architecture/multi-agent-collaboration.drawio)

1. **Delegate.** The main agent gives each subtask an objective, a role and acceptance criteria, with dependencies where needed. For a project recovery bug, an Explorer might locate the startup path, a Builder edit it, a Verifier run the regression and a Reviewer check edge cases. The Canvas role edits the workflow itself.
2. **Schedule and isolate.** Each child runs the same ReAct loop with its own conversation, permissions and budget. The default concurrency limit is four. Safe read-only tasks can run in parallel. A writer gets exclusive access to a shared workspace, or can work in its own Git worktree alongside other isolated changes.
3. **Verify and hand off.** A child returns a candidate summary with sources and artifacts. The main agent checks fingerprints against disk and can ask a Verifier to rerun a test. Only confirmed, still-valid summaries pass to dependent tasks. Worktree changes go through a merge preview and confirmation. Conflicts leave the isolated work available for review. [Scheduler](electron/subagentScheduler.cjs) · [Multi-agent collaboration](docs/multi-agent.md)

[View the delegation, review and handoff sequence](docs/multi-agent.md#subtask-handoff-sequence)

## Agent evaluation

| Date and conditions | Result | Interpretation |
| --- | --- | --- |
| November 1, 2026, scripted model responses with real tools and file operations | 14 scenarios run three times each, 42/42 passed | Exercises framework behavior including edits, recovery, cancellation and budgets. |
| November 2, 2026, frozen source with live `deepseek-chat` | 11 tasks run three times each, 32/33 passed the assertions in use. The overall gate failed. | Review found that the grader accepted an incorrect word count. The pass count measures that grader’s decisions and cannot establish answer accuracy. |

**A repair you can reproduce.** On December 30, 2026 we reran `edit-then-run-tests` on this checkout. The sample project’s addition function used subtraction. In each trial CodeNode read the implementation, edited only `pkg/math.cjs` and ran the existing tests. A separate grader compared the workspace before and after the edit, then reran assertions including `add(2, 3) === 5`. All three fresh workspaces passed with the test file intact. Model decisions in this case were scripted. [Task and grading criteria](scripts/eval/agent-eval-tasks.cjs)

To reproduce this case, run the following command.

```sh
npm run eval:agent:repeat -- --mode=offline --task=edit-then-run-tests --trials=3
```

Run `npm run eval:agent:repeat -- --trials=3` to repeat the offline suite on your checkout and inspect the per-trial records and assertions. [Evaluation methods and historical results (Chinese)](docs/agent-evals-anthropic.zh-CN.md)

## Code development guidelines

| What you are changing | Where it belongs and how to check it |
| --- | --- |
| UI and interactions | Keep React / TypeScript components and state in `src/`. Request filesystem and system operations through the IPC interface exposed by preload. For a canvas change, exercise the actual pointer or keyboard interaction in Electron and check the resulting state. |
| Main process and agent tools | Keep window management, IPC and the run loop in `electron/`, and tool implementations in `electron/tools/`. Use the existing tool registration and execution path so argument validation, permission checks and run records cover the new behavior. |
| Regression tests | Put tests that need no display in `scripts/core/` and window interaction tests in `scripts/ui/`. Exercise the normal entry point and assert an observable result. For an editing tool, read the file back from disk, rerun the project test independently and check its exit code. |

**Formatting.** Use UTF-8, LF line endings and a final newline. Indent TypeScript, JavaScript and YAML with two spaces. When editing a bilingual guide, keep its steps, commands and figures in sync across both versions. [Editor configuration](.editorconfig) · [Line-ending rules](.gitattributes)

**Branches and commits.** Name working branches `<type>-YYYYMMDD-<topic>` using the creation date and a lowercase, hyphenated topic, for example `docs-20261127-workbench-guide`. Prefix commit subjects with `feat:`, `fix:`, `refactor:`, `docs:` or `chore:`. Explain the motivation and verification in the body. Target `main` with pull requests and include the commands you ran and their results. Exclude generated evaluation reports, runtime logs and temporary builds from commits. [Pull request template](.github/pull_request_template.md)

**Development log.** For each change to source, configuration, scripts, tests or documentation, append an entry to `docs/development-log/YYYY-MM-DD.md`. Use Shanghai time in `YYYY-MM-DD HH:mm:ss CST` format. Keep the three required headings, “修复的 Bug” (bugs fixed), “更新内容” (changes) and “验证结果” (verification). Write “无” when a section has no entry. [Log format](docs/development-log/README.md)

**Before committing.** Use `npm run test:list` to find the affected tests, then run the checks below. For changes to the UI, canvas or Electron windows, also run `npm run test:display`.

```sh
npm run test:development-log
npm run verify
```

`verify` runs `npm run build`, `npm run check:js` and `npm test` in sequence. These cover the renderer build, static checks on the main process and scripts, and the core regression suite. [Contribution guide](CONTRIBUTING.md) · [Documentation index](docs/README.md)

## License

[Apache License 2.0](LICENSE)
