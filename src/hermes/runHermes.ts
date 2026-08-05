/**
 * Hermes CLI Entry Point
 *
 * This module provides the main entry point for running the Hermes agent
 * through Happy CLI. It manages the agent lifecycle, session state, and
 * communication with the Happy server and mobile app.
 *
 * Hermes is an ACP-compatible AI coding agent that communicates via
 * the `hermes acp` stdio server.
 */

import { render } from 'ink';
import React from 'react';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { resolve } from 'node:path';

import { ApiClient } from '@/api/api';
import { logger } from '@/ui/logger';
import { Credentials, readSettings } from '@/persistence';
import { AgentState, Metadata } from '@/api/types';
import { initialMachineMetadata } from '@/daemon/run';
import { configuration } from '@/configuration';
import packageJson from '../../package.json';
import { MessageQueue2 } from '@/utils/MessageQueue2';
import { hashObject } from '@/utils/deterministicJson';
import { projectPath } from '@/projectPath';
import { startHappyServer } from '@/claude/utils/startHappyServer';
import { MessageBuffer } from '@/ui/ink/messageBuffer';
import { notifyDaemonSessionStarted } from '@/daemon/controlClient';
import { registerKillSessionHandler } from '@/claude/registerKillSessionHandler';
import { stopCaffeinate } from '@/utils/caffeinate';

import { createHermesBackend } from '@/agent/acp/hermes';
import type { AgentBackend, AgentMessage } from '@/agent/AgentBackend';
import { HermesDisplay } from '@/ui/ink/HermesDisplay';
import { HermesPermissionHandler } from '@/hermes/utils/permissionHandler';
import type { PermissionMode, HermesMode, HermesMessagePayload } from '@/hermes/types';
import { CHANGE_TITLE_INSTRUCTION } from '@/hermes/constants';
import { join } from 'node:path';


/**
 * Main entry point for the hermes command with ink UI
 */
