import { describe, expect, it, beforeEach } from 'vitest';
import { agentRegistry } from '@/agent/AgentRegistry';

describe('Agent Registry - Hermes and Crush', () => {
    beforeEach(() => {
        // Clear any prior registrations from other tests
        // We can't clear directly, but we register fresh
    });

    it('registers hermes after registerHermesAgent is called', async () => {
        const { registerHermesAgent } = await import('@/agent/acp/hermes');
        registerHermesAgent();
        expect(agentRegistry.has('hermes')).toBe(true);
        expect(agentRegistry.list()).toContain('hermes');
    });

    it('registers crush after registerCrushAgent is called', async () => {
        const { registerCrushAgent } = await import('@/agent/crush');
        registerCrushAgent();
        expect(agentRegistry.has('crush')).toBe(true);
        expect(agentRegistry.list()).toContain('crush');
    });

    it('can create both hermes and crush backends', () => {
        const hermesBackend = agentRegistry.create('hermes', { cwd: '/tmp' });
        expect(hermesBackend).toBeDefined();

        const crushBackend = agentRegistry.create('crush', { cwd: '/tmp' });
        expect(crushBackend).toBeDefined();
    });
});
