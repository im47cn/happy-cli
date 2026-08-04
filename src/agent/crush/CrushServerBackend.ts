/**
 * Crush Server Backend - Crush agent via HTTP server API
 *
 * This module provides a backend implementation that communicates with
 * the Crush server (`crush server`) over HTTP. Crush exposes a REST API
 * with SSE streaming for events.
 *
 * API endpoints used:
 * - POST /workspaces - Create workspace
 * - POST /workspaces/{id}/agent/init - Initialize agent
 * - POST /workspaces/{id}/sessions - Create session
 * - POST /workspaces/{id}/agent - Send message (fire-and-forget)
 * - GET  /workspaces/{id}/events?client_id={uuid} - SSE event stream
 * - POST /workspaces/{id}/agent/sessions/{sid}/cancel - Cancel session
 * - POST /workspaces/{id}/permissions/grant - Grant permission
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir, platform } from 'node:os';
import http from 'node:http';
import net from 'node:net';
import type { RequestOptions } from 'node:http';
import type {
  AgentBackend,
  AgentMessage,
  AgentMessageHandler,
  SessionId,
  StartSessionResult,
  McpServerConfig,
} from '../AgentBackend';
import { logger } from '@/ui/logger';

/**
 * Configuration for CrushServerBackend
 */
export interface CrushServerBackendOptions {
  /** Agent name for identification */
  agentName: string;

  /** Working directory for the agent */
  cwd: string;

  /** Environment variables to pass to the agent */
  env?: Record<string, string>;

  /** MCP servers (passed but may not be used by Crush server) */
  mcpServers?: Record<string, McpServerConfig>;

  /** Custom crush binary path (defaults to 'crush') */
  command?: string;

  /** Extra arguments to pass to `crush server` */
  extraArgs?: string[];
}

/** Workspace info returned by the Crush server */
interface CrushWorkspace {
  id: string;
  path: string;
}

/** Session info returned by the Crush server */
interface CrushSession {
  id: string;
  title?: string;
}

/**
 * Event payload from SSE stream
 */
export interface CrushEvent {
  type: string;
  [key: string]: unknown;
}

/**
 * Pure function that maps a Crush server event to an AgentMessage.
 * Returns null if the event type is unknown or has no meaningful data.
 *
 * Extracted from CrushServerBackend for testability.
 */
export function mapCrushEventToAgentMessage(event: CrushEvent): AgentMessage | null {
  switch (event.type) {
    case 'agent_message_chunk': {
      const textDelta = (event as any).text || (event as any).delta || '';
      if (textDelta) {
        return { type: 'model-output', textDelta };
      }
      return null;
    }

    case 'agent_message': {
      const text = (event as any).text || (event as any).content || '';
      if (text) {
        return { type: 'model-output', fullText: text };
      }
      return null;
    }

    case 'tool_call': {
      const toolName = (event as any).name || (event as any).tool || 'unknown';
      const callId = (event as any).id || (event as any).call_id || randomUUID();
      const args = (event as any).input || (event as any).arguments || {};
      return { type: 'tool-call', toolName, args, callId };
    }

    case 'tool_result': {
      const toolName = (event as any).name || (event as any).tool || 'unknown';
      const callId = (event as any).id || (event as any).call_id || randomUUID();
      const result = (event as any).output || (event as any).result;
      return { type: 'tool-result', toolName, result, callId };
    }

    case 'agent_started':
    case 'agent_busy': {
      return { type: 'status', status: 'running' };
    }

    case 'agent_idle':
    case 'agent_finished': {
      return { type: 'status', status: 'idle' };
    }

    case 'agent_error': {
      const detail = (event as any).error || (event as any).message || 'Unknown error';
      return { type: 'status', status: 'error', detail };
    }

    case 'permission_request': {
      const id = (event as any).id || randomUUID();
      const reason = (event as any).reason || 'Permission requested';
      const payload = event;
      return { type: 'permission-request', id, reason, payload };
    }

    case 'file_edit':
    case 'patch_applied': {
      const description = (event as any).description || 'File edited';
      const diff = (event as any).diff;
      const path = (event as any).path;
      return { type: 'fs-edit', description, diff, path };
    }

    default:
      return null;
  }
}

