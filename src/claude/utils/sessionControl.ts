/**
 * Session Control for remote mode
 *
 * input: RpcHandlerManager for RPC registration, control callbacks from launcher
 * output: RPC handlers for pause/resume/terminate/switchMode, control state management
 * pos: Control layer - bridges RPC commands to launcher execution control
 *
 * 一旦我被更新，务必更新我的开头注释，以及所属的文件夹的CLAUDE.md。
 */

import { logger } from "@/ui/logger";
import { RpcHandlerManager } from "@/api/rpc/RpcHandlerManager";
import { Session } from "../session";

/**
 * Execution state for remote sessions
 * @see phase2-remote-control design document section 2.3
 */
export type ExecutionState = 'idle' | 'thinking' | 'waiting' | 'paused';

/**
 * Control command types
 */
export type ControlCommand = 'pause' | 'resume' | 'terminate' | 'switchMode';

/**
 * Control command result
 */
export interface ControlResult {
    success: boolean;
    error?: string;
}

/**
 * Switch mode parameters
 */
export interface SwitchModeParams {
    mode: 'local' | 'remote';
}

/**
 * State query result
 */
export interface StateQueryResult {
    mode: 'local' | 'remote';
    state: ExecutionState;
    backend: 'claude' | 'codex' | 'gemini';
    model?: string;
    paused: boolean;
}

/**
 * Control callbacks interface for launcher integration
 */
export interface SessionControlCallbacks {
    /** Called when pause command received */
    onPause: () => Promise<void>;
    /** Called when resume command received */
    onResume: () => Promise<void>;
    /** Called when terminate command received */
    onTerminate: () => Promise<void>;
    /** Called when switch mode command received */
    onSwitchMode: (mode: 'local' | 'remote') => Promise<void>;
}

/**
 * SessionControl manages remote session control commands.
 *
 * Responsibilities:
 * - Register RPC handlers for control commands (pause/resume/terminate/switchMode)
 * - Register RPC handler for state query
 * - Manage execution state and paused flag
 * - Delegate actual control operations to callbacks provided by launcher
 *
 * The actual execution control (AbortController manipulation) is done by the launcher,
 * this class only provides the RPC interface and state management.
 */
export class SessionControl {
    private session: Session;
    private rpcManager: RpcHandlerManager;
    private callbacks: SessionControlCallbacks | null = null;
    private executionState: ExecutionState = 'idle';
    private paused: boolean = false;
    private backend: 'claude' | 'codex' | 'gemini' = 'claude';
    private model?: string;

    constructor(session: Session, rpcManager: RpcHandlerManager) {
        this.session = session;
        this.rpcManager = rpcManager;
        this.registerRpcHandlers();
    }

    /**
     * Set control callbacks from launcher
     * Must be called before control commands can be handled
     */
    setCallbacks(callbacks: SessionControlCallbacks): void {
        this.callbacks = callbacks;
        logger.debug('[SessionControl] Control callbacks registered');
    }

    /**
     * Clear control callbacks (called when launcher exits)
     */
    clearCallbacks(): void {
        this.callbacks = null;
        this.paused = false;
        this.executionState = 'idle';
        logger.debug('[SessionControl] Control callbacks cleared');
    }

    /**
     * Set backend type for state queries
     */
    setBackend(backend: 'claude' | 'codex' | 'gemini'): void {
        this.backend = backend;
    }

    /**
     * Set model name for state queries
     */
    setModel(model: string | undefined): void {
        this.model = model;
    }

    /**
     * Update execution state
     */
    setExecutionState(state: ExecutionState): void {
        const previousState = this.executionState;
        this.executionState = state;

        if (previousState !== state) {
            logger.debug(`[SessionControl] Execution state changed: ${previousState} -> ${state}`);
            this.broadcastStateChange();
        }
    }

    /**
     * Get current execution state
     */
    getExecutionState(): ExecutionState {
        return this.executionState;
    }

    /**
     * Check if session is paused
     */
    isPaused(): boolean {
        return this.paused;
    }

    /**
     * Register RPC handlers for control commands
     */
    private registerRpcHandlers(): void {
        // Register control handlers using category-based registration
        this.rpcManager.registerControlHandlers({
            pause: this.handlePause.bind(this),
            resume: this.handleResume.bind(this),
            terminate: this.handleTerminate.bind(this),
            switchMode: this.handleSwitchMode.bind(this),
        });

        // Register state query handler
        this.rpcManager.registerStateHandler(this.handleStateQuery.bind(this));

        logger.debug('[SessionControl] RPC handlers registered');
    }

