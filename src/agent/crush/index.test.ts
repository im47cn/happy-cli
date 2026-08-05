import { describe, expect, it } from 'vitest';
import { createCrushBackend, registerCrushAgent } from './index';
import { CrushServerBackend } from './CrushServerBackend';
import { agentRegistry } from '@/agent';

describe('Crush Backend', () => {
    describe('createCrushBackend', () => {
        it('creates a CrushServerBackend instance', () => {
            const backend = createCrushBackend({ cwd: '/tmp' });
            expect(backend).toBeInstanceOf(CrushServerBackend);
        });

        it('returns a backend with required AgentBackend methods', () => {
            const backend = createCrushBackend({ cwd: '/tmp' });
            expect(typeof backend.onMessage).toBe('function');
            expect(typeof backend.startSession).toBe('function');
            expect(typeof backend.sendPrompt).toBe('function');
            expect(typeof backend.cancel).toBe('function');
            expect(typeof backend.dispose).toBe('function');
        });
    });

    describe('registerCrushAgent', () => {
        it('registers "crush" in the global agent registry', () => {
            registerCrushAgent();
            expect(agentRegistry.has('crush')).toBe(true);
        });

        it('can create a backend instance from the registry', () => {
            registerCrushAgent();
            const backend = agentRegistry.create('crush', { cwd: '/tmp' });
            expect(backend).toBeDefined();
            expect(typeof backend.startSession).toBe('function');
        });
    });
});
