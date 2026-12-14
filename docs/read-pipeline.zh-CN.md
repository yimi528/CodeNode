# 本地只读编排与工作流复用

## 在普通对话中统计

打开项目，使用内置 Agent，尝试输入以下请求。

> 找到 loadRoot 的静态引用，只看 .tsx 文件。每个文件只算一次，按目录统计数量。使用本地只读编排，说明是否只统计了部分结果。

内置桌面主 Agent 可调用 `run_read_pipeline`，也可通过 `discover_tools` 按全名查找。具体选用哪个工具由模型决定。外部 Codex 与其他后端使用各自的工具协议。

执行图和执行记录中可以展开该调用，查看各步的来源、行数和缺口。聚合结果只覆盖工具实际返回的页。静态符号查询可能遗漏动态调用，不能用零条结果证明整个项目不存在引用。

## 一个可核对的调用

以下参数适用于已存在 `loadRoot` 定义的项目。把路径和符号换成当前项目中的实际值。

```json
{
  "steps": [
    {"id":"refs","op":"read","tool":"find_references","args":{"symbol":"loadRoot","path":"src/store/projectStore.ts","maxResults":100}},
    {"id":"tsx","op":"filter","from":"refs","field":"extension","match":"eq","value":".tsx"},
    {"id":"unique","op":"distinct","from":"tsx","fields":["path"]},
    {"id":"dirs","op":"count_by","from":"unique","field":"directory"},
    {"id":"ranked","op":"sort","from":"dirs","field":"count","order":"desc"}
  ],
  "output":"ranked"
}
```

| 操作 | 输入与结果 |
| --- | --- |
| read | 指定工具和 args。只允许 find_files、search_files、find_definition、find_references、get_callers、get_callees。仍受本次运行的工具权限限制 |
| filter | 从 from 选择 field，按 eq、prefix 或 suffix 与 value 匹配 |
| project | 只保留 fields 中的字段 |
| distinct | 使用 fields 中的字段组合去重，保留第一次出现的行 |
| count_by | 按 field 分组，输出分组键和 count |
| sort | 按 field 排序，order 取 asc 或 desc |
| limit | 只取前 take 行 |
| union | 合并 from 与 with 的行，字段必须一致。需要去重时另用 distinct |

每步只能引用先前已声明的结果。文件字段为 path、directory、extension。文本搜索只保留匹配位置，不返回行正文。符号还有 line、symbol、kind 和 resolution。筛选不执行 JavaScript 表达式。禁止命令、网络请求、写入与递归编排。

每个请求最多 16 步、6 次只读查询，并发上限为 2。外层调用和每项子查询均占用工具调用预算。执行前先检查整份计划和剩余额度。总计最多保留 1 MiB 中间行数据，每步最多 1,000 行。执行器在 15 秒到期时向子查询发出取消信号，外层工具超时为 20 秒。

只向模型返回选定输出的行和各步骤的计数、来源及状态。输出行限制为 100 行或 8 KiB，摘要另计。检查 `partial`、`truncated`、`nextOffset` 和各步的 `error`。失败的分支不参加下游运算，独立完成的输出可以部分返回。执行记录不复制原始行、命令输出或用户填写的步骤标识。

## 获取参数示例

使用 `discover_tools` 查询完整工具名，如 `file_ops`、`workbench_edit`、`delegate`、`symbol_nav`、`terminal`、`update_plan` 或 `run_read_pipeline`。示例来自固定的模拟数据，按当前工具集合、动作权限和参数契约筛选。示例中的路径、任务编号与参数需要根据项目实际情况替换。

## 从运行记录另存工作流

1. 在“执行记录”或“项目历史”进入一条已经结束的运行，点击“生成工作流模板”。
2. 选择 1 至 20 个成功步骤。读取操作可能合并为一组。打开每个步骤核对任务说明、验收条件与工具依赖。文件路径默认不选。
3. 根据实际任务勾选前置步骤。留空表示独立。历史调用的先后顺序不会自动成为依赖关系。
4. 确认内容后另存为独立的 .cnode 模板。取消保存不会写出文件。模板使用待执行的任务节点，不含原聊天、工具参数、原始输出或审批凭据。
5. 在运行面板中使用“导入模板”检查依赖。导入确认会替换当前画布，请先保存要保留的工作流。执行时重新检查权限与当前项目路径。

生成的是可编辑任务说明，原先的命令和修改不会自动重放。原运行失败、回滚或有数据缺口时，请只使用仍然适用的成功步骤。
