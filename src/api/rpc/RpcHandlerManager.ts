/**
 * Generic RPC handler manager for session and machine clients
 * Manages RPC method registration, encryption/decryption, and handler execution
 */

import { logger as defaultLogger } from '@/ui/logger';
import { decodeBase64, encodeBase64, encrypt, decrypt } from '@/api/encryption';
import {
    RpcHandler,
    RpcHandlerMap,
    RpcRequest,
    RpcHandlerConfig,
    RpcCategory,
    ParsedRpcMethod,
    RpcMethodValidation,
} from './types';
import { Socket } from 'socket.io-client';

/**
 * Valid RPC categories for remote control
 */
const VALID_CATEGORIES = new Set<RpcCategory>(['control', 'permission', 'state']);

/**
 * Valid actions per category
 */
const VALID_ACTIONS: Record<RpcCategory, Set<string>> = {
    control: new Set(['pause', 'resume', 'terminate', 'switchMode']),
    permission: new Set(['respond']),
    state: new Set(['query']),
};

export class RpcHandlerManager {
    private handlers: RpcHandlerMap = new Map();
    /** Category-based handlers for remote control (Phase 2) */
    private categoryHandlers: Map<string, RpcHandler> = new Map();
    private readonly scopePrefix: string;
    private readonly encryptionKey: Uint8Array;
    private readonly encryptionVariant: 'legacy' | 'dataKey';
    private readonly logger: (message: string, data?: any) => void;
    private socket: Socket | null = null;

    constructor(config: RpcHandlerConfig) {
        this.scopePrefix = config.scopePrefix;
        this.encryptionKey = config.encryptionKey;
        this.encryptionVariant = config.encryptionVariant;
        this.logger = config.logger || ((msg, data) => defaultLogger.debug(msg, data));
    }

    // ============================================================================
    // Category-based Handler Registration (Phase 2 Remote Control)
    // ============================================================================

    /**
     * Register a handler for a specific category and action
     * Method format: {category}.{action} (e.g., control.pause)
     * @param category - The RPC category (control, permission, state)
     * @param action - The action within the category
     * @param handler - The handler function
     */
    registerCategoryHandler<TRequest = any, TResponse = any>(
        category: RpcCategory,
        action: string,
        handler: RpcHandler<TRequest, TResponse>
    ): void {
        if (!VALID_CATEGORIES.has(category)) {
            throw new Error(`Invalid RPC category: ${category}`);
        }
        if (!VALID_ACTIONS[category].has(action)) {
            throw new Error(`Invalid action '${action}' for category '${category}'`);
        }

        const methodKey = `${category}.${action}`;
        this.categoryHandlers.set(methodKey, handler);
        this.logger(`[RPC] Registered category handler: ${methodKey}`);

        // Also register with socket if connected
        const prefixedMethod = this.getPrefixedMethod(methodKey);
        if (this.socket) {
            this.socket.emit('rpc-register', { method: prefixedMethod });
        }
    }

    /**
     * Register all control handlers at once
     */
    registerControlHandlers(handlers: {
        pause?: RpcHandler;
        resume?: RpcHandler;
        terminate?: RpcHandler;
        switchMode?: RpcHandler;
    }): void {
        if (handlers.pause) this.registerCategoryHandler('control', 'pause', handlers.pause);
        if (handlers.resume) this.registerCategoryHandler('control', 'resume', handlers.resume);
        if (handlers.terminate) this.registerCategoryHandler('control', 'terminate', handlers.terminate);
        if (handlers.switchMode) this.registerCategoryHandler('control', 'switchMode', handlers.switchMode);
    }

    /**
     * Register permission handler
     */
    registerPermissionHandler(handler: RpcHandler): void {
        this.registerCategoryHandler('permission', 'respond', handler);
    }

    /**
     * Register state query handler
     */
    registerStateHandler(handler: RpcHandler): void {
        this.registerCategoryHandler('state', 'query', handler);
    }

    /**
     * Parse and validate an RPC method name
     * Expected format: {sessionId}:{category}.{action}
     * @param fullMethod - The full method name
     * @returns Validation result with parsed method info
     */
    parseRpcMethod(fullMethod: string): RpcMethodValidation {
        const colonIndex = fullMethod.indexOf(':');
        if (colonIndex === -1) {
            return { valid: false, error: 'Invalid method format: missing session ID separator' };
        }

        const sessionId = fullMethod.substring(0, colonIndex);
        const methodPart = fullMethod.substring(colonIndex + 1);
        const dotIndex = methodPart.indexOf('.');

        if (dotIndex === -1) {
            return { valid: false, error: 'Invalid method format: missing category/action separator' };
        }

        const category = methodPart.substring(0, dotIndex) as RpcCategory;
        const action = methodPart.substring(dotIndex + 1);

        if (!VALID_CATEGORIES.has(category)) {
            return { valid: false, error: `Invalid category: ${category}` };
        }

        if (!VALID_ACTIONS[category].has(action)) {
            return { valid: false, error: `Invalid action '${action}' for category '${category}'` };
        }

        return {
            valid: true,
            parsed: {
                sessionId,
                category,
                action,
                fullMethod: methodPart,
            },
        };
    }