export async function runHermes(opts: {
  credentials: Credentials;
  startedBy?: 'daemon' | 'terminal';
}): Promise<void> {
  const sessionTag = randomUUID();
  const api = await ApiClient.create(opts.credentials);

  //
  // Machine
  //

  const settings = await readSettings();
  const machineId = settings?.machineId;
  if (!machineId) {
    console.error(`[START] No machine ID found in settings. Please report this issue on https://github.com/slopus/happy-cli/issues`);
    process.exit(1);
  }
  logger.debug(`Using machineId: ${machineId}`);
  await api.getOrCreateMachine({
    machineId,
    metadata: initialMachineMetadata
  });

  //
  // Fetch Hermes cloud token (from 'happy connect hermes')
  //
  let cloudToken: string | undefined = undefined;
  try {
    const vendorToken = await api.getVendorToken('hermes');
    if (vendorToken?.oauth?.access_token) {
      cloudToken = vendorToken.oauth.access_token;
      logger.debug('[Hermes] Using OAuth token from Happy cloud');
    }
  } catch (error) {
    logger.debug('[Hermes] Failed to fetch cloud token:', error);
  }

  //
  // Create session
  //

  const state: AgentState = {
    controlledByUser: false,
  };
  const metadata: Metadata = {
    path: process.cwd(),
    host: os.hostname(),
    version: packageJson.version,
    os: os.platform(),
    machineId: machineId,
    homeDir: os.homedir(),
    happyHomeDir: configuration.happyHomeDir,
    happyLibDir: projectPath(),
    happyToolsDir: resolve(projectPath(), 'tools', 'unpacked'),
    startedFromDaemon: opts.startedBy === 'daemon',
    hostPid: process.pid,
    startedBy: opts.startedBy || 'terminal',
    lifecycleState: 'running',
    lifecycleStateSince: Date.now(),
    flavor: 'hermes'
  };
  const response = await api.getOrCreateSession({ tag: sessionTag, metadata, state });
  const session = api.sessionSyncClient(response);

  // Report to daemon
  try {
    const result = await notifyDaemonSessionStarted(response.id, metadata);
    if (result.error) {
      logger.debug(`[START] Failed to report to daemon:`, result.error);
    }
  } catch (error) {
    logger.debug('[START] Failed to report to daemon:', error);
  }

  const messageQueue = new MessageQueue2<HermesMode>((mode) => hashObject({
    permissionMode: mode.permissionMode,
  }));

  let currentPermissionMode: PermissionMode | undefined = undefined;

  session.onUserMessage((message) => {
    let messagePermissionMode = currentPermissionMode;
    if (message.meta?.permissionMode) {
      const validModes: PermissionMode[] = ['default', 'read-only', 'safe-yolo', 'yolo'];
      if (validModes.includes(message.meta.permissionMode as PermissionMode)) {
        messagePermissionMode = message.meta.permissionMode as PermissionMode;
        currentPermissionMode = messagePermissionMode;
        updatePermissionMode(messagePermissionMode);
        logger.debug(`[Hermes] Permission mode updated from user message to: ${currentPermissionMode}`);
      }
    }

    if (currentPermissionMode === undefined) {
      currentPermissionMode = 'default';
      updatePermissionMode('default');
    }

    const originalUserMessage = message.content.text;
    let fullPrompt = originalUserMessage;
    if (isFirstMessage && message.meta?.appendSystemPrompt) {
      fullPrompt = message.meta.appendSystemPrompt + '\n\n' + originalUserMessage + '\n\n' + CHANGE_TITLE_INSTRUCTION;
      isFirstMessage = false;
    }

    const mode: HermesMode = {
      permissionMode: messagePermissionMode || 'default',
      originalUserMessage,
    };
    messageQueue.push(fullPrompt, mode);
  });

  let thinking = false;
  session.keepAlive(thinking, 'remote');
  const keepAliveInterval = setInterval(() => {
    session.keepAlive(thinking, 'remote');
  }, 2000);

  let isFirstMessage = true;

  const sendReady = () => {
    session.sendSessionEvent({ type: 'ready' });
    try {
      api.push().sendToAllDevices(
        "It's ready!",
        'Hermes is waiting for your command',
        { sessionId: session.sessionId }
      );
    } catch (pushError) {
      logger.debug('[Hermes] Failed to send ready push', pushError);
    }
  };

  const emitReadyIfIdle = (): boolean => {
    if (shouldExit) return false;
    if (thinking) return false;
    if (isResponseInProgress) return false;
    if (messageQueue.size() > 0) return false;
    sendReady();
    return true;
  };

  //
  // Abort handling
  //

  let abortController = new AbortController();
  let shouldExit = false;
  let hermesBackend: AgentBackend | null = null;
  let acpSessionId: string | null = null;

  async function handleAbort() {
    logger.debug('[Hermes] Abort requested - stopping current task');
    session.sendCodexMessage({
      type: 'turn_aborted',
      id: randomUUID(),
    });
    try {
      abortController.abort();
      messageQueue.reset();
      if (hermesBackend && acpSessionId) {
        await hermesBackend.cancel(acpSessionId);
      }
      logger.debug('[Hermes] Abort completed - session remains active');
    } catch (error) {
      logger.debug('[Hermes] Error during abort:', error);
    } finally {
      abortController = new AbortController();
    }
  }

  const handleKillSession = async () => {
    logger.debug('[Hermes] Kill session requested - terminating process');
    await handleAbort();

    try {
      if (session) {
        session.updateMetadata((currentMetadata) => ({
          ...currentMetadata,
          lifecycleState: 'archived',
          lifecycleStateSince: Date.now(),
          archivedBy: 'cli',
          archiveReason: 'User terminated'
        }));
        session.sendSessionDeath();
        await session.flush();
        await session.close();
      }

      stopCaffeinate();
      happyServer.stop();

      if (hermesBackend) {
        await hermesBackend.dispose();
      }

      process.exit(0);
    } catch (error) {
      logger.debug('[Hermes] Error during session termination:', error);
      process.exit(1);
    }
  };

  session.rpcHandlerManager.registerHandler('abort', handleAbort);
  registerKillSessionHandler(session.rpcHandlerManager, handleKillSession);

  //
  // Initialize Ink UI
  //

  const messageBuffer = new MessageBuffer();
  const hasTTY = process.stdout.isTTY && process.stdin.isTTY;
  let inkInstance: ReturnType<typeof render> | null = null;

  if (hasTTY) {
    console.clear();
    const DisplayComponent = () => {
      return React.createElement(HermesDisplay, {
        messageBuffer,
        logPath: process.env.DEBUG ? logger.getLogPath() : undefined,
        onExit: async () => {
          shouldExit = true;
          await handleAbort();
        }
      });
    };
    inkInstance = render(React.createElement(DisplayComponent), {
      exitOnCtrlC: false,
      patchConsole: false
    });
  }

  if (hasTTY) {
    process.stdin.resume();
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
    }
    process.stdin.setEncoding('utf8');
  }

  //
  // Start Happy MCP server and create Hermes backend
  //

  const happyServer = await startHappyServer(session);
  const bridgeCommand = join(projectPath(), 'bin', 'happy-mcp.mjs');
  const mcpServers = {
    happy: {
      command: bridgeCommand,
      args: ['--url', happyServer.url]
    }
  };

  const permissionHandler = new HermesPermissionHandler(session);

  const updatePermissionMode = (mode: PermissionMode) => {
    permissionHandler.setPermissionMode(mode);
  };

  let accumulatedResponse = '';
  let isResponseInProgress = false;

  function setupHermesMessageHandler(backend: AgentBackend): void {
    backend.onMessage((msg: AgentMessage) => {
      switch (msg.type) {
        case 'model-output':
          if (msg.textDelta) {
            if (!isResponseInProgress) {
              messageBuffer.removeLastMessage('system');
              messageBuffer.addMessage(msg.textDelta, 'assistant');
              isResponseInProgress = true;
            } else {
              messageBuffer.updateLastMessage(msg.textDelta, 'assistant');
            }
            accumulatedResponse += msg.textDelta;
          }
          break;

        case 'status':
          logger.debug(`[hermes] Status changed: ${msg.status}${msg.detail ? ` - ${msg.detail}` : ''}`);

          if (msg.status === 'error') {
            session.sendCodexMessage({
              type: 'turn_aborted',
              id: randomUUID(),
            });
          }

          if (msg.status === 'running') {
            thinking = true;
            session.keepAlive(thinking, 'remote');
            session.sendCodexMessage({
              type: 'task_started',
              id: randomUUID(),
            });
            messageBuffer.addMessage('Thinking...', 'system');
          } else if (msg.status === 'idle' || msg.status === 'stopped') {
            thinking = false;
            session.keepAlive(thinking, 'remote');

            if (isResponseInProgress && accumulatedResponse.trim()) {
              const messagePayload: HermesMessagePayload = {
                type: 'message',
                message: accumulatedResponse,
                id: randomUUID(),
              };
              session.sendCodexMessage(messagePayload);
              accumulatedResponse = '';
              isResponseInProgress = false;
            }

            emitReadyIfIdle();
          } else if (msg.status === 'error') {
            thinking = false;
            session.keepAlive(thinking, 'remote');
            accumulatedResponse = '';
            isResponseInProgress = false;

            const errorMessage = msg.detail || 'Unknown error';
            messageBuffer.addMessage(`Error: ${errorMessage}`, 'status');
            session.sendCodexMessage({
              type: 'message',
              message: `Error: ${errorMessage}`,
              id: randomUUID(),
            });
          }
          break;

        case 'tool-call': {
          const toolArgs = msg.args ? JSON.stringify(msg.args).substring(0, 100) : '';
          messageBuffer.addMessage(`Executing: ${msg.toolName}${toolArgs ? ` ${toolArgs}` : ''}`, 'tool');
          session.sendCodexMessage({
            type: 'tool-call',
            name: msg.toolName,
            callId: msg.callId,
            input: msg.args,
            id: randomUUID(),
          });
          break;
        }

        case 'tool-result': {
          const isError = msg.result && typeof msg.result === 'object' && 'error' in msg.result;
          const resultText = typeof msg.result === 'string'
            ? msg.result.substring(0, 200)
            : JSON.stringify(msg.result).substring(0, 200);
          if (isError) {
            messageBuffer.addMessage(`Error: ${(msg.result as any).error || 'Tool call failed'}`, 'status');
          } else {
            messageBuffer.addMessage(`Result: ${resultText}`, 'result');
          }
          session.sendCodexMessage({
            type: 'tool-call-result',
            callId: msg.callId,
            output: msg.result,
            id: randomUUID(),
          });
          break;
        }

        case 'fs-edit':
          messageBuffer.addMessage(`File edit: ${msg.description}`, 'tool');
          session.sendCodexMessage({
            type: 'file-edit',
            description: msg.description,
            diff: msg.diff,
            path: msg.path,
            id: randomUUID(),
          });
          break;

        case 'terminal-output':
          messageBuffer.addMessage(msg.data, 'result');
          session.sendCodexMessage({
            type: 'terminal-output',
            data: msg.data,
            id: randomUUID(),
          });
          break;

        case 'permission-request':
          session.sendCodexMessage({
            type: 'permission-request',
            permissionId: msg.id,
            reason: msg.reason,
            payload: msg.payload,
            id: randomUUID(),
          });
          break;
      }
    });
  }

  let first = true;

  try {
    while (!shouldExit) {
      logger.debug('[hermes] Main loop: waiting for messages from queue...');
      const waitSignal = abortController.signal;
      const batch = await messageQueue.waitForMessagesAndGetAsString(waitSignal);
      if (!batch) {
        if (waitSignal.aborted && !shouldExit) {
          continue;
        }
        break;
      }

      const message = batch;
      const userMessageToShow = message.mode?.originalUserMessage || message.message;
      messageBuffer.addMessage(userMessageToShow, 'user');

      try {
        if (first || !hermesBackend) {
          hermesBackend = createHermesBackend({
            cwd: process.cwd(),
            mcpServers,
            permissionHandler,
            cloudToken,
          });
          setupHermesMessageHandler(hermesBackend);

          const { sessionId } = await hermesBackend.startSession();
          acpSessionId = sessionId;
          logger.debug(`[hermes] ACP session started: ${acpSessionId}`);
          first = false;
        }

        thinking = true;
        session.keepAlive(thinking, 'remote');
        accumulatedResponse = '';
        isResponseInProgress = false;

        if (acpSessionId) {
          await hermesBackend.sendPrompt(acpSessionId, message.message);
        }
      } catch (error) {
        logger.debug('[hermes] Error in prompt processing:', error);
        thinking = false;
        session.keepAlive(thinking, 'remote');
        messageBuffer.addMessage(`Error: ${error instanceof Error ? error.message : 'Unknown error'}`, 'status');
        session.sendCodexMessage({
          type: 'message',
          message: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
          id: randomUUID(),
        });
        emitReadyIfIdle();
      } finally {
        thinking = false;
        session.keepAlive(thinking, 'remote');
        emitReadyIfIdle();
      }
    }
  } finally {
    clearInterval(keepAliveInterval);
    if (hermesBackend) {
      await hermesBackend.dispose();
    }
    if (inkInstance) {
      inkInstance.unmount();
    }
    stopCaffeinate();
    happyServer.stop();
  }
}
