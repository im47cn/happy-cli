/**
 * Claude Mode Loop - Main loop managing local/remote mode switching.
 *
 * Input: LoopOptions (api client, session, message queue, callbacks)
 * Output: Runs until exit, manages mode transitions
 * Position: Core orchestrator for Claude sessions (local and remote modes)
 *
 * Phase 5 Enhancement: Auto-fork session when switching from local to remote mode.
 * @see phase5-session-fork design spec Flow 3: CLI Auto Fork on mode switch
 *
 * Update this file's header comments and CLAUDE.md in this folder when modified.
 */

import { ApiSessionClient } from "@/api/apiSession"
import { Session as ApiSession } from "@/api/types"
import { MessageQueue2 } from "@/utils/MessageQueue2"
import { logger } from "@/ui/logger"
import { Session } from "./session"
import { claudeLocalLauncher } from "./claudeLocalLauncher"
import { claudeRemoteLauncher } from "./claudeRemoteLauncher"
import { ApiClient } from "@/lib"
import type { JsRuntime } from "./runClaude"

export type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan';

export interface EnhancedMode {
    permissionMode: PermissionMode;
    model?: string;
    fallbackModel?: string;
    customSystemPrompt?: string;
    appendSystemPrompt?: string;
    allowedTools?: string[];
    disallowedTools?: string[];
}

interface LoopOptions {
    path: string
    model?: string
    permissionMode?: PermissionMode
    startingMode?: 'local' | 'remote'
    onModeChange: (mode: 'local' | 'remote') => void
    mcpServers: Record<string, any>
    session: ApiSessionClient
    /** API session data for fork operations */
    apiSession: ApiSession
    /** Auth token for creating new session clients after fork */
    token: string
    api: ApiClient
    claudeEnvVars?: Record<string, string>
    claudeArgs?: string[]
    messageQueue: MessageQueue2<EnhancedMode>
    allowedTools?: string[]
    onSessionReady?: (session: Session) => void
    /** Path to temporary settings file with SessionStart hook (required for session tracking) */
    hookSettingsPath: string
    /** JavaScript runtime to use for spawning Claude Code (default: 'node') */
    jsRuntime?: JsRuntime
}

export async function loop(opts: LoopOptions) {

    // Get log path for debug display
    const logPath = logger.logFilePath;

    // Track current API session for fork operations
    let currentApiSession: ApiSession = opts.apiSession;
    let currentApiClient: ApiSessionClient = opts.session;

    let session = new Session({
        api: opts.api,
        client: currentApiClient,
        path: opts.path,
        sessionId: null,
        claudeEnvVars: opts.claudeEnvVars,
        claudeArgs: opts.claudeArgs,
        mcpServers: opts.mcpServers,
        logPath: logPath,
        messageQueue: opts.messageQueue,
        allowedTools: opts.allowedTools,
        onModeChange: opts.onModeChange,
        hookSettingsPath: opts.hookSettingsPath,
        jsRuntime: opts.jsRuntime
    });

    // Notify that session is ready
    if (opts.onSessionReady) {
        opts.onSessionReady(session);
    }

    // Track whether we've had local activity for fork detection
    // @see phase5-session-fork design spec Flow 3: CLI Auto Fork on mode switch
    let hadLocalActivity = false;

    let mode: 'local' | 'remote' = opts.startingMode ?? 'local';
    while (true) {
        logger.debug(`[loop] Iteration with mode: ${mode}`);

        // Run local mode if applicable
        if (mode === 'local') {
            let reason = await claudeLocalLauncher(session);

            // Mark that we've had local activity
            hadLocalActivity = true;

            if (reason === 'exit') { // Normal exit - Exit loop
                return;
            }

            // Non "exit" reason means we need to switch to remote mode
            // Phase 5: Fork session when switching from local to remote with existing session
            // @see phase5-session-fork design spec Flow 3
            if (hadLocalActivity && session.sessionId) {
                logger.debug(`[loop] Switching from local to remote with session ${session.sessionId}, triggering fork`);
                try {
                    const forkedSession = await opts.api.forkSession(
                        currentApiSession.id,
                        currentApiSession.encryptionKey,
                        currentApiSession.encryptionVariant
                    );

                    if (forkedSession) {
                        logger.debug(`[loop] Session forked: ${currentApiSession.id} -> ${forkedSession.id}`);

                        // Close old WebSocket client
                        await currentApiClient.flush();
                        await currentApiClient.close();

                        // Create new ApiSessionClient with forked session
                        currentApiSession = forkedSession;
                        currentApiClient = new ApiSessionClient(opts.token, forkedSession);

                        // Create new Session wrapper with the forked session
                        session.cleanup();
                        session = new Session({
                            api: opts.api,
                            client: currentApiClient,
                            path: opts.path,
                            sessionId: session.sessionId, // Preserve Claude Code session ID for --resume
                            claudeEnvVars: opts.claudeEnvVars,
                            claudeArgs: opts.claudeArgs,
                            mcpServers: opts.mcpServers,
                            logPath: logPath,
                            messageQueue: opts.messageQueue,
                            allowedTools: opts.allowedTools,
                            onModeChange: opts.onModeChange,
                            hookSettingsPath: opts.hookSettingsPath
                        });

                        // Notify new session ready if callback exists
                        if (opts.onSessionReady) {
                            opts.onSessionReady(session);
                        }
                    } else {
                        logger.debug(`[loop] Fork failed (session not found), continuing with original session`);
                    }
                } catch (error) {
                    logger.debug(`[loop] Fork error, continuing with original session:`, error);
                }
            }

            mode = 'remote';
            if (opts.onModeChange) {
                opts.onModeChange(mode);
            }
            continue;
        }

        // Start remote mode
        if (mode === 'remote') {
            let reason = await claudeRemoteLauncher(session);
            if (reason === 'exit') { // Normal exit - Exit loop
                return;
            }

            // Non "exit" reason means we need to switch to local mode
            mode = 'local';
            if (opts.onModeChange) {
                opts.onModeChange(mode);
            }
            continue;
        }
    }
}
