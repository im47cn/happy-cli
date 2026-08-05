/**
 * Hermes Types
 *
 * Centralized type definitions for Hermes integration.
 */

/**
 * Permission mode for tool approval
 */
export type PermissionMode = 'default' | 'read-only' | 'safe-yolo' | 'yolo';

/**
 * Mode configuration for Hermes messages
 */
export interface HermesMode {
  permissionMode: PermissionMode;
  originalUserMessage?: string;
}

/**
 * Message payload for sending messages to mobile app
 */
export interface HermesMessagePayload {
  type: 'message';
  message: string;
  id: string;
  options?: string[];
}
