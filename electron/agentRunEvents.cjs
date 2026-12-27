'use strict';

// 仅持久化回放和审计需要的字段。调用方负责分配与文件变更、工具启动和运行结束共用的序号。
const runStore = require('./runStore.cjs');
const timeline = require('./executionTimeline.cjs');

function recordAgentDelta(projectRoot, runId, delta) {
  if (!delta || !delta.kind) return;
  if (delta.kind === 'tool_result' && Array.isArray(delta.toolCalls)) {
    runStore.appendEvent(projectRoot, runId, 'tool_result', {
      activitySeq: delta.activitySeq,
      tools: delta.toolCalls.map((item) => ({
        callId: delta.ordinal ? 'native-' + delta.ordinal : item?.callId,
        path: timeline.safePath(item?.data?.path),
        name: item?.name, ok: item?.ok, elapsedMs: item?.elapsedMs,
        ...(item?.name === 'run_read_pipeline'
          ? { pipeline: timeline.pipelineEvidence(item.data) } : {}),
      })),
    });
  } else if (delta.kind === 'state') {
    // 状态机迁移落成 run 事件：UI / 续跑 / 审计都能看到「等工具 / 等用户 / 达上限」，
    // 而不是只有一个笼统的 running
    runStore.appendEvent(projectRoot, runId, 'run_state', {
      activitySeq: delta.activitySeq, state: delta.state,
      previous: delta.previous || null,
      sequence: Number.isInteger(delta.sequence) ? delta.sequence : null,
      reason: delta.reason || null,
    });
  } else if (delta.kind === 'subagent_state') {
    // S9：子代理的起止/状态也落 run 事件 —— 此前 run 记录里完全看不到子代理发生过什么，
    // 应用关掉后只剩画布 stage 节点上的那段摘要。
    runStore.appendEvent(projectRoot, runId, 'subagent_state', {
      taskId: delta.taskId || null,
      role: delta.role || null,
      status: delta.status || null,
    });
  } else if (delta.kind === 'subagent_merge') {
    // P5 确定性合并：把指纹与统计落进 run 事件 —— 事后能核对「这一批结果合并成了什么」，
    // 尤其是有冲突待裁决时（冲突不得被静默消化，run 记录是留痕的一处）
    runStore.appendEvent(projectRoot, runId, 'subagent_merge', {
      digest: delta.digest || null,
      counts: delta.counts || null,
    });
  } else if (delta.kind === 'content_reset') {
    // 流中途断线 → 整轮重发，已流出的半截作废。落进 run 事件，事后能看出
    // 「这次回答为什么先出了一段又重来」。
    runStore.appendEvent(projectRoot, runId, 'content_reset', {
      attempt: delta.attempt || null,
      maxAttempts: delta.maxAttempts || null,
      reason: delta.reason || null,
    });
  } else if (delta.kind === 'truncated') {
    // 回答触到 max_tokens 被截断（正在接着写 / 已用尽补问次数）：这是「回答看起来写一半就停」
    // 的第一现场，必须留痕，否则只能靠猜。
    runStore.appendEvent(projectRoot, runId, 'truncated', {
      count: delta.count || 0,
      max: delta.max || 0,
      continuing: !!delta.continuing,
      finishReason: delta.finishReason || null,
    });
  } else if (delta.kind === 'compacted') {
    // 上下文压缩（照 Codex CLI）：run 记录里留下「窗口号 + 前后 token + 保留了几轮人的话」——
    // 这是事后判断「答案为什么对早期细节记忆变模糊 / 为什么少了一次模型调用」的唯一线索。
    runStore.appendEvent(projectRoot, runId, 'compacted', {
      ok: delta.ok !== false,
      windowNumber: delta.windowNumber || null,
      tokensBefore: delta.tokensBefore || 0,
      tokensAfter: delta.tokensAfter || 0,
      keptUserTurns: delta.keptUserTurns || 0,
      trigger: delta.trigger || null,
      summaryChars: delta.summaryChars || 0,
      reason: delta.reason || null,
    });
  } else if (delta.kind === 'compaction') {
    runStore.appendEvent(projectRoot, runId, 'compaction_start', {
      tokens: delta.tokens || 0,
      limit: delta.limit || 0,
      window: delta.window || 0,
      trigger: delta.trigger || null,
    });
  } else if (delta.kind === 'context_overflow') {
    // 超窗（预检拦住 / 供应商真拒了后自救）：这是「回答写一半就断」的最后一类现场，
    // 必须能在 run 记录里查到「当时估算多少 token、窗口按多少算的」。
    runStore.appendEvent(projectRoot, runId, delta.phase === 'recovering' ? 'context_overflow_recovering' : 'context_overflow', {
      phase: delta.phase || null,
      tokens: delta.tokens || 0,
      reserve: delta.reserve || 0,
      window: delta.window || 0,
      status: delta.status || null,
      providerMessage: delta.providerMessage || null,
    });
  } else if (delta.kind === 'max_tokens_capped') {
    // 上下文挤掉输出预算 → 本轮输出上限临时收缩（用户会看到回答变短，原因要留痕）
    runStore.appendEvent(projectRoot, runId, 'max_tokens_capped', {
      from: delta.from || 0,
      to: delta.to || 0,
      tokens: delta.tokens || 0,
      window: delta.window || 0,
    });
  } else if (['start', 'error', 'stopped', 'done'].includes(delta.kind)) {
    runStore.appendEvent(projectRoot, runId, delta.kind, { error: delta.error || null, state: delta.state || null });
  }
}

module.exports = { recordAgentDelta };
