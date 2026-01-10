/**
 * Common RPC types and interfaces for both session and machine clients
 */

/**
 * Generic RPC handler function type
 * @template TRequest - The request data type
 * @template TResponse - The response data type
 */
export type RpcHandler<TRequest = any, TResponse = any> = (
    data: TRequest
) => TResponse | Promise<TResponse>;

/**
 * Map of method names to their handlers
 */
export type RpcHandlerMap = Map<string, RpcHandler>;

/**
 * RPC request data from server
 */
export interface RpcRequest {
    method: string;
    params: string; // Base64 encoded encrypted params
}

/**
 * RPC response callback
 */
export type RpcResponseCallback = (response: string) => void;

/**
 * Configuration for RPC handler manager
 */
export interface RpcHandlerConfig {
    scopePrefix: string;
    encryptionKey: Uint8Array;
    encryptionVariant: 'legacy' | 'dataKey';
    logger?: (message: string, data?: any) => void;
}

/**
 * Result of RPC handler execution
 */
export type RpcHandlerResult<T = any> =
    | { success: true; data: T }
    | { success: false; error: string };

// ============================================================================
// Remote Control RPC Types (Phase 2)
// ============================================================================

/**
 * RPC method categories for remote control
 * @see phase2-remote-control design document section 2.2
 */
export type RpcCategory = 'control' | 'permission' | 'state';

/**
 * RPC method actions by category
 */
export interface RpcCategoryActions {
    control: 'pause' | 'resume' | 'terminate' | 'switchMode';
    permission: 'respond';
    state: 'query';
}

/**
 * Full RPC method name with category and action
 * Format: {category}.{action}
 */
export type RpcMethodName<C extends RpcCategory = RpcCategory> =
    `${C}.${RpcCategoryActions[C] & string}`;

/**
 * Parsed RPC method information
 */
export interface ParsedRpcMethod {
    sessionId: string;
    category: RpcCategory;
    action: string;
    fullMethod: string;
}

/**
 * Category-based handler registration
 */
export interface CategoryHandlerConfig<TParams = any, TResponse = any> {
    category: RpcCategory;
    action: string;
    handler: RpcHandler<TParams, TResponse>;
}

/**
 * Validation result for RPC method parsing
 */
export interface RpcMethodValidation {
    valid: boolean;
    error?: string;
    parsed?: ParsedRpcMethod;
}