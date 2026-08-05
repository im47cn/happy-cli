/**
 * Crush Types
 *
 * Centralized type definitions for Crush integration.
 */

/**
 * Permission mode for tool approval
 */
export type PermissionMode = 'default' | 'read-only' | 'safe-yolo' | 'yolo';

/**
 * Mode configuration for Crush messages
 */
export interface CrushMode {
  permissionMode: PermissionMode;
  originalUserMessage?: string;
}

/**
 * Message payload for sending messages to mobile app
 */
export interface CrushMessagePayload {
  type: 'message';
  message: string;
  id: string;
  options?: string[];
}
