/**
 * Crush Server Agent Factory
 *
 * Factory function and registration for the Crush HTTP server backend.
 */

import { CrushServerBackend, type CrushServerBackendOptions } from './CrushServerBackend';
import type { AgentBackend, McpServerConfig } from '../AgentBackend';
import { agentRegistry, type AgentFactoryOptions } from '../AgentRegistry';
import { logger } from '@/ui/logger';

/**
 * Options for creating a Crush server backend
 */
export interface CrushBackendOptions extends AgentFactoryOptions {
  /** MCP servers to make available to the agent */
  mcpServers?: Record<string, McpServerConfig>;

  /** Custom crush binary path */
  command?: string;

  /** Extra arguments for crush server */
  extraArgs?: string[];
}

/**
 * Create a Crush backend using HTTP server API.
 *
 * The Crush CLI must be installed and available in PATH.
 * Uses the `crush server` command to start an HTTP server
 * that we communicate with via REST API and SSE.
 *
 * @param options - Configuration options
 * @returns AgentBackend instance for Crush
 */
export function createCrushBackend(options: CrushBackendOptions): AgentBackend {
  const backendOptions: CrushServerBackendOptions = {
    agentName: 'crush',
    cwd: options.cwd,
    env: options.env,
    mcpServers: options.mcpServers,
    command: options.command,
    extraArgs: options.extraArgs,
  };

  logger.debug('[Crush] Creating HTTP server backend with options:', {
    cwd: backendOptions.cwd,
    command: backendOptions.command || 'crush',
    mcpServerCount: options.mcpServers ? Object.keys(options.mcpServers).length : 0,
  });

  return new CrushServerBackend(backendOptions);
}

/**
 * Register Crush backend with the global agent registry.
 */
export function registerCrushAgent(): void {
  agentRegistry.register('crush', (opts) => createCrushBackend(opts));
  logger.debug('[Crush] Registered with agent registry');
}
