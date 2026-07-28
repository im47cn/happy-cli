import { describe, expect, it } from 'vitest';
import { mapCrushEventToAgentMessage, type CrushEvent } from './CrushServerBackend';

describe('CrushServerBackend - mapCrushEventToAgentMessage', () => {
    describe('agent_message_chunk', () => {
        it('maps text field to model-output textDelta', () => {
            const event: CrushEvent = { type: 'agent_message_chunk', text: 'hello' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({ type: 'model-output', textDelta: 'hello' });
        });

        it('maps delta field when text is absent', () => {
            const event: CrushEvent = { type: 'agent_message_chunk', delta: 'world' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({ type: 'model-output', textDelta: 'world' });
        });

        it('returns null when both text and delta are empty', () => {
            const event: CrushEvent = { type: 'agent_message_chunk' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toBeNull();
        });
    });

    describe('agent_message', () => {
        it('maps text field to model-output fullText', () => {
            const event: CrushEvent = { type: 'agent_message', text: 'full response' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({ type: 'model-output', fullText: 'full response' });
        });

        it('maps content field when text is absent', () => {
            const event: CrushEvent = { type: 'agent_message', content: 'content body' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({ type: 'model-output', fullText: 'content body' });
        });

        it('returns null when text and content are empty', () => {
            const event: CrushEvent = { type: 'agent_message' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toBeNull();
        });
    });

    describe('tool_call', () => {
        it('maps all fields correctly', () => {
            const event: CrushEvent = {
                type: 'tool_call',
                name: 'bash',
                id: 'tc-123',
                input: { command: 'ls' },
            };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({
                type: 'tool-call',
                toolName: 'bash',
                callId: 'tc-123',
                args: { command: 'ls' },
            });
        });

        it('maps tool field as fallback for name', () => {
            const event: CrushEvent = { type: 'tool_call', tool: 'edit' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result?.type).toBe('tool-call');
            expect((result as any).toolName).toBe('edit');
            expect((result as any).toolName).not.toBe('unknown');
        });

        it('defaults toolName to "unknown" when missing', () => {
            const event: CrushEvent = { type: 'tool_call' };
            const result = mapCrushEventToAgentMessage(event);
            expect((result as any).toolName).toBe('unknown');
        });

        it('uses call_id as fallback for id', () => {
            const event: CrushEvent = { type: 'tool_call', call_id: 'cid-456' };
            const result = mapCrushEventToAgentMessage(event);
            expect((result as any).callId).toBe('cid-456');
        });

        it('generates a UUID for callId when missing', () => {
            const event: CrushEvent = { type: 'tool_call', name: 'bash' };
            const result = mapCrushEventToAgentMessage(event);
            expect((result as any).callId).toBeTruthy();
            expect(typeof (result as any).callId).toBe('string');
        });

        it('defaults args to empty object when missing', () => {
            const event: CrushEvent = { type: 'tool_call', name: 'bash', id: 'tc-1' };
            const result = mapCrushEventToAgentMessage(event);
            expect((result as any).args).toEqual({});
        });
    });

    describe('tool_result', () => {
        it('maps all fields correctly', () => {
            const event: CrushEvent = {
                type: 'tool_result',
                name: 'bash',
                id: 'tr-1',
                output: 'file.txt',
            };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({
                type: 'tool-result',
                toolName: 'bash',
                callId: 'tr-1',
                result: 'file.txt',
            });
        });

        it('maps result field as fallback for output', () => {
            const event: CrushEvent = { type: 'tool_result', result: { code: 0 } };
            const result = mapCrushEventToAgentMessage(event);
            expect((result as any).result).toEqual({ code: 0 });
        });
    });

    describe('status events', () => {
        it('maps agent_started to running', () => {
            const event: CrushEvent = { type: 'agent_started' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({ type: 'status', status: 'running' });
        });

        it('maps agent_busy to running', () => {
            const event: CrushEvent = { type: 'agent_busy' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({ type: 'status', status: 'running' });
        });

        it('maps agent_idle to idle', () => {
            const event: CrushEvent = { type: 'agent_idle' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({ type: 'status', status: 'idle' });
        });

        it('maps agent_finished to idle', () => {
            const event: CrushEvent = { type: 'agent_finished' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({ type: 'status', status: 'idle' });
        });
    });

    describe('agent_error', () => {
        it('maps error field', () => {
            const event: CrushEvent = { type: 'agent_error', error: 'Rate limited' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({ type: 'status', status: 'error', detail: 'Rate limited' });
        });

        it('maps message field as fallback', () => {
            const event: CrushEvent = { type: 'agent_error', message: 'Timeout' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({ type: 'status', status: 'error', detail: 'Timeout' });
        });

        it('defaults to "Unknown error"', () => {
            const event: CrushEvent = { type: 'agent_error' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({ type: 'status', status: 'error', detail: 'Unknown error' });
        });
    });

    describe('permission_request', () => {
        it('maps all fields correctly', () => {
            const event: CrushEvent = {
                type: 'permission_request',
                id: 'perm-1',
                reason: 'Need to run bash',
            };
            const result = mapCrushEventToAgentMessage(event);
            expect(result?.type).toBe('permission-request');
            expect((result as any).id).toBe('perm-1');
            expect((result as any).reason).toBe('Need to run bash');
            expect((result as any).payload).toBe(event);
        });

        it('defaults reason when missing', () => {
            const event: CrushEvent = { type: 'permission_request', id: 'perm-2' };
            const result = mapCrushEventToAgentMessage(event);
            expect((result as any).reason).toBe('Permission requested');
        });

        it('generates UUID for id when missing', () => {
            const event: CrushEvent = { type: 'permission_request' };
            const result = mapCrushEventToAgentMessage(event);
            expect((result as any).id).toBeTruthy();
            expect(typeof (result as any).id).toBe('string');
        });
    });

    describe('file_edit and patch_applied', () => {
        it('maps file_edit with all fields', () => {
            const event: CrushEvent = {
                type: 'file_edit',
                description: 'Updated src/index.ts',
                diff: '@@ -1,3 +1,3 @@',
                path: '/project/src/index.ts',
            };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({
                type: 'fs-edit',
                description: 'Updated src/index.ts',
                diff: '@@ -1,3 +1,3 @@',
                path: '/project/src/index.ts',
            });
        });

        it('maps patch_applied with defaults', () => {
            const event: CrushEvent = { type: 'patch_applied' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toEqual({
                type: 'fs-edit',
                description: 'File edited',
                diff: undefined,
                path: undefined,
            });
        });
    });

    describe('unknown events', () => {
        it('returns null for unknown event type', () => {
            const event: CrushEvent = { type: 'some_random_event' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toBeNull();
        });

        it('returns null for empty type', () => {
            const event: CrushEvent = { type: '' };
            const result = mapCrushEventToAgentMessage(event);
            expect(result).toBeNull();
        });
    });
});
