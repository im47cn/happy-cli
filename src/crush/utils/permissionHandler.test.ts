import { describe, expect, it } from 'vitest';
import { shouldAutoApproveTool } from './permissionHandler';

describe('CrushPermissionHandler - shouldAutoApproveTool', () => {
    describe('always-auto-approve tools (any mode)', () => {
        const modes = ['default', 'read-only', 'safe-yolo', 'yolo'] as const;

        it.each(modes)('auto-approves "change_title" in %s mode', (mode) => {
            expect(shouldAutoApproveTool({
                toolName: 'change_title',
                toolCallId: 'call-1',
                permissionMode: mode,
            })).toBe(true);
        });

        it.each(modes)('auto-approves "happy__change_title" in %s mode', (mode) => {
            expect(shouldAutoApproveTool({
                toolName: 'happy__change_title',
                toolCallId: 'call-2',
                permissionMode: mode,
            })).toBe(true);
        });

        it.each(modes)('auto-approves "think" in %s mode', (mode) => {
            expect(shouldAutoApproveTool({
                toolName: 'think',
                toolCallId: 'call-3',
                permissionMode: mode,
            })).toBe(true);
        });

        it.each(modes)('auto-approves "save_memory" in %s mode', (mode) => {
            expect(shouldAutoApproveTool({
                toolName: 'save_memory',
                toolCallId: 'call-4',
                permissionMode: mode,
            })).toBe(true);
        });
    });

    describe('auto-approve by toolCallId', () => {
        it('auto-approves when toolCallId contains "change_title"', () => {
            expect(shouldAutoApproveTool({
                toolName: 'other',
                toolCallId: 'change_title-abc',
                permissionMode: 'default',
            })).toBe(true);
        });

        it('auto-approves when toolCallId contains "save_memory"', () => {
            expect(shouldAutoApproveTool({
                toolName: 'other',
                toolCallId: 'save_memory-xyz',
                permissionMode: 'default',
            })).toBe(true);
        });
    });

    describe('yolo mode', () => {
        it('auto-approves any tool', () => {
            expect(shouldAutoApproveTool({
                toolName: 'rm_dash_rf',
                toolCallId: 'call-1',
                permissionMode: 'yolo',
            })).toBe(true);
        });
    });

    describe('safe-yolo mode', () => {
        it('auto-approves any tool', () => {
            expect(shouldAutoApproveTool({
                toolName: 'delete_files',
                toolCallId: 'call-1',
                permissionMode: 'safe-yolo',
            })).toBe(true);
        });
    });

    describe('default mode', () => {
        it('does not auto-approve normal tools', () => {
            expect(shouldAutoApproveTool({
                toolName: 'read_file',
                toolCallId: 'call-1',
                permissionMode: 'default',
            })).toBe(false);
        });
    });

    describe('read-only mode', () => {
        it('auto-approves read operations', () => {
            expect(shouldAutoApproveTool({
                toolName: 'ls',
                toolCallId: 'call-1',
                permissionMode: 'read-only',
            })).toBe(true);
        });

        it.each(['write', 'edit', 'create', 'delete', 'patch', 'fs-edit'])('does not auto-approve "%s" tool', (toolName) => {
            expect(shouldAutoApproveTool({
                toolName,
                toolCallId: 'call-1',
                permissionMode: 'read-only',
            })).toBe(false);
        });
    });

    describe('case insensitivity', () => {
        it('matches tool names case-insensitively', () => {
            expect(shouldAutoApproveTool({
                toolName: 'CHANGE_TITLE',
                toolCallId: 'x',
                permissionMode: 'default',
            })).toBe(true);
        });
    });
});