/**
 * Crush backend using HTTP server API
 *
 * Spawns `crush server` as a subprocess with a Unix socket,
 * then communicates via HTTP requests and SSE streaming.
 */
export class CrushServerBackend implements AgentBackend {
  private listeners: AgentMessageHandler[] = [];
  private process: ChildProcess | null = null;
  private disposed = false;
  private socketPath: string = '';
  private baseUrl: string = '';
  private workspaceId: string | null = null;
  private clientId: string = randomUUID();
  private abortController: AbortController | null = null;

  constructor(private options: CrushServerBackendOptions) {
  }

  onMessage(handler: AgentMessageHandler): void {
    this.listeners.push(handler);
  }

  offMessage(handler: AgentMessageHandler): void {
    const index = this.listeners.indexOf(handler);
    if (index !== -1) {
      this.listeners.splice(index, 1);
    }
  }

  private emit(msg: AgentMessage): void {
    if (this.disposed) return;
    for (const listener of this.listeners) {
      try {
        listener(msg);
      } catch (error) {
        logger.warn('[CrushServerBackend] Error in message handler:', error);
      }
    }
  }

  /**
   * Start the crush server subprocess and wait for it to be ready
   */
  private async startCrushServer(): Promise<void> {
    // Use a Unix socket on Unix-like systems, TCP on Windows
    if (platform() === 'win32') {
      // Find a free TCP port upfront so we know the actual port
      this.serverPort = await this.findFreePort();
      this.baseUrl = `http://127.0.0.1:${this.serverPort}`;
    } else {
      // Use a Unix domain socket
      this.socketPath = join(tmpdir(), `crush-happy-${randomUUID()}.sock`);
      this.baseUrl = `http+unix://${encodeURIComponent(this.socketPath)}`;
    }

    const command = this.options.command || 'crush';
    const args = ['server', '--host', platform() === 'win32' ? `tcp://127.0.0.1:${this.serverPort}` : `unix://${this.socketPath}`];
    if (this.options.extraArgs) {
      args.push(...this.options.extraArgs);
    }

    logger.debug(`[CrushServerBackend] Starting crush server: ${command} ${args.join(' ')}`);

    this.process = spawn(command, args, {
      cwd: this.options.cwd,
      env: { ...process.env, ...this.options.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (this.process.stderr) {
      this.process.stderr.on('data', (data: Buffer) => {
        const text = data.toString().trim();
        if (text) {
          logger.debug(`[CrushServerBackend] Server stderr: ${text}`);
        }
      });
    }

    this.process.on('error', (err) => {
      logger.debug(`[CrushServerBackend] Process error:`, err);
      this.emit({ type: 'status', status: 'error', detail: err.message });
    });

    this.process.on('exit', (code, signal) => {
      if (!this.disposed && code !== 0 && code !== null) {
        logger.debug(`[CrushServerBackend] Process exited with code ${code}, signal ${signal}`);
        this.emit({ type: 'status', status: 'stopped', detail: `Exit code: ${code}` });
      }
    });

    // Wait for the server to be ready by polling the health endpoint
    await this.waitForServerReady();
  }

  /**
   * Poll the health endpoint until the server is ready
   */
  private async waitForServerReady(maxRetries: number = 60, retryDelayMs: number = 500): Promise<void> {
    for (let i = 0; i < maxRetries; i++) {
      if (this.disposed || !this.process) {
        throw new Error('Server process terminated before becoming ready');
      }
      try {
        const health = await this.httpGet('/health');
        if (health.ok) {
          logger.debug('[CrushServerBackend] Server is ready');
          return;
        }
      } catch {
        // Server not ready yet, wait and retry
      }
      await new Promise(resolve => setTimeout(resolve, retryDelayMs));
    }
    throw new Error('Crush server failed to become ready within timeout');
  }

  /**
   * Make an HTTP request to the crush server
   * Uses Node's http module with Unix socket support
   */
  private async httpRequest(
    method: string,
    path: string,
    body?: unknown
  ): Promise<any> {
    const bodyStr = body ? JSON.stringify(body) : undefined;

    return new Promise<any>((resolve, reject) => {
      const options: RequestOptions = {
        method,
        path,
        headers: {
          'Content-Type': 'application/json',
          ...(bodyStr ? { 'Content-Length': Buffer.byteLength(bodyStr) } : {}),
        },
      };

      let socketPath: string | undefined;
      let hostname: string;
      let port: number;

      if (this.socketPath) {
        socketPath = this.socketPath;
        hostname = 'localhost';
        port = 80;
      } else {
        // TCP mode - parse from baseUrl
        hostname = '127.0.0.1';
        port = this.serverPort || 0;
      }

      if (socketPath) {
        options.socketPath = socketPath;
      }

      const req = http.request(
        socketPath
          ? { ...options, socketPath }
          : { ...options, hostname, port },
        (res) => {
          let data = '';
          res.on('data', (chunk) => { data += chunk; });
          res.on('end', () => {
            if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
              try {
                resolve(data ? JSON.parse(data) : {});
              } catch {
                resolve(data);
              }
            } else if (res.statusCode === 404) {
              resolve(null);
            } else {
              reject(new Error(`HTTP ${res.statusCode}: ${data}`));
            }
          });
        }
      );

      req.on('error', reject);

      if (bodyStr) {
        req.write(bodyStr);
      }
      req.end();
    });
  }

  private async httpGet(path: string): Promise<{ ok: boolean; data?: any }> {
    try {
      const data = await this.httpRequest('GET', path);
      return { ok: true, data };
    } catch {
      return { ok: false };
    }
  }

  /** Track the TCP server port (if using TCP mode) */
  private serverPort: number = 0;

  /**
   * Find a free TCP port by opening a server on port 0 and immediately closing it.
   * There's a small TOCTOU race (port could be taken between close and crush bind),
   * but it's far more reliable than hardcoding port 0 and never discovering the real port.
   */
  private findFreePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = net.createServer();
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        server.close(() => resolve(port));
      });
      server.on('error', reject);
    });
  }

  /**
   * Subscribe to SSE events from the server
   */
  private async subscribeToEvents(): Promise<void> {
    const path = `/workspaces/${this.workspaceId}/events?client_id=${this.clientId}`;

    const options: RequestOptions = {
      method: 'GET',
      path,
      headers: {
        'Accept': 'text/event-stream',
      },
    };

    if (this.socketPath) {
      options.socketPath = this.socketPath;
    }

    this.abortController = new AbortController();

    const requestOpts = this.socketPath
      ? { ...options, socketPath: this.socketPath, signal: this.abortController.signal }
      : { ...options, hostname: '127.0.0.1', port: this.serverPort, signal: this.abortController.signal };

    const req = http.request(
      requestOpts,
      (res) => {
        let buffer = '';

        res.on('data', (chunk: Buffer) => {
          buffer += chunk.toString();
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const jsonStr = line.slice(6).trim();
              if (jsonStr) {
                try {
                  const event = JSON.parse(jsonStr);
                  this.handleServerEvent(event);
                } catch {
                  // Ignore parse errors
                }
              }
            }
          }
        });

        res.on('end', () => {
          logger.debug('[CrushServerBackend] SSE stream ended');
        });

        res.on('error', (err) => {
          logger.debug('[CrushServerBackend] SSE stream error:', err);
        });
      }
    );

    req.on('error', (err) => {
      logger.debug('[CrushServerBackend] SSE request error:', err);
    });

    req.end();
  }

  /**
   * Handle an event from the crush server SSE stream
   * Maps crush events to AgentMessage types
   */
  private handleServerEvent(event: CrushEvent): void {
    logger.debug(`[CrushServerBackend] Event received: ${event.type}`);

    const message = mapCrushEventToAgentMessage(event);
    if (message) {
      this.emit(message);
    } else {
      logger.debug(`[CrushServerBackend] Unhandled event type: ${event.type}`);
    }
  }

  async startSession(_initialPrompt?: string): Promise<StartSessionResult> {
    if (this.disposed) {
      throw new Error('Backend has been disposed');
    }

    const sessionId = randomUUID();
    this.emit({ type: 'status', status: 'starting' });

    try {
      // Start the crush server
      await this.startCrushServer();

      // Create a workspace for this working directory
      const workspace = await this.httpRequest('POST', '/workspaces', {
        path: this.options.cwd,
      }) as CrushWorkspace;
      this.workspaceId = workspace.id;
      logger.debug(`[CrushServerBackend] Workspace created: ${this.workspaceId}`);

      // Initialize the agent
      await this.httpRequest('POST', `/workspaces/${this.workspaceId}/agent/init`, {
        interactive: false,
      });

      // Create a session
      const session = await this.httpRequest('POST', `/workspaces/${this.workspaceId}/sessions`, {
        title: 'Happy Session',
      }) as CrushSession;
      this.crushSessionId = session.id;
      logger.debug(`[CrushServerBackend] Session created: ${this.crushSessionId}`);

      // Subscribe to events
      await this.subscribeToEvents();

      this.emit({ type: 'status', status: 'idle' });

      return { sessionId: this.crushSessionId };
    } catch (error) {
      logger.debug('[CrushServerBackend] Failed to start session:', error);
      this.emit({ type: 'status', status: 'error', detail: error instanceof Error ? error.message : 'Unknown error' });
      throw error;
    }
  }

  /** Track the crush session ID */
  private crushSessionId: string | null = null;

  async sendPrompt(_sessionId: SessionId, prompt: string): Promise<void> {
    if (!this.workspaceId) {
      throw new Error('No workspace created');
    }

    this.emit({ type: 'status', status: 'running' });

    await this.httpRequest('POST', `/workspaces/${this.workspaceId}/agent`, {
      type: 'user',
      content: prompt,
      session_id: this.crushSessionId,
    });
  }

  async cancel(sessionId: SessionId): Promise<void> {
    if (!this.workspaceId) return;

    try {
      await this.httpRequest('POST', `/workspaces/${this.workspaceId}/agent/sessions/${sessionId}/cancel`);
      this.emit({ type: 'status', status: 'idle' });
    } catch (error) {
      logger.debug('[CrushServerBackend] Error canceling session:', error);
    }
  }

  async respondToPermission(requestId: string, approved: boolean): Promise<void> {
    if (!this.workspaceId) return;

    try {
      await this.httpRequest('POST', `/workspaces/${this.workspaceId}/permissions/grant`, {
        id: requestId,
        granted: approved,
      });
    } catch (error) {
      logger.debug('[CrushServerBackend] Error responding to permission:', error);
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;

    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }

    if (this.process) {
      try {
        this.process.kill('SIGTERM');
        await new Promise(resolve => setTimeout(resolve, 500));
        if (!this.process.killed) {
          this.process.kill('SIGKILL');
        }
      } catch {
        // Process may already be dead
      }
      this.process = null;
    }

    // Clean up the Unix socket file (it persists if the process was SIGKILL'd)
    if (this.socketPath) {
      try {
        const fs = await import('node:fs/promises');
        await fs.unlink(this.socketPath);
      } catch {
        // ENOENT is expected if the process cleaned up after itself
      }
    }

    this.listeners = [];
  }
}
