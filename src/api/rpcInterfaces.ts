/**
 * @fileoverview RPC Interface Definitions for Remote Control
 * @input Design document 2.2 RPC interface specification
 * @output TypeScript interface definitions for CLI RPC handlers
 * @pos Core API layer providing type contracts for remote control communication
 *
 * 一旦我被更新，务必更新我的开头注释，以及所属的文件夹的CLAUDE.md。
 */

import { z } from 'zod';

// ============================================================================
// RPC Method Naming Convention
// ============================================================================
// Format: {sessionId}:{category}.{action}
// Categories: control, permission, state
// Examples: abc123:control.pause, abc123:permission.respond

// ============================================================================
// Common Types
// ============================================================================

/**
 * Standard RPC response for operations that return success/failure
 */
export const RpcSuccessResponseSchema = z.object({
  /** Whether the operation succeeded */
  success: z.boolean(),
  /** Error message if operation failed */
  error: z.string().optional(),
});

export type RpcSuccessResponse = z.infer<typeof RpcSuccessResponseSchema>;

// ============================================================================
// Control Category - Session Execution Control
// ============================================================================

/**
 * Parameters for control.pause RPC method
 * Method: {sessionId}:control.pause
 * Purpose: Pause the current AI agent execution
 */
export const ControlPauseParamsSchema = z.object({});

export type ControlPauseParams = z.infer<typeof ControlPauseParamsSchema>;

/**
 * Response for control.pause RPC method
 */
export type ControlPauseResponse = RpcSuccessResponse;

/**
 * Parameters for control.resume RPC method
 * Method: {sessionId}:control.resume
 * Purpose: Resume paused AI agent execution
 */
export const ControlResumeParamsSchema = z.object({});

export type ControlResumeParams = z.infer<typeof ControlResumeParamsSchema>;

/**
 * Response for control.resume RPC method
 */
export type ControlResumeResponse = RpcSuccessResponse;

/**
 * Parameters for control.terminate RPC method
 * Method: {sessionId}:control.terminate
 * Purpose: Terminate the current AI session and cleanup resources
 */
export const ControlTerminateParamsSchema = z.object({});

export type ControlTerminateParams = z.infer<typeof ControlTerminateParamsSchema>;

/**
 * Response for control.terminate RPC method
 */
export type ControlTerminateResponse = RpcSuccessResponse;

/**
 * Session mode - local (terminal) or remote (mobile-controlled)
 */
export const SessionModeSchema = z.enum(['local', 'remote']);

export type SessionMode = z.infer<typeof SessionModeSchema>;

/**
 * Parameters for control.switchMode RPC method
 * Method: {sessionId}:control.switchMode
 * Purpose: Switch session between local (terminal) and remote (mobile) modes
 */
export const ControlSwitchModeParamsSchema = z.object({
  /** Target mode to switch to */
  mode: SessionModeSchema,
});

export type ControlSwitchModeParams = z.infer<typeof ControlSwitchModeParamsSchema>;

/**
 * Response for control.switchMode RPC method
 */
export type ControlSwitchModeResponse = RpcSuccessResponse;

// ============================================================================
// Permission Category - Tool Permission Approval
// ============================================================================

/**
 * Permission decision options
 */
export const PermissionDecisionSchema = z.enum([
  'approved',           // One-time approval
  'approved_for_session', // Approve and remember for this session
  'denied',             // One-time denial
  'abort',              // Abort current operation
]);

export type PermissionDecision = z.infer<typeof PermissionDecisionSchema>;

/**
 * Permission mode options (matches existing PermissionMode type)
 */
export const PermissionModeSchema = z.enum([
  'default',
  'acceptEdits',
  'bypassPermissions',
]);

export type PermissionModeType = z.infer<typeof PermissionModeSchema>;

/**
 * Parameters for permission.respond RPC method
 * Method: {sessionId}:permission.respond
 * Purpose: Respond to a tool permission request from the AI agent
 */
export const PermissionRespondParamsSchema = z.object({
  /** Unique ID of the permission request */
  id: z.string(),
  /** Whether the permission is approved */
  approved: z.boolean(),
  /** Optional reason for denial */
  reason: z.string().optional(),
  /** Optional permission mode to set */
  mode: PermissionModeSchema.optional(),
  /** Optional tools to add to allowed list (for "approve and remember") */
  allowTools: z.array(z.string()).optional(),
});

export type PermissionRespondParams = z.infer<typeof PermissionRespondParamsSchema>;

/**
 * Response for permission.respond RPC method
 */
export type PermissionRespondResponse = RpcSuccessResponse;

// ============================================================================
// State Category - Session State Query
// ============================================================================

/**
 * Execution state of the AI agent
 */
export const ExecutionStateSchema = z.enum([
  'idle',     // Ready for input, not processing
  'thinking', // AI is processing/generating
  'waiting',  // Waiting for permission approval
  'paused',   // Session is paused by user
]);

export type ExecutionState = z.infer<typeof ExecutionStateSchema>;

/**
 * AI backend type
 */
export const BackendTypeSchema = z.enum(['claude', 'codex', 'gemini']);

export type BackendType = z.infer<typeof BackendTypeSchema>;

/**
 * Parameters for state.query RPC method
 * Method: {sessionId}:state.query
 * Purpose: Query the current state of the AI session
 */
export const StateQueryParamsSchema = z.object({});

export type StateQueryParams = z.infer<typeof StateQueryParamsSchema>;