    /**
     * Handle pause command
     * RPC method: {sessionId}:control.pause
     */
    private async handlePause(): Promise<ControlResult> {
        logger.debug('[SessionControl] Pause command received');

        if (!this.callbacks) {
            logger.debug('[SessionControl] No callbacks registered, cannot pause');
            return { success: false, error: 'Session not ready for control' };
        }

        if (this.paused) {
            logger.debug('[SessionControl] Session already paused');
            return { success: false, error: 'Session already paused' };
        }

        try {
            await this.callbacks.onPause();
            this.paused = true;
            this.executionState = 'paused';
            this.broadcastStateChange();
            logger.debug('[SessionControl] Session paused successfully');
            return { success: true };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            logger.debug(`[SessionControl] Pause failed: ${errorMessage}`);
            return { success: false, error: errorMessage };
        }
    }

    /**
     * Handle resume command
     * RPC method: {sessionId}:control.resume
     */
    private async handleResume(): Promise<ControlResult> {
        logger.debug('[SessionControl] Resume command received');

        if (!this.callbacks) {
            logger.debug('[SessionControl] No callbacks registered, cannot resume');
            return { success: false, error: 'Session not ready for control' };
        }

        if (!this.paused) {
            logger.debug('[SessionControl] Session not paused');
            return { success: false, error: 'Session not paused' };
        }

        try {
            await this.callbacks.onResume();
            this.paused = false;
            this.executionState = 'idle';
            this.broadcastStateChange();
            logger.debug('[SessionControl] Session resumed successfully');
            return { success: true };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            logger.debug(`[SessionControl] Resume failed: ${errorMessage}`);
            return { success: false, error: errorMessage };
        }
    }

    /**
     * Handle terminate command
     * RPC method: {sessionId}:control.terminate
     */
    private async handleTerminate(): Promise<ControlResult> {
        logger.debug('[SessionControl] Terminate command received');

        if (!this.callbacks) {
            logger.debug('[SessionControl] No callbacks registered, cannot terminate');
            return { success: false, error: 'Session not ready for control' };
        }

        try {
            await this.callbacks.onTerminate();
            this.paused = false;
            this.executionState = 'idle';
            logger.debug('[SessionControl] Session terminated successfully');
            return { success: true };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            logger.debug(`[SessionControl] Terminate failed: ${errorMessage}`);
            return { success: false, error: errorMessage };
        }
    }

    /**
     * Handle switch mode command
     * RPC method: {sessionId}:control.switchMode
     */
    private async handleSwitchMode(params: SwitchModeParams): Promise<ControlResult> {
        logger.debug(`[SessionControl] Switch mode command received: ${params.mode}`);

        if (!this.callbacks) {
            logger.debug('[SessionControl] No callbacks registered, cannot switch mode');
            return { success: false, error: 'Session not ready for control' };
        }

        // Validate mode parameter
        if (params.mode !== 'local' && params.mode !== 'remote') {
            return { success: false, error: `Invalid mode: ${params.mode}` };
        }

        // Check if already in requested mode
        if (this.session.mode === params.mode) {
            return { success: false, error: `Already in ${params.mode} mode` };
        }

        try {
            await this.callbacks.onSwitchMode(params.mode);
            logger.debug(`[SessionControl] Mode switch to ${params.mode} initiated`);
            return { success: true };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            logger.debug(`[SessionControl] Switch mode failed: ${errorMessage}`);
            return { success: false, error: errorMessage };
        }
    }

    /**
     * Handle state query
     * RPC method: {sessionId}:state.query
     */
    private async handleStateQuery(): Promise<StateQueryResult> {
        logger.debug('[SessionControl] State query received');

        return {
            mode: this.session.mode,
            state: this.executionState,
            backend: this.backend,
            model: this.model,
            paused: this.paused,
        };
    }

    /**
     * Broadcast state change to mobile clients
     * Updates session metadata with current execution state
     */
    private broadcastStateChange(): void {
        this.session.client.updateMetadata((metadata) => ({
            ...metadata,
            executionState: this.executionState,
            paused: this.paused,
        }));

        logger.debug(`[SessionControl] State broadcasted: ${this.executionState}, paused: ${this.paused}`);
    }

    /**
     * Reset control state (called when session resets or mode changes)
     */
    reset(): void {
        this.paused = false;
        this.executionState = 'idle';
        logger.debug('[SessionControl] Control state reset');
    }
}

/**
 * Factory function to create SessionControl
 */
export function createSessionControl(
    session: Session,
    rpcManager: RpcHandlerManager
): SessionControl {
    return new SessionControl(session, rpcManager);
}
