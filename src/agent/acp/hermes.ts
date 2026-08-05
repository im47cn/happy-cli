/**
 * Hermes ACP Backend - Hermes agent via ACP
 *
 * This module provides a factory function for creating a Hermes backend
 * that communicates using the Agent Client Protocol (ACP).
 *
 * Hermes CLI supports ACP via the `hermes acp` subcommand, which starts
 * an ACP stdio server for editor/IDE integration.
 */

import { AcpSdkBackend, type AcpSdkBackendOptions, type AcpPermissionHandler } from './AcpSdkBackend';
import type { AgentBackend, McpServerConfig } from '../AgentBackend';
import { agentRegistry, type AgentFactoryOptions } from '../AgentRegistry';
import { logger } from '@/ui/logger';

/**
 * Options for creating a Hermes ACP backend
 */
export interface HermesBackendOptions extends AgentFactoryOptions {
  /** API key for the underlying LLM provider (optional - Hermes manages its own auth) */
  apiKey?: string;

  /** OAuth token from Happy cloud (via 'happy connect hermes') - highest priority */
  cloudToken?: string;

  /** MCP servers to make available to the agent */
  mcpServers?: Record<string, McpServerConfig>;

  /** Optional permission handler for tool approval */
  permissionHandler?: AcpPermissionHandler;
}

/**
 * Create a Hermes backend using ACP (official SDK).
 *
 * The Hermes CLI must be installed and available in PATH.
 * Uses the `hermes acp` subcommand to enable ACP mode.
 *
 * @param options - Configuration options
 * @returns AgentBackend instance for Hermes
 */
export function createHermesBackend(options: HermesBackendOptions): AgentBackend {
  const hermesCommand = 'hermes';
  const hermesArgs = ['acp'];

  const backendOptions: AcpSdkBackendOptions = {
    agentName: 'hermes',
    cwd: options.cwd,
    command: hermesCommand,
    args: hermesArgs,
    env: {
      ...options.env,
      ...(options.cloudToken
        ? { HERMES_API_KEY: options.cloudToken }
        : options.apiKey
          ? { HERMES_API_KEY: options.apiKey }
          : {}),
    },
    mcpServers: options.mcpServers,
    permissionHandler: options.permissionHandler,
  };

  logger.debug('[Hermes] Creating ACP SDK backend with options:', {
    cwd: backendOptions.cwd,
    command: backendOptions.command,
    args: backendOptions.args,
    hasCloudToken: !!options.cloudToken,
    mcpServerCount: options.mcpServers ? Object.keys(options.mcpServers).length : 0,
  });

  return new AcpSdkBackend(backendOptions);
}

/**
 * Register Hermes backend with the global agent registry.
 *
 * This function should be called during application initialization
 * to make the Hermes agent available for use.
 */
export function registerHermesAgent(): void {
  agentRegistry.register('hermes', (opts) => createHermesBackend(opts));
  logger.debug('[Hermes] Registered with agent registry');
}