/**
 * Response for state.query RPC method
 * Returns current session state information
 */
export const StateQueryResponseSchema = z.object({
  /** Current session mode (local/remote) */
  mode: SessionModeSchema,
  /** Current execution state */
  state: ExecutionStateSchema,
  /** AI backend type */
  backend: BackendTypeSchema,
  /** Current model name (optional, e.g., for Gemini) */
  model: z.string().optional(),
  /** Currently executing tool name (if waiting for permission) */
  currentTool: z.string().optional(),
});

export type StateQueryResponse = z.infer<typeof StateQueryResponseSchema>;

// ============================================================================
// Handler Interfaces for CLI Implementation
// ============================================================================

/**
 * Control RPC handlers interface
 * Implemented by CLI to handle session execution control
 */
export interface ControlRpcHandlers {
  /**
   * Pause the current AI agent execution
   * Sends abort signal to Claude SDK
   */
  pause(params: ControlPauseParams): Promise<ControlPauseResponse>;

  /**
   * Resume paused AI agent execution
   */
  resume(params: ControlResumeParams): Promise<ControlResumeResponse>;

  /**
   * Terminate the session and cleanup resources
   */
  terminate(params: ControlTerminateParams): Promise<ControlTerminateResponse>;

  /**
   * Switch session mode between local and remote
   */
  switchMode(params: ControlSwitchModeParams): Promise<ControlSwitchModeResponse>;
}

/**
 * Permission RPC handlers interface
 * Implemented by CLI to handle permission approval responses
 */
export interface PermissionRpcHandlers {
  /**
   * Respond to a tool permission request
   * Resolves the pending permission promise in PermissionHandler
   */
  respond(params: PermissionRespondParams): Promise<PermissionRespondResponse>;
}

/**
 * State RPC handlers interface
 * Implemented by CLI to handle state queries
 */
export interface StateRpcHandlers {
  /**
   * Query current session state
   * Returns mode, execution state, backend type, and model info
   */
  query(params: StateQueryParams): Promise<StateQueryResponse>;
}

// ============================================================================
// RPC Method Type Map
// ============================================================================

/**
 * Map of RPC method names to their parameter and response types
 * Used for type-safe RPC handler registration and invocation
 */
export interface RpcMethodMap {
  'control.pause': {
    params: ControlPauseParams;
    response: ControlPauseResponse;
  };
  'control.resume': {
    params: ControlResumeParams;
    response: ControlResumeResponse;
  };
  'control.terminate': {
    params: ControlTerminateParams;
    response: ControlTerminateResponse;
  };
  'control.switchMode': {
    params: ControlSwitchModeParams;
    response: ControlSwitchModeResponse;
  };
  'permission.respond': {
    params: PermissionRespondParams;
    response: PermissionRespondResponse;
  };
  'state.query': {
    params: StateQueryParams;
    response: StateQueryResponse;
  };
}

/**
 * RPC method name type
 */
export type RpcMethodName = keyof RpcMethodMap;

/**
 * Extract parameter type for a given RPC method
 */
export type RpcParams<M extends RpcMethodName> = RpcMethodMap[M]['params'];

/**
 * Extract response type for a given RPC method
 */
export type RpcResponse<M extends RpcMethodName> = RpcMethodMap[M]['response'];

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Parse a full RPC method name into session ID and method name
 * @param fullMethod Full method name like "abc123:control.pause"
 * @returns Parsed session ID and method name, or null if invalid format
 */
export function parseRpcMethodName(fullMethod: string): {
  sessionId: string;
  method: RpcMethodName;
} | null {
  const colonIndex = fullMethod.indexOf(':');
  if (colonIndex === -1) return null;

  const sessionId = fullMethod.substring(0, colonIndex);
  const method = fullMethod.substring(colonIndex + 1);

  // Validate method name
  const validMethods = new Set<string>([
    'control.pause',
    'control.resume',
    'control.terminate',
    'control.switchMode',
    'permission.respond',
    'state.query',
  ]);

  if (!validMethods.has(method)) return null;

  return { sessionId, method: method as RpcMethodName };
}

/**
 * Build a full RPC method name from session ID and method name
 * @param sessionId Session ID
 * @param method RPC method name
 * @returns Full method name like "abc123:control.pause"
 */
export function buildRpcMethodName(sessionId: string, method: RpcMethodName): string {
  return `${sessionId}:${method}`;
}

// ============================================================================
// Validation Schemas Map
// ============================================================================

/**
 * Map of RPC method names to their parameter validation schemas
 * Used for runtime validation of RPC requests
 */
export const RpcParamsSchemaMap: Record<RpcMethodName, z.ZodSchema> = {
  'control.pause': ControlPauseParamsSchema,
  'control.resume': ControlResumeParamsSchema,
  'control.terminate': ControlTerminateParamsSchema,
  'control.switchMode': ControlSwitchModeParamsSchema,
  'permission.respond': PermissionRespondParamsSchema,
  'state.query': StateQueryParamsSchema,
};

/**
 * Validate RPC parameters for a given method
 * @param method RPC method name
 * @param params Parameters to validate
 * @returns Validated parameters or throws ZodError
 */
export function validateRpcParams<M extends RpcMethodName>(
  method: M,
  params: unknown
): RpcParams<M> {
  const schema = RpcParamsSchemaMap[method];
  return schema.parse(params) as RpcParams<M>;
}
