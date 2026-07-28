import { describe, expect, it } from 'vitest';
import { createHermesBackend } from './hermes';
import { AcpSdkBackend } from './AcpSdkBackend';
import { agentRegistry, registerHermesAgent } from '@/agent';

describe('Hermes ACP Backend', () => {
    describe('createHermesBackend', () => {
        it('creates an AcpSdkBackend instance', () => {
            const backend = createHermesBackend({ cwd: '/tmp' });
            expect(backend).toBeInstanceOf(AcpSdkBackend);
        });

        it('returns a backend with onMessage and startSession methods', () => {
            const backend = createHermesBackend({ cwd: '/tmp' });
            expect(typeof backend.onMessage).toBe('function');
            expect(typeof backend.startSession).toBe('function');
            expect(typeof backend.sendPrompt).toBe('function');
            expect(typeof backend.cancel).toBe('function');
            expect(typeof backend.dispose).toBe('function');
        });
    });

    describe('registerHermesAgent', () => {
        it('registers "hermes" in the global agent registry', () => {
            registerHermesAgent();
            expect(agentRegistry.has('hermes')).toBe(true);
        });

        it('can create a backend instance from the registry', () => {
            registerHermesAgent();
            const backend = agentRegistry.create('hermes', { cwd: '/tmp' });
            expect(backend).toBeDefined();
            expect(typeof backend.startSession).toBe('function');
        });
    });
});
