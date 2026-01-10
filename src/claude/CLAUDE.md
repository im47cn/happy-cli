# Claude 模块

一旦我所属的文件夹有所变化，请更新我。

## 模块职责

Claude Code 集成层，负责 local/remote 模式管理、会话生命周期、SDK 集成。

## 文件清单

| 文件名 | 地位 | 功能 |
|--------|------|------|
| loop.ts | 核心 | 主循环，管理 local/remote 模式切换，Phase 5 自动 fork |
| session.ts | 核心 | Session 包装类，跟踪 Claude Code sessionId、模式、思考状态 |
| runClaude.ts | 入口 | Claude 模式启动入口，初始化 API、会话、MCP 服务器 |
| claudeLocalLauncher.ts | 模式 | 本地交互模式启动器 (PTY) |
| claudeRemoteLauncher.ts | 模式 | 远程控制模式启动器 (SDK) |
| claudeRemote.ts | 模式 | 远程模式 Claude SDK 集成 |
| registerKillSessionHandler.ts | 功能 | 会话终止 RPC 处理器注册 |

## 设计模式

- **Loop 模式**: 无限循环切换 local/remote，根据 launcher 返回值决定下一步
- **Session 包装**: `Session` 类封装 `ApiSessionClient`，提供统一的会话操作接口
- **回调模式**: `onModeChange`, `onSessionFound`, `onThinkingChange` 通知状态变化

## Phase 5: Session Fork

- **自动 fork**: 当从 local 切换到 remote 且存在 sessionId 时触发 fork
- **流程**: 检测切换 → 调用 forkSession API → 创建新 WebSocket client → 更新 Session
- **保留上下文**: Claude Code sessionId 保留用于 --resume 恢复