    /**
     * Handle a category-based RPC request
     * @param request - The RPC request with method format {sessionId}:{category}.{action}
     * @returns Encrypted response
     */
    async handleCategoryRequest(request: RpcRequest): Promise<any> {
        try {
            const validation = this.parseRpcMethod(request.method);

            if (!validation.valid || !validation.parsed) {
                this.logger('[RPC] [ERROR] Invalid method format', {
                    method: request.method,
                    error: validation.error
                });
                const errorResponse = { success: false, error: validation.error };
                return encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, errorResponse));
            }

            const { category, action, sessionId } = validation.parsed;
            const methodKey = `${category}.${action}`;
            const handler = this.categoryHandlers.get(methodKey);

            if (!handler) {
                this.logger('[RPC] [ERROR] Handler not found', { method: methodKey });
                const errorResponse = { success: false, error: `Handler not found for ${methodKey}` };
                return encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, errorResponse));
            }

            // Decrypt the incoming params
            const decryptedParams = decrypt(
                this.encryptionKey,
                this.encryptionVariant,
                decodeBase64(request.params)
            );

            // Add sessionId to params for handler context
            const paramsWithContext = { ...decryptedParams, _sessionId: sessionId };

            // Call the handler
            const result = await handler(paramsWithContext);

            // Encrypt and return the response
            return encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, result));
        } catch (error) {
            this.logger('[RPC] [ERROR] Error handling category request', { error });
            const errorResponse = {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error',
            };
            return encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, errorResponse));
        }
    }

    /**
     * Check if a category handler is registered
     * @param category - The RPC category
     * @param action - The action within the category
     */
    hasCategoryHandler(category: RpcCategory, action: string): boolean {
        return this.categoryHandlers.has(`${category}.${action}`);
    }

    /**
     * Get count of registered category handlers
     */
    getCategoryHandlerCount(): number {
        return this.categoryHandlers.size;
    }

    /**
     * Register an RPC handler for a specific method
     * @param method - The method name (without prefix)
     * @param handler - The handler function
     */
    registerHandler<TRequest = any, TResponse = any>(
        method: string,
        handler: RpcHandler<TRequest, TResponse>
    ): void {
        const prefixedMethod = this.getPrefixedMethod(method);

        // Store the handler
        this.handlers.set(prefixedMethod, handler);

        if (this.socket) {
            this.socket.emit('rpc-register', { method: prefixedMethod });
        }
    }

    /**
     * Handle an incoming RPC request
     * Supports both legacy handlers and category-based handlers (Phase 2)
     * @param request - The RPC request data
     */
    async handleRequest(
        request: RpcRequest,
    ): Promise<any> {
        try {
            // First, check if this is a category-based request (format: {sessionId}:{category}.{action})
            const validation = this.parseRpcMethod(request.method);
            if (validation.valid && validation.parsed) {
                // Try category-based handler first
                const methodKey = `${validation.parsed.category}.${validation.parsed.action}`;
                const categoryHandler = this.categoryHandlers.get(methodKey);
                if (categoryHandler) {
                    return this.handleCategoryRequest(request);
                }
            }

            // Fall back to legacy handler
            const handler = this.handlers.get(request.method);

            if (!handler) {
                this.logger('[RPC] [ERROR] Method not found', { method: request.method });
                const errorResponse = { error: 'Method not found' };
                const encryptedError = encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, errorResponse));
                return encryptedError;
            }

            // Decrypt the incoming params
            const decryptedParams = decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(request.params));

            // Call the handler
            const result = await handler(decryptedParams);

            // Encrypt and return the response
            const encryptedResponse = encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, result));
            return encryptedResponse;
        } catch (error) {
            this.logger('[RPC] [ERROR] Error handling request', { error });
            const errorResponse = {
                error: error instanceof Error ? error.message : 'Unknown error'
            };
            return encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, errorResponse));
        }
    }

    onSocketConnect(socket: Socket): void {
        this.socket = socket;
        for (const [prefixedMethod] of this.handlers) {
            socket.emit('rpc-register', { method: prefixedMethod });
        }
    }

    onSocketDisconnect(): void {
        this.socket = null;
    }

    /**
     * Get the number of registered handlers
     */
    getHandlerCount(): number {
        return this.handlers.size;
    }

    /**
     * Check if a handler is registered
     * @param method - The method name (without prefix)
     */
    hasHandler(method: string): boolean {
        const prefixedMethod = this.getPrefixedMethod(method);
        return this.handlers.has(prefixedMethod);
    }

    /**
     * Clear all handlers
     */
    clearHandlers(): void {
        this.handlers.clear();
        this.logger('Cleared all RPC handlers');
    }

    /**
     * Get the prefixed method name
     * @param method - The method name
     */
    private getPrefixedMethod(method: string): string {
        return `${this.scopePrefix}:${method}`;
    }
}

/**
 * Factory function to create an RPC handler manager
 */
export function createRpcHandlerManager(config: RpcHandlerConfig): RpcHandlerManager {
    return new RpcHandlerManager(config);
}