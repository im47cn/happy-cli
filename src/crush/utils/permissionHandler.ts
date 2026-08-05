/**
 * Permission Handler for Crush tool approval integration
 *
 * Handles tool permission requests and responses for Crush server sessions.
 */

import { logger } from "@/ui/logger";
import { ApiSessionClient } from "@/api/apiSession";
import { AgentState } from "@/api/types";
import type { PermissionMode } from '@/crush/types';

/**
 * Options for the auto-approve decision.
 * Extracted as a pure function for testability.
 */
export interface AutoApproveOptions {
    toolName: string;
    toolCallId: string;
    permissionMode: PermissionMode;
}

/**
 * Pure function that decides whether a tool should be auto-approved.
 * Extracted from CrushPermissionHandler for testability.
 */
export function shouldAutoApproveTool({ toolName, toolCallId, permissionMode }: AutoApproveOptions): boolean {
    const alwaysAutoApproveNames = ['change_title', 'happy__change_title', 'think', 'save_memory'];
    const alwaysAutoApproveIds = ['change_title', 'save_memory'];

    if (alwaysAutoApproveNames.some(name => toolName.toLowerCase().includes(name.toLowerCase()))) {
        return true;
    }
    if (alwaysAutoApproveIds.some(id => toolCallId.toLowerCase().includes(id.toLowerCase()))) {
        return true;
    }

    switch (permissionMode) {
        case 'yolo':
            return true;
        case 'safe-yolo':
            return true;
        case 'read-only': {
            const writeTools = ['write', 'edit', 'create', 'delete', 'patch', 'fs-edit'];
            return !writeTools.some(wt => toolName.toLowerCase().includes(wt));
        }
        case 'default':
        default:
            return false;
    }
}

interface PermissionResponse {
    id: string;
    approved: boolean;
    decision?: 'approved' | 'approved_for_session' | 'denied' | 'abort';
}

interface PendingRequest {
    resolve: (value: PermissionResult) => void;
    reject: (error: Error) => void;
    toolName: string;
    input: unknown;
}

interface PermissionResult {
    decision: 'approved' | 'approved_for_session' | 'denied' | 'abort';
}

export class CrushPermissionHandler {
    private pendingRequests = new Map<string, PendingRequest>();
    private session: ApiSessionClient;
    private currentPermissionMode: PermissionMode = 'default';

    constructor(session: ApiSessionClient) {
        this.session = session;
        this.setupRpcHandler();
    }

    setPermissionMode(mode: PermissionMode): void {
        this.currentPermissionMode = mode;
        logger.debug(`[Crush] Permission mode set to: ${mode}`);
    }

    private shouldAutoApprove(toolName: string, toolCallId: string, _input: unknown): boolean {
        return shouldAutoApproveTool({ toolName, toolCallId, permissionMode: this.currentPermissionMode });
    }

    async handleToolCall(
        toolCallId: string,
        toolName: string,
        input: unknown
    ): Promise<PermissionResult> {
        if (this.shouldAutoApprove(toolName, toolCallId, input)) {
            logger.debug(`[Crush] Auto-approving tool ${toolName} (${toolCallId}) in ${this.currentPermissionMode} mode`);

            this.session.updateAgentState((currentState) => ({
                ...currentState,
                completedRequests: {
                    ...currentState.completedRequests,
                    [toolCallId]: {
                        tool: toolName,
                        arguments: input,
                        createdAt: Date.now(),
                        completedAt: Date.now(),
                        status: 'approved',
                        decision: this.currentPermissionMode === 'yolo' ? 'approved_for_session' : 'approved'
                    }
                }
            }));

            return {
                decision: this.currentPermissionMode === 'yolo' ? 'approved_for_session' : 'approved'
            };
        }

        return new Promise<PermissionResult>((resolve, reject) => {
            this.pendingRequests.set(toolCallId, { resolve, reject, toolName, input });

            this.session.updateAgentState((currentState) => ({
                ...currentState,
                requests: {
                    ...currentState.requests,
                    [toolCallId]: {
                        tool: toolName,
                        arguments: input,
                        createdAt: Date.now()
                    }
                }
            }));

            logger.debug(`[Crush] Permission request sent for tool: ${toolName} (${toolCallId})`);
        });
    }

    private setupRpcHandler(): void {
        this.session.rpcHandlerManager.registerHandler<PermissionResponse, void>(
            'permission',
            async (response) => {
                const pending = this.pendingRequests.get(response.id);
                if (!pending) return;

                this.pendingRequests.delete(response.id);

                const result: PermissionResult = response.approved
                    ? { decision: response.decision === 'approved_for_session' ? 'approved_for_session' : 'approved' }
                    : { decision: response.decision === 'denied' ? 'denied' : 'abort' };

                pending.resolve(result);

                this.session.updateAgentState((currentState) => {
                    const request = currentState.requests?.[response.id];
                    if (!request) return currentState;

                    const { [response.id]: _, ...remainingRequests } = currentState.requests || {};

                    return {
                        ...currentState,
                        requests: remainingRequests,
                        completedRequests: {
                            ...currentState.completedRequests,
                            [response.id]: {
                                ...request,
                                completedAt: Date.now(),
                                status: response.approved ? 'approved' : 'denied',
                                decision: result.decision
                            }
                        }
                    } satisfies AgentState;
                });
            }
        );
    }
}
